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

- **Vitrine pública** (`/`, `/p/[slug]`): busca por serviço, cidade, categoria, modalidade, preço e disponibilidade; página do profissional com selo de registro verificado, serviços, avaliações e horários livres; agendamento da 1ª consulta em 3 passos com pré-cadastro, formulário prévio do perfil e consentimento LGPD.
- **App do profissional** (`/app`): Hoje, agenda (semana e lista), novo agendamento/encaixe, detalhe do atendimento com status e registro (ficha dinâmica do perfil), clientes com linha do tempo/tags/funil/notas, serviços e preços, horários e bloqueios, regras automáticas com aprovação e desfazer, relatórios, perfil público e terminologia própria, notificações.
- **Portal do cliente** (`/minha-conta`): confirmar, reagendar (só horários livres) e cancelar respeitando a política do perfil, histórico, avaliação, baixar ou excluir seus dados.
- **Painel admin** (`/admin`): criar, duplicar, editar (JSON com validação), enviar para validação e publicar perfis com histórico de versões; moderação de avaliações e verificação de registros.

## Testes

```bash
npm test          # unitários + integração (regras, horários, perfis, isolamento multi-tenant)
npm run build && npm run e2e   # ponta a ponta no Chromium, desktop e celular
```

## Documentação

- [Arquitetura e modelo de dados](docs/ARQUITETURA.md)
- [Como adicionar uma nova profissão](docs/NOVA-PROFISSAO.md)
- [Design system](docs/DESIGN.md)
- [Implantação](docs/IMPLANTACAO.md)
- [Roteiro: o que está pronto e o que falta](docs/ROADMAP.md)
- Logo e variações: [`brand/`](brand/README.md)

## Titularidade e licença

Software proprietário desenvolvido e distribuído por **DRAP INTELIGENCIA DE MERCADO LTDA** (nome fantasia DRAP SOLUCOES PERSONALIZADAS), CNPJ 64.759.314/0001-55, Goiânia/GO. Todos os direitos reservados; uso somente mediante contrato com a DRAP. Veja `LICENSE`.
