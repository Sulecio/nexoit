// Nexo TI — API del catálogo de sistemas operativos (v4.0, RF-68) · GET/POST /api/os-catalog
//
// GET  (cualquier sesión activa): familias activas + versiones activas ordenadas
//      por sortOrder/name. BOOTSTRAP idempotente: si la tabla viene vacía, siembra
//      el catálogo por defecto de la organización antes de responder.
//      ?all=1 (solo admin): incluye también las inactivas (para el panel admin).
// POST (solo admin): crea familia {kind:"family", name} o versión
//      {kind:"version", familyId, name}. Nombres únicos case-insensitive.
import { NextRequest } from "next/server";
import { z } from "zod";
import { db, ok, bad, serverError, logActivity } from "@/lib/nexoti/server";
import { getSessionFromRequest, isAdmin, unauthorized, forbidden } from "@/lib/nexoti/auth";
import { ensureOsCatalogSeeded } from "@/lib/nexoti/os-catalog-seed";

const createSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("family"),
    name: z.string().trim().min(1, "El nombre de la familia es obligatorio").max(60),
  }),
  z.object({
    kind: z.literal("version"),
    familyId: z.string().min(1, "familyId es obligatorio"),
    name: z.string().trim().min(1, "El nombre de la versión es obligatorio").max(80),
  }),
]);

/**
 * Unicidad case-insensitive verificada en JS: portable entre SQLite y MariaDB
 * (Prisma solo soporta mode:"insensitive" en PostgreSQL).
 */
async function familyNameTaken(name: string, excludeId?: string): Promise<string | null> {
  const all = await db.osFamily.findMany({ select: { id: true, name: true } });
  const needle = name.trim().toLowerCase();
  const dup = all.find((f) => f.name.trim().toLowerCase() === needle && f.id !== excludeId);
  return dup?.name ?? null;
}

async function versionNameTaken(familyId: string, name: string, excludeId?: string): Promise<string | null> {
  const all = await db.osVersion.findMany({ where: { familyId }, select: { id: true, name: true } });
  const needle = name.trim().toLowerCase();
  const dup = all.find((v) => v.name.trim().toLowerCase() === needle && v.id !== excludeId);
  return dup?.name ?? null;
}

export async function GET(req: NextRequest) {
  try {
    const session = getSessionFromRequest(req);
    if (!session) return unauthorized();

    // Bootstrap idempotente: primera visita siembra el catálogo por defecto.
    await ensureOsCatalogSeeded();

    const includeInactive = req.nextUrl.searchParams.get("all") === "1" && isAdmin(session);
    const families = await db.osFamily.findMany({
      where: includeInactive ? {} : { active: true },
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
      include: {
        versions: {
          where: includeInactive ? {} : { active: true },
          orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
        },
      },
    });
    return ok({ data: families, total: families.length });
  } catch (e) {
    return serverError(e);
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = getSessionFromRequest(req);
    if (!session) return unauthorized();
    if (!isAdmin(session)) return forbidden();

    const body = await req.json();
    const parsed = createSchema.safeParse(body);
    if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Datos inválidos");

    if (parsed.data.kind === "family") {
      const name = parsed.data.name;
      const dup = await familyNameTaken(name);
      if (dup) return bad(`Ya existe la familia «${dup}»`);

      const maxOrder = await db.osFamily.aggregate({ _max: { sortOrder: true } });
      const family = await db.osFamily.create({
        data: { name, sortOrder: (maxOrder._max.sortOrder ?? -1) + 1, active: true },
        include: { versions: true },
      });
      await logActivity({
        entity: "os_family", entityId: family.id, entityLabel: family.name,
        action: "creada", byUserId: session.id,
      });
      return ok(family, 201);
    }

    // kind === "version"
    const { familyId, name } = parsed.data;
    const family = await db.osFamily.findUnique({ where: { id: familyId } });
    if (!family) return bad("La familia indicada no existe");

    const dup = await versionNameTaken(familyId, name);
    if (dup) return bad(`«${dup}» ya existe en ${family.name}`);

    const maxOrder = await db.osVersion.aggregate({
      where: { familyId }, _max: { sortOrder: true },
    });
    const version = await db.osVersion.create({
      data: { familyId, name, sortOrder: (maxOrder._max.sortOrder ?? -1) + 1, active: true },
      include: { family: { select: { id: true, name: true } } },
    });
    await logActivity({
      entity: "os_version", entityId: version.id, entityLabel: `${family.name} · ${name}`,
      action: "creada", byUserId: session.id,
    });
    return ok(version, 201);
  } catch (e) {
    return serverError(e);
  }
}
