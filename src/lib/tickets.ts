import { randomInt } from "node:crypto";
import bcrypt from "bcryptjs";
import { db } from "./db";
import { audit } from "./audit";
import { notify } from "./notify";
import { passwordProblem } from "./password";

// Recuperação de senha por chamado. A pessoa informa o e-mail e o nome
// completo do cadastro; os admins da plataforma recebem o chamado, conferem e
// geram uma SENHA DE USO ÚNICO. Com ela a pessoa entra uma vez e é obrigada a
// criar a própria senha. A senha antiga continua valendo até lá: um chamado
// falso não tira ninguém da própria conta.

export const TEMP_TTL_HOURS = 24;
export const TICKET_STATUS: Record<string, string> = { OPEN: "Aberto", RESOLVED: "Atendido", REJECTED: "Recusado" };

/** Compara nomes ignorando maiúsculas, acentos e espaços repetidos. */
export function sameName(a: string, b: string) {
  const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
  return norm(a) !== "" && norm(a) === norm(b);
}

/**
 * Abre o chamado. Não revela a quem pede se a conta existe: o resultado é
 * sempre o mesmo. Um chamado aberto por e-mail de cada vez (pedir de novo
 * atualiza o existente).
 */
export async function openPasswordTicket(emailRaw: string, nameRaw: string) {
  const email = emailRaw.trim().toLowerCase().slice(0, 200);
  const name = nameRaw.trim().replace(/\s+/g, " ").slice(0, 120);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || name.length < 3) return { ok: false as const, error: "Informe o e-mail e o nome completo do cadastro." };
  const user = await db.user.findUnique({ where: { email }, select: { id: true, name: true, isSandbox: true } });
  const real = user && !user.isSandbox ? user : null;
  const data = { name, userId: real?.id ?? null, nameMatches: real ? sameName(real.name, name) : false };
  const existing = await db.passwordTicket.findFirst({ where: { email, status: "OPEN" } });
  const ticket = existing ? await db.passwordTicket.update({ where: { id: existing.id }, data }) : await db.passwordTicket.create({ data: { email, ...data } });
  if (!existing) {
    const admins = await db.user.findMany({ where: { role: "PLATFORM_ADMIN", disabledAt: null, isSandbox: false }, select: { id: true } });
    for (const a of admins) {
      await notify(a.id, "Chamado de recuperação de senha", `${name} pediu uma nova senha.${real ? (data.nameMatches ? "" : " O nome não confere com o cadastro.") : " Não há conta com o e-mail informado."}`, "/admin/chamados", {
        email: { subject: "Novo chamado de recuperação de senha", text: "Há um novo chamado de recuperação de senha aguardando no painel de administração.", linkLabel: "Abrir chamados" },
      });
    }
    await audit({ userId: real?.id, action: "auth.ticket_opened", entity: "PasswordTicket", entityId: ticket.id });
  }
  return { ok: true as const, ticket };
}

// Sem caracteres que se confundem (0/O, 1/l/I).
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
export function generateTempPassword() {
  const chars = Array.from({ length: 12 }, () => ALPHABET[randomInt(ALPHABET.length)]);
  return `${chars.slice(0, 4).join("")}-${chars.slice(4, 8).join("")}-${chars.slice(8).join("")}`;
}

/** O admin atende o chamado: gera a senha de uso único (devolvida uma única vez, só o hash é guardado). */
export async function resolveTicket(ticketId: string, adminId: string) {
  const ticket = await db.passwordTicket.findFirst({ where: { id: ticketId, status: "OPEN" }, include: { user: { select: { id: true, disabledAt: true, isSandbox: true } } } });
  if (!ticket) return { ok: false as const, error: "Esse chamado já foi encerrado." };
  if (!ticket.user || ticket.user.isSandbox) return { ok: false as const, error: "Não existe conta com o e-mail deste chamado." };
  if (ticket.user.disabledAt) return { ok: false as const, error: "A conta está suspensa. Reative antes de gerar a senha." };
  const password = generateTempPassword();
  const expiresAt = new Date(Date.now() + TEMP_TTL_HOURS * 3_600_000);
  await db.$transaction([
    db.user.update({ where: { id: ticket.user.id }, data: { tempPasswordHash: await bcrypt.hash(password, 10), tempPasswordExpiresAt: expiresAt } }),
    db.passwordTicket.update({ where: { id: ticket.id }, data: { status: "RESOLVED", resolvedById: adminId, resolvedAt: new Date() } }),
    db.rateLimit.deleteMany({ where: { key: `fail:login:${ticket.email}` } }),
  ]);
  await audit({ userId: adminId, action: "admin.temp_password_issued", entity: "User", entityId: ticket.user.id, meta: { ticket: ticket.id, nameMatched: ticket.nameMatches } });
  return { ok: true as const, password, expiresAt, userId: ticket.user.id };
}

export async function rejectTicket(ticketId: string, adminId: string) {
  const { count } = await db.passwordTicket.updateMany({ where: { id: ticketId, status: "OPEN" }, data: { status: "REJECTED", resolvedById: adminId, resolvedAt: new Date() } });
  if (count) await audit({ userId: adminId, action: "admin.ticket_rejected", entity: "PasswordTicket", entityId: ticketId });
  return count > 0;
}

/**
 * A senha digitada é a de uso único? Se for, ela é gasta na hora (de forma
 * atômica: duas tentativas simultâneas, só uma entra) e a conta fica obrigada
 * a criar uma senha nova.
 */
export async function consumeTempPassword(user: { id: string; tempPasswordHash: string | null; tempPasswordExpiresAt: Date | null }, password: string) {
  if (!user.tempPasswordHash || !user.tempPasswordExpiresAt || user.tempPasswordExpiresAt < new Date()) return false;
  if (!(await bcrypt.compare(password, user.tempPasswordHash))) return false;
  const { count } = await db.user.updateMany({ where: { id: user.id, tempPasswordHash: user.tempPasswordHash }, data: { tempPasswordHash: null, tempPasswordExpiresAt: null, mustChangePassword: true } });
  if (count) await audit({ userId: user.id, action: "auth.temp_password_used", entity: "User", entityId: user.id });
  return count > 0;
}

/** Cria a senha definitiva depois de entrar com a de uso único. */
export async function setOwnPassword(userId: string, newPassword: string) {
  const problem = passwordProblem(newPassword);
  if (problem) return { ok: false as const, error: problem };
  await db.user.update({ where: { id: userId }, data: { passwordHash: await bcrypt.hash(newPassword, 10), mustChangePassword: false, tempPasswordHash: null, tempPasswordExpiresAt: null } });
  await audit({ userId, action: "auth.password_set_after_temp", entity: "User", entityId: userId });
  return { ok: true as const };
}
