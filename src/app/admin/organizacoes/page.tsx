import Link from "next/link";
import { Alert, Badge, Button, EmptyState, Input, PageHeader, Select } from "@/components/ui";
import { db } from "@/lib/db";
import { fmt } from "@/lib/format";
import { setOrgPlan, setProfessionalPublic } from "../actions";

export const metadata = { title: "Organizações" };

const PAGE = 25;
const PLANS = { TRIAL: "Teste", ESSENTIAL: "Essencial", PRO: "Pro", CLINIC: "Clínica" } as const;
const okMsg: Record<string, string> = { plano: "Plano atualizado.", listado: "Profissional voltou a aparecer na vitrine.", oculto: "Profissional ocultado da vitrine." };

export default async function Organizacoes({ searchParams }: { searchParams: Promise<{ q?: string; p?: string; ok?: string }> }) {
  const sp = await searchParams;
  const q = sp.q?.trim().slice(0, 80) ?? "";
  const page = Math.max(1, Number(sp.p) || 1);
  const where = { professionals: { some: { user: { isSandbox: false } } }, ...(q ? { OR: [{ name: { contains: q, mode: "insensitive" as const } }, { professionals: { some: { OR: [{ displayName: { contains: q, mode: "insensitive" as const } }, { slug: { contains: q.toLowerCase() } }] } } }] } : {}) };
  const [orgs, total] = await Promise.all([
    db.organization.findMany({
      where, orderBy: { createdAt: "desc" }, skip: (page - 1) * PAGE, take: PAGE,
      include: { professionals: { select: { id: true, displayName: true, slug: true, isPublic: true, registryVerified: true, registryNumber: true, profile: { select: { name: true } }, user: { select: { disabledAt: true, email: true } } } }, _count: { select: { clients: true, appointments: true, members: true } } },
    }),
    db.organization.count({ where }),
  ]);
  const now = new Date();
  return (
    <>
      <PageHeader title="Organizações e profissionais" subtitle={`${total} ${total === 1 ? "organização" : "organizações"}. Plano, período de teste e presença na vitrine.`} />
      {sp.ok && okMsg[sp.ok] && <div className="mb-4"><Alert tone="success">{okMsg[sp.ok]}</Alert></div>}
      <div className="mb-4"><Alert tone="info">O plano é um registro administrativo: a plataforma ainda não cobra a assinatura nem limita recursos por plano.</Alert></div>
      <form className="mb-5 flex gap-2" role="search" action="/admin/organizacoes">
        <Input name="q" defaultValue={q} placeholder="Buscar por organização, profissional ou endereço da página" aria-label="Buscar organizações" />
        <button className="min-h-11 rounded-xl bg-primary px-4 text-sm font-semibold text-on-primary">Buscar</button>
      </form>
      {orgs.length === 0 ? <EmptyState title="Nenhuma organização encontrada" text="Organizações são criadas quando um profissional conclui o cadastro." /> : (
        <ul className="space-y-3">
          {orgs.map((o) => (
            <li key={o.id} className="rounded-2xl border border-line bg-card p-4 shadow-soft">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-serif text-lg font-semibold">{o.name}</p>
                  <p className="text-sm text-muted">Desde {fmt(o.createdAt, "dd/MM/yyyy")} · {o._count.members} {o._count.members === 1 ? "membro" : "membros"} · {o._count.clients} clientes · {o._count.appointments} agendamentos</p>
                </div>
                <div className="flex items-center gap-1.5">
                  <Badge tone={o.plan === "TRIAL" ? "warning" : "success"}>{PLANS[o.plan]}</Badge>
                  {o.plan === "TRIAL" && o.trialEndsAt && <Badge tone={o.trialEndsAt < now ? "danger" : "neutral"}>{o.trialEndsAt < now ? "Teste encerrado em" : "Teste até"} {fmt(o.trialEndsAt, "dd/MM/yyyy")}</Badge>}
                </div>
              </div>
              <ul className="mt-3 space-y-2 border-t border-line pt-3 text-sm">
                {o.professionals.map((p) => (
                  <li key={p.id} className="flex flex-wrap items-center gap-2">
                    <span className="min-w-0 flex-1"><Link href={`/p/${p.slug}`} className="font-semibold hover:text-primary">{p.displayName}</Link> <span className="text-muted">· {p.profile.name} · {p.user.email}</span></span>
                    {p.registryNumber && <Badge tone={p.registryVerified ? "success" : "warning"}>{p.registryVerified ? "Registro verificado" : "Registro a verificar"}</Badge>}
                    {p.user.disabledAt ? <Badge tone="danger">Conta suspensa</Badge> : (
                      <form action={setProfessionalPublic} className="flex items-center gap-2">
                        <input type="hidden" name="id" value={p.id} /><input type="hidden" name="q" value={q} /><input type="hidden" name="public" value={p.isPublic ? "0" : "1"} />
                        <Badge tone={p.isPublic ? "info" : "neutral"}>{p.isPublic ? "Na vitrine" : "Fora da vitrine"}</Badge>
                        <button className="min-h-9 font-semibold text-primary">{p.isPublic ? "Ocultar" : "Exibir"}</button>
                      </form>
                    )}
                  </li>
                ))}
              </ul>
              <details className="mt-3">
                <summary className="cursor-pointer text-sm font-semibold text-primary">Alterar plano</summary>
                <form action={setOrgPlan} className="mt-2 flex flex-wrap items-end gap-2">
                  <input type="hidden" name="id" value={o.id} /><input type="hidden" name="q" value={q} />
                  <label className="text-xs font-medium text-muted">Plano<Select name="plan" defaultValue={o.plan} className="mt-1 min-h-10 py-1 text-sm">{Object.entries(PLANS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></label>
                  <label className="text-xs font-medium text-muted">Fim do teste (só no plano Teste)<Input name="trialEndsAt" type="date" defaultValue={o.trialEndsAt ? o.trialEndsAt.toISOString().slice(0, 10) : ""} className="mt-1 min-h-10 py-1 text-sm" /></label>
                  <Button variant="secondary" className="min-h-10">Salvar plano</Button>
                </form>
              </details>
            </li>
          ))}
        </ul>
      )}
      {total > PAGE && (
        <nav aria-label="Páginas" className="mt-4 flex items-center justify-between text-sm">
          {page > 1 ? <Link href={`/admin/organizacoes?q=${encodeURIComponent(q)}&p=${page - 1}`} className="font-semibold text-primary">← Anteriores</Link> : <span />}
          <span className="text-muted">Página {page} de {Math.ceil(total / PAGE)}</span>
          {page * PAGE < total ? <Link href={`/admin/organizacoes?q=${encodeURIComponent(q)}&p=${page + 1}`} className="font-semibold text-primary">Próximos →</Link> : <span />}
        </nav>
      )}
    </>
  );
}
