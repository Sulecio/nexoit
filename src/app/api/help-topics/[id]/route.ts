// Nexo TI — API de tema de ayuda individual · PATCH/DELETE /api/help-topics/[id]
import { NextRequest } from "next/server";
import { z } from "zod";
import { db, ok, bad, notFound, serverError, logActivity } from "@/lib/nexoti/server";
import { formFieldSchema } from "../route-helper";
import { requireAdmin } from "@/lib/nexoti/auth";

const updateSchema = z.object({
  name: z.string().min(3).max(80).optional(),
  description: z.string().max(280).nullish(),
  active: z.boolean().optional(),
  isPublic: z.boolean().optional(),
  departmentId: z.string().nullish(),
  priority: z.enum(["critica", "alta", "media", "baja"]).optional(),
  slaPlanId: z.string().nullish(),
  autoRespond: z.boolean().optional(),
  sortOrder: z.number().int().optional(),
  formFields: z.array(formFieldSchema).max(12).nullish(),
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
    const existing = await db.helpTopic.findUnique({ where: { id } });
    if (!existing) return notFound("Tema de ayuda no encontrado");
    const { formFields, departmentId, slaPlanId, description, ...rest } = parsed.data;
    const data: Record<string, unknown> = { ...rest };
    if (description !== undefined) data.description = description || null;
    if (departmentId !== undefined) data.departmentId = departmentId || null;
    if (slaPlanId !== undefined) data.slaPlanId = slaPlanId || null;
    if (formFields !== undefined) data.formFields = formFields && formFields.length > 0 ? JSON.stringify(formFields) : null;
    const topic = await db.helpTopic.update({
      where: { id },
      data,
      include: { slaPlan: { select: { id: true, name: true, graceHours: true } }, _count: { select: { tickets: true } } },
    });
    await logActivity({ entity: "helpTopic", entityId: id, entityLabel: topic.name, action: "actualizado", details: parsed.data });
    return ok(topic);
  } catch (e) {
    return serverError(e);
  }
}

export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    const guard = requireAdmin(_req);
    if (guard instanceof Response) return guard;
    const { id } = await params;
    const existing = await db.helpTopic.findUnique({ where: { id }, include: { _count: { select: { tickets: true } } } });
    if (!existing) return notFound("Tema de ayuda no encontrado");
    if (existing._count.tickets > 0) {
      // Hay tickets vinculados: solo desactivar para no romper el historial
      await db.helpTopic.update({ where: { id }, data: { active: false, isPublic: false } });
      return ok({ deleted: false, deactivated: true, reason: `El tema tiene ${existing._count.tickets} ticket(s); se desactivó para preservar el historial.` });
    }
    await db.helpTopic.delete({ where: { id } });
    await logActivity({ entity: "helpTopic", entityId: id, entityLabel: existing.name, action: "eliminado" });
    return ok({ deleted: true });
  } catch (e) {
    return serverError(e);
  }
}
