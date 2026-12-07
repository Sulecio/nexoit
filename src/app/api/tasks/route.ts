// Nexo TI — API de tareas · GET/POST /api/tasks
// GET ?q=&status=&type=&priority=&assigneeId=&projectId=&recurrence= → { data, total }
// (v4.2, RF-81) POST acepta además los campos de planificación: duración
// (value+unit), actualStart, progressPct, isMilestone, parentId (validado:
// existe y mismo proyecto) y restricciones de calendario. Hooks coherentes con
// el PATCH: crear en_progreso fija actualStart; crear hecha sube progressPct a
// 100; y recalcula el progreso ponderado del proyecto.
// (v4.3, RF-84/85) POST acepta además estimación PERT o/m/p y costos EVM
// budgetCost/actualCost (validación o ≤ m ≤ p).
import { NextRequest } from "next/server";
import { z } from "zod";
import {
  db, ok, bad, serverError, logActivity, parseDate, contains,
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

/** v4.3 PERT: o ≤ m ≤ p en la unidad de durationValue (tolerancia 1e-9). */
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

const createSchema = z.object({
  title: z.string().trim().min(3, "El título debe tener al menos 3 caracteres").max(160),
  description: z.string().max(2000).nullish(),
  notes: z.string().max(2000).nullish(),
  type: z.enum(TASK_TYPE_VALUES).default("tarea"),
  status: z.enum(TASK_STATUS_VALUES).default("pendiente"),
  priority: z.enum(PRIORITY_VALUES).default("media"),
  recurrence: z.enum(RECURRENCE_VALUES).default("unica"),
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

const taskInclude = {
  assignee: { select: { id: true, name: true, position: true } },
  project: { select: { id: true, name: true, code: true } },
  asset: { select: { id: true, code: true, type: true } },
  infraItem: { select: { id: true, name: true } },
} as const;

export async function GET(req: NextRequest) {
  try {
    const guard = requireStaff(req);
    if (guard instanceof Response) return guard;
    const sp = req.nextUrl.searchParams;
    const q = sp.get("q")?.trim() ?? "";
    const status = sp.get("status");
    const type = sp.get("type");
    const priority = sp.get("priority");
    const assigneeId = sp.get("assigneeId");
    const projectId = sp.get("projectId");
    const recurrence = sp.get("recurrence");

    const where = {
      AND: [
        q
          ? {
              OR: [
                { title: contains(q) },
                { description: contains(q) },
              ],
            }
          : {},
        status ? { status } : {},
        type ? { type } : {},
        priority ? { priority } : {},
        assigneeId ? { assigneeId } : {},
        projectId ? { projectId } : {},
        recurrence ? { recurrence } : {},
      ],
    };

    const data = await db.task.findMany({
      where,
      orderBy: { createdAt: "desc" },
      include: taskInclude,
    });
    return ok({ data, total: data.length });
  } catch (e) {
    return serverError(e);
  }
}

export async function POST(req: NextRequest) {
  try {
    const guard = requireStaff(req);
    if (guard instanceof Response) return guard;
    const body = await req.json();
    const parsed = createSchema.safeParse(body);
    if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Datos inválidos");

    const {
      dueDate, completedAt, hoursSpent,
      assigneeId, projectId, assetId, infraItemId, siteId,
      durationValue, durationUnit, actualStart, progressPct, isMilestone,
      parentId, constraintType, constraintDate,
      pert, budgetCost, actualCost, ...rest
    } = parsed.data;

    // ---- Validación WBS del padre (si viene) ----
    if (parentId != null && parentId !== "") {
      const parent = await db.task.findUnique({
        where: { id: parentId },
        select: { id: true, projectId: true },
      });
      if (!parent) return bad("La tarea padre no existe");
      if (parent.projectId !== (projectId || null)) {
        return bad("La tarea padre debe pertenecer al mismo proyecto que la tarea");
      }
    }

    // ---- Hooks de coherencia (iguales que el PATCH) ----
    // crear en_progreso sin actualStart → ahora · crear hecha con <100% → 100
    const finalActualStart =
      parseDate(actualStart) ?? (parsed.data.status === "en_progreso" ? new Date() : null);
    const finalProgressPct =
      parsed.data.status === "hecha" && (progressPct ?? 0) < 100 ? 100 : (progressPct ?? 0);

    const task = await db.task.create({
      data: {
        ...rest,
        dueDate: parseDate(dueDate) ?? null,
        completedAt: parseDate(completedAt) ?? null,
        hoursSpent: hoursSpent ?? null,
        assigneeId: assigneeId || null,
        projectId: projectId || null,
        assetId: assetId || null,
        infraItemId: infraItemId || null,
        siteId: siteId || null,
        // ---- v4.2 Planificación ----
        durationValue: durationValue ?? null,
        durationUnit: durationUnit ?? null,
        actualStart: finalActualStart,
        progressPct: finalProgressPct,
        isMilestone: isMilestone ?? false,
        parentId: parentId || null,
        constraintType: constraintType ?? null,
        constraintDate: parseDate(constraintDate) ?? null,
        // ---- v4.3 PERT/EVM ----
        optimistic: pert?.optimistic ?? null,
        mostLikely: pert?.mostLikely ?? null,
        pessimistic: pert?.pessimistic ?? null,
        budgetCost: budgetCost ?? null,
        actualCost: actualCost ?? null,
      },
      include: taskInclude,
    });

    // la tarea nueva ya pesa en el progreso ponderado del proyecto
    if (task.projectId) await recalcProjectProgress(task.projectId);

    await logActivity({
      entity: "task", entityId: task.id, entityLabel: task.title,
      action: "creado", details: parsed.data,
    });
    return ok(task, 201);
  } catch (e) {
    return serverError(e);
  }
}
