// Nexo TI — API de tarea de ticket individual · PATCH/DELETE /api/tickets/[id]/tasks/[taskId]
import { NextRequest } from "next/server";
import { z } from "zod";
import { db, ok, bad, notFound, serverError } from "@/lib/nexoti/server";
import { requireStaff } from "@/lib/nexoti/auth";

const updateSchema = z.object({
  title: z.string().min(3).max(200).optional(),
  done: z.boolean().optional(),
  dueAt: z.string().nullish(),
});

type Params = { params: Promise<{ id: string; taskId: string }> };

export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    const guard = requireStaff(req);
    if (guard instanceof Response) return guard;
    const { id, taskId } = await params;
    const parsed = updateSchema.safeParse(await req.json());
    if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Datos inválidos");
    const existing = await db.ticketTask.findUnique({ where: { id: taskId } });
    if (!existing || existing.ticketId !== id) return notFound("Tarea no encontrada");
    const { dueAt, ...rest } = parsed.data;
    const data: Record<string, unknown> = { ...rest };
    if (dueAt !== undefined) data.dueAt = dueAt ? new Date(dueAt) : null;
    if (parsed.data.done !== undefined) data.doneAt = parsed.data.done ? new Date() : null;
    const task = await db.ticketTask.update({ where: { id: taskId }, data });
    if (parsed.data.done !== undefined && parsed.data.done !== existing.done) {
      await db.ticketEvent.create({
        data: {
          ticketId: id,
          type: "tarea",
          toValue: `${parsed.data.done ? "Completada" : "Reabierta"}: ${task.title.slice(0, 100)}`,
        },
      });
    }
    return ok(task);
  } catch (e) {
    return serverError(e);
  }
}

export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    const guard = requireStaff(_req);
    if (guard instanceof Response) return guard;
    const { id, taskId } = await params;
    const existing = await db.ticketTask.findUnique({ where: { id: taskId } });
    if (!existing || existing.ticketId !== id) return notFound("Tarea no encontrada");
    await db.ticketTask.delete({ where: { id: taskId } });
    await db.ticketEvent.create({
      data: { ticketId: id, type: "tarea", toValue: `Eliminada: ${existing.title.slice(0, 100)}` },
    });
    return ok({ deleted: true });
  } catch (e) {
    return serverError(e);
  }
}
