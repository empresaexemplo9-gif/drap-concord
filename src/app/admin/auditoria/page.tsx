import Link from "next/link";
import { EmptyState, Input, PageHeader, Select } from "@/components/ui";
import { db } from "@/lib/db";
import { auditGroups, auditLabel } from "@/lib/audit-labels";
import { fmt } from "@/lib/format";

export const metadata = { title: "Auditoria" };

const PAGE = 50;

export default async function Auditoria({ searchParams }: { searchParams: Promise<{ grupo?: string; usuario?: string; de?: string; ate?: string; p?: string }> }) {
  const sp = await searchParams;
  const page = Math.max(1, Number(sp.p) || 1);
  const day = (s?: string) => (s && /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(`${s}T00:00:00-03:00`) : null);
  const from = day(sp.de), to = day(sp.ate);
  const grupo = sp.grupo && sp.grupo in auditGroups ? sp.grupo : undefined;
  const where = {
    ...(grupo ? { action: { startsWith: `${grupo}.` } } : {}),
    ...(sp.usuario ? { userId: sp.usuario } : {}),
    ...(from || to ? { createdAt: { ...(from ? { gte: from } : {}), ...(to ? { lt: new Date(to.getTime() + 86_400_000) } : {}) } } : {}),
  };
  const [logs, total] = await Promise.all([
    db.auditLog.findMany({ where, orderBy: { createdAt: "desc" }, skip: (page - 1) * PAGE, take: PAGE, include: { org: { select: { name: true } } } }),
    db.auditLog.count({ where }),
  ]);
  const users = new Map((await db.user.findMany({ where: { id: { in: [...new Set(logs.map((l) => l.userId).filter((x): x is string => !!x))] } }, select: { id: true, name: true, email: true } })).map((u) => [u.id, u]));
  const filtered = sp.usuario ? users.get(sp.usuario) ?? (await db.user.findUnique({ where: { id: sp.usuario }, select: { id: true, name: true, email: true } })) : null;
  const href = (p: number) => `/admin/auditoria?${new URLSearchParams(Object.entries({ grupo, usuario: sp.usuario, de: sp.de, ate: sp.ate, p: String(p) }).filter(([, v]) => v) as [string, string][])}`;
  const groups = [...new Map(Object.entries(auditGroups).map(([k, v]) => [v, k])).entries()].map(([label]) => label);

  return (
    <>
      <PageHeader title="Log de auditoria" subtitle={`${total} ${total === 1 ? "registro" : "registros"}. Quem fez o quê e quando; o conteúdo dos atendimentos nunca aparece aqui.`} />
      <form className="mb-5 grid gap-2 rounded-2xl border border-line bg-card p-3 sm:grid-cols-[1.2fr_1fr_1fr_auto]" action="/admin/auditoria" aria-label="Filtrar o log">
        {sp.usuario && <input type="hidden" name="usuario" value={sp.usuario} />}
        <Select name="grupo" defaultValue={grupo ?? ""} aria-label="Tipo de ação">
          <option value="">Todas as ações</option>
          {groups.map((label) => <optgroup key={label} label={label}>{Object.entries(auditGroups).filter(([, v]) => v === label).map(([k]) => <option key={k} value={k}>{label} · {k}</option>)}</optgroup>)}
        </Select>
        <Input name="de" type="date" defaultValue={sp.de} aria-label="De" />
        <Input name="ate" type="date" defaultValue={sp.ate} aria-label="Até" />
        <button className="min-h-11 rounded-xl bg-primary px-4 text-sm font-semibold text-on-primary">Filtrar</button>
      </form>
      {filtered && <p className="mb-4 text-sm">Atividade de <strong>{filtered.name}</strong> ({filtered.email}). <Link href="/admin/auditoria" className="font-semibold text-primary">Ver todos</Link></p>}
      {logs.length === 0 ? <EmptyState title="Nada registrado" text="Nenhum registro combina com os filtros." /> : (
        <div className="overflow-x-auto rounded-2xl border border-line bg-card">
          <table className="w-full min-w-[720px] text-sm">
            <caption className="sr-only">Registros de auditoria</caption>
            <thead className="bg-surface text-left text-xs text-muted"><tr><th scope="col" className="px-4 py-2.5 font-medium">Quando</th><th scope="col" className="px-4 py-2.5 font-medium">Ação</th><th scope="col" className="px-4 py-2.5 font-medium">Quem</th><th scope="col" className="px-4 py-2.5 font-medium">Organização</th><th scope="col" className="px-4 py-2.5 font-medium">Detalhe</th></tr></thead>
            <tbody className="divide-y divide-line">
              {logs.map((l) => {
                const u = l.userId ? users.get(l.userId) : null;
                const meta = l.meta && typeof l.meta === "object" ? Object.entries(l.meta as Record<string, unknown>).filter(([, v]) => v !== null && typeof v !== "object").map(([k, v]) => `${k}: ${String(v).slice(0, 60)}`).join(" · ") : "";
                return (
                  <tr key={l.id}>
                    <td className="whitespace-nowrap px-4 py-2.5 text-muted">{fmt(l.createdAt, "dd/MM/yyyy HH:mm:ss")}</td>
                    <td className="px-4 py-2.5"><span className="font-medium">{auditLabel[l.action] ?? l.action}</span><span className="block text-xs text-muted">{l.action}</span></td>
                    <td className="px-4 py-2.5">{u ? <Link href={`/admin/auditoria?usuario=${u.id}`} className="hover:text-primary">{u.name}<span className="block text-xs text-muted">{u.email}</span></Link> : <span className="text-muted">{l.userId ? "Conta excluída" : "Sistema"}</span>}</td>
                    <td className="px-4 py-2.5 text-muted">{l.org?.name ?? "–"}</td>
                    <td className="px-4 py-2.5 text-xs text-muted">{l.entity}{meta && ` · ${meta}`}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {total > PAGE && (
        <nav aria-label="Páginas" className="mt-4 flex items-center justify-between text-sm">
          {page > 1 ? <Link href={href(page - 1)} className="font-semibold text-primary">← Mais recentes</Link> : <span />}
          <span className="text-muted">Página {page} de {Math.ceil(total / PAGE)}</span>
          {page * PAGE < total ? <Link href={href(page + 1)} className="font-semibold text-primary">Mais antigos →</Link> : <span />}
        </nav>
      )}
    </>
  );
}
