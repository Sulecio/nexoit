// Nexo TI — API de solicitud de acceso individual · PATCH /api/access-requests/[id]
// Sin GET ni DELETE: el módulo se consume desde el listado (SPA) y los
// registros de acceso son historial auditable (no se eliminan).
import { NextRequest } from "next/server";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { db, ok, bad, notFound, serverError, logActivity } from "@/lib/nexoti/server";
import { requireStaff } from "@/lib/nexoti/auth";

const ACCESS_STATUS_VALUES = ["pendiente", "aprobada", "rechazada", "implementada"] as const;

const listInclude = {
  requester: {
    select: { id: true, name: true, position: true, department: { select: { name: true } } },
  },
  approvedBy: { select: { id: true, name: true } },
} as const;

const updateSchema = z.object({
  status: z.enum(ACCESS_STATUS_VALUES).optional(),
  approvedById: z.string().nullish(),
  justification: z.string().max(2000).nullish(),
});

type Params = { params: Promise<{ id: string }> };

export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    const guard = requireStaff(req);
    if (guard instanceof Response) return guard;
    const { id } = await params;
    const body = await req.json();
    const parsed = updateSchema.safeParse(body);
    if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Datos inválidos");

    const existing = await db.accessRequest.findUnique({ where: { id } });
    if (!existing) return notFound("Solicitud de acceso no encontrada");

    const { status, approvedById, justification } = parsed.data;

    // Solo se actualizan los campos presentes en el body:
    // undefined = no tocar · null/"" = limpiar el valor
    const data: Prisma.AccessRequestUncheckedUpdateInput = {};

    if (justification !== undefined) data.justification = justification ?? null;

    if (approvedById !== undefined) data.approvedById = approvedById || null;

    const statusChanged = status !== undefined && status !== existing.status;
    if (statusChanged) {
      data.status = status;
      if (status === "aprobada") {
        // Al aprobar se registra quién aprobó (viene en el body);
        // si no viene, se conserva el aprobador previo si existía.
        data.approvedById = approvedById || existing.approvedById || null;
      }
      if (status === "implementada") {
        data.implementedAt = new Date();
      }
    }

    const access = await db.accessRequest.update({
      where: { id },
      data,
      include: listInclude,
    });

    await logActivity({
      entity: "access_request", entityId: id, entityLabel: access.systemName,
      action: statusChanged ? "estado" : "actualizado",
      details: statusChanged
        ? { status: { de: existing.status, a: status } }
        : parsed.data,
    });
    return ok(access);
  } catch (e) {
    return serverError(e);
  }
}
