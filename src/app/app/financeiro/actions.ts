"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { fromZonedTime } from "date-fns-tz";
import { requirePermission } from "@/lib/auth";
import { addExpense, cancelCharge, createCharge, markChargePaid, parseMoney, removeExpense, reopenCharge } from "@/lib/finance";

const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const fail = (msg: string): never => redirect(`/app/financeiro?erro=${encodeURIComponent(msg)}`);
const day = (s: string, tz: string) => (/^\d{4}-\d{2}-\d{2}$/.test(s) ? fromZonedTime(`${s}T12:00:00`, tz) : null);

export async function newCharge(form: FormData) {
  const { orgId, user, professional } = await requirePermission("finance.manage");
  const amountCents = parseMoney(str(form, "amount"));
  if (!amountCents) fail("Informe um valor maior que zero.");
  const description = str(form, "description");
  if (!description) fail("Descreva o que está sendo cobrado.");
  const dueAt = day(str(form, "dueAt"), professional.timezone);
  if (!dueAt) fail("Informe o vencimento.");
  try {
    await createCharge(orgId, user.id, { professionalId: professional.id, clientId: str(form, "clientId"), description, amountCents: amountCents!, dueAt: dueAt! });
  } catch (e) {
    fail((e as Error).message);
  }
  redirect("/app/financeiro?ok=conta");
}

export async function payCharge(form: FormData) {
  const { orgId, user, professional } = await requirePermission("finance.manage");
  const paidAt = day(str(form, "paidAt"), professional.timezone) ?? new Date();
  if (paidAt.getTime() > Date.now() + 86_400_000) fail("A data do recebimento não pode ser no futuro.");
  if (!(await markChargePaid(orgId, user.id, str(form, "id"), str(form, "method"), paidAt))) fail("Essa conta não está mais em aberto.");
  revalidatePath("/app/financeiro");
  redirect("/app/financeiro?ok=recebido");
}

export async function reopen(form: FormData) {
  const { orgId, user } = await requirePermission("finance.manage");
  await reopenCharge(orgId, user.id, str(form, "id"));
  redirect("/app/financeiro?ok=reaberta");
}

export async function voidCharge(form: FormData) {
  const { orgId, user } = await requirePermission("finance.manage");
  await cancelCharge(orgId, user.id, str(form, "id"), str(form, "note"));
  redirect("/app/financeiro?ok=cancelada");
}

export async function newExpense(form: FormData) {
  const { orgId, user, professional } = await requirePermission("finance.manage");
  const amountCents = parseMoney(str(form, "amount"));
  if (!amountCents) fail("Informe um valor maior que zero.");
  const description = str(form, "description");
  if (!description) fail("Descreva a despesa.");
  const paidAt = day(str(form, "paidAt"), professional.timezone);
  if (!paidAt) fail("Informe a data da despesa.");
  await addExpense(orgId, user.id, { description, category: str(form, "category"), amountCents: amountCents!, paidAt: paidAt! });
  redirect("/app/financeiro?ok=despesa&aba=despesas");
}

export async function deleteExpense(form: FormData) {
  const { orgId, user } = await requirePermission("finance.manage");
  await removeExpense(orgId, user.id, str(form, "id"));
  redirect("/app/financeiro?ok=despesa-removida&aba=despesas");
}
