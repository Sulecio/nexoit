// Nexo TI — API de respuesta guardada individual · PATCH/DELETE /api/canned-responses/[id]
import { NextRequest } from "next/server";
import { z } from "zod";
import { db, ok, bad, notFound, serverError, logActivity } from "@/lib/nexoti/server";
import { logAudit } from "@/lib/nexoti/audit";
import { getSessionFromRequest, requireStaff } from "@/lib/nexoti/auth";

const updateSchema = z.object({
  title: z.string().min(3).max(80).optional(),
  body: z.string().min(5).max(4000).optional(),
  active: z.boolean().optional(),
  sortOrder: z.number().int().optional(),
});

type Params = { params: Promise<{ id: string }> };

export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    const guard = requireStaff(req);
    if (guard instanceof Response) return guard;
    const session = getSessionFromRequest(req);
    const { id } = await params;
    const parsed = updateSchema.safeParse(await req.json());
    if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Datos inválidos");
    const existing = await db.cannedResponse.findUnique({ where: { id } });
    if (!existing) return notFound("Respuesta guardada no encontrada");
    const item = await db.cannedResponse.update({ where: { id }, data: parsed.data });
    await logActivity({ entity: "cannedResponse", entityId: id, entityLabel: item.title, action: "actualizado" });
    logAudit({
      user: session?.name ?? "sistema",
      role: session?.role ?? "sistema",
      action: "actualizar",
      entity: "respuesta guardada",
      entityId: id,
      details: item.title,
    });
    return ok(item);
  } catch (e) {
    return serverError(e);
  }
}

export async function DELETE(req: NextRequest, { params }: Params) {
  try {
    const guard = requireStaff(req);
    if (guard instanceof Response) return guard;
    const session = getSessionFromRequest(req);
    const { id } = await params;
    const existing = await db.cannedResponse.findUnique({ where: { id } });
    if (!existing) return notFound("Respuesta guardada no encontrada");
    await db.cannedResponse.delete({ where: { id } });
    await logActivity({ entity: "cannedResponse", entityId: id, entityLabel: existing.title, action: "eliminado" });
    logAudit({
      user: session?.name ?? "sistema",
      role: session?.role ?? "sistema",
      action: "eliminar",
      entity: "respuesta guardada",
      entityId: id,
      details: existing.title,
    });
    return ok({ deleted: true });
  } catch (e) {
    return serverError(e);
  }
}
