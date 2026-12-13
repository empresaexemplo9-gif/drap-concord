import Link from "next/link";
import { addDays } from "date-fns";
import { formatInTimeZone, fromZonedTime } from "date-fns-tz";
import { Alert, Badge, Card, PageHeader, cx } from "@/components/ui";
import { requirePermission } from "@/lib/auth";
import { db } from "@/lib/db";
import { brl } from "@/lib/finance";
import { fmt, time } from "@/lib/format";
import { professionalConfig } from "@/lib/profiles/registry";
import { clientRhythms, conflicts, delta, dueForReturn, forecast, inactiveClients, lossPatterns, MIN_SAMPLE, occupancy, productivity, type ApptLite } from "@/lib/insights";
import { addFollowUp } from "../actions";

export const metadata = { title: "Assistente" };

const HISTORY_DAYS = 180;

function Trend({ value, invert }: { value: number | null; invert?: boolean }) {
  if (value === null || value === 0) return null;
  const good = invert ? value < 0 : value > 0;
  return <span className={cx("ml-2 text-xs font-semibold", good ? "text-success" : "text-danger")}>{value > 0 ? "▲" : "▼"} {Math.abs(value)}%<span className="sr-only"> em relação aos 30 dias anteriores</span></span>;
}

function Meter({ label, rate, detail }: { label: string; rate: number; detail: string }) {
  return (
    <div>
      <div className="mb-1 flex items-baseline justify-between gap-2 text-sm"><span className="capitalize">{label}</span><span className="text-muted">{detail} · <strong className="text-ink">{rate}%</strong></span></div>
      <div className="h-2 rounded-full bg-surface" role="img" aria-label={`${label}: ${rate}% de ocupação`}><div className="h-2 rounded-full bg-primary" style={{ width: `${rate}%` }} /></div>
    </div>
  );
}

export default async function Assistente({ searchParams }: { searchParams: Promise<{ ok?: string; erro?: string }> }) {
  const { orgId, professional } = await requirePermission("insights.view");
  const { ok, erro } = await searchParams;
  const tz = professional.timezone;
  const now = new Date();
  const todayStart = fromZonedTime(`${formatInTimeZone(now, tz, "yyyy-MM-dd")}T00:00:00`, tz);
  const [rows, clients, availability, timeOff, cfg, openFollowUps] = await Promise.all([
    db.appointment.findMany({
      where: { orgId, professionalId: professional.id, status: { not: "RESCHEDULED" }, startsAt: { gte: addDays(now, -HISTORY_DAYS), lte: addDays(now, 366) } },
      select: { id: true, clientId: true, startsAt: true, endsAt: true, createdAt: true, status: true, service: { select: { durationMin: true, priceCents: true, name: true } } },
      orderBy: { startsAt: "asc" },
      take: 20_000,
    }),
    db.client.findMany({ where: { orgId }, select: { id: true, name: true } }),
    db.availability.findMany({ where: { professionalId: professional.id } }),
    db.timeOff.findMany({ where: { professionalId: professional.id, endsAt: { gt: now } } }),
    professionalConfig(professional),
    db.followUp.findMany({ where: { orgId, doneAt: null }, select: { clientId: true } }),
  ]);
  const appts: ApptLite[] = rows.map((r) => ({ id: r.id, clientId: r.clientId, startsAt: r.startsAt, endsAt: r.endsAt, createdAt: r.createdAt, status: r.status, durationMin: r.service.durationMin, priceCents: r.service.priceCents, serviceName: r.service.name }));
  const names = new Map(clients.map((c) => [c.id, c.name]));
  const t = cfg.terminology;

  const last30 = productivity(appts, addDays(now, -30), now);
  const prev30 = productivity(appts, addDays(now, -60), addDays(now, -30));
  const occ = occupancy(appts, availability, addDays(todayStart, -28), todayStart, tz);
  const next = occupancy(appts, availability, addDays(todayStart, 1), addDays(todayStart, 8), tz);
  const loss = lossPatterns(appts, tz);
  const rhythms = clientRhythms(appts, clients, now);
  const inactive = inactiveClients(rhythms);
  const due = dueForReturn(rhythms);
  const fc = forecast(appts, now, tz);
  const clashes = conflicts(appts, timeOff, now);
  const hasTask = new Set(openFollowUps.map((f) => f.clientId));
  const todayInput = formatInTimeZone(now, tz, "yyyy-MM-dd");
  const quiet = fc.enough ? fc.days.filter((d) => d.average >= 1 && d.booked === 0) : [];

  const FollowUpButton = ({ clientId, title }: { clientId: string; title: string }) =>
    hasTask.has(clientId) ? <Badge tone="info">Acompanhamento aberto</Badge> : (
      <form action={addFollowUp}>
        <input type="hidden" name="clientId" value={clientId} />
        <input type="hidden" name="title" value={title} />
        <input type="hidden" name="dueAt" value={todayInput} />
        <input type="hidden" name="source" value="INSIGHT" />
        <input type="hidden" name="back" value="assistente" />
        <button className="min-h-9 rounded-lg border border-line px-3 text-sm font-semibold hover:bg-surface">Criar acompanhamento</button>
      </form>
    );

  return (
    <>
      <PageHeader title="Assistente da agenda" subtitle="O que os seus próprios números mostram, e o que dá para fazer com isso." />
      {ok === "acompanhamento" && <div className="mb-4"><Alert tone="success">Acompanhamento criado. Ele aparece na ficha e na tela Hoje.</Alert></div>}
      {erro && <div className="mb-4"><Alert tone="danger">{erro}</Alert></div>}

      {clashes.length > 0 && (
        <section className="mb-6 rounded-2xl border border-danger/30 bg-danger-bg p-4 text-sm text-danger" aria-label="Conflitos na agenda">
          <h2 className="font-sans text-base font-semibold">{clashes.length} {clashes.length === 1 ? "conflito na agenda" : "conflitos na agenda"}</h2>
          <ul className="mt-2 space-y-1">
            {clashes.slice(0, 6).map((c, i) => (
              <li key={i}>
                <Link href={`/app/atendimentos/${c.a.id}`} className="underline">
                  {fmt(c.a.startsAt, "EEE dd/MM", tz)} às {time(c.a.startsAt, tz)}: {names.get(c.a.clientId)}
                  {c.kind === "overlap" ? ` se sobrepõe a ${names.get(c.b!.clientId)} (${time(c.b!.startsAt, tz)})` : " está dentro de um bloqueio da agenda"}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Card><p className="text-sm text-muted">Realizados em 30 dias</p><p className="mt-1 font-serif text-3xl font-semibold">{last30.done}<Trend value={delta(last30.done, prev30.done)} /></p><p className="mt-1 text-xs text-muted">{t.appointment.plural}</p></Card>
        <Card><p className="text-sm text-muted">Valor dos realizados</p><p className="mt-1 font-serif text-2xl font-semibold">{brl(last30.revenueCents)}<Trend value={delta(last30.revenueCents, prev30.revenueCents)} /></p><p className="mt-1 text-xs text-muted">Ticket médio {brl(last30.avgTicketCents)}</p></Card>
        <Card><p className="text-sm text-muted">Horas em atendimento</p><p className="mt-1 font-serif text-3xl font-semibold">{String(last30.hours).replace(".", ",")}h</p><p className="mt-1 text-xs text-muted">{last30.uniqueClients} {last30.uniqueClients === 1 ? t.client.singular : t.client.plural}</p></Card>
        <Card><p className="text-sm text-muted">Faltas e cancelamentos</p><p className="mt-1 font-serif text-3xl font-semibold">{last30.noShow + last30.canceled}<Trend value={delta(last30.noShow + last30.canceled, prev30.noShow + prev30.canceled)} invert /></p><p className="mt-1 text-xs text-muted">{last30.noShow} faltas · {last30.canceled} cancelamentos</p></Card>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="space-y-4">
          <div>
            <h2 className="text-lg font-semibold">Ocupação da agenda</h2>
            <p className="text-sm text-muted">Tempo marcado dividido pelo tempo que você oferece.</p>
          </div>
          {occ.offeredMin === 0 ? <p className="text-sm text-muted">Defina seus <Link href="/app/horarios" className="font-semibold text-primary">horários de atendimento</Link> para ver a ocupação.</p> : (
            <>
              <div className="grid grid-cols-2 gap-3 text-center">
                <div className="rounded-xl bg-surface p-3"><p className="font-serif text-3xl font-semibold">{occ.overall}%</p><p className="text-xs text-muted">últimas 4 semanas</p></div>
                <div className="rounded-xl bg-surface p-3"><p className="font-serif text-3xl font-semibold">{next.overall}%</p><p className="text-xs text-muted">próximos 7 dias (até agora)</p></div>
              </div>
              <div className="space-y-3">{occ.perWeekday.filter((w) => w.offeredMin > 0).sort((a, b) => ((a.weekday + 6) % 7) - ((b.weekday + 6) % 7)).map((w) => <Meter key={w.weekday} label={w.label} rate={w.rate} detail={`${Math.round(w.bookedMin / 60)}h de ${Math.round(w.offeredMin / 60)}h`} />)}</div>
            </>
          )}
        </Card>

        <Card className="space-y-4">
          <div>
            <h2 className="text-lg font-semibold">Próximos 7 dias</h2>
            <p className="text-sm text-muted">Média do mesmo dia da semana nas últimas {fc.weeks} semanas, comparada ao que já está marcado. É histórico, não promessa.</p>
          </div>
          {!fc.enough ? <p className="rounded-xl bg-surface p-4 text-sm text-muted">Ainda não há histórico suficiente para projetar (são necessários pelo menos {MIN_SAMPLE} atendimentos nas últimas {fc.weeks} semanas; há {fc.sample}).</p> : (
            <>
              <table className="w-full text-sm">
                <caption className="sr-only">Previsão por dia</caption>
                <thead><tr className="text-left text-xs text-muted"><th scope="col" className="pb-2 font-medium">Dia</th><th scope="col" className="pb-2 text-right font-medium">Costuma ter</th><th scope="col" className="pb-2 text-right font-medium">Já marcados</th><th scope="col" className="pb-2 text-right font-medium">Ainda devem entrar</th></tr></thead>
                <tbody className="divide-y divide-line">
                  {fc.days.map((d) => (
                    <tr key={d.date.toISOString()}>
                      <th scope="row" className="py-2 text-left font-medium capitalize">{d.label} <span className="font-normal text-muted">{fmt(d.date, "dd/MM", tz)}</span></th>
                      <td className="py-2 text-right text-muted">{String(d.average).replace(".", ",")}</td>
                      <td className="py-2 text-right font-semibold">{d.booked}</td>
                      <td className="py-2 text-right">{d.expectedMore > 0 ? `+${d.expectedMore}` : "–"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {quiet.length > 0 && (
                <p className="rounded-xl bg-warning-bg p-3 text-sm text-warning">
                  <strong className="capitalize">{quiet.map((d) => d.label).join(", ")}</strong> {quiet.length === 1 ? "costuma ter movimento e ainda está vazia" : "costumam ter movimento e ainda estão vazias"}. Vale avisar a <Link href="/app/lista-de-espera" className="font-semibold underline">lista de espera</Link> ou chamar quem está sem retorno.
                </p>
              )}
            </>
          )}
        </Card>

        <Card className="space-y-3">
          <div>
            <h2 className="text-lg font-semibold">Onde você perde atendimentos</h2>
            <p className="text-sm text-muted">Faltas e cancelamentos pelo cliente nos últimos {HISTORY_DAYS} dias.</p>
          </div>
          {!loss.enough ? <p className="rounded-xl bg-surface p-4 text-sm text-muted">São necessários pelo menos {MIN_SAMPLE * 2} atendimentos concluídos para apontar um padrão com segurança (há {loss.total}).</p> : (
            <>
              <p className="text-sm">No geral, <strong>{loss.rate}%</strong> dos atendimentos concluídos foram perdidos ({loss.lost} de {loss.total}).</p>
              {loss.findings.length === 0 ? <p className="rounded-xl bg-success-bg p-3 text-sm text-success">Nenhum dia, período ou antecedência se destaca: as perdas estão espalhadas.</p> : (
                <ul className="space-y-2">
                  {loss.findings.map((f) => (
                    <li key={f.dimension + f.label} className="rounded-xl bg-surface p-3 text-sm">
                      Atendimentos <strong>{f.label}</strong> têm <strong>{f.rate}%</strong> de perda ({f.lost} de {f.total}), acima da sua média de {loss.rate}%.
                      {f.dimension === "lead" && f.label.includes("mais de 7") && <span className="block text-muted">Lembretes automáticos e a confirmação pelo cliente ajudam a segurar quem marca com muita antecedência.</span>}
                      {f.dimension === "lead" && f.label.includes("menos de 2") && <span className="block text-muted">Considere exigir antecedência mínima em <Link href="/app/atendimento" className="font-semibold text-primary">Como atendo</Link>.</span>}
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </Card>

        <Card className="space-y-3">
          <div>
            <h2 className="text-lg font-semibold">Hora de voltar</h2>
            <p className="text-sm text-muted">Já passaram do próprio intervalo habitual e não têm horário marcado.</p>
          </div>
          {due.length === 0 ? <p className="rounded-xl bg-surface p-4 text-sm text-muted">Ninguém fora do ritmo no momento. O ritmo de cada pessoa só é calculado a partir de 3 atendimentos realizados.</p> : (
            <ul className="divide-y divide-line">
              {due.slice(0, 8).map((r) => (
                <li key={r.clientId} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm">
                  <span className="min-w-0"><Link href={`/app/clientes/${r.clientId}`} className="font-semibold hover:text-primary">{r.name}</Link><span className="block text-muted">Costuma voltar a cada {r.usualIntervalDays} dias · último há {r.daysSince}</span></span>
                  <span className="flex items-center gap-2">
                    <Link href={`/app/agendar?cliente=${r.clientId}`} className="inline-flex min-h-9 items-center rounded-lg bg-primary px-3 text-sm font-semibold text-on-primary">Agendar</Link>
                    <FollowUpButton clientId={r.clientId} title={`Convidar para retorno (${r.lastService})`} />
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card className="space-y-3 lg:col-span-2">
          <div>
            <h2 className="text-lg font-semibold first-letter:uppercase">{t.client.plural} inativos</h2>
            <p className="text-sm text-muted">Sem horário marcado e parados há mais do que o dobro do próprio ritmo (ou 60 dias, quando ainda não há ritmo).</p>
          </div>
          {inactive.length === 0 ? <p className="rounded-xl bg-surface p-4 text-sm text-muted">Nenhum(a) {t.client.singular} inativo(a). </p> : (
            <>
              <ul className="grid gap-x-8 divide-y divide-line md:grid-cols-2 md:divide-y-0">
                {inactive.slice(0, 10).map((r) => (
                  <li key={r.clientId} className="flex flex-wrap items-center justify-between gap-2 border-line py-2.5 text-sm md:border-b">
                    <span className="min-w-0"><Link href={`/app/clientes/${r.clientId}`} className="font-semibold hover:text-primary">{r.name}</Link><span className="block text-muted">{r.doneCount} {r.doneCount === 1 ? "atendimento" : "atendimentos"} · último há {r.daysSince} dias</span></span>
                    <FollowUpButton clientId={r.clientId} title="Retomar contato (inativo)" />
                  </li>
                ))}
              </ul>
              {inactive.length > 10 && <p className="text-sm text-muted">E mais {inactive.length - 10}. Veja todos em <Link href="/app/clientes?filtro=inativos" className="font-semibold text-primary">Clientes</Link>.</p>}
            </>
          )}
        </Card>
      </div>

      <p className="mt-8 rounded-2xl border border-line bg-card/60 p-4 text-xs text-muted">
        <strong className="text-ink">Como o assistente funciona.</strong> Tudo aqui é calculado com os dados de agenda da sua própria conta (datas, status, serviço e valor). Ele não lê o conteúdo de {t.record.toLowerCase()}, triagens ou notas, não envia nada a serviços externos de inteligência artificial e não toma decisões por você: só aponta, com o tamanho da amostra, o que os números mostram. Quando os dados são poucos, ele avisa em vez de adivinhar.
      </p>
    </>
  );
}
