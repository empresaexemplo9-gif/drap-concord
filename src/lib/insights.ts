import { addDays } from "date-fns";
import { formatInTimeZone } from "date-fns-tz";

// Assistente da agenda: análises calculadas SOMENTE com os dados de agenda da
// própria organização (datas, status, serviço e valor). Funções puras e
// determinísticas: nada é inventado, cada conclusão traz o tamanho da amostra
// e fica de fora quando há poucos dados. O conteúdo dos registros de
// atendimento (prontuário, ficha, triagem) NUNCA entra aqui, e nenhum dado é
// enviado a serviços externos de IA.

export type ApptLite = {
  id: string;
  clientId: string;
  startsAt: Date;
  endsAt: Date;
  createdAt: Date;
  status: string;
  durationMin: number;
  priceCents: number;
  serviceName: string;
};
export type ClientLite = { id: string; name: string };
export type AvailabilityWindow = { weekday: number; startMin: number; endMin: number };

/** Abaixo disso, uma taxa não diz nada: o assistente prefere ficar calado. */
export const MIN_SAMPLE = 8;

const ACTIVE = new Set(["PENDING", "CONFIRMED"]);
const HELD = new Set(["PENDING", "CONFIRMED", "DONE", "NO_SHOW"]);
const WEEKDAYS = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];

const weekdayOf = (d: Date, tz: string) => Number(formatInTimeZone(d, tz, "i")) % 7;
const hourOf = (d: Date, tz: string) => Number(formatInTimeZone(d, tz, "H"));
const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : 0);
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const DAY = 86_400_000;

// ---------- Ocupação ----------

export type Occupancy = { overall: number; offeredMin: number; bookedMin: number; perWeekday: { weekday: number; label: string; offeredMin: number; bookedMin: number; rate: number }[] };

/** Tempo ocupado ÷ tempo oferecido, por dia da semana, no período [from, to). */
export function occupancy(appts: ApptLite[], availability: AvailabilityWindow[], from: Date, to: Date, tz: string): Occupancy {
  const offered = Array(7).fill(0) as number[];
  for (let d = new Date(from); d < to; d = addDays(d, 1)) {
    const wd = weekdayOf(d, tz);
    offered[wd] += availability.filter((a) => a.weekday === wd).reduce((s, a) => s + (a.endMin - a.startMin), 0);
  }
  const booked = Array(7).fill(0) as number[];
  for (const a of appts) if (HELD.has(a.status) && a.startsAt >= from && a.startsAt < to) booked[weekdayOf(a.startsAt, tz)] += a.durationMin;
  const perWeekday = offered.map((o, weekday) => ({ weekday, label: WEEKDAYS[weekday], offeredMin: o, bookedMin: booked[weekday], rate: Math.min(100, pct(booked[weekday], o)) })).filter((w) => w.offeredMin > 0 || w.bookedMin > 0);
  const offeredMin = offered.reduce((s, x) => s + x, 0);
  const bookedMin = booked.reduce((s, x) => s + x, 0);
  return { overall: Math.min(100, pct(bookedMin, offeredMin)), offeredMin, bookedMin, perWeekday };
}

// ---------- Padrões de falta e cancelamento ----------

export type LossFinding = { dimension: "weekday" | "period" | "lead"; label: string; rate: number; lost: number; total: number };
export type LossPatterns = { total: number; lost: number; rate: number; enough: boolean; findings: LossFinding[] };

const periodLabel = (h: number) => (h < 12 ? "de manhã" : h < 18 ? "à tarde" : "à noite");
const leadLabel = (days: number) => (days < 2 ? "marcados com menos de 2 dias de antecedência" : days <= 7 ? "marcados com 2 a 7 dias de antecedência" : "marcados com mais de 7 dias de antecedência");

/**
 * Onde as faltas e os cancelamentos pelo cliente se concentram. Só destaca um
 * grupo com amostra suficiente e taxa claramente acima da média geral.
 */
export function lossPatterns(appts: ApptLite[], tz: string): LossPatterns {
  const concluded = appts.filter((a) => a.status === "DONE" || a.status === "NO_SHOW" || a.status === "CANCELED_BY_CLIENT");
  const isLost = (a: ApptLite) => a.status !== "DONE";
  const lost = concluded.filter(isLost).length;
  const rate = pct(lost, concluded.length);
  const enough = concluded.length >= MIN_SAMPLE * 2;
  const findings: LossFinding[] = [];
  if (enough) {
    const dims: [LossFinding["dimension"], (a: ApptLite) => string][] = [
      ["weekday", (a) => `às ${WEEKDAYS[weekdayOf(a.startsAt, tz)]}s`.replace("às sábados", "aos sábados").replace("às domingos", "aos domingos")],
      ["period", (a) => periodLabel(hourOf(a.startsAt, tz))],
      ["lead", (a) => leadLabel((a.startsAt.getTime() - a.createdAt.getTime()) / DAY)],
    ];
    for (const [dimension, key] of dims) {
      const groups = new Map<string, ApptLite[]>();
      for (const a of concluded) groups.set(key(a), [...(groups.get(key(a)) ?? []), a]);
      for (const [label, list] of groups) {
        const l = list.filter(isLost).length;
        const r = pct(l, list.length);
        if (list.length >= MIN_SAMPLE && r >= rate + 10 && r >= rate * 1.3) findings.push({ dimension, label, rate: r, lost: l, total: list.length });
      }
    }
    findings.sort((a, b) => b.rate - a.rate);
  }
  return { total: concluded.length, lost, rate, enough, findings: findings.slice(0, 4) };
}

// ---------- Ritmo de retorno, inativos e acompanhamentos ----------

export type ClientRhythm = { clientId: string; name: string; doneCount: number; lastDoneAt: Date; daysSince: number; usualIntervalDays: number | null; hasFuture: boolean; lastService: string };

export function clientRhythms(appts: ApptLite[], clients: ClientLite[], now: Date): ClientRhythm[] {
  const names = new Map(clients.map((c) => [c.id, c.name]));
  const byClient = new Map<string, ApptLite[]>();
  for (const a of appts) byClient.set(a.clientId, [...(byClient.get(a.clientId) ?? []), a]);
  const out: ClientRhythm[] = [];
  for (const [clientId, list] of byClient) {
    const done = list.filter((a) => a.status === "DONE" && a.startsAt <= now).sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
    if (!done.length || !names.has(clientId)) continue;
    const gaps = done.slice(1).map((a, i) => (a.startsAt.getTime() - done[i].startsAt.getTime()) / DAY).filter((g) => g >= 1);
    const last = done[done.length - 1];
    out.push({
      clientId, name: names.get(clientId)!, doneCount: done.length, lastDoneAt: last.startsAt,
      daysSince: Math.floor((now.getTime() - last.startsAt.getTime()) / DAY),
      // Um ritmo só existe com pelo menos 3 atendimentos (2 intervalos).
      usualIntervalDays: gaps.length >= 2 ? Math.round(median(gaps)) : null,
      hasFuture: list.some((a) => ACTIVE.has(a.status) && a.startsAt > now),
      lastService: last.serviceName,
    });
  }
  return out;
}

/** Limite de inatividade: o dobro do ritmo da própria pessoa (mínimo 14 dias) ou 60 dias quando não há ritmo. */
export const inactivityThreshold = (r: Pick<ClientRhythm, "usualIntervalDays">) => (r.usualIntervalDays ? Math.max(14, r.usualIntervalDays * 2) : 60);

/** Sem atendimento futuro e parados há mais tempo do que o próprio ritmo indica. */
export function inactiveClients(rhythms: ClientRhythm[]) {
  return rhythms.filter((r) => !r.hasFuture && r.daysSince >= inactivityThreshold(r)).sort((a, b) => b.doneCount - a.doneCount || b.daysSince - a.daysSince);
}

/** Já passou do intervalo habitual de retorno, mas ainda não a ponto de contar como inativo. */
export function dueForReturn(rhythms: ClientRhythm[]) {
  return rhythms
    .filter((r) => !r.hasFuture && r.usualIntervalDays != null && r.daysSince >= r.usualIntervalDays && r.daysSince < inactivityThreshold(r))
    .sort((a, b) => b.daysSince / b.usualIntervalDays! - a.daysSince / a.usualIntervalDays!);
}

// ---------- Previsão de demanda ----------

export type Forecast = { enough: boolean; weeks: number; sample: number; days: { date: Date; weekday: number; label: string; average: number; booked: number; expectedMore: number }[]; expectedTotal: number; bookedTotal: number };

/**
 * Projeção simples e transparente dos próximos 7 dias: para cada dia, a média
 * de atendimentos marcados no mesmo dia da semana nas últimas `weeks` semanas,
 * comparada ao que já está na agenda. É uma média histórica, não uma promessa.
 */
export function forecast(appts: ApptLite[], now: Date, tz: string, weeks = 8): Forecast {
  const since = addDays(now, -weeks * 7);
  const history = appts.filter((a) => HELD.has(a.status) && a.startsAt >= since && a.startsAt < now);
  const perWeekday = Array(7).fill(0) as number[];
  for (const a of history) perWeekday[weekdayOf(a.startsAt, tz)]++;
  const keyOf = (d: Date) => formatInTimeZone(d, tz, "yyyy-MM-dd");
  const days = Array.from({ length: 7 }, (_, i) => {
    const date = addDays(now, i + 1);
    const weekday = weekdayOf(date, tz);
    const booked = appts.filter((a) => HELD.has(a.status) && a.startsAt > now && keyOf(a.startsAt) === keyOf(date)).length;
    const average = Math.round((perWeekday[weekday] / weeks) * 10) / 10;
    return { date, weekday, label: WEEKDAYS[weekday], average, booked, expectedMore: Math.max(0, Math.round(average - booked)) };
  });
  return { enough: history.length >= MIN_SAMPLE, weeks, sample: history.length, days, expectedTotal: Math.round(days.reduce((s, d) => s + Math.max(d.average, d.booked), 0)), bookedTotal: days.reduce((s, d) => s + d.booked, 0) };
}

// ---------- Conflitos ----------

export type Conflict = { kind: "overlap" | "blocked"; a: ApptLite; b?: ApptLite };

/** Atendimentos ativos que se sobrepõem (encaixes) ou que caem dentro de um bloqueio. */
export function conflicts(appts: ApptLite[], timeOff: { startsAt: Date; endsAt: Date }[], now: Date): Conflict[] {
  const upcoming = appts.filter((a) => ACTIVE.has(a.status) && a.endsAt > now).sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
  const out: Conflict[] = [];
  for (let i = 0; i < upcoming.length; i++) {
    for (let j = i + 1; j < upcoming.length && upcoming[j].startsAt < upcoming[i].endsAt; j++) out.push({ kind: "overlap", a: upcoming[i], b: upcoming[j] });
    if (timeOff.some((t) => upcoming[i].startsAt < t.endsAt && upcoming[i].endsAt > t.startsAt)) out.push({ kind: "blocked", a: upcoming[i] });
  }
  return out;
}

// ---------- Produtividade ----------

export type Productivity = { done: number; noShow: number; canceled: number; revenueCents: number; hours: number; avgTicketCents: number; uniqueClients: number };

export function productivity(appts: ApptLite[], from: Date, to: Date): Productivity {
  const inRange = appts.filter((a) => a.startsAt >= from && a.startsAt < to);
  const done = inRange.filter((a) => a.status === "DONE");
  const revenueCents = done.reduce((s, a) => s + a.priceCents, 0);
  return {
    done: done.length,
    noShow: inRange.filter((a) => a.status === "NO_SHOW").length,
    canceled: inRange.filter((a) => a.status === "CANCELED_BY_CLIENT" || a.status === "CANCELED_BY_PROFESSIONAL").length,
    revenueCents,
    hours: Math.round((done.reduce((s, a) => s + a.durationMin, 0) / 60) * 10) / 10,
    avgTicketCents: done.length ? Math.round(revenueCents / done.length) : 0,
    uniqueClients: new Set(done.map((a) => a.clientId)).size,
  };
}

/** Variação percentual entre dois períodos (null quando não há base de comparação). */
export const delta = (current: number, previous: number) => (previous > 0 ? Math.round(((current - previous) / previous) * 100) : null);

// ---------- Sugestões de horário ----------

/**
 * Ordena horários livres pelo que costuma funcionar melhor: primeiro os que
 * encostam em outro atendimento (evitam buracos na agenda), depois os dias da
 * semana e períodos em que a pessoa já veio. Devolve os melhores com o motivo.
 */
export function suggestSlots(slots: Date[], dayAppts: { startsAt: Date; endsAt: Date }[], clientHistory: Date[], tz: string, max = 3) {
  const favWeekdays = new Map<number, number>();
  const favHours = new Map<number, number>();
  for (const d of clientHistory) {
    favWeekdays.set(weekdayOf(d, tz), (favWeekdays.get(weekdayOf(d, tz)) ?? 0) + 1);
    favHours.set(hourOf(d, tz), (favHours.get(hourOf(d, tz)) ?? 0) + 1);
  }
  const scored = slots.map((s) => {
    const adjacent = dayAppts.some((a) => Math.abs(a.endsAt.getTime() - s.getTime()) <= 30 * 60_000 || Math.abs(a.startsAt.getTime() - s.getTime()) <= 90 * 60_000);
    const wd = favWeekdays.get(weekdayOf(s, tz)) ?? 0;
    const hr = favHours.get(hourOf(s, tz)) ?? 0;
    const reasons = [adjacent ? "encosta em outro atendimento" : null, wd && hr ? "mesmo dia e horário de outras vezes" : wd ? "mesmo dia da semana de outras vezes" : hr ? "mesmo horário de outras vezes" : null].filter(Boolean) as string[];
    return { slot: s, score: (adjacent ? 2 : 0) + Math.min(3, wd) + Math.min(3, hr), reasons };
  });
  return scored.filter((s) => s.score > 0).sort((a, b) => b.score - a.score || a.slot.getTime() - b.slot.getTime()).slice(0, max);
}
