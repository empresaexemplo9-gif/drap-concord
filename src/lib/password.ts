import { createHash, randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import { db } from "./db";
import { audit } from "./audit";
import { absoluteUrl, emailEnabled, sendEmail } from "./channels/email";

// Troca e redefinição de senha. O token de redefinição vale 1 hora, serve uma
// vez e só o hash dele fica no banco.

export const RESET_TTL_MIN = 60;
export const MIN_PASSWORD = 8;
const sha = (t: string) => createHash("sha256").update(t).digest("hex");

export function passwordProblem(pw: string) {
  if (pw.length < MIN_PASSWORD) return `A senha precisa de pelo menos ${MIN_PASSWORD} caracteres.`;
  if (pw.length > 200) return "A senha é longa demais.";
  if (/^(.)\1+$/.test(pw) || ["12345678", "123456789", "password", "senha123", "qwertyui"].includes(pw.toLowerCase())) return "Escolha uma senha menos óbvia.";
  return null;
}

/** Cria um token de redefinição e devolve o link. Invalida os pedidos anteriores. */
export async function createResetLink(userId: string, createdById?: string) {
  const token = randomBytes(32).toString("base64url");
  await db.$transaction([
    db.passwordReset.deleteMany({ where: { userId, usedAt: null } }),
    db.passwordReset.create({ data: { id: sha(token), userId, createdById: createdById ?? null, expiresAt: new Date(Date.now() + RESET_TTL_MIN * 60_000) } }),
  ]);
  return absoluteUrl(`/redefinir-senha/${token}`);
}

/**
 * Pedido de "esqueci minha senha". A resposta é sempre a mesma, exista ou não
 * a conta, para não revelar quem tem cadastro. Só envia se o e-mail estiver
 * configurado; sem ele, o suporte gera o link pelo painel admin.
 */
export async function requestPasswordReset(email: string) {
  if (!emailEnabled()) return { sent: false as const };
  const user = await db.user.findUnique({ where: { email: email.trim().toLowerCase() } });
  if (user && !user.isSandbox && !user.disabledAt) {
    const link = await createResetLink(user.id);
    const res = await sendEmail({ to: user.email, subject: "Redefinir sua senha", text: `Recebemos um pedido para redefinir a senha da sua conta.\nO link vale por ${RESET_TTL_MIN} minutos e só pode ser usado uma vez. Se não foi você, ignore este e-mail.`, link, linkLabel: "Criar nova senha" });
    if (!res.ok) console.error(`[email] redefinição de senha não enviada (${res.reason})`);
    await audit({ userId: user.id, action: "auth.reset_requested", entity: "User", entityId: user.id });
  }
  return { sent: true as const };
}

export async function findReset(token: string) {
  const r = await db.passwordReset.findUnique({ where: { id: sha(token) }, include: { user: { select: { id: true, name: true, email: true, disabledAt: true, isSandbox: true } } } });
  return r && !r.usedAt && r.expiresAt > new Date() && !r.user.disabledAt && !r.user.isSandbox ? r : null;
}

/** Conclui a redefinição: troca a senha, gasta o token e derruba todas as sessões. */
export async function completeReset(token: string, newPassword: string) {
  const problem = passwordProblem(newPassword);
  if (problem) return { ok: false as const, error: problem };
  const r = await findReset(token);
  if (!r) return { ok: false as const, error: "Este link expirou ou já foi usado. Peça um novo." };
  const passwordHash = await bcrypt.hash(newPassword, 10);
  // Gasta o token de forma atômica: dois envios simultâneos, só um vale.
  const used = await db.passwordReset.updateMany({ where: { id: r.id, usedAt: null }, data: { usedAt: new Date() } });
  if (!used.count) return { ok: false as const, error: "Este link expirou ou já foi usado. Peça um novo." };
  await db.$transaction([
    db.user.update({ where: { id: r.userId }, data: { passwordHash, mustChangePassword: false, tempPasswordHash: null, tempPasswordExpiresAt: null } }),
    db.session.deleteMany({ where: { userId: r.userId } }),
    db.rateLimit.deleteMany({ where: { key: `fail:login:${r.user.email}` } }),
  ]);
  await audit({ userId: r.userId, action: "auth.password_reset", entity: "User", entityId: r.userId, meta: { by: r.createdById ? "admin_link" : "self" } });
  return { ok: true as const, userId: r.userId };
}
