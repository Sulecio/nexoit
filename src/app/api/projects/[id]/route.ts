// Nexo TI — API de proyecto individual · GET/PATCH/DELETE /api/projects/[id]
// (v4.2, RF-81) PATCH acepta workingDays ("1,2,3,4,5" o [1,2,3,4,5], sin
// duplicados) y holidays (array ISO YYYY-MM-DD, máx 200; null limpia). Al leer
// se devuelven los feriados parseados como array.
// (v4.3, RF-85) PATCH/GET exponen budgetBAC y hourlyRate (EVM).
import { NextRequest } from "next/server";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import {
  db, ok, bad, notFound, serverError, logActivity, parseDate,
} from "@/lib/nexoti/server";
import { parseHolidays, toWorkingDaysString } from "@/lib/nexoti/gantt-server";
import { requireStaff } from "@/lib/nexoti/auth";

const PROJECT_STATUS_VALUES = [
  "planificacion", "activo", "en_pausa", "completado", "cancelado",
] as const;
const PRIORITY_VALUES = ["critica", "alta", "media", "baja"] as const;

const workingDaysInput = z.union([
  z.string().regex(/^[1-7](,[1-7])*$/, "Días laborables inválidos (ej. \"1,2,3,4,5\")"),
  z.array(z.number().int().min(1).max(7)).min(1, "Entre 1 y 7 días laborables").max(7, "Entre 1 y 7 días laborables"),
]);

const holidaysInput = z
  .array(z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Feriado inválido: usa formato YYYY-MM-DD"))
  .max(200, "No más de 200 feriados");

const updateSchema = z.object({
  name: z.string().trim().min(3, "El nombre debe tener al menos 3 caracteres").max(120).optional(),
  description: z.string().max(2000).nullish(),
  status: z.enum(PROJECT_STATUS_VALUES).optional(),
  priority: z.enum(PRIORITY_VALUES).optional(),
  managerId: z.string().nullish(),
  siteId: z.string().nullish(),
  startDate: z.string().nullish(),
  endDate: z.string().nullish(),
  progress: z.number().int().min(0).max(100).optional(),
  // ---- v4.2 Planificación (RF-81) ----
  workingDays: workingDaysInput.optional(),
  holidays: holidaysInput.nullish(),
  // ---- v4.3 EVM (RF-85) ----
  budgetBAC: z.number().min(0).max(1e9).nullable().optional(),
  hourlyRate: z.number().min(0).max(1e6).nullable().optional(),
});

type Params = { params: Promise<{ id: string }> };

/** Serializa un proyecto: feriados parseados como array (budgetBAC/hourlyRate ya viajan). */
function serializeProject<P extends { holidays: string | null }>(p: P) {
  return { ...p, holidays: parseHolidays(p.holidays) };
}

export async function GET(_req: NextRequest, { params }: Params) {
  try {
    const guard = requireStaff(_req);
    if (guard instanceof Response) return guard;
    const { id } = await params;
    const project = await db.project.findUnique({
      where: { id },
      include: {
        manager: {
          include: {
            department: { select: { id: true, name: true } },
            site: { select: { id: true, name: true } },
          },
        },
        site: true,
        tasks: {
          orderBy: [{ dueDate: { sort: "asc", nulls: "last" } }, { createdAt: "desc" }],
          include: { assignee: { select: { id: true, name: true } } },
        },
        _count: { select: { tasks: true } },
      },
    });
    if (!project) return notFound("Proyecto no encontrado");
    return ok(serializeProject(project));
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

    const existing = await db.project.findUnique({ where: { id } });
    if (!existing) return notFound("Proyecto no encontrado");

    const {
      startDate, endDate, managerId, siteId,
      workingDays, holidays, ...rest
    } = parsed.data;

    // Solo se actualizan los campos presentes en el body:
    // undefined = no tocar · null/"" = limpiar el valor
    const data: Prisma.ProjectUncheckedUpdateInput = { ...rest };
    if (parsed.data.startDate !== undefined) data.startDate = parseDate(startDate) ?? null;
    if (parsed.data.endDate !== undefined) data.endDate = parseDate(endDate) ?? null;
    if (parsed.data.managerId !== undefined) data.managerId = managerId || null;
    if (parsed.data.siteId !== undefined) data.siteId = siteId || null;
    // ---- v4.2 Planificación ----
    if (workingDays !== undefined) {
      const wd = toWorkingDaysString(workingDays);
      if (wd === null) return bad("Los días laborables no pueden repetirse");
      data.workingDays = wd;
    }
    if (holidays !== undefined) {
      data.holidays = holidays === null ? null : JSON.stringify(holidays);
    }

    const project = await db.project.update({
      where: { id },
      data,
      include: {
        manager: { select: { id: true, name: true, position: true } },
        site: { select: { id: true, name: true } },
        _count: { select: { tasks: true } },
      },
    });
    await logActivity({
      entity: "project", entityId: id, entityLabel: project.code,
      action: "actualizado", details: parsed.data,
    });
    return ok(serializeProject(project));
  } catch (e) {
    return serverError(e);
  }
}

export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    const guard = requireStaff(_req);
    if (guard instanceof Response) return guard;
    const { id } = await params;
    const existing = await db.project.findUnique({ where: { id } });
    if (!existing) return notFound("Proyecto no encontrado");
    await db.project.delete({ where: { id } });
    await logActivity({
      entity: "project", entityId: id, entityLabel: existing.code, action: "eliminado",
    });
    return ok({ deleted: true });
  } catch (e) {
    return serverError(e);
  }
}
