import Link from "next/link";
import { Alert, Badge, Button, Card, EmptyState, Input, PageHeader } from "@/components/ui";
import { CopyButton } from "@/components/copy-button";
import { requireUser } from "@/lib/auth";
import { cookies } from "next/headers";
import { db } from "@/lib/db";
import { accessLabel, fmt } from "@/lib/format";
import { adminResetLink, setUserDisabled } from "../actions";

export const metadata = { title: "Usuários" };

const PAGE = 30;
const okMsg: Record<string, string> = { suspenso: "Conta suspensa. As sessões abertas foram encerradas e, se era profissional, a página saiu da vitrine.", reativado: "Conta reativada. Se era profissional, a página continua oculta até ser exibida de novo em Organizações." };

export default async function Usuarios({ searchParams }: { searchParams: Promise<{ q?: string; filtro?: string; p?: string; ok?: string; erro?: string; link?: string }> }) {
  const me = await requireUser(["PLATFORM_ADMIN"]);
  const sp = await searchParams;
  const q = sp.q?.trim().slice(0, 80) ?? "";
  const resetLink = sp.link ? (await cookies()).get("concord_reset_link")?.value : undefined;
  const page = Math.max(1, Number(sp.p) || 1);
  const role = ["PROFESSIONAL", "CLIENT", "PLATFORM_ADMIN"].includes(sp.filtro ?? "") ? (sp.filtro as "CLIENT") : undefined;
  const where = {
    isSandbox: false,
    ...(q ? { OR: [{ name: { contains: q, mode: "insensitive" as const } }, { email: { contains: q, mode: "insensitive" as const } }] } : {}),
    ...(role ? { role } : {}),
    ...(sp.filtro === "suspensas" ? { disabledAt: { not: null } } : {}),
  };
  const [users, total] = await Promise.all([
    db.user.findMany({ where, orderBy: { createdAt: "desc" }, skip: (page - 1) * PAGE, take: PAGE, select: { id: true, name: true, email: true, role: true, createdAt: true, disabledAt: true, professional: { select: { slug: true, displayName: true } }, _count: { select: { sessions: true } } } }),
    db.user.count({ where }),
  ]);
  const href = (o: Record<string, string | number | undefined>) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries({ q, filtro: sp.filtro, ...o })) if (v) p.set(k, String(v));
    return `/admin/usuarios?${p}`;
  };
  const chip = (on: boolean) => `rounded-full border px-3 py-1.5 text-sm ${on ? "border-primary bg-primary text-on-primary" : "border-line bg-card hover:bg-surface"}`;

  return (
    <>
      <PageHeader title="Usuários" subtitle={`${total} ${total === 1 ? "conta" : "contas"}. Suspender, reativar e ajudar a recuperar o acesso.`} />
      {sp.ok && okMsg[sp.ok] && <div className="mb-4"><Alert tone="success">{okMsg[sp.ok]}</Alert></div>}
      {sp.erro && <div className="mb-4"><Alert tone="danger">{sp.erro}</Alert></div>}
      {sp.link && (
        <Card className="mb-5 border-accent/40">
          <h2 className="font-sans text-base font-semibold">Link de redefinição de senha</h2>
          {resetLink ? (
            <>
              <p className="mt-1 text-sm text-muted">Copie agora e envie ao titular por um canal seguro. Vale por 1 hora, serve uma vez e desconecta todos os aparelhos. Esta tela deixa de mostrar o link em 2 minutos.</p>
              <div className="mt-3 flex flex-wrap items-center gap-2"><code className="min-w-0 flex-1 truncate rounded-xl bg-surface px-3 py-2.5 text-xs">{resetLink}</code><CopyButton text={resetLink} /></div>
            </>
          ) : <p className="mt-1 text-sm text-muted">O link já não está mais disponível nesta tela. Gere outro se precisar (o anterior deixa de valer).</p>}
        </Card>
      )}
      <form className="mb-3 flex gap-2" role="search" action="/admin/usuarios">
        <Input name="q" defaultValue={q} placeholder="Buscar por nome ou e-mail" aria-label="Buscar usuários" />
        {sp.filtro && <input type="hidden" name="filtro" value={sp.filtro} />}
        <button className="min-h-11 rounded-xl bg-primary px-4 text-sm font-semibold text-on-primary">Buscar</button>
      </form>
      <nav aria-label="Filtros" className="mb-5 flex flex-wrap gap-2">
        <Link href={href({ filtro: undefined, p: undefined })} className={chip(!sp.filtro)}>Todas</Link>
        {([["PROFESSIONAL", "Profissionais"], ["CLIENT", "Clientes"], ["PLATFORM_ADMIN", "Admins"], ["suspensas", "Suspensas"]] as const).map(([k, v]) => <Link key={k} href={href({ filtro: k, p: undefined })} className={chip(sp.filtro === k)}>{v}</Link>)}
      </nav>
      {users.length === 0 ? <EmptyState title="Nenhuma conta encontrada" text="Tente outro nome, e-mail ou filtro." /> : (
        <ul className="space-y-2">
          {users.map((u) => (
            <li key={u.id} className="rounded-2xl border border-line bg-card p-4 shadow-soft">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-semibold">{u.name} {u.id === me.id && <span className="font-normal text-muted">(você)</span>}</p>
                  <p className="truncate text-sm text-muted">{u.email} · desde {fmt(u.createdAt, "dd/MM/yyyy")} · {u._count.sessions} {u._count.sessions === 1 ? "sessão" : "sessões"}</p>
                  {u.professional && <p className="text-sm"><Link href={`/p/${u.professional.slug}`} className="font-medium text-primary hover:underline">/p/{u.professional.slug}</Link></p>}
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <Badge tone="info">{accessLabel[u.role]}</Badge>
                  {u.disabledAt && <Badge tone="danger">Suspensa em {fmt(u.disabledAt, "dd/MM/yyyy")}</Badge>}
                </div>
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-line pt-3">
                <form action={adminResetLink}><input type="hidden" name="id" value={u.id} /><Button variant="secondary" className="min-h-10">Gerar link de nova senha</Button></form>
                <Link href={`/admin/auditoria?usuario=${u.id}`} className="inline-flex min-h-10 items-center rounded-xl px-3 text-sm font-semibold text-primary hover:bg-surface">Ver atividade</Link>
                {u.id !== me.id && (
                  <details className="ml-auto">
                    <summary className={`inline-flex min-h-10 cursor-pointer items-center rounded-xl px-3 text-sm font-semibold ${u.disabledAt ? "text-primary" : "text-danger"}`}>{u.disabledAt ? "Reativar conta" : "Suspender conta"}</summary>
                    <form action={setUserDisabled} className="mt-2 flex flex-wrap items-end gap-2">
                      <input type="hidden" name="id" value={u.id} />
                      <input type="hidden" name="q" value={q} />
                      <input type="hidden" name="disable" value={u.disabledAt ? "0" : "1"} />
                      <label className="text-xs font-medium text-muted">Motivo (fica no log de auditoria)<Input name="reason" maxLength={300} required={!u.disabledAt} className="mt-1 min-h-10 py-1 text-sm" /></label>
                      <Button variant={u.disabledAt ? "primary" : "danger"} className="min-h-10">Confirmar</Button>
                    </form>
                  </details>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {total > PAGE && (
        <nav aria-label="Páginas" className="mt-4 flex items-center justify-between text-sm">
          {page > 1 ? <Link href={href({ p: page - 1 })} className="font-semibold text-primary">← Anteriores</Link> : <span />}
          <span className="text-muted">Página {page} de {Math.ceil(total / PAGE)}</span>
          {page * PAGE < total ? <Link href={href({ p: page + 1 })} className="font-semibold text-primary">Próximos →</Link> : <span />}
        </nav>
      )}
    </>
  );
}
