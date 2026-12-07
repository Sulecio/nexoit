// Nexo TI — Cronómetro en vivo del ticket (v4.9, RF-174) · GET/POST /api/tickets/[id]/timer
// GET  → estado del cronómetro DEL ticket (cualquier usuario corriendo):
//        {activo: {userId, userName, startedAt} | null, mio: boolean}.
// POST → {accion: "iniciar" | "detener"}:
//   iniciar: un solo cronómetro activo POR USUARIO en toda la app (409 si ya
//            corre en otro ticket); reutiliza la fila parada de este ticket.
//   detener: fija los minutos (1..1440), crea la TicketTimeEntry automática
//            ("Cronómetro"), incrementa Ticket.timeSpentMinutes denormalizado
//            y registra el TicketEvent "tiempo" — mismo patrón que POST
//            /api/tickets/[id]/time (RF-162).
import { NextRequest } from "next/server";
import { z } from "zod";
import { db, ok, bad, notFound, serverError } from "@/lib/nexoti/server";
import { requireStaff } from "@/lib/nexoti/auth";

const accionSchema = z.object({
  accion: z.enum(["iniciar", "detener"], { message: "accion debe ser 'iniciar' o 'detener'" }),
});

type Params = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, { params }: Params) {
  try {
    const guard = requireStaff(_req);
    if (guard instanceof Response) return guard;
    const { id } = await params;
    const ticket = await db.ticket.findUnique({ where: { id }, select: { id: true } });
    if (!ticket) return notFound("Ticket no encontrado");
    // Corriendo = stoppedAt null (cualquier usuario del ticket).
    const timer = await db.ticketTimer.findFirst({
      where: { ticketId: id, stoppedAt: null },
      include: { user: { select: { id: true, name: true } } },
      orderBy: { startedAt: "asc" },
    });
    return ok({
      activo: timer
        ? { userId: timer.userId, userName: timer.user.name, startedAt: timer.startedAt }
        : null,
      mio: timer ? timer.userId === guard.id : false,
    });
  } catch (e) {
    return serverError(e);
  }
}

export async function POST(req: NextRequest, { params }: Params) {
  try {
    const guard = requireStaff(req);
    if (guard instanceof Response) return guard;
    const { id } = await params;
    const parsed = accionSchema.safeParse(await req.json());
    if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Datos inválidos");
    const ticket = await db.ticket.findUnique({ where: { id }, select: { id: true } });
    if (!ticket) return notFound("Ticket no encontrado");

    if (parsed.data.accion === "iniciar") {
      // Un cronómetro activo POR USUARIO (en cualquier ticket): si corre en
      // otro ticket se indica cuál para que la UI ofrezca saltar a él.
      const mioCorriendo = await db.ticketTimer.findFirst({
        where: { userId: guard.id, stoppedAt: null },
        include: { ticket: { select: { code: true } } },
      });
      if (mioCorriendo && mioCorriendo.ticketId !== id) {
        return Response.json(
          {
            error: "cronometro_activo",
            ticket: mioCorriendo.ticket.code,
            message: `Ya tienes un cronómetro activo en ${mioCorriendo.ticket.code}`,
          },
          { status: 409 }
        );
      }
      if (mioCorriendo) {
        // mioCorriendo.ticketId === id: ya corre AQUÍ.
        return Response.json(
          { error: "cronometro_ya_activo", message: "El cronómetro de este ticket ya está activo" },
          { status: 409 }
        );
      }
      const ahora = new Date();
      // Reutiliza la fila (parada) de este ticket si existe; si no, la crea.
      const timer = await db.ticketTimer.upsert({
        where: { ticketId_userId: { ticketId: id, userId: guard.id } },
        update: { startedAt: ahora, stoppedAt: null, stoppedMinutes: null },
        create: { ticketId: id, userId: guard.id, startedAt: ahora },
      });
      return ok({ startedAt: timer.startedAt });
    }

    // --- detener ---
    const timer = await db.ticketTimer.findFirst({
      where: { ticketId: id, userId: guard.id, stoppedAt: null },
    });
    if (!timer) {
      return Response.json(
        { error: "sin_cronometro", message: "No tienes un cronómetro activo en este ticket" },
        { status: 404 }
      );
    }
    const ahora = new Date();
    const transcurridos = Math.ceil((ahora.getTime() - timer.startedAt.getTime()) / 60_000);
    const minutes = Math.max(1, Math.min(1440, transcurridos));
    const ticketActualizado = await db.$transaction(async (tx) => {
      await tx.ticketTimer.update({
        where: { id: timer.id },
        data: { stoppedAt: ahora, stoppedMinutes: minutes },
      });
      await tx.ticketTimeEntry.create({
        data: {
          ticketId: id,
          userId: guard.id,
          minutes,
          trabajo: "Cronómetro",
          fecha: ahora,
        },
      });
      return tx.ticket.update({
        where: { id },
        data: { timeSpentMinutes: { increment: minutes } },
        select: { timeSpentMinutes: true },
      });
    });
    // Mismo patrón que POST /time (RF-162): evento de historial "+Nm".
    await db.ticketEvent.create({
      data: {
        ticketId: id,
        type: "tiempo",
        toValue: `+${minutes}m (cronómetro)`,
        byUserId: guard.id,
      },
    });
    return ok({ minutes, total: ticketActualizado.timeSpentMinutes });
  } catch (e) {
    return serverError(e);
  }
}
