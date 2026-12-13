# Roteiro

O que está pronto, o que foi verificado e o que falta. O diagnóstico completo está em [Auditoria](AUDITORIA.md).

## Pronto e testado

- **Fundação:** modelo de dados multi-tenant, autenticação por sessão, papéis, design system com modo claro e escuro, PWA instalável.
- **Perfis profissionais:** registry, schema validado, versionamento, personalização por profissional, formulário dinâmico, painel admin para criar, duplicar, editar e publicar sem deploy. 10 perfis iniciais.
- **Agenda:** disponibilidade semanal, bloqueios, intervalo entre atendimentos, agenda (semana e lista), agendamento transacional sem reserva dupla, encaixes, **séries recorrentes**, remarcar e cancelar com política por perfil, **lista de espera com aviso automático**, **lembretes e resumo diário**, **histórico de cada atendimento**, **sugestões de horário**, **calendário iCal**.
- **CRM:** cadastro, linha do tempo, tags, funil, notas, **acompanhamentos**, filtros (etapa, tag, pendência, sem retorno), paginação, indicadores por cliente.
- **Assistente da agenda:** ocupação, previsão de 7 dias, padrões de falta e cancelamento, inativos, hora de voltar, conflitos. Determinístico e explicável.
- **Financeiro administrativo:** contas a receber (geradas pelo atendimento realizado ou avulsas), recebimento com forma e data, despesas por categoria, resultado do período, inadimplência, exportação CSV.
- **Vitrine e portal:** busca e filtros, mapa e globo, página do profissional, avaliações **verificadas** e moderadas, **comparação lado a lado**, agendamento com pré-cadastro, triagem e LGPD; portal com confirmar, reagendar, **cancelar com confirmação**, **lista de espera**, **adicionar ao calendário**, avaliar, baixar ou excluir os dados.
- **Equipe:** papéis com **matriz de permissões** aplicada em todas as ações.
- **Admin:** perfis, temas, moderação, "ver como", **visão geral de uso**, **usuários (suspender, reativar, link de nova senha)**, **organizações e planos**, **log de auditoria com filtros**, **integrações**.
- **Segurança:** limite de tentativas no banco, troca de senha, **recuperação de senha por chamado com senha de uso único**, suspensão de conta, auditoria de ações sensíveis.
- **Comunicação:** notificações no app e em tempo real; **canal de e-mail pronto, ligado só quando configurado**; chamadas de áudio e vídeo.

## Construído, mas ainda não exercitado em produção

- **Envio real de e-mail.** O adaptador foi testado com o provedor simulado; falta configurar as chaves e validar a entrega.
- **Job diário com as etapas novas** (lembretes, resumo, lista de espera, limpezas): testado por função; falta observar a primeira execução no cron da Vercel.

## Próximas fases

| Prioridade | Itens |
| --- | --- |
| 1. Operação segura | Banco separado para previews; Content-Security-Policy; autenticação em dois fatores; exportar e excluir conta do profissional; expurgo automático conforme a guarda de cada perfil |
| 2. Equipe e empresas | Titular convida e remove membros; vários profissionais por organização com agenda por profissional; recursos (salas, quadras); turmas com vagas |
| 3. Pagamentos | Gateway com PIX e cartão ligado às contas a receber (webhook assinado e idempotente); pacotes e mensalidades; recibos; comissões e repasses; cobrança da assinatura e limites por plano |
| 4. Comunicação | WhatsApp pela API oficial com opt-in; Web Push (VAPID); chat com anexos; preferências e "não perturbar"; calendário nos dois sentidos (Google e Microsoft) |
| 5. Documentos | Upload criptografado com URL assinada; modelos com variáveis; assinatura digital (ICP-Brasil); emissão fiscal |
| 6. Escala | Tempo real por `LISTEN/NOTIFY` ou pub/sub em vez de polling; imagens em armazenamento de objetos; paginação e cache de disponibilidade na vitrine; monitoramento de erros e métricas; testes de carga |
| 7. Internacional | i18n dos textos; moeda e idioma por organização; perfis por país |
| 8. Inteligência | Assistente conversacional sobre os agregados do módulo de insights, com consentimento e sem conteúdo clínico; previsão com sazonalidade; lista de espera com oferta sequencial e reserva temporária |
