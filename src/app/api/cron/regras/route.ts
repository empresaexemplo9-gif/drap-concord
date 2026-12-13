import { timingSafeEqual } from "node:crypto";
import { runDailyRules } from "@/lib/rules/run";
import { pruneEvents } from "@/lib/realtime";
import { cleanupDemos } from "@/lib/demo";
import { sendDailyDigests, sendReminders } from "@/lib/reminders";
import { sweepWaitlist } from "@/lib/waitlist";
import { pruneRateLimits } from "@/lib/ratelimit";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

// Job diário, chamado por um agendador (ex.: Vercel Cron) com o cabeçalho
// Authorization: Bearer CRON_SECRET. Cada etapa é isolada: uma falha não
// impede as outras e aparece no resultado (e no log) em vez de sumir.
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || !same(req.headers.get("authorization") ?? "", `Bearer ${secret}`)) return new Response("Não autorizado", { status: 401 });
  const steps: Record<string, () => Promise<unknown>> = {
    reminders: () => sendReminders(),
    digests: () => sendDailyDigests(),
    rules: () => runDailyRules(),
    waitlist: () => sweepWaitlist(),
    demosRemoved: () => cleanupDemos(),
    realtimePruned: () => pruneEvents(60),
    rateLimitsPruned: () => pruneRateLimits(),
    sessionsPruned: async () => (await db.session.deleteMany({ where: { expiresAt: { lt: new Date() } } })).count,
    tempPasswordsExpired: async () => (await db.user.updateMany({ where: { tempPasswordExpiresAt: { lt: new Date() } }, data: { tempPasswordHash: null, tempPasswordExpiresAt: null } })).count,
    ticketsPruned: async () => (await db.passwordTicket.deleteMany({ where: { OR: [{ status: { not: "OPEN" }, resolvedAt: { lt: new Date(Date.now() - 90 * 86_400_000) } }, { status: "OPEN", createdAt: { lt: new Date(Date.now() - 30 * 86_400_000) } }] } })).count,
    resetsPruned: async () => (await db.passwordReset.deleteMany({ where: { expiresAt: { lt: new Date(Date.now() - 86_400_000) } } })).count,
  };
  const result: Record<string, unknown> = {};
  const errors: Record<string, string> = {};
  for (const [name, run] of Object.entries(steps)) {
    try {
      result[name] = (await run()) ?? null;
    } catch (e) {
      errors[name] = (e as Error).message;
      console.error(`[cron] etapa ${name} falhou:`, e);
    }
  }
  const failed = Object.keys(errors).length > 0;
  return Response.json({ ok: !failed, ...result, ...(failed ? { errors } : {}) }, { status: failed ? 500 : 200 });
}
