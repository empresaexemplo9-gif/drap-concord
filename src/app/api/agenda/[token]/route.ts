import { addDays } from "date-fns";
import { db } from "@/lib/db";
import { buildICS, icsHeaders } from "@/lib/calendar";
import { professionalConfig } from "@/lib/profiles/registry";
import { modalityLabel } from "@/lib/format";
import { rateLimit } from "@/lib/ratelimit";

export const dynamic = "force-dynamic";

// Agenda do profissional em iCal, para assinar no Google Agenda, Outlook ou
// Apple Calendar. Quem tem o link vê a agenda: por isso o link é um segredo
// longo que o titular pode trocar ou desligar. Em profissões com sigilo, os
// eventos saem sem o nome do cliente e sem o serviço.
export async function GET(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  const token = (await params).token.replace(/\.ics$/, "");
  if (token.length < 24 || !(await rateLimit(`ical:${token.slice(0, 12)}`, 120, 60 * 60_000))) return new Response("Não encontrado", { status: 404 });
  const pro = await db.professional.findUnique({ where: { calendarToken: token }, include: { user: { select: { disabledAt: true } } } });
  if (!pro || pro.user.disabledAt) return new Response("Não encontrado", { status: 404 });
  const cfg = await professionalConfig(pro);
  const confidential = cfg.compliance.confidentiality === "SIGILOSO";
  const appts = await db.appointment.findMany({
    where: { professionalId: pro.id, status: { in: ["PENDING", "CONFIRMED", "DONE"] }, startsAt: { gte: addDays(new Date(), -30), lte: addDays(new Date(), 180) } },
    include: { client: { select: { name: true } }, service: { select: { name: true } } },
    orderBy: { startsAt: "asc" },
    take: 2000,
  });
  const t = cfg.terminology.appointment.singular;
  const label = t[0].toUpperCase() + t.slice(1);
  const ics = buildICS(
    `Agenda · ${pro.displayName}`,
    appts.map((a) => ({
      uid: a.id,
      start: a.startsAt,
      end: a.endsAt,
      updatedAt: a.updatedAt,
      summary: confidential ? `${label} (reservado)` : `${a.client.name} · ${a.service.name}`,
      description: confidential ? "Detalhes na DRAP Concord." : `${modalityLabel[a.modality]}${a.status === "PENDING" ? " · aguardando confirmação" : ""}`,
      location: a.modality === "IN_PERSON" ? pro.address ?? undefined : undefined,
      status: a.status === "PENDING" ? ("TENTATIVE" as const) : ("CONFIRMED" as const),
    })),
  );
  return new Response(ics, { headers: icsHeaders("agenda-concord.ics", false) });
}
