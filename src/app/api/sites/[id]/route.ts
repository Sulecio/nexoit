// Nexo TI — API sede individual · PATCH /api/sites/[id] · DELETE /api/sites/[id]
import { NextRequest } from "next/server";
import { z } from "zod";
import { db, ok, bad, notFound, serverError, logActivity } from "@/lib/nexoti/server";
import { requireAdmin } from "@/lib/nexoti/auth";

const updateSchema = z.object({
  code: z.string().min(1).max(10).optional(),
  name: z.string().min(2).max(80).optional(),
  type: z.enum(["oficina_central", "planta", "sucursal", "showroom"]).optional(),
  address: z.string().max(200).nullish(),
  city: z.string().max(80).nullish(),
  active: z.boolean().optional(),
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
    const existing = await db.site.findUnique({ where: { id } });
    if (!existing) return notFound("Sede no encontrada");
    const site = await db.site.update({ where: { id }, data: parsed.data });
    await logActivity({ entity: "site", entityId: id, entityLabel: site.name, action: "actualizado", details: parsed.data });
    return ok(site);
  } catch (e) {
    return serverError(e);
  }
}

export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    const guard = requireAdmin(_req);
    if (guard instanceof Response) return guard;
    const { id } = await params;
    const existing = await db.site.findUnique({ where: { id } });
    if (!existing) return notFound("Sede no encontrada");
    await db.site.delete({ where: { id } });
    await logActivity({ entity: "site", entityId: id, entityLabel: existing.name, action: "eliminado" });
    return ok({ deleted: true });
  } catch (e) {
    return serverError(e);
  }
}
