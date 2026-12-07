// Nexo TI — API de licencia individual · GET/PATCH/DELETE /api/licenses/[id]
import { NextRequest } from "next/server";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { requireAdmin } from "@/lib/nexoti/auth";
import {
  db, ok, bad, notFound, serverError, logActivity, parseDate, currencyError,
} from "@/lib/nexoti/server";

const LICENSE_TYPE_VALUES = ["por_dispositivo", "por_usuario", "volumen", "open_source"] as const;
// (v4.0) moneda validada contra el catálogo dinámico (currencyError) — no enum fijo

const updateSchema = z.object({
  softwareName: z.string().min(2, "El nombre del software debe tener al menos 2 caracteres").max(160).optional(),
  type: z.enum(LICENSE_TYPE_VALUES, { message: "Tipo de licencia no válido" }).optional(),
  totalSeats: z.number().int("El total de asientos debe ser entero").min(1, "Debe haber al menos 1 asiento").optional(),
  usedSeats: z.number().int("Los asientos usados deben ser enteros").min(0, "Los asientos usados no pueden ser negativos").optional(),
  purchaseDate: z.string().nullish(),
  expiresAt: z.string().nullish(),
  cost: z.number().nonnegative("El costo no puede ser negativo").nullish(),
  currency: z.string().max(10).optional(), // validada contra catálogo abajo
  supplierId: z.string().nullish(),
  contractId: z.string().nullish(),
  notes: z.string().max(2000).nullish(),
});

type Params = { params: Promise<{ id: string }> };

const detailInclude = {
  supplier: { select: { id: true, name: true } },
  contract: { select: { id: true, name: true, contractNumber: true, status: true } },
} as const;

export async function GET(_req: NextRequest, { params }: Params) {
  try {
    const { id } = await params;
    const license = await db.license.findUnique({
      where: { id },
      include: detailInclude,
    });
    if (!license) return notFound("Licencia no encontrada");
    return ok(license);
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

    const existing = await db.license.findUnique({ where: { id } });
    if (!existing) return notFound("Licencia no encontrada");

    // Consistencia de asientos (considerando el valor vigente si no viene en el body)
    const totalSeats = parsed.data.totalSeats ?? existing.totalSeats;
    const usedSeats = parsed.data.usedSeats ?? existing.usedSeats;
    if (usedSeats > totalSeats) {
      return bad("Los asientos usados no pueden exceder el total de asientos");
    }

    if (parsed.data.supplierId) {
      const supplier = await db.supplier.findUnique({ where: { id: parsed.data.supplierId } });
      if (!supplier) return bad("El proveedor indicado no existe");
    }
    if (parsed.data.contractId) {
      const contract = await db.contract.findUnique({ where: { id: parsed.data.contractId } });
      if (!contract) return bad("El contrato indicado no existe");
    }

    const {
      purchaseDate, expiresAt, cost, supplierId, contractId, notes, ...rest
    } = parsed.data;

    // Solo se actualizan los campos presentes en el body:
    // undefined = no tocar · null/"" = limpiar el valor
    const data: Prisma.LicenseUncheckedUpdateInput = { ...rest };
    if (parsed.data.purchaseDate !== undefined) data.purchaseDate = parseDate(purchaseDate) ?? null;
    if (parsed.data.expiresAt !== undefined) data.expiresAt = parseDate(expiresAt) ?? null;
    if (parsed.data.cost !== undefined) data.cost = cost ?? null;
    if (parsed.data.supplierId !== undefined) data.supplierId = supplierId || null;
    if (parsed.data.contractId !== undefined) data.contractId = contractId || null;
    if (parsed.data.notes !== undefined) data.notes = notes ?? null;

    const license = await db.license.update({
      where: { id },
      data,
      include: detailInclude,
    });
    await logActivity({
      entity: "license", entityId: id, entityLabel: license.softwareName,
      action: "actualizado", details: parsed.data,
    });
    return ok(license);
  } catch (e) {
    return serverError(e);
  }
}

export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    const guard = requireAdmin(_req);
    if (guard instanceof Response) return guard;
    const { id } = await params;
    const existing = await db.license.findUnique({ where: { id } });
    if (!existing) return notFound("Licencia no encontrada");
    await db.license.delete({ where: { id } });
    await logActivity({
      entity: "license", entityId: id, entityLabel: existing.softwareName, action: "eliminado",
    });
    return ok({ deleted: true });
  } catch (e) {
    return serverError(e);
  }
}
