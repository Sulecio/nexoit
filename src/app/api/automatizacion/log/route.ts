// Nexo TI — Historial de ejecución del motor (v4.6.0 · RF-134) · GET /api/automatizacion/log
//
// Bitácora AutomationLog: una fila por regla ejecutada (éxito o error), con
// ruleName denormalizado para que el historial sobreviva al borrado de la regla.
import { db, ok, serverError } from "@/lib/nexoti/server";
import { requireAdmin } from "@/lib/nexoti/auth";

/** GET /api/automatizacion/log?reglaId=<id>&take=50 — más recientes primero. */
export async function GET(req: Request) {
  try {
    const guard = requireAdmin(req);
    if (guard instanceof Response) return guard;

    const url = new URL(req.url);
    const reglaId = url.searchParams.get("reglaId")?.trim() || undefined;
    const takeRaw = Number(url.searchParams.get("take") ?? 50);
    const take = Number.isFinite(takeRaw) ? Math.min(200, Math.max(1, Math.floor(takeRaw))) : 50;

    const data = await db.automationLog.findMany({
      where: reglaId ? { ruleId: reglaId } : undefined,
      orderBy: { createdAt: "desc" },
      take,
    });
    return ok({ data, total: data.length });
  } catch (e) {
    return serverError(e);
  }
}
