// Nexo TI — API de versión de SO individual (v4.0, RF-67) · PATCH/DELETE /api/admin/os-catalog/versions/[id]
// Solo administradores. DELETE se niega (409) si la versión está en uso por
// activos ("Hay activos usando esta versión…"); si no, la borra.
import { NextRequest } from "next/server";
import { z } from "zod";
import {
  db, ok, bad, notFound, serverError, logActivity,
} from "@/lib/nexoti/server";
import { getSessionFromRequest, isAdmin, unauthorized } from "@/lib/nexoti/auth";

const updateSchema = z.object({
  name: z.string().trim().min(1, "El nombre de la versión es obligatorio").max(60, "Máximo 60 caracteres").optional(),
  sortOrder: z.number().int().optional(),
  active: z.boolean().optional(),
  familyId: z.string().min(1).optional(), // mover la versión a otra familia
});

type Params = { params: Promise<{ id: string }> };

export async function PATCH(req: NextRequest, { params }: Params) {
  const session = getSessionFromRequest(req);
  if (!session) return unauthorized();
  if (!isAdmin(session)) {
    return Response.json({ error: "Requiere rol de administrador" }, { status: 403 });
  }
  try {
    const { id } = await params;
    const parsed = updateSchema.safeParse(await req.json());
    if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Datos inválidos");

    const existing = await db.osVersion.findUnique({
      where: { id }, include: { family: { select: { id: true, name: true } } },
    });
    if (!existing) return notFound("Versión no encontrada");

    // Si viene familyId se valida que exista (mover entre familias)
    if (parsed.data.familyId && parsed.data.familyId !== existing.familyId) {
      const family = await db.osFamily.findUnique({ where: { id: parsed.data.familyId } });
      if (!family) return notFound("Familia no encontrada");
    }
    // Duplicado dentro de la familia destino (incluye renombrar a uno existente)
    const targetFamilyId = parsed.data.familyId ?? existing.familyId;
    const targetName = parsed.data.name ?? existing.name;
    if (targetName !== existing.name || targetFamilyId !== existing.familyId) {
      const dup = await db.osVersion.findUnique({
        where: { familyId_name: { familyId: targetFamilyId, name: targetName } },
      });
      if (dup) {
        return Response.json({ error: "Ya existe esa versión en la familia" }, { status: 409 });
      }
    }

    const version = await db.osVersion.update({
      where: { id },
      data: parsed.data,
      include: { family: { select: { id: true, name: true } } },
    });
    await logActivity({
      entity: "os-catalog", entityId: id, entityLabel: `${version.family.name} ${version.name}`,
      action: "versión actualizada", details: parsed.data, byUserId: session.id,
    });
    return ok(version);
  } catch (e) {
    return serverError(e);
  }
}

export async function DELETE(req: NextRequest, { params }: Params) {
  const session = getSessionFromRequest(req);
  if (!session) return unauthorized();
  if (!isAdmin(session)) {
    return Response.json({ error: "Requiere rol de administrador" }, { status: 403 });
  }
  try {
    const { id } = await params;
    const version = await db.osVersion.findUnique({
      where: { id }, include: { family: { select: { id: true, name: true } } },
    });
    if (!version) return notFound("Versión no encontrada");

    // v4.7 (F-001): no existe AssetOs — el "en uso" se cuenta sobre el snapshot
    // JSON Asset.osInstalls (los cuid tienen longitud fija: contains es membresía segura).
    const inUse = await db.asset.count({ where: { osInstalls: { contains: id } } });
    if (inUse > 0) {
      return Response.json(
        { error: `Hay activos usando esta versión (${inUse}). Reasigna o quita el SO de esos activos antes de eliminarla.` },
        { status: 409 }
      );
    }
    await db.osVersion.delete({ where: { id } });
    await logActivity({
      entity: "os-catalog", entityId: id, entityLabel: `${version.family.name} ${version.name}`,
      action: "versión eliminada", byUserId: session.id,
    });
    return ok({ deleted: true });
  } catch (e) {
    return serverError(e);
  }
}
