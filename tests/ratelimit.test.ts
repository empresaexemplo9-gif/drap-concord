import { afterAll, expect, it } from "vitest";
import { db } from "@/lib/db";
import { failures, rateLimit } from "@/lib/ratelimit";

// Integração: o limite fica no banco para valer entre instâncias do servidor.
const prefix = `t-${Date.now()}-${Math.random()}`;

afterAll(async () => {
  await db.rateLimit.deleteMany({ where: { key: { contains: prefix } } });
});

it("bloqueia após tentativas erradas e libera após acerto", async () => {
  const key = `${prefix}-a`;
  for (let i = 0; i < 7; i++) await failures.add(key);
  expect(await failures.blocked(key)).toBe(false);
  await failures.add(key);
  expect(await failures.blocked(key)).toBe(true);
  await failures.clear(key);
  expect(await failures.blocked(key)).toBe(false);
});

it("conta certo sob concorrência e reinicia quando a janela vence", async () => {
  const key = `${prefix}-b`;
  const results = await Promise.all(Array.from({ length: 12 }, () => rateLimit(key, 5, 60_000)));
  expect(results.filter(Boolean)).toHaveLength(5);
  await db.rateLimit.update({ where: { key }, data: { resetAt: new Date(Date.now() - 1000) } });
  expect(await rateLimit(key, 5, 60_000)).toBe(true);
});
