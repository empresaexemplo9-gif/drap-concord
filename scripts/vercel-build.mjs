// Build na Vercel.
//
// Migrações e seed mexem no banco, então só rodam no deploy de PRODUÇÃO.
// Os deploys de preview (um por branch/PR) compartilham as variáveis de banco
// da produção neste projeto: se migrassem, qualquer push alteraria o schema de
// produção antes de o código ser aprovado. Para um preview com banco próprio
// (ex.: branch do Neon), defina MIGRATE_ON_PREVIEW=1 só nesse ambiente.
import { execSync } from "node:child_process";

const run = (cmd) => execSync(cmd, { stdio: "inherit" });
const env = process.env.VERCEL_ENV ?? "development";
const migrate = env === "production" || process.env.MIGRATE_ON_PREVIEW === "1";

if (migrate) {
  console.log(`[build] ${env}: aplicando migrações e seed`);
  run("prisma migrate deploy");
  run("prisma db seed");
} else {
  console.log(`[build] ${env}: migrações e seed NÃO executados (só em produção). O preview usa o schema que já está no banco.`);
}
run("next build");
