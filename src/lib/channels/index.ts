import { emailEnabled } from "./email";

// Registro das integrações externas da plataforma. Cada canal declara de que
// configuração depende e se está ativo AGORA, lendo o ambiente. É o que o
// painel admin mostra em "Integrações": nada aparece como ativo sem estar.

export type IntegrationStatus = {
  key: string;
  name: string;
  purpose: string;
  active: boolean;
  /** Variáveis de ambiente necessárias (só os nomes; valores nunca são exibidos). */
  requires: string[];
  note?: string;
};

export function integrations(): IntegrationStatus[] {
  const turn = !!(process.env.CF_TURN_KEY_ID && process.env.CF_TURN_API_TOKEN) || !!process.env.TURN_URLS;
  return [
    { key: "inapp", name: "Notificações no app", purpose: "Avisos em tempo real dentro da plataforma (sino e aviso na tela).", active: true, requires: [] },
    { key: "email", name: "E-mail transacional (Resend)", purpose: "Lembretes, confirmações, cancelamentos e redefinição de senha por e-mail.", active: emailEnabled(), requires: ["RESEND_API_KEY", "EMAIL_FROM"] },
    { key: "ical", name: "Calendários externos (iCal)", purpose: "Assinar a agenda no Google Agenda, Outlook ou Apple Calendar (somente leitura).", active: true, requires: [] },
    { key: "calls", name: "Chamadas de áudio e vídeo (WebRTC)", purpose: "Teleatendimento da própria plataforma.", active: true, requires: [], note: turn ? "Servidor TURN configurado." : "Sem servidor TURN: redes restritas podem não conectar (CF_TURN_KEY_ID/CF_TURN_API_TOKEN ou TURN_URLS)." },
    { key: "maps", name: "Mapas e endereços (OpenStreetMap)", purpose: "Busca de endereço, mapa do atendimento presencial e globo.", active: true, requires: [] },
    { key: "whatsapp", name: "WhatsApp Business (API oficial)", purpose: "Mensagens automáticas pelo WhatsApp.", active: false, requires: [], note: "Não integrado. Hoje só existem links “compartilhar no WhatsApp”, enviados pela própria pessoa." },
    { key: "payments", name: "Pagamentos (PIX/cartão)", purpose: "Cobrança online.", active: false, requires: [], note: "Não integrado. O financeiro é um registro administrativo: não movimenta dinheiro." },
    { key: "push", name: "Notificações push", purpose: "Avisos no celular com o app fechado.", active: false, requires: [], note: "Não integrado (requer chaves VAPID e inscrição por dispositivo)." },
    { key: "fiscal", name: "Emissão fiscal (NFS-e)", purpose: "Nota fiscal de serviço.", active: false, requires: [], note: "Não integrado." },
  ];
}
