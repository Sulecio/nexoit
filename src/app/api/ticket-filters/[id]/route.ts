// Nexo TI — API de filtro individual · PATCH/DELETE /api/ticket-filters/[id]
// v5.0.1 (RS-13, H-3): mutar un filtro altera el pipeline global de correo
// entrante (reject incluido) → SOLO admin (paridad con POST /api/ticket-filters).
import { NextRequest } from "next/server";
import { z } from "zod";
import { db, ok, bad, notFound, serverError, logActivity } from "@/lib/nexoti/server";
import { ruleSchema, actionsSchema } from "../route-helper";
import { requireAdmin } from "@/lib/nexoti/auth";

const updateSchema = z.object({
  name: z.string().min(3).max(80).optional(),
  active: z.boolean().optional(),
  sortOrder: z.number().int().optional(),
  rules: z.array(ruleSchema).min(1).max(10).optional(),
  actions: actionsSchema.optional(),
});

type Params = { params: Promise<{ id: string }> };

export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    // v5.0.1 (RS-13): escritura solo admin.
    const guard = requireAdmin(req);
    if (guard instanceof Response) return guard;
    const { id } = await params;
    const parsed = updateSchema.safeParse(await req.json());
    if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Datos inválidos");
    const existing = await db.ticketFilter.findUnique({ where: { id } });
    if (!existing) return notFound("Filtro no encontrado");
    const { rules, actions, ...rest } = parsed.data;
    const data: Record<string, unknown> = { ...rest };
    if (rules !== undefined) data.rules = JSON.stringify(rules);
    if (actions !== undefined) data.actions = JSON.stringify(actions);
    const item = await db.ticketFilter.update({ where: { id }, data });
    await logActivity({ entity: "ticketFilter", entityId: id, entityLabel: item.name, action: "actualizado" });
    return ok(item);
  } catch (e) {
    return serverError(e);
  }
}

export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    // v5.0.1 (RS-13): borrado solo admin.
    const guard = requireAdmin(_req);
    if (guard instanceof Response) return guard;
    const { id } = await params;
    const existing = await db.ticketFilter.findUnique({ where: { id } });
    if (!existing) return notFound("Filtro no encontrado");
    await db.ticketFilter.delete({ where: { id } });
    await logActivity({ entity: "ticketFilter", entityId: id, entityLabel: existing.name, action: "eliminado" });
    return ok({ deleted: true });
  } catch (e) {
    return serverError(e);
  }
}
