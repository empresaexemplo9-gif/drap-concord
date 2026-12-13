import Link from "next/link";
import { addDays } from "date-fns";
import { fromZonedTime, formatInTimeZone } from "date-fns-tz";
import { Alert, ButtonLink, Card, EmptyState, PageHeader } from "@/components/ui";
import { AppointmentRow } from "@/components/appointment-row";
import { requireProfessional } from "@/lib/auth";
import { db } from "@/lib/db";
import { tenant } from "@/lib/tenant";
import { professionalConfig } from "@/lib/profiles/registry";
import { dateLong, money } from "@/lib/format";
import { ScrollToTop } from "@/components/scroll-to-top";
import { can } from "@/lib/permissions";

export const metadata = { title: "Hoje" };

export default async function Hoje({ searchParams }: { searchParams: Promise<{ bemvindo?: string; demo?: string; erro?: string; senha?: string }> }) {
  const { professional, orgId, memberRole } = await requireProfessional();
  const { bemvindo, demo, erro, senha } = await searchParams;
  const canBook = can(memberRole, "agenda.manage");
  const tz = professional.timezone;
  const cfg = await professionalConfig(professional);
  const t = cfg.terminology;
  const todayLocal = formatInTimeZone(new Date(), tz, "yyyy-MM-dd");
  const dayStart = fromZonedTime(`${todayLocal}T00:00:00`, tz);
  const dayEnd = addDays(dayStart, 1);
  const weekEnd = addDays(dayStart, 7);

  const [today, week, pendingRules, pendingConfirm, followUps, waiting] = await Promise.all([
    tenant(orgId).appointments.list({ professionalId: professional.id, startsAt: { gte: dayStart, lt: dayEnd }, status: { notIn: ["RESCHEDULED"] } }),
    tenant(orgId).appointments.list({ professionalId: professional.id, startsAt: { gte: dayStart, lt: weekEnd }, status: { in: ["PENDING", "CONFIRMED"] } }),
    db.ruleEvent.count({ where: { status: "PENDING_APPROVAL", rule: { orgId } } }),
    db.appointment.count({ where: { orgId, professionalId: professional.id, status: "PENDING", startsAt: { gte: new Date() } } }),
    db.followUp.findMany({ where: { orgId, doneAt: null, dueAt: { lt: dayEnd } }, include: { client: { select: { id: true, name: true } } }, orderBy: { dueAt: "asc" }, take: 6 }),
    db.waitlistEntry.count({ where: { orgId, status: { in: ["WAITING", "NOTIFIED"] } } }),
  ]);
  const expected = week.reduce((s, a) => s + a.service.priceCents, 0);
  const prio = (a: (typeof week)[number]) => (a.triage?.outcome as { priority?: string } | undefined)?.priority;
  const flagged = week.filter((a) => prio(a) === "URGENTE" || prio(a) === "ALTA");

  return (
    <>
      {demo && <ScrollToTop />}
      {erro && <div className="mb-6"><Alert tone="danger">{erro}</Alert></div>}
      {senha && <div className="mb-6"><Alert tone="success">Senha redefinida. Você já está conectado(a).</Alert></div>}
      {bemvindo && (
        <div className="mb-6">
          <Alert tone="success">
            Sua agenda está pronta! Já criamos seus serviços, horários (seg a sex, 9h às 18h) e regras. Revise em{" "}
            <Link href="/app/horarios" className="font-semibold underline">Horários</Link> e compartilhe sua{" "}
            <Link href={`/p/${professional.slug}`} className="font-semibold underline">página pública</Link>.
          </Alert>
        </div>
      )}
      <PageHeader
        title={`Olá, ${professional.displayName.split(" ")[0]}`}
        subtitle={dateLong(new Date(), tz)}
        action={canBook ? <div className="hidden md:block"><ButtonLink href="/app/agendar">+ Novo agendamento</ButtonLink></div> : undefined}
      />

      <div className="mb-8 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Card><p className="text-sm text-muted first-letter:uppercase">{t.appointment.plural} hoje</p><p className="mt-1 font-serif text-3xl font-semibold">{today.filter((a) => a.status !== "CANCELED_BY_CLIENT" && a.status !== "CANCELED_BY_PROFESSIONAL").length}</p></Card>
        <Card><p className="text-sm text-muted">Próximos 7 dias</p><p className="mt-1 font-serif text-3xl font-semibold">{week.length}</p></Card>
        <Card><p className="text-sm text-muted">Aguardando confirmação</p><p className="mt-1 font-serif text-3xl font-semibold">{pendingConfirm}</p></Card>
        <Card><p className="text-sm text-muted">Receita prevista (7 dias)</p><p className="mt-1 font-serif text-2xl font-semibold">{money(expected) === "Gratuito" ? "R$ 0,00" : money(expected)}</p></Card>
      </div>

      {flagged.length > 0 && (
        <div className="mb-6 rounded-2xl border border-danger/30 bg-danger-bg p-4 text-sm text-danger" role="status">
          <p className="font-semibold">{flagged.length} {flagged.length === 1 ? "atendimento com triagem prioritária" : "atendimentos com triagem prioritária"} nos próximos 7 dias</p>
          <ul className="mt-2 space-y-1">
            {flagged.slice(0, 5).map((a) => (
              <li key={a.id}>
                <Link href={`/app/atendimentos/${a.id}`} className="underline">
                  {prio(a) === "URGENTE" ? "Urgente" : "Alta"}: {a.client.name} · {a.triage?.careTypeName} · {dateLong(a.startsAt, tz)}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}

      {(followUps.length > 0 || waiting > 0) && (
        <div className="mb-6 grid gap-3 lg:grid-cols-2">
          {followUps.length > 0 && (
            <Card>
              <h2 className="mb-2 font-sans text-base font-semibold">Acompanhamentos para hoje</h2>
              <ul className="space-y-1.5 text-sm">
                {followUps.map((f) => (
                  <li key={f.id}><Link href={`/app/clientes/${f.client.id}#acompanhamentos`} className="flex items-baseline justify-between gap-3 hover:text-primary"><span className="min-w-0 truncate"><strong>{f.client.name}</strong> · {f.title}</span>{f.dueAt < dayStart && <span className="shrink-0 text-xs font-semibold text-danger">atrasado</span>}</Link></li>
                ))}
              </ul>
              <Link href="/app/clientes?filtro=pendencias" className="mt-2 inline-block text-sm font-semibold text-primary">Ver todos →</Link>
            </Card>
          )}
          {waiting > 0 && canBook && (
            <Link href="/app/lista-de-espera" className="rounded-2xl border border-line bg-card p-5 shadow-soft hover:border-primary">
              <p className="text-sm text-muted">Lista de espera</p>
              <p className="mt-1 font-serif text-3xl font-semibold">{waiting}</p>
              <p className="mt-1 text-sm text-muted">{waiting === 1 ? "pessoa aguarda" : "pessoas aguardam"} um horário. São avisadas sozinhas quando alguém cancela.</p>
            </Link>
          )}
        </div>
      )}

      {pendingRules > 0 && (
        <Link href="/app/regras" className="mb-6 block rounded-2xl border border-accent/40 bg-warning-bg p-4 text-sm text-warning">
          <strong>{pendingRules} {pendingRules === 1 ? "regra aguarda" : "regras aguardam"} sua decisão.</strong> Nada é cancelado sem você confirmar. Ver agora →
        </Link>
      )}

      <h2 className="mb-3 text-xl font-semibold">Agenda de hoje</h2>
      {today.length === 0 ? (
        <EmptyState title="Dia livre por aqui" text={`Nenhum(a) ${t.appointment.singular} marcado(a) para hoje. Que tal compartilhar sua página para receber novos ${t.client.plural}?`} action={canBook ? <ButtonLink href="/app/agendar" variant="secondary">Agendar agora</ButtonLink> : undefined} />
      ) : (
        <div className="space-y-3">
          {today.map((a) => <AppointmentRow key={a.id} a={a} tz={tz} href={`/app/atendimentos/${a.id}`} />)}
        </div>
      )}
    </>
  );
}
