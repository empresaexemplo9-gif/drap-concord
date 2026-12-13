# Arquitetura

**Stack:** Next.js 15 (App Router, Server Components e Server Actions) · TypeScript · Tailwind CSS 4 · PostgreSQL + Prisma · Zod · Vitest · Playwright.

Optamos por componentes próprios em vez do shadcn/ui: são poucos, acessíveis e seguem os tokens da marca (ver [DESIGN.md](DESIGN.md)).

## Camadas

```
src/
  app/                    rotas (vitrine, app do profissional, portal, admin, api)
    account-actions.ts    troca e redefinição de senha (todos os tipos de conta)
  components/             UI compartilhada (ui.tsx, formulário dinâmico, seletor de horários…)
  lib/
    profiles/schema.ts    schema Zod do Perfil Profissional + resolveProfile (personalizações)
    profiles/registry.ts  perfis publicados, categorias, config efetiva do profissional
    rules/engine.ts       motor de regras (funções puras)
    rules/run.ts          execução, aprovação e desfazer das regras
    slots.ts              cálculo de horários livres (fuso, intervalo, bloqueios, antecedência)
    booking.ts            agendar, séries recorrentes, remarcar, cancelar, confirmar (transacional)
    waitlist.ts           lista de espera e aviso de horário liberado
    reminders.ts          lembretes e resumo diário (job)
    insights.ts           assistente da agenda (funções puras, só dados de agenda)
    finance.ts            contas a receber e despesas (registro administrativo)
    followups.ts          acompanhamentos por cliente
    calendar.ts           geração de iCal
    permissions.ts        matriz de permissões por papel (RBAC)
    password.ts           política de senha e redefinição
    ratelimit.ts          limite de requisições no banco
    channels/             canais externos (e-mail) e registro das integrações
    notify.ts             central de notificações (app, tempo real, e-mail)
    tenant.ts             acesso a dados sempre filtrado pela organização
    auth.ts               sessões por cookie httpOnly, requirePermission
prisma/
  schema.prisma           modelo de dados
  profiles/*.json         perfis profissionais iniciais (dados)
```

## Núcleo genérico × configuração

O código só conhece conceitos genéricos: Organização, Profissional, Cliente, Serviço, Disponibilidade, Atendimento, Registro, Regra, Notificação, Avaliação, Consentimento, Log de auditoria. Tudo o que muda por profissão vem do `ProfessionProfile.config`:

| Camada | Campo do JSON |
| --- | --- |
| Cadastro e terminologia | `terminology`, `clientFields`, `professionalFields`, `registry`, `intakeForm` |
| Serviços padrão | `services` |
| Registro do atendimento | `recordTemplate` (renderizado pelo formulário dinâmico) |
| Documentos | `documents` |
| Compliance | `compliance` (sigilo, guarda, consentimentos, papéis sem acesso ao registro) |
| Regras automáticas | `rules` |

Perfis são versionados: publicar cria um `ProfileVersion`. O profissional fica na versão que adotou e pode personalizar terminologia, ficha e política de cancelamento (`Professional.overrides`) sem mudar o perfil-base.

## Multi-tenant

Cada profissional pertence a uma `Organization`; todas as tabelas de negócio têm `orgId`. O acesso passa por `tenant(orgId)`, que sempre filtra pela organização. `tests/tenant.test.ts` comprova que uma organização não lê nem altera dados de outra.

## Agenda transacional

Toda escrita na agenda (agendar, criar série, remarcar) acontece dentro de uma transação que primeiro pega uma **trava consultiva do PostgreSQL por profissional** (`pg_advisory_xact_lock`) e só então confere conflitos e grava. Duas pessoas disputando o mesmo horário entram em fila: a segunda enxerga o atendimento da primeira e recebe "esse horário acabou de ser ocupado". Não há erro de serialização para tratar nem dependência do nível de isolamento, e a trava é liberada sozinha no fim da transação (funciona com pooler em modo transação).

- **Cliente** só agenda em horário que `computeSlots` devolve (disponibilidade, bloqueios, intervalo, antecedência mínima e máxima do profissional).
- **Profissional** pode encaixar fora da disponibilidade, mas nunca em cima de outro atendimento ativo.
- **Remarcar** cria o novo atendimento e marca o antigo como `RESCHEDULED` na mesma transação; a triagem acompanha.
- **Séries** (`seriesId`): mesmo horário local a cada 7, 14 ou 28 dias, até 26 ocorrências. Datas com conflito ou bloqueio ficam de fora e são mostradas ao profissional.
- **Status**: `canTransition` define o que pode mudar; a atualização só vale se o atendimento ainda estiver no status que a tela mostrava.
- Cada mudança gera `AuditLog`, que alimenta o **histórico** na tela do atendimento.

`tests/booking.test.ts` cobre 20 reservas simultâneas, sobreposição parcial e remarcações concorrentes.

## Lista de espera

`WaitlistEntry` guarda serviço, janela de datas e período do dia. Quando um horário é liberado (cancelamento pelo cliente ou profissional, remarcação, regra de faltas, série cancelada), `onSlotFreed` avisa as 3 primeiras pessoas da fila cujo pedido combina e para quem o horário realmente serve (`isSlotAvailable` com o serviço pedido). O horário não fica reservado. Quem agenda sai da fila; quem foi avisado e não agendou em 24h volta; pedidos vencidos expiram no job diário.

## Assistente da agenda

`lib/insights.ts` são funções puras sobre os atendimentos da própria organização: ocupação por dia da semana, previsão dos próximos 7 dias (média do mesmo dia da semana nas últimas 8 semanas), padrões de falta e cancelamento, ritmo de retorno de cada cliente, inativos, quem está na hora de voltar, conflitos e sugestão de horários. Três regras de projeto:

1. **Não inventa**: toda taxa só aparece com amostra mínima (`MIN_SAMPLE`); abaixo disso a tela diz que faltam dados.
2. **Não decide**: aponta e oferece o próximo passo (agendar, criar acompanhamento); quem age é o profissional.
3. **Não vaza**: usa datas, status, serviço e valor. Nunca lê registros de atendimento, triagens ou notas, e nada sai para serviços externos de IA.

Um assistente conversacional com modelo de linguagem não foi incluído de propósito: exigiria contrato de tratamento de dados, consentimento específico e uma camada que impeça o envio de conteúdo clínico. O ponto de extensão é este módulo: um modelo receberia apenas os agregados que as funções já produzem.

## Financeiro (registro administrativo)

`Charge` (conta a receber) e `Expense` (despesa). Um atendimento com valor marcado como realizado gera a conta uma única vez (`appointmentId` único); se o status for corrigido para falta, a conta em aberto é cancelada e a já recebida permanece. Recebimento, reabertura, cancelamento e despesa vão para o log de auditoria. **A plataforma não processa pagamentos**: isso está escrito na tela e no painel de integrações.

## Jobs

`GET /api/cron/regras` (Vercel Cron, 1x por dia, `Authorization: Bearer $CRON_SECRET`) roda, em etapas isoladas: lembretes, resumo diário, regras por tempo, varredura da lista de espera e limpezas (demonstrações, eventos em tempo real, limites, sessões e tokens vencidos). Uma etapa que falha aparece em `errors` no retorno (HTTP 500) sem impedir as outras.

## Motor de regras

`gatilho + condições → ações`. Ações sensíveis (`CANCEL_FUTURE`, `BLOCK_BOOKING`) em modo `SUGGEST` geram um `RuleEvent` pendente que o profissional confirma ou descarta; o schema recusa um perfil que já traga uma ação sensível em `AUTO`. Toda execução é registrada, e cancelamentos/bloqueios podem ser desfeitos.

Exemplo (psicologia): 2 faltas seguidas → aviso automático ao paciente; 3 faltas → aviso de que as sessões futuras serão canceladas + pedido de confirmação ao profissional.

Gatilhos por tempo (ex.: dias sem retorno) rodam pelo job diário: `npm run rules:daily` ou `GET /api/cron/regras` com `Authorization: Bearer $CRON_SECRET`.

## Segurança e LGPD

Resumo; o detalhe está em [SEGURANCA.md](SEGURANCA.md).

- Senhas com bcrypt; sessão em cookie httpOnly, SameSite=Lax; token guardado só como hash; troca e redefinição de senha derrubam sessões.
- Limite de tentativas no banco (vale entre instâncias), por conta e por endereço.
- RBAC por papel da equipe em todas as ações do servidor, somado ao sigilo de registro definido pelo perfil.
- Log de auditoria para acesso, agenda, registros, regras, financeiro, LGPD e ações administrativas, consultável no admin.
- Consentimentos registrados com finalidade e versão; o titular baixa (`/api/meus-dados`) ou exclui os próprios dados.
- Cabeçalhos de segurança (HSTS, X-Frame-Options, nosniff, Referrer-Policy).
