// Nexo TI — API de bitácora de actividad (RF-31) · GET /api/activity
// GET ?q=&entity=&limit= (default 200, máx 500) → { data, total }
// q busca en entity, entityLabel y action; entity filtra exacto.
import { NextRequest } from "next/server";
import { db, ok, serverError } from "@/lib/nexoti/server";
import type { Prisma } from "@prisma/client";
import { requireStaff } from "@/lib/nexoti/auth";

export async function GET(req: NextRequest) {
  try {
    const guard = requireStaff(req);
    if (guard instanceof Response) return guard;
    const sp = req.nextUrl.searchParams;
    const q = sp.get("q")?.trim() ?? "";
    const entity = sp.get("entity")?.trim() ?? "";

    // límite: default 200, mínimo 1, máximo 500
    let limit = 200;
    const limitParam = sp.get("limit");
    if (limitParam) {
      const n = Number(limitParam);
      if (Number.isFinite(n) && n > 0) limit = Math.min(Math.trunc(n), 500);
    }

    const where: Prisma.ActivityLogWhereInput = {
      AND: [
        q
          ? {
              OR: [
                { entity: { contains: q } },
                { entityLabel: { contains: q } },
                { action: { contains: q } },
              ],
            }
          : {},
        entity ? { entity } : {},
      ],
    };

    const [data, total] = await Promise.all([
      db.activityLog.findMany({
        where,
        orderBy: { createdAt: "desc" },
        take: limit,
        include: { byUser: { select: { id: true, name: true } } },
      }),
      db.activityLog.count({ where }),
    ]);

    return ok({ data, total });
  } catch (e) {
    return serverError(e);
  }
}
