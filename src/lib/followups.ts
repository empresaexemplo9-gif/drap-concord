import { db } from "./db";
import { audit } from "./audit";

// Acompanhamentos: tarefas ligadas a um cliente (retorno, contato, pendência).

export async function createFollowUp(orgId: string, input: { professionalId: string; clientId: string; title: string; dueAt: Date; source?: "MANUAL" | "RULE" | "INSIGHT"; createdById?: string | null }) {
  const client = await db.client.findFirst({ where: { id: input.clientId, orgId }, select: { id: true } });
  if (!client) throw new Error("Cliente não encontrado.");
  const title = input.title.trim().slice(0, 200);
  if (!title) throw new Error("Descreva o acompanhamento.");
  // Evita empilhar tarefas iguais em aberto para a mesma pessoa.
  const dup = await db.followUp.findFirst({ where: { orgId, clientId: client.id, doneAt: null, title } });
  if (dup) return dup;
  const f = await db.followUp.create({ data: { orgId, professionalId: input.professionalId, clientId: client.id, title, dueAt: input.dueAt, source: input.source ?? "MANUAL", createdById: input.createdById ?? null } });
  await audit({ orgId, userId: input.createdById, action: "followup.created", entity: "FollowUp", entityId: f.id, meta: { source: f.source } });
  return f;
}

export async function setFollowUpDone(orgId: string, userId: string, id: string, done: boolean) {
  const { count } = await db.followUp.updateMany({ where: { id, orgId }, data: { doneAt: done ? new Date() : null } });
  if (count) await audit({ orgId, userId, action: done ? "followup.done" : "followup.reopened", entity: "FollowUp", entityId: id });
  return count > 0;
}

export async function deleteFollowUp(orgId: string, userId: string, id: string) {
  const { count } = await db.followUp.deleteMany({ where: { id, orgId } });
  if (count) await audit({ orgId, userId, action: "followup.deleted", entity: "FollowUp", entityId: id });
  return count > 0;
}
