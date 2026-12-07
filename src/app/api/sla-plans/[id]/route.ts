// Nexo TI — API de plan SLA individual · PATCH/DELETE /api/sla-plans/[id]
import { NextRequest } from "next/server";
import { z } from "zod";
import { db, ok, bad, notFound, serverError, logActivity } from "@/lib/nexoti/server";
import { requireAdmin } from "@/lib/nexoti/auth";

const updateSchema = z.object({
  name: z.string().min(3).max(80).optional(),
  description: z.string().max(280).nullish(),
  graceHours: z.number().int().min(1).max(8760).optional(),
  escalate: z.boolean().optional(),
  active: z.boolean().optional(),
  sortOrder: z.number().int().optional(),
  schedule: z
    .object({
      timezone: z.string().default("America/Guatemala"),
      days: z.array(z.number().int().min(0).max(6)).min(1, "Selecciona al menos un día"),
      start: z.string().regex(/^\d{2}:\d{2}$/, "Hora de inicio inválida (HH:MM)"),
      end: z.string().regex(/^\d{2}:\d{2}$/, "Hora de fin inválida (HH:MM)"),
      holidays: z.array(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)).default([]),
    })
    .nullish(),
});

type Params = { params: Promise<{ id: string }> };

export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    const guard = requireAdmin(req);
    if (guard instanceof Response) return guard;
    const { id } = await params;
    const parsed = updateSchema.safeParse(await req.json());
    if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Datos inválidos");
    const existing = await db.slaPlan.findUnique({ where: { id } });
    if (!existing) return notFound("Plan SLA no encontrado");
    const { description, schedule, ...rest } = parsed.data;
    const plan = await db.slaPlan.update({
      where: { id },
      data: {
        ...rest,
        ...(description !== undefined ? { description: description || null } : {}),
        ...(schedule !== undefined ? { schedule: schedule ? JSON.stringify(schedule) : null } : {}),
      },
      include: { _count: { select: { helpTopics: true } } },
    });
    await logActivity({ entity: "slaPlan", entityId: id, entityLabel: plan.name, action: "actualizado" });
    return ok(plan);
  } catch (e) {
    return serverError(e);
  }
}

export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    const guard = requireAdmin(_req);
    if (guard instanceof Response) return guard;
    const { id } = await params;
    const existing = await db.slaPlan.findUnique({
      where: { id },
      include: { _count: { select: { helpTopics: true } } },
    });
    if (!existing) return notFound("Plan SLA no encontrado");
    if (existing._count.helpTopics > 0) {
      return bad(`No puedes eliminar el plan: ${existing._count.helpTopics} tema(s) de ayuda lo usan. Desasócialos primero o desactiva el plan.`);
    }
    await db.slaPlan.delete({ where: { id } });
    await logActivity({ entity: "slaPlan", entityId: id, entityLabel: existing.name, action: "eliminado" });
    return ok({ deleted: true });
  } catch (e) {
    return serverError(e);
  }
}
