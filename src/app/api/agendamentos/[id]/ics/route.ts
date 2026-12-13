import { getUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { buildICS, icsHeaders } from "@/lib/calendar";
import { modalityLabel } from "@/lib/format";

export const dynamic = "force-dynamic";

// O cliente baixa o próprio agendamento para pôr no calendário do celular.
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getUser();
  if (!user) return new Response("Não autenticado", { status: 401 });
  const { id } = await params;
  const a = await db.appointment.findFirst({
    where: { id, client: { userId: user.id }, status: { in: ["PENDING", "CONFIRMED"] } },
    include: { professional: { select: { displayName: true, address: true } }, service: { select: { name: true } } },
  });
  if (!a) return new Response("Não encontrado", { status: 404 });
  const ics = buildICS("DRAP Concord", [
    {
      uid: a.id, start: a.startsAt, end: a.endsAt, updatedAt: a.updatedAt,
      summary: `${a.service.name} · ${a.professional.displayName}`,
      description: `${modalityLabel[a.modality]}. Para remarcar ou cancelar, acesse sua conta na DRAP Concord.`,
      location: a.modality === "IN_PERSON" ? a.professional.address ?? undefined : undefined,
      status: a.status === "PENDING" ? "TENTATIVE" : "CONFIRMED",
    },
  ]);
  return new Response(ics, { headers: icsHeaders("agendamento.ics", true) });
}
