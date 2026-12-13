import Link from "next/link";
import { Alert, Card, Field, Input, PageHeader, Select, Textarea } from "@/components/ui";
import { SlotPicker } from "@/components/slot-picker";
import { SubmitButton } from "@/components/submit-button";
import { requirePermission } from "@/lib/auth";
import { db } from "@/lib/db";
import { addDays } from "date-fns";
import { FREQUENCIES, MAX_OCCURRENCES } from "@/lib/booking";
import { suggestSlots } from "@/lib/insights";
import { fmt } from "@/lib/format";
import { tenant } from "@/lib/tenant";
import { availableSlots } from "@/lib/booking";
import { professionalConfig } from "@/lib/profiles/registry";
import { modalityLabel, money } from "@/lib/format";
import { createAppointment } from "../actions";

export const metadata = { title: "Novo agendamento" };

export default async function Agendar({ searchParams }: { searchParams: Promise<{ servico?: string; cliente?: string; erro?: string }> }) {
  const { professional, orgId } = await requirePermission("agenda.manage");
  const { servico, cliente, erro } = await searchParams;
  const cfg = await professionalConfig(professional);
  const t = cfg.terminology;
  const services = (await tenant(orgId).services.list(professional.id)).filter((s) => s.active);
  const clients = await tenant(orgId).clients.list();
  const service = services.find((s) => s.id === servico);
  const slots = service ? await availableSlots(professional.id, service.id, 21) : [];
  // Sugestões: horários que encostam em outro atendimento e o hábito de quem está sendo agendado.
  const [nearby, habit] = service
    ? await Promise.all([
        db.appointment.findMany({ where: { orgId, professionalId: professional.id, status: { in: ["PENDING", "CONFIRMED"] }, startsAt: { gte: new Date(), lte: addDays(new Date(), 22) } }, select: { startsAt: true, endsAt: true } }),
        cliente ? db.appointment.findMany({ where: { orgId, clientId: cliente, status: "DONE" }, select: { startsAt: true }, orderBy: { startsAt: "desc" }, take: 12 }) : Promise.resolve([]),
      ])
    : [[], []];
  const suggestions = suggestSlots(slots, nearby, habit.map((h) => h.startsAt), professional.timezone);

  return (
    <>
      <PageHeader title="Novo agendamento" subtitle={`Marque um(a) ${t.appointment.singular} para um(a) ${t.client.singular}.`} />
      {erro && <div className="mb-4"><Alert tone="danger">{erro}</Alert></div>}

      {!service ? (
        <Card>
          <h2 className="mb-3 text-lg font-semibold">1. Qual serviço?</h2>
          <div className="grid gap-2 sm:grid-cols-2">
            {services.map((s) => (
              <Link key={s.id} href={`/app/agendar?servico=${s.id}${cliente ? `&cliente=${cliente}` : ""}`} className="rounded-xl border border-line p-4 hover:border-primary">
                <p className="font-semibold">{s.name}</p>
                <p className="text-sm text-muted">{s.durationMin} min · {modalityLabel[s.modality]} · {money(s.priceCents)}</p>
              </Link>
            ))}
          </div>
        </Card>
      ) : (
        <form action={createAppointment} className="grid gap-6 lg:grid-cols-[1fr_1.3fr]">
          <input type="hidden" name="serviceId" value={service.id} />
          <Card className="h-fit space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-muted">Serviço</p>
                <p className="font-semibold">{service.name} · {service.durationMin} min</p>
              </div>
              <Link href="/app/agendar" className="text-sm font-semibold text-primary">Trocar</Link>
            </div>
            <Field label={`${t.client.singular[0].toUpperCase()}${t.client.singular.slice(1)}`} htmlFor="clientId">
              <Select id="clientId" name="clientId" defaultValue={cliente ?? ""}>
                <option value="novo">+ Novo(a) {t.client.singular}</option>
                {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </Select>
            </Field>
            <details className="rounded-xl bg-surface p-3" open={!cliente}>
              <summary className="cursor-pointer text-sm font-semibold">Dados do(a) novo(a) {t.client.singular}</summary>
              <div className="mt-3 space-y-3">
                <Field label="Nome" htmlFor="clientName"><Input id="clientName" name="clientName" /></Field>
                <Field label="E-mail" htmlFor="clientEmail"><Input id="clientEmail" name="clientEmail" type="email" /></Field>
                <Field label="Telefone" htmlFor="clientPhone"><Input id="clientPhone" name="clientPhone" type="tel" /></Field>
              </div>
            </details>
            <Field label="Observações" htmlFor="notes"><Textarea id="notes" name="notes" /></Field>
          </Card>
          <Card className="space-y-5">
            {suggestions.length > 0 && (
              <div className="rounded-xl border border-accent/40 bg-info-bg/50 p-3">
                <h2 className="font-sans text-sm font-semibold">Sugestões do assistente</h2>
                <ul className="mt-2 space-y-1.5">
                  {suggestions.map((s) => (
                    <li key={s.slot.toISOString()}>
                      <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-xl border border-line bg-card px-3 text-sm has-[:checked]:border-primary has-[:checked]:ring-2 has-[:checked]:ring-primary/20">
                        <input type="radio" name="start" value={s.slot.toISOString()} className="size-4 accent-[var(--primary)]" />
                        <span className="font-semibold first-letter:uppercase">{fmt(s.slot, "EEE dd/MM 'às' HH:mm", professional.timezone)}</span>
                        <span className="text-muted">{s.reasons.join(" · ")}</span>
                      </label>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <h2 className="text-lg font-semibold">Horários livres</h2>
            <SlotPicker slots={slots} tz={professional.timezone} required={false} />
            <details className="rounded-xl bg-surface p-3">
              <summary className="cursor-pointer text-sm font-semibold">Encaixar em outro horário</summary>
              <div className="mt-3"><Field label="Data e hora" htmlFor="manual" hint="Use para encaixes fora da disponibilidade."><Input id="manual" name="manual" type="datetime-local" /></Field></div>
            </details>
            <details className="rounded-xl bg-surface p-3">
              <summary className="cursor-pointer text-sm font-semibold">Repetir (série recorrente)</summary>
              <div className="mt-3 grid grid-cols-2 gap-3">
                <Field label="Frequência" htmlFor="frequency">
                  <Select id="frequency" name="frequency" defaultValue="">
                    <option value="">Não repetir</option>
                    {Object.entries(FREQUENCIES).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
                  </Select>
                </Field>
                <Field label="Quantas vezes" htmlFor="count" hint={`Até ${MAX_OCCURRENCES}, contando a primeira.`}><Input id="count" name="count" type="number" min={2} max={MAX_OCCURRENCES} defaultValue={4} /></Field>
              </div>
              <p className="mt-2 text-xs text-muted">Mesmo dia da semana e horário. Datas com conflito ou bloqueio ficam de fora e você é avisado.</p>
            </details>
            <SubmitButton className="w-full" pendingText="Agendando…">Confirmar agendamento</SubmitButton>
          </Card>
        </form>
      )}
    </>
  );
}
