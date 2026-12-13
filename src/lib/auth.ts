import "server-only";
import { createHash, randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import { cache } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import type { UserRole } from "@prisma/client";
import { db } from "./db";
import { can, type Permission } from "./permissions";

const COOKIE = "concord_session";
const TTL_DAYS = 30;

const hash = (token: string) => createHash("sha256").update(token).digest("hex");

export const hashPassword = (pw: string) => bcrypt.hash(pw, 10);
export const verifyPassword = (pw: string, h: string) => bcrypt.compare(pw, h);

export async function createSession(userId: string, expiresAt = new Date(Date.now() + TTL_DAYS * 86_400_000)) {
  const token = randomBytes(32).toString("base64url");
  await db.session.create({ data: { id: hash(token), userId, expiresAt } });
  (await cookies()).set(COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    expires: expiresAt,
  });
}

export async function destroySession() {
  const jar = await cookies();
  const token = jar.get(COOKIE)?.value;
  if (token) await db.session.deleteMany({ where: { id: hash(token) } });
  jar.delete(COOKIE);
}

const withRelations = { memberships: true, professional: true } as const;

/** Valor de "Ver como" que representa um visitante sem login. */
export const VIEW_AS_VISITOR = "visitor";

/**
 * Sessão da requisição: quem fez login (`real`) e quem está sendo visto
 * (`acting`). São a mesma pessoa, exceto quando um admin da plataforma usa
 * "Ver como" para enxergar a plataforma do ponto de vista de outro usuário.
 */
const getSession = cache(async () => {
  const token = (await cookies()).get(COOKIE)?.value;
  if (!token) return null;
  const session = await db.session.findUnique({
    where: { id: hash(token) },
    include: { user: { include: withRelations } },
  });
  if (!session || session.expiresAt < new Date()) return null;
  const real = session.user;
  // Conta suspensa pelo admin: a sessão deixa de valer na hora.
  if (real.disabledAt) return null;
  if (session.actAsUserId && real.role === "PLATFORM_ADMIN") {
    if (session.actAsUserId === VIEW_AS_VISITOR) return { id: session.id, real, acting: null };
    const acting = await db.user.findUnique({ where: { id: session.actAsUserId }, include: withRelations });
    if (acting) return { id: session.id, real, acting };
  }
  return { id: session.id, real, acting: real as typeof real | null };
});

export async function getUser() {
  return (await getSession())?.acting ?? null;
}

/** O admin por trás do "Ver como", ou null quando ninguém está sendo personificado. */
export async function getImpersonator() {
  const s = await getSession();
  return s && s.real.id !== s.acting?.id ? s.real : null;
}

export async function startActAs(targetUserId: string) {
  const s = await getSession();
  if (!s || s.real.role !== "PLATFORM_ADMIN") return false;
  await db.session.update({ where: { id: s.id }, data: { actAsUserId: targetUserId === s.real.id ? null : targetUserId } });
  return true;
}

export async function stopActAs() {
  const s = await getSession();
  if (!s) return;
  await db.session.update({ where: { id: s.id }, data: { actAsUserId: null } });
}

export type CurrentUser = NonNullable<Awaited<ReturnType<typeof getUser>>>;

export async function requireUser(roles?: UserRole[], next = "/entrar") {
  const user = await getUser();
  if (!user) redirect(next);
  // Entrou com a senha de uso único: antes de qualquer coisa, cria a própria senha.
  if (user.mustChangePassword && !(await getImpersonator())) redirect("/definir-senha");
  if (roles && !roles.includes(user.role)) redirect("/");
  return user;
}

/**
 * Profissional logado + organização (tenant) a que pertence. Membros da equipe
 * (recepção, financeiro) entram na área do profissional da organização, com
 * as restrições do papel (ex.: recepção não vê registros sigilosos).
 */
export async function requireProfessional() {
  const user = await requireUser(["PROFESSIONAL", "PLATFORM_ADMIN"]);
  if (user.professional) {
    const membership = user.memberships.find((m) => m.orgId === user.professional!.orgId);
    if (!membership) redirect("/onboarding");
    return { user, professional: user.professional, orgId: user.professional.orgId, memberRole: membership.role };
  }
  const team = user.memberships.find((m) => m.role !== "OWNER");
  const professional = team ? await db.professional.findFirst({ where: { orgId: team.orgId }, orderBy: { createdAt: "asc" } }) : null;
  if (!team || !professional) redirect("/onboarding");
  return { user, professional, orgId: team.orgId, memberRole: team.role };
}

/** Igual a requireProfessional, mas exige uma permissão do papel na equipe. */
export async function requirePermission(permission: Permission) {
  const ctx = await requireProfessional();
  if (!can(ctx.memberRole, permission)) {
    redirect(`/app?erro=${encodeURIComponent("Seu papel na equipe não permite essa ação.")}`);
  }
  return ctx;
}

/** Encerra as outras sessões do usuário (troca de senha, suspensão). */
export async function revokeSessions(userId: string, keepCurrent = false) {
  const token = keepCurrent ? (await cookies()).get(COOKIE)?.value : undefined;
  await db.session.deleteMany({ where: { userId, ...(token ? { id: { not: hash(token) } } : {}) } });
}
