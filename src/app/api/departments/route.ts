// Nexo TI — API de departamentos · GET/POST /api/departments
import { NextRequest } from "next/server";
import { z } from "zod";
import { db, ok, bad, serverError, logActivity } from "@/lib/nexoti/server";
import { requireAdmin, requireStaff } from "@/lib/nexoti/auth";

const createSchema = z.object({
  name: z.string().min(2).max(80),
  siteId: z.string().nullish(),
  manager: z.string().max(80).nullish(),
  active: z.boolean().default(true),
});

export async function GET(req: NextRequest) {
  try {
    const guard = requireStaff(req);
    if (guard instanceof Response) return guard;
    const sp = req.nextUrl.searchParams;
    const q = sp.get("q")?.trim() ?? "";
    const siteId = sp.get("siteId");
    const where = {
      AND: [
        q ? { OR: [{ name: { contains: q } }, { manager: { contains: q } }] } : {},
        siteId ? { siteId } : {},
      ],
    };
    const data = await db.department.findMany({
      where,
      orderBy: { name: "asc" },
      include: {
        site: { select: { name: true } },
        _count: { select: { users: true, assets: true } },
      },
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
    const { siteId, ...rest } = parsed.data;
    const dept = await db.department.create({ data: { ...rest, siteId: siteId || null } });
    await logActivity({ entity: "department", entityId: dept.id, entityLabel: dept.name, action: "creado", details: parsed.data });
    return ok(dept, 201);
  } catch (e) {
    return serverError(e);
  }
}
