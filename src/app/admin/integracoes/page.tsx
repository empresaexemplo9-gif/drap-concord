import { Badge, Card, PageHeader } from "@/components/ui";
import { integrations } from "@/lib/channels";

export const metadata = { title: "Integrações" };
export const dynamic = "force-dynamic";

export default function Integracoes() {
  const list = integrations();
  return (
    <>
      <PageHeader title="Integrações" subtitle="O que está de fato ligado neste ambiente. Nada aparece como ativo sem estar configurado e funcionando." />
      <div className="grid gap-4 lg:grid-cols-2">
        {list.map((i) => (
          <Card key={i.key}>
            <div className="flex items-start justify-between gap-3">
              <h2 className="text-lg font-semibold">{i.name}</h2>
              <Badge tone={i.active ? "success" : "neutral"}>{i.active ? "Ativa" : "Inativa"}</Badge>
            </div>
            <p className="mt-1 text-sm text-muted">{i.purpose}</p>
            {i.requires.length > 0 && <p className="mt-3 text-sm">Variáveis de ambiente: {i.requires.map((r) => <code key={r} className="mr-1.5 rounded bg-surface px-1.5 py-0.5 text-xs">{r}</code>)}{!i.active && <span className="text-muted">(não configuradas)</span>}</p>}
            {i.note && <p className="mt-2 text-sm text-muted">{i.note}</p>}
          </Card>
        ))}
      </div>
      <p className="mt-6 text-sm text-muted">Os valores das variáveis nunca são exibidos aqui. Para ativar um canal, configure as variáveis no ambiente de produção e faça um novo deploy. Veja <code className="rounded bg-surface px-1.5 py-0.5 text-xs">docs/INTEGRACOES.md</code>.</p>
    </>
  );
}
