# Implantação

Recomendado: **Vercel** (app) + **PostgreSQL gerenciado** (Supabase, Neon ou similar).

1. Crie o banco e copie a string de conexão.
2. Na Vercel, importe o repositório e configure as variáveis:
   - `DATABASE_URL`: conexão do Postgres (com pooling, se o provedor oferecer).
   - `DATABASE_URL_UNPOOLED`: conexão direta, usada pelas migrações.
   - `APP_URL`: URL pública (ex.: `https://concord.exemplo.com.br`), usada em SEO, sitemap, links de e-mail, convite e calendário.
   - `CRON_SECRET`: segredo longo e aleatório para o job diário.
   - `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `ADMIN_NAME`: admin da plataforma (reaplicado pelo seed a cada deploy de produção).
   - Opcionais: `RESEND_API_KEY` e `EMAIL_FROM` (e-mail), variáveis de TURN (chamadas). Ver [Integrações](INTEGRACOES.md).
3. O build (`npm run vercel-build` → `scripts/vercel-build.mjs`) aplica as migrações e o seed **somente no deploy de produção**. Para rodar à mão:
   ```bash
   DATABASE_URL=... DATABASE_URL_UNPOOLED=... npx prisma migrate deploy
   DATABASE_URL=... npm run db:seed   # perfis, temas e admin do ambiente; sem dados fictícios
   ```
4. O job diário já está em `vercel.json` (`/api/cron/regras`, 10h UTC = 7h em Brasília). Ele envia lembretes e o resumo do dia, roda as regras por tempo, varre a lista de espera e faz as limpezas. A Vercel chama com `Authorization: Bearer $CRON_SECRET`.

## Previews e o banco de produção

Neste projeto as variáveis de banco valem para **production, preview e development**. Consequências:

- Um deploy de preview **lê e grava nos dados reais**. Trate o link de preview como produção.
- Por isso o build de preview **não roda migrações nem seed**. Uma branch que traz migração nova terá um preview em que as telas que dependem das tabelas novas falham até a migração ser aplicada em produção (no merge).
- Recomendado: criar um banco só para previews (no Neon, uma branch do banco) e apontar as variáveis de **Preview** para ele. Com isso, defina `MIGRATE_ON_PREVIEW=1` no ambiente de Preview para que cada preview migre o banco dele.

## Migrações

- Só **aditivas** por padrão (tabelas e colunas novas, opcionais): o código antigo continua funcionando com o schema novo, então o deploy pode ser revertido sem desfazer o banco.
- A migração `20261213070000_password_tickets` cria `PasswordTicket` e acrescenta três colunas opcionais em `User` (senha de uso único). Também só aditiva.
- Antes de uma migração que altera ou remove colunas, faça um backup (no Neon: crie uma branch do banco a partir do estado atual) e planeje em duas etapas: primeiro o código que tolera os dois formatos, depois a remoção.
- A migração `20261213060000_platform_evolution` cria `PasswordReset`, `RateLimit`, `WaitlistEntry`, `FollowUp`, `Charge` e `Expense`, e acrescenta colunas opcionais em `User`, `Professional`, `Appointment` e `Review`, além de índices. Não altera nem apaga dados existentes.

## Antes de abrir ao público

- Revisar **termos de uso** e **política de privacidade** com advogado (os textos atuais são modelos).
- Validar com especialistas as regras de compliance de cada perfil (marcadas como pendentes).
- Configurar o e-mail transacional (`RESEND_API_KEY`, `EMAIL_FROM`) e testar com "Esqueci minha senha". Sem ele, lembretes e avisos ficam só dentro do app e a redefinição de senha depende do suporte.
- Separar o banco dos previews (seção acima).
- Configurar backups automáticos do banco.

## Chamadas de áudio e vídeo

As chamadas são da própria plataforma (WebRTC): a mídia vai direto entre os
navegadores e o servidor só faz a sinalização (canal em tempo real em
`/api/tempo-real`). Funcionam sem configuração na maioria das redes.

Para redes corporativas ou móveis que bloqueiam conexão direta, configure um
servidor TURN (retransmissão). Opções, em variáveis de ambiente:

- Cloudflare Realtime TURN (recomendado, credenciais temporárias geradas a cada chamada):
  `CF_TURN_KEY_ID` e `CF_TURN_API_TOKEN`.
- Servidor TURN próprio (ex.: coturn): `TURN_URLS` (separadas por vírgula),
  `TURN_USERNAME` e `TURN_CREDENTIAL`.

As salas são em malha (cada participante conversa direto com todos), sem
servidor de mídia de terceiros, com até 8 pessoas por sala. A qualidade se
ajusta ao tamanho da sala: Full HD em 1:1 e resolução menor conforme entram
mais pessoas.
