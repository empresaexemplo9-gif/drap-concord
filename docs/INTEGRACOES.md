# Integrações

Regra da casa: **nenhuma integração é simulada**. Um canal só aparece como ativo quando está configurado; sem configuração, a plataforma funciona com o que tem e diz isso na tela (`/admin/integracoes`, alimentado por `lib/channels/index.ts`).

## Como os canais se encaixam

```
ação de negócio (agendar, cancelar, lembrete…)
        │
        ▼
  notify(userId, título, texto, link, { email? })      src/lib/notify.ts
        │
        ├── aviso no app (tabela Notification)          sempre
        ├── tempo real (SSE em /api/tempo-real)         sempre
        └── e-mail (lib/channels/email.ts)              só se configurado e pedido
```

Quem chama `notify` não conhece o provedor. Um novo canal (WhatsApp, push) entra como mais um ramo aqui, com o próprio adaptador em `lib/channels/`, uma entrada em `integrations()` e um teste com o provedor simulado **apenas no teste**.

Regras para qualquer canal novo:

1. Nunca lança erro para quem chamou: uma falha de envio não pode derrubar um agendamento.
2. Fica desligado sem as variáveis de ambiente e declara isso em `integrations()`.
3. Leva o mínimo de dados pessoais para fora da plataforma.
4. Contas de demonstração e prévia (`isSandbox`) nunca recebem mensagens externas.

## O que existe

| Integração | Situação | Configuração |
| --- | --- | --- |
| Notificações no app e em tempo real | Ativa | Nenhuma |
| E-mail transacional (Resend) | Pronta, **desligada até configurar** | `RESEND_API_KEY`, `EMAIL_FROM` (remetente de um domínio verificado no Resend) |
| Calendários externos (iCal) | Ativa | Nenhuma. O profissional gera o link em Horários |
| Chamadas de áudio e vídeo (WebRTC) | Ativa | TURN opcional: `CF_TURN_KEY_ID` + `CF_TURN_API_TOKEN`, ou `TURN_URLS` + `TURN_USERNAME` + `TURN_CREDENTIAL` |
| Mapas e endereços (OpenStreetMap, OpenFreeMap) | Ativa | Nenhuma |
| WhatsApp Business (API oficial) | **Não integrado** | Hoje só há links "compartilhar no WhatsApp", enviados pela própria pessoa |
| Pagamentos (PIX, cartão) | **Não integrado** | O financeiro é registro administrativo |
| Notificações push | **Não integrado** | Requer chaves VAPID e inscrição por dispositivo |
| Emissão fiscal (NFS-e) | **Não integrado** | |

### E-mail

O adaptador chama `POST https://api.resend.com/emails`. Mensagens enviadas hoje: novo agendamento, confirmação, remarcação e cancelamento pelo profissional, lembrete, horário liberado na lista de espera e redefinição de senha. O adaptador foi testado com o provedor simulado (`tests/platform.test.ts`); **o envio real ainda não foi exercitado em produção** porque as chaves não estão configuradas. Depois de configurar, teste com "Esqueci minha senha".

### Calendário (iCal)

- `GET /api/agenda/<token>.ics`: agenda do profissional (30 dias para trás, 180 para frente), somente leitura. Sigilo respeitado conforme o perfil.
- `GET /api/agendamentos/<id>/ics`: o cliente baixa o próprio agendamento.
- É uma via só: compromissos criados no Google ou Outlook **não** bloqueiam a agenda da Concord. Sincronização nos dois sentidos está no roteiro.

## Próximos adaptadores (ordem sugerida)

1. **Pagamentos**: gateway com PIX e cartão. As contas a receber (`Charge`) já têm status, forma e data; o gateway passa a ser quem marca o recebimento, por webhook assinado e idempotente.
2. **WhatsApp** pela API oficial (Meta Cloud API ou parceiro), com modelos aprovados e opt-in registrado em `Consent`.
3. **Web Push** com VAPID, usando o service worker que já existe.
4. **Calendário nos dois sentidos** (Google e Microsoft por OAuth), tratando os eventos externos como bloqueios.
