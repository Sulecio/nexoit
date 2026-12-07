// Nexo TI — API de familias de SO (v4.0, RF-67) · POST /api/admin/os-catalog/families
// Solo administradores. Crea una familia nueva del catálogo (nombre único).
import { NextRequest } from "next/server";
import { z } from "zod";
import {
  db, ok, bad, serverError, logActivity,
} from "@/lib/nexoti/server";
import { getSessionFromRequest, isAdmin, unauthorized } from "@/lib/nexoti/auth";

const createSchema = z.object({
  name: z.string().trim().min(1, "El nombre de la familia es obligatorio").max(40, "Máximo 40 caracteres"),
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

    const name = parsed.data.name;
    const dup = await db.osFamily.findUnique({ where: { name } });
    if (dup) {
      return Response.json({ error: "Ya existe una familia con ese nombre" }, { status: 409 });
    }
    const last = await db.osFamily.findFirst({ orderBy: { sortOrder: "desc" } });
    const family = await db.osFamily.create({
      data: { name, sortOrder: parsed.data.sortOrder ?? (last?.sortOrder ?? 0) + 10 },
    });
    await logActivity({
      entity: "os-catalog", entityId: family.id, entityLabel: family.name,
      action: "familia creada", details: { name: family.name }, byUserId: session.id,
    });
    return ok(family, 201);
  } catch (e) {
    return serverError(e);
  }
}
