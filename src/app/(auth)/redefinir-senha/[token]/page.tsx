import Link from "next/link";
import { Alert, Card, Field, Input } from "@/components/ui";
import { SubmitButton } from "@/components/submit-button";
import { findReset } from "@/lib/password";
import { resetPassword } from "@/app/account-actions";

export const metadata = { title: "Nova senha", robots: { index: false }, referrer: "no-referrer" as const };

export default async function RedefinirSenha({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ erro?: string }> }) {
  const { token } = await params;
  const { erro } = await searchParams;
  const reset = await findReset(token);
  return (
    <Card className="p-6 sm:p-8">
      <h1 className="text-2xl font-semibold">Criar nova senha</h1>
      {!reset ? (
        <div className="mt-4 space-y-4">
          <Alert tone="danger">Este link expirou ou já foi usado.</Alert>
          <Link href="/recuperar-senha" className="inline-block font-semibold text-primary underline-offset-4 hover:underline">Pedir um novo link</Link>
        </div>
      ) : (
        <>
          <p className="mt-1 text-sm text-muted">Conta de {reset.user.name.split(" ")[0]} ({reset.user.email}). Ao salvar, todos os aparelhos conectados são desconectados.</p>
          <form action={resetPassword} className="mt-6 space-y-4">
            {erro && <Alert tone="danger">{erro}</Alert>}
            <input type="hidden" name="token" value={token} />
            <Field label="Nova senha" htmlFor="password" hint="Pelo menos 8 caracteres."><Input id="password" name="password" type="password" autoComplete="new-password" minLength={8} required /></Field>
            <Field label="Repita a nova senha" htmlFor="confirm"><Input id="confirm" name="confirm" type="password" autoComplete="new-password" minLength={8} required /></Field>
            <SubmitButton className="w-full" pendingText="Salvando…">Salvar e entrar</SubmitButton>
          </form>
        </>
      )}
    </Card>
  );
}
