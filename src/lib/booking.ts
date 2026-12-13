import { randomUUID } from "node:crypto";
import { addDays, addMinutes } from "date-fns";
import { formatInTimeZone, fromZonedTime } from "date-fns-tz";
import type { Appointment, Prisma } from "@prisma/client";
import { db } from "./db";
import { audit } from "./audit";
import { notify } from "./notify";
import { computeSlots } from "./slots";
import { professionalConfig } from "./profiles/registry";
import { bookingDefaults } from "./profiles/schema";
import { dateLong, time } from "./format";
import { onSlotFreed, settleWaitlist } from "./waitlist";

const ACTIVE = ["PENDING", "CONFIRMED"] as const;
const isActive = (s: string) => (ACTIVE as readonly string[]).includes(s);

export class BookingError extends Error {}

type Tx = Prisma.TransactionClient;

/**
 * Trava a agenda do profissional até o fim da transação. Todo código que cria
 * ou move atendimentos passa por aqui, então duas pessoas nunca conseguem
 * reservar o mesmo horário: a segunda espera a primeira terminar e só então
 * confere os conflitos (trava consultiva do PostgreSQL, por profissional).
 */
async function lockAgenda(tx: Tx, professionalId: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`agenda:${professionalId}`}))`;
}

async function findClash(tx: Tx, professionalId: string, startsAt: Date, endsAt: Date, bufferMin: number, ignoreId?: string) {
  return tx.appointment.findFirst({
    where: {
      professionalId,
      id: ignoreId ? { not: ignoreId } : undefined,
      status: { in: [...ACTIVE] },
      startsAt: { lt: addMinutes(endsAt, bufferMin) },
      endsAt: { gt: addMinutes(startsAt, -bufferMin) },
    },
    select: { id: true },
  });
}

/**
 * Horários livres. Com `client: true` (agendamento feito pelo cliente) valem a
 * antecedência mínima e o limite de dias à frente definidos pelo profissional.
 */
export async function availableSlots(professionalId: string, serviceId: string, days = 14, from = new Date(), opts: { client?: boolean } = {}) {
  const pro = await db.professional.findUniqueOrThrow({
    where: { id: professionalId },
    include: { availability: true },
  });
  if (opts.client) {
    const b = bookingDefaults(pro.overrides);
    const earliest = addMinutes(new Date(), b.minNoticeHours * 60);
    if (earliest > from) from = earliest;
    days = Math.min(days, b.maxAdvanceDays);
  }
  const service = await db.service.findFirstOrThrow({ where: { id: serviceId, professionalId, active: true } });
  const until = addMinutes(from, days * 24 * 60 + 24 * 60);
  const [appts, timeOff] = await Promise.all([
    db.appointment.findMany({
      where: { professionalId, status: { in: [...ACTIVE] }, startsAt: { lt: until }, endsAt: { gt: addDays(from, -1) } },
      select: { startsAt: true, endsAt: true },
    }),
    db.timeOff.findMany({ where: { professionalId, startsAt: { lt: until }, endsAt: { gt: addDays(from, -1) } }, select: { startsAt: true, endsAt: true } }),
  ]);
  return computeSlots({
    from,
    days,
    availability: pro.availability,
    busy: appts,
    blocked: timeOff,
    durationMin: service.durationMin,
    bufferMin: pro.bufferMin,
    timezone: pro.timezone,
    now: new Date(),
  });
}

/** O horário pedido é um dos horários livres daquele dia? (valida sem calcular a agenda inteira) */
export async function isSlotAvailable(professionalId: string, serviceId: string, startsAt: Date, opts: { client?: boolean } = {}) {
  if (Number.isNaN(startsAt.getTime())) return false;
  if (opts.client) {
    const pro = await db.professional.findUniqueOrThrow({ where: { id: professionalId }, select: { overrides: true } });
    const b = bookingDefaults(pro.overrides);
    if (startsAt < addMinutes(new Date(), b.minNoticeHours * 60)) return false;
    if (startsAt > addDays(new Date(), b.maxAdvanceDays + 1)) return false;
  }
  const slots = await availableSlots(professionalId, serviceId, 1, startsAt);
  return slots.some((s) => s.getTime() === startsAt.getTime());
}

export type BookInput = {
  professionalId: string;
  serviceId: string;
  clientId: string;
  startsAt: Date;
  byProfessional?: boolean;
  notes?: string;
  /** Modalidade definida pela triagem (quando difere da modalidade padrão do serviço). */
  modality?: "IN_PERSON" | "ONLINE" | "HOME";
};

async function loadContext(input: { professionalId: string; serviceId: string; clientId: string }) {
  const pro = await db.professional.findUniqueOrThrow({ where: { id: input.professionalId }, include: { user: { select: { disabledAt: true } } } });
  if (pro.user.disabledAt) throw new BookingError("Este profissional não está recebendo agendamentos no momento.");
  const service = await db.service.findFirst({ where: { id: input.serviceId, professionalId: pro.id } });
  if (!service) throw new BookingError("Serviço não encontrado.");
  const client = await db.client.findFirst({ where: { id: input.clientId, orgId: pro.orgId } });
  if (!client) throw new BookingError("Cliente não encontrado.");
  return { pro, service, client };
}

const initialStatus = (byProfessional: boolean | undefined, overrides: unknown) =>
  byProfessional || bookingDefaults(overrides).confirmation === "AUTO" ? ("CONFIRMED" as const) : ("PENDING" as const);

const whenText = (d: Date, tz: string) => `${dateLong(d, tz)} às ${time(d, tz)}`;

export async function book(input: BookInput) {
  if (Number.isNaN(input.startsAt.getTime())) throw new BookingError("Escolha um horário válido.");
  const { pro, service, client } = await loadContext(input);
  if (!input.byProfessional) {
    if (client.tags.includes("bloqueado")) throw new BookingError("Novos agendamentos estão bloqueados. Fale com o profissional.");
    if (!service.active) throw new BookingError("Esse serviço não está mais disponível.");
    if (!(await isSlotAvailable(pro.id, service.id, input.startsAt, { client: true }))) {
      throw new BookingError("Esse horário não está disponível. Escolha outro.");
    }
  }
  const endsAt = addMinutes(input.startsAt, service.durationMin);
  const appt = await db.$transaction(async (tx) => {
    await lockAgenda(tx, pro.id);
    if (await findClash(tx, pro.id, input.startsAt, endsAt, pro.bufferMin)) {
      throw new BookingError("Esse horário acabou de ser ocupado. Escolha outro.");
    }
    return tx.appointment.create({
      data: {
        orgId: pro.orgId,
        professionalId: pro.id,
        clientId: client.id,
        serviceId: service.id,
        startsAt: input.startsAt,
        endsAt,
        modality: input.modality ?? service.modality,
        status: initialStatus(input.byProfessional, pro.overrides),
        notes: input.notes,
      },
    });
  });
  const when = whenText(input.startsAt, pro.timezone);
  if (input.byProfessional) {
    await notify(client.userId, "Novo agendamento", `${service.name} em ${when}. Confirme sua presença.`, "/minha-conta", {
      email: { subject: "Você tem um novo agendamento", text: `${pro.displayName} marcou um atendimento para você em ${when}.`, linkLabel: "Ver e confirmar" },
    });
  } else {
    await notify(pro.userId, "Novo agendamento", `${client.name} agendou ${service.name} em ${when}.`, `/app/atendimentos/${appt.id}`);
    await notify(client.userId, appt.status === "CONFIRMED" ? "Agendamento confirmado" : "Agendamento recebido", `${service.name} com ${pro.displayName} em ${when}.`, "/minha-conta", {
      email: { subject: appt.status === "CONFIRMED" ? "Agendamento confirmado" : "Recebemos seu agendamento", text: `Seu atendimento com ${pro.displayName} está marcado para ${when}.`, linkLabel: "Ver meus agendamentos" },
    });
  }
  await settleWaitlist(client.id, service.id);
  await audit({ orgId: pro.orgId, userId: input.byProfessional ? pro.userId : client.userId, action: "appointment.created", entity: "Appointment", entityId: appt.id, meta: { by: input.byProfessional ? "professional" : "client" } });
  return appt;
}

// ---------- Recorrência ----------

export const FREQUENCIES = { WEEKLY: { label: "Toda semana", days: 7 }, BIWEEKLY: { label: "A cada 15 dias", days: 14 }, MONTHLY: { label: "A cada 4 semanas", days: 28 } } as const;
export type Frequency = keyof typeof FREQUENCIES;
export const MAX_OCCURRENCES = 26;

/** Datas da série, mantendo o mesmo horário LOCAL do profissional (não desloca no horário de verão). */
export function seriesDates(first: Date, frequency: Frequency, count: number, timezone: string) {
  const n = Math.min(MAX_OCCURRENCES, Math.max(1, Math.floor(count)));
  const localDate = formatInTimeZone(first, timezone, "yyyy-MM-dd");
  const localTime = formatInTimeZone(first, timezone, "HH:mm:ss");
  const [y, m, d] = localDate.split("-").map(Number);
  return Array.from({ length: n }, (_, i) => {
    const day = new Date(Date.UTC(y, m - 1, d + i * FREQUENCIES[frequency].days));
    return fromZonedTime(`${day.toISOString().slice(0, 10)}T${localTime}`, timezone);
  });
}

/**
 * Cria uma série recorrente pelo profissional. Cada data entra se estiver
 * livre; as que conflitam com outro atendimento ou bloqueio são devolvidas em
 * `skipped` para o profissional decidir (nada é sobreposto em silêncio).
 */
export async function bookSeries(input: Omit<BookInput, "byProfessional" | "modality"> & { frequency: Frequency; count: number }) {
  if (Number.isNaN(input.startsAt.getTime())) throw new BookingError("Escolha um horário válido.");
  const { pro, service, client } = await loadContext(input);
  const dates = seriesDates(input.startsAt, input.frequency, input.count, pro.timezone);
  const seriesId = randomUUID();
  const result = await db.$transaction(
    async (tx) => {
      await lockAgenda(tx, pro.id);
      const created: Appointment[] = [];
      const skipped: { date: Date; reason: string }[] = [];
      for (const startsAt of dates) {
        const endsAt = addMinutes(startsAt, service.durationMin);
        if (await findClash(tx, pro.id, startsAt, endsAt, pro.bufferMin)) {
          skipped.push({ date: startsAt, reason: "já existe um atendimento nesse horário" });
          continue;
        }
        if (await tx.timeOff.findFirst({ where: { professionalId: pro.id, startsAt: { lt: endsAt }, endsAt: { gt: startsAt } }, select: { id: true } })) {
          skipped.push({ date: startsAt, reason: "há um bloqueio na agenda" });
          continue;
        }
        created.push(
          await tx.appointment.create({
            data: { orgId: pro.orgId, professionalId: pro.id, clientId: client.id, serviceId: service.id, startsAt, endsAt, modality: service.modality, status: "CONFIRMED", notes: input.notes, seriesId },
          }),
        );
      }
      if (created.length === 0) throw new BookingError("Nenhuma das datas da série está livre.");
      return { created, skipped };
    },
    { timeout: 20_000 },
  );
  const first = result.created[0];
  await notify(client.userId, "Novos agendamentos", `${service.name}: ${result.created.length} datas marcadas, a primeira em ${whenText(first.startsAt, pro.timezone)}.`, "/minha-conta", {
    email: { subject: "Você tem novos agendamentos", text: `${pro.displayName} marcou ${result.created.length} atendimentos para você. O primeiro é em ${whenText(first.startsAt, pro.timezone)}.`, linkLabel: "Ver meus agendamentos" },
  });
  await audit({ orgId: pro.orgId, userId: pro.userId, action: "appointment.series_created", entity: "Appointment", entityId: first.id, meta: { seriesId, created: result.created.length, skipped: result.skipped.length, frequency: input.frequency } });
  return { seriesId, ...result };
}

/** Cancela, pelo profissional, este atendimento e os seguintes da mesma série. */
export async function cancelSeriesFrom(orgId: string, appointmentId: string, userId: string, reason?: string) {
  const appt = await db.appointment.findFirst({ where: { id: appointmentId, orgId }, include: { professional: true, client: true, service: true } });
  if (!appt?.seriesId) throw new BookingError("Esse atendimento não faz parte de uma série.");
  const targets = await db.appointment.findMany({
    where: { orgId, seriesId: appt.seriesId, startsAt: { gte: appt.startsAt }, status: { in: [...ACTIVE] } },
    select: { id: true, startsAt: true, endsAt: true },
  });
  if (targets.length === 0) return 0;
  await db.appointment.updateMany({ where: { id: { in: targets.map((t) => t.id) }, orgId }, data: { status: "CANCELED_BY_PROFESSIONAL", cancelReason: reason ?? "Série cancelada" } });
  await notify(appt.client.userId, "Atendimentos cancelados", `${appt.service.name}: ${targets.length} ${targets.length === 1 ? "data foi cancelada" : "datas foram canceladas"} pelo profissional.`, "/minha-conta", {
    email: { subject: "Atendimentos cancelados", text: `${appt.professional.displayName} cancelou ${targets.length} ${targets.length === 1 ? "atendimento" : "atendimentos"} da sua agenda.`, linkLabel: "Ver meus agendamentos" },
  });
  await audit({ orgId, userId, action: "appointment.series_canceled", entity: "Appointment", entityId: appt.id, meta: { seriesId: appt.seriesId, count: targets.length } });
  for (const t of targets) await onSlotFreed(appt.professionalId, t.startsAt);
  return targets.length;
}

// ---------- Remarcar, cancelar, confirmar ----------

/** Pode o cliente cancelar/reagendar sozinho, pela política do perfil? */
export async function clientCanChange(appt: { startsAt: Date; professionalId: string }) {
  const pro = await db.professional.findUniqueOrThrow({ where: { id: appt.professionalId } });
  const cfg = await professionalConfig(pro);
  const hours = (appt.startsAt.getTime() - Date.now()) / 3_600_000;
  return { allowed: hours >= cfg.cancellationPolicy.minHoursBefore, minHours: cfg.cancellationPolicy.minHoursBefore };
}

export async function reschedule(appointmentId: string, newStart: Date, actor: { userId: string; byProfessional: boolean }) {
  if (Number.isNaN(newStart.getTime())) throw new BookingError("Escolha um horário válido.");
  const old = await db.appointment.findUniqueOrThrow({ where: { id: appointmentId }, include: { service: true, professional: true, client: true } });
  if (!isActive(old.status)) throw new BookingError("Esse atendimento não pode mais ser remarcado.");
  if (newStart.getTime() === old.startsAt.getTime()) throw new BookingError("Escolha um horário diferente do atual.");
  if (!actor.byProfessional) {
    const { allowed, minHours } = await clientCanChange(old);
    if (!allowed) throw new BookingError(`Remarcações só com ${minHours}h de antecedência. Fale com o profissional.`);
    if (!(await isSlotAvailable(old.professionalId, old.serviceId, newStart, { client: true }))) throw new BookingError("Esse horário não está disponível.");
  }
  const endsAt = addMinutes(newStart, old.service.durationMin);
  const next = await db.$transaction(async (tx) => {
    await lockAgenda(tx, old.professionalId);
    // Relê dentro da trava: outra aba pode ter cancelado ou remarcado nesse meio-tempo.
    const fresh = await tx.appointment.findUniqueOrThrow({ where: { id: old.id }, select: { status: true } });
    if (!isActive(fresh.status)) throw new BookingError("Esse atendimento não pode mais ser remarcado.");
    if (await findClash(tx, old.professionalId, newStart, endsAt, old.professional.bufferMin, old.id)) {
      throw new BookingError("Esse horário acabou de ser ocupado. Escolha outro.");
    }
    const created = await tx.appointment.create({
      data: {
        orgId: old.orgId, professionalId: old.professionalId, clientId: old.clientId, serviceId: old.serviceId,
        startsAt: newStart, endsAt, modality: old.modality, status: initialStatus(actor.byProfessional, old.professional.overrides), notes: old.notes, seriesId: old.seriesId,
      },
    });
    await tx.appointment.update({ where: { id: old.id }, data: { status: "RESCHEDULED", rescheduledToId: created.id } });
    // A triagem respondida acompanha o atendimento.
    await tx.triageResponse.updateMany({ where: { appointmentId: old.id }, data: { appointmentId: created.id } });
    return created;
  });
  const when = whenText(newStart, old.professional.timezone);
  if (actor.byProfessional) {
    await notify(old.client.userId, "Atendimento remarcado", `${old.service.name} foi remarcado para ${when}.`, "/minha-conta", {
      email: { subject: "Seu atendimento foi remarcado", text: `${old.professional.displayName} remarcou seu atendimento para ${when}.`, linkLabel: "Ver meus agendamentos" },
    });
  } else {
    await notify(old.professional.userId, "Atendimento remarcado", `${old.client.name} remarcou ${old.service.name} para ${when}.`, `/app/atendimentos/${next.id}`);
  }
  await audit({ orgId: old.orgId, userId: actor.userId, action: "appointment.rescheduled", entity: "Appointment", entityId: old.id, meta: { to: next.id, from: old.startsAt.toISOString(), newStart: newStart.toISOString() } });
  await audit({ orgId: old.orgId, userId: actor.userId, action: "appointment.created", entity: "Appointment", entityId: next.id, meta: { by: "reschedule", from: old.id } });
  await onSlotFreed(old.professionalId, old.startsAt);
  return next;
}

export async function cancelByClient(appointmentId: string, clientUserId: string, reason?: string) {
  const appt = await db.appointment.findFirst({
    where: { id: appointmentId, client: { userId: clientUserId } },
    include: { professional: true, client: true, service: true },
  });
  if (!appt) throw new BookingError("Atendimento não encontrado.");
  if (!isActive(appt.status)) throw new BookingError("Esse atendimento já foi encerrado.");
  const { allowed, minHours } = await clientCanChange(appt);
  if (!allowed) throw new BookingError(`Cancelamentos só com ${minHours}h de antecedência. Fale com o profissional.`);
  const { count } = await db.appointment.updateMany({ where: { id: appt.id, status: { in: [...ACTIVE] } }, data: { status: "CANCELED_BY_CLIENT", cancelReason: reason?.slice(0, 500) } });
  if (!count) throw new BookingError("Esse atendimento já foi encerrado.");
  await notify(appt.professional.userId, "Cancelamento", `${appt.client.name} cancelou ${appt.service.name} de ${whenText(appt.startsAt, appt.professional.timezone)}.`, `/app/atendimentos/${appt.id}`);
  await audit({ orgId: appt.orgId, userId: clientUserId, action: "appointment.canceled_by_client", entity: "Appointment", entityId: appt.id });
  await onSlotFreed(appt.professionalId, appt.startsAt);
}

export async function confirmByClient(appointmentId: string, clientUserId: string) {
  const appt = await db.appointment.findFirst({
    where: { id: appointmentId, client: { userId: clientUserId }, status: "PENDING" },
    include: { professional: true, client: true, service: true },
  });
  if (!appt) return;
  await db.appointment.update({ where: { id: appt.id }, data: { status: "CONFIRMED" } });
  await notify(appt.professional.userId, "Presença confirmada", `${appt.client.name} confirmou ${appt.service.name} de ${whenText(appt.startsAt, appt.professional.timezone)}.`, `/app/atendimentos/${appt.id}`);
  await audit({ orgId: appt.orgId, userId: clientUserId, action: "appointment.confirmed_by_client", entity: "Appointment", entityId: appt.id });
}

// ---------- Status pelo profissional ----------

export const PRO_STATUSES = ["PENDING", "CONFIRMED", "DONE", "NO_SHOW", "CANCELED_BY_PROFESSIONAL"] as const;
export type ProStatus = (typeof PRO_STATUSES)[number];

/** Transições que o profissional pode fazer. Cancelado e remarcado são finais. */
export function canTransition(from: string, to: ProStatus) {
  if (from === to) return false;
  if (isActive(from)) return true;
  // Corrigir um lançamento: realizado <-> falta.
  if (from === "DONE" || from === "NO_SHOW") return to === "DONE" || to === "NO_SHOW";
  return false;
}
