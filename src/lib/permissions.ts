import type { MemberRole } from "@prisma/client";

// Controle de acesso por papel (RBAC) dentro de uma organização.
// A matriz é a única fonte de verdade: ações do servidor e menus consultam `can`.
// O sigilo do registro de atendimento continua vindo do Perfil Profissional
// (compliance.recordHiddenFrom) e se soma a esta matriz.

const ALL: MemberRole[] = ["OWNER", "PROFESSIONAL", "RECEPTION", "FINANCE"];
const CARE: MemberRole[] = ["OWNER", "PROFESSIONAL"];
const FRONT: MemberRole[] = ["OWNER", "PROFESSIONAL", "RECEPTION"];

export const PERMISSIONS = {
  /** Ver a agenda e os atendimentos. */
  "agenda.view": ALL,
  /** Agendar, remarcar, cancelar, mudar status, lista de espera. */
  "agenda.manage": FRONT,
  "clients.view": ALL,
  "clients.manage": FRONT,
  /** Escrever o registro do atendimento (prontuário, ficha, ata). */
  "records.write": CARE,
  "services.manage": CARE,
  "schedule.manage": FRONT,
  "rules.manage": CARE,
  "invites.manage": FRONT,
  /** Página pública, marca e modo de atendimento: só o titular. */
  "profile.manage": ["OWNER"],
  "reports.view": ["OWNER", "PROFESSIONAL", "FINANCE"],
  "insights.view": CARE,
  "finance.view": ["OWNER", "FINANCE"],
  "finance.manage": ["OWNER", "FINANCE"],
  "calls.use": FRONT,
} as const satisfies Record<string, readonly MemberRole[]>;

export type Permission = keyof typeof PERMISSIONS;

export function can(role: MemberRole | string, permission: Permission) {
  return (PERMISSIONS[permission] as readonly string[]).includes(role);
}

export const memberRoleLabel: Record<string, string> = {
  OWNER: "Titular",
  PROFESSIONAL: "Profissional",
  RECEPTION: "Recepção",
  FINANCE: "Financeiro",
};
