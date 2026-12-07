// Nexo TI — API de registro de tiempo de ticket · GET/POST /api/tickets/[id]/time
// v4.8 (RF-162): el personal TI registra el tiempo trabajado (1..1440 min por
// entrada) con descripción opcional; el total viaja denormalizado en
// Ticket.timeSpentMinutes (incremento al crear, recálculo al borrar).
import { NextRequest } from "next/server";
import { z } from "zod";
import { db, ok, bad, notFound, forbidden, serverError } from "@/lib/nexoti/server";
import { requireStaff, isAdmin } from "@/lib/nexoti/auth";

const createSchema = z.object({
  minutes: z
    .number()
    .int("Los minutos deben ser un número entero")
    .min(1, "Los minutos deben ser al menos 1")
    .max(1440, "Máximo 1440 minutos (24 h) por registro"),
  trabajo: z.string().max(500).nullish(),
  // Solo admin: registra el tiempo a nombre de otro usuario
  userId: z.string().nullish(),
});

type Params = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, { params }: Params) {
  try {
    const guard = requireStaff(_req);
    if (guard instanceof Response) return guard;
    const { id } = await params;
    const ticket = await db.ticket.findUnique({
      where: { id },
      select: { id: true, timeSpentMinutes: true },
    });
    if (!ticket) return notFound("Ticket no encontrado");
    const entries = await db.ticketTimeEntry.findMany({
      where: { ticketId: id },
      include: { user: { select: { id: true, name: true } } },
      orderBy: { createdAt: "desc" },
    });
    return ok({ data: entries, total: ticket.timeSpentMinutes });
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
    const { minutes, trabajo, userId } = parsed.data;
    // Registrar a nombre de otro usuario es privilegio de administrador
    if (userId) {
      if (!isAdmin(guard)) {
        return forbidden("Solo un administrador puede registrar tiempo a nombre de otro usuario");
      }
      const target = await db.user.findUnique({ where: { id: userId }, select: { id: true } });
      if (!target) return bad("El usuario indicado no existe");
    }
    const entry = await db.ticketTimeEntry.create({
      data: {
        ticketId: id,
        userId: userId ?? guard.id,
        minutes,
        trabajo: trabajo || null,
        fecha: new Date(),
      },
      include: { user: { select: { id: true, name: true } } },
    });
    await db.ticket.update({
      where: { id },
      data: { timeSpentMinutes: { increment: minutes } },
    });
    await db.ticketEvent.create({
      data: {
        ticketId: id,
        type: "tiempo",
        toValue: `+${minutes}m${trabajo ? `: ${trabajo.slice(0, 80)}` : ""}`,
        byUserId: guard.id,
      },
    });
    return ok(entry, 201);
  } catch (e) {
    return serverError(e);
  }
}
