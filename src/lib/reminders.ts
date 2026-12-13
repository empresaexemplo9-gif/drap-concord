import { addHours } from "date-fns";
import { formatInTimeZone } from "date-fns-tz";
import { db } from "./db";
import { notify } from "./notify";
import { dateLong, time } from "./format";

// Lembretes automáticos, disparados pelo job diário (/api/cron/regras).
// Cada atendimento recebe no máximo um lembrete (reminderSentAt).

/** Janela à frente coberta por uma execução diária do job. */
export const REMINDER_WINDOW_HOURS = 36;

export async function sendReminders(now = new Date()) {
  const appts = await db.appointment.findMany({
    where: { status: { in: ["PENDING", "CONFIRMED"] }, reminderSentAt: null, startsAt: { gt: now, lte: addHours(now, REMINDER_WINDOW_HOURS) }, client: { userId: { not: null } }, professional: { user: { disabledAt: null } } },
    include: { client: { select: { userId: true } }, service: { select: { name: true } }, professional: { select: { displayName: true, timezone: true } } },
    orderBy: { startsAt: "asc" },
    take: 2000,
  });
  let sent = 0;
  for (const a of appts) {
    // Marca antes de enviar: se duas execuções se cruzarem, só uma envia.
    const { count } = await db.appointment.updateMany({ where: { id: a.id, reminderSentAt: null }, data: { reminderSentAt: now } });
    if (!count) continue;
    const tz = a.professional.timezone;
    const when = `${dateLong(a.startsAt, tz)} às ${time(a.startsAt, tz)}`;
    const ask = a.status === "PENDING" ? " Confirme sua presença." : "";
    await notify(a.client.userId, "Lembrete de atendimento", `${a.service.name} com ${a.professional.displayName}: ${when}.${ask}`, "/minha-conta", {
      email: { subject: "Lembrete do seu atendimento", text: `Você tem um atendimento com ${a.professional.displayName} em ${when}.${ask}\nSe não puder comparecer, remarque ou cancele com antecedência.`, linkLabel: a.status === "PENDING" ? "Confirmar presença" : "Ver agendamento" },
    });
    sent++;
  }
  return sent;
}

/** Resumo do dia para cada profissional que tem agenda hoje ou pendências. */
export async function sendDailyDigests(now = new Date()) {
  const pros = await db.professional.findMany({
    where: { user: { isSandbox: false, disabledAt: null }, appointments: { some: { status: { in: ["PENDING", "CONFIRMED"] }, startsAt: { gt: now, lte: addHours(now, 48) } } } },
    select: { id: true, userId: true, timezone: true, orgId: true },
  });
  let sent = 0;
  for (const p of pros) {
    const today = formatInTimeZone(now, p.timezone, "yyyy-MM-dd");
    const upcoming = await db.appointment.findMany({ where: { professionalId: p.id, status: { in: ["PENDING", "CONFIRMED"] }, startsAt: { gt: now, lte: addHours(now, 48) } }, select: { startsAt: true, status: true } });
    const todays = upcoming.filter((a) => formatInTimeZone(a.startsAt, p.timezone, "yyyy-MM-dd") === today);
    const unconfirmed = upcoming.filter((a) => a.status === "PENDING").length;
    if (todays.length === 0 && unconfirmed === 0) continue;
    const [pendingRules, overdueFollowUps] = await Promise.all([
      db.ruleEvent.count({ where: { status: "PENDING_APPROVAL", rule: { professionalId: p.id } } }),
      db.followUp.count({ where: { professionalId: p.id, doneAt: null, dueAt: { lte: now } } }),
    ]);
    const parts = [
      `${todays.length} ${todays.length === 1 ? "atendimento hoje" : "atendimentos hoje"}`,
      unconfirmed ? `${unconfirmed} sem confirmação nas próximas 48h` : null,
      pendingRules ? `${pendingRules} ${pendingRules === 1 ? "regra aguarda" : "regras aguardam"} sua decisão` : null,
      overdueFollowUps ? `${overdueFollowUps} ${overdueFollowUps === 1 ? "acompanhamento vencido" : "acompanhamentos vencidos"}` : null,
    ].filter(Boolean);
    await notify(p.userId, "Resumo do dia", `${parts.join(" · ")}.`, "/app");
    sent++;
  }
  return sent;
}
