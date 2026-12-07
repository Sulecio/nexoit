// Nexo TI — API de sedes (PATRÓN DE REFERENCIA para todos los CRUD)
// GET /api/sites?q= → { data, total } · POST /api/sites
import { NextRequest } from "next/server";
import { z } from "zod";
import { db, ok, bad, serverError, logActivity } from "@/lib/nexoti/server";
import { requireAdmin, requireStaff } from "@/lib/nexoti/auth";

const createSchema = z.object({
  code: z.string().min(1).max(10),
  name: z.string().min(2).max(80),
  type: z.enum(["oficina_central", "planta", "sucursal", "showroom"]).default("sucursal"),
  address: z.string().max(200).nullish(),
  city: z.string().max(80).nullish(),
  active: z.boolean().default(true),
});

export async function GET(req: NextRequest) {
  try {
    const guard = requireStaff(req);
    if (guard instanceof Response) return guard;
    const q = req.nextUrl.searchParams.get("q")?.trim() ?? "";
    const where = q
      ? { OR: [{ name: { contains: q } }, { code: { contains: q } }, { city: { contains: q } }] }
      : {};
    const data = await db.site.findMany({
      where,
      orderBy: { name: "asc" },
      include: { _count: { select: { departments: true, users: true, assets: true, tickets: true } } },
    });
    return ok({ data, total: data.length });
  } catch (e) {
    return serverError(e);
  }
}

export async function POST(req: NextRequest) {
  try {
    const guard = requireAdmin(req);
    if (guard instanceof Response) return guard;
    const body = await req.json();
    const parsed = createSchema.safeParse(body);
    if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Datos inválidos");
    const exists = await db.site.findUnique({ where: { code: parsed.data.code } });
    if (exists) return bad("Ya existe una sede con ese código");
    const site = await db.site.create({ data: parsed.data });
    await logActivity({ entity: "site", entityId: site.id, entityLabel: site.name, action: "creado", details: parsed.data });
    return ok(site, 201);
  } catch (e) {
    return serverError(e);
  }
}
