// Nexo TI — API del catálogo de SO, elemento individual (v4.0, RF-68) · PATCH/DELETE /api/os-catalog/[id]
//
// Solo admin. El [id] puede ser de FAMILIA o de VERSIÓN: el body incluye
// { kind: "family" | "version" } para desambiguar.
//   PATCH: renombrar (name), activar/desactivar (active) o mover (dir: "up"|"down").
//   DELETE: borra la versión; para familia borra en cascada sus versiones.
// Los activos guardan snapshot JSON (Asset.osInstalls): nada se rompe al editar.
import { NextRequest } from "next/server";
import { z } from "zod";
import { db, ok, bad, notFound, serverError, logActivity } from "@/lib/nexoti/server";
import { getSessionFromRequest, isAdmin, unauthorized, forbidden } from "@/lib/nexoti/auth";

const KINDS = ["family", "version"] as const;

const patchSchema = z.object({
  kind: z.enum(KINDS),
  name: z.string().trim().min(1).max(80).optional(),
  active: z.boolean().optional(),
  dir: z.enum(["up", "down"]).optional(),
});

/**
 * Unicidad case-insensitive en JS: portable entre SQLite y MariaDB
 * (Prisma solo soporta mode:"insensitive" en PostgreSQL).
 */
async function familyNameTaken(name: string, excludeId: string): Promise<string | null> {
  const all = await db.osFamily.findMany({ select: { id: true, name: true } });
  const needle = name.trim().toLowerCase();
  const dup = all.find((f) => f.name.trim().toLowerCase() === needle && f.id !== excludeId);
  return dup?.name ?? null;
}

async function versionNameTaken(familyId: string, name: string, excludeId: string): Promise<string | null> {
  const all = await db.osVersion.findMany({ where: { familyId }, select: { id: true, name: true } });
  const needle = name.trim().toLowerCase();
  const dup = all.find((v) => v.name.trim().toLowerCase() === needle && v.id !== excludeId);
  return dup?.name ?? null;
}

type Params = { params: Promise<{ id: string }> };

export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    const session = getSessionFromRequest(req);
    if (!session) return unauthorized();
    if (!isAdmin(session)) return forbidden();

    const { id } = await params;
    const body = await req.json();
    const parsed = patchSchema.safeParse(body);
    if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Datos inválidos");
    const { kind, name, active, dir } = parsed.data;
    if (name === undefined && active === undefined && dir === undefined) {
      return bad("Nada que actualizar (name, active o dir)");
    }

    if (kind === "family") {
      const family = await db.osFamily.findUnique({ where: { id } });
      if (!family) return notFound("Familia no encontrada");

      // Renombrar: valida unicidad case-insensitive global.
      if (name !== undefined && name !== family.name) {
        const dup = await familyNameTaken(name, id);
        if (dup) return bad(`Ya existe la familia «${dup}»`);
      }

      // Reordenar: intercambia sortOrder con la vecina en la dirección pedida.
      if (dir !== undefined) {
        const neighbor = await db.osFamily.findFirst({
          where: dir === "up"
            ? { sortOrder: { lt: family.sortOrder } }
            : { sortOrder: { gt: family.sortOrder } },
          orderBy: { sortOrder: dir === "up" ? "desc" : "asc" },
        });
        if (!neighbor) return bad(dir === "up" ? "La familia ya es la primera" : "La familia ya es la última");
        await db.$transaction([
          db.osFamily.update({ where: { id: neighbor.id }, data: { sortOrder: family.sortOrder } }),
          db.osFamily.update({ where: { id: family.id }, data: { sortOrder: neighbor.sortOrder } }),
        ]);
      }

      const updated = await db.osFamily.update({
        where: { id },
        data: {
          ...(name !== undefined ? { name } : {}),
          ...(active !== undefined ? { active } : {}),
        },
        include: { versions: { orderBy: [{ sortOrder: "asc" }, { name: "asc" }] } },
      });
      await logActivity({
        entity: "os_family", entityId: id, entityLabel: updated.name,
        action: "actualizada", details: parsed.data, byUserId: session.id,
      });
      return ok(updated);
    }

    // kind === "version"
    const version = await db.osVersion.findUnique({ where: { id } });
    if (!version) return notFound("Versión no encontrada");

    if (name !== undefined && name !== version.name) {
      const dup = await versionNameTaken(version.familyId, name, id);
      if (dup) return bad(`«${dup}» ya existe en esa familia`);
    }

    if (dir !== undefined) {
      const neighbor = await db.osVersion.findFirst({
        where: {
          familyId: version.familyId,
          ...(dir === "up"
            ? { sortOrder: { lt: version.sortOrder } }
            : { sortOrder: { gt: version.sortOrder } }),
        },
        orderBy: { sortOrder: dir === "up" ? "desc" : "asc" },
      });
      if (!neighbor) return bad(dir === "up" ? "La versión ya es la primera" : "La versión ya es la última");
      await db.$transaction([
        db.osVersion.update({ where: { id: neighbor.id }, data: { sortOrder: version.sortOrder } }),
        db.osVersion.update({ where: { id: version.id }, data: { sortOrder: neighbor.sortOrder } }),
      ]);
    }

    const updated = await db.osVersion.update({
      where: { id },
      data: {
        ...(name !== undefined ? { name } : {}),
        ...(active !== undefined ? { active } : {}),
      },
      include: { family: { select: { id: true, name: true } } },
    });
    await logActivity({
      entity: "os_version", entityId: id, entityLabel: `${updated.family.name} · ${updated.name}`,
      action: "actualizada", details: parsed.data, byUserId: session.id,
    });
    return ok(updated);
  } catch (e) {
    return serverError(e);
  }
}

export async function DELETE(req: NextRequest, { params }: Params) {
  try {
    const session = getSessionFromRequest(req);
    if (!session) return unauthorized();
    if (!isAdmin(session)) return forbidden();

    const { id } = await params;

    // Probamos familia primero; si no existe, versión.
    const family = await db.osFamily.findUnique({
      where: { id },
      include: { _count: { select: { versions: true } } },
    });
    if (family) {
      // Cascade de versiones: los activos conservan su snapshot JSON.
      await db.osFamily.delete({ where: { id } });
      await logActivity({
        entity: "os_family", entityId: id, entityLabel: family.name,
        action: "eliminada", details: { versionsEnCascada: family._count.versions },
        byUserId: session.id,
      });
      return ok({ deleted: true, kind: "family", name: family.name });
    }

    const version = await db.osVersion.findUnique({
      where: { id },
      include: { family: { select: { name: true } } },
    });
    if (version) {
      await db.osVersion.delete({ where: { id } });
      await logActivity({
        entity: "os_version", entityId: id, entityLabel: `${version.family.name} · ${version.name}`,
        action: "eliminada", byUserId: session.id,
      });
      return ok({ deleted: true, kind: "version", name: version.name });
    }

    return notFound("Elemento del catálogo no encontrado");
  } catch (e) {
    return serverError(e);
  }
}
