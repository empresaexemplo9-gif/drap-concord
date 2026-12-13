import Link from "next/link";
import { addDays } from "date-fns";
import { Badge, Card, PageHeader } from "@/components/ui";
import { db } from "@/lib/db";
import { integrations } from "@/lib/channels";
import { auditLabel } from "@/lib/audit-labels";
import { fmt } from "@/lib/format";

export const metadata = { title: "Visão geral" };
export const dynamic = "force-dynamic";

export default async function AdminHome({ searchParams }: { searchParams: Promise<{ senha?: string }> }) {
  await searchParams;
  const now = new Date();
  const d7 = addDays(now, -7), d30 = addDays(now, -30);
  const real = { isSandbox: false };
  const [users, usersNew, pros, prosPublic, clients, orgs, appts30, apptsBy, pendingReviews, pendingRegistries, drafts, suspended, byProfile, plans, recent, cronSessions] = await Promise.all([
    db.user.count({ where: real }),
    db.user.count({ where: { ...real, createdAt: { gte: d7 } } }),
    db.professional.count({ where: { user: real } }),
    db.professional.count({ where: { user: { ...real, disabledAt: null }, isPublic: true } }),
    db.user.count({ where: { ...real, role: "CLIENT" } }),
    db.organization.count({ where: { professionals: { some: { user: real } } } }),
    db.appointment.count({ where: { createdAt: { gte: d30 }, professional: { user: real } } }),
    db.appointment.groupBy({ by: ["status"], where: { startsAt: { gte: d30, lte: now }, professional: { user: real } }, _count: true }),
    db.review.count({ where: { status: "PENDING" } }),
    db.professional.count({ where: { registryVerified: false, registryNumber: { not: null }, user: real } }),
    db.professionProfile.count({ where: { status: { in: ["DRAFT", "REVIEW"] } } }),
    db.user.count({ where: { disabledAt: { not: null } } }),
    db.professional.groupBy({ by: ["profileId"], where: { user: real }, _count: true, orderBy: { _count: { profileId: "desc" } }, take: 8 }),
    db.organization.groupBy({ by: ["plan"], where: { professionals: { some: { user: real } } }, _count: true }),
    db.auditLog.findMany({ where: { action: { startsWith: "admin." } }, orderBy: { createdAt: "desc" }, take: 6 }),
    db.session.count({ where: { expiresAt: { gt: now } } }),
  ]);
  const tickets = await db.passwordTicket.count({ where: { status: "OPEN" } });
  const profiles = new Map((await db.professionProfile.findMany({ select: { id: true, name: true } })).map((p) => [p.id, p.name]));
  const count = (s: string) => apptsBy.find((a) => a.status === s)?._count ?? 0;
  const held = count("DONE") + count("NO_SHOW");
  const ints = integrations();
  const todo = [
    tickets && { href: "/admin/chamados", text: `${tickets} ${tickets === 1 ? "chamado de recuperação de senha aberto" : "chamados de recuperação de senha abertos"}` },
    pendingRegistries && { href: "/admin/moderacao", text: `${pendingRegistries} ${pendingRegistries === 1 ? "registro profissional a verificar" : "registros profissionais a verificar"}` },
    pendingReviews && { href: "/admin/moderacao", text: `${pendingReviews} ${pendingReviews === 1 ? "avaliação aguarda" : "avaliações aguardam"} moderação` },
    drafts && { href: "/admin/perfis", text: `${drafts} ${drafts === 1 ? "perfil profissional em rascunho ou validação" : "perfis profissionais em rascunho ou validação"}` },
  ].filter(Boolean) as { href: string; text: string }[];

  const Kpi = ({ label, value, hint, href }: { label: string; value: number | string; hint?: string; href?: string }) => {
    const body = <><p className="text-sm text-muted">{label}</p><p className="mt-1 font-serif text-3xl font-semibold">{value}</p>{hint && <p className="mt-1 text-xs text-muted">{hint}</p>}</>;
    return href ? <Link href={href} className="rounded-2xl border border-line bg-card p-5 shadow-soft hover:border-primary">{body}</Link> : <Card>{body}</Card>;
  };

  return (
    <>
      <PageHeader title="Visão geral" subtitle="Uso da plataforma (contas de demonstração e prévia ficam de fora)." />
      {todo.length > 0 && (
        <Card className="mb-6 border-accent/40">
          <h2 className="mb-2 font-sans text-base font-semibold">Precisa da sua atenção</h2>
          <ul className="space-y-1 text-sm">{todo.map((t) => <li key={t.text}><Link href={t.href} className="font-medium text-primary hover:underline">{t.text} →</Link></li>)}</ul>
        </Card>
      )}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label="Contas" value={users} hint={`+${usersNew} nos últimos 7 dias`} href="/admin/usuarios" />
        <Kpi label="Profissionais" value={pros} hint={`${prosPublic} visíveis na vitrine`} href="/admin/organizacoes" />
        <Kpi label="Clientes com conta" value={clients} />
        <Kpi label="Organizações" value={orgs} href="/admin/organizacoes" />
        <Kpi label="Agendamentos criados (30 dias)" value={appts30} />
        <Kpi label="Atendimentos realizados (30 dias)" value={count("DONE")} hint={held ? `${Math.round((count("NO_SHOW") / held) * 100)}% de faltas` : undefined} />
        <Kpi label="Sessões abertas agora" value={cronSessions} />
        <Kpi label="Contas suspensas" value={suspended} href="/admin/usuarios?filtro=suspensas" />
      </div>
      <div className="mt-6 grid gap-6 lg:grid-cols-3">
        <Card>
          <h2 className="mb-3 text-lg font-semibold">Profissionais por profissão</h2>
          {byProfile.length === 0 ? <p className="text-sm text-muted">Nenhum profissional ainda.</p> : (
            <dl className="space-y-1.5 text-sm">{byProfile.map((b) => <div key={b.profileId} className="flex justify-between gap-3"><dt className="truncate text-muted">{profiles.get(b.profileId) ?? "–"}</dt><dd className="font-semibold">{b._count}</dd></div>)}</dl>
          )}
        </Card>
        <Card>
          <h2 className="mb-3 text-lg font-semibold">Organizações por plano</h2>
          {plans.length === 0 ? <p className="text-sm text-muted">Nenhuma organização ainda.</p> : (
            <dl className="space-y-1.5 text-sm">{plans.map((p) => <div key={p.plan} className="flex justify-between"><dt className="text-muted">{p.plan}</dt><dd className="font-semibold">{p._count}</dd></div>)}</dl>
          )}
          <p className="mt-3 text-xs text-muted">Os planos são registrados aqui pelo admin; a cobrança da assinatura ainda não é feita pela plataforma.</p>
        </Card>
        <Card>
          <div className="mb-3 flex items-baseline justify-between"><h2 className="text-lg font-semibold">Integrações</h2><Link href="/admin/integracoes" className="text-sm font-semibold text-primary">Detalhes →</Link></div>
          <ul className="space-y-1.5 text-sm">{ints.map((i) => <li key={i.key} className="flex items-center justify-between gap-3"><span className="truncate">{i.name}</span><Badge tone={i.active ? "success" : "neutral"}>{i.active ? "Ativa" : "Inativa"}</Badge></li>)}</ul>
        </Card>
        <Card className="lg:col-span-3">
          <div className="mb-3 flex items-baseline justify-between"><h2 className="text-lg font-semibold">Últimas ações administrativas</h2><Link href="/admin/auditoria" className="text-sm font-semibold text-primary">Log de auditoria →</Link></div>
          {recent.length === 0 ? <p className="text-sm text-muted">Nenhuma ação registrada.</p> : (
            <ul className="divide-y divide-line text-sm">{recent.map((r) => <li key={r.id} className="flex justify-between gap-3 py-2"><span>{auditLabel[r.action] ?? r.action}</span><span className="text-muted">{fmt(r.createdAt, "dd/MM/yyyy HH:mm")}</span></li>)}</ul>
          )}
        </Card>
      </div>
    </>
  );
}
