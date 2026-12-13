import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import { buildICS } from "@/lib/calendar";
import { can, PERMISSIONS } from "@/lib/permissions";
import { cancelCharge, csvCell, ensureChargeForAppointment, financeSummary, markChargePaid, parseMoney, reopenCharge, voidChargeForAppointment, addExpense, removeExpense } from "@/lib/finance";
import { completeReset, createResetLink, findReset, passwordProblem, requestPasswordReset } from "@/lib/password";
import { emailEnabled, renderEmail, sendEmail } from "@/lib/channels/email";
import { integrations } from "@/lib/channels";
import { createFollowUp, setFollowUpDone } from "@/lib/followups";
import { runDailyRules } from "@/lib/rules/run";
import { sendReminders } from "@/lib/reminders";
import { book } from "@/lib/booking";
import { futureAt, makeOrg } from "./helpers";

let a: Awaited<ReturnType<typeof makeOrg>>, b: Awaited<ReturnType<typeof makeOrg>>;

beforeAll(async () => {
  a = await makeOrg("plat-a");
  b = await makeOrg("plat-b");
});
afterAll(async () => {
  await a.cleanup();
  await b.cleanup();
  await db.$disconnect();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("permissões por papel", () => {
  it("titular pode tudo", () => {
    for (const p of Object.keys(PERMISSIONS)) expect(can("OWNER", p as keyof typeof PERMISSIONS)).toBe(true);
  });
  it("recepção cuida da agenda, mas não do registro, do financeiro nem da página", () => {
    expect(can("RECEPTION", "agenda.manage")).toBe(true);
    expect(can("RECEPTION", "clients.manage")).toBe(true);
    expect(can("RECEPTION", "records.write")).toBe(false);
    expect(can("RECEPTION", "finance.view")).toBe(false);
    expect(can("RECEPTION", "profile.manage")).toBe(false);
    expect(can("RECEPTION", "rules.manage")).toBe(false);
  });
  it("financeiro vê finanças e relatórios, mas não mexe na agenda nem no registro", () => {
    expect(can("FINANCE", "finance.manage")).toBe(true);
    expect(can("FINANCE", "reports.view")).toBe(true);
    expect(can("FINANCE", "agenda.manage")).toBe(false);
    expect(can("FINANCE", "records.write")).toBe(false);
    expect(can("FINANCE", "insights.view")).toBe(false);
  });
  it("papel desconhecido não pode nada", () => {
    expect(can("QUALQUER", "agenda.view")).toBe(false);
  });
});

describe("financeiro", () => {
  it("lê valores em reais", () => {
    expect(parseMoney("150")).toBe(15000);
    expect(parseMoney("1.234,56")).toBe(123456);
    expect(parseMoney("R$ 89,90")).toBe(8990);
    expect(parseMoney("12.5")).toBe(1250);
    expect(parseMoney("-5")).toBeNull();
    expect(parseMoney("abc")).toBeNull();
    expect(parseMoney("")).toBeNull();
  });

  it("neutraliza fórmulas no CSV", () => {
    expect(csvCell('=HYPERLINK("http://x")')).toBe(`"'=HYPERLINK(""http://x"")"`);
    expect(csvCell("+55 11")).toBe(`"'+55 11"`);
    expect(csvCell("Ana; Maria")).toBe('"Ana; Maria"');
    expect(csvCell(null)).toBe('""');
  });

  it("atendimento realizado gera uma única conta; falta cancela; recebimento é rastreado e isolado por organização", async () => {
    const c = await a.makeClient("fin");
    const ap = await book({ professionalId: a.pro.id, serviceId: a.service.id, clientId: c.client.id, startsAt: futureAt(2, 9), byProfessional: true });
    expect(await ensureChargeForAppointment(ap.id)).toBeNull(); // ainda não realizado
    await db.appointment.update({ where: { id: ap.id }, data: { status: "DONE" } });
    const [c1, c2] = await Promise.all([ensureChargeForAppointment(ap.id), ensureChargeForAppointment(ap.id)]);
    expect(c1!.id).toBe(c2!.id);
    expect(await db.charge.count({ where: { appointmentId: ap.id } })).toBe(1);
    expect(c1!.amountCents).toBe(15000);

    // Corrigiu para falta: a conta em aberto é cancelada; voltou a realizado: reabre.
    await voidChargeForAppointment(ap.id);
    expect((await db.charge.findUniqueOrThrow({ where: { id: c1!.id } })).status).toBe("CANCELED");
    await ensureChargeForAppointment(ap.id);
    expect((await db.charge.findUniqueOrThrow({ where: { id: c1!.id } })).status).toBe("OPEN");

    // Outra organização não recebe, não cancela e não reabre a conta.
    expect(await markChargePaid(b.org.id, b.proUser.id, c1!.id, "PIX")).toBe(false);
    expect(await cancelCharge(b.org.id, b.proUser.id, c1!.id)).toBe(false);
    expect(await markChargePaid(a.org.id, a.proUser.id, c1!.id, "PIX")).toBe(true);
    expect(await markChargePaid(a.org.id, a.proUser.id, c1!.id, "CASH")).toBe(false); // já recebida
    expect(await reopenCharge(b.org.id, b.proUser.id, c1!.id)).toBe(false);
    // Conta recebida não é cancelada por uma correção de status.
    await voidChargeForAppointment(ap.id);
    expect((await db.charge.findUniqueOrThrow({ where: { id: c1!.id } })).status).toBe("PAID");

    const exp = await addExpense(a.org.id, a.proUser.id, { description: "Aluguel", category: "Aluguel", amountCents: 5000, paidAt: new Date() });
    const from = new Date(Date.now() - 86_400_000), to = new Date(Date.now() + 86_400_000);
    const s = await financeSummary(a.org.id, from, to);
    expect(s).toMatchObject({ receivedCents: 15000, expensesCents: 5000, netCents: 10000, openCents: 0, byMethod: { PIX: 15000 }, byCategory: { Aluguel: 5000 } });
    expect((await financeSummary(b.org.id, from, to)).receivedCents).toBe(0);
    expect(await removeExpense(b.org.id, b.proUser.id, exp.id)).toBe(false);
    expect(await db.auditLog.count({ where: { orgId: a.org.id, action: { in: ["charge.paid", "expense.created"] } } })).toBe(2);
  });
});

describe("calendário (iCal)", () => {
  it("gera um arquivo válido, escapa texto e dobra linhas longas", () => {
    const ics = buildICS("Agenda; teste", [{ uid: "u1", start: new Date("2026-03-01T13:00:00Z"), end: new Date("2026-03-01T14:00:00Z"), summary: "Ana, Maria; retorno\nlinha 2", description: "x".repeat(200), status: "TENTATIVE" }], new Date("2026-01-01T00:00:00Z"));
    expect(ics.startsWith("BEGIN:VCALENDAR\r\n")).toBe(true);
    expect(ics.endsWith("END:VCALENDAR\r\n")).toBe(true);
    expect(ics).toContain("DTSTART:20260301T130000Z");
    expect(ics).toContain("SUMMARY:Ana\\, Maria\; retorno\\nlinha 2");
    expect(ics).toContain("X-WR-CALNAME:Agenda\; teste");
    expect(ics).toContain("STATUS:TENTATIVE");
    for (const line of ics.split("\r\n")) expect(Buffer.byteLength(line, "utf8")).toBeLessThanOrEqual(75);
  });
});

describe("senha", () => {
  it("recusa senhas fracas", () => {
    expect(passwordProblem("curta")).toBeTruthy();
    expect(passwordProblem("12345678")).toBeTruthy();
    expect(passwordProblem("aaaaaaaaaa")).toBeTruthy();
    expect(passwordProblem("uma senha boa 42")).toBeNull();
  });

  it("link de redefinição vale uma vez, expira e derruba as sessões", async () => {
    const c = await a.makeClient("senha");
    await db.session.create({ data: { id: `s-${c.user.id}`, userId: c.user.id, expiresAt: new Date(Date.now() + 3_600_000) } });
    const link = await createResetLink(c.user.id);
    const token = link.split("/").pop()!;
    expect(await findReset(token)).not.toBeNull();
    expect(await db.passwordReset.findFirst({ where: { id: token } })).toBeNull(); // só o hash é guardado
    expect((await completeReset(token, "curta")).ok).toBe(false);
    const [r1, r2] = await Promise.all([completeReset(token, "nova senha forte 1"), completeReset(token, "nova senha forte 2")]);
    expect([r1.ok, r2.ok].filter(Boolean)).toHaveLength(1);
    expect(await db.session.count({ where: { userId: c.user.id } })).toBe(0);
    expect((await completeReset(token, "outra senha forte")).ok).toBe(false);

    // Novo pedido invalida o anterior; vencido não vale.
    const old = (await createResetLink(c.user.id)).split("/").pop()!;
    const fresh = (await createResetLink(c.user.id)).split("/").pop()!;
    expect(await findReset(old)).toBeNull();
    await db.passwordReset.updateMany({ where: { userId: c.user.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect(await findReset(fresh)).toBeNull();
    expect(await findReset("token-inexistente")).toBeNull();
  });

  it("sem e-mail configurado, não finge que enviou", async () => {
    vi.stubEnv("RESEND_API_KEY", "");
    const c = await a.makeClient("semmail");
    expect(await requestPasswordReset(c.user.email)).toEqual({ sent: false });
    expect(await db.passwordReset.count({ where: { userId: c.user.id } })).toBe(0);
  });
});

describe("canal de e-mail", () => {
  it("desligado sem configuração: nada é enviado nem simulado", async () => {
    vi.stubEnv("RESEND_API_KEY", "");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    expect(emailEnabled()).toBe(false);
    expect(await sendEmail({ to: "a@b.co", subject: "x", text: "y" })).toEqual({ ok: false, reason: "disabled" });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(integrations().find((i) => i.key === "email")?.active).toBe(false);
    expect(integrations().filter((i) => ["whatsapp", "payments", "push", "fiscal"].includes(i.key)).every((i) => !i.active)).toBe(true);
  });

  it("configurado: chama a API do provedor e relata falhas sem lançar", async () => {
    vi.stubEnv("RESEND_API_KEY", "chave-de-teste");
    vi.stubEnv("EMAIL_FROM", "Concord <nao-responda@exemplo.com>");
    vi.stubEnv("APP_URL", "https://exemplo.com/");
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ id: "msg_1" }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    expect(await sendEmail({ to: "ana@exemplo.com", subject: "Olá <b>", text: "Linha <script>", link: "/minha-conta" })).toEqual({ ok: true, id: "msg_1" });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://api.resend.com/emails");
    expect(init.headers.Authorization).toBe("Bearer chave-de-teste");
    const body = JSON.parse(init.body);
    expect(body.to).toEqual(["ana@exemplo.com"]);
    expect(body.html).toContain("https://exemplo.com/minha-conta");
    expect(body.html).not.toContain("<script>");
    expect(await sendEmail({ to: "invalido", subject: "x", text: "y" })).toMatchObject({ ok: false, reason: "invalid" });
    fetchMock.mockResolvedValueOnce(new Response("no", { status: 422 }));
    expect(await sendEmail({ to: "ana@exemplo.com", subject: "x", text: "y" })).toMatchObject({ ok: false, reason: "provider" });
    fetchMock.mockRejectedValueOnce(new Error("offline"));
    expect(await sendEmail({ to: "ana@exemplo.com", subject: "x", text: "y" })).toMatchObject({ ok: false, reason: "network" });
    expect(renderEmail({ to: "x", subject: "s", text: "t" }).text).toContain("DRAP Concord");
  });
});

describe("acompanhamentos", () => {
  it("não duplica tarefa aberta e respeita a organização", async () => {
    const c = await a.makeClient("follow");
    const f1 = await createFollowUp(a.org.id, { professionalId: a.pro.id, clientId: c.client.id, title: "Ligar para confirmar retorno", dueAt: new Date() });
    const f2 = await createFollowUp(a.org.id, { professionalId: a.pro.id, clientId: c.client.id, title: "Ligar para confirmar retorno", dueAt: new Date() });
    expect(f2.id).toBe(f1.id);
    await expect(createFollowUp(b.org.id, { professionalId: b.pro.id, clientId: c.client.id, title: "x", dueAt: new Date() })).rejects.toThrow();
    expect(await setFollowUpDone(b.org.id, b.proUser.id, f1.id, true)).toBe(false);
    expect(await setFollowUpDone(a.org.id, a.proUser.id, f1.id, true)).toBe(true);
  });
});

describe("jobs diários", () => {
  it("regra de dias sem retorno dispara uma vez por período, mesmo rodando várias vezes", async () => {
    const c = await a.makeClient("retorno");
    const rule = await db.rule.create({ data: { orgId: a.org.id, professionalId: a.pro.id, key: "retorno-10", name: "10 dias sem retorno", trigger: "DAYS_WITHOUT_RETURN", conditions: { days: 10 }, actions: [{ type: "OPEN_TASK", message: "Contatar {{client}}: {{days}} dias sem retorno" }], mode: "AUTO" } });
    const old = new Date(Date.now() - 15 * 86_400_000);
    await db.appointment.create({ data: { orgId: a.org.id, professionalId: a.pro.id, clientId: c.client.id, serviceId: a.service.id, startsAt: old, endsAt: old, status: "DONE" } });
    await runDailyRules();
    await runDailyRules();
    expect(await db.ruleEvent.count({ where: { ruleId: rule.id, clientId: c.client.id } })).toBe(1);
    // A tarefa da regra vira um acompanhamento de verdade na ficha.
    const fu = await db.followUp.findFirst({ where: { clientId: c.client.id, source: "RULE" } });
    expect(fu?.title).toContain("15 dias sem retorno");
    // Voltou e sumiu de novo: dispara para o novo período.
    const recent = new Date(Date.now() - 11 * 86_400_000);
    await db.ruleEvent.updateMany({ where: { ruleId: rule.id }, data: { createdAt: new Date(Date.now() - 13 * 86_400_000) } });
    await db.appointment.create({ data: { orgId: a.org.id, professionalId: a.pro.id, clientId: c.client.id, serviceId: a.service.id, startsAt: recent, endsAt: recent, status: "DONE" } });
    await runDailyRules();
    expect(await db.ruleEvent.count({ where: { ruleId: rule.id, clientId: c.client.id } })).toBe(2);
    await db.rule.delete({ where: { id: rule.id } });
  });

  it("lembrete sai uma vez só, e só para o que está próximo", async () => {
    const c = await a.makeClient("lembrete");
    const soon = new Date(Date.now() + 20 * 3_600_000);
    const far = new Date(Date.now() + 10 * 86_400_000);
    const mk = (startsAt: Date) => db.appointment.create({ data: { orgId: a.org.id, professionalId: a.pro.id, clientId: c.client.id, serviceId: a.service.id, startsAt, endsAt: new Date(startsAt.getTime() + 3_600_000), status: "PENDING" } });
    const near = await mk(soon);
    const later = await mk(far);
    await Promise.all([sendReminders(), sendReminders()]);
    expect(await db.notification.count({ where: { userId: c.user.id, title: "Lembrete de atendimento" } })).toBe(1);
    expect((await db.appointment.findUniqueOrThrow({ where: { id: near.id } })).reminderSentAt).not.toBeNull();
    expect((await db.appointment.findUniqueOrThrow({ where: { id: later.id } })).reminderSentAt).toBeNull();
  });
});
