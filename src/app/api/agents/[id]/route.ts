// Nexo TI — API de agente de inventario individual (v5.1, RF-194) · PATCH/DELETE
// PATCH   (admin/root) { name?, platform?, blocked?, blockedReason? } → renombrar,
//         reclasificar o bloquear/desbloquear el agente (un agente bloqueado
//         recibe 403 en /api/agent/report con el motivo).
// DELETE  (admin/root) → elimina el registro. Los snapshots quedan con agentId
//         null (SetNull del schema) y el activo vinculado sobrevive intacto.
import { NextRequest } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/nexoti/auth";
import { db, ok, bad, notFound, serverError, logActivity } from "@/lib/nexoti/server";

const PLATFORM_VALUES = ["windows", "linux", "macos"] as const;

const updateSchema = z.object({
  name: z.string().trim().min(2, "El nombre requiere al menos 2 caracteres").max(80).optional(),
  platform: z.enum(PLATFORM_VALUES).nullish(),
  blocked: z.boolean().optional(),
  blockedReason: z.string().trim().max(300).nullish(),
});

type Params = { params: Promise<{ id: string }> };

export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    const guard = requireAdmin(req);
    if (guard instanceof Response) return guard;
    const { id } = await params;
    const body = await req.json();
    const parsed = updateSchema.safeParse(body);
    if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Datos inválidos");

    const existing = await db.agentRegistry.findUnique({ where: { id } });
    if (!existing) return notFound("Agente no encontrado");

    // Coherencia del bloqueo: blocked=false limpia el motivo; blocked=true sin
    // motivo explícito conserva el anterior.
    const data: Record<string, unknown> = {};
    if (parsed.data.name !== undefined) data.name = parsed.data.name;
    if (parsed.data.platform !== undefined) data.platform = parsed.data.platform || null;
    if (parsed.data.blocked !== undefined) data.blocked = parsed.data.blocked;
    if (parsed.data.blockedReason !== undefined) data.blockedReason = parsed.data.blockedReason || null;
    if (parsed.data.blocked === false) data.blockedReason = null;

    const agent = await db.agentRegistry.update({
      where: { id },
      data,
      include: {
        asset: { select: { id: true, code: true, type: true } },
        _count: { select: { snapshots: true } },
      },
    });
    await logActivity({
      entity: "agent", entityId: id, entityLabel: agent.name,
      action: agent.blocked ? "bloqueado" : "actualizado", details: parsed.data,
    });
    return ok(agent);
  } catch (e) {
    return serverError(e);
  }
}

export async function DELETE(req: NextRequest, { params }: Params) {
  try {
    const guard = requireAdmin(req);
    if (guard instanceof Response) return guard;
    const { id } = await params;
    const existing = await db.agentRegistry.findUnique({ where: { id } });
    if (!existing) return notFound("Agente no encontrado");

    await db.agentRegistry.delete({ where: { id } });
    await logActivity({
      entity: "agent", entityId: id, entityLabel: existing.name, action: "eliminado",
    });
    return ok({ deleted: true });
  } catch (e) {
    return serverError(e);
  }
}
