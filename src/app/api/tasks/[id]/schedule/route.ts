// Nexo TI — API de reprogramación de tarea · POST /api/tasks/[id]/schedule
// (v4.3, F7) Edición por arrastre del Gantt con recálculo transaccional y undo.
//
// Un SOLO endpoint aplica el cambio y devuelve el cronograma recalculado
// (mismo contrato que GET /api/projects/[id]/gantt): el server es la fuente
// única de verdad y la UI se ajusta a la posición REAL que devuelve el CPM.
//
// Body (zod, al menos uno):
//   { startDate?: string }      — MOVER la barra.
//   { durationDays?: number }   — REDIMENSIONAR la barra (días laborables).
//
// DECISIÓN DE DISEÑO (doc F7) — mover = anclar:
//   arrastrar horizontalmente una barra se traduce a
//   constraintType "no_iniciar_antes" + constraintDate = nueva fecha de inicio.
//   Siempre se setea el constraint al valor dado (comportamiento predecible y
//   reversible con undo): si el CPM ya empuja la tarea más tarde por sus
//   predecesoras, el recálculo devuelve la posición real y la UI se ajusta.
//
// Redimensionar cambia durationValue en la UNIDAD ACTUAL de la tarea
// (inversa de durationToDays: horas→días·8, semanas→días/5, días→días).
//
// La respuesta incluye `previous` (snapshot de constraintType/constraintDate/
// durationValue/durationUnit) para que el toast de éxito ofrezca «Deshacer»
// vía PATCH /api/tasks/[id] con ese snapshot.
//
// Personal TI (admin|agente); solicitante → 403; sin sesión → 401.
import { NextRequest } from "next/server";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { db, ok, bad, notFound, serverError, logActivity } from "@/lib/nexoti/server";
import {
  buildGanttData,
  dateToIsoDate,
  isoDateToDate,
  recalcProjectProgress,
  requireStaff,
} from "@/lib/nexoti/gantt-server";

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const scheduleSchema = z
  .object({
    startDate: z
      .string()
      .regex(ISO_DATE_RE, "startDate debe ser una fecha ISO YYYY-MM-DD")
      .optional(),
    durationDays: z
      .number()
      .int("durationDays debe ser un entero de días laborables")
      .min(0, "La duración no puede ser negativa")
      .max(3650, "La duración no puede exceder 3650 días")
      .optional(),
  })
  .refine((v) => v.startDate !== undefined || v.durationDays !== undefined, {
    message: "Indica startDate (mover) o durationDays (redimensionar)",
  });

type Params = { params: Promise<{ id: string }> };

export async function POST(req: NextRequest, { params }: Params) {
  try {
    const guard = requireStaff(req);
    if ("response" in guard) return guard.response;

    const { id } = await params;
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return bad("Solicitud inválida: se esperaba JSON");
    }
    const parsed = scheduleSchema.safeParse(body);
    if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Datos inválidos");
    const { startDate, durationDays } = parsed.data;

    // startDate debe ser una fecha de calendario real (no solo formato)
    if (startDate !== undefined) {
      const d = isoDateToDate(startDate);
      if (Number.isNaN(d.getTime())) return bad("startDate no es una fecha válida");
    }

    const task = await db.task.findUnique({
      where: { id },
      select: {
        id: true,
        title: true,
        projectId: true,
        isMilestone: true,
        durationValue: true,
        durationUnit: true,
        constraintType: true,
        constraintDate: true,
      },
    });
    if (!task) return notFound("Tarea no encontrada");
    if (task.projectId == null) {
      return Response.json({ error: "La tarea no pertenece a un proyecto" }, { status: 409 });
    }
    if (task.isMilestone && durationDays != null && durationDays > 0) {
      return bad("Los hitos no tienen duración");
    }

    // snapshot previo para el «Deshacer» del toast (v4.3 F7)
    const previous = {
      constraintType: task.constraintType,
      constraintDate: dateToIsoDate(task.constraintDate),
      durationValue: task.durationValue,
      durationUnit: task.durationUnit,
    };

    const data: Prisma.TaskUncheckedUpdateInput = {};
    if (startDate !== undefined) {
      // MOVER = ANCLAR con «no iniciar antes de» la nueva fecha de inicio.
      // El CPM respeta el piso (es ≥ offset) pero las predecesoras pueden
      // empujarla más tarde; la posición real la devuelve el recálculo.
      data.constraintType = "no_iniciar_antes";
      data.constraintDate = isoDateToDate(startDate);
    }
    if (durationDays !== undefined) {
      // días laborables → magnitud en la unidad actual de la tarea
      // (inversa de durationToDays: horas ÷8, semanas ×5)
      const unit = task.durationUnit ?? "dias";
      if (unit === "horas") {
        data.durationValue = durationDays * 8;
      } else if (unit === "semanas") {
        data.durationValue = Math.round((durationDays / 5) * 1e6) / 1e6;
      } else {
        data.durationValue = durationDays;
        data.durationUnit = "dias";
      }
    }

    // aplica el cambio (transacción) y recalcula progreso + cronograma
    await db.$transaction((tx) => tx.task.update({ where: { id }, data }));
    await recalcProjectProgress(task.projectId);
    const gantt = await buildGanttData(task.projectId);
    if (!gantt) return serverError(new Error("El proyecto de la tarea no existe"));

    await logActivity({
      entity: "task",
      entityId: id,
      entityLabel: task.title,
      action: "reprogramado",
      details: { startDate: startDate ?? null, durationDays: durationDays ?? null, previous },
      byUserId: guard.session.id,
    });

    return ok({ previous, gantt });
  } catch (e) {
    return serverError(e);
  }
}
