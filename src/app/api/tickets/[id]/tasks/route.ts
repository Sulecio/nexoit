// Nexo TI — API de tareas de ticket · GET/POST /api/tickets/[id]/tasks
import { NextRequest } from "next/server";
import { z } from "zod";
import { db, ok, bad, notFound, serverError } from "@/lib/nexoti/server";
import { requireStaff } from "@/lib/nexoti/auth";

const createSchema = z.object({
  title: z.string().min(3, "La tarea debe tener al menos 3 caracteres").max(200),
  dueAt: z.string().nullish(),
  sortOrder: z.number().int().default(0),
});

type Params = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, { params }: Params) {
  try {
    const guard = requireStaff(_req);
    if (guard instanceof Response) return guard;
    const { id } = await params;
    const ticket = await db.ticket.findUnique({ where: { id }, select: { id: true } });
    if (!ticket) return notFound("Ticket no encontrado");
    const tasks = await db.ticketTask.findMany({
      where: { ticketId: id },
      orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
    });
    return ok({ data: tasks, total: tasks.length });
  } catch (e) {
    return serverError(e);
  }
}

export async function POST(req: NextRequest, { params }: Params) {
  try {
    const guard = requireStaff(req);
    if (guard instanceof Response) return guard;
    const { id } = await params;
    const parsed = createSchema.safeParse(await req.json());
    if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Datos inválidos");
    const ticket = await db.ticket.findUnique({ where: { id }, select: { id: true } });
    if (!ticket) return notFound("Ticket no encontrado");
    const dueAt = parsed.data.dueAt ? new Date(parsed.data.dueAt) : null;
    const task = await db.ticketTask.create({
      data: {
        ticketId: id,
        title: parsed.data.title,
        dueAt: isNaN(dueAt?.getTime() ?? NaN) ? null : dueAt,
        sortOrder: parsed.data.sortOrder,
      },
    });
    await db.ticketEvent.create({
      data: { ticketId: id, type: "tarea", toValue: `Agregada: ${task.title.slice(0, 100)}` },
    });
    return ok(task, 201);
  } catch (e) {
    return serverError(e);
  }
}
