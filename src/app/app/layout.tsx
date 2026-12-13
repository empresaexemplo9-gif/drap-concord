import Link from "next/link";
import { BottomNav, Icon, SideNav, type NavItem } from "@/components/app-nav";
import { ButtonLink } from "@/components/ui";
import { ThemeToggle } from "@/components/theme-toggle";
import { requireProfessional } from "@/lib/auth";
import { db } from "@/lib/db";
import { logout } from "../(auth)/actions";
import { accessLabel } from "@/lib/format";
import { ProfessionTheme } from "@/components/profession-theme";
import { BrandMark } from "@/components/brand-mark";
import { logoUrl, parseBrand } from "@/lib/brand";
import { themeForProfessional } from "@/lib/themes/load";
import { DemoBanner } from "@/components/demo-banner";
import { can, memberRoleLabel, type Permission } from "@/lib/permissions";

type Item = NavItem & { perm?: Permission };

const items: Item[] = [
  { href: "/app", label: "Hoje", icon: "home", group: "Dia a dia" },
  { href: "/app/agenda", label: "Agenda", icon: "calendar", group: "Dia a dia" },
  { href: "/app/clientes", label: "Clientes", icon: "users", group: "Dia a dia" },
  { href: "/app/lista-de-espera", label: "Lista de espera", icon: "hourglass", group: "Dia a dia", perm: "agenda.manage" },
  { href: "/app/chamadas", label: "Chamadas", icon: "phone", group: "Dia a dia", perm: "calls.use" },
  { href: "/app/assistente", label: "Assistente", icon: "spark", group: "Gestão", perm: "insights.view" },
  { href: "/app/financeiro", label: "Financeiro", icon: "wallet", group: "Gestão", perm: "finance.view" },
  { href: "/app/relatorios", label: "Relatórios", icon: "chart", group: "Gestão", perm: "reports.view" },
  { href: "/app/regras", label: "Regras", icon: "bolt", group: "Gestão", perm: "rules.manage" },
  { href: "/app/servicos", label: "Serviços", icon: "briefcase", group: "Configurar", perm: "services.manage" },
  { href: "/app/horarios", label: "Horários", icon: "clock", group: "Configurar", perm: "schedule.manage" },
  { href: "/app/atendimento", label: "Como atendo", icon: "sliders", group: "Configurar", perm: "profile.manage" },
  { href: "/app/perfil", label: "Meu perfil", icon: "user", group: "Configurar", perm: "profile.manage" },
  { href: "/app/marca", label: "Minha marca", icon: "brush", group: "Configurar", perm: "profile.manage" },
  { href: "/app/convites", label: "Convidar clientes", icon: "invite", group: "Configurar", perm: "invites.manage" },
  { href: "/app/conta", label: "Conta e senha", icon: "lock", group: "Configurar" },
  { href: "/vitrine", label: "Vitrine pública", icon: "store", group: "Plataforma" },
];

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const { user, professional, memberRole, orgId } = await requireProfessional();
  const [unread, theme, logo, waiting] = await Promise.all([
    db.notification.count({ where: { userId: user.id, readAt: null } }),
    themeForProfessional(professional),
    logoUrl(professional.id),
    db.waitlistEntry.count({ where: { orgId, status: { in: ["WAITING", "NOTIFIED"] } } }),
  ]);
  const allowed = items.filter((it) => !it.perm || can(memberRole, it.perm)).map((it) => (it.href === "/app/lista-de-espera" ? { ...it, badge: waiting } : it));
  const canBook = can(memberRole, "agenda.manage");
  const brandName = parseBrand(professional.brand).businessName ?? professional.displayName;
  const mobile: NavItem[] = [
    ...allowed.filter((it) => ["/app", "/app/agenda", "/app/clientes"].includes(it.href)),
    ...(can(memberRole, "finance.view") && !canBook ? allowed.filter((it) => it.href === "/app/financeiro") : allowed.filter((it) => it.href === "/app/assistente")),
    { href: "/app/mais", label: "Mais", icon: "more" },
  ];

  return (
    <div className="min-h-dvh md:grid md:grid-cols-[248px_1fr]">
      <ProfessionTheme theme={theme} />
      <a href="#conteudo" className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:rounded-xl focus:bg-card focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:shadow-soft">Pular para o conteúdo</a>
      <aside className="sticky top-0 hidden h-dvh flex-col gap-5 overflow-y-auto border-r border-line bg-surface px-4 py-6 md:flex">
        <Link href="/app" className="flex items-center gap-3" aria-label={`${brandName}, início`}>
          <BrandMark name={brandName} logoUrl={logo} size={40} />
          <span className="min-w-0 truncate font-serif text-lg font-semibold leading-tight">{brandName}</span>
        </Link>
        {canBook && <ButtonLink href="/app/agendar" className="w-full shrink-0">+ Novo agendamento</ButtonLink>}
        <SideNav items={allowed} />
        <div className="mt-auto space-y-1 pt-4 text-sm">
          <p className="truncate px-3 font-medium">{memberRole === "OWNER" ? professional.displayName : user.name}</p>
          <p className="px-3 text-xs font-semibold text-accent">{memberRole === "OWNER" ? accessLabel.PROFESSIONAL : `Equipe · ${memberRoleLabel[memberRole]}`}</p>
          <p className="px-3 text-xs text-muted">na DRAP Concord</p>
          <form action={logout}>
            <button className="min-h-11 w-full rounded-xl px-3 text-left text-muted hover:bg-card/60">Sair</button>
          </form>
        </div>
      </aside>

      <div className="min-w-0">
        <div className="sticky top-0 z-20">
        <DemoBanner />
        <header className="gutter flex items-center justify-between gap-3 border-b border-line bg-bg/90 py-3 backdrop-blur">
          <Link href="/app" className="flex min-w-0 items-center gap-2 md:hidden"><BrandMark name={brandName} logoUrl={logo} size={32} /><span className="truncate font-serif font-semibold">{brandName}</span></Link>
          <div className="hidden text-sm text-muted md:block">
            Sua página pública:{" "}
            <Link href={`/p/${professional.slug}`} className="font-medium text-primary hover:underline">/p/{professional.slug}</Link>
          </div>
          <div className="flex items-center gap-1">
          <ThemeToggle />
          <Link href="/app/notificacoes" className="relative inline-flex size-11 items-center justify-center rounded-xl text-ink hover:bg-surface" aria-label={`Notificações${unread ? `, ${unread} não lidas` : ""}`}>
            <Icon name="bell" />
            {unread > 0 && (
              <span className="absolute right-1.5 top-1.5 min-w-5 rounded-full bg-accent px-1 text-center text-[11px] font-bold leading-5 text-white">{unread > 9 ? "9+" : unread}</span>
            )}
          </Link>
          </div>
        </header>
        </div>
        <main id="conteudo" tabIndex={-1} className="gutter pb-28 pt-6 outline-none md:pb-12">{children}</main>
        {canBook && <Link href="/app/agendar" className="fixed bottom-20 right-4 z-30 inline-flex size-14 items-center justify-center rounded-full bg-primary text-2xl text-on-primary shadow-soft md:hidden" aria-label="Novo agendamento">+</Link>}
      </div>
      <BottomNav items={mobile} />
    </div>
  );
}
