import Link from "next/link";
import { Avatar, Badge, ButtonLink, EmptyState, Input, PageHeader } from "@/components/ui";
import { requireProfessional } from "@/lib/auth";
import { db } from "@/lib/db";
import { professionalConfig } from "@/lib/profiles/registry";
import { fmt, stageLabel } from "@/lib/format";
import { can } from "@/lib/permissions";
import { clientRhythms, inactiveClients } from "@/lib/insights";
import { addDays } from "date-fns";

async function loadInactiveIds(orgId: string, professionalId: string, now: Date) {
  const [rows, clients] = await Promise.all([
    db.appointment.findMany({ where: { orgId, professionalId, status: { in: ["DONE", "PENDING", "CONFIRMED"] }, startsAt: { gte: addDays(now, -540) } }, select: { id: true, clientId: true, startsAt: true, endsAt: true, createdAt: true, status: true }, take: 50_000 }),
    db.client.findMany({ where: { orgId }, select: { id: true, name: true } }),
  ]);
  return inactiveClients(clientRhythms(rows.map((r) => ({ ...r, durationMin: 0, priceCents: 0, serviceName: "" })), clients, now)).map((r) => r.clientId);
}

export const metadata = { title: "Clientes" };

const stageTone = { LEAD: "warning", FIRST_VISIT: "info", ACTIVE: "success", INACTIVE: "neutral" } as const;

const PAGE = 40;
const STAGES = ["LEAD", "FIRST_VISIT", "ACTIVE", "INACTIVE"];

export default async function Clientes({ searchParams }: { searchParams: Promise<{ q?: string; etapa?: string; tag?: string; filtro?: string; p?: string }> }) {
  const { professional, orgId, memberRole } = await requireProfessional();
  const sp = await searchParams;
  const q = sp.q?.trim().slice(0, 80);
  const etapa = STAGES.includes(sp.etapa ?? "") ? sp.etapa : undefined;
  const tag = sp.tag?.trim().toLowerCase();
  const filtro = sp.filtro === "inativos" || sp.filtro === "pendencias" ? sp.filtro : undefined;
  const page = Math.max(1, Number(sp.p) || 1);
  const cfg = await professionalConfig(professional);
  const t = cfg.terminology.client;
  const now = new Date();
  // Inativos pelo mesmo critério do Assistente (ritmo de cada pessoa).
  const inactiveIds = filtro === "inativos" ? await loadInactiveIds(orgId, professional.id, now) : null;
  const where = {
    orgId,
    ...(q ? { OR: [{ name: { contains: q, mode: "insensitive" as const } }, { email: { contains: q, mode: "insensitive" as const } }, { phone: { contains: q } }] } : {}),
    ...(etapa ? { stage: etapa as "LEAD" } : {}),
    ...(tag ? { tags: { has: tag } } : {}),
    ...(inactiveIds ? { id: { in: inactiveIds } } : {}),
    ...(filtro === "pendencias" ? { followUps: { some: { doneAt: null } } } : {}),
  };
  const [clients, total, counts, pending, tagRows] = await Promise.all([
    db.client.findMany({
      where,
      orderBy: { name: "asc" },
      skip: (page - 1) * PAGE,
      take: PAGE,
      include: { appointments: { where: { status: "DONE" }, orderBy: { startsAt: "desc" }, take: 1, select: { startsAt: true } }, _count: { select: { followUps: { where: { doneAt: null } } } } },
    }),
    db.client.count({ where }),
    db.client.groupBy({ by: ["stage"], where: { orgId }, _count: true }),
    db.followUp.count({ where: { orgId, doneAt: null } }),
    db.client.findMany({ where: { orgId, NOT: { tags: { isEmpty: true } } }, select: { tags: true }, take: 2000 }),
  ]);
  const tagCounts = new Map<string, number>();
  for (const r of tagRows) for (const x of r.tags) tagCounts.set(x, (tagCounts.get(x) ?? 0) + 1);
  const topTags = [...tagCounts].sort((a, b) => b[1] - a[1]).slice(0, 8);
  const title = t.plural[0].toUpperCase() + t.plural.slice(1);
  const qs = (o: Record<string, string | number | undefined>) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries({ q, etapa, tag, filtro, ...o })) if (v !== undefined && v !== "") p.set(k, String(v));
    const s = p.toString();
    return `/app/clientes${s ? `?${s}` : ""}`;
  };
  const chip = (on: boolean) => `rounded-full border px-3 py-1.5 ${on ? "border-primary bg-primary text-on-primary" : "border-line bg-card hover:bg-surface"}`;
  const canManage = can(memberRole, "clients.manage");

  return (
    <>
      <PageHeader title={title} subtitle={`${total} ${total === 1 ? "resultado" : "resultados"} · cadastro, histórico e funil`} action={canManage ? <ButtonLink href="/app/clientes/novo">+ Novo(a) {t.singular}</ButtonLink> : undefined} />
      <form className="mb-4 flex gap-2" role="search" action="/app/clientes">
        <Input name="q" defaultValue={q} placeholder="Buscar por nome, e-mail ou telefone" aria-label="Buscar" />
        {etapa && <input type="hidden" name="etapa" value={etapa} />}
        {tag && <input type="hidden" name="tag" value={tag} />}
        {filtro && <input type="hidden" name="filtro" value={filtro} />}
        <button className="min-h-11 rounded-xl bg-primary px-4 text-sm font-semibold text-on-primary">Buscar</button>
      </form>
      <nav aria-label="Filtros" className="mb-5 space-y-2 text-sm">
        <div className="flex flex-wrap gap-2">
          <Link href="/app/clientes" className={chip(!etapa && !filtro && !tag)}>Todos</Link>
          {Object.entries(stageLabel).map(([k, v]) => (
            <Link key={k} href={qs({ etapa: etapa === k ? undefined : k, p: undefined })} aria-current={etapa === k ? "true" : undefined} className={chip(etapa === k)}>
              {v} <span className="opacity-70">{counts.find((c) => c.stage === k)?._count ?? 0}</span>
            </Link>
          ))}
          <Link href={qs({ filtro: filtro === "inativos" ? undefined : "inativos", p: undefined })} aria-current={filtro === "inativos" ? "true" : undefined} className={chip(filtro === "inativos")} title="Sem horário marcado e parados além do próprio ritmo">Sem retorno</Link>
          <Link href={qs({ filtro: filtro === "pendencias" ? undefined : "pendencias", p: undefined })} aria-current={filtro === "pendencias" ? "true" : undefined} className={chip(filtro === "pendencias")}>Com pendência <span className="opacity-70">{pending}</span></Link>
        </div>
        {topTags.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-semibold uppercase tracking-wider text-muted">Tags</span>
            {topTags.map(([name, n]) => <Link key={name} href={qs({ tag: tag === name ? undefined : name, p: undefined })} aria-current={tag === name ? "true" : undefined} className={chip(tag === name)}>{name} <span className="opacity-70">{n}</span></Link>)}
          </div>
        )}
      </nav>
      {clients.length === 0 ? (
        q || etapa || tag || filtro ? <EmptyState title="Nada encontrado" text="Nenhum cadastro combina com a busca e os filtros." action={<ButtonLink href="/app/clientes" variant="secondary">Limpar filtros</ButtonLink>} /> :
        <EmptyState title={`Nenhum(a) ${t.singular} por aqui`} text="Cadastre manualmente ou compartilhe sua página pública para receber agendamentos." action={canManage ? <ButtonLink href="/app/clientes/novo" variant="secondary">Cadastrar</ButtonLink> : undefined} />
      ) : (
        <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-card">
          {clients.map((c) => (
            <li key={c.id}>
              <Link href={`/app/clientes/${c.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-surface">
                <Avatar name={c.name} size={40} />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold">{c.name}</p>
                  <p className="truncate text-sm text-muted">{c.email ?? c.phone ?? "Sem contato"}{c.tags.length > 0 && ` · ${c.tags.join(", ")}`}</p>
                </div>
                <span className="hidden text-right text-xs text-muted sm:block">{c.appointments[0] ? <>Último atendimento<br />{fmt(c.appointments[0].startsAt, "dd/MM/yyyy", professional.timezone)}</> : "Sem atendimento realizado"}</span>
                {c._count.followUps > 0 && <Badge tone="warning">{c._count.followUps} {c._count.followUps === 1 ? "pendência" : "pendências"}</Badge>}
                <Badge tone={stageTone[c.stage]}>{stageLabel[c.stage]}</Badge>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {total > PAGE && (
        <nav aria-label="Páginas" className="mt-4 flex items-center justify-between text-sm">
          {page > 1 ? <Link href={qs({ p: page - 1 })} className="font-semibold text-primary">← Anteriores</Link> : <span />}
          <span className="text-muted">Página {page} de {Math.ceil(total / PAGE)}</span>
          {page * PAGE < total ? <Link href={qs({ p: page + 1 })} className="font-semibold text-primary">Próximos →</Link> : <span />}
        </nav>
      )}
    </>
  );
}
