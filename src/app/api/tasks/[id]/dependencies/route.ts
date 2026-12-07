// Nexo TI — API de dependencias entre tareas · POST/DELETE /api/tasks/[id]/dependencies
// (v4.2, RF-81) Personal TI (admin|agente). La task de la URL es la SUCESORA.
// POST: { predecessorId, type (FS|SS|FF|SF, default FS), lagDays (-365..365) }.
//   Validaciones: existencia (404) · no a sí misma (400) · mismo proyecto (400)
//   · no duplicada (409) · anti-ciclo simulando el grafo completo (409 + cycleEdges).
// DELETE: ?depId= — la dependencia debe existir y ser saliente de esta task (404).
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { db, ok, bad, notFound, serverError, logActivity } from "@/lib/nexoti/server";
import { checkDependencyCycle, requireStaff } from "@/lib/nexoti/gantt-server";
import { DEP_TYPES } from "@/lib/nexoti/constants";

const createSchema = z.object({
  predecessorId: z.string().min(1, "Indica la tarea predecesora"),
  type: z.enum(DEP_TYPES).default("FS"),
  lagDays: z.number().int().min(-365, "El lag no puede ser menor a -365 días").max(365, "El lag no puede exceder 365 días").default(0),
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
    const parsed = createSchema.safeParse(body);
    if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Datos inválidos");
    const { predecessorId, type, lagDays } = parsed.data;

    // 1. la tarea sucesora existe
    const task = await db.task.findUnique({
      where: { id },
      select: { id: true, title: true, projectId: true },
    });
    if (!task) return notFound("Tarea no encontrada");

    // 2. la predecesora existe
    const predecessor = await db.task.findUnique({
      where: { id: predecessorId },
      select: { id: true, title: true, projectId: true },
    });
    if (!predecessor) return notFound("Tarea predecesora no encontrada");

    // 3. una tarea no puede depender de sí misma
    if (predecessorId === id) return bad("Una tarea no puede depender de sí misma");

    // 4. solo entre tareas del mismo proyecto (ambas con projectId no-null e igual)
    if (
      task.projectId == null ||
      predecessor.projectId == null ||
      task.projectId !== predecessor.projectId
    ) {
      return bad("Las dependencias solo entre tareas del mismo proyecto");
    }

    // 5. no duplicada (única por [predecessorId, successorId, type])
    const dup = await db.taskDependency.findFirst({
      where: { predecessorId, successorId: id, type },
      select: { id: true },
    });
    if (dup) return NextResponse.json({ error: "La dependencia ya existe" }, { status: 409 });

    // 6. anti-ciclo: simular la candidata sobre el grafo completo del proyecto
    const cycle = await checkDependencyCycle(task.projectId, {
      predecessorId,
      successorId: id,
      type,
      lagDays,
    });
    if (cycle.hasCycle) {
      return NextResponse.json(
        { error: "La dependencia crearía un ciclo en el cronograma", cycleEdges: cycle.cycleEdges },
        { status: 409 },
      );
    }

    // 7. persistir (+ carrera sobre el @@unique → 409)
    try {
      const dep = await db.taskDependency.create({
        data: { predecessorId, successorId: id, type, lagDays, projectId: task.projectId },
      });
      await logActivity({
        entity: "task",
        entityId: id,
        entityLabel: task.title,
        action: "dependencia_creada",
        details: { predecessorId, predecessorTitle: predecessor.title, type, lagDays },
        byUserId: guard.session.id,
      });
      return ok(dep, 201);
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
        return NextResponse.json({ error: "La dependencia ya existe" }, { status: 409 });
      }
      throw e;
    }
  } catch (e) {
    return serverError(e);
  }
}

export async function DELETE(req: NextRequest, { params }: Params) {
  try {
    const guard = requireStaff(req);
    if ("response" in guard) return guard.response;

    const { id } = await params;
    const depId = req.nextUrl.searchParams.get("depId");
    if (!depId) return bad("Falta el parámetro depId");

    const task = await db.task.findUnique({
      where: { id },
      select: { id: true, title: true },
    });
    if (!task) return notFound("Tarea no encontrada");

    const dep = await db.taskDependency.findUnique({ where: { id: depId } });
    if (!dep || dep.successorId !== id) {
      return notFound("Dependencia no encontrada en esta tarea");
    }

    await db.taskDependency.delete({ where: { id: depId } });
    await logActivity({
      entity: "task",
      entityId: id,
      entityLabel: task.title,
      action: "dependencia_eliminada",
      details: { predecessorId: dep.predecessorId, type: dep.type, lagDays: dep.lagDays },
      byUserId: guard.session.id,
    });
    return ok({ deleted: true });
  } catch (e) {
    return serverError(e);
  }
}
