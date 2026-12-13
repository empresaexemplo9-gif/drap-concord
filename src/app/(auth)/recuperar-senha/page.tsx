import Link from "next/link";
import { Alert, Card, Field, Input } from "@/components/ui";
import { SubmitButton } from "@/components/submit-button";
import { openTicket } from "@/app/account-actions";
import { TEMP_TTL_HOURS } from "@/lib/tickets";

export const metadata = { title: "Recuperar senha", robots: { index: false } };

export default async function RecuperarSenha({ searchParams }: { searchParams: Promise<{ aberto?: string; erro?: string }> }) {
  const { aberto, erro } = await searchParams;
  return (
    <Card className="p-6 sm:p-8">
      <h1 className="text-2xl font-semibold">Esqueceu a senha?</h1>
      {aberto ? (
        <div className="mt-4 space-y-4">
          <Alert tone="success">Chamado aberto. Se os dados conferirem com um cadastro, a equipe da DRAP entra em contato pelo telefone ou e-mail da sua conta.</Alert>
          <ol className="list-decimal space-y-2 pl-5 text-sm text-muted">
            <li>Você recebe uma <strong className="text-ink">senha de uso único</strong>, válida por {TEMP_TTL_HOURS} horas.</li>
            <li>Entre com ela na tela de login.</li>
            <li>A plataforma pede na hora que você crie a sua nova senha.</li>
          </ol>
          <p className="text-sm text-muted">Por segurança, a senha só é enviada para o contato que já está no seu cadastro. Sua senha atual continua valendo até você criar a nova.</p>
        </div>
      ) : (
        <>
          <p className="mt-1 text-sm text-muted">Abra um chamado com o e-mail e o nome completo do seu cadastro. A equipe da DRAP confere os dados e envia uma senha de uso único para você entrar e criar uma nova.</p>
          <form action={openTicket} className="mt-6 space-y-4">
            {erro && <Alert tone="danger">{erro}</Alert>}
            <Field label="E-mail da conta" htmlFor="email"><Input id="email" name="email" type="email" autoComplete="email" required maxLength={200} /></Field>
            <Field label="Nome completo" htmlFor="name" hint="Como está no seu cadastro na plataforma."><Input id="name" name="name" autoComplete="name" required minLength={3} maxLength={120} /></Field>
            <SubmitButton className="w-full" pendingText="Abrindo…">Abrir chamado</SubmitButton>
          </form>
        </>
      )}
      <p className="mt-6 text-center text-sm"><Link href="/entrar" className="font-semibold text-primary underline-offset-4 hover:underline">← Voltar para entrar</Link></p>
    </Card>
  );
}
