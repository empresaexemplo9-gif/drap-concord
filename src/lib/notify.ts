import { db } from "./db";
import { emit } from "./realtime";
import { sendEmail } from "./channels/email";

// Central de notificações. Tudo passa por aqui: grava o aviso no app, entrega
// em tempo real (sino e aviso na tela) e, quando pedido, manda também por
// e-mail (se o canal estiver configurado; ver lib/channels).

export type NotifyOptions = {
  /**
   * Também envia por e-mail. O texto do e-mail é este (e não o do aviso do
   * app) para não levar detalhes do atendimento para fora da plataforma.
   */
  email?: { subject: string; text: string; linkLabel?: string };
};

export async function notify(userId: string | null | undefined, title: string, body: string, link?: string, opts: NotifyOptions = {}) {
  if (!userId) return;
  const n = await db.notification.create({ data: { userId, title, body, link } });
  await emit(userId, "notification", { id: n.id, title, body, link: link ?? null });
  if (opts.email) {
    const user = await db.user.findUnique({ where: { id: userId }, select: { email: true, isSandbox: true, disabledAt: true } });
    // Contas de demonstração/prévia têm e-mail fictício: nunca recebem e-mail.
    if (user && !user.isSandbox && !user.disabledAt) {
      const res = await sendEmail({ to: user.email, subject: opts.email.subject, text: opts.email.text, link, linkLabel: opts.email.linkLabel });
      if (!res.ok && res.reason !== "disabled") console.error(`[email] falha ao enviar (${res.reason}${res.detail ? `: ${res.detail}` : ""})`);
    }
  }
}
