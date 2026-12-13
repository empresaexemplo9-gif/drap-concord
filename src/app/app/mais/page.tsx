import Link from "next/link";
import { PageHeader } from "@/components/ui";
import { requireProfessional } from "@/lib/auth";
import { can, type Permission } from "@/lib/permissions";
import { logout } from "../../(auth)/actions";

export const metadata = { title: "Mais" };

const sections: { title: string; links: [string, string, Permission?][] }[] = [
  {
    title: "Dia a dia",
    links: [
      ["/app/lista-de-espera", "Lista de espera", "agenda.manage"],
      ["/app/chamadas", "Chamadas de áudio e vídeo", "calls.use"],
      ["/app/notificacoes", "Notificações"],
    ],
  },
  {
    title: "Gestão",
    links: [
      ["/app/assistente", "Assistente da agenda", "insights.view"],
      ["/app/financeiro", "Financeiro", "finance.view"],
      ["/app/relatorios", "Relatórios", "reports.view"],
      ["/app/regras", "Regras automáticas", "rules.manage"],
    ],
  },
  {
    title: "Configurar",
    links: [
      ["/app/servicos", "Serviços e preços", "services.manage"],
      ["/app/horarios", "Horários, bloqueios e calendário", "schedule.manage"],
      ["/app/atendimento", "Como atendo", "profile.manage"],
      ["/app/perfil", "Meu perfil e página pública", "profile.manage"],
      ["/app/marca", "Minha marca", "profile.manage"],
      ["/app/convites", "Convidar clientes", "invites.manage"],
      ["/app/conta", "Conta e senha"],
    ],
  },
  {
    title: "Plataforma",
    links: [
      ["/vitrine", "Vitrine pública"],
      ["/explorar", "Explorar no globo"],
      ["/baixar", "Baixar o app"],
    ],
  },
];

export default async function Mais() {
  const { memberRole } = await requireProfessional();
  return (
    <>
      <PageHeader title="Mais" />
      <div className="space-y-6">
        {sections.map((s) => {
          const links = s.links.filter(([, , perm]) => !perm || can(memberRole, perm));
          if (!links.length) return null;
          return (
            <section key={s.title}>
              <h2 className="mb-2 px-1 font-sans text-xs font-semibold uppercase tracking-wider text-muted">{s.title}</h2>
              <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-card">
                {links.map(([href, label]) => (
                  <li key={href}><Link href={href} className="flex min-h-14 items-center justify-between px-5 font-medium hover:bg-surface">{label}<span aria-hidden className="text-muted">›</span></Link></li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>
      <form action={logout} className="mt-6"><button className="min-h-11 font-semibold text-danger">Sair da conta</button></form>
    </>
  );
}
