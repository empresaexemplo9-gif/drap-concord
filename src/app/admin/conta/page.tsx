import { Alert, Card, Field, Input, PageHeader } from "@/components/ui";
import { SubmitButton } from "@/components/submit-button";
import { requireUser } from "@/lib/auth";
import { changePassword } from "@/app/account-actions";

export const metadata = { title: "Minha conta" };

export default async function AdminConta({ searchParams }: { searchParams: Promise<{ ok?: string; erro?: string }> }) {
  const user = await requireUser(["PLATFORM_ADMIN"]);
  const { ok, erro } = await searchParams;
  return (
    <>
      <PageHeader title="Minha conta" subtitle={`${user.name} · ${user.email}`} />
      <Card id="senha" className="max-w-xl">
        <h2 className="text-lg font-semibold">Trocar senha</h2>
        <p className="mt-1 text-sm text-muted">Se a senha do admin vem das variáveis de ambiente do deploy (ADMIN_PASSWORD), ela é reaplicada a cada deploy: troque lá também.</p>
        <form action={changePassword} className="mt-4 space-y-3">
          {ok === "senha" && <Alert tone="success">Senha alterada. Os outros aparelhos foram desconectados.</Alert>}
          {erro && <Alert tone="danger">{erro}</Alert>}
          <Field label="Senha atual" htmlFor="current"><Input id="current" name="current" type="password" autoComplete="current-password" required /></Field>
          <Field label="Nova senha" htmlFor="password" hint="Pelo menos 8 caracteres."><Input id="password" name="password" type="password" autoComplete="new-password" minLength={8} required /></Field>
          <Field label="Repita a nova senha" htmlFor="confirm"><Input id="confirm" name="confirm" type="password" autoComplete="new-password" minLength={8} required /></Field>
          <SubmitButton>Trocar senha</SubmitButton>
        </form>
      </Card>
    </>
  );
}
