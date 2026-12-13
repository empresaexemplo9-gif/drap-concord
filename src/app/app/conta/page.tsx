import { Alert, Card, Field, Input, PageHeader } from "@/components/ui";
import { SubmitButton } from "@/components/submit-button";
import { requireProfessional } from "@/lib/auth";
import { db } from "@/lib/db";
import { fmt } from "@/lib/format";
import { memberRoleLabel } from "@/lib/permissions";
import { changePassword } from "@/app/account-actions";

export const metadata = { title: "Conta e senha" };

const actionLabel: Record<string, string> = { "auth.login": "Entrada na conta", "auth.password_changed": "Senha alterada", "auth.password_reset": "Senha redefinida por link", "auth.reset_requested": "Pedido de redefinição de senha", "auth.ticket_opened": "Chamado de recuperação de senha aberto", "auth.temp_password_used": "Entrada com senha de uso único", "auth.password_set_after_temp": "Nova senha criada" };

export default async function Conta({ searchParams }: { searchParams: Promise<{ ok?: string; erro?: string }> }) {
  const { user, memberRole, professional } = await requireProfessional();
  const { ok, erro } = await searchParams;
  const [sessions, activity] = await Promise.all([
    db.session.count({ where: { userId: user.id, expiresAt: { gt: new Date() } } }),
    db.auditLog.findMany({ where: { userId: user.id, action: { in: Object.keys(actionLabel) } }, orderBy: { createdAt: "desc" }, take: 8 }),
  ]);
  return (
    <>
      <PageHeader title="Conta e senha" subtitle="Seu acesso à plataforma." />
      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="h-fit space-y-1 text-sm">
          <p><span className="text-muted">Nome:</span> {user.name}</p>
          <p><span className="text-muted">E-mail de acesso:</span> {user.email}</p>
          <p><span className="text-muted">Papel:</span> {memberRoleLabel[memberRole]}{memberRole !== "OWNER" && ` na equipe de ${professional.displayName}`}</p>
          <p><span className="text-muted">Sessões abertas:</span> {sessions}</p>
        </Card>
        <Card id="senha" className="scroll-mt-24">
          <h2 className="text-lg font-semibold">Trocar senha</h2>
          <p className="mt-1 text-sm text-muted">Ao trocar, os outros aparelhos conectados a esta conta são desconectados.</p>
          <form action={changePassword} className="mt-4 space-y-3">
            {ok === "senha" && <Alert tone="success">Senha alterada. Os outros aparelhos foram desconectados.</Alert>}
            {erro && <Alert tone="danger">{erro}</Alert>}
            <Field label="Senha atual" htmlFor="current"><Input id="current" name="current" type="password" autoComplete="current-password" required /></Field>
            <Field label="Nova senha" htmlFor="password" hint="Pelo menos 8 caracteres."><Input id="password" name="password" type="password" autoComplete="new-password" minLength={8} required /></Field>
            <Field label="Repita a nova senha" htmlFor="confirm"><Input id="confirm" name="confirm" type="password" autoComplete="new-password" minLength={8} required /></Field>
            <SubmitButton>Trocar senha</SubmitButton>
          </form>
        </Card>
        <Card className="lg:col-span-2">
          <h2 className="text-lg font-semibold">Atividade recente da conta</h2>
          {activity.length === 0 ? <p className="mt-1 text-sm text-muted">Nada registrado ainda.</p> : (
            <ul className="mt-2 divide-y divide-line text-sm">
              {activity.map((a) => <li key={a.id} className="flex justify-between gap-3 py-2"><span>{actionLabel[a.action]}</span><span className="text-muted">{fmt(a.createdAt, "dd/MM/yyyy HH:mm", professional.timezone)}</span></li>)}
            </ul>
          )}
          <p className="mt-3 text-xs text-muted">Viu algo que não reconhece? Troque a senha agora.</p>
        </Card>
      </div>
    </>
  );
}
