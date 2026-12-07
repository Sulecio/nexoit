// Nexo TI — API de familia de SO individual (v4.0, RF-67) · PATCH/DELETE /api/admin/os-catalog/families/[id]
// Solo administradores. DELETE se niega (409) si alguna versión de la familia
// está en uso por activos; si sus versiones no tienen uso, borra en cascada.
import { NextRequest } from "next/server";
import { z } from "zod";
import {
  db, ok, bad, notFound, serverError, logActivity,
} from "@/lib/nexoti/server";
import { getSessionFromRequest, isAdmin, unauthorized } from "@/lib/nexoti/auth";

const updateSchema = z.object({
  name: z.string().trim().min(1, "El nombre de la familia es obligatorio").max(40, "Máximo 40 caracteres").optional(),
  sortOrder: z.number().int().optional(),
  active: z.boolean().optional(),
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

    const existing = await db.osFamily.findUnique({ where: { id } });
    if (!existing) return notFound("Familia no encontrada");

    if (parsed.data.name && parsed.data.name !== existing.name) {
      const dup = await db.osFamily.findUnique({ where: { name: parsed.data.name } });
      if (dup) {
        return Response.json({ error: "Ya existe una familia con ese nombre" }, { status: 409 });
      }
    }
    const family = await db.osFamily.update({ where: { id }, data: parsed.data });
    await logActivity({
      entity: "os-catalog", entityId: id, entityLabel: family.name,
      action: "familia actualizada", details: parsed.data, byUserId: session.id,
    });
    return ok(family);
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
    const family = await db.osFamily.findUnique({
      where: { id },
      include: { _count: { select: { versions: true } }, versions: { select: { id: true } } },
    });
    if (!family) return notFound("Familia no encontrada");

    // ¿Alguna versión en uso por activos? → se niega el borrado (RF-68)
    if (family.versions.length > 0) {
      // v4.7 (F-001): no existe AssetOs — el "en uso" se cuenta sobre el snapshot
      // JSON Asset.osInstalls (los cuid tienen longitud fija: contains es membresía segura).
      const inUse = await db.asset.count({
        where: { OR: family.versions.map((v) => ({ osInstalls: { contains: v.id } })) },
      });
      if (inUse > 0) {
        return Response.json(
          { error: "Reasigna o quita los sistemas operativos de los activos antes de eliminar la familia" },
          { status: 409 }
        );
      }
    }
    await db.osFamily.delete({ where: { id } }); // cascade sobre versiones sin uso
    await logActivity({
      entity: "os-catalog", entityId: id, entityLabel: family.name,
      action: "familia eliminada", details: { versiones: family._count.versions }, byUserId: session.id,
    });
    return ok({ deleted: true });
  } catch (e) {
    return serverError(e);
  }
}
