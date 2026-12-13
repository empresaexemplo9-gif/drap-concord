import { db } from "./db";

// Limite de requisições guardado no banco: vale para todas as instâncias do
// servidor (em ambiente serverless, um contador em memória não protege nada).
// Uma única instrução SQL atômica por verificação.

/** Conta uma ocorrência e diz se ainda está dentro do limite da janela. */
export async function rateLimit(key: string, max = 10, windowMs = 10 * 60_000) {
  const n = await hit(key, windowMs);
  return n <= max;
}

async function hit(key: string, windowMs: number) {
  const resetAt = new Date(Date.now() + windowMs);
  const rows = await db.$queryRaw<{ count: number }[]>`
    INSERT INTO "RateLimit" ("key", "count", "resetAt") VALUES (${key}, 1, ${resetAt})
    ON CONFLICT ("key") DO UPDATE SET
      "count" = CASE WHEN "RateLimit"."resetAt" < now() THEN 1 ELSE "RateLimit"."count" + 1 END,
      "resetAt" = CASE WHEN "RateLimit"."resetAt" < now() THEN ${resetAt} ELSE "RateLimit"."resetAt" END
    RETURNING "count"`;
  return Number(rows[0]?.count ?? 1);
}

/** Bloqueio por tentativas que falharam (ex.: senha errada). Sucesso zera a contagem. */
export const failures = {
  async blocked(key: string, max = 8) {
    const h = await db.rateLimit.findUnique({ where: { key: `fail:${key}` } });
    return !!h && h.resetAt > new Date() && h.count >= max;
  },
  async add(key: string, windowMs = 15 * 60_000) {
    await hit(`fail:${key}`, windowMs);
  },
  async clear(key: string) {
    await db.rateLimit.deleteMany({ where: { key: `fail:${key}` } });
  },
};

/** Limpeza periódica (job diário): remove janelas já vencidas. */
export async function pruneRateLimits() {
  const { count } = await db.rateLimit.deleteMany({ where: { resetAt: { lt: new Date() } } });
  return count;
}

/** Endereço de rede de quem fez a requisição (primeiro salto do proxy). */
export function clientIp(h: Headers) {
  return h.get("x-forwarded-for")?.split(",")[0]?.trim() || h.get("x-real-ip") || "local";
}
