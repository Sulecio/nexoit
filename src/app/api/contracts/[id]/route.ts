// Nexo TI — API de contrato individual · GET/PATCH/DELETE /api/contracts/[id]
import { NextRequest } from "next/server";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { requireAdmin } from "@/lib/nexoti/auth";
import {
  db, ok, bad, notFound, serverError, logActivity, parseDate, currencyError,
} from "@/lib/nexoti/server";

const CONTRACT_TYPE_VALUES = ["licencia", "soporte", "garantia", "servicio", "internet"] as const;
const CONTRACT_STATUS_VALUES = ["activo", "vencido", "cancelado"] as const;
const BILLING_CYCLE_VALUES = ["unico", "mensual", "anual"] as const;
// (v4.0) moneda validada contra el catálogo dinámico (currencyError) — no enum fijo

const updateSchema = z.object({
  name: z.string().min(3, "El nombre debe tener al menos 3 caracteres").max(160).optional(),
  type: z.enum(CONTRACT_TYPE_VALUES, { message: "Tipo de contrato no válido" }).optional(),
  status: z.enum(CONTRACT_STATUS_VALUES, { message: "Estado no válido" }).optional(),
  billingCycle: z.enum(BILLING_CYCLE_VALUES, { message: "Ciclo de facturación no válido" }).optional(),
  supplierId: z.string().nullish(),
  contractNumber: z.string().max(60).nullish(),
  startDate: z.string().nullish(),
  endDate: z.string().nullish(),
  nextRenewalAt: z.string().nullish(),
  cost: z.number().positive("El costo debe ser mayor a 0").nullish(),
  currency: z.string().max(10).optional(), // validada contra catálogo abajo
  autoRenew: z.boolean().optional(),
  notes: z.string().max(2000).nullish(),
});

type Params = { params: Promise<{ id: string }> };

const detailInclude = {
  supplier: { select: { id: true, name: true } },
  licenses: {
    select: { id: true, softwareName: true, type: true, totalSeats: true, usedSeats: true, expiresAt: true },
    orderBy: { softwareName: "asc" },
  },
  _count: { select: { licenses: true } },
} as const;

export async function GET(_req: NextRequest, { params }: Params) {
  try {
    const { id } = await params;
    const contract = await db.contract.findUnique({
      where: { id },
      include: detailInclude,
    });
    if (!contract) return notFound("Contrato no encontrado");
    return ok(contract);
  } catch (e) {
    return serverError(e);
  }
}

export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    const guard = requireAdmin(req);
    if (guard instanceof Response) return guard;
    const { id } = await params;
    const body = await req.json();
    const parsed = updateSchema.safeParse(body);
    if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Datos inválidos");

    // (v4.0) moneda contra el catálogo dinámico (solo si viene en el body)
    const curErr = await currencyError(parsed.data.currency);
    if (curErr) return bad(curErr);

    const existing = await db.contract.findUnique({ where: { id } });
    if (!existing) return notFound("Contrato no encontrado");

    if (parsed.data.supplierId) {
      const supplier = await db.supplier.findUnique({ where: { id: parsed.data.supplierId } });
      if (!supplier) return bad("El proveedor indicado no existe");
    }

    const {
      supplierId, contractNumber, startDate, endDate, nextRenewalAt, cost, notes, ...rest
    } = parsed.data;

    // Solo se actualizan los campos presentes en el body:
    // undefined = no tocar · null/"" = limpiar el valor
    const data: Prisma.ContractUncheckedUpdateInput = { ...rest };
    if (parsed.data.supplierId !== undefined) data.supplierId = supplierId || null;
    if (parsed.data.contractNumber !== undefined) data.contractNumber = contractNumber ?? null;
    if (parsed.data.startDate !== undefined) data.startDate = parseDate(startDate) ?? null;
    if (parsed.data.endDate !== undefined) data.endDate = parseDate(endDate) ?? null;
    if (parsed.data.nextRenewalAt !== undefined) data.nextRenewalAt = parseDate(nextRenewalAt) ?? null;
    if (parsed.data.cost !== undefined) data.cost = cost ?? null;
    if (parsed.data.notes !== undefined) data.notes = notes ?? null;

    const contract = await db.contract.update({
      where: { id },
      data,
      include: detailInclude,
    });
    await logActivity({
      entity: "contract", entityId: id, entityLabel: contract.name,
      action: "actualizado", details: parsed.data,
    });
    return ok(contract);
  } catch (e) {
    return serverError(e);
  }
}

export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    const guard = requireAdmin(_req);
    if (guard instanceof Response) return guard;
    const { id } = await params;
    const existing = await db.contract.findUnique({ where: { id } });
    if (!existing) return notFound("Contrato no encontrado");
    await db.contract.delete({ where: { id } });
    await logActivity({
      entity: "contract", entityId: id, entityLabel: existing.name, action: "eliminado",
    });
    return ok({ deleted: true });
  } catch (e) {
    return serverError(e);
  }
}
