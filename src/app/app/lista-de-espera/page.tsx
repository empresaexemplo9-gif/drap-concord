import Link from "next/link";
import { formatInTimeZone } from "date-fns-tz";
import { Alert, Badge, Button, Card, EmptyState, Field, Input, PageHeader, Select } from "@/components/ui";
import { SubmitButton } from "@/components/submit-button";
import { requirePermission } from "@/lib/auth";
import { db } from "@/lib/db";
import { tenant } from "@/lib/tenant";
import { PERIODS, WAITLIST_STATUS } from "@/lib/waitlist";
import { fmt } from "@/lib/format";
import { addToWaitlist, removeFromWaitlist } from "../actions";

export const metadata = { title: "Lista de espera" };

export default async function ListaDeEspera({ searchParams }: { searchParams: Promise<{ ok?: string; erro?: string; cliente?: string }> }) {
  const { orgId, professional } = await requirePermission("agenda.manage");
  const { ok, erro, cliente } = await searchParams;
  const tz = professional.timezone;
  const [entries, recent, clients, services] = await Promise.all([
    db.waitlistEntry.findMany({ where: { orgId, status: { in: ["WAITING", "NOTIFIED"] } }, include: { client: { select: { id: true, name: true, phone: true } }, service: { select: { name: true } } }, orderBy: { createdAt: "asc" } }),
    db.waitlistEntry.findMany({ where: { orgId, status: { in: ["BOOKED", "EXPIRED", "CANCELED"] } }, include: { client: { select: { id: true, name: true } }, service: { select: { name: true } } }, orderBy: { createdAt: "desc" }, take: 10 }),
    db.client.findMany({ where: { orgId }, select: { id: true, name: true }, orderBy: { name: "asc" }, take: 500 }),
    tenant(orgId).services.list(professional.id),
  ]);
  const active = services.filter((s) => s.active);
  const today = formatInTimeZone(new Date(), tz, "yyyy-MM-dd");

  return (
    <>
      <PageHeader title="Lista de espera" subtitle="Quem quer um horário é avisado sozinho quando um atendimento é cancelado ou remarcado." />
      {ok && <div className="mb-4"><Alert tone="success">Pedido incluído na lista de espera.</Alert></div>}
      {erro && <div className="mb-4"><Alert tone="danger">{erro}</Alert></div>}
      <div className="grid gap-6 lg:grid-cols-[1.5fr_1fr]">
        <section aria-label="Pedidos em aberto" className="min-w-0">
          {entries.length === 0 ? (
            <EmptyState title="Ninguém na fila" text="Clientes entram pela sua página de agendamento quando não acham um horário, ou você inclui por aqui." />
          ) : (
            <ol className="space-y-2">
              {entries.map((e, i) => (
                <li key={e.id} className="flex flex-wrap items-center gap-3 rounded-2xl border border-line bg-card p-4 shadow-soft">
                  <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-full bg-surface text-sm font-semibold text-muted" aria-label={`Posição ${i + 1}`}>{i + 1}</span>
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold"><Link href={`/app/clientes/${e.client.id}`} className="hover:text-primary">{e.client.name}</Link></p>
                    <p className="text-sm text-muted">{e.service.name} · {PERIODS[e.period as keyof typeof PERIODS] ?? e.period} · até {fmt(e.toDate, "dd/MM", tz)}{e.client.phone && ` · ${e.client.phone}`}</p>
                    {e.note && <p className="mt-1 text-sm">“{e.note}”</p>}
                  </div>
                  <Badge tone={e.status === "NOTIFIED" ? "info" : "warning"}>{WAITLIST_STATUS[e.status]}{e.notifiedAt && e.status === "NOTIFIED" ? ` ${fmt(e.notifiedAt, "dd/MM HH:mm", tz)}` : ""}</Badge>
                  <Link href={`/app/agendar?cliente=${e.client.id}`} className="inline-flex min-h-10 items-center rounded-xl border border-line px-3 text-sm font-semibold hover:bg-surface">Agendar</Link>
                  <form action={removeFromWaitlist}><input type="hidden" name="id" value={e.id} /><Button variant="ghost" className="min-h-10 px-2 text-muted" aria-label={`Remover ${e.client.name} da lista`}>Remover</Button></form>
                </li>
              ))}
            </ol>
          )}
          {recent.length > 0 && (
            <details className="mt-6">
              <summary className="cursor-pointer text-sm font-semibold text-muted">Pedidos encerrados recentes</summary>
              <ul className="mt-2 divide-y divide-line overflow-hidden rounded-2xl border border-line bg-card text-sm">
                {recent.map((e) => (
                  <li key={e.id} className="flex items-center justify-between gap-3 px-4 py-2.5"><span>{e.client.name} <span className="text-muted">· {e.service.name}</span></span><Badge tone={e.status === "BOOKED" ? "success" : "neutral"}>{WAITLIST_STATUS[e.status]}</Badge></li>
                ))}
              </ul>
            </details>
          )}
        </section>
        <aside className="space-y-6">
          <Card>
            <h2 className="mb-3 text-lg font-semibold">Incluir na lista</h2>
            {clients.length === 0 || active.length === 0 ? <p className="text-sm text-muted">Você precisa de pelo menos um cliente e um serviço ativo.</p> : (
              <form action={addToWaitlist} className="space-y-3">
                <Field label="Cliente" htmlFor="w-client"><Select id="w-client" name="clientId" required defaultValue={cliente ?? ""}>{clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></Field>
                <Field label="Serviço" htmlFor="w-service"><Select id="w-service" name="serviceId" required>{active.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select></Field>
                <Field label="Período do dia" htmlFor="w-period"><Select id="w-period" name="period">{Object.entries(PERIODS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
                <div className="grid grid-cols-2 gap-3">
                  <Field label="A partir de" htmlFor="w-from"><Input id="w-from" name="fromDate" type="date" defaultValue={today} min={today} /></Field>
                  <Field label="Até" htmlFor="w-to" hint="Padrão: 30 dias"><Input id="w-to" name="toDate" type="date" min={today} /></Field>
                </div>
                <Field label="Observação (opcional)" htmlFor="w-note"><Input id="w-note" name="note" maxLength={300} placeholder="Prefere terças" /></Field>
                <SubmitButton variant="secondary" className="w-full">Incluir</SubmitButton>
              </form>
            )}
          </Card>
          <Card className="text-sm text-muted">
            <h2 className="mb-2 text-base font-semibold text-ink">Como funciona</h2>
            <ul className="list-disc space-y-1.5 pl-5">
              <li>Quando um horário é liberado, as 3 primeiras pessoas da fila cujo pedido combina com ele são avisadas.</li>
              <li>O horário não fica reservado: leva quem agendar primeiro.</li>
              <li>Quem foi avisado e não agendou em 24h volta para a fila; pedidos vencidos saem sozinhos.</li>
              <li>Quem só tem ficha (sem conta no portal) não recebe aviso: use o botão Agendar.</li>
            </ul>
          </Card>
        </aside>
      </div>
    </>
  );
}
