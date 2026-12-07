// Nexo TI — API de versiones de SO (v4.0, RF-67) · POST /api/admin/os-catalog/versions
// Solo administradores. Crea una versión dentro de una familia del catálogo
// (única por familia — @@unique([familyId, name])).
import { NextRequest } from "next/server";
import { z } from "zod";
import {
  db, ok, bad, notFound, serverError, logActivity,
} from "@/lib/nexoti/server";
import { getSessionFromRequest, isAdmin, unauthorized } from "@/lib/nexoti/auth";

const createSchema = z.object({
  familyId: z.string().min(1, "La familia es obligatoria"),
  name: z.string().trim().min(1, "El nombre de la versión es obligatorio").max(60, "Máximo 60 caracteres"),
  sortOrder: z.number().int().optional(),
});

export async function POST(req: NextRequest) {
  const session = getSessionFromRequest(req);
  if (!session) return unauthorized();
  if (!isAdmin(session)) {
    return Response.json({ error: "Requiere rol de administrador" }, { status: 403 });
  }
  try {
    const parsed = createSchema.safeParse(await req.json());
    if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Datos inválidos");

    const family = await db.osFamily.findUnique({ where: { id: parsed.data.familyId } });
    if (!family) return notFound("Familia no encontrada");

    const dup = await db.osVersion.findUnique({
      where: { familyId_name: { familyId: family.id, name: parsed.data.name } },
    });
    if (dup) {
      return Response.json({ error: "Ya existe esa versión en la familia" }, { status: 409 });
    }
    const last = await db.osVersion.findFirst({
      where: { familyId: family.id }, orderBy: { sortOrder: "desc" },
    });
    const version = await db.osVersion.create({
      data: {
        familyId: family.id,
        name: parsed.data.name,
        sortOrder: parsed.data.sortOrder ?? (last?.sortOrder ?? 0) + 10,
      },
      include: { family: { select: { id: true, name: true } } },
    });
    await logActivity({
      entity: "os-catalog", entityId: version.id, entityLabel: `${family.name} ${version.name}`,
      action: "versión creada", details: { familia: family.name, name: version.name },
      byUserId: session.id,
    });
    return ok(version, 201);
  } catch (e) {
    return serverError(e);
  }
}
