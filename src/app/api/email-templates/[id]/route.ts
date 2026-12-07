// Nexo TI — API de plantilla de correo individual · PATCH/DELETE /api/email-templates/[id]
import { NextRequest } from "next/server";
import { z } from "zod";
import { db, ok, bad, notFound, serverError, logActivity } from "@/lib/nexoti/server";
import { logAudit } from "@/lib/nexoti/audit";
import { getSessionFromRequest, requireAdmin } from "@/lib/nexoti/auth";

const updateSchema = z.object({
  type: z.enum(["autorespuesta", "asignacion", "estado", "sla_vencido", "encuesta"]).optional(),
  name: z.string().min(3, "El nombre debe tener al menos 3 caracteres").max(80).optional(),
  subject: z.string().min(3, "El asunto debe tener al menos 3 caracteres").max(200).optional(),
  body: z.string().min(10, "El cuerpo debe tener al menos 10 caracteres").max(8000).optional(),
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
    const existing = await db.emailTemplate.findUnique({ where: { id } });
    if (!existing) return notFound("Plantilla no encontrada");
    if (parsed.data.type && parsed.data.type !== existing.type) {
      const dup = await db.emailTemplate.findUnique({ where: { type: parsed.data.type } });
      if (dup) return bad("Ya existe otra plantilla con ese tipo");
    }
    const tpl = await db.emailTemplate.update({ where: { id }, data: parsed.data });
    await logActivity({ entity: "emailTemplate", entityId: id, entityLabel: tpl.name, action: "actualizado" });
    logAudit({
      user: session?.name ?? "sistema",
      role: session?.role ?? "sistema",
      action: "actualizar",
      entity: "plantilla de correo",
      entityId: id,
      details: tpl.name,
    });
    return ok(tpl);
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
    const existing = await db.emailTemplate.findUnique({ where: { id } });
    if (!existing) return notFound("Plantilla no encontrada");
    await db.emailTemplate.delete({ where: { id } });
    await logActivity({ entity: "emailTemplate", entityId: id, entityLabel: existing.name, action: "eliminado" });
    logAudit({
      user: session?.name ?? "sistema",
      role: session?.role ?? "sistema",
      action: "eliminar",
      entity: "plantilla de correo",
      entityId: id,
      details: existing.name,
    });
    return ok({ deleted: true });
  } catch (e) {
    return serverError(e);
  }
}
