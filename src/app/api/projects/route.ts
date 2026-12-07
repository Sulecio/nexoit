// Nexo TI — API de proyectos · GET/POST /api/projects
// GET ?q=&status=&siteId= → { data, total }
// (v4.2, RF-81) POST acepta workingDays ("1,2,3,4,5" o [1,2,3,4,5], sin
// duplicados) y holidays (["2026-01-01"], máx 200). Al leer se devuelven los
// feriados parseados como array.
// (v4.3, RF-85) POST/GET exponen budgetBAC (presupuesto declarado) y hourlyRate
// (tarifa h-hombre para el AC del EVM).
import { NextRequest } from "next/server";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import {
  db, ok, bad, serverError, logActivity, nextCode, parseDate, contains,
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

const createSchema = z.object({
  name: z.string().trim().min(3, "El nombre debe tener al menos 3 caracteres").max(120),
  description: z.string().max(2000).nullish(),
  status: z.enum(PROJECT_STATUS_VALUES).default("planificacion"),
  priority: z.enum(PRIORITY_VALUES).default("media"),
  managerId: z.string().nullish(),
  siteId: z.string().nullish(),
  startDate: z.string().nullish(),
  endDate: z.string().nullish(),
  progress: z.number().int().min(0).max(100).default(0),
  // ---- v4.2 Planificación (RF-81) ----
  workingDays: workingDaysInput.optional(),
  holidays: holidaysInput.nullish(),
  // ---- v4.3 EVM (RF-85) ----
  budgetBAC: z.number().min(0).max(1e9).nullable().optional(),
  hourlyRate: z.number().min(0).max(1e6).nullable().optional(),
});

const projectInclude = {
  manager: { select: { id: true, name: true, position: true } },
  site: { select: { id: true, name: true } },
  _count: { select: { tasks: true } },
} as const;

/** Serializa un proyecto: feriados parseados como array (budgetBAC/hourlyRate ya viajan). */
function serializeProject<P extends { holidays: string | null }>(p: P) {
  return { ...p, holidays: parseHolidays(p.holidays) };
}

export async function GET(req: NextRequest) {
  try {
    const guard = requireStaff(req);
    if (guard instanceof Response) return guard;
    const sp = req.nextUrl.searchParams;
    const q = sp.get("q")?.trim() ?? "";
    const status = sp.get("status");
    const siteId = sp.get("siteId");

    const where = {
      AND: [
        q
          ? {
              OR: [
                { name: contains(q) },
                { description: contains(q) },
                { code: contains(q) },
              ],
            }
          : {},
        status ? { status } : {},
        siteId ? { siteId } : {},
      ],
    };

    const data = await db.project.findMany({
      where,
      orderBy: { createdAt: "desc" },
      include: projectInclude,
    });
    return ok({ data: data.map(serializeProject), total: data.length });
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
      startDate, endDate, managerId, siteId,
      workingDays, holidays, ...rest
    } = parsed.data;

    // "1,2,3" o [1,2,3] → string coma-separado (sin duplicados)
    const workingDaysStr =
      workingDays !== undefined ? toWorkingDaysString(workingDays) : undefined;
    if (workingDaysStr === null) return bad("Los días laborables no pueden repetirse");

    const code = await nextCode("PRJ", "project");
    const createData: Prisma.ProjectUncheckedCreateInput = {
      ...rest,
      code,
      startDate: parseDate(startDate) ?? null,
      endDate: parseDate(endDate) ?? null,
      managerId: managerId || null,
      siteId: siteId || null,
    };
    if (workingDaysStr !== undefined) createData.workingDays = workingDaysStr;
    if (holidays !== undefined && holidays !== null) {
      createData.holidays = JSON.stringify(holidays);
    }

    const project = await db.project.create({
      data: createData,
      include: projectInclude,
    });
    await logActivity({
      entity: "project", entityId: project.id, entityLabel: project.code,
      action: "creado", details: parsed.data,
    });
    return ok(serializeProject(project), 201);
  } catch (e) {
    return serverError(e);
  }
}
