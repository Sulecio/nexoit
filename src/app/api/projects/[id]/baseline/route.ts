// Nexo TI — API de línea base del cronograma · POST/PATCH /api/projects/[id]/baseline
// (v4.2, RF-81) Personal TI (admin|agente).
// POST: recalcula el CPM (ignora la baseline previa) y congela en una transacción
//       baselineStart/baselineFinish de cada tarea + project.baselineLockedAt.
// PATCH: re-baseline con motivo obligatorio (1..500) registrado en el log.
// 409 si el grafo tiene ciclos (no se congela un cronograma roto) · 400 sin tareas.
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db, ok, bad, notFound, serverError, logActivity } from "@/lib/nexoti/server";
import { buildGanttData, requireStaff, isoDateToDate } from "@/lib/nexoti/gantt-server";

const rebaselineSchema = z.object({
  reason: z
    .string()
    .trim()
    .min(1, "El motivo del re-planeo es obligatorio")
    .max(500, "El motivo no puede exceder 500 caracteres"),
});

type Params = { params: Promise<{ id: string }> };

/** Congela la línea base a partir del CPM recalculado. */
async function applyBaseline(
  projectId: string,
  byUserId: string | null,
  reason?: string,
): Promise<Response> {
  const gantt = await buildGanttData(projectId);
  if (!gantt) return notFound("Proyecto no encontrado");
  if (gantt.tasks.length === 0) {
    return bad("El proyecto no tiene tareas: no hay cronograma que congelar");
  }
  if (gantt.summary.hasCycle) {
    return NextResponse.json(
      {
        error: "El cronograma tiene un ciclo de dependencias: resuélvelo antes de congelar la línea base",
        cycleEdges: gantt.summary.cycleEdges,
      },
      { status: 409 },
    );
  }

  const lockedAt = new Date();
  await db.$transaction([
    // por cada tarea: baselineStart = fecha(es) · baselineFinish = fecha(ef−1)
    // (hitos: startDate === endDate, el rombo vive en su día)
    ...gantt.tasks.map((t) =>
      db.task.update({
        where: { id: t.id },
        data: {
          baselineStart: t.startDate ? isoDateToDate(t.startDate) : null,
          baselineFinish: t.endDate ? isoDateToDate(t.endDate) : null,
        },
      }),
    ),
    db.project.update({ where: { id: projectId }, data: { baselineLockedAt: lockedAt } }),
  ]);

  await logActivity({
    entity: "project",
    entityId: projectId,
    entityLabel: gantt.project.code,
    action: reason ? "rebaseline" : "baseline",
    details: { reason: reason ?? null, tasks: gantt.tasks.length, lockedAt: lockedAt.toISOString() },
    byUserId,
  });
  return ok({ lockedAt: lockedAt.toISOString(), tasks: gantt.tasks.length });
}

export async function POST(req: NextRequest, { params }: Params) {
  try {
    const guard = requireStaff(req);
    if ("response" in guard) return guard.response;

    const { id } = await params;
    return await applyBaseline(id, guard.session.id);
  } catch (e) {
    return serverError(e);
  }
}

export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    const guard = requireStaff(req);
    if ("response" in guard) return guard.response;

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return bad("Solicitud inválida: se esperaba JSON");
    }
    const parsed = rebaselineSchema.safeParse(body);
    if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Datos inválidos");

    const { id } = await params;
    return await applyBaseline(id, guard.session.id, parsed.data.reason);
  } catch (e) {
    return serverError(e);
  }
}
