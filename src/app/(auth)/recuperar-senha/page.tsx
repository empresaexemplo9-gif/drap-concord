import Link from "next/link";
import { Alert, Card, Field, Input } from "@/components/ui";
import { SubmitButton } from "@/components/submit-button";
import { emailEnabled } from "@/lib/channels/email";
import { forgotPassword } from "@/app/account-actions";

export const metadata = { title: "Recuperar senha", robots: { index: false } };

const SUPPORT = "drap@drap.app.br";

export default async function RecuperarSenha({ searchParams }: { searchParams: Promise<{ enviado?: string; indisponivel?: string; erro?: string }> }) {
  const { enviado, indisponivel, erro } = await searchParams;
  const enabled = emailEnabled();
  return (
    <Card className="p-6 sm:p-8">
      <h1 className="text-2xl font-semibold">Esqueceu a senha?</h1>
      {enviado ? (
        <div className="mt-4 space-y-4">
          <Alert tone="success">Se existe uma conta com esse e-mail, enviamos um link para criar uma nova senha. Ele vale por 1 hora.</Alert>
          <p className="text-sm text-muted">Não chegou? Confira a caixa de spam ou peça de novo em alguns minutos.</p>
        </div>
      ) : !enabled || indisponivel ? (
        <div className="mt-4 space-y-4">
          <Alert tone="warning">O envio de e-mails ainda não está ativo nesta plataforma, então a redefinição automática não está disponível.</Alert>
          <p className="text-sm text-muted">
            Escreva para <a className="font-semibold text-primary" href={`mailto:${SUPPORT}?subject=${encodeURIComponent("Redefinir minha senha na DRAP Concord")}`}>{SUPPORT}</a> a partir do e-mail da sua conta. O suporte envia um link pessoal para você criar uma nova senha (válido por 1 hora).
          </p>
        </div>
      ) : (
        <>
          <p className="mt-1 text-sm text-muted">Informe o e-mail da sua conta. Enviamos um link para você criar uma nova senha.</p>
          <form action={forgotPassword} className="mt-6 space-y-4">
            {erro && <Alert tone="danger">{erro}</Alert>}
            <Field label="E-mail" htmlFor="email"><Input id="email" name="email" type="email" autoComplete="email" required /></Field>
            <SubmitButton className="w-full" pendingText="Enviando…">Enviar link</SubmitButton>
          </form>
        </>
      )}
      <p className="mt-6 text-center text-sm"><Link href="/entrar" className="font-semibold text-primary underline-offset-4 hover:underline">← Voltar para entrar</Link></p>
    </Card>
  );
}
