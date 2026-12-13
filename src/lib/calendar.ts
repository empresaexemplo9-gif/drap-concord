// Calendário (iCalendar, RFC 5545). Gera o texto .ics para baixar um
// agendamento ou assinar a agenda em Google Agenda, Outlook e Apple Calendar.

export type CalEvent = { uid: string; start: Date; end: Date; summary: string; description?: string; location?: string; status?: "CONFIRMED" | "TENTATIVE" | "CANCELLED"; updatedAt?: Date };

const stamp = (d: Date) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
const escapeText = (s: string) => s.replace(/\\/g, "\\\\").replace(/;/g, "\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");

/** Linhas com mais de 75 octetos são dobradas (RFC 5545 §3.1). */
function fold(line: string) {
  const bytes = Buffer.from(line, "utf8");
  if (bytes.length <= 75) return line;
  const out: string[] = [];
  let cur = "";
  for (const ch of line) {
    if (Buffer.byteLength(cur + ch, "utf8") > (out.length ? 74 : 75)) {
      out.push(cur);
      cur = ch;
    } else cur += ch;
  }
  out.push(cur);
  return out.join("\r\n ");
}

export function buildICS(name: string, events: CalEvent[], now = new Date()) {
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//DRAP Concord//Agenda//PT-BR", "CALSCALE:GREGORIAN", "METHOD:PUBLISH", `X-WR-CALNAME:${escapeText(name)}`];
  for (const e of events) {
    lines.push(
      "BEGIN:VEVENT",
      `UID:${e.uid}@drap-concord`,
      `DTSTAMP:${stamp(e.updatedAt ?? now)}`,
      `DTSTART:${stamp(e.start)}`,
      `DTEND:${stamp(e.end)}`,
      `SUMMARY:${escapeText(e.summary)}`,
      ...(e.description ? [`DESCRIPTION:${escapeText(e.description)}`] : []),
      ...(e.location ? [`LOCATION:${escapeText(e.location)}`] : []),
      `STATUS:${e.status ?? "CONFIRMED"}`,
      "END:VEVENT",
    );
  }
  lines.push("END:VCALENDAR");
  return lines.map(fold).join("\r\n") + "\r\n";
}

export const icsHeaders = (filename: string, download: boolean) => ({
  "Content-Type": "text/calendar; charset=utf-8",
  "Content-Disposition": `${download ? "attachment" : "inline"}; filename="${filename}"`,
  "Cache-Control": "private, no-store",
});
