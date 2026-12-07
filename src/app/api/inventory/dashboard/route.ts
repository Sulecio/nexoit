// Nexo TI — Dashboard de inventario vivo (v5.1, RF-199) · GET /api/inventory/dashboard
// GET (cualquier sesión autenticada) → InventoryDashboard (ver types.ts):
// total, withSnapshot30d, coveragePct, orphans, pendingMerges, stale90d,
// bySource (agrupado por inventorySource no nulo) y recentChanges (últimos 20
// snapshots con el código del activo y el outcome).
import { NextRequest } from "next/server";
import { requireSession } from "@/lib/nexoti/auth";
import { db, ok, serverError } from "@/lib/nexoti/server";

const DIA_MS = 86_400_000;

export async function GET(req: NextRequest) {
  try {
    const guard = requireSession(req);
    if (guard instanceof Response) return guard;

    const ahora = Date.now();
    const corte30 = new Date(ahora - 30 * DIA_MS);
    const corte90 = new Date(ahora - 90 * DIA_MS);

    const [
      total,
      withSnapshot30d,
      orphans,
      pendingMerges,
      stale90d,
      porFuente,
      recientes,
    ] = await Promise.all([
      db.asset.count(),
      db.asset.count({ where: { lastInventoryAt: { gte: corte30 } } }),
      // Huérfanos: descubiertos por una fuente automática y sin responsable asignado
      db.asset.count({
        where: {
          AND: [
            { inventorySource: { not: null } },
            { inventorySource: { not: "manual" } },
            { assignedToId: null },
          ],
        },
      }),
      db.mergeLog.count({ where: { state: "sugerido" } }),
      // Frescura: vistos por última vez hace más de 90 días (los nunca vistos no cuentan)
      db.asset.count({ where: { lastInventoryAt: { lt: corte90 } } }),
      db.asset.groupBy({
        by: ["inventorySource"],
        where: { inventorySource: { not: null } },
        _count: { _all: true },
      }),
      db.inventorySnapshot.findMany({
        orderBy: { createdAt: "desc" },
        take: 20,
        include: { asset: { select: { code: true } } },
      }),
    ]);

    return ok({
      total,
      withSnapshot30d,
      coveragePct: total > 0 ? Math.round((withSnapshot30d / total) * 1000) / 10 : 0,
      orphans,
      pendingMerges,
      stale90d,
      bySource: porFuente
        .filter((f) => f.inventorySource)
        .map((f) => ({ source: f.inventorySource!, count: f._count._all })),
      recentChanges: recientes.map((s) => ({
        assetId: s.assetId ?? "",
        code: s.asset?.code ?? "—",
        change: s.outcome,
        at: s.createdAt,
      })),
    });
  } catch (e) {
    return serverError(e);
  }
}
