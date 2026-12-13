import { addDays } from "date-fns";
import { formatInTimeZone } from "date-fns-tz";
import { db } from "./db";
import { audit } from "./audit";
import { notify } from "./notify";
import { dateLong, time } from "./format";

// Lista de espera. Quem quer um horário (ou um horário mais cedo) entra na
// lista; quando um atendimento é cancelado ou remarcado, as primeiras pessoas
// da fila cujo pedido combina com o horário liberado são avisadas para agendar.
// O horário não fica reservado para ninguém: leva quem agendar primeiro, e o
// aviso diz isso com todas as letras.

export const PERIODS = { ANY: "Qualquer horário", MORNING: "Manhã (até 12h)", AFTERNOON: "Tarde (12h às 18h)", EVENING: "Noite (após 18h)" } as const;
export type Period = keyof typeof PERIODS;

export const WAITLIST_STATUS: Record<string, string> = { WAITING: "Aguardando", NOTIFIED: "Avisado", BOOKED: "Agendou", CANCELED: "Saiu da lista", EXPIRED: "Expirou" };

/** Quantas pessoas são avisadas por horário liberado. */
const NOTIFY_PER_SLOT = 3;

export function periodOf(d: Date, timezone: string): Exclude<Period, "ANY"> {
  const h = Number(formatInTimeZone(d, timezone, "H"));
  return h < 12 ? "MORNING" : h < 18 ? "AFTERNOON" : "EVENING";
}

export function matches(entry: { fromDate: Date; toDate: Date; period: string }, slot: Date, timezone: string) {
  return slot >= entry.fromDate && slot <= entry.toDate && (entry.period === "ANY" || entry.period === periodOf(slot, timezone));
}

export async function joinWaitlist(input: { orgId: string; professionalId: string; clientId: string; serviceId: string; fromDate?: Date; toDate?: Date; period?: string; note?: string }) {
  const service = await db.service.findFirst({ where: { id: input.serviceId, professionalId: input.professionalId, orgId: input.orgId, active: true } });
  const client = await db.client.findFirst({ where: { id: input.clientId, orgId: input.orgId } });
  if (!service || !client) throw new Error("Serviço ou cliente inválido.");
  const period = input.period && input.period in PERIODS ? input.period : "ANY";
  const fromDate = input.fromDate && !Number.isNaN(input.fromDate.getTime()) ? input.fromDate : new Date();
  const toDate = input.toDate && !Number.isNaN(input.toDate.getTime()) && input.toDate > fromDate ? input.toDate : addDays(fromDate, 30);
  const data = { fromDate, toDate, period, note: input.note?.slice(0, 300) || null, status: "WAITING", notifiedAt: null };
  // Um pedido ativo por pessoa e serviço: entrar de novo atualiza o pedido.
  const existing = await db.waitlistEntry.findFirst({ where: { clientId: client.id, serviceId: service.id, status: { in: ["WAITING", "NOTIFIED"] } } });
  const entry = existing
    ? await db.waitlistEntry.update({ where: { id: existing.id }, data })
    : await db.waitlistEntry.create({ data: { ...data, orgId: input.orgId, professionalId: input.professionalId, clientId: client.id, serviceId: service.id } });
  await audit({ orgId: input.orgId, userId: client.userId, action: "waitlist.joined", entity: "WaitlistEntry", entityId: entry.id });
  return entry;
}

export async function leaveWaitlist(where: { id: string; orgId?: string; clientUserId?: string }) {
  const { count } = await db.waitlistEntry.updateMany({
    where: { id: where.id, status: { in: ["WAITING", "NOTIFIED"] }, ...(where.orgId ? { orgId: where.orgId } : {}), ...(where.clientUserId ? { client: { userId: where.clientUserId } } : {}) },
    data: { status: "CANCELED" },
  });
  return count > 0;
}

/** A pessoa agendou esse serviço: o pedido dela na lista está atendido. */
export async function settleWaitlist(clientId: string, serviceId: string) {
  await db.waitlistEntry.updateMany({ where: { clientId, serviceId, status: { in: ["WAITING", "NOTIFIED"] } }, data: { status: "BOOKED" } });
}

/**
 * Um horário foi liberado (cancelamento ou remarcação). Avisa as primeiras
 * pessoas da fila que combinam com ele. Nunca lança: a lista de espera não
 * pode derrubar um cancelamento.
 */
export async function onSlotFreed(professionalId: string, startsAt: Date) {
  try {
    if (startsAt.getTime() < Date.now() + 60 * 60_000) return 0;
    const pro = await db.professional.findUnique({ where: { id: professionalId }, select: { id: true, slug: true, displayName: true, timezone: true, userId: true, orgId: true } });
    if (!pro) return 0;
    const waiting = await db.waitlistEntry.findMany({
      where: { professionalId, status: "WAITING", fromDate: { lte: startsAt }, toDate: { gte: startsAt }, service: { active: true } },
      include: { client: { select: { userId: true, name: true, tags: true } }, service: { select: { id: true, name: true } } },
      orderBy: { createdAt: "asc" },
      take: 30,
    });
    // Import tardio: booking.ts importa este módulo.
    const { isSlotAvailable } = await import("./booking");
    let notified = 0;
    for (const e of waiting) {
      if (notified >= NOTIFY_PER_SLOT) break;
      if (!matches(e, startsAt, pro.timezone) || e.client.tags.includes("bloqueado")) continue;
      // O horário liberado precisa servir para o serviço pedido (duração, antecedência, bloqueios).
      if (!(await isSlotAvailable(pro.id, e.service.id, startsAt, { client: true }))) continue;
      const when = `${dateLong(startsAt, pro.timezone)} às ${time(startsAt, pro.timezone)}`;
      const link = `/p/${pro.slug}/agendar?servico=${e.service.id}&horario=${encodeURIComponent(startsAt.toISOString())}`;
      await db.waitlistEntry.update({ where: { id: e.id }, data: { status: "NOTIFIED", notifiedAt: new Date() } });
      await notify(e.client.userId, "Abriu um horário", `${e.service.name} com ${pro.displayName}: ${when}. O horário não fica reservado: garante quem agendar primeiro.`, link, {
        email: { subject: "Abriu um horário para você", text: `Um horário com ${pro.displayName} foi liberado: ${when}.\nEle não fica reservado: garante quem agendar primeiro.`, linkLabel: "Agendar este horário" },
      });
      notified++;
    }
    if (notified > 0) {
      await notify(pro.userId, "Lista de espera avisada", `${notified} ${notified === 1 ? "pessoa foi avisada" : "pessoas foram avisadas"} do horário liberado em ${dateLong(startsAt, pro.timezone)} às ${time(startsAt, pro.timezone)}.`, "/app/lista-de-espera");
      await audit({ orgId: pro.orgId, action: "waitlist.notified", entity: "Professional", entityId: pro.id, meta: { slot: startsAt.toISOString(), notified } });
    }
    return notified;
  } catch (e) {
    console.error("[waitlist] falha ao avisar a lista de espera:", e);
    return 0;
  }
}

/** Job diário: pedidos vencidos expiram; quem foi avisado há mais de um dia e não agendou volta para a fila. */
export async function sweepWaitlist(now = new Date()) {
  const expired = await db.waitlistEntry.updateMany({ where: { status: { in: ["WAITING", "NOTIFIED"] }, toDate: { lt: now } }, data: { status: "EXPIRED" } });
  const rearmed = await db.waitlistEntry.updateMany({ where: { status: "NOTIFIED", notifiedAt: { lt: addDays(now, -1) }, toDate: { gte: now } }, data: { status: "WAITING" } });
  return { expired: expired.count, rearmed: rearmed.count };
}
