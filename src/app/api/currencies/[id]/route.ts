// Nexo TI — API de moneda individual · PATCH/DELETE /api/currencies/[id]
// PATCH   → editar nombre/símbolo/tasa, activar/desactivar, marcar predeterminada
// DELETE  → eliminar si no está en uso ni es la predeterminada
import { NextRequest } from "next/server";
import { z } from "zod";
import { db, ok, bad, notFound, serverError, logActivity } from "@/lib/nexoti/server";
import { logAudit } from "@/lib/nexoti/audit";
import { getSessionFromRequest, requireAdmin } from "@/lib/nexoti/auth";

const updateSchema = z.object({
  name: z.string().min(2).max(60).optional(),
  symbol: z.string().min(1).max(8).optional(),
  rate: z.number().positive().optional(),
  decimals: z.number().int().min(0).max(4).optional(),
  active: z.boolean().optional(),
  isDefault: z.boolean().optional(),
});

async function usageOf(code: string): Promise<number> {
  const [a, c, l] = await Promise.all([
    db.asset.count({ where: { currency: code } }),
    db.contract.count({ where: { currency: code } }),
    db.license.count({ where: { currency: code } }),
  ]);
  return a + c + l;
}

type Params = { params: Promise<{ id: string }> };

export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    const guard = requireAdmin(req);
    if (guard instanceof Response) return guard;
    const session = getSessionFromRequest(req);
    const { id } = await params;
    const body = await req.json();
    const parsed = updateSchema.safeParse(body);
    if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Datos inválidos");
    const existing = await db.currency.findUnique({ where: { id } });
    if (!existing) return notFound("Moneda no encontrada");

    const d = parsed.data;

    // Desactivar la predeterminada no está permitido (debe designarse otra antes)
    if (d.active === false && existing.isDefault) {
      return bad("No puedes desactivar la moneda predeterminada. Primero designa otra como predeterminada.");
    }
    // Quitar el valor predeterminado tampoco: se cambia designando otra
    if (d.isDefault === true) {
      await db.currency.updateMany({ where: { isDefault: true }, data: { isDefault: false } });
    }
    const currency = await db.currency.update({ where: { id }, data: d });
    await logActivity({
      entity: "currency",
      entityId: id,
      entityLabel: `${currency.code} · ${currency.name}`,
      action: "actualizado",
      details: d,
    });
    logAudit({
      user: session?.name ?? "sistema",
      role: session?.role ?? "sistema",
      action: "actualizar",
      entity: "moneda",
      entityId: currency.code,
      details: `${currency.code} · ${currency.name}`,
    });
    return ok(currency);
  } catch (e) {
    return serverError(e);
  }
}

export async function DELETE(req: NextRequest, { params }: Params) {
  try {
    const guard = requireAdmin(req);
    if (guard instanceof Response) return guard;
    const session = getSessionFromRequest(req);
    const { id } = await params;
    const existing = await db.currency.findUnique({ where: { id } });
    if (!existing) return notFound("Moneda no encontrada");
    if (existing.isDefault) return bad("No puedes eliminar la moneda predeterminada");
    const usage = await usageOf(existing.code);
    if (usage > 0) {
      return bad(
        `No puedes eliminar ${existing.code}: hay ${usage} registro(s) que la usan (activos, contratos o licencias). Desactívala si quieres retirarla de los formularios.`
      );
    }
    await db.currency.delete({ where: { id } });
    await logActivity({
      entity: "currency",
      entityId: id,
      entityLabel: existing.code,
      action: "eliminado",
    });
    logAudit({
      user: session?.name ?? "sistema",
      role: session?.role ?? "sistema",
      action: "eliminar",
      entity: "moneda",
      entityId: existing.code,
      details: existing.code,
    });
    return ok({ deleted: true });
  } catch (e) {
    return serverError(e);
  }
}
