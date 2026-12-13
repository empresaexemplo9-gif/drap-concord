import Link from "next/link";
import { Brand } from "@/components/ui";
import { ThemeToggle } from "@/components/theme-toggle";
import { requireUser } from "@/lib/auth";
import { logout } from "../(auth)/actions";

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  await requireUser(["PLATFORM_ADMIN"], "/entrar?next=/admin/perfis");
  return (
    <div className="min-h-dvh">
      <header className="border-b border-line bg-surface">
        <div className="gutter flex flex-wrap items-center justify-between gap-3 py-4">
          <div className="flex items-center gap-3"><Brand href="/admin/perfis" /><span className="rounded-full bg-primary px-2.5 py-0.5 text-xs font-semibold text-on-primary">Admin</span></div>
          <nav aria-label="Administração" className="flex flex-wrap items-center gap-0.5 text-sm font-medium">
            <ThemeToggle />
            {([["/admin", "Visão geral"], ["/admin/perfis", "Perfis profissionais"], ["/admin/temas", "Temas"], ["/admin/moderacao", "Moderação"], ["/admin/chamados", "Chamados"], ["/admin/usuarios", "Usuários"], ["/admin/organizacoes", "Organizações"], ["/admin/auditoria", "Auditoria"], ["/admin/integracoes", "Integrações"], ["/admin/ver-como", "Ver como"], ["/admin/conta", "Conta"]] as const).map(([href, label]) => (
              <Link key={href} href={href} className="inline-flex min-h-11 items-center rounded-xl px-3 hover:bg-card">{label}</Link>
            ))}
            <form action={logout}><button className="min-h-11 rounded-xl px-3 text-muted hover:bg-card">Sair</button></form>
          </nav>
        </div>
      </header>
      <main id="conteudo" className="gutter py-8">{children}</main>
    </div>
  );
}
