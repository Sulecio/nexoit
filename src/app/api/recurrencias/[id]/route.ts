// Nexo TI — API de ticket recurrente individual (v4.6.0 · RF-138) · PATCH/DELETE /api/recurrencias/[id]
import { NextRequest } from "next/server";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { db, ok, bad, notFound, serverError } from "@/lib/nexoti/server";
import { requireStaff } from "@/lib/nexoti/auth";
import { logAudit } from "@/lib/nexoti/audit";
import { ensureSeed } from "@/lib/nexoti/seed";

type Params = { params: Promise<{ id: string }> };

// Espejo parcial del esquema de POST: todo opcional para PATCH.
const updateSchema = z.object({
  title: z.string().min(3, "El título debe tener al menos 3 caracteres").max(140).optional(),
  description: z.string().max(2000, "La descripción no puede exceder 2000 caracteres").nullish(),
  type: z.enum(["incidente", "solicitud", "cambio"]).optional(),
  category: z
    .enum(["hardware", "software", "red", "correo", "sap", "acceso", "impresion", "otro"])
    .nullish(),
  priority: z.enum(["critica", "alta", "media", "baja"]).optional(),
  requesterId: z.string().min(1).optional(),
  helpTopicId: z.string().nullish(),
  siteId: z.string().nullish(),
  departmentId: z.string().nullish(),
  frecuencia: z.enum(["semanal", "quincenal", "mensual", "trimestral", "anual"]).optional(),
  nextRunAt: z.coerce.date({ message: "nextRunAt debe ser una fecha válida" }).optional(),
  activo: z.boolean().optional(),
});

/** PATCH: actualiza los campos presentes (parcial). */
export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    const guard = requireStaff(req);
    if (guard instanceof Response) return guard;
    const session = guard;
    await ensureSeed();
    const { id } = await params;

    const parsed = updateSchema.safeParse(await req.json());
    if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Datos inválidos");
    const { title, description, type, category, priority, requesterId, helpTopicId, siteId, departmentId, frecuencia, nextRunAt, activo } =
      parsed.data;

    const existing = await db.ticketRecurrence.findUnique({ where: { id } });
    if (!existing) return notFound("Recurrencia no encontrada");

    // Referencias: solo se validan las que cambian.
    if (requesterId && requesterId !== existing.requesterId) {
      const solicitante = await db.user.findUnique({ where: { id: requesterId }, select: { id: true } });
      if (!solicitante) return bad("El solicitante indicado no existe");
    }
    if (helpTopicId) {
      const tema = await db.helpTopic.findUnique({ where: { id: helpTopicId }, select: { id: true } });
      if (!tema) return bad("El tema de ayuda indicado no existe");
    }
    if (siteId) {
      const sede = await db.site.findUnique({ where: { id: siteId }, select: { id: true } });
      if (!sede) return bad("La sede indicada no existe");
    }
    if (departmentId) {
      const depto = await db.department.findUnique({ where: { id: departmentId }, select: { id: true } });
      if (!depto) return bad("El departamento indicado no existe");
    }

    const data: Prisma.TicketRecurrenceUpdateInput = {};
    if (title !== undefined) data.title = title;
    if (description !== undefined) data.description = description ?? null;
    if (type !== undefined) data.type = type;
    if (category !== undefined) data.category = category ?? null;
    if (priority !== undefined) data.priority = priority;
    if (requesterId !== undefined) data.requester = { connect: { id: requesterId } };
    if (helpTopicId !== undefined) data.helpTopic = helpTopicId ? { connect: { id: helpTopicId } } : { disconnect: true };
    if (siteId !== undefined) data.site = siteId ? { connect: { id: siteId } } : { disconnect: true };
    if (departmentId !== undefined) data.department = departmentId ? { connect: { id: departmentId } } : { disconnect: true };
    if (frecuencia !== undefined) data.frecuencia = frecuencia;
    if (nextRunAt !== undefined) data.nextRunAt = nextRunAt;
    if (activo !== undefined) data.activo = activo;

    const recurrencia = await db.ticketRecurrence.update({ where: { id }, data });

    logAudit({
      user: session.name,
      role: session.role,
      action: "actualizar",
      entity: "recurrencia",
      entityId: id,
      details: `Recurrencia «${recurrencia.title}» actualizada${activo !== undefined ? ` (activo=${activo})` : ""}`,
    });

    return ok({ data: recurrencia });
  } catch (e) {
    return serverError(e);
  }
}

/** DELETE: elimina la recurrencia (los tickets ya generados se conservan). */
export async function DELETE(req: NextRequest, { params }: Params) {
  try {
    const guard = requireStaff(req);
    if (guard instanceof Response) return guard;
    const session = guard;
    await ensureSeed();
    const { id } = await params;

    const existing = await db.ticketRecurrence.findUnique({ where: { id } });
    if (!existing) return notFound("Recurrencia no encontrada");

    await db.ticketRecurrence.delete({ where: { id } });

    logAudit({
      user: session.name,
      role: session.role,
      action: "eliminar",
      entity: "recurrencia",
      entityId: id,
      details: `Recurrencia «${existing.title}» eliminada`,
    });

    return ok({ ok: true });
  } catch (e) {
    return serverError(e);
  }
}
