import { describe, expect, it } from "vitest";
import { clientRhythms, conflicts, delta, dueForReturn, forecast, inactiveClients, lossPatterns, occupancy, productivity, suggestSlots, type ApptLite } from "@/lib/insights";

const tz = "America/Sao_Paulo";
const now = new Date("2026-06-15T15:00:00Z"); // segunda, 12h em São Paulo
const at = (daysFromNow: number, hour = 10) => new Date(Date.UTC(2026, 5, 15 + daysFromNow, hour + 3));
let n = 0;
const ap = (clientId: string, days: number, status: string, o: Partial<ApptLite> = {}): ApptLite => {
  const startsAt = o.startsAt ?? at(days);
  return { id: `a${n++}`, clientId, startsAt, endsAt: new Date(startsAt.getTime() + 3_600_000), createdAt: new Date(startsAt.getTime() - 5 * 86_400_000), status, durationMin: 60, priceCents: 10000, serviceName: "Sessão", ...o };
};

describe("ocupação", () => {
  it("divide o tempo marcado pelo tempo oferecido, por dia da semana", () => {
    const from = at(-7, -3), to = at(0, -3); // 7 dias
    const o = occupancy([ap("a", -7, "DONE"), ap("a", -7, "DONE", { startsAt: at(-7, 14) }), ap("b", -6, "CANCELED_BY_CLIENT")], [{ weekday: 1, startMin: 480, endMin: 720 }, { weekday: 2, startMin: 480, endMin: 720 }], from, to, tz);
    expect(o.offeredMin).toBe(480);
    expect(o.bookedMin).toBe(120);
    expect(o.overall).toBe(25);
    expect(o.perWeekday.find((w) => w.weekday === 1)?.rate).toBe(50);
    expect(o.perWeekday.find((w) => w.weekday === 2)?.rate).toBe(0);
  });
});

describe("padrões de falta", () => {
  it("fica calado com poucos dados", () => {
    const p = lossPatterns([ap("a", -1, "NO_SHOW"), ap("a", -2, "DONE")], tz);
    expect(p.enough).toBe(false);
    expect(p.findings).toEqual([]);
  });

  it("destaca só o grupo claramente acima da média", () => {
    const list: ApptLite[] = [];
    // Segundas (múltiplos de 7 dias atrás): 10 atendimentos, 6 perdidos. Quartas: 20 atendimentos, 1 perdido.
    for (let i = 1; i <= 10; i++) list.push(ap(`m${i}`, -7 * i, i <= 6 ? "NO_SHOW" : "DONE"));
    for (let i = 1; i <= 20; i++) list.push(ap(`w${i}`, -7 * i + 2, i === 1 ? "CANCELED_BY_CLIENT" : "DONE"));
    const p = lossPatterns(list, tz);
    expect(p.enough).toBe(true);
    expect(p.total).toBe(30);
    expect(p.lost).toBe(7);
    const wd = p.findings.filter((f) => f.dimension === "weekday");
    expect(wd).toHaveLength(1);
    expect(wd[0]).toMatchObject({ label: "às segundas", rate: 60, total: 10, lost: 6 });
  });
});

describe("ritmo, inativos e retorno", () => {
  const clients = [{ id: "regular", name: "Regular" }, { id: "sumido", name: "Sumido" }, { id: "novo", name: "Novo" }, { id: "agendado", name: "Agendado" }, { id: "atrasado", name: "Atrasado" }];
  const appts = [
    // Regular: a cada 7 dias, último há 7 dias, sem futuro -> no prazo de retorno, não inativo.
    ...[-28, -21, -14, -7].map((d) => ap("regular", d, "DONE")),
    // Sumido: a cada 7 dias, último há 30 dias -> inativo (>= 14).
    ...[-51, -44, -37, -30].map((d) => ap("sumido", d, "DONE")),
    // Novo: 1 atendimento há 20 dias -> sem ritmo, limite de 60 dias: não é inativo.
    ap("novo", -20, "DONE"),
    // Agendado: parado há 90 dias, mas tem horário marcado.
    ap("agendado", -90, "DONE"), ap("agendado", 3, "CONFIRMED"),
    // Atrasado: a cada 14 dias, último há 20 -> passou do ritmo, ainda não inativo (limite 28).
    ...[-48, -34, -20].map((d) => ap("atrasado", d, "DONE")),
  ];
  const rhythms = clientRhythms(appts, clients, now);

  it("calcula o intervalo habitual só com 3+ atendimentos", () => {
    expect(rhythms.find((r) => r.clientId === "regular")?.usualIntervalDays).toBe(7);
    expect(rhythms.find((r) => r.clientId === "novo")?.usualIntervalDays).toBeNull();
    expect(rhythms.find((r) => r.clientId === "agendado")?.hasFuture).toBe(true);
  });

  it("inativo = parado além do dobro do próprio ritmo e sem horário marcado", () => {
    expect(inactiveClients(rhythms).map((r) => r.clientId)).toEqual(["sumido"]);
  });

  it("sugere retorno para quem passou do ritmo mas ainda não sumiu", () => {
    expect(dueForReturn(rhythms).map((r) => r.clientId)).toEqual(["atrasado", "regular"]);
  });

  it("ignora clientes que não existem mais na organização", () => {
    expect(clientRhythms([ap("fantasma", -5, "DONE")], clients, now)).toEqual([]);
  });
});

describe("previsão", () => {
  it("usa a média do mesmo dia da semana e desconta o que já está marcado", () => {
    const hist: ApptLite[] = [];
    for (let w = 1; w <= 8; w++) for (let k = 0; k < 3; k++) hist.push(ap(`c${w}${k}`, -7 * w + 1, "DONE", { startsAt: at(-7 * w + 1, 9 + k) })); // terças: 3 por semana
    const f = forecast([...hist, ap("x", 1, "CONFIRMED")], now, tz, 8);
    expect(f.enough).toBe(true);
    const tue = f.days.find((d) => d.weekday === 2)!;
    expect(tue.average).toBe(3);
    expect(tue.booked).toBe(1);
    expect(tue.expectedMore).toBe(2);
    expect(f.days.find((d) => d.weekday === 4)!.expectedMore).toBe(0);
  });

  it("avisa quando não há histórico suficiente", () => {
    expect(forecast([ap("a", -3, "DONE")], now, tz).enough).toBe(false);
  });
});

describe("conflitos", () => {
  it("encontra sobreposições e atendimentos dentro de bloqueios", () => {
    const a = ap("a", 2, "CONFIRMED"), b = ap("b", 2, "PENDING", { startsAt: at(2, 10.5) }), c = ap("c", 4, "CONFIRMED"), old = ap("d", 2, "CANCELED_BY_CLIENT");
    const found = conflicts([a, b, c, old], [{ startsAt: at(4, 9), endsAt: at(4, 12) }], now);
    expect(found.filter((f) => f.kind === "overlap")).toHaveLength(1);
    expect(found.find((f) => f.kind === "blocked")?.a.id).toBe(c.id);
  });
});

describe("produtividade e variação", () => {
  it("soma só o que foi realizado", () => {
    const p = productivity([ap("a", -1, "DONE"), ap("a", -2, "DONE", { priceCents: 20000 }), ap("b", -3, "NO_SHOW"), ap("c", -4, "CANCELED_BY_PROFESSIONAL"), ap("d", -40, "DONE")], at(-30), now);
    expect(p).toMatchObject({ done: 2, noShow: 1, canceled: 1, revenueCents: 30000, hours: 2, avgTicketCents: 15000, uniqueClients: 1 });
    expect(delta(150, 100)).toBe(50);
    expect(delta(10, 0)).toBeNull();
  });
});

describe("sugestão de horários", () => {
  it("prefere o que encosta em outro atendimento e o hábito da pessoa", () => {
    const slots = [at(1, 8), at(1, 11), at(1, 16)];
    // Histórico em outro dia da semana (quartas, às 16h): conta só o horário.
    const s = suggestSlots(slots, [{ startsAt: at(1, 10), endsAt: at(1, 11) }], [at(-5, 16), at(-12, 16)], tz);
    expect(s.map((x) => x.slot)).toEqual([at(1, 11), at(1, 16)]);
    expect(s[0].reasons).toContain("encosta em outro atendimento");
    expect(s[1].reasons).toContain("mesmo horário de outras vezes");
    expect(suggestSlots(slots, [], [], tz)).toEqual([]);
  });
});
