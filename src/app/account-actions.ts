"use server";

import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { db } from "@/lib/db";
import { createSession, getImpersonator, getUser, hashPassword, requireUser, revokeSessions, verifyPassword } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { clientIp, failures, rateLimit } from "@/lib/ratelimit";
import { completeReset, passwordProblem } from "@/lib/password";
import { openPasswordTicket, setOwnPassword } from "@/lib/tickets";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");

/** Troca de senha de quem está logado (qualquer tipo de conta). As outras sessões caem. */
export async function changePassword(form: FormData) {
  const user = await requireUser();
  const back = user.role === "CLIENT" ? "/minha-conta/dados" : user.role === "PLATFORM_ADMIN" ? "/admin/conta" : "/app/conta";
  const fail = (msg: string): never => redirect(`${back}?erro=${encodeURIComponent(msg)}#senha`);
  if (await getImpersonator()) fail("No “Ver como” a senha não pode ser alterada.");
  if (user.isSandbox) fail("Contas de demonstração não têm senha.");
  const key = `pwchange:${user.id}`;
  if (await failures.blocked(key, 6)) fail("Muitas tentativas. Aguarde alguns minutos.");
  const current = str(form, "current");
  const next = str(form, "password");
  if (!(await verifyPassword(current, user.passwordHash))) {
    await failures.add(key);
    fail("A senha atual não confere.");
  }
  const problem = passwordProblem(next);
  if (problem) fail(problem);
  if (next !== str(form, "confirm")) fail("A confirmação não é igual à nova senha.");
  if (next === current) fail("A nova senha precisa ser diferente da atual.");
  await db.user.update({ where: { id: user.id }, data: { passwordHash: await hashPassword(next) } });
  await revokeSessions(user.id, true);
  await failures.clear(key);
  await audit({ userId: user.id, action: "auth.password_changed", entity: "User", entityId: user.id });
  redirect(`${back}?ok=senha#senha`);
}

/** "Esqueci minha senha": abre um chamado para os admins. A resposta é sempre a mesma, exista ou não a conta. */
export async function openTicket(form: FormData) {
  const email = str(form, "email").trim().toLowerCase();
  const ip = clientIp(await headers());
  if (!(await rateLimit(`ticket-ip:${ip}`, 6, 60 * 60_000)) || !(await rateLimit(`ticket:${email}`, 3, 60 * 60_000))) {
    redirect(`/recuperar-senha?erro=${encodeURIComponent("Muitos pedidos. Aguarde um pouco e tente de novo.")}`);
  }
  const res = await openPasswordTicket(email, str(form, "name"));
  if (!res.ok) redirect(`/recuperar-senha?erro=${encodeURIComponent(res.error)}`);
  redirect("/recuperar-senha?aberto=1");
}

/** Depois de entrar com a senha de uso único: cria a senha definitiva. */
export async function definePassword(form: FormData) {
  const user = await getUser();
  if (!user) redirect("/entrar");
  if (!user.mustChangePassword || (await getImpersonator())) redirect("/");
  const password = str(form, "password");
  const back = (msg: string): never => redirect(`/definir-senha?erro=${encodeURIComponent(msg)}`);
  if (password !== str(form, "confirm")) back("A confirmação não é igual à nova senha.");
  const res = await setOwnPassword(user.id, password);
  if (!res.ok) back(res.error);
  await revokeSessions(user.id, true);
  redirect(`${user.role === "CLIENT" ? "/minha-conta" : user.role === "PLATFORM_ADMIN" ? "/admin" : user.professional ? "/app" : "/onboarding"}?senha=ok`);
}

export async function resetPassword(form: FormData) {
  const token = str(form, "token");
  const password = str(form, "password");
  const back = (msg: string): never => redirect(`/redefinir-senha/${encodeURIComponent(token)}?erro=${encodeURIComponent(msg)}`);
  if (!(await rateLimit(`reset-use:${clientIp(await headers())}`, 20, 60 * 60_000))) back("Muitas tentativas. Aguarde alguns minutos.");
  if (password !== str(form, "confirm")) back("A confirmação não é igual à nova senha.");
  const res = await completeReset(token, password);
  if (!res.ok) back(res.error);
  const userId = (res as { userId: string }).userId;
  const user = await db.user.findUniqueOrThrow({ where: { id: userId }, include: { professional: true } });
  await createSession(user.id);
  redirect(`${user.role === "CLIENT" ? "/minha-conta" : user.role === "PLATFORM_ADMIN" ? "/admin" : user.professional ? "/app" : "/onboarding"}?senha=ok`);
}
