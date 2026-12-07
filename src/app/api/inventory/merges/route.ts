// Nexo TI — Cola de revisión e historial de fusiones (v5.1, RF-198) · GET /api/inventory/merges
// GET (admin/root) → { pending, history }:
//  - pending:  MergeLog en estado "sugerido" (banda 0.50–0.89) con survivor y
//              absorbed completos (code, type, brand, model, serie, uuid) y
//              las rules parseadas de JSON a arreglo.
//  - history:  últimos 50 MergeLog aplicados/rechazados/revertidos (desc),
//              con el nombre del revisor cuando existe.
import { NextRequest } from "next/server";
import { requireAdmin } from "@/lib/nexoti/auth";
import { db, ok, serverError } from "@/lib/nexoti/server";

type MergeRuleJson = { clave: string; peso: number };

/** Campos de identidad relevantes para la comparativa lado a lado. */
const selectActivo = {
  id: true, code: true, type: true, brand: true, model: true,
  serialNumber: true, uuid: true, assetTag: true, status: true,
  lifecycleStage: true, inventorySource: true, lastInventoryAt: true,
} as const;

export async function GET(req: NextRequest) {
  try {
    const guard = requireAdmin(req);
    if (guard instanceof Response) return guard;

    const [pendientes, historial] = await Promise.all([
      db.mergeLog.findMany({
        where: { state: "sugerido" },
        orderBy: { createdAt: "desc" },
        include: { survivor: { select: selectActivo }, absorbed: { select: selectActivo } },
      }),
      db.mergeLog.findMany({
        where: { state: { in: ["aplicado", "rechazado", "revertido"] } },
        orderBy: { createdAt: "desc" },
        take: 50,
        include: { survivor: { select: selectActivo }, absorbed: { select: selectActivo } },
      }),
    ]);

    // Nombre del revisor (reviewedById es id suelto sin FK deliberada).
    const revisorIds = [...pendientes, ...historial]
      .map((m) => m.reviewedById)
      .filter((id): id is string => !!id);
    const revisores = revisorIds.length
      ? await db.user.findMany({ where: { id: { in: revisorIds } }, select: { id: true, name: true } })
      : [];
    const nombreRevisor = new Map(revisores.map((u) => [u.id, u.name]));

    const parseRules = (raw: string): MergeRuleJson[] => {
      try {
        const parsed = JSON.parse(raw) as unknown;
        return Array.isArray(parsed) ? (parsed as MergeRuleJson[]) : [];
      } catch {
        return [];
      }
    };

    const mapear = (m: (typeof pendientes)[number]) => ({
      id: m.id,
      survivor: m.survivor,
      absorbed: m.absorbed,
      score: m.score,
      rules: parseRules(m.rules), // parseado: [{ clave, peso }]
      mode: m.mode,
      state: m.state,
      reviewedById: m.reviewedById,
      reviewedBy: m.reviewedById ? (nombreRevisor.get(m.reviewedById) ?? null) : null,
      revertedAt: m.revertedAt,
      createdAt: m.createdAt,
    });

    return ok({
      pending: pendientes.map(mapear),
      history: historial.map(mapear),
    });
  } catch (e) {
    return serverError(e);
  }
}
