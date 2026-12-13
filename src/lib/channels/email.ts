// Canal de e-mail. Adaptador para a API HTTP do Resend (https://resend.com).
// Só fica ativo quando RESEND_API_KEY e EMAIL_FROM estão configurados; sem
// isso a plataforma segue funcionando com as notificações do app e NADA é
// simulado: `emailEnabled()` devolve false e as telas dizem isso com clareza.
//
// Privacidade: o e-mail leva só o mínimo (quem, quando e o link). Detalhes do
// atendimento ficam dentro da plataforma, atrás do login.

export type EmailMessage = { to: string; subject: string; text: string; link?: string; linkLabel?: string };
export type EmailResult = { ok: true; id?: string } | { ok: false; reason: "disabled" | "invalid" | "provider" | "network"; detail?: string };

export function emailEnabled() {
  return !!process.env.RESEND_API_KEY && !!process.env.EMAIL_FROM;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export function absoluteUrl(path: string) {
  const base = (process.env.APP_URL ?? "").replace(/\/+$/, "");
  return /^https?:\/\//.test(path) ? path : `${base}${path.startsWith("/") ? "" : "/"}${path}`;
}

export function renderEmail(m: EmailMessage) {
  const link = m.link ? absoluteUrl(m.link) : null;
  const text = `${m.text}${link ? `\n\n${m.linkLabel ?? "Abrir"}: ${link}` : ""}\n\nDRAP Concord`;
  const html = `<!doctype html><html lang="pt-BR"><body style="margin:0;background:#f5f7f8;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#1e2a32">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" style="max-width:520px;background:#ffffff;border:1px solid #e1e7ea;border-radius:16px"><tr><td style="padding:28px">
<p style="margin:0 0 16px;font-weight:600;color:#2f6475">DRAP Concord</p>
<h1 style="margin:0 0 12px;font-size:20px;line-height:1.3">${esc(m.subject)}</h1>
<p style="margin:0 0 20px;font-size:15px;line-height:1.6;white-space:pre-line">${esc(m.text)}</p>
${link ? `<p style="margin:0"><a href="${esc(link)}" style="display:inline-block;background:#2f6475;color:#ffffff;text-decoration:none;font-weight:600;padding:12px 20px;border-radius:12px">${esc(m.linkLabel ?? "Abrir")}</a></p>` : ""}
</td></tr></table>
<p style="margin:16px 0 0;font-size:12px;color:#5c6b75">Você recebeu este e-mail porque tem uma conta na DRAP Concord.</p>
</td></tr></table></body></html>`;
  return { text, html };
}

/** Envia um e-mail. Nunca lança: quem chama decide o que fazer com a falha. */
export async function sendEmail(m: EmailMessage): Promise<EmailResult> {
  if (!emailEnabled()) return { ok: false, reason: "disabled" };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(m.to)) return { ok: false, reason: "invalid" };
  const { text, html } = renderEmail(m);
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: process.env.EMAIL_FROM, to: [m.to], subject: m.subject, text, html }),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return { ok: false, reason: "provider", detail: `HTTP ${res.status}` };
    const data = (await res.json().catch(() => ({}))) as { id?: string };
    return { ok: true, id: data.id };
  } catch (e) {
    return { ok: false, reason: "network", detail: (e as Error).message };
  }
}
