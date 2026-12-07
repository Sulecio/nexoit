// Nexo TI — Evento de costo individual · PATCH/DELETE /api/cost-events/[id]
// (v5.1, RF-192) Edición y borrado con auditoría. Financiero = administrador.
import { NextRequest } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/nexoti/auth";
import { db, ok, bad, notFound, serverError, logActivity, parseDate, currencyError } from "@/lib/nexoti/server";
import { COST_EVENT_TYPES } from "@/lib/nexoti/constants";

const KIND_VALUES = Object.keys(COST_EVENT_TYPES) as [string, ...string[]];

const updateSchema = z.object({
  kind: z.enum(KIND_VALUES).optional(),
  amount: z.number().positive().optional(),
  currency: z.string().max(10).optional(),
  date: z.string().nullish(),
  supplierId: z.string().nullish(),
  reference: z.string().max(120).nullish(),
  notes: z.string().max(500).nullish(),
});

type Params = { params: Promise<{ id: string }> };

export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    const guard = requireAdmin(req);
    if (guard instanceof Response) return guard;
    const { id } = await params;
    const body = await req.json();
    const parsed = updateSchema.safeParse(body);
    if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Datos inválidos");

    const existing = await db.costEvent.findUnique({ where: { id }, select: { id: true, assetId: true, asset: { select: { code: true } } } });
    if (!existing) return notFound("Evento de costo no encontrado");

    const { kind, amount, currency, date, supplierId, reference, notes } = parsed.data;
    if (currency) {
      const curErr = await currencyError(currency);
      if (curErr) return bad(curErr);
    }
    if (supplierId) {
      const sup = await db.supplier.findUnique({ where: { id: supplierId }, select: { id: true } });
      if (!sup) return bad("El proveedor indicado no existe");
    }

    const data: Record<string, unknown> = {};
    if (kind !== undefined) data.kind = kind;
    if (amount !== undefined) data.amount = amount;
    if (currency !== undefined) data.currency = currency;
    if (date !== undefined) data.date = parseDate(date) ?? new Date();
    if (supplierId !== undefined) data.supplierId = supplierId || null;
    if (reference !== undefined) data.reference = reference || null;
    if (notes !== undefined) data.notes = notes || null;

    const evento = await db.costEvent.update({ where: { id }, data });
    await logActivity({
      entity: "asset", entityId: existing.assetId, entityLabel: existing.asset.code,
      action: "costo:actualizado", details: { id, cambios: parsed.data },
    });
    return ok(evento);
  } catch (e) {
    return serverError(e);
  }
}

export async function DELETE(req: NextRequest, { params }: Params) {
  try {
    const guard = requireAdmin(req);
    if (guard instanceof Response) return guard;
    const { id } = await params;
    const existing = await db.costEvent.findUnique({ where: { id }, select: { id: true, assetId: true, asset: { select: { code: true } } } });
    if (!existing) return notFound("Evento de costo no encontrado");
    await db.costEvent.delete({ where: { id } });
    await logActivity({
      entity: "asset", entityId: existing.assetId, entityLabel: existing.asset.code,
      action: "costo:eliminado", details: { id },
    });
    return ok({ deleted: true });
  } catch (e) {
    return serverError(e);
  }
}
