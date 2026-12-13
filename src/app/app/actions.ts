"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { fromZonedTime } from "date-fns-tz";
import type { FunnelStage, Modality, Prisma, RuleMode } from "@prisma/client";
import { requirePermission, requireProfessional } from "@/lib/auth";
import { db } from "@/lib/db";
import { tenant } from "@/lib/tenant";
import { audit } from "@/lib/audit";
import { notify } from "@/lib/notify";
import { book, bookSeries, cancelSeriesFrom, canTransition, reschedule, BookingError, FREQUENCIES, PRO_STATUSES, type Frequency, type ProStatus } from "@/lib/booking";
import { onSlotFreed, joinWaitlist, leaveWaitlist } from "@/lib/waitlist";
import { ensureChargeForAppointment, voidChargeForAppointment } from "@/lib/finance";
import { createFollowUp, deleteFollowUp, setFollowUpDone } from "@/lib/followups";
import { randomBytes } from "node:crypto";
import { onNoShow, decideEvent, undoEvent } from "@/lib/rules/run";
import { canSeeRecords, professionalConfig } from "@/lib/profiles/registry";
import type { RuleAction } from "@/lib/profiles/schema";
import { hhmmToMin, slugify } from "@/lib/format";

const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const fail = (path: string, msg: string): never => redirect(`${path}${path.includes("?") ? "&" : "?"}erro=${encodeURIComponent(msg)}`);

// ---------- Atendimentos ----------

const STAGES: FunnelStage[] = ["LEAD", "FIRST_VISIT", "ACTIVE", "INACTIVE"];
const MODALITIES: Modality[] = ["IN_PERSON", "ONLINE", "HOME"];
const tagsOf = (raw: string) => [...new Set(raw.split(",").map((t) => t.trim().toLowerCase().slice(0, 30)).filter(Boolean))].slice(0, 20);
const validDate = (d: Date) => !Number.isNaN(d.getTime());

export async function setStatus(form: FormData) {
  const { orgId, user } = await requirePermission("agenda.manage");
  const id = str(form, "id");
  const status = str(form, "status") as ProStatus;
  if (!PRO_STATUSES.includes(status)) return;
  const appt = await tenant(orgId).appointments.get(id);
  if (!appt) return;
  if (!canTransition(appt.status, status)) fail(`/app/atendimentos/${id}`, "Esse atendimento já foi encerrado e não muda mais de status.");
  // Só muda se ainda estiver no status que a tela mostrava (duas abas, dois cliques).
  const { count } = await db.appointment.updateMany({
    where: { id, orgId, status: appt.status },
    data: { status, cancelReason: status === "CANCELED_BY_PROFESSIONAL" ? str(form, "reason").slice(0, 500) || null : undefined },
  });
  if (!count) fail(`/app/atendimentos/${id}`, "Esse atendimento acabou de ser alterado. Confira o status atual.");
  await audit({ orgId, userId: user.id, action: `appointment.${status.toLowerCase()}`, entity: "Appointment", entityId: id, meta: { from: appt.status } });

  if (status === "NO_SHOW") {
    await voidChargeForAppointment(id);
    await onNoShow(id);
  }
  if (status === "DONE") {
    await tenant(orgId).clients.update(appt.clientId, { stage: "ACTIVE" });
    await ensureChargeForAppointment(id);
    if (appt.status !== "NO_SHOW") {
      await notify(appt.client.userId, "Como foi seu atendimento?", `Conte como foi ${appt.service.name}. Sua avaliação ajuda outras pessoas.`, `/minha-conta/avaliar/${appt.id}`);
    }
  }
  if (status === "CANCELED_BY_PROFESSIONAL") {
    await notify(appt.client.userId, "Atendimento cancelado", `${appt.service.name} foi cancelado pelo profissional. Escolha um novo horário quando quiser.`, "/minha-conta", {
      email: { subject: "Seu atendimento foi cancelado", text: "O profissional cancelou um atendimento da sua agenda. Você pode escolher um novo horário quando quiser.", linkLabel: "Ver meus agendamentos" },
    });
    await onSlotFreed(appt.professionalId, appt.startsAt);
  }
  revalidatePath("/app", "layout");
}

export async function cancelSeries(form: FormData) {
  const { orgId, user } = await requirePermission("agenda.manage");
  const id = str(form, "id");
  try {
    const n = await cancelSeriesFrom(orgId, id, user.id, str(form, "reason") || undefined);
    redirect(`/app/atendimentos/${id}?ok=${n ? "serie-cancelada" : "serie-vazia"}`);
  } catch (e) {
    if (e instanceof BookingError) fail(`/app/atendimentos/${id}`, e.message);
    throw e;
  }
}

export async function rescheduleAppointment(form: FormData) {
  const { orgId, user, professional } = await requirePermission("agenda.manage");
  const id = str(form, "id");
  if (!(await tenant(orgId).appointments.get(id))) return;
  const start = str(form, "start");
  const manual = str(form, "manual");
  if (!start && !manual) fail(`/app/atendimentos/${id}`, "Escolha um novo horário.");
  const when = manual ? fromZonedTime(manual, professional.timezone) : new Date(start);
  try {
    const next = await reschedule(id, when, { userId: user.id, byProfessional: true });
    redirect(`/app/atendimentos/${next.id}?ok=remarcado`);
  } catch (e) {
    if (e instanceof BookingError) fail(`/app/atendimentos/${id}`, e.message);
    throw e;
  }
}

export async function createAppointment(form: FormData) {
  const { orgId, professional } = await requirePermission("agenda.manage");
  const serviceId = str(form, "serviceId");
  let clientId = str(form, "clientId");
  const back = `/app/agendar?servico=${serviceId}&cliente=${clientId}`;

  const manual = str(form, "manual"); // datetime-local, no fuso do profissional
  const slot = str(form, "start");
  const startsAt = manual ? fromZonedTime(manual, professional.timezone) : slot ? new Date(slot) : null;
  if (!startsAt || !validDate(startsAt)) fail(back, "Escolha um horário.");
  if (!(await tenant(orgId).services.get(serviceId))) fail("/app/agendar", "Escolha um serviço.");

  if (!clientId || clientId === "novo") {
    const name = str(form, "clientName").slice(0, 120);
    if (!name) fail(back, "Informe o nome do cliente.");
    const created = await db.client.create({
      data: { orgId, name, email: str(form, "clientEmail").toLowerCase() || null, phone: str(form, "clientPhone") || null, stage: "FIRST_VISIT" },
    });
    clientId = created.id;
  }
  if (!(await tenant(orgId).clients.get(clientId))) fail(back, "Cliente não encontrado.");

  const frequency = str(form, "frequency") as Frequency;
  const notes = str(form, "notes").slice(0, 1000) || undefined;
  try {
    if (frequency in FREQUENCIES) {
      const count = Number(str(form, "count")) || 4;
      const { created, skipped } = await bookSeries({ professionalId: professional.id, serviceId, clientId, startsAt: startsAt!, notes, frequency, count });
      const pulou = skipped.map((k) => k.date.toISOString()).join(",");
      redirect(`/app/atendimentos/${created[0].id}?ok=serie&criados=${created.length}${pulou ? `&pulou=${encodeURIComponent(pulou)}` : ""}`);
    }
    const appt = await book({ professionalId: professional.id, serviceId, clientId, startsAt: startsAt!, byProfessional: true, notes });
    redirect(`/app/atendimentos/${appt.id}?ok=criado`);
  } catch (e) {
    if (e instanceof BookingError) fail(`/app/agendar?servico=${serviceId}&cliente=${clientId}`, e.message);
    throw e;
  }
}

export async function saveRecord(form: FormData) {
  const { orgId, professional, user, memberRole } = await requirePermission("records.write");
  const appointmentId = str(form, "appointmentId");
  const appt = await tenant(orgId).appointments.get(appointmentId);
  if (!appt) return;
  const cfg = await professionalConfig(professional);
  if (!canSeeRecords(memberRole, cfg)) return;
  const data: Record<string, string | string[]> = {};
  for (const field of cfg.recordTemplate.sections.flatMap((s) => s.fields)) {
    const values = form.getAll(`f_${field.key}`).map(String).filter(Boolean);
    if (field.required && values.length === 0) fail(`/app/atendimentos/${appointmentId}`, `Preencha “${field.label}”.`);
    data[field.key] = field.type === "multiselect" || field.type === "checklist" ? values.map((v) => v.slice(0, 500)) : (values[0] ?? "").slice(0, 20_000);
  }
  const rec = await db.attendanceRecord.create({
    data: { orgId, professionalId: professional.id, clientId: appt.clientId, appointmentId, templateVersion: professional.profileVersion, data },
  });
  await audit({ orgId, userId: user.id, action: "record.created", entity: "AttendanceRecord", entityId: rec.id });
  redirect(`/app/atendimentos/${appointmentId}?ok=registro`);
}

// ---------- Clientes ----------

export async function createClient(form: FormData) {
  const { orgId, user } = await requirePermission("clients.manage");
  const name = str(form, "name").slice(0, 120);
  if (!name) fail("/app/clientes/novo", "Informe o nome.");
  const birth = str(form, "birthDate") ? new Date(str(form, "birthDate")) : null;
  if (birth && (!validDate(birth) || birth > new Date())) fail("/app/clientes/novo", "Data de nascimento inválida.");
  const c = await db.client.create({
    data: {
      orgId, name, email: str(form, "email").toLowerCase() || null, phone: str(form, "phone") || null,
      birthDate: birth,
      guardianName: str(form, "guardianName") || null,
      tags: tagsOf(str(form, "tags")),
      notes: str(form, "notes").slice(0, 5000) || null,
    },
  });
  await audit({ orgId, userId: user.id, action: "client.created", entity: "Client", entityId: c.id });
  redirect(`/app/clientes/${c.id}`);
}

export async function updateClient(form: FormData) {
  const { orgId, user } = await requirePermission("clients.manage");
  const id = str(form, "id");
  const stage = str(form, "stage") as FunnelStage;
  if (!STAGES.includes(stage)) fail(`/app/clientes/${id}`, "Etapa inválida.");
  await tenant(orgId).clients.update(id, {
    tags: tagsOf(str(form, "tags")),
    notes: str(form, "notes").slice(0, 5000) || null,
    stage,
    phone: str(form, "phone") || null,
    email: str(form, "email").toLowerCase() || null,
  });
  await audit({ orgId, userId: user.id, action: "client.updated", entity: "Client", entityId: id });
  revalidatePath(`/app/clientes/${id}`);
  redirect(`/app/clientes/${id}?ok=salvo`);
}

// ---------- Acompanhamentos ----------

export async function addFollowUp(form: FormData) {
  const { orgId, professional, user } = await requirePermission("clients.manage");
  const clientId = str(form, "clientId");
  const back = str(form, "back") === "assistente" ? "/app/assistente" : `/app/clientes/${clientId}`;
  const due = str(form, "dueAt") ? fromZonedTime(`${str(form, "dueAt")}T09:00:00`, professional.timezone) : new Date();
  if (!validDate(due)) fail(back, "Data inválida.");
  try {
    await createFollowUp(orgId, { professionalId: professional.id, clientId, title: str(form, "title"), dueAt: due, source: str(form, "source") === "INSIGHT" ? "INSIGHT" : "MANUAL", createdById: user.id });
  } catch (e) {
    fail(back, (e as Error).message);
  }
  redirect(`${back}?ok=acompanhamento`);
}

export async function toggleFollowUp(form: FormData) {
  const { orgId, user } = await requirePermission("clients.manage");
  await setFollowUpDone(orgId, user.id, str(form, "id"), str(form, "done") === "1");
  revalidatePath("/app", "layout");
}

export async function removeFollowUp(form: FormData) {
  const { orgId, user } = await requirePermission("clients.manage");
  await deleteFollowUp(orgId, user.id, str(form, "id"));
  revalidatePath("/app", "layout");
}

// ---------- Lista de espera ----------

export async function addToWaitlist(form: FormData) {
  const { orgId, professional } = await requirePermission("agenda.manage");
  const from = str(form, "fromDate") ? fromZonedTime(`${str(form, "fromDate")}T00:00:00`, professional.timezone) : undefined;
  const to = str(form, "toDate") ? fromZonedTime(`${str(form, "toDate")}T23:59:59`, professional.timezone) : undefined;
  try {
    await joinWaitlist({ orgId, professionalId: professional.id, clientId: str(form, "clientId"), serviceId: str(form, "serviceId"), fromDate: from, toDate: to, period: str(form, "period"), note: str(form, "note") });
  } catch (e) {
    fail("/app/lista-de-espera", (e as Error).message);
  }
  redirect("/app/lista-de-espera?ok=1");
}

export async function removeFromWaitlist(form: FormData) {
  const { orgId } = await requirePermission("agenda.manage");
  await leaveWaitlist({ id: str(form, "id"), orgId });
  revalidatePath("/app/lista-de-espera");
}

// ---------- Calendário externo (iCal) ----------

export async function rotateCalendarToken(form: FormData) {
  const { professional, user, orgId } = await requirePermission("profile.manage");
  const off = str(form, "off") === "1";
  await db.professional.update({ where: { id: professional.id }, data: { calendarToken: off ? null : randomBytes(24).toString("base64url") } });
  await audit({ orgId, userId: user.id, action: off ? "calendar.feed_disabled" : "calendar.feed_rotated", entity: "Professional", entityId: professional.id });
  redirect(`/app/horarios?ok=${off ? "calendario-off" : "calendario"}#calendario`);
}

// ---------- Serviços ----------

export async function saveService(form: FormData) {
  const { orgId, professional, user } = await requirePermission("services.manage");
  const id = str(form, "id");
  const data = {
    name: str(form, "name").slice(0, 120),
    durationMin: Math.min(720, Math.max(5, Math.round(Number(str(form, "durationMin"))) || 30)),
    priceCents: Math.min(100_000_000, Math.max(0, Math.round(Number(str(form, "price").replace(/\./g, "").replace(",", ".")) * 100) || 0)),
    modality: (MODALITIES.includes(str(form, "modality") as Modality) ? str(form, "modality") : "IN_PERSON") as Modality,
    active: form.get("active") === "on",
  };
  if (!data.name) fail("/app/servicos", "Informe o nome do serviço.");
  if (id) await db.service.updateMany({ where: { id, orgId }, data });
  else await db.service.create({ data: { ...data, active: true, orgId, professionalId: professional.id } });
  await audit({ orgId, userId: user.id, action: id ? "service.updated" : "service.created", entity: "Service", entityId: id || null, meta: { name: data.name, priceCents: data.priceCents } });
  revalidatePath("/app/servicos");
}

// ---------- Horários ----------

export async function saveAvailability(form: FormData) {
  const { professional } = await requirePermission("schedule.manage");
  const rows: { professionalId: string; weekday: number; startMin: number; endMin: number }[] = [];
  for (let d = 0; d < 7; d++) {
    if (form.get(`on_${d}`) !== "on") continue;
    for (const i of [0, 1]) {
      const s = str(form, `start_${d}_${i}`);
      const e = str(form, `end_${d}_${i}`);
      if (s && e && hhmmToMin(e) > hhmmToMin(s)) rows.push({ professionalId: professional.id, weekday: d, startMin: hhmmToMin(s), endMin: hhmmToMin(e) });
    }
    // Dois intervalos no mesmo dia não podem se sobrepor (geraria horários duplicados).
    const day = rows.filter((r) => r.weekday === d).sort((a, b) => a.startMin - b.startMin);
    if (day.length === 2 && day[1].startMin < day[0].endMin) fail("/app/horarios", "Os dois intervalos do mesmo dia não podem se sobrepor.");
  }
  await db.$transaction([
    db.availability.deleteMany({ where: { professionalId: professional.id } }),
    db.availability.createMany({ data: rows }),
    db.professional.update({ where: { id: professional.id }, data: { bufferMin: Math.min(240, Math.max(0, Math.round(Number(str(form, "bufferMin"))) || 0)) } }),
  ]);
  redirect("/app/horarios?ok=1");
}

export async function addTimeOff(form: FormData) {
  const { professional } = await requirePermission("schedule.manage");
  const s = str(form, "start");
  const e = str(form, "end");
  if (!s || !e) fail("/app/horarios", "Informe início e fim do bloqueio.");
  const startsAt = fromZonedTime(s, professional.timezone);
  const endsAt = fromZonedTime(e, professional.timezone);
  if (!validDate(startsAt) || !validDate(endsAt)) fail("/app/horarios", "Datas inválidas.");
  if (endsAt <= startsAt) fail("/app/horarios", "O fim precisa ser depois do início.");
  await db.timeOff.create({ data: { professionalId: professional.id, startsAt, endsAt, reason: str(form, "reason").slice(0, 200) || null } });
  // Avisa se o bloqueio pega atendimentos já marcados (nada é cancelado sozinho).
  const hit = await db.appointment.count({ where: { professionalId: professional.id, status: { in: ["PENDING", "CONFIRMED"] }, startsAt: { lt: endsAt }, endsAt: { gt: startsAt } } });
  revalidatePath("/app/horarios");
  if (hit) redirect(`/app/horarios?ok=bloqueio&conflitos=${hit}`);
}

export async function removeTimeOff(form: FormData) {
  const { professional } = await requirePermission("schedule.manage");
  await db.timeOff.deleteMany({ where: { id: str(form, "id"), professionalId: professional.id } });
  revalidatePath("/app/horarios");
}

// ---------- Regras ----------

export async function updateRule(form: FormData) {
  const { orgId, user } = await requirePermission("rules.manage");
  const rule = await tenant(orgId).rules.get(str(form, "id"));
  if (!rule) return;
  const conditions = { ...(rule.conditions as object) } as { consecutiveGte?: number; days?: number };
  if (form.has("consecutiveGte")) conditions.consecutiveGte = Math.max(1, Number(str(form, "consecutiveGte")) || 1);
  if (form.has("days")) conditions.days = Math.max(1, Number(str(form, "days")) || 1);
  const actions = (rule.actions as RuleAction[]).map((a, i) => {
    const message = str(form, `message_${i}`) || a.message;
    if (a.type === "CANCEL_FUTURE") return { ...a, message, graceDays: Math.max(0, Number(str(form, `grace_${i}`)) || a.graceDays) };
    return { ...a, message };
  });
  await db.rule.update({
    where: { id: rule.id },
    data: {
      conditions,
      actions: actions as Prisma.InputJsonValue,
      enabled: form.get("enabled") === "on",
      mode: (["SUGGEST", "AUTO"].includes(str(form, "mode")) ? str(form, "mode") : rule.mode) as RuleMode,
    },
  });
  await audit({ orgId, userId: user.id, action: "rule.updated", entity: "Rule", entityId: rule.id });
  redirect("/app/regras?ok=1");
}

export async function decideRuleEvent(form: FormData) {
  const { orgId, user } = await requirePermission("rules.manage");
  await decideEvent(orgId, user.id, str(form, "id"), str(form, "decision") === "approve");
  revalidatePath("/app", "layout");
}

export async function undoRuleEvent(form: FormData) {
  const { orgId, user } = await requirePermission("rules.manage");
  await undoEvent(orgId, user.id, str(form, "id"));
  revalidatePath("/app/regras");
}

// ---------- Perfil ----------

export async function saveProfile(form: FormData) {
  const { professional, user, orgId } = await requirePermission("profile.manage");
  const slug = slugify(str(form, "slug")) || professional.slug;
  if (slug !== professional.slug && (await db.professional.findUnique({ where: { slug } }))) {
    fail("/app/perfil", "Esse endereço já está em uso. Escolha outro.");
  }
  await db.professional.update({
    where: { id: professional.id },
    data: {
      slug,
      displayName: str(form, "displayName").slice(0, 120) || professional.displayName,
      headline: str(form, "headline").slice(0, 160) || null,
      bio: str(form, "bio").slice(0, 4000) || null,
      city: str(form, "city").slice(0, 80) || null,
      specialties: str(form, "specialties").split(",").map((s) => s.trim().slice(0, 60)).filter(Boolean).slice(0, 20),
      registryNumber: str(form, "registryNumber").slice(0, 40) || null,
      // Mudou o número do registro: a verificação anterior deixa de valer.
      ...(str(form, "registryNumber") !== (professional.registryNumber ?? "") ? { registryVerified: false } : {}),
      // Demonstração e prévia nunca ficam públicas.
      isPublic: form.get("isPublic") === "on" && !user.isSandbox,
    },
  });
  await audit({ orgId, userId: user.id, action: "professional.profile_updated", entity: "Professional", entityId: professional.id });
  redirect("/app/perfil?ok=1");
}

export async function markAllRead() {
  const { user } = await requireProfessional();
  await db.notification.updateMany({ where: { userId: user.id, readAt: null }, data: { readAt: new Date() } });
  revalidatePath("/app", "layout");
}
