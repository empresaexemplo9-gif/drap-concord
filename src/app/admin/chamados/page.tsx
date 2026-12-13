import Link from "next/link";
import { cookies } from "next/headers";
import { Alert, Badge, Button, Card, EmptyState, PageHeader } from "@/components/ui";
import { CopyButton } from "@/components/copy-button";
import { db } from "@/lib/db";
import { accessLabel, fmt } from "@/lib/format";
import { TEMP_TTL_HOURS, TICKET_STATUS } from "@/lib/tickets";
import { dismissTicket, issueTempPassword } from "../actions";

export const metadata = { title: "Chamados" };
export const dynamic = "force-dynamic";

export default async function Chamados({ searchParams }: { searchParams: Promise<{ senha?: string; ok?: string; erro?: string }> }) {
  const sp = await searchParams;
  const contact = { select: { id: true, name: true, email: true, phone: true, role: true, disabledAt: true } } as const;
  const [open, closed] = await Promise.all([
    db.passwordTicket.findMany({ where: { status: "OPEN" }, include: { user: contact }, orderBy: { createdAt: "asc" } }),
    db.passwordTicket.findMany({ where: { status: { not: "OPEN" } }, include: { user: contact }, orderBy: { resolvedAt: "desc" }, take: 20 }),
  ]);
  let issued: { id: string; password: string } | null = null;
  if (sp.senha) {
    try {
      const raw = (await cookies()).get("concord_temp_password")?.value;
      const parsed = raw ? (JSON.parse(raw) as { id: string; password: string }) : null;
      if (parsed?.id === sp.senha) issued = parsed;
    } catch {}
  }
  const issuedTicket = sp.senha ? closed.find((t) => t.id === sp.senha) : null;
  const admins = new Map((await db.user.findMany({ where: { id: { in: [...new Set(closed.map((t) => t.resolvedById).filter((x): x is string => !!x))] } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));

  return (
    <>
      <PageHeader title="Chamados de recuperação de senha" subtitle="Confira os dados, gere a senha de uso único e envie pelo contato que já está no cadastro." />
      {sp.ok === "recusado" && <div className="mb-4"><Alert tone="success">Chamado recusado. Nada mudou na conta.</Alert></div>}
      {sp.erro && <div className="mb-4"><Alert tone="danger">{sp.erro}</Alert></div>}

      {sp.senha && (
        <Card className="mb-6 border-accent/40">
          <h2 className="font-sans text-base font-semibold">Senha de uso único{issuedTicket?.user ? ` de ${issuedTicket.user.name}` : ""}</h2>
          {issued ? (
            <>
              <p className="mt-1 text-sm text-muted">Copie agora: ela não será mostrada de novo (esta tela a esquece em 5 minutos). Vale por {TEMP_TTL_HOURS} horas e para uma única entrada; em seguida a pessoa é obrigada a criar a própria senha.</p>
              <div className="mt-3 flex flex-wrap items-center gap-2"><code className="rounded-xl bg-surface px-4 py-2.5 font-mono text-lg tracking-wider" data-testid="temp-password">{issued.password}</code><CopyButton text={issued.password} label="Copiar senha" /></div>
              {issuedTicket?.user && <p className="mt-3 text-sm">Envie para o contato do cadastro: <strong>{issuedTicket.user.phone ?? "sem telefone"}</strong> · <strong>{issuedTicket.user.email}</strong></p>}
              <p className="mt-2 text-xs text-muted">Nunca envie para um contato informado só no pedido: quem abriu o chamado pode não ser o titular.</p>
            </>
          ) : <p className="mt-1 text-sm text-muted">A senha já não está mais disponível nesta tela. Se ela se perdeu, a pessoa abre um novo chamado e você gera outra (a anterior deixa de valer).</p>}
        </Card>
      )}

      <h2 className="mb-3 text-xl font-semibold">Abertos <span className="text-muted">({open.length})</span></h2>
      {open.length === 0 ? <EmptyState title="Nenhum chamado aberto" text="Quando alguém pedir uma nova senha em “Esqueci minha senha”, o chamado aparece aqui e você é avisado." /> : (
        <ul className="space-y-3">
          {open.map((t) => (
            <li key={t.id} className="rounded-2xl border border-line bg-card p-4 shadow-soft">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 text-sm">
                  <p className="text-xs text-muted">Aberto em {fmt(t.createdAt, "dd/MM/yyyy 'às' HH:mm")}</p>
                  <p className="mt-1"><span className="text-muted">Informou:</span> <strong>{t.name}</strong> · {t.email}</p>
                  {t.user ? (
                    <p><span className="text-muted">Cadastro:</span> <strong>{t.user.name}</strong> · {t.user.email} · {t.user.phone ?? "sem telefone"} · {accessLabel[t.user.role]}</p>
                  ) : <p className="text-muted">Não existe conta com esse e-mail.</p>}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {!t.user ? <Badge tone="danger">Conta não encontrada</Badge> : t.nameMatches ? <Badge tone="success">Nome confere</Badge> : <Badge tone="warning">Nome não confere</Badge>}
                  {t.user?.disabledAt && <Badge tone="danger">Conta suspensa</Badge>}
                </div>
              </div>
              {t.user && !t.nameMatches && <p className="mt-2 rounded-xl bg-warning-bg p-3 text-sm text-warning">O nome informado é diferente do cadastro. Confirme a identidade por telefone antes de gerar a senha, ou recuse.</p>}
              <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-line pt-3">
                {t.user && !t.user.disabledAt && <form action={issueTempPassword}><input type="hidden" name="id" value={t.id} /><Button className="min-h-10">Gerar senha de uso único</Button></form>}
                <form action={dismissTicket}><input type="hidden" name="id" value={t.id} /><Button variant="ghost" className="min-h-10 text-muted">Recusar</Button></form>
                {t.user && <Link href={`/admin/auditoria?usuario=${t.user.id}`} className="ml-auto inline-flex min-h-10 items-center text-sm font-semibold text-primary">Ver atividade da conta</Link>}
              </div>
            </li>
          ))}
        </ul>
      )}

      {closed.length > 0 && (
        <>
          <h2 className="mb-3 mt-10 text-xl font-semibold">Encerrados recentes</h2>
          <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-card text-sm">
            {closed.map((t) => (
              <li key={t.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5">
                <span className="min-w-0 flex-1"><strong>{t.name}</strong> <span className="text-muted">· {t.email}{t.resolvedAt && ` · ${fmt(t.resolvedAt, "dd/MM/yyyy HH:mm")}`}{t.resolvedById && admins.get(t.resolvedById) && ` · por ${admins.get(t.resolvedById)}`}</span></span>
                <Badge tone={t.status === "RESOLVED" ? "success" : "neutral"}>{TICKET_STATUS[t.status]}</Badge>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}
