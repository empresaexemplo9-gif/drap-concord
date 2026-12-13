# Segurança e LGPD

O que a plataforma faz hoje, onde está no código e o que ainda falta. Pendências estão em [Auditoria](AUDITORIA.md).

## Autenticação e sessões

- Senhas com bcrypt (custo 10). Mínimo de 8 caracteres e recusa das senhas mais óbvias (`lib/password.ts`).
- Sessão em cookie `httpOnly`, `SameSite=Lax`, `Secure` em produção, 30 dias. No banco fica só o SHA-256 do token.
- **Bloqueio por tentativas**: 8 erros por conta ou 40 por endereço em 15 minutos, contados no PostgreSQL (vale entre instâncias). O login sempre compara com um hash, exista ou não a conta.
- **Recuperação de senha por chamado** (`lib/tickets.ts`): em "Esqueci minha senha" a pessoa informa e-mail e nome completo do cadastro. Os admins da plataforma são avisados, veem em `/admin/chamados` se a conta existe e se o nome confere, e geram uma **senha de uso único** (12 caracteres aleatórios, 24 horas, só o hash guardado, mostrada uma vez ao admin e nunca posta na URL). A pessoa entra uma vez com ela e é obrigada a criar a própria senha antes de usar qualquer tela. A resposta a quem abre o chamado é igual exista ou não a conta, e a senha atual continua valendo até a nova ser criada, então um chamado falso não tira ninguém da conta. A senha deve ser enviada só para o contato que já está no cadastro: o formulário não aceita contato novo de propósito.
- **Troca de senha** derruba as outras sessões. **Redefinição por link** (gerado pelo admin em Usuários) por token de 32 bytes, 1 hora, uso único (gasto de forma atômica), só o hash guardado; concluir derruba todas as sessões. A resposta do "esqueci minha senha" é igual para e-mails cadastrados ou não.
- **Suspensão** pelo admin: a conta não entra, as sessões caem na hora e a página sai da vitrine.
- "Ver como" do admin é auditado e não permite trocar a senha do usuário visto.

## Autorização

- **Papéis da plataforma**: `PLATFORM_ADMIN`, `PROFESSIONAL`, `CLIENT` (`requireUser`).
- **Papéis na organização** (`OWNER`, `PROFESSIONAL`, `RECEPTION`, `FINANCE`) com a matriz de `lib/permissions.ts`:

| Permissão | Titular | Profissional | Recepção | Financeiro |
| --- | :-: | :-: | :-: | :-: |
| Ver agenda e clientes | ✓ | ✓ | ✓ | ✓ |
| Agendar, remarcar, cancelar, lista de espera | ✓ | ✓ | ✓ | |
| Cadastrar e editar clientes, acompanhamentos | ✓ | ✓ | ✓ | |
| Escrever o registro do atendimento | ✓ | ✓ | | |
| Serviços e preços, regras, assistente | ✓ | ✓ | | |
| Horários e bloqueios, convites, chamadas | ✓ | ✓ | ✓ | |
| Relatórios | ✓ | ✓ | | ✓ |
| Financeiro | ✓ | | | ✓ |
| Página pública, marca, modo de atendimento, link do calendário | ✓ | | | |

- O **sigilo do registro** continua vindo do Perfil Profissional (`compliance.recordHiddenFrom`) e se soma à matriz.
- Toda ação do servidor chama `requirePermission(...)`; os menus só escondem o que a ação já recusa.

## Isolamento entre organizações

- Toda tabela de negócio tem `orgId`. Leituras e escritas filtram por ele (`tenant(orgId)` ou `where: { id, orgId }` com `updateMany`/`deleteMany`, que não alteram nada quando o registro é de outra organização).
- Testes de isolamento: clientes, atendimentos, séries, lista de espera, contas a receber, despesas e acompanhamentos (`tests/tenant.test.ts`, `tests/booking.test.ts`, `tests/platform.test.ts`).
- O cliente só enxerga o que é dele: as consultas do portal filtram por `client.userId`.

## Dados pessoais e sensíveis

- **Registro de atendimento e triagem**: leitura registrada no log de auditoria; ocultos para os papéis que o perfil restringe.
- **Assistente da agenda**: usa só datas, status, serviço e valor. Não lê registros, triagens nem notas e **não envia nada a serviços externos de IA**.
- **E-mails** levam o mínimo: quem, quando e o link. O nome do serviço (que pode revelar a natureza do atendimento) fica dentro da plataforma.
- **Calendário iCal**: em profissões com `confidentiality: SIGILOSO`, os eventos saem sem nome do cliente e sem serviço. O link é um segredo de 24 bytes que o titular troca ou desliga.
- **Exportação financeira**: células iniciadas por `= + - @` são neutralizadas (CSV injection).
- **Direitos do titular (cliente)**: baixar os próprios dados (`/api/meus-dados`) e excluir a conta. Registros que o profissional é obrigado a guardar ficam com ele, sem vínculo com a conta excluída.
- **Consentimentos** registrados com finalidade e versão do texto.

## Auditoria

`AuditLog` registra acesso, agenda, registros, regras, financeiro, convites, LGPD e toda ação administrativa (suspender conta, gerar link de senha, mudar plano, ocultar profissional, "ver como"). O admin consulta em `/admin/auditoria`; o profissional vê o histórico de cada atendimento e a atividade da própria conta. O conteúdo dos atendimentos nunca entra no log.

## Entrada, uploads e transporte

- Entradas validadas com Zod ou listas fechadas; textos com limite de tamanho.
- Imagens reprocessadas com `sharp` (tamanho máximo, formato e dimensões).
- Cabeçalhos: HSTS, `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy`, `Permissions-Policy`.
- Server Actions do Next validam a origem (proteção contra CSRF).
- Segredos só em variáveis de ambiente; `.env` está no `.gitignore`. O painel de integrações mostra os **nomes** das variáveis, nunca os valores.

## Operação

- **Backups**: dependem do provedor do banco (no Neon, o histórico com restauração a um ponto no tempo). Confirme o período de retenção do seu plano antes de abrir ao público.
- **Retenção**: sessões vencidas, pedidos de redefinição antigos, contadores de limite e eventos em tempo real são apagados pelo job diário. A guarda dos registros de atendimento segue `compliance.retentionYears` do perfil (ainda sem expurgo automático).
- **Dependências**: rode `npm audit` a cada atualização.
