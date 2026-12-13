"use server";

import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import type { Prisma } from "@prisma/client";
import { requireUser, startActAs, VIEW_AS_VISITOR } from "@/lib/auth";
import { ensureSandboxProfessional, ensureTeamMember } from "@/lib/sandbox";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { parseProfileConfig } from "@/lib/profiles/schema";
import { slugify } from "@/lib/format";
import { MAX_THEME_UPLOAD, processThemeImage } from "@/lib/themes/process";

const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const admin = () => requireUser(["PLATFORM_ADMIN"]);

async function uniqueKey(base: string) {
  let key = slugify(base) || "perfil";
  for (let i = 2; await db.professionProfile.findUnique({ where: { key } }); i++) key = `${slugify(base)}-${i}`;
  return key;
}

export async function createProfile(form: FormData) {
  const user = await admin();
  const name = str(form, "name");
  if (!name) redirect("/admin/perfis?erro=Informe o nome da profissão.");
  const template = await db.professionProfile.findUniqueOrThrow({ where: { key: "personalizado" } });
  const p = await db.professionProfile.create({
    data: { key: await uniqueKey(name), name, status: "DRAFT", version: 0, config: template.config as Prisma.InputJsonValue },
  });
  await audit({ userId: user.id, action: "profile.created", entity: "ProfessionProfile", entityId: p.id });
  redirect(`/admin/perfis/${p.id}`);
}

export async function duplicateProfile(form: FormData) {
  const user = await admin();
  const src = await db.professionProfile.findUniqueOrThrow({ where: { id: str(form, "id") } });
  const name = `${src.name} (cópia)`;
  const p = await db.professionProfile.create({
    data: { key: await uniqueKey(name), name, status: "DRAFT", version: 0, config: src.config as Prisma.InputJsonValue },
  });
  await audit({ userId: user.id, action: "profile.duplicated", entity: "ProfessionProfile", entityId: p.id, meta: { from: src.id } });
  redirect(`/admin/perfis/${p.id}`);
}

// Um botão = uma ação (o valor do botão clicado não chega de forma confiável).
export async function saveProfileDraft(form: FormData) {
  return saveProfile(form, "save");
}

export async function sendProfileToReview(form: FormData) {
  return saveProfile(form, "review");
}

export async function publishProfile(form: FormData) {
  return saveProfile(form, "publish");
}

async function saveProfile(form: FormData, intent: "save" | "review" | "publish") {
  const user = await admin();
  const id = str(form, "id");
  let json: unknown;
  try {
    json = JSON.parse(str(form, "config"));
  } catch (e) {
    redirect(`/admin/perfis/${id}?erro=${encodeURIComponent(`JSON inválido: ${(e as Error).message}`)}`);
  }
  const parsed = parseProfileConfig(json);
  if (!parsed.success) {
    const msg = parsed.error.issues.slice(0, 5).map((i) => `${i.path.join(".") || "(raiz)"}: ${i.message}`).join(" | ");
    redirect(`/admin/perfis/${id}?erro=${encodeURIComponent(msg)}`);
  }
  const current = await db.professionProfile.findUniqueOrThrow({ where: { id } });
  const name = str(form, "name") || current.name;
  const config = parsed.data as unknown as Prisma.InputJsonValue;

  if (intent === "publish") {
    const version = current.version + 1;
    await db.$transaction([
      db.professionProfile.update({ where: { id }, data: { name, config, status: "PUBLISHED", version } }),
      db.profileVersion.create({ data: { profileId: id, version, config } }),
    ]);
    await audit({ userId: user.id, action: "profile.published", entity: "ProfessionProfile", entityId: id, meta: { version } });
    redirect(`/admin/perfis/${id}?ok=publicado`);
  }
  await db.professionProfile.update({
    where: { id },
    data: { name, config, ...(intent === "review" ? { status: "REVIEW" } : current.status === "PUBLISHED" ? {} : { status: "DRAFT" }) },
  });
  await audit({ userId: user.id, action: `profile.${intent}`, entity: "ProfessionProfile", entityId: id });
  redirect(`/admin/perfis/${id}?ok=${intent === "review" ? "revisao" : "salvo"}`);
}

export async function unpublishProfile(form: FormData) {
  const user = await admin();
  const id = str(form, "id");
  await db.professionProfile.update({ where: { id }, data: { status: "DRAFT" } });
  await audit({ userId: user.id, action: "profile.unpublished", entity: "ProfessionProfile", entityId: id });
  redirect(`/admin/perfis/${id}?ok=despublicado`);
}

export async function moderateReview(form: FormData) {
  const user = await admin();
  await db.review.update({ where: { id: str(form, "id") }, data: { status: str(form, "decision") === "approve" ? "APPROVED" : "REJECTED" } });
  await audit({ userId: user.id, action: "review.moderated", entity: "Review", entityId: str(form, "id") });
  revalidatePath("/admin/moderacao");
}

export async function verifyRegistry(form: FormData) {
  const user = await admin();
  const verified = str(form, "decision") === "approve";
  await db.professional.update({ where: { id: str(form, "id") }, data: { registryVerified: verified } });
  await audit({ userId: user.id, action: "registry.verified", entity: "Professional", entityId: str(form, "id"), meta: { verified } });
  revalidatePath("/admin/moderacao");
}

export async function viewAs(form: FormData) {
  const user = await admin();
  const target = await db.user.findUnique({ where: { id: str(form, "userId") } });
  if (!target) redirect("/admin/ver-como");
  await startActAs(target.id);
  await audit({ userId: user.id, action: "admin.view_as.start", entity: "User", entityId: target.id });
  redirect(target.role === "CLIENT" ? "/minha-conta" : target.role === "PLATFORM_ADMIN" ? "/admin/perfis" : "/app");
}

// ---------- Temas das profissões ----------

async function readUpload(form: FormData, back: string) {
  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) redirect(`${back}?erro=${encodeURIComponent("Escolha uma imagem.")}`);
  if (file.size > MAX_THEME_UPLOAD) redirect(`${back}?erro=${encodeURIComponent("A imagem pode ter no máximo 4 MB.")}`);
  try {
    return await processThemeImage(Buffer.from(await file.arrayBuffer()));
  } catch (e) {
    redirect(`${back}?erro=${encodeURIComponent((e as Error).message || "Não foi possível ler a imagem.")}`);
  }
}

async function assignProfiles(themeId: string, profileIds: string[]) {
  await db.$transaction([
    db.professionProfile.updateMany({ where: { themeId, id: { notIn: profileIds } }, data: { themeId: null } }),
    db.professionProfile.updateMany({ where: { id: { in: profileIds } }, data: { themeId } }),
  ]);
}

export async function createTheme(form: FormData) {
  const user = await admin();
  const name = str(form, "name");
  if (!name) redirect(`/admin/temas?erro=${encodeURIComponent("Dê um nome ao tema.")}`);
  if (await db.professionTheme.findUnique({ where: { name } })) redirect(`/admin/temas?erro=${encodeURIComponent("Já existe um tema com esse nome.")}`);
  const img = await readUpload(form, "/admin/temas");
  const theme = await db.professionTheme.create({ data: { name, ...img!, palette: img!.palette } });
  await assignProfiles(theme.id, form.getAll("profiles").map(String));
  await audit({ userId: user.id, action: "theme.created", entity: "ProfessionTheme", entityId: theme.id });
  redirect("/admin/temas?ok=criado");
}

export async function updateTheme(form: FormData) {
  const user = await admin();
  const id = str(form, "id");
  const file = form.get("file");
  const data: Prisma.ProfessionThemeUpdateInput = { name: str(form, "name") || undefined };
  if (file instanceof File && file.size > 0) {
    const img = await readUpload(form, "/admin/temas");
    Object.assign(data, { ...img!, palette: img!.palette });
  }
  await db.professionTheme.update({ where: { id }, data });
  await assignProfiles(id, form.getAll("profiles").map(String));
  await audit({ userId: user.id, action: "theme.updated", entity: "ProfessionTheme", entityId: id });
  redirect("/admin/temas?ok=salvo");
}

export async function deleteTheme(form: FormData) {
  const user = await admin();
  const id = str(form, "id");
  await db.professionTheme.delete({ where: { id } });
  await audit({ userId: user.id, action: "theme.deleted", entity: "ProfessionTheme", entityId: id });
  redirect("/admin/temas?ok=excluido");
}

export async function viewAsVisitor() {
  const user = await admin();
  await startActAs(VIEW_AS_VISITOR);
  await audit({ userId: user.id, action: "admin.view_as.start", entity: "User", entityId: VIEW_AS_VISITOR });
  redirect("/");
}

/** Ver como uma profissão: usa a conta de prévia daquela profissão (criada se preciso). */
export async function viewAsProfession(form: FormData) {
  const user = await admin();
  const sandbox = await ensureSandboxProfessional(str(form, "profileId"));
  await startActAs(sandbox.id);
  await audit({ userId: user.id, action: "admin.view_as.start", entity: "User", entityId: sandbox.id, meta: { profession: str(form, "profileId") } });
  redirect("/app");
}

/** Ver como recepção ou financeiro da equipe de um profissional. */
export async function viewAsTeam(form: FormData) {
  const user = await admin();
  const role = str(form, "role") === "FINANCE" ? "FINANCE" : "RECEPTION";
  const member = await ensureTeamMember(str(form, "professionalId"), role);
  await startActAs(member.id);
  await audit({ userId: user.id, action: "admin.view_as.start", entity: "User", entityId: member.id, meta: { role } });
  redirect("/app");
}

// ---------- Usuários, organizações e planos ----------

const PLANS = ["TRIAL", "ESSENTIAL", "PRO", "CLINIC"] as const;
const RESET_FLASH = "concord_reset_link";

/** Suspende ou reativa uma conta. Suspender derruba as sessões abertas na hora. */
export async function setUserDisabled(form: FormData) {
  const user = await admin();
  const id = str(form, "id");
  const disable = str(form, "disable") === "1";
  const back = `/admin/usuarios?q=${encodeURIComponent(str(form, "q"))}`;
  if (id === user.id) redirect(`${back}&erro=${encodeURIComponent("Você não pode suspender a própria conta.")}`);
  const target = await db.user.findUnique({ where: { id } });
  if (!target) redirect(back);
  if (disable && target.role === "PLATFORM_ADMIN" && (await db.user.count({ where: { role: "PLATFORM_ADMIN", disabledAt: null } })) <= 1) {
    redirect(`${back}&erro=${encodeURIComponent("Precisa existir pelo menos um admin ativo.")}`);
  }
  await db.$transaction([
    db.user.update({ where: { id }, data: { disabledAt: disable ? new Date() : null } }),
    ...(disable ? [db.session.deleteMany({ where: { userId: id } }), db.professional.updateMany({ where: { userId: id }, data: { isPublic: false } })] : []),
  ]);
  await audit({ userId: user.id, action: disable ? "admin.user_suspended" : "admin.user_reactivated", entity: "User", entityId: id, meta: { reason: str(form, "reason").slice(0, 300) || null } });
  redirect(`${back}&ok=${disable ? "suspenso" : "reativado"}`);
}

/** Gera um link de redefinição de senha para o suporte enviar ao titular (vale 1 hora, uso único). */
export async function adminResetLink(form: FormData) {
  const user = await admin();
  const id = str(form, "id");
  const target = await db.user.findUnique({ where: { id } });
  if (!target || target.isSandbox) redirect("/admin/usuarios");
  const { createResetLink } = await import("@/lib/password");
  const link = await createResetLink(id, user.id);
  await audit({ userId: user.id, action: "admin.reset_link_created", entity: "User", entityId: id });
  // O link é um segredo: vai num cookie httpOnly de vida curta, lido uma vez pela página,
  // em vez de ir para a URL (histórico do navegador e logs do servidor).
  (await cookies()).set(RESET_FLASH, link, { httpOnly: true, sameSite: "strict", secure: process.env.NODE_ENV === "production", path: "/admin/usuarios", maxAge: 120 });
  redirect(`/admin/usuarios?q=${encodeURIComponent(target.email)}&link=1`);
}

export async function setOrgPlan(form: FormData) {
  const user = await admin();
  const id = str(form, "id");
  const plan = str(form, "plan") as (typeof PLANS)[number];
  if (!PLANS.includes(plan)) redirect("/admin/organizacoes");
  const trial = str(form, "trialEndsAt");
  const trialEndsAt = plan === "TRIAL" && /^\d{4}-\d{2}-\d{2}$/.test(trial) ? new Date(`${trial}T23:59:59Z`) : plan === "TRIAL" ? undefined : null;
  const before = await db.organization.findUnique({ where: { id }, select: { plan: true } });
  if (!before) redirect("/admin/organizacoes");
  await db.organization.update({ where: { id }, data: { plan, ...(trialEndsAt !== undefined ? { trialEndsAt } : {}) } });
  await audit({ orgId: id, userId: user.id, action: "admin.plan_changed", entity: "Organization", entityId: id, meta: { from: before.plan, to: plan } });
  redirect(`/admin/organizacoes?q=${encodeURIComponent(str(form, "q"))}&ok=plano`);
}

/** Oculta ou volta a exibir um profissional na vitrine (moderação). */
export async function setProfessionalPublic(form: FormData) {
  const user = await admin();
  const id = str(form, "id");
  const isPublic = str(form, "public") === "1";
  // Demonstração, prévia e contas suspensas nunca vão para a vitrine.
  const target = await db.professional.findUnique({ where: { id }, select: { user: { select: { isSandbox: true, disabledAt: true } } } });
  if (!target || (isPublic && (target.user.isSandbox || target.user.disabledAt))) redirect("/admin/organizacoes");
  await db.professional.update({ where: { id }, data: { isPublic } });
  await audit({ userId: user.id, action: isPublic ? "admin.professional_listed" : "admin.professional_unlisted", entity: "Professional", entityId: id, meta: { reason: str(form, "reason").slice(0, 300) || null } });
  redirect(`/admin/organizacoes?q=${encodeURIComponent(str(form, "q"))}&ok=${isPublic ? "listado" : "oculto"}`);
}

// ---------- Chamados de recuperação de senha ----------

const TEMP_FLASH = "concord_temp_password";

/** Atende o chamado: gera a senha de uso único, mostrada uma única vez ao admin. */
export async function issueTempPassword(form: FormData) {
  const user = await admin();
  const { resolveTicket } = await import("@/lib/tickets");
  const res = await resolveTicket(str(form, "id"), user.id);
  if (!res.ok) redirect(`/admin/chamados?erro=${encodeURIComponent(res.error)}`);
  // Segredo: vai num cookie httpOnly de vida curta, nunca na URL.
  (await cookies()).set(TEMP_FLASH, JSON.stringify({ id: str(form, "id"), password: res.password }), { httpOnly: true, sameSite: "strict", secure: process.env.NODE_ENV === "production", path: "/admin/chamados", maxAge: 300 });
  redirect(`/admin/chamados?senha=${encodeURIComponent(str(form, "id"))}`);
}

export async function dismissTicket(form: FormData) {
  const user = await admin();
  const { rejectTicket } = await import("@/lib/tickets");
  await rejectTicket(str(form, "id"), user.id);
  redirect("/admin/chamados?ok=recusado");
}
