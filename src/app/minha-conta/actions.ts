"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser, destroySession } from "@/lib/auth";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { BookingError, cancelByClient, confirmByClient, reschedule } from "@/lib/booking";
import { fromZonedTime } from "date-fns-tz";
import { joinWaitlist, leaveWaitlist } from "@/lib/waitlist";
import { proVisibility } from "@/lib/visibility";
import { rateLimit } from "@/lib/ratelimit";
import { notify } from "@/lib/notify";

const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();

export async function confirm(form: FormData) {
  const user = await requireUser(["CLIENT"]);
  await confirmByClient(str(form, "id"), user.id);
  revalidatePath("/minha-conta");
}

export async function cancel(form: FormData) {
  const user = await requireUser(["CLIENT"]);
  try {
    await cancelByClient(str(form, "id"), user.id, str(form, "reason") || undefined);
  } catch (e) {
    if (e instanceof BookingError) redirect(`/minha-conta?erro=${encodeURIComponent(e.message)}`);
    throw e;
  }
  redirect("/minha-conta?ok=cancelado");
}

export async function rescheduleClient(form: FormData) {
  const user = await requireUser(["CLIENT"]);
  const id = str(form, "id");
  const appt = await db.appointment.findFirst({ where: { id, client: { userId: user.id } } });
  if (!appt) redirect("/minha-conta");
  try {
    await reschedule(id, new Date(str(form, "start")), { userId: user.id, byProfessional: false });
  } catch (e) {
    if (e instanceof BookingError) redirect(`/minha-conta/remarcar/${id}?erro=${encodeURIComponent(e.message)}`);
    throw e;
  }
  redirect("/minha-conta?ok=remarcado");
}

export async function review(form: FormData) {
  const user = await requireUser(["CLIENT"]);
  const id = str(form, "id");
  const appt = await db.appointment.findFirst({ where: { id, status: "DONE", client: { userId: user.id } }, include: { review: { select: { id: true } } } });
  if (!appt) redirect("/minha-conta");
  if (appt!.review) redirect("/minha-conta?erro=" + encodeURIComponent("Você já avaliou esse atendimento."));
  const rating = Math.round(Number(str(form, "rating")));
  if (!(rating >= 1 && rating <= 5)) redirect(`/minha-conta/avaliar/${id}?erro=${encodeURIComponent("Escolha uma nota de 1 a 5.")}`);
  // Avaliação verificada: ligada a um atendimento realizado, uma por atendimento.
  // Passa por moderação antes de aparecer na vitrine.
  try {
    await db.review.create({ data: { professionalId: appt!.professionalId, clientId: appt!.clientId, appointmentId: appt!.id, rating, comment: str(form, "comment").slice(0, 1000) || null } });
  } catch {
    redirect("/minha-conta?erro=" + encodeURIComponent("Você já avaliou esse atendimento."));
  }
  await audit({ orgId: appt!.orgId, userId: user.id, action: "review.created", entity: "Appointment", entityId: appt!.id });
  redirect("/minha-conta?ok=avaliado");
}

/** Entra na lista de espera de um profissional (precisa ser cliente dele ou virar agora). */
export async function joinWaitlistClient(form: FormData) {
  const slug = str(form, "slug");
  const serviceId = str(form, "serviceId");
  const user = await requireUser(["CLIENT"], `/entrar?next=${encodeURIComponent(`/p/${slug}/agendar?servico=${serviceId}`)}`);
  const pro = await db.professional.findFirst({ where: { slug, ...(await proVisibility()) } });
  if (!pro) redirect("/");
  const back = `/p/${slug}/agendar?servico=${serviceId}`;
  if (!(await rateLimit(`waitlist:${user.id}`, 10, 60 * 60_000))) redirect(`${back}&erro=${encodeURIComponent("Muitas tentativas. Aguarde alguns minutos.")}`);
  const existing = await db.client.findFirst({ where: { orgId: pro!.orgId, userId: user.id } });
  if (existing?.tags.includes("bloqueado")) redirect(`${back}&erro=${encodeURIComponent("Novos agendamentos estão bloqueados. Fale com o profissional.")}`);
  const client = existing ?? (await db.client.create({ data: { orgId: pro!.orgId, userId: user.id, name: user.name, email: user.email, phone: user.phone, stage: "LEAD", tags: ["lista-de-espera"] } }));
  const tz = pro!.timezone;
  const from = str(form, "fromDate") ? fromZonedTime(`${str(form, "fromDate")}T00:00:00`, tz) : undefined;
  const to = str(form, "toDate") ? fromZonedTime(`${str(form, "toDate")}T23:59:59`, tz) : undefined;
  try {
    await joinWaitlist({ orgId: pro!.orgId, professionalId: pro!.id, clientId: client.id, serviceId, fromDate: from, toDate: to, period: str(form, "period"), note: str(form, "note") });
  } catch (e) {
    redirect(`${back}&erro=${encodeURIComponent((e as Error).message)}`);
  }
  await notify(pro!.userId, "Novo pedido na lista de espera", `${client.name} quer ser avisado(a) quando abrir um horário.`, "/app/lista-de-espera");
  redirect("/minha-conta?ok=lista");
}

export async function leaveWaitlistClient(form: FormData) {
  const user = await requireUser(["CLIENT"]);
  await leaveWaitlist({ id: str(form, "id"), clientUserId: user.id });
  redirect("/minha-conta?ok=saiu-lista");
}

export async function markRead() {
  const user = await requireUser(["CLIENT"]);
  await db.notification.updateMany({ where: { userId: user.id, readAt: null }, data: { readAt: new Date() } });
  revalidatePath("/minha-conta");
}

export async function deleteAccount(form: FormData) {
  const user = await requireUser(["CLIENT"]);
  if (str(form, "confirm") !== "EXCLUIR") redirect("/minha-conta/dados?erro=Digite EXCLUIR para confirmar.");
  await audit({ userId: user.id, action: "lgpd.account_deleted", entity: "User", entityId: user.id });
  // Desvincula: registros que o profissional é obrigado a guardar ficam com ele (Client.userId vira nulo).
  await destroySession();
  await db.user.delete({ where: { id: user.id } });
  redirect("/?conta=excluida");
}
