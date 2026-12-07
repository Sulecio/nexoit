// Nexo TI — Panel financiero del activo · GET /api/assets/[id]/financials
// (v5.1, RF-192) Devuelve los cálculos derivados (TCO, depreciación lineal,
// valor en libros, desglose por tipo de costo). La verdad cruda vive en
// CostEvent/Asset; aquí solo cálculo puro vía calcularFinancieros().
// Endpoint admin: los montos requieren permiso financiero (blackboard §1.7).
import { NextRequest } from "next/server";
import { requireAdmin } from "@/lib/nexoti/auth";
import { db, ok, notFound, serverError } from "@/lib/nexoti/server";
import { calcularFinancieros } from "@/lib/nexoti/inventario";

type Params = { params: Promise<{ id: string }> };

export async function GET(req: NextRequest, { params }: Params) {
  try {
    const guard = requireAdmin(req);
    if (guard instanceof Response) return guard;
    const { id } = await params;
    const asset = await db.asset.findUnique({
      where: { id },
      select: {
        id: true, code: true, type: true, brand: true, model: true, currency: true,
        purchaseCost: true, purchaseDate: true, warrantyUntil: true, leaseEnd: true,
        depreciationYears: true, residualValue: true, supplierId: true,
        supplier: { select: { id: true, name: true } },
        invoiceRef: true,
        costEvents: {
          orderBy: [{ date: "desc" }, { createdAt: "desc" }],
          select: {
            id: true, kind: true, amount: true, currency: true, date: true,
            reference: true, notes: true,
            supplier: { select: { id: true, name: true } },
          },
        },
      },
    });
    if (!asset) return notFound("Activo no encontrado");

    const calculo = calcularFinancieros(
      {
        purchaseCost: asset.purchaseCost,
        purchaseDate: asset.purchaseDate,
        depreciationYears: asset.depreciationYears,
        residualValue: asset.residualValue,
        currency: asset.currency,
      },
      asset.costEvents.map((e) => ({ kind: e.kind, amount: e.amount, currency: e.currency })),
    );

    // Desglose por tipo de costo (para el panel del activo, T5116).
    const desglose: Record<string, number> = {};
    for (const e of asset.costEvents) {
      desglose[e.kind] = (desglose[e.kind] ?? 0) + e.amount;
    }

    return ok({
      activo: {
        id: asset.id, code: asset.code, type: asset.type, brand: asset.brand, model: asset.model,
        currency: asset.currency, purchaseCost: asset.purchaseCost, purchaseDate: asset.purchaseDate,
        warrantyUntil: asset.warrantyUntil, leaseEnd: asset.leaseEnd,
        depreciationYears: asset.depreciationYears, residualValue: asset.residualValue,
        supplier: asset.supplier, invoiceRef: asset.invoiceRef,
      },
      calculo,
      desglose,
      eventos: asset.costEvents,
    });
  } catch (e) {
    return serverError(e);
  }
}
