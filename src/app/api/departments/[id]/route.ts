// Nexo TI — API departamento individual · PATCH/DELETE /api/departments/[id]
import { NextRequest } from "next/server";
import { z } from "zod";
import { db, ok, bad, notFound, serverError, logActivity } from "@/lib/nexoti/server";
import { requireAdmin } from "@/lib/nexoti/auth";

const updateSchema = z.object({
  name: z.string().min(2).max(80).optional(),
  siteId: z.string().nullish(),
  manager: z.string().max(80).nullish(),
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
    const existing = await db.department.findUnique({ where: { id } });
    if (!existing) return notFound("Departamento no encontrado");
    const { siteId, ...rest } = parsed.data;
    const dept = await db.department.update({ where: { id }, data: { ...rest, siteId: siteId ?? null } });
    await logActivity({ entity: "department", entityId: id, entityLabel: dept.name, action: "actualizado", details: parsed.data });
    return ok(dept);
  } catch (e) {
    return serverError(e);
  }
}

export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    const guard = requireAdmin(_req);
    if (guard instanceof Response) return guard;
    const { id } = await params;
    const existing = await db.department.findUnique({ where: { id } });
    if (!existing) return notFound("Departamento no encontrado");
    await db.department.delete({ where: { id } });
    await logActivity({ entity: "department", entityId: id, entityLabel: existing.name, action: "eliminado" });
    return ok({ deleted: true });
  } catch (e) {
    return serverError(e);
  }
}
