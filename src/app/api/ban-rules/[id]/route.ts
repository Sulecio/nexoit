// Nexo TI — API de regla de baneo individual · PATCH/DELETE /api/ban-rules/[id]
import { NextRequest } from "next/server";
import { z } from "zod";
import { db, ok, bad, notFound, serverError, logActivity } from "@/lib/nexoti/server";
import { logAudit } from "@/lib/nexoti/audit";
import { getSessionFromRequest, requireAdmin } from "@/lib/nexoti/auth";

const updateSchema = z.object({
  type: z.enum(["email", "dominio", "asunto"]).optional(),
  pattern: z.string().min(3, "El patrón debe tener al menos 3 caracteres").max(200).optional(),
  reason: z.string().max(280).nullish(),
  active: z.boolean().optional(),
});

type Params = { params: Promise<{ id: string }> };

export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    const guard = requireAdmin(req);
    if (guard instanceof Response) return guard;
    const session = getSessionFromRequest(req);
    const { id } = await params;
    const parsed = updateSchema.safeParse(await req.json());
    if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Datos inválidos");
    const existing = await db.banRule.findUnique({ where: { id } });
    if (!existing) return notFound("Regla de baneo no encontrada");
    const { reason, ...rest } = parsed.data;
    const rule = await db.banRule.update({
      where: { id },
      data: { ...rest, ...(reason !== undefined ? { reason: reason || null } : {}) },
    });
    await logActivity({
      entity: "banRule",
      entityId: id,
      entityLabel: `${rule.type}: ${rule.pattern}`,
      action: "actualizado",
    });
    logAudit({
      user: session?.name ?? "sistema",
      role: session?.role ?? "sistema",
      action: "actualizar",
      entity: "regla de baneo",
      entityId: id,
      details: `${rule.type}: ${rule.pattern}`,
    });
    return ok(rule);
  } catch (e) {
    return serverError(e);
  }
}

export async function DELETE(req: NextRequest, { params }: Params) {
  try {
    const guard = requireAdmin(req);
    if (guard instanceof Response) return guard;
    const session = getSessionFromRequest(req);
    const { id } = await params;
    const existing = await db.banRule.findUnique({ where: { id } });
    if (!existing) return notFound("Regla de baneo no encontrada");
    await db.banRule.delete({ where: { id } });
    await logActivity({
      entity: "banRule",
      entityId: id,
      entityLabel: `${existing.type}: ${existing.pattern}`,
      action: "eliminado",
    });
    logAudit({
      user: session?.name ?? "sistema",
      role: session?.role ?? "sistema",
      action: "eliminar",
      entity: "regla de baneo",
      entityId: id,
      details: `${existing.type}: ${existing.pattern}`,
    });
    return ok({ deleted: true });
  } catch (e) {
    return serverError(e);
  }
}
