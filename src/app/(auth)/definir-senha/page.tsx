import { redirect } from "next/navigation";
import { Alert, Card, Field, Input } from "@/components/ui";
import { SubmitButton } from "@/components/submit-button";
import { getUser } from "@/lib/auth";
import { definePassword } from "@/app/account-actions";
import { logout } from "../actions";

export const metadata = { title: "Criar nova senha", robots: { index: false } };

export default async function DefinirSenha({ searchParams }: { searchParams: Promise<{ erro?: string }> }) {
  const user = await getUser();
  if (!user) redirect("/entrar");
  if (!user.mustChangePassword) redirect("/");
  const { erro } = await searchParams;
  return (
    <Card className="p-6 sm:p-8">
      <h1 className="text-2xl font-semibold">Crie a sua nova senha</h1>
      <p className="mt-1 text-sm text-muted">Olá, {user.name.split(" ")[0]}. Você entrou com a senha de uso único, que já deixou de valer. Para continuar, crie uma senha só sua.</p>
      <form action={definePassword} className="mt-6 space-y-4">
        {erro && <Alert tone="danger">{erro}</Alert>}
        <Field label="Nova senha" htmlFor="password" hint="Pelo menos 8 caracteres."><Input id="password" name="password" type="password" autoComplete="new-password" minLength={8} required /></Field>
        <Field label="Repita a nova senha" htmlFor="confirm"><Input id="confirm" name="confirm" type="password" autoComplete="new-password" minLength={8} required /></Field>
        <SubmitButton className="w-full" pendingText="Salvando…">Salvar e continuar</SubmitButton>
      </form>
      <form action={logout} className="mt-4 text-center"><button className="min-h-11 text-sm font-semibold text-muted hover:text-ink">Sair</button></form>
    </Card>
  );
}
