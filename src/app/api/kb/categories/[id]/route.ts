// Nexo TI — API de categoría KB individual · PATCH/DELETE /api/kb/categories/[id]
// DELETE se bloquea si la categoría tiene artículos (reasignar o vaciar primero)
import { NextRequest } from "next/server";
import { z } from "zod";
import { db, ok, bad, notFound, serverError, logActivity } from "@/lib/nexoti/server";
import { logAudit } from "@/lib/nexoti/audit";
import { getSessionFromRequest, requireAdmin } from "@/lib/nexoti/auth";

const updateSchema = z.object({
  name: z.string().min(3, "El nombre debe tener al menos 3 caracteres").max(80).optional(),
  description: z.string().max(280).nullish(),
  icon: z.string().max(40).nullish(),
  isPublic: z.boolean().optional(),
  sortOrder: z.number().int().optional(),
});

type Params = { params: Promise<{ id: string }> };

export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    const guard = requireAdmin(req);
    if (guard instanceof Response) return guard;
    const session = getSessionFromRequest(req);
    const { id } = await params;
    const parsed = updateSchema.safeParse(await req.json());
    if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Datos inválidos");
    const existing = await db.kbCategory.findUnique({ where: { id } });
    if (!existing) return notFound("Categoría no encontrada");
    const { description, icon, ...rest } = parsed.data;
    const cat = await db.kbCategory.update({
      where: { id },
      data: {
        ...rest,
        ...(description !== undefined ? { description: description || null } : {}),
        ...(icon !== undefined ? { icon: icon || null } : {}),
      },
      include: { _count: { select: { articles: true } } },
    });
    await logActivity({ entity: "kbCategory", entityId: id, entityLabel: cat.name, action: "actualizado" });
    logAudit({
      user: session?.name ?? "sistema",
      role: session?.role ?? "sistema",
      action: "actualizar",
      entity: "categoría KB",
      entityId: id,
      details: cat.name,
    });
    return ok(cat);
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
    const existing = await db.kbCategory.findUnique({
      where: { id },
      include: { _count: { select: { articles: true } } },
    });
    if (!existing) return notFound("Categoría no encontrada");
    if (existing._count.articles > 0) {
      return bad(
        `No puedes eliminar la categoría: tiene ${existing._count.articles} artículo(s). Reasigna o elimina sus artículos primero.`
      );
    }
    await db.kbCategory.delete({ where: { id } });
    await logActivity({ entity: "kbCategory", entityId: id, entityLabel: existing.name, action: "eliminado" });
    logAudit({
      user: session?.name ?? "sistema",
      role: session?.role ?? "sistema",
      action: "eliminar",
      entity: "categoría KB",
      entityId: id,
      details: existing.name,
    });
    return ok({ deleted: true });
  } catch (e) {
    return serverError(e);
  }
}
