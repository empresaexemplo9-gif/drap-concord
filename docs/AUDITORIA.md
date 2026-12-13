# Auditoria técnica e de produto

Auditoria feita sobre o repositório inteiro antes da evolução de dezembro de 2026. Cada item diz o que foi encontrado, o risco e a situação atual. **Corrigido** significa implementado e coberto por teste; **Pendente** está no [roteiro](ROADMAP.md).

## Como o sistema estava

O produto já tinha uma base bem resolvida: núcleo genérico com Perfis Profissionais versionados, isolamento por organização em `tenant()`, motor de regras com aprovação e desfazer, vitrine, portal do cliente, chamadas WebRTC, marca própria e 59 testes passando. A auditoria não encontrou telas cenográficas: o que existia funcionava. Os problemas estavam em **confiabilidade sob concorrência, controle de acesso da equipe, operação em ambiente serverless e lacunas de fluxo**.

## Achados críticos

| # | Achado | Risco | Situação |
| --- | --- | --- | --- |
| 1 | **Previews da Vercel migravam o banco de produção.** As variáveis `DATABASE_URL*` valem para production, preview e development, e o `vercel-build` rodava `prisma migrate deploy && prisma db seed` em todo build. Qualquer push de branch alterava o schema (e reaplicava o seed) em produção antes de qualquer revisão. | Alto | **Corrigido**: `scripts/vercel-build.mjs` só migra em produção. Recomendação pendente: banco separado para previews (ver [Implantação](IMPLANTACAO.md)). |
| 2 | **Reserva dupla e erro 500 sob concorrência.** `book()` usava transação `Serializable` sem tratar falha de serialização (o segundo cliente recebia erro interno); `reschedule()` conferia o conflito **fora** da transação (duas remarcações podiam cair no mesmo horário). | Alto | **Corrigido**: trava consultiva por profissional (`pg_advisory_xact_lock`) em toda escrita da agenda. Teste: 20 reservas simultâneas no mesmo horário resultam em 1 atendimento e 19 mensagens de negócio. |
| 3 | **Limite de tentativas em memória.** Em serverless cada instância tem o próprio contador: o bloqueio de login por força bruta, na prática, não existia. A chave ainda usava o cabeçalho `x-forwarded-for` inteiro. | Alto | **Corrigido**: contador atômico no PostgreSQL (`RateLimit`), por conta e por endereço. |
| 4 | **Equipe sem controle de acesso por ação.** Recepção e financeiro podiam mudar serviços e preços, regras, horários, página pública e status de atendimentos; só marca e "como atendo" exigiam titular. | Alto | **Corrigido**: matriz RBAC em `lib/permissions.ts`, aplicada em todas as ações do servidor e nos menus. |
| 5 | **Sem recuperação nem troca de senha.** Quem esquecia a senha perdia a conta; não havia como trocar uma senha comprometida nem derrubar sessões. | Alto | **Corrigido**: troca de senha (derruba as outras sessões), redefinição por link de uso único (e-mail quando configurado; link gerado pelo suporte no admin quando não). |

## Achados importantes

| # | Achado | Situação |
| --- | --- | --- |
| 6 | Avaliações sem vínculo com atendimento: o mesmo atendimento podia ser avaliado várias vezes e o link "Avaliar" nunca sumia. | **Corrigido**: `Review.appointmentId` único (avaliação verificada). |
| 7 | Job diário de regras com N+1 (2 consultas por cliente por regra) e gatilho por igualdade exata de dias: se o cron falhasse um dia, a regra nunca mais disparava; rodando duas vezes, disparava em dobro. | **Corrigido**: 3 consultas agregadas por regra, gatilho `>=` com disparo único por período sem retorno. |
| 8 | Ao remarcar, a triagem respondida ficava presa ao atendimento antigo e sumia da tela do profissional. | **Corrigido**: a triagem acompanha o atendimento. |
| 9 | Status de atendimento aceitava qualquer transição (um atendimento cancelado podia "voltar" a confirmado sem checar conflito). | **Corrigido**: `canTransition` + atualização condicional ao status visto na tela. |
| 10 | Cancelamento pelo cliente em um clique, sem confirmação nem motivo. | **Corrigido**: página de confirmação com política, motivo e atalho para reagendar. |
| 11 | Validação de entrada fraca nas ações do profissional (enum de etapa, modalidade, modo da regra e datas iam direto para o banco: valor inválido virava erro 500). | **Corrigido**: listas fechadas, limites de tamanho e datas validadas. |
| 12 | Dois intervalos de disponibilidade sobrepostos no mesmo dia geravam horários duplicados. | **Corrigido**: sobreposição recusada ao salvar. |
| 13 | Bloqueios (folgas) recebiam o intervalo entre atendimentos como se fossem atendimentos. | **Corrigido**: bloqueio vale exatamente o período. |
| 14 | Trocar o número do registro profissional mantinha o selo "verificado". | **Corrigido**: a verificação cai quando o número muda. |
| 15 | Rota do cron comparava o segredo com `!==` e uma etapa com erro derrubava as seguintes em silêncio. | **Corrigido**: comparação em tempo constante, etapas isoladas, falha aparece no retorno e no log. |
| 16 | Login revelava pelo tempo de resposta se o e-mail existia. | **Corrigido**: sempre compara com um hash. |
| 17 | Conta de usuário não podia ser suspensa; sessões vencidas nunca eram apagadas. | **Corrigido**: suspensão pelo admin (derruba sessões), limpeza no job diário. |
| 18 | Painel admin sem visão de uso, sem gestão de usuários/organizações e sem leitura do log de auditoria (o log existia, mas ninguém conseguia consultá-lo). | **Corrigido**: visão geral, usuários, organizações/planos, auditoria com filtros, integrações. |
| 19 | Lista de clientes sem paginação (carregava todos). | **Corrigido**: paginação, filtros por etapa, tag, pendência e "sem retorno". |
| 20 | "Lembretes" citados na interface não existiam. | **Corrigido**: lembrete automático (até 36h antes, uma vez por atendimento) e resumo diário do profissional. |

## Oportunidades implementadas

Lista de espera com aviso automático, séries recorrentes, encaixe ao remarcar, histórico do atendimento, sugestões de horário, assistente da agenda (ocupação, previsão, padrões de falta, inativos, retorno, conflitos), acompanhamentos por cliente, financeiro administrativo com exportação, calendário iCal, comparação de profissionais e arquitetura de canais com e-mail. Detalhes em [Arquitetura](ARQUITETURA.md).

## Pendências conhecidas (não resolvidas nesta rodada)

- **Banco de preview separado.** Hoje um preview lê e grava nos dados reais. É decisão de infraestrutura do titular da conta.
- **Content-Security-Policy.** Os demais cabeçalhos existem; a CSP exige nonce nos scripts do Next e liberação do mapa (MapLibre usa `blob:` e tiles externos) e precisa ser testada com calma.
- **Autenticação em dois fatores** e login social.
- **Convite e gestão de equipe pelo titular.** Os papéis e as permissões existem, mas a criação de membros ainda é só pelo "Ver como" do admin.
- **LGPD para o profissional.** Exportar e excluir a própria conta existe para o cliente; para o profissional ainda depende do suporte.
- **Criptografia de campo** para registros de atendimento sigilosos (hoje a proteção é a do banco gerenciado + controle de acesso + auditoria de leitura).
- **Canal em tempo real por polling.** Cada aba conectada consulta o banco de 0,3 a 1 vez por segundo. Funciona, mas é o primeiro gargalo de escala: trocar por `LISTEN/NOTIFY` ou um serviço de pub/sub.
- **Imagens no banco** (logos, fundos, galeria em `Bytes`). Para escala, mover para armazenamento de objetos com URL assinada.
- **Busca da vitrine** calcula o próximo horário de até 50 profissionais por requisição. Precisa de paginação e de um índice de disponibilidade em cache.
- **i18n**: textos em português no código; `timezone` já é por profissional. Moeda e idioma por organização ainda não existem.
- **Senha do admin reaplicada a cada deploy** pelo seed (`ADMIN_PASSWORD`): trocar pelo painel não persiste entre deploys.
- **Termos e política de privacidade** são modelos; regras de compliance de cada perfil seguem marcadas como `PENDENTE_VALIDACAO`.
