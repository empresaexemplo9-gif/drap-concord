import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { book, bookSeries, BookingError, cancelByClient, cancelSeriesFrom, canTransition, isSlotAvailable, reschedule, seriesDates } from "@/lib/booking";
import { joinWaitlist, matches, periodOf, sweepWaitlist } from "@/lib/waitlist";
import { futureAt, makeOrg } from "./helpers";

// Integração: requer o banco. Agenda transacional, concorrência, séries e lista de espera.
let t: Awaited<ReturnType<typeof makeOrg>>;

beforeAll(async () => {
  t = await makeOrg("agenda");
});
afterAll(async () => {
  await t.cleanup();
  await db.$disconnect();
});

describe("concorrência", () => {
  it("vinte pessoas disputam o mesmo horário: só uma reserva", async () => {
    const slot = futureAt(3, 10);
    const people = await Promise.all(Array.from({ length: 20 }, (_, i) => t.makeClient(`corrida${i}`)));
    const results = await Promise.allSettled(people.map((p) => book({ professionalId: t.pro.id, serviceId: t.service.id, clientId: p.client.id, startsAt: slot })));
    const ok = results.filter((r) => r.status === "fulfilled");
    const failed = results.filter((r) => r.status === "rejected") as PromiseRejectedResult[];
    expect(ok).toHaveLength(1);
    // Quem perdeu recebe a mensagem de negócio, nunca um erro interno.
    expect(failed.every((f) => f.reason instanceof BookingError)).toBe(true);
    expect(await db.appointment.count({ where: { professionalId: t.pro.id, startsAt: slot, status: { in: ["PENDING", "CONFIRMED"] } } })).toBe(1);
  });

  it("horários que se sobrepõem em parte também não passam juntos", async () => {
    const a = await t.makeClient("parcialA");
    const b = await t.makeClient("parcialB");
    const results = await Promise.allSettled([
      book({ professionalId: t.pro.id, serviceId: t.service.id, clientId: a.client.id, startsAt: futureAt(4, 14, 0) }),
      book({ professionalId: t.pro.id, serviceId: t.service.id, clientId: b.client.id, startsAt: futureAt(4, 14, 30) }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  });

  it("remarcações simultâneas para o mesmo horário: só uma vence, e ninguém perde o atendimento", async () => {
    const a = await t.makeClient("remA");
    const b = await t.makeClient("remB");
    const apA = await book({ professionalId: t.pro.id, serviceId: t.service.id, clientId: a.client.id, startsAt: futureAt(5, 9) });
    const apB = await book({ professionalId: t.pro.id, serviceId: t.service.id, clientId: b.client.id, startsAt: futureAt(5, 11) });
    const target = futureAt(5, 15);
    const res = await Promise.allSettled([
      reschedule(apA.id, target, { userId: t.proUser.id, byProfessional: true }),
      reschedule(apB.id, target, { userId: t.proUser.id, byProfessional: true }),
    ]);
    expect(res.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const active = await db.appointment.findMany({ where: { clientId: { in: [a.client.id, b.client.id] }, status: { in: ["PENDING", "CONFIRMED"] } } });
    expect(active).toHaveLength(2);
    expect(active.filter((x) => x.startsAt.getTime() === target.getTime())).toHaveLength(1);
  });
});

describe("regras do agendamento", () => {
  it("cliente só agenda em horário livre da disponibilidade", async () => {
    const c = await t.makeClient("regra");
    await expect(book({ professionalId: t.pro.id, serviceId: t.service.id, clientId: c.client.id, startsAt: futureAt(6, 3) })).rejects.toThrow(BookingError);
    await expect(book({ professionalId: t.pro.id, serviceId: t.service.id, clientId: c.client.id, startsAt: futureAt(6, 10, 7) })).rejects.toThrow(BookingError);
    await expect(book({ professionalId: t.pro.id, serviceId: t.service.id, clientId: c.client.id, startsAt: new Date("x") })).rejects.toThrow(BookingError);
  });

  it("bloqueio na agenda tira o horário da lista", async () => {
    const start = futureAt(7, 9);
    await db.timeOff.create({ data: { professionalId: t.pro.id, startsAt: start, endsAt: futureAt(7, 12) } });
    expect(await isSlotAvailable(t.pro.id, t.service.id, futureAt(7, 10))).toBe(false);
    expect(await isSlotAvailable(t.pro.id, t.service.id, futureAt(7, 12))).toBe(true);
  });

  it("cliente de outra organização não é aceito", async () => {
    const other = await makeOrg("intruso");
    const intruder = await other.makeClient("intruso");
    await expect(book({ professionalId: t.pro.id, serviceId: t.service.id, clientId: intruder.client.id, startsAt: futureAt(8, 10), byProfessional: true })).rejects.toThrow(BookingError);
    await expect(book({ professionalId: t.pro.id, serviceId: other.service.id, clientId: intruder.client.id, startsAt: futureAt(8, 10), byProfessional: true })).rejects.toThrow(BookingError);
    await other.cleanup();
  });

  it("transições de status: cancelado e remarcado são finais", () => {
    expect(canTransition("PENDING", "CONFIRMED")).toBe(true);
    expect(canTransition("CONFIRMED", "DONE")).toBe(true);
    expect(canTransition("DONE", "NO_SHOW")).toBe(true);
    expect(canTransition("DONE", "PENDING")).toBe(false);
    expect(canTransition("CANCELED_BY_CLIENT", "CONFIRMED")).toBe(false);
    expect(canTransition("RESCHEDULED", "DONE")).toBe(false);
    expect(canTransition("DONE", "DONE")).toBe(false);
  });

  it("remarcar leva a triagem junto e mantém o histórico", async () => {
    const c = await t.makeClient("triagem");
    const ap = await book({ professionalId: t.pro.id, serviceId: t.service.id, clientId: c.client.id, startsAt: futureAt(9, 10) });
    await db.triageResponse.create({ data: { orgId: t.org.id, professionalId: t.pro.id, clientId: c.client.id, appointmentId: ap.id, careTypeKey: "k", careTypeName: "K", answers: {}, outcome: {} } });
    const next = await reschedule(ap.id, futureAt(9, 16), { userId: c.user.id, byProfessional: false });
    expect((await db.triageResponse.findFirstOrThrow({ where: { clientId: c.client.id } })).appointmentId).toBe(next.id);
    const old = await db.appointment.findUniqueOrThrow({ where: { id: ap.id } });
    expect(old.status).toBe("RESCHEDULED");
    expect(old.rescheduledToId).toBe(next.id);
    await expect(reschedule(ap.id, futureAt(9, 18), { userId: c.user.id, byProfessional: false })).rejects.toThrow(BookingError);
  });
});

describe("séries recorrentes", () => {
  it("mantém o horário local e respeita o limite de ocorrências", () => {
    const dates = seriesDates(new Date("2026-02-10T13:00:00Z"), "WEEKLY", 4, "America/New_York");
    // Nova York muda para o horário de verão em 8 de março: o horário local (8h) se mantém.
    const local = dates.map((d) => new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric", hour12: false }).format(d));
    expect(new Set(local).size).toBe(1);
    expect(seriesDates(new Date("2026-02-10T13:00:00Z"), "WEEKLY", 5, "America/New_York")[4].toISOString()).toBe("2026-03-10T12:00:00.000Z");
    expect(seriesDates(new Date(), "WEEKLY", 999, "America/Sao_Paulo")).toHaveLength(26);
    expect(seriesDates(new Date("2026-01-05T12:00:00Z"), "BIWEEKLY", 3, "America/Sao_Paulo").map((d) => d.toISOString().slice(0, 10))).toEqual(["2026-01-05", "2026-01-19", "2026-02-02"]);
  });

  it("cria as datas livres, pula as ocupadas e cancela dali em diante", async () => {
    const a = await t.makeClient("serieA");
    const b = await t.makeClient("serieB");
    const first = futureAt(20, 17);
    // Ocupa a 2ª data da série com outra pessoa.
    await book({ professionalId: t.pro.id, serviceId: t.service.id, clientId: b.client.id, startsAt: new Date(first.getTime() + 7 * 86_400_000), byProfessional: true });
    const { created, skipped, seriesId } = await bookSeries({ professionalId: t.pro.id, serviceId: t.service.id, clientId: a.client.id, startsAt: first, frequency: "WEEKLY", count: 4 });
    expect(created).toHaveLength(3);
    expect(skipped).toHaveLength(1);
    expect(created.every((c) => c.seriesId === seriesId && c.status === "CONFIRMED")).toBe(true);
    const n = await cancelSeriesFrom(t.org.id, created[1].id, t.proUser.id);
    expect(n).toBe(2);
    expect((await db.appointment.findUniqueOrThrow({ where: { id: created[0].id } })).status).toBe("CONFIRMED");
    // Outra organização não cancela a série.
    const other = await makeOrg("serie-intruso");
    await expect(cancelSeriesFrom(other.org.id, created[0].id, other.proUser.id)).rejects.toThrow(BookingError);
    await other.cleanup();
  });
});

describe("lista de espera", () => {
  it("combina período e janela", () => {
    const tz = "America/Sao_Paulo";
    expect(periodOf(new Date("2026-05-05T12:00:00Z"), tz)).toBe("MORNING");
    expect(periodOf(new Date("2026-05-05T18:00:00Z"), tz)).toBe("AFTERNOON");
    expect(periodOf(new Date("2026-05-05T22:00:00Z"), tz)).toBe("EVENING");
    const e = { fromDate: new Date("2026-05-01T00:00:00Z"), toDate: new Date("2026-05-10T00:00:00Z"), period: "MORNING" };
    expect(matches(e, new Date("2026-05-05T12:00:00Z"), tz)).toBe(true);
    expect(matches(e, new Date("2026-05-05T18:00:00Z"), tz)).toBe(false);
    expect(matches(e, new Date("2026-05-11T12:00:00Z"), tz)).toBe(false);
  });

  it("cancelamento avisa quem espera; quem agenda sai da fila", async () => {
    const holder = await t.makeClient("titular");
    const waiter = await t.makeClient("espera");
    const late = await t.makeClient("tarde");
    const slot = futureAt(12, 10);
    const ap = await book({ professionalId: t.pro.id, serviceId: t.service.id, clientId: holder.client.id, startsAt: slot });
    const entry = await joinWaitlist({ orgId: t.org.id, professionalId: t.pro.id, clientId: waiter.client.id, serviceId: t.service.id, period: "MORNING" });
    // Pedido que não combina (só à noite) não é avisado.
    const evening = await joinWaitlist({ orgId: t.org.id, professionalId: t.pro.id, clientId: late.client.id, serviceId: t.service.id, period: "EVENING" });
    await cancelByClient(ap.id, holder.user.id);
    expect((await db.waitlistEntry.findUniqueOrThrow({ where: { id: entry.id } })).status).toBe("NOTIFIED");
    expect((await db.waitlistEntry.findUniqueOrThrow({ where: { id: evening.id } })).status).toBe("WAITING");
    const note = await db.notification.findFirst({ where: { userId: waiter.user.id, title: "Abriu um horário" } });
    expect(note?.link).toContain(encodeURIComponent(slot.toISOString()));
    await book({ professionalId: t.pro.id, serviceId: t.service.id, clientId: waiter.client.id, startsAt: slot });
    expect((await db.waitlistEntry.findUniqueOrThrow({ where: { id: entry.id } })).status).toBe("BOOKED");
  });

  it("entrar de novo atualiza o pedido; pedidos vencidos expiram", async () => {
    const c = await t.makeClient("repete");
    const a = await joinWaitlist({ orgId: t.org.id, professionalId: t.pro.id, clientId: c.client.id, serviceId: t.service.id });
    const b = await joinWaitlist({ orgId: t.org.id, professionalId: t.pro.id, clientId: c.client.id, serviceId: t.service.id, period: "AFTERNOON" });
    expect(b.id).toBe(a.id);
    expect(b.period).toBe("AFTERNOON");
    await db.waitlistEntry.update({ where: { id: a.id }, data: { toDate: new Date(Date.now() - 1000) } });
    await sweepWaitlist();
    expect((await db.waitlistEntry.findUniqueOrThrow({ where: { id: a.id } })).status).toBe("EXPIRED");
  });

  it("não aceita serviço ou cliente de outra organização", async () => {
    const other = await makeOrg("espera-intruso");
    const x = await other.makeClient("x");
    await expect(joinWaitlist({ orgId: t.org.id, professionalId: t.pro.id, clientId: x.client.id, serviceId: t.service.id })).rejects.toThrow();
    await other.cleanup();
  });
});

describe("avaliações verificadas", () => {
  it("uma avaliação por atendimento", async () => {
    const c = await t.makeClient("avalia");
    const ap = await book({ professionalId: t.pro.id, serviceId: t.service.id, clientId: c.client.id, startsAt: futureAt(13, 10) });
    const data = { professionalId: t.pro.id, clientId: c.client.id, appointmentId: ap.id, rating: 5 };
    await db.review.create({ data });
    await expect(db.review.create({ data })).rejects.toThrow();
  });
});
