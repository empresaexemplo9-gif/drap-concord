import { db } from "@/lib/db";

// Monta uma organização de teste completa (profissional, serviço, horários,
// cliente com conta) e devolve uma função que apaga tudo no fim.
export async function makeOrg(tag: string, opts: { availability?: boolean } = {}) {
  const uid = `${tag}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const profile = await db.professionProfile.findFirstOrThrow({ where: { status: "PUBLISHED" } });
  const org = await db.organization.create({ data: { name: `teste-${uid}` } });
  const proUser = await db.user.create({ data: { email: `pro-${uid}@teste.dev`, name: `Pro ${tag}`, role: "PROFESSIONAL", passwordHash: "x" } });
  await db.membership.create({ data: { orgId: org.id, userId: proUser.id, role: "OWNER" } });
  const pro = await db.professional.create({
    data: { orgId: org.id, userId: proUser.id, profileId: profile.id, profileVersion: profile.version, slug: `t-${uid}`, displayName: `Pro ${tag}`, isPublic: false, overrides: { booking: { confirmation: "MANUAL", minNoticeHours: 0, maxAdvanceDays: 365, triage: false, careTypesOff: [] } } },
  });
  const service = await db.service.create({ data: { orgId: org.id, professionalId: pro.id, name: "Sessão", durationMin: 60, priceCents: 15000 } });
  if (opts.availability !== false) {
    await db.availability.createMany({ data: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ professionalId: pro.id, weekday, startMin: 8 * 60, endMin: 20 * 60 })) });
  }
  const users: string[] = [proUser.id];
  const makeClient = async (name: string) => {
    const u = await db.user.create({ data: { email: `c-${name}-${uid}@teste.dev`, name, role: "CLIENT", passwordHash: "x" } });
    users.push(u.id);
    const c = await db.client.create({ data: { orgId: org.id, userId: u.id, name, email: u.email } });
    return { user: u, client: c };
  };
  const cleanup = async () => {
    await db.organization.deleteMany({ where: { id: org.id } });
    await db.user.deleteMany({ where: { id: { in: users } } });
  };
  return { org, pro, proUser, service, makeClient, cleanup };
}

/** Um horário futuro às `hour`h (fuso de São Paulo), daqui a `days` dias. */
export function futureAt(days: number, hour: number, minute = 0) {
  const d = new Date(Date.now() + days * 86_400_000);
  const ymd = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(d);
  // São Paulo é UTC-3 o ano todo desde 2019.
  return new Date(`${ymd}T${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}:00-03:00`);
}
