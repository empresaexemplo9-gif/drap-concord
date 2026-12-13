import { db } from "./db";
import { audit } from "./audit";

// Financeiro: REGISTRO ADMINISTRATIVO. A plataforma não processa pagamentos
// nem fala com bancos; o profissional (ou o financeiro da equipe) anota o que
// tem a receber, o que recebeu e o que gastou. Cada alteração vai para o log
// de auditoria.

export const CHARGE_STATUS: Record<string, string> = { OPEN: "Em aberto", PAID: "Recebido", CANCELED: "Cancelado" };
export const PAYMENT_METHODS = { PIX: "PIX", CARD: "Cartão", CASH: "Dinheiro", TRANSFER: "Transferência", OTHER: "Outro" } as const;
export const EXPENSE_CATEGORIES = ["Aluguel", "Materiais", "Equipe", "Impostos e taxas", "Marketing", "Software", "Transporte", "Outros"] as const;

/** "1.234,56" ou "1234.56" -> centavos. Devolve null se não for um valor válido. */
export function parseMoney(input: string) {
  const s = input.trim().replace(/[R$\s]/g, "");
  if (!s) return null;
  const normalized = s.includes(",") ? s.replace(/\./g, "").replace(",", ".") : s;
  const n = Number(normalized);
  if (!Number.isFinite(n) || n < 0 || n > 10_000_000) return null;
  return Math.round(n * 100);
}

export const brl = (cents: number) => (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

/**
 * Atendimento realizado com valor: nasce a conta a receber (uma por
 * atendimento; chamar de novo não duplica).
 */
export async function ensureChargeForAppointment(appointmentId: string) {
  const appt = await db.appointment.findUnique({ where: { id: appointmentId }, include: { service: true, charge: true } });
  if (!appt || appt.status !== "DONE" || appt.service.priceCents <= 0) return null;
  if (appt.charge) {
    // Voltou a ser "realizado" depois de uma correção: reabre a conta cancelada automaticamente.
    if (appt.charge.status === "CANCELED" && appt.charge.note === AUTO_CANCEL_NOTE) {
      return db.charge.update({ where: { id: appt.charge.id }, data: { status: "OPEN", note: null } });
    }
    return appt.charge;
  }
  try {
    return await db.charge.create({
      data: { orgId: appt.orgId, professionalId: appt.professionalId, clientId: appt.clientId, appointmentId: appt.id, description: appt.service.name, amountCents: appt.service.priceCents, dueAt: appt.startsAt },
    });
  } catch {
    // Corrida entre duas requisições: a outra já criou (appointmentId é único).
    return db.charge.findUnique({ where: { appointmentId: appt.id } });
  }
}

const AUTO_CANCEL_NOTE = "Atendimento deixou de constar como realizado";

/** O atendimento deixou de ser "realizado": a conta em aberto dele é cancelada (a já recebida fica). */
export async function voidChargeForAppointment(appointmentId: string) {
  await db.charge.updateMany({ where: { appointmentId, status: "OPEN" }, data: { status: "CANCELED", note: AUTO_CANCEL_NOTE } });
}

export async function createCharge(orgId: string, userId: string, input: { professionalId: string; clientId: string; description: string; amountCents: number; dueAt: Date }) {
  const client = await db.client.findFirst({ where: { id: input.clientId, orgId } });
  if (!client) throw new Error("Cliente não encontrado.");
  const charge = await db.charge.create({ data: { ...input, orgId, description: input.description.slice(0, 200) } });
  await audit({ orgId, userId, action: "charge.created", entity: "Charge", entityId: charge.id, meta: { amountCents: charge.amountCents } });
  return charge;
}

export async function markChargePaid(orgId: string, userId: string, id: string, method: string, paidAt = new Date()) {
  const m = method in PAYMENT_METHODS ? method : "OTHER";
  const { count } = await db.charge.updateMany({ where: { id, orgId, status: "OPEN" }, data: { status: "PAID", paidAt, method: m } });
  if (count) await audit({ orgId, userId, action: "charge.paid", entity: "Charge", entityId: id, meta: { method: m } });
  return count > 0;
}

/** Desfaz um recebimento lançado por engano. */
export async function reopenCharge(orgId: string, userId: string, id: string) {
  const { count } = await db.charge.updateMany({ where: { id, orgId, status: { in: ["PAID", "CANCELED"] } }, data: { status: "OPEN", paidAt: null, method: null, note: null } });
  if (count) await audit({ orgId, userId, action: "charge.reopened", entity: "Charge", entityId: id });
  return count > 0;
}

export async function cancelCharge(orgId: string, userId: string, id: string, note?: string) {
  const { count } = await db.charge.updateMany({ where: { id, orgId, status: "OPEN" }, data: { status: "CANCELED", note: note?.slice(0, 200) || "Cancelada manualmente" } });
  if (count) await audit({ orgId, userId, action: "charge.canceled", entity: "Charge", entityId: id });
  return count > 0;
}

export async function addExpense(orgId: string, userId: string, input: { description: string; category: string; amountCents: number; paidAt: Date }) {
  const category = (EXPENSE_CATEGORIES as readonly string[]).includes(input.category) ? input.category : "Outros";
  const e = await db.expense.create({ data: { orgId, createdById: userId, description: input.description.slice(0, 200), category, amountCents: input.amountCents, paidAt: input.paidAt } });
  await audit({ orgId, userId, action: "expense.created", entity: "Expense", entityId: e.id, meta: { amountCents: e.amountCents } });
  return e;
}

export async function removeExpense(orgId: string, userId: string, id: string) {
  const { count } = await db.expense.deleteMany({ where: { id, orgId } });
  if (count) await audit({ orgId, userId, action: "expense.deleted", entity: "Expense", entityId: id });
  return count > 0;
}

export type FinanceSummary = { receivedCents: number; expensesCents: number; netCents: number; openCents: number; overdueCents: number; overdueCount: number; byMethod: Record<string, number>; byCategory: Record<string, number> };

/** Resumo de um período [from, to). Em aberto e em atraso são a posição de agora, não do período. */
export async function financeSummary(orgId: string, from: Date, to: Date, now = new Date()): Promise<FinanceSummary> {
  const [paid, expenses, open] = await Promise.all([
    db.charge.findMany({ where: { orgId, status: "PAID", paidAt: { gte: from, lt: to } }, select: { amountCents: true, method: true } }),
    db.expense.findMany({ where: { orgId, paidAt: { gte: from, lt: to } }, select: { amountCents: true, category: true } }),
    db.charge.findMany({ where: { orgId, status: "OPEN" }, select: { amountCents: true, dueAt: true } }),
  ]);
  const sum = (xs: { amountCents: number }[]) => xs.reduce((s, x) => s + x.amountCents, 0);
  const group = <T extends { amountCents: number }>(xs: T[], key: (x: T) => string) =>
    xs.reduce<Record<string, number>>((acc, x) => ((acc[key(x)] = (acc[key(x)] ?? 0) + x.amountCents), acc), {});
  const overdue = open.filter((c) => c.dueAt < now);
  const receivedCents = sum(paid);
  const expensesCents = sum(expenses);
  return {
    receivedCents, expensesCents, netCents: receivedCents - expensesCents,
    openCents: sum(open), overdueCents: sum(overdue), overdueCount: overdue.length,
    byMethod: group(paid, (p) => p.method ?? "OTHER"), byCategory: group(expenses, (e) => e.category),
  };
}

/** Uma célula de CSV segura: aspas escapadas e fórmulas neutralizadas (proteção contra CSV injection). */
export function csvCell(v: string | number | null | undefined) {
  let s = v == null ? "" : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}

export const csvRow = (cells: (string | number | null | undefined)[]) => cells.map(csvCell).join(";");
