// Nexo TI — API de proveedor individual · GET/PATCH/DELETE /api/suppliers/[id]
import { NextRequest } from "next/server";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { requireAdmin } from "@/lib/nexoti/auth";
import {
  db, ok, bad, notFound, serverError, logActivity,
} from "@/lib/nexoti/server";

const SUPPLIER_TYPE_VALUES = ["hardware", "software", "internet", "servicios"] as const;

const updateSchema = z.object({
  name: z.string().min(2, "El nombre debe tener al menos 2 caracteres").max(120).optional(),
  type: z.enum(SUPPLIER_TYPE_VALUES, { message: "Tipo de proveedor no válido" }).optional(),
  contactName: z.string().max(120).nullish(),
  email: z.string().max(160).nullish(),
  phone: z.string().max(40).nullish(),
  notes: z.string().max(2000).nullish(),
  active: z.boolean().optional(),
});

type Params = { params: Promise<{ id: string }> };

const detailInclude = {
  _count: { select: { contracts: true, licenses: true, infraItems: true } },
} as const;

export async function GET(_req: NextRequest, { params }: Params) {
  try {
    const { id } = await params;
    const supplier = await db.supplier.findUnique({
      where: { id },
      include: detailInclude,
    });
    if (!supplier) return notFound("Proveedor no encontrado");
    return ok(supplier);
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

    const existing = await db.supplier.findUnique({ where: { id } });
    if (!existing) return notFound("Proveedor no encontrado");

    const { contactName, email, phone, notes, ...rest } = parsed.data;

    // Solo se actualizan los campos presentes en el body:
    // undefined = no tocar · null/"" = limpiar el valor
    const data: Prisma.SupplierUncheckedUpdateInput = { ...rest };
    if (parsed.data.contactName !== undefined) data.contactName = contactName ?? null;
    if (parsed.data.email !== undefined) data.email = email ?? null;
    if (parsed.data.phone !== undefined) data.phone = phone ?? null;
    if (parsed.data.notes !== undefined) data.notes = notes ?? null;

    const supplier = await db.supplier.update({
      where: { id },
      data,
      include: detailInclude,
    });
    await logActivity({
      entity: "supplier", entityId: id, entityLabel: supplier.name,
      action: "actualizado", details: parsed.data,
    });
    return ok(supplier);
  } catch (e) {
    return serverError(e);
  }
}

export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    const guard = requireAdmin(_req);
    if (guard instanceof Response) return guard;
    const { id } = await params;
    const existing = await db.supplier.findUnique({ where: { id } });
    if (!existing) return notFound("Proveedor no encontrado");
    await db.supplier.delete({ where: { id } });
    await logActivity({
      entity: "supplier", entityId: id, entityLabel: existing.name, action: "eliminado",
    });
    return ok({ deleted: true });
  } catch (e) {
    return serverError(e);
  }
}
