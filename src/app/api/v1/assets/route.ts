// Nexo TI — API pública v1: inventario de activos · GET /api/v1/assets (RF-136)
// Listado paginado y ligero (sin especificaciones ni costos) para
// integraciones de inventario: código, tipo/marca/modelo, estado, sede y
// asignado. Paginación: ?limit=&offset= (o ?page= de cortesía).
import { NextRequest } from "next/server";
import { db, ok, serverError, contains } from "@/lib/nexoti/server";
import { requireApiToken } from "@/lib/nexoti/api-auth";

export async function GET(req: NextRequest) {
  try {
    const guard = await requireApiToken(req, "assets:read");
    if (guard instanceof Response) return guard;

    const sp = req.nextUrl.searchParams;
    const q = sp.get("q")?.trim() ?? "";
    const type = sp.get("type");
    const status = sp.get("status");
    const siteId = sp.get("siteId");
    const departmentId = sp.get("departmentId");
    const assignedToId = sp.get("assignedToId");
    const limit = Math.min(Math.max(Number(sp.get("limit")) || 100, 1), 500);
    const page = Math.max(Number(sp.get("page")) || 1, 1);
    const offsetParam = sp.get("offset");
    const offset = offsetParam !== null ? Math.max(Number(offsetParam) || 0, 0) : (page - 1) * limit;

    const where = {
      AND: [
        q
          ? {
              OR: [
                { code: contains(q) },
                { brand: contains(q) },
                { model: contains(q) },
                { serialNumber: contains(q) },
                { location: contains(q) },
              ],
            }
          : {},
        type ? { type } : {},
        status ? { status } : {},
        siteId ? { siteId } : {},
        departmentId ? { departmentId } : {},
        assignedToId ? { assignedToId } : {},
      ],
    };

    const [data, total] = await Promise.all([
      db.asset.findMany({
        where,
        orderBy: { code: "asc" },
        select: {
          id: true,
          code: true,
          type: true,
          brand: true,
          model: true,
          status: true,
          location: true,
          site: { select: { id: true, name: true } },
          department: { select: { id: true, name: true } },
          assignedTo: { select: { id: true, name: true } },
        },
        take: limit,
        skip: offset,
      }),
      db.asset.count({ where }),
    ]);
    return ok({ data, total, limit, offset });
  } catch (e) {
    return serverError(e);
  }
}
