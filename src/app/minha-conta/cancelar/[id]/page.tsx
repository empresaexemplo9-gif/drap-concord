import Link from "next/link";
import { notFound } from "next/navigation";
import { Alert, ButtonLink, Card, Field, PageHeader, Textarea } from "@/components/ui";
import { SubmitButton } from "@/components/submit-button";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { clientCanChange } from "@/lib/booking";
import { dateLong, time } from "@/lib/format";
import { cancel } from "../../actions";

export const metadata = { title: "Cancelar agendamento" };

export default async function Cancelar({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requireUser(["CLIENT"]);
  const appt = await db.appointment.findFirst({ where: { id, client: { userId: user.id }, status: { in: ["PENDING", "CONFIRMED"] } }, include: { service: true, professional: true } });
  if (!appt) notFound();
  const tz = appt.professional.timezone;
  const policy = await clientCanChange(appt);
  return (
    <>
      <Link href="/minha-conta" className="text-sm font-semibold text-primary">← Voltar</Link>
      <PageHeader title="Cancelar este agendamento?" subtitle={`${appt.service.name} com ${appt.professional.displayName} · ${dateLong(appt.startsAt, tz)}, ${time(appt.startsAt, tz)}`} />
      {!policy.allowed ? (
        <Alert tone="warning">Cancelamentos pelo app só até {policy.minHours}h antes do horário. Fale com {appt.professional.displayName} pelo contato combinado.</Alert>
      ) : (
        <Card className="max-w-2xl">
          <form action={cancel} className="space-y-5">
            <input type="hidden" name="id" value={appt.id} />
            <p className="text-sm text-muted">O horário volta a ficar livre para outras pessoas e {appt.professional.displayName.split(" ")[0]} é avisado(a). Se a ideia é só mudar o dia, prefira reagendar.</p>
            <Field label="Motivo (opcional)" htmlFor="reason" hint="Ajuda o profissional a se organizar."><Textarea id="reason" name="reason" maxLength={500} /></Field>
            <div className="flex flex-wrap gap-2">
              <SubmitButton variant="danger" pendingText="Cancelando…">Sim, cancelar</SubmitButton>
              <ButtonLink href={`/minha-conta/remarcar/${appt.id}`} variant="secondary">Prefiro reagendar</ButtonLink>
              <ButtonLink href="/minha-conta" variant="ghost">Manter agendamento</ButtonLink>
            </div>
          </form>
        </Card>
      )}
    </>
  );
}
