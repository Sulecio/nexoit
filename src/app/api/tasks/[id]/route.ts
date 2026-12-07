// Nexo TI — API de tarea individual · PATCH/DELETE /api/tasks/[id]
// (v4.2, RF-81) PATCH ampliado con campos de planificación: duración
// (value+unit), actualStart, progressPct, isMilestone, WBS parentId (con
// validación de jerarquía: existe, mismo proyecto, no autoreferencia, no
// descendiente) y restricciones de calendario. Hooks: status→en_progreso fija
// actualStart si sigue null; status→hecha sube progressPct a 100; y recálculo
// del progreso ponderado del proyecto (recalcProjectProgress).
// (v4.3, RF-84/85) PATCH acepta además PERT {optimistic,mostLikely,pessimistic}
// (validado contra los valores vigentes o ≤ m ≤ p) y budgetCost/actualCost.
import { NextRequest } from "next/server";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import {
  db, ok, bad, notFound, serverError, logActivity, parseDate,
} from "@/lib/nexoti/server";
import { recalcProjectProgress } from "@/lib/nexoti/gantt-server";
import { requireStaff } from "@/lib/nexoti/auth";

const TASK_TYPE_VALUES = [
  "tarea", "mantenimiento_preventivo", "respaldo",
  "prueba_restauracion", "parcheo", "revision_seguridad",
] as const;
const TASK_STATUS_VALUES = [
  "pendiente", "en_progreso", "hecha", "bloqueada", "cancelada",
] as const;
const PRIORITY_VALUES = ["critica", "alta", "media", "baja"] as const;
const RECURRENCE_VALUES = [
  "unica", "diaria", "semanal", "mensual", "trimestral", "semestral", "anual",
] as const;
const DURATION_UNIT_VALUES = ["horas", "dias", "semanas"] as const;
const CONSTRAINT_TYPE_VALUES = [
  "asap", "alap", "no_iniciar_antes", "no_terminar_despues",
] as const;

/** v4.3 PERT: o ≤ m ≤ p; los null del body se resuelven contra los vigentes. */
const pertSchema = z
  .object({
    optimistic: z.number().min(0).max(9999).nullable(),
    mostLikely: z.number().min(0).max(9999).nullable(),
    pessimistic: z.number().min(0).max(9999).nullable(),
  })
  .refine(
    (v) =>
      v.optimistic == null || v.mostLikely == null || v.pessimistic == null ||
      (v.optimistic <= v.mostLikely + 1e-9 && v.mostLikely <= v.pessimistic + 1e-9),
    { message: "PERT exige optimista ≤ más probable ≤ pesimista" },
  );

const updateSchema = z.object({
  title: z.string().trim().min(3, "El título debe tener al menos 3 caracteres").max(160).optional(),
  description: z.string().max(2000).nullish(),
  notes: z.string().max(2000).nullish(),
  type: z.enum(TASK_TYPE_VALUES).optional(),
  status: z.enum(TASK_STATUS_VALUES).optional(),
  priority: z.enum(PRIORITY_VALUES).optional(),
  recurrence: z.enum(RECURRENCE_VALUES).optional(),
  dueDate: z.string().nullish(),
  completedAt: z.string().nullish(),
  hoursSpent: z.number().nonnegative().nullish(),
  assigneeId: z.string().nullish(),
  projectId: z.string().nullish(),
  assetId: z.string().nullish(),
  infraItemId: z.string().nullish(),
  siteId: z.string().nullish(),
  // ---- v4.2 Planificación (RF-81) ----
  durationValue: z.number().min(0).max(9999).nullable().optional(),
  durationUnit: z.enum(DURATION_UNIT_VALUES).nullable().optional(),
  actualStart: z.string().nullish(),
  progressPct: z.number().int().min(0).max(100).optional(),
  isMilestone: z.boolean().optional(),
  parentId: z.string().nullable().optional(),
  constraintType: z.enum(CONSTRAINT_TYPE_VALUES).nullable().optional(),
  constraintDate: z.string().nullish(),
  // ---- v4.3 PERT/EVM (RF-84/85) ----
  pert: pertSchema.optional(),
  budgetCost: z.number().min(0).max(1e9).nullable().optional(),
  actualCost: z.number().min(0).max(1e9).nullable().optional(),
});

type Params = { params: Promise<{ id: string }> };

/** Todos los ids descendientes (hijos, nietos…) de una tarea vía relación WBS. */
async function collectDescendantIds(rootId: string): Promise<Set<string>> {
  const ids = new Set<string>();
  let frontier: string[] = [rootId];
  while (frontier.length > 0) {
    const children = await db.task.findMany({
      where: { parentId: { in: frontier } },
      select: { id: true },
    });
    frontier = children.map((c) => c.id).filter((cid) => !ids.has(cid));
    for (const cid of frontier) ids.add(cid);
  }
  return ids;
}

/** GET — detalle de tarea (v4.2: lo consume el Sheet de detalle del Gantt). */
export async function GET(_req: NextRequest, { params }: Params) {
  try {
    const guard = requireStaff(_req);
    if (guard instanceof Response) return guard;
    const { id } = await params;
    const task = await db.task.findUnique({
      where: { id },
      include: {
        assignee: { select: { id: true, name: true, position: true } },
        project: { select: { id: true, name: true, code: true } },
        asset: { select: { id: true, code: true, type: true } },
        infraItem: { select: { id: true, name: true } },
        parent: { select: { id: true, title: true } },
      },
    });
    if (!task) return notFound("Tarea no encontrada");
    return ok(task);
  } catch (e) {
    return serverError(e);
  }
}

export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    const guard = requireStaff(req);
    if (guard instanceof Response) return guard;
    const { id } = await params;
    const body = await req.json();
    const parsed = updateSchema.safeParse(body);
    if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Datos inválidos");

    const existing = await db.task.findUnique({ where: { id } });
    if (!existing) return notFound("Tarea no encontrada");

    const {
      dueDate, completedAt, hoursSpent,
      assigneeId, projectId, assetId, infraItemId, siteId,
      durationValue, durationUnit, actualStart, progressPct, isMilestone,
      parentId, constraintType, constraintDate,
      pert, budgetCost, actualCost, ...rest
    } = parsed.data;

    // projectId efectivo tras el PATCH (para validar el WBS y recalcular progreso)
    const effectiveProjectId =
      parsed.data.projectId !== undefined ? (projectId || null) : existing.projectId;

    // ---- Validación WBS del nuevo padre ----
    if (parsed.data.parentId !== undefined && parentId != null && parentId !== "") {
      const parent = await db.task.findUnique({
        where: { id: parentId },
        select: { id: true, projectId: true },
      });
      if (!parent) return bad("La tarea padre no existe");
      if (parent.id === id) return bad("Una tarea no puede ser su propio padre");
      if (parent.projectId !== effectiveProjectId) {
        return bad("La tarea padre debe pertenecer al mismo proyecto que la tarea");
      }
      // el nuevo padre no puede ser descendiente de la tarea (ciclo en la jerarquía)
      const descendants = await collectDescendantIds(id);
      if (descendants.has(parent.id)) {
        return bad("La tarea padre es descendiente de la tarea: crearían un ciclo en la jerarquía");
      }
    }

    // Solo se actualizan los campos presentes en el body:
    // undefined = no tocar · null/"" = limpiar el valor
    const data: Prisma.TaskUncheckedUpdateInput = { ...rest };
    if (parsed.data.dueDate !== undefined) data.dueDate = parseDate(dueDate) ?? null;
    if (parsed.data.completedAt !== undefined) data.completedAt = parseDate(completedAt) ?? null;
    if (parsed.data.hoursSpent !== undefined) data.hoursSpent = hoursSpent ?? null;
    if (parsed.data.assigneeId !== undefined) data.assigneeId = assigneeId || null;
    if (parsed.data.projectId !== undefined) data.projectId = projectId || null;
    if (parsed.data.assetId !== undefined) data.assetId = assetId || null;
    if (parsed.data.infraItemId !== undefined) data.infraItemId = infraItemId || null;
    if (parsed.data.siteId !== undefined) data.siteId = siteId || null;
    // ---- v4.2 Planificación ----
    if (parsed.data.durationValue !== undefined) data.durationValue = durationValue ?? null;
    if (parsed.data.durationUnit !== undefined) data.durationUnit = durationUnit ?? null;
    if (parsed.data.actualStart !== undefined) data.actualStart = parseDate(actualStart) ?? null;
    if (parsed.data.progressPct !== undefined) data.progressPct = progressPct;
    if (parsed.data.isMilestone !== undefined) data.isMilestone = isMilestone;
    if (parsed.data.parentId !== undefined) data.parentId = parentId || null;
    if (parsed.data.constraintType !== undefined) data.constraintType = constraintType ?? null;
    if (parsed.data.constraintDate !== undefined) data.constraintDate = parseDate(constraintDate) ?? null;
    // ---- v4.3 PERT/EVM: fusión con los valores vigentes antes de validar orden ----
    if (pert !== undefined) {
      const o = pert.optimistic ?? existing.optimistic;
      const m = pert.mostLikely ?? existing.mostLikely;
      const p = pert.pessimistic ?? existing.pessimistic;
      if (o != null && m != null && p != null && (o > m + 1e-9 || m > p + 1e-9)) {
        return bad("PERT exige optimista ≤ más probable ≤ pesimista (considerando los valores ya guardados)");
      }
      if (pert.optimistic !== undefined) data.optimistic = pert.optimistic;
      if (pert.mostLikely !== undefined) data.mostLikely = pert.mostLikely;
      if (pert.pessimistic !== undefined) data.pessimistic = pert.pessimistic;
    }
    if (parsed.data.budgetCost !== undefined) data.budgetCost = budgetCost ?? null;
    if (parsed.data.actualCost !== undefined) data.actualCost = actualCost ?? null;

    // ---- Hook actualStart: al pasar a en_progreso, si sigue null → ahora ----
    if (parsed.data.status === "en_progreso") {
      const patchedStart =
        parsed.data.actualStart !== undefined ? parseDate(actualStart) : existing.actualStart;
      if (!patchedStart) data.actualStart = new Date();
    }

    // ---- Coherencia: status hecha → progressPct 100 ----
    if (parsed.data.status === "hecha") {
      const effectivePct = progressPct !== undefined ? progressPct : existing.progressPct;
      if (effectivePct < 100) data.progressPct = 100;
    }

    const task = await db.task.update({
      where: { id },
      data,
      include: {
        assignee: { select: { id: true, name: true, position: true } },
        project: { select: { id: true, name: true, code: true } },
        asset: { select: { id: true, code: true, type: true } },
        infraItem: { select: { id: true, name: true } },
      },
    });

    // ---- Recálculo del progreso ponderado del proyecto ----
    const progressRelevant =
      parsed.data.progressPct !== undefined ||
      parsed.data.durationValue !== undefined ||
      parsed.data.durationUnit !== undefined ||
      parsed.data.isMilestone !== undefined ||
      parsed.data.projectId !== undefined ||
      (parsed.data.status !== undefined &&
        (parsed.data.status === "hecha" || existing.status === "hecha"));
    if (progressRelevant) {
      if (task.projectId) await recalcProjectProgress(task.projectId);
      if (existing.projectId && existing.projectId !== task.projectId) {
        await recalcProjectProgress(existing.projectId);
      }
    }

    await logActivity({
      entity: "task", entityId: id, entityLabel: task.title,
      action: "actualizado", details: parsed.data,
    });
    return ok(task);
  } catch (e) {
    return serverError(e);
  }
}

export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    const guard = requireStaff(_req);
    if (guard instanceof Response) return guard;
    const { id } = await params;
    const existing = await db.task.findUnique({ where: { id } });
    if (!existing) return notFound("Tarea no encontrada");
    await db.task.delete({ where: { id } });
    await logActivity({
      entity: "task", entityId: id, entityLabel: existing.title, action: "eliminado",
    });
    return ok({ deleted: true });
  } catch (e) {
    return serverError(e);
  }
}
