import Link from "next/link";
import { Badge, ButtonLink, EmptyState, Stars } from "@/components/ui";
import { BrandMark } from "@/components/brand-mark";
import { db } from "@/lib/db";
import { availableSlots } from "@/lib/booking";
import { assetUrl, parseBrand } from "@/lib/brand";
import { professionalConfig } from "@/lib/profiles/registry";
import { fmt, modalityLabel, money } from "@/lib/format";

export const metadata = { title: "Comparar profissionais", robots: { index: false } };

const MAX = 4;

export default async function Comparar({ searchParams }: { searchParams: Promise<{ p?: string | string[] }> }) {
  const raw = (await searchParams).p;
  const slugs = [...new Set((Array.isArray(raw) ? raw : raw ? [raw] : []).map(String))].slice(0, MAX);
  // Só o que já é público na página de cada profissional.
  const found = slugs.length
    ? await db.professional.findMany({
        where: { slug: { in: slugs }, isPublic: true, user: { isSandbox: false, disabledAt: null } },
        include: { profile: { select: { name: true } }, services: { where: { active: true }, orderBy: { priceCents: "asc" } }, reviews: { where: { status: "APPROVED" }, select: { rating: true } }, brandAssets: { where: { kind: "LOGO" }, select: { updatedAt: true } } },
      })
    : [];
  const pros = await Promise.all(
    slugs.map((s) => found.find((f) => f.slug === s)).filter((p): p is (typeof found)[number] => !!p).map(async (pro) => {
      const [cfg, next] = await Promise.all([professionalConfig(pro), pro.services[0] ? availableSlots(pro.id, pro.services[0].id, 14, new Date(), { client: true }).then((s) => s[0] ?? null) : null]);
      const rating = pro.reviews.length ? pro.reviews.reduce((s, r) => s + r.rating, 0) / pro.reviews.length : null;
      return { pro, cfg, next, rating, brand: parseBrand(pro.brand) };
    }),
  );

  if (pros.length < 2) {
    return (
      <div className="gutter py-16">
        <EmptyState title="Escolha pelo menos dois profissionais" text="Na vitrine, marque “Comparar” em dois a quatro profissionais e toque em “Comparar selecionados”." action={<ButtonLink href="/vitrine">Ir para a vitrine</ButtonLink>} />
      </div>
    );
  }

  const rows: { label: string; cell: (p: (typeof pros)[number]) => React.ReactNode }[] = [
    { label: "Profissão", cell: ({ pro }) => pro.profile.name },
    { label: "Registro", cell: ({ pro, cfg }) => (pro.registryVerified ? <Badge tone="success">✓ {cfg.registry?.label ?? "Registro"} verificado</Badge> : <span className="text-muted">{cfg.registry ? "Não verificado" : "Não se aplica"}</span>) },
    { label: "Avaliações", cell: ({ rating, pro }) => (rating ? <span className="inline-flex items-center gap-1.5"><Stars value={rating} /> {rating.toFixed(1).replace(".", ",")} <span className="text-muted">({pro.reviews.length})</span></span> : <span className="text-muted">Ainda sem avaliações</span>) },
    { label: "A partir de", cell: ({ pro }) => (pro.services[0] ? <strong>{money(pro.services[0].priceCents)}</strong> : <span className="text-muted">–</span>) },
    { label: "Serviços", cell: ({ pro }) => <ul className="space-y-1">{pro.services.slice(0, 5).map((s) => <li key={s.id}>{s.name} <span className="text-muted">· {s.durationMin} min · {money(s.priceCents)}</span></li>)}{pro.services.length > 5 && <li className="text-muted">e mais {pro.services.length - 5}</li>}</ul> },
    { label: "Modalidades", cell: ({ pro }) => [...new Set(pro.services.map((s) => modalityLabel[s.modality]))].join(", ") || "–" },
    { label: "Onde", cell: ({ pro }) => pro.city ?? <span className="text-muted">Não informado</span> },
    { label: "Próximo horário", cell: ({ next, pro }) => (next ? <span className="first-letter:uppercase">{fmt(next, "EEE, d/MM 'às' HH:mm", pro.timezone)}</span> : <span className="text-muted">Sem horário nos próximos 14 dias</span>) },
    { label: "Cancelamento", cell: ({ cfg }) => (cfg.cancellationPolicy.minHoursBefore ? `Até ${cfg.cancellationPolicy.minHoursBefore}h antes` : "A qualquer momento") },
    { label: "Especialidades", cell: ({ pro }) => (pro.specialties.length ? <span className="flex flex-wrap gap-1">{pro.specialties.slice(0, 6).map((s) => <Badge key={s}>{s}</Badge>)}</span> : <span className="text-muted">–</span>) },
  ];

  return (
    <div className="gutter py-10">
      <Link href="/vitrine" className="text-sm font-semibold text-primary">← Voltar à vitrine</Link>
      <h1 className="mb-6 mt-2 text-3xl font-semibold">Comparar profissionais</h1>
      <div className="overflow-x-auto rounded-2xl border border-line bg-card shadow-soft">
        <table className="w-full min-w-[640px] border-collapse text-sm">
          <caption className="sr-only">Comparação lado a lado de {pros.length} profissionais</caption>
          <thead>
            <tr>
              <td className="w-36 p-4" />
              {pros.map(({ pro, brand }) => (
                <th key={pro.id} scope="col" className="p-4 text-left align-top">
                  <div className="flex items-center gap-3">
                    <BrandMark name={brand.businessName ?? pro.displayName} logoUrl={pro.brandAssets[0] ? assetUrl(pro.id, "logo", pro.brandAssets[0].updatedAt) : null} size={44} />
                    <div className="min-w-0">
                      <Link href={`/p/${pro.slug}`} className="font-serif text-lg font-semibold hover:text-primary">{brand.businessName ?? pro.displayName}</Link>
                      {pro.headline && <p className="font-sans text-xs font-normal text-muted">{pro.headline}</p>}
                    </div>
                  </div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.label} className="border-t border-line">
                <th scope="row" className="p-4 text-left align-top font-medium text-muted">{r.label}</th>
                {pros.map((p) => <td key={p.pro.id} className="p-4 align-top">{r.cell(p)}</td>)}
              </tr>
            ))}
            <tr className="border-t border-line">
              <td className="p-4" />
              {pros.map(({ pro }) => <td key={pro.id} className="p-4"><ButtonLink href={`/p/${pro.slug}/agendar`} className="w-full">Agendar</ButtonLink></td>)}
            </tr>
          </tbody>
        </table>
      </div>
      <p className="mt-3 text-xs text-muted">Só aparecem informações que já são públicas na página de cada profissional.</p>
    </div>
  );
}
