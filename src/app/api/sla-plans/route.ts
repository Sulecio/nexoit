// Nexo TI — API de planes SLA · GET/POST /api/sla-plans
import { NextRequest } from "next/server";
import { z } from "zod";
import { db, ok, bad, serverError, logActivity } from "@/lib/nexoti/server";
import { ensureSeed } from "@/lib/nexoti/seed";
import { requireAdmin, requireStaff } from "@/lib/nexoti/auth";

const createSchema = z.object({
  name: z.string().min(3, "El nombre debe tener al menos 3 caracteres").max(80),
  description: z.string().max(280).nullish(),
  graceHours: z.number().int().min(1, "El período de gracia mínimo es 1 hora").max(8760),
  escalate: z.boolean().default(true),
  active: z.boolean().default(true),
  sortOrder: z.number().int().default(0),
  schedule: z
    .object({
      timezone: z.string().default("America/Guatemala"),
      days: z.array(z.number().int().min(0).max(6)).min(1, "Selecciona al menos un día"),
      start: z.string().regex(/^\d{2}:\d{2}$/, "Hora de inicio inválida (HH:MM)"),
      end: z.string().regex(/^\d{2}:\d{2}$/, "Hora de fin inválida (HH:MM)"),
      holidays: z.array(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)).default([]),
    })
    .nullish(),
});

export async function GET(req: Request) {
  try {
    const guard = requireStaff(req);
    if (guard instanceof Response) return guard;
    await ensureSeed();
    const data = await db.slaPlan.findMany({
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
      include: { _count: { select: { helpTopics: true } } },
    });
    return ok({ data, total: data.length });
  } catch (e) {
    return serverError(e);
  }
}

export async function POST(req: NextRequest) {
  try {
    const guard = requireAdmin(req);
    if (guard instanceof Response) return guard;
    const parsed = createSchema.safeParse(await req.json());
    if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Datos inválidos");
    const { description, schedule, ...rest } = parsed.data;
    const plan = await db.slaPlan.create({
      data: {
        ...rest,
        description: description || null,
        schedule: schedule ? JSON.stringify(schedule) : null,
      },
      include: { _count: { select: { helpTopics: true } } },
    });
    await logActivity({ entity: "slaPlan", entityId: plan.id, entityLabel: plan.name, action: "creado" });
    return ok(plan, 201);
  } catch (e) {
    return serverError(e);
  }
}
