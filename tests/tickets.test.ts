import { afterAll, beforeAll, describe, expect, it } from "vitest";
import bcrypt from "bcryptjs";
import { db } from "@/lib/db";
import { consumeTempPassword, generateTempPassword, openPasswordTicket, rejectTicket, resolveTicket, sameName, setOwnPassword } from "@/lib/tickets";
import { makeOrg } from "./helpers";

// Recuperação de senha por chamado: integração com o banco.
let t: Awaited<ReturnType<typeof makeOrg>>;
let adminId: string;
const cleanup: string[] = [];

beforeAll(async () => {
  t = await makeOrg("chamado");
  const admin = await db.user.create({ data: { email: `adm-${Date.now()}@teste.dev`, name: "Admin Teste", role: "PLATFORM_ADMIN", passwordHash: "x" } });
  adminId = admin.id;
});
afterAll(async () => {
  await db.passwordTicket.deleteMany({ where: { email: { in: cleanup } } });
  await db.user.delete({ where: { id: adminId } });
  await t.cleanup();
  await db.$disconnect();
});

const fresh = (id: string) => db.user.findUniqueOrThrow({ where: { id } });
/** Cliente com conta e nome completo (o helper usa o nome no e-mail, então o nome vem depois). */
async function person(tag: string, name: string) {
  const c = await t.makeClient(tag);
  await db.user.update({ where: { id: c.user.id }, data: { name } });
  return c;
}

describe("chamado de recuperação de senha", () => {
  it("compara nomes sem diferenciar maiúsculas, acentos e espaços", () => {
    expect(sameName("José da Silva", "  jose  DA silva ")).toBe(true);
    expect(sameName("José da Silva", "José Silva")).toBe(false);
    expect(sameName("", "")).toBe(false);
  });

  it("a senha gerada é forte e não se repete", () => {
    const a = generateTempPassword(), b = generateTempPassword();
    expect(a).toMatch(/^[A-Za-z2-9]{4}-[A-Za-z2-9]{4}-[A-Za-z2-9]{4}$/);
    expect(a).not.toBe(b);
  });

  it("abre o chamado, avisa os admins e não duplica; responde igual para conta que não existe", async () => {
    const c = await person("mariachamado", "Maria Chamado");
    cleanup.push(c.user.email, "ninguem-chamado@teste.dev");
    const r1 = await openPasswordTicket(` ${c.user.email.toUpperCase()} `, "maria chamado");
    expect(r1.ok && r1.ticket.nameMatches && r1.ticket.userId === c.user.id).toBe(true);
    expect(await db.notification.count({ where: { userId: adminId, title: "Chamado de recuperação de senha" } })).toBe(1);
    const r2 = await openPasswordTicket(c.user.email, "Outro Nome");
    expect(r2.ok && r2.ticket.id === (r1.ok && r1.ticket.id) && !r2.ticket.nameMatches).toBe(true);
    expect(await db.passwordTicket.count({ where: { email: c.user.email, status: "OPEN" } })).toBe(1);

    const ghost = await openPasswordTicket("ninguem-chamado@teste.dev", "Fulano de Tal");
    expect(ghost.ok && ghost.ticket.userId === null).toBe(true);
    expect((await resolveTicket(ghost.ok ? ghost.ticket.id : "", adminId)).ok).toBe(false);
    expect((await openPasswordTicket("invalido", "x")).ok).toBe(false);
  });

  it("senha de uso único: entra uma vez, obriga a criar a nova, e a antiga segue valendo até lá", async () => {
    const c = await person("usounico", "Uso Unico");
    cleanup.push(c.user.email);
    const oldHash = await bcrypt.hash("senha antiga 123", 4);
    await db.user.update({ where: { id: c.user.id }, data: { passwordHash: oldHash } });
    const tk = await openPasswordTicket(c.user.email, "Uso Unico");
    const res = await resolveTicket(tk.ok ? tk.ticket.id : "", adminId);
    if (!res.ok) throw new Error(res.error);
    // Só o hash é guardado, e a senha antiga não foi tocada.
    const u = await fresh(c.user.id);
    expect(u.tempPasswordHash).not.toBe(res.password);
    expect(u.passwordHash).toBe(oldHash);
    expect(u.mustChangePassword).toBe(false);
    // Chamado já atendido não gera outra senha.
    expect((await resolveTicket(tk.ok ? tk.ticket.id : "", adminId)).ok).toBe(false);

    expect(await consumeTempPassword(u, "senha-errada")).toBe(false);
    // Duas entradas simultâneas com a mesma senha: só uma vale.
    const [a, b] = await Promise.all([consumeTempPassword(u, res.password), consumeTempPassword(u, res.password)]);
    expect([a, b].filter(Boolean)).toHaveLength(1);
    const after = await fresh(c.user.id);
    expect(after.mustChangePassword).toBe(true);
    expect(after.tempPasswordHash).toBeNull();
    expect(await consumeTempPassword(after, res.password)).toBe(false);

    expect((await setOwnPassword(c.user.id, "curta")).ok).toBe(false);
    expect((await setOwnPassword(c.user.id, "minha senha nova 9")).ok).toBe(true);
    const done = await fresh(c.user.id);
    expect(done.mustChangePassword).toBe(false);
    expect(await bcrypt.compare("minha senha nova 9", done.passwordHash)).toBe(true);
    expect(await db.auditLog.count({ where: { entityId: c.user.id, action: { in: ["admin.temp_password_issued", "auth.temp_password_used", "auth.password_set_after_temp"] } } })).toBe(3);
  });

  it("senha vencida não entra; conta suspensa não recebe senha; recusar não muda a conta", async () => {
    const c = await person("vencida", "Vencida Teste");
    cleanup.push(c.user.email);
    const tk = await openPasswordTicket(c.user.email, "Vencida Teste");
    const res = await resolveTicket(tk.ok ? tk.ticket.id : "", adminId);
    if (!res.ok) throw new Error(res.error);
    await db.user.update({ where: { id: c.user.id }, data: { tempPasswordExpiresAt: new Date(Date.now() - 1000) } });
    expect(await consumeTempPassword(await fresh(c.user.id), res.password)).toBe(false);

    await db.user.update({ where: { id: c.user.id }, data: { disabledAt: new Date() } });
    const tk2 = await openPasswordTicket(c.user.email, "Vencida Teste");
    expect((await resolveTicket(tk2.ok ? tk2.ticket.id : "", adminId)).ok).toBe(false);
    expect(await rejectTicket(tk2.ok ? tk2.ticket.id : "", adminId)).toBe(true);
    expect(await rejectTicket(tk2.ok ? tk2.ticket.id : "", adminId)).toBe(false);
  });
});
