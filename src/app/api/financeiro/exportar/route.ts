import { getUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { can } from "@/lib/permissions";
import { CHARGE_STATUS, PAYMENT_METHODS, csvRow } from "@/lib/finance";
import { fmt } from "@/lib/format";

export const dynamic = "force-dynamic";

const money = (c: number) => (c / 100).toFixed(2).replace(".", ",");

// Exporta contas a receber e despesas do período em CSV (abre no Excel/Planilhas).
export async function GET(req: Request) {
  const user = await getUser();
  if (!user) return new Response("Não autenticado", { status: 401 });
  const membership = user.professional ? user.memberships.find((m) => m.orgId === user.professional!.orgId) : user.memberships.find((m) => m.role !== "OWNER");
  if (!membership || !can(membership.role, "finance.view")) return new Response("Sem permissão", { status: 403 });
  const orgId = membership.orgId;
  const pro = await db.professional.findFirst({ where: { orgId }, orderBy: { createdAt: "asc" }, select: { timezone: true } });
  const tz = pro?.timezone ?? "America/Sao_Paulo";
  const url = new URL(req.url);
  const valid = (s: string | null) => (s && /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(`${s}T00:00:00Z`) : null);
  const to = valid(url.searchParams.get("ate")) ?? new Date();
  const from = valid(url.searchParams.get("de")) ?? new Date(to.getTime() - 90 * 86_400_000);
  const end = new Date(to.getTime() + 86_400_000);
  const [charges, expenses] = await Promise.all([
    db.charge.findMany({ where: { orgId, OR: [{ dueAt: { gte: from, lt: end } }, { paidAt: { gte: from, lt: end } }] }, include: { client: { select: { name: true } } }, orderBy: { dueAt: "asc" }, take: 10_000 }),
    db.expense.findMany({ where: { orgId, paidAt: { gte: from, lt: end } }, orderBy: { paidAt: "asc" }, take: 10_000 }),
  ]);
  const d = (x: Date | null) => (x ? fmt(x, "dd/MM/yyyy", tz) : "");
  const lines = [
    csvRow(["Tipo", "Data", "Descrição", "Cliente / Categoria", "Valor (R$)", "Situação", "Recebido em", "Forma"]),
    ...charges.map((c) => csvRow(["Receber", d(c.dueAt), c.description, c.client.name, money(c.amountCents), CHARGE_STATUS[c.status] ?? c.status, d(c.paidAt), c.method ? PAYMENT_METHODS[c.method as keyof typeof PAYMENT_METHODS] ?? c.method : ""])),
    ...expenses.map((e) => csvRow(["Despesa", d(e.paidAt), e.description, e.category, money(-e.amountCents), "Paga", d(e.paidAt), ""])),
  ];
  await audit({ orgId, userId: user.id, action: "finance.exported", entity: "Organization", entityId: orgId, meta: { rows: lines.length - 1 } });
  // BOM para o Excel reconhecer os acentos.
  return new Response("﻿" + lines.join("\r\n") + "\r\n", {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": 'attachment; filename="financeiro-concord.csv"', "Cache-Control": "private, no-store" },
  });
}
