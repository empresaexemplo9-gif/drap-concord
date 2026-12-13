import Link from "next/link";
import { notFound } from "next/navigation";
import { Alert, Badge, Button, Card, Field, Input, PageHeader } from "@/components/ui";
import { DynamicFields } from "@/components/dynamic-fields";
import { TriageSummary } from "@/components/triage-summary";
import { db } from "@/lib/db";
import { outcomeOf } from "@/lib/triage/service";
import { SlotPicker } from "@/components/slot-picker";
import { SubmitButton } from "@/components/submit-button";
import { requireProfessional } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { tenant } from "@/lib/tenant";
import { availableSlots } from "@/lib/booking";
import { canSeeRecords, professionalConfig } from "@/lib/profiles/registry";
import { dateLong, modalityLabel, money, statusLabel, statusTone, time, fmt } from "@/lib/format";
import { cancelSeries, rescheduleAppointment, saveRecord, setStatus } from "../../actions";
import { can } from "@/lib/permissions";
import { brl, CHARGE_STATUS } from "@/lib/finance";
import { startCall } from "@/app/chamadas/actions";

export const metadata = { title: "Atendimento" };

const okMsg: Record<string, string> = {
  criado: "Agendamento criado. O cliente foi avisado.",
  remarcado: "Remarcado com sucesso. O cliente foi avisado.",
  registro: "Registro salvo.",
  "serie-cancelada": "Este atendimento e os seguintes da série foram cancelados. O cliente foi avisado.",
  "serie-vazia": "Não havia atendimentos futuros nessa série para cancelar.",
};

// O que cada entrada do log de auditoria significa para quem lê o histórico.
const historyLabel: Record<string, string> = {
  "appointment.created": "Agendado",
  "appointment.series_created": "Série recorrente criada",
  "appointment.confirmed": "Confirmado pelo profissional",
  "appointment.confirmed_by_client": "Presença confirmada pelo cliente",
  "appointment.pending": "Voltou para pendente",
  "appointment.done": "Marcado como realizado",
  "appointment.no_show": "Marcado como falta",
  "appointment.canceled_by_professional": "Cancelado pelo profissional",
  "appointment.canceled_by_client": "Cancelado pelo cliente",
  "appointment.rescheduled": "Remarcado para outro horário",
  "appointment.series_canceled": "Série cancelada a partir daqui",
  "record.created": "Registro do atendimento salvo",
  "review.created": "Avaliado pelo cliente",
};

export default async function Atendimento({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ ok?: string; erro?: string; criados?: string; pulou?: string }> }) {
  const { id } = await params;
  const { ok, erro, criados, pulou } = await searchParams;
  const { professional, orgId, memberRole, user } = await requireProfessional();
  const appt = await tenant(orgId).appointments.get(id);
  if (!appt) notFound();
  const tz = professional.timezone;
  const cfg = await professionalConfig(professional);
  const showRecords = canSeeRecords(memberRole, cfg);
  const records = showRecords ? (await tenant(orgId).records.forClient(appt.clientId)).filter((r) => r.appointmentId === appt.id) : [];
  if (records.length) await audit({ orgId, userId: user.id, action: "record.viewed", entity: "Appointment", entityId: appt.id });
  const triage = await db.triageResponse.findFirst({ where: { appointmentId: appt.id, orgId } });
  if (triage && showRecords) await audit({ orgId, userId: user.id, action: "triage.viewed", entity: "TriageResponse", entityId: triage.id });
  const active = appt.status === "PENDING" || appt.status === "CONFIRMED";
  const slots = active ? await availableSlots(professional.id, appt.serviceId, 21) : [];
  const allFields = cfg.recordTemplate.sections.flatMap((s) => s.fields);
  const liveRoom = await db.callRoom.findFirst({ where: { appointmentId: appt.id, status: "ACTIVE" }, select: { id: true } });
  const canManage = can(memberRole, "agenda.manage");
  const canWrite = can(memberRole, "records.write");
  const [history, full, seriesLeft, origin] = await Promise.all([
    db.auditLog.findMany({ where: { orgId, OR: [{ entity: "Appointment", entityId: appt.id }, { entity: "AttendanceRecord", entityId: { in: records.map((r) => r.id) } }], action: { in: Object.keys(historyLabel) } }, orderBy: { createdAt: "asc" }, take: 50 }),
    db.appointment.findUniqueOrThrow({ where: { id: appt.id }, select: { seriesId: true, rescheduledToId: true, createdAt: true, charge: can(memberRole, "finance.view") ? { select: { status: true, amountCents: true } } : false } }),
    appt.seriesId ? db.appointment.count({ where: { orgId, seriesId: appt.seriesId, startsAt: { gt: appt.startsAt }, status: { in: ["PENDING", "CONFIRMED"] } } }) : Promise.resolve(0),
    db.appointment.findFirst({ where: { orgId, rescheduledToId: appt.id }, select: { id: true, startsAt: true } }),
  ]);
  const actors = new Map((await db.user.findMany({ where: { id: { in: [...new Set(history.map((h) => h.userId).filter((x): x is string => !!x))] } }, select: { id: true, name: true, role: true } })).map((u) => [u.id, u]));
  const skippedDates = (pulou ?? "").split(",").map((d) => new Date(d)).filter((d) => !Number.isNaN(d.getTime()));

  const StatusBtn = ({ status, label, variant = "secondary" }: { status: string; label: string; variant?: "primary" | "secondary" | "danger" }) => (
    <form action={setStatus}>
      <input type="hidden" name="id" value={appt.id} />
      <input type="hidden" name="status" value={status} />
      <Button variant={variant} className="w-full">{label}</Button>
    </form>
  );

  return (
    <>
      <Link href="/app/agenda" className="mb-3 inline-block text-sm font-semibold text-primary">← Agenda</Link>
      <PageHeader title={appt.client.name} subtitle={`${appt.service.name} · ${dateLong(appt.startsAt, tz)}, ${time(appt.startsAt, tz)} às ${time(appt.endsAt, tz)}`} action={<Badge tone={statusTone[appt.status]}>{statusLabel[appt.status]}</Badge>} />
      {ok && okMsg[ok] && <div className="mb-4"><Alert tone="success">{okMsg[ok]}</Alert></div>}
      {ok === "serie" && (
        <div className="mb-4 space-y-2">
          <Alert tone="success">Série criada: {criados} {criados === "1" ? "data marcada" : "datas marcadas"}. O cliente foi avisado.</Alert>
          {skippedDates.length > 0 && <Alert tone="warning">{skippedDates.length === 1 ? "Uma data ficou de fora" : `${skippedDates.length} datas ficaram de fora`} por conflito ou bloqueio: {skippedDates.map((d) => fmt(d, "dd/MM", tz)).join(", ")}. Marque à parte se precisar.</Alert>}
        </div>
      )}
      {full.rescheduledToId && <div className="mb-4"><Alert tone="info">Este atendimento foi remarcado. <Link href={`/app/atendimentos/${full.rescheduledToId}`} className="font-semibold underline">Ver o novo horário →</Link></Alert></div>}
      {erro && <div className="mb-4"><Alert tone="danger">{erro}</Alert></div>}

      <div className="grid gap-6 lg:grid-cols-[1fr_1.4fr]">
        <div className="space-y-6">
          <Card className="space-y-2 text-sm">
            <p><span className="text-muted">Modalidade:</span> {modalityLabel[appt.modality]}</p>
            <p><span className="text-muted">Valor:</span> {money(appt.service.priceCents)}{full.charge && <> · <Link href="/app/financeiro" className="font-medium text-primary hover:underline">{CHARGE_STATUS[full.charge.status]} ({brl(full.charge.amountCents)})</Link></>}</p>
            {full.seriesId && <p><Badge tone="info">Série recorrente</Badge>{seriesLeft > 0 && <span className="ml-2 text-muted">+{seriesLeft} {seriesLeft === 1 ? "data futura" : "datas futuras"}</span>}</p>}
            {origin && <p className="text-muted">Remarcado de <Link href={`/app/atendimentos/${origin.id}`} className="font-medium text-primary hover:underline">{fmt(origin.startsAt, "dd/MM 'às' HH:mm", tz)}</Link></p>}
            {appt.client.userId ? (
              <div className="flex flex-wrap gap-2 pt-1">
                {liveRoom ? (
                  <Link href={`/chamadas/${liveRoom.id}`} className="inline-flex min-h-11 items-center rounded-xl bg-[#1f9d55] px-4 font-semibold text-white">Entrar na chamada em andamento</Link>
                ) : (
                  (["VIDEO", "AUDIO"] as const).map((k) => (
                    <form key={k} action={startCall}>
                      <input type="hidden" name="participants" value={appt.client.userId!} />
                      <input type="hidden" name="appointmentId" value={appt.id} />
                      <input type="hidden" name="kind" value={k} />
                      <input type="hidden" name="title" value={`${appt.service.name} · ${appt.client.name}`} />
                      <input type="hidden" name="from" value={`/app/atendimentos/${appt.id}`} />
                      <SubmitButton variant={k === "VIDEO" ? "primary" : "secondary"} pendingText="Chamando…">{k === "VIDEO" ? "Chamada de vídeo" : "Chamada de áudio"}</SubmitButton>
                    </form>
                  ))
                )}
              </div>
            ) : (
              appt.modality === "ONLINE" && <p className="text-muted">Para atender online pela plataforma, {appt.client.name.split(" ")[0]} precisa ter conta: envie o convite na ficha.</p>
            )}
            {appt.notes && <p><span className="text-muted">Observações:</span> {appt.notes}</p>}
            {appt.cancelReason && <p><span className="text-muted">Motivo:</span> {appt.cancelReason}</p>}
            <Link href={`/app/clientes/${appt.clientId}`} className="inline-block pt-2 font-semibold text-primary">Ver ficha de {appt.client.name.split(" ")[0]} →</Link>
          </Card>

          {triage && (
            <Card>
              <h2 className="mb-3 text-lg font-semibold">Triagem</h2>
              <TriageSummary outcome={outcomeOf(triage)} careTypeName={triage.careTypeName} audience="professional" showAnswers={showRecords} />
              {!showRecords && <p className="mt-3 text-xs text-muted">As respostas da triagem são sigilosas para o seu papel.</p>}
            </Card>
          )}

          {canManage && (active || appt.status === "DONE" || appt.status === "NO_SHOW") && (
            <Card>
              <h2 className="mb-3 text-lg font-semibold">Atualizar status</h2>
              <div className="grid grid-cols-2 gap-2">
                {appt.status === "PENDING" && <StatusBtn status="CONFIRMED" label="Confirmar" variant="primary" />}
                {appt.status !== "DONE" && <StatusBtn status="DONE" label="Realizado" variant={appt.status === "CONFIRMED" ? "primary" : "secondary"} />}
                {appt.status !== "NO_SHOW" && <StatusBtn status="NO_SHOW" label="Marcar falta" />}
              </div>
              {active && (
                <details className="mt-3 rounded-xl border border-line p-3">
                  <summary className="cursor-pointer text-sm font-semibold text-danger">Cancelar atendimento</summary>
                  <form action={setStatus} className="mt-3 space-y-3">
                    <input type="hidden" name="id" value={appt.id} />
                    <input type="hidden" name="status" value="CANCELED_BY_PROFESSIONAL" />
                    <Field label="Motivo (opcional, só você vê)" htmlFor="reason"><Input id="reason" name="reason" maxLength={500} /></Field>
                    <p className="text-xs text-muted">O cliente é avisado e quem está na lista de espera fica sabendo do horário liberado.</p>
                    <Button variant="danger" className="w-full">Cancelar este atendimento</Button>
                  </form>
                  {full.seriesId && seriesLeft > 0 && (
                    <form action={cancelSeries} className="mt-2">
                      <input type="hidden" name="id" value={appt.id} />
                      <Button variant="danger" className="w-full">Cancelar este e os {seriesLeft} seguintes da série</Button>
                    </form>
                  )}
                </details>
              )}
              <p className="mt-3 text-xs text-muted">Ao marcar falta, as regras automáticas do seu perfil são avaliadas. Cancelamentos automáticos sempre pedem sua confirmação, a menos que você mude a regra.</p>
            </Card>
          )}

          {active && canManage && (
            <Card>
              <details>
                <summary className="cursor-pointer text-lg font-semibold">Remarcar</summary>
                <form action={rescheduleAppointment} className="mt-4 space-y-4">
                  <input type="hidden" name="id" value={appt.id} />
                  <SlotPicker slots={slots} tz={tz} max={7} required={false} />
                  <Field label="Ou encaixe em outro horário" htmlFor="manual" hint="Fora da disponibilidade. Conflitos com outros atendimentos continuam barrados."><Input id="manual" name="manual" type="datetime-local" /></Field>
                  <SubmitButton className="w-full" pendingText="Remarcando…">Remarcar</SubmitButton>
                </form>
              </details>
            </Card>
          )}

          <Card>
            <h2 className="mb-3 text-lg font-semibold">Histórico</h2>
            {history.length === 0 ? <p className="text-sm text-muted">Agendado em {fmt(full.createdAt, "dd/MM/yyyy 'às' HH:mm", tz)}.</p> : (
              <ol className="relative space-y-3 border-l border-line pl-5 text-sm">
                {history.map((h) => {
                  const who = h.userId ? actors.get(h.userId) : null;
                  return (
                    <li key={h.id} className="relative">
                      <span className="absolute -left-[25px] top-1.5 size-2.5 rounded-full bg-accent" aria-hidden />
                      <p className="font-medium">{historyLabel[h.action]}</p>
                      <p className="text-xs text-muted">{fmt(h.createdAt, "dd/MM/yyyy 'às' HH:mm", tz)}{who && ` · ${who.role === "CLIENT" ? "cliente" : who.role === "PLATFORM_ADMIN" ? "suporte DRAP" : who.name}`}</p>
                    </li>
                  );
                })}
              </ol>
            )}
          </Card>
        </div>

        <Card>
          <h2 className="mb-1 text-lg font-semibold">{cfg.terminology.record}</h2>
          {!showRecords ? (
            <p className="text-sm text-muted">Seu papel não tem acesso ao registro deste atendimento (sigilo definido pelo perfil profissional).</p>
          ) : (
            <>
              <p className="mb-4 text-xs text-muted">Acesso registrado em log de auditoria.{cfg.compliance.confidentiality === "SIGILOSO" && " Conteúdo sigiloso."}</p>
              {records.map((r) => (
                <div key={r.id} className="mb-4 rounded-xl bg-surface p-4 text-sm">
                  <p className="mb-2 text-xs text-muted">Registrado em {fmt(r.createdAt, "dd/MM/yyyy HH:mm", tz)}</p>
                  <dl className="space-y-2">
                    {allFields.filter((f) => (r.data as Record<string, unknown>)[f.key]).map((f) => {
                      const v = (r.data as Record<string, unknown>)[f.key];
                      return <div key={f.key}><dt className="font-semibold">{f.label}</dt><dd className="whitespace-pre-wrap text-ink">{Array.isArray(v) ? v.join(", ") : String(v)}</dd></div>;
                    })}
                  </dl>
                </div>
              ))}
              {canWrite ? (
                <form action={saveRecord} className="space-y-5">
                  <input type="hidden" name="appointmentId" value={appt.id} />
                  <DynamicFields template={cfg.recordTemplate} />
                  <SubmitButton pendingText="Salvando…">{records.length ? "Adicionar novo registro" : "Salvar registro"}</SubmitButton>
                </form>
              ) : <p className="text-sm text-muted">Seu papel permite ler, mas não escrever o registro.</p>}
            </>
          )}
        </Card>
      </div>
    </>
  );
}
