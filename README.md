# DRAP Concord

Agenda inteligente, CRM e organizador de atendimentos para **qualquer profissional que atende o público** (saúde, jurídico, esporte, educação, beleza, consultoria…), com portal do cliente, vitrine pública e app instalável (PWA).

**Nenhuma profissão está no código.** Cada profissão é um *Perfil Profissional*: um JSON validado e versionado que define terminologia, serviços, ficha de atendimento, documentos, compliance e regras automáticas. Uma profissão nova entra pelo painel admin, sem deploy.

## Rodar localmente

Requisitos: Node 22+, PostgreSQL 16+.

```bash
cp .env.example .env          # ajuste DATABASE_URL e os segredos
npm install
npx prisma migrate deploy     # cria as tabelas
npm run db:seed:demo          # perfis, temas + dados de demonstração (só local/testes)
npm run dev                   # http://localhost:3000
```

### Contas de demonstração (senha `concord123`)

Só existem com `npm run db:seed:demo`. Em produção o seed (`npm run db:seed`) cria apenas perfis, temas e o admin de `ADMIN_EMAIL`/`ADMIN_PASSWORD`, e remove essas contas se existirem.

| Quem | E-mail | Onde entra |
| --- | --- | --- |
| Psicóloga (com agenda cheia) | `ana@concord.dev` | `/app` |
| Advogado | `carlos@concord.dev` | `/app` |
| Personal trainer | `juliana@concord.dev` | `/app` |
| Professor de tênis | `rafael@concord.dev` | `/app` |
| Paciente | `maria@exemplo.com` | `/minha-conta` |
| Admin da plataforma | `admin@concord.dev` | `/admin/perfis` |

## Acesso

A plataforma é aberta: qualquer pessoa busca, compara, vê perfis, avaliações e horários livres (inclusive no mapa e no globo) **sem criar conta**. A conta só é pedida para:

- **Prestar serviço** como profissional (Acesso 1, `/cadastro`) → app do profissional em `/app`.
- **Contratar** como cliente, paciente, aluno etc. (Acesso 2, `/cadastro/cliente`, ou criada no último passo do agendamento) → portal em `/minha-conta`.

## As 4 interfaces

- **Vitrine pública** (`/`, `/p/[slug]`, `/comparar`): busca por serviço, cidade, categoria, modalidade, preço e disponibilidade; mapa e globo; página do profissional com selo de registro verificado, serviços, avaliações verificadas e horários livres; comparação lado a lado; agendamento em 3 passos com pré-cadastro, triagem ou formulário prévio e consentimento LGPD; lista de espera.
- **App do profissional** (`/app`): Hoje (agenda, pendências, lista de espera), agenda (semana e lista), novo agendamento com sugestões, encaixe e **série recorrente**, atendimento com status, histórico e registro (ficha dinâmica do perfil), clientes com linha do tempo, tags, funil, notas e **acompanhamentos**, **lista de espera**, **assistente da agenda**, **financeiro** (registro administrativo), relatórios, regras automáticas com aprovação e desfazer, serviços, horários, bloqueios e **calendário iCal**, perfil público, marca, convites, conta e senha.
- **Portal do cliente** (`/minha-conta`): confirmar, reagendar (só horários livres), cancelar com confirmação respeitando a política do perfil, adicionar ao calendário, lista de espera, histórico, avaliação, trocar senha, baixar ou excluir seus dados.
- **Painel admin** (`/admin`): visão geral de uso; perfis profissionais (criar, duplicar, editar em JSON validado, validar e publicar com histórico de versões); temas; moderação de avaliações e verificação de registros; chamados de recuperação de senha (senha de uso único); usuários (suspender, reativar, link de nova senha); organizações e planos; log de auditoria; integrações; "ver como".

## Equipe e permissões

Cada organização tem papéis (titular, profissional, recepção, financeiro) com uma matriz de permissões única (`src/lib/permissions.ts`), aplicada em todas as ações do servidor. Recepção cuida da agenda sem ver o financeiro nem escrever o registro; financeiro vê finanças e relatórios sem mexer na agenda. O sigilo do registro de atendimento continua sendo definido pelo Perfil Profissional.

## O que é integração de verdade e o que não é

A plataforma não simula integrações. Hoje estão ativos: notificações no app, calendário iCal, chamadas WebRTC e mapas. O **e-mail** (Resend) está pronto e liga quando `RESEND_API_KEY` e `EMAIL_FROM` são configurados. **Pagamentos, WhatsApp, push e emissão fiscal não estão integrados**: o financeiro é um registro administrativo e não movimenta dinheiro. O painel `/admin/integracoes` mostra a situação real do ambiente. Detalhes em [Integrações](docs/INTEGRACOES.md).

## Testes

```bash
npm test                       # unitários + integração (precisa do banco)
npm run build && npm run e2e   # ponta a ponta no Chromium, desktop e celular
```

- `npm test` cobre regras, horários, perfis, isolamento entre organizações, **concorrência na agenda** (20 reservas simultâneas no mesmo horário), séries, lista de espera, financeiro, permissões, senha, canal de e-mail (provedor simulado), calendário e o assistente.
- O E2E precisa dos dados de demonstração (`npm run db:seed:demo`). Se a versão do Chromium baixada pelo Playwright não for a do ambiente, aponte para um Chromium instalado com `PW_CHROMIUM=/caminho/do/chromium`. Os testes de mapa dependem do serviço de endereços do OpenStreetMap (internet).
- Rodando o E2E várias vezes seguidas na mesma máquina, defina `DEMO_LIMIT_PER_HOUR=1000` no `.env` (o limite de demonstrações por endereço fica no banco).

## Documentação

- [Auditoria: o que foi encontrado, corrigido e o que falta](docs/AUDITORIA.md)
- [Arquitetura e modelo de dados](docs/ARQUITETURA.md)
- [Segurança e LGPD](docs/SEGURANCA.md)
- [Integrações](docs/INTEGRACOES.md)
- [Como adicionar uma nova profissão](docs/NOVA-PROFISSAO.md)
- [Design system](docs/DESIGN.md)
- [Implantação](docs/IMPLANTACAO.md)
- [Roteiro: o que está pronto e o que falta](docs/ROADMAP.md)
- Logo e variações: [`brand/`](brand/README.md)

## Titularidade e licença

Software proprietário desenvolvido e distribuído por **DRAP INTELIGENCIA DE MERCADO LTDA** (nome fantasia DRAP SOLUCOES PERSONALIZADAS), CNPJ 64.759.314/0001-55, Goiânia/GO. Todos os direitos reservados; uso somente mediante contrato com a DRAP. Veja `LICENSE`.
