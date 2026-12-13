import Link from "next/link";
import { addDays } from "date-fns";
import { formatInTimeZone, fromZonedTime } from "date-fns-tz";
import { Alert, Badge, Button, Card, EmptyState, Field, Input, PageHeader, Select, cx } from "@/components/ui";
import { SubmitButton } from "@/components/submit-button";
import { requirePermission } from "@/lib/auth";
import { db } from "@/lib/db";
import { can } from "@/lib/permissions";
import { brl, CHARGE_STATUS, EXPENSE_CATEGORIES, financeSummary, PAYMENT_METHODS } from "@/lib/finance";
import { fmt } from "@/lib/format";
import { deleteExpense, newCharge, newExpense, payCharge, reopen, voidCharge } from "./actions";

export const metadata = { title: "Financeiro" };

const okMsg: Record<string, string> = {
  conta: "Conta a receber criada.",
  recebido: "Recebimento registrado.",
  reaberta: "Conta reaberta.",
  cancelada: "Conta cancelada.",
  despesa: "Despesa registrada.",
  "despesa-removida": "Despesa removida.",
};
const PAGE = 30;

export default async function Financeiro({ searchParams }: { searchParams: Promise<{ dias?: string; aba?: string; ok?: string; erro?: string; p?: string }> }) {
  const { orgId, professional, memberRole } = await requirePermission("finance.view");
  const sp = await searchParams;
  const tz = professional.timezone;
  const days = [30, 90, 365].includes(Number(sp.dias)) ? Number(sp.dias) : 30;
  const tab = sp.aba === "recebidas" || sp.aba === "despesas" ? sp.aba : "abertas";
  const page = Math.max(1, Number(sp.p) || 1);
  const manage = can(memberRole, "finance.manage");
  const now = new Date();
  const today = formatInTimeZone(now, tz, "yyyy-MM-dd");
  const to = addDays(fromZonedTime(`${today}T00:00:00`, tz), 1);
  const from = addDays(to, -days);

  const [summary, clients] = await Promise.all([
    financeSummary(orgId, from, to, now),
    manage ? db.client.findMany({ where: { orgId }, select: { id: true, name: true }, orderBy: { name: "asc" }, take: 500 }) : Promise.resolve([]),
  ]);
  const chargeWhere = tab === "abertas" ? { orgId, status: "OPEN" } : { orgId, status: { in: ["PAID", "CANCELED"] }, updatedAt: { gte: from } };
  const [charges, chargeTotal, expenses, expenseTotal] = await Promise.all([
    tab === "despesas" ? Promise.resolve([]) : db.charge.findMany({ where: chargeWhere, include: { client: { select: { id: true, name: true } } }, orderBy: tab === "abertas" ? { dueAt: "asc" } : { updatedAt: "desc" }, skip: (page - 1) * PAGE, take: PAGE }),
    tab === "despesas" ? Promise.resolve(0) : db.charge.count({ where: chargeWhere }),
    tab === "despesas" ? db.expense.findMany({ where: { orgId, paidAt: { gte: from, lt: to } }, orderBy: { paidAt: "desc" }, skip: (page - 1) * PAGE, take: PAGE }) : Promise.resolve([]),
    tab === "despesas" ? db.expense.count({ where: { orgId, paidAt: { gte: from, lt: to } } }) : Promise.resolve(0),
  ]);
  const total = tab === "despesas" ? expenseTotal : chargeTotal;
  const href = (o: Record<string, string | number>) => `/app/financeiro?${new URLSearchParams({ dias: String(days), aba: tab, ...Object.fromEntries(Object.entries(o).map(([k, v]) => [k, String(v)])) })}`;
  const exportHref = `/api/financeiro/exportar?de=${formatInTimeZone(from, tz, "yyyy-MM-dd")}&ate=${today}`;

  const Kpi = ({ label, value, tone, hint }: { label: string; value: string; tone?: "danger" | "success"; hint?: string }) => (
    <Card>
      <p className="text-sm text-muted">{label}</p>
      <p className={cx("mt-1 font-serif text-2xl font-semibold", tone === "danger" && "text-danger", tone === "success" && "text-success")}>{value}</p>
      {hint && <p className="mt-1 text-xs text-muted">{hint}</p>}
    </Card>
  );

  return (
    <>
      <PageHeader
        title="Financeiro"
        subtitle={`Últimos ${days === 365 ? "12 meses" : `${days} dias`}`}
        action={
          <div className="flex flex-wrap items-center gap-2">
            <nav aria-label="Período" className="flex gap-1 rounded-xl border border-line bg-card p-1 text-sm">
              {[30, 90, 365].map((d) => <Link key={d} href={`/app/financeiro?dias=${d}&aba=${tab}`} aria-current={d === days ? "page" : undefined} className={`rounded-lg px-3 py-1.5 font-medium ${d === days ? "bg-primary text-on-primary" : "text-muted"}`}>{d === 365 ? "1 ano" : `${d} dias`}</Link>)}
            </nav>
            <a href={exportHref} className="inline-flex min-h-11 items-center rounded-xl border border-line bg-card px-4 text-sm font-semibold hover:bg-surface">Exportar CSV</a>
          </div>
        }
      />
      <div className="mb-5"><Alert tone="info"><strong>Registro administrativo.</strong> Aqui você anota o que tem a receber, o que recebeu e o que gastou. A plataforma não processa pagamentos nem se conecta a bancos.</Alert></div>
      {sp.ok && okMsg[sp.ok] && <div className="mb-4"><Alert tone="success">{okMsg[sp.ok]}</Alert></div>}
      {sp.erro && <div className="mb-4"><Alert tone="danger">{sp.erro}</Alert></div>}

      <div className="mb-8 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label="Recebido no período" value={brl(summary.receivedCents)} tone="success" />
        <Kpi label="Despesas no período" value={brl(summary.expensesCents)} />
        <Kpi label="Resultado" value={brl(summary.netCents)} tone={summary.netCents < 0 ? "danger" : undefined} hint="Recebido menos despesas" />
        <Kpi label="A receber (hoje)" value={brl(summary.openCents)} tone={summary.overdueCount ? "danger" : undefined} hint={summary.overdueCount ? `${brl(summary.overdueCents)} em atraso (${summary.overdueCount})` : "Nada em atraso"} />
      </div>

      <div className="grid gap-6 xl:grid-cols-[1.6fr_1fr]">
        <section aria-label="Lançamentos" className="min-w-0">
          <div className="mb-3 flex rounded-xl border border-line bg-card p-1 text-sm" role="tablist" aria-label="Lançamentos">
            {([["abertas", "A receber"], ["recebidas", "Recebidas e canceladas"], ["despesas", "Despesas"]] as const).map(([k, label]) => (
              <Link key={k} role="tab" aria-selected={tab === k} href={`/app/financeiro?dias=${days}&aba=${k}`} className={cx("inline-flex min-h-9 flex-1 items-center justify-center rounded-lg px-3 text-center font-medium", tab === k ? "bg-primary text-on-primary" : "text-muted")}>{label}</Link>
            ))}
          </div>

          {tab !== "despesas" && (charges.length === 0 ? (
            <EmptyState title={tab === "abertas" ? "Nada a receber" : "Nenhum lançamento no período"} text={tab === "abertas" ? "Quando um atendimento com valor é marcado como realizado, a conta aparece aqui sozinha." : "Recebimentos e cancelamentos do período aparecem aqui."} />
          ) : (
            <ul className="space-y-2">
              {charges.map((c) => {
                const overdue = c.status === "OPEN" && c.dueAt < now;
                return (
                  <li key={c.id} className="rounded-2xl border border-line bg-card p-4 shadow-soft">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-semibold">{c.description}</p>
                        <p className="text-sm text-muted">
                          <Link href={`/app/clientes/${c.client.id}`} className="font-medium text-primary hover:underline">{c.client.name}</Link>
                          {" · "}vence {fmt(c.dueAt, "dd/MM/yyyy", tz)}
                          {c.paidAt && ` · recebido em ${fmt(c.paidAt, "dd/MM/yyyy", tz)}${c.method ? ` (${PAYMENT_METHODS[c.method as keyof typeof PAYMENT_METHODS] ?? c.method})` : ""}`}
                          {c.status === "CANCELED" && c.note && ` · ${c.note}`}
                        </p>
                      </div>
                      <div className="text-right">
                        <p className="font-serif text-lg font-semibold">{brl(c.amountCents)}</p>
                        <Badge tone={c.status === "PAID" ? "success" : overdue ? "danger" : c.status === "CANCELED" ? "neutral" : "warning"}>{overdue ? "Em atraso" : CHARGE_STATUS[c.status]}</Badge>
                      </div>
                    </div>
                    {manage && c.status === "OPEN" && (
                      <div className="mt-3 flex flex-wrap items-end gap-2 border-t border-line pt-3">
                        <form action={payCharge} className="flex flex-wrap items-end gap-2">
                          <input type="hidden" name="id" value={c.id} />
                          <label className="text-xs font-medium text-muted">Forma<Select name="method" aria-label={`Forma de recebimento de ${c.description}`} className="mt-1 min-h-10 py-1 text-sm">{Object.entries(PAYMENT_METHODS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></label>
                          <label className="text-xs font-medium text-muted">Data<Input name="paidAt" type="date" defaultValue={today} max={today} aria-label={`Data do recebimento de ${c.description}`} className="mt-1 min-h-10 py-1 text-sm" /></label>
                          <Button className="min-h-10">Registrar recebimento</Button>
                        </form>
                        <form action={voidCharge}><input type="hidden" name="id" value={c.id} /><Button variant="ghost" className="min-h-10 text-muted">Cancelar conta</Button></form>
                      </div>
                    )}
                    {manage && c.status !== "OPEN" && (
                      <form action={reopen} className="mt-2"><input type="hidden" name="id" value={c.id} /><button className="min-h-9 text-sm font-semibold text-primary">Reabrir (lançado por engano)</button></form>
                    )}
                  </li>
                );
              })}
            </ul>
          ))}

          {tab === "despesas" && (expenses.length === 0 ? (
            <EmptyState title="Nenhuma despesa no período" text="Registre aluguel, materiais, impostos e outros gastos para ver o resultado do seu negócio." />
          ) : (
            <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-card">
              {expenses.map((e) => (
                <li key={e.id} className="flex flex-wrap items-center gap-3 px-4 py-3 text-sm">
                  <span className="min-w-0 flex-1"><strong>{e.description}</strong> <span className="text-muted">· {e.category} · {fmt(e.paidAt, "dd/MM/yyyy", tz)}</span></span>
                  <span className="font-semibold">{brl(e.amountCents)}</span>
                  {manage && <form action={deleteExpense}><input type="hidden" name="id" value={e.id} /><button className="min-h-9 font-semibold text-danger" aria-label={`Remover despesa ${e.description}`}>Remover</button></form>}
                </li>
              ))}
            </ul>
          ))}

          {total > PAGE && (
            <nav aria-label="Páginas" className="mt-4 flex items-center justify-between text-sm">
              {page > 1 ? <Link href={href({ p: page - 1 })} className="font-semibold text-primary">← Anteriores</Link> : <span />}
              <span className="text-muted">Página {page} de {Math.ceil(total / PAGE)}</span>
              {page * PAGE < total ? <Link href={href({ p: page + 1 })} className="font-semibold text-primary">Próximos →</Link> : <span />}
            </nav>
          )}
        </section>

        <aside className="space-y-6">
          {manage && (
            <>
              <Card>
                <h2 className="mb-3 text-lg font-semibold">Nova conta a receber</h2>
                {clients.length === 0 ? <p className="text-sm text-muted">Cadastre um cliente para lançar uma conta avulsa.</p> : (
                  <form action={newCharge} className="space-y-3">
                    <Field label="Cliente" htmlFor="c-client"><Select id="c-client" name="clientId" required>{clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></Field>
                    <Field label="Descrição" htmlFor="c-desc"><Input id="c-desc" name="description" required maxLength={200} placeholder="Pacote de 4 sessões" /></Field>
                    <div className="grid grid-cols-2 gap-3">
                      <Field label="Valor (R$)" htmlFor="c-amount"><Input id="c-amount" name="amount" inputMode="decimal" required placeholder="150,00" /></Field>
                      <Field label="Vencimento" htmlFor="c-due"><Input id="c-due" name="dueAt" type="date" required defaultValue={today} /></Field>
                    </div>
                    <SubmitButton variant="secondary" className="w-full">Criar conta</SubmitButton>
                  </form>
                )}
              </Card>
              <Card>
                <h2 className="mb-3 text-lg font-semibold">Nova despesa</h2>
                <form action={newExpense} className="space-y-3">
                  <Field label="Descrição" htmlFor="e-desc"><Input id="e-desc" name="description" required maxLength={200} placeholder="Aluguel da sala" /></Field>
                  <Field label="Categoria" htmlFor="e-cat"><Select id="e-cat" name="category">{EXPENSE_CATEGORIES.map((c) => <option key={c}>{c}</option>)}</Select></Field>
                  <div className="grid grid-cols-2 gap-3">
                    <Field label="Valor (R$)" htmlFor="e-amount"><Input id="e-amount" name="amount" inputMode="decimal" required placeholder="800,00" /></Field>
                    <Field label="Data" htmlFor="e-date"><Input id="e-date" name="paidAt" type="date" required defaultValue={today} max={today} /></Field>
                  </div>
                  <SubmitButton variant="secondary" className="w-full">Registrar despesa</SubmitButton>
                </form>
              </Card>
            </>
          )}
          {(Object.keys(summary.byMethod).length > 0 || Object.keys(summary.byCategory).length > 0) && (
            <Card className="space-y-4 text-sm">
              {Object.keys(summary.byMethod).length > 0 && (
                <div>
                  <h2 className="mb-2 text-lg font-semibold">Recebido por forma</h2>
                  <dl className="space-y-1">{Object.entries(summary.byMethod).sort((a, b) => b[1] - a[1]).map(([k, v]) => <div key={k} className="flex justify-between"><dt className="text-muted">{PAYMENT_METHODS[k as keyof typeof PAYMENT_METHODS] ?? k}</dt><dd className="font-semibold">{brl(v)}</dd></div>)}</dl>
                </div>
              )}
              {Object.keys(summary.byCategory).length > 0 && (
                <div>
                  <h2 className="mb-2 text-lg font-semibold">Despesas por categoria</h2>
                  <dl className="space-y-1">{Object.entries(summary.byCategory).sort((a, b) => b[1] - a[1]).map(([k, v]) => <div key={k} className="flex justify-between"><dt className="text-muted">{k}</dt><dd className="font-semibold">{brl(v)}</dd></div>)}</dl>
                </div>
              )}
            </Card>
          )}
        </aside>
      </div>
    </>
  );
}
