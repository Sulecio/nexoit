// Nexo TI — API de reglas de automatización (v4.6.0 · RF-134) · GET/POST /api/automatizacion
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { db, ok, bad, serverError } from "@/lib/nexoti/server";
import { requireAdmin } from "@/lib/nexoti/auth";
import { logAudit } from "@/lib/nexoti/audit";
import { validarSemanticamente } from "@/lib/nexoti/automation/engine";
import {
  CAMPOS_CONDICION,
  TIPOS_ACCION_VALIDOS,
  TRIGGERS_VALIDOS,
} from "@/lib/nexoti/automation/types";

/** 409 con mensaje claro (no existe helper en server.ts para este código). */
function conflict(error: string) {
  return NextResponse.json({ error }, { status: 409 });
}

const condicionSchema = z.object({
  campo: z.enum(CAMPOS_CONDICION.map((c) => c.campo) as [string, ...string[]]),
  op: z.enum(["es", "no_es", "contiene"]),
  valor: z.string().min(1, "El valor de la condición no puede estar vacío").max(200),
});

const accionSchema = z
  .object({
    tipo: z.enum(TIPOS_ACCION_VALIDOS),
    valor: z.string().max(1000),
  })
  // (RF-172) «reanudar_sla» no necesita valor; round-robin vacío = pool global
  .refine(
    (a) =>
      a.tipo === "asignar_round_robin" || a.tipo === "reanudar_sla" || a.valor.length >= 1,
    {
      message: "El valor de la acción no puede estar vacío",
    }
  );

const createSchema = z.object({
  name: z.string().min(3, "El nombre debe tener al menos 3 caracteres").max(80),
  description: z.string().max(300).nullish(),
  enabled: z.boolean().optional(),
  orden: z.number().int().min(0).max(999).optional(),
  trigger: z.enum(TRIGGERS_VALIDOS),
  conditions: z.array(condicionSchema).max(10, "Máximo 10 condiciones").default([]),
  actions: z
    .array(accionSchema)
    .min(1, "La regla necesita al menos una acción")
    .max(10, "Máximo 10 acciones"),
});

/** GET: lista ligera de reglas (sin logs), orden de ejecución ascendente. */
export async function GET(req: Request) {
  try {
    const guard = requireAdmin(req);
    if (guard instanceof Response) return guard;
    const data = await db.automationRule.findMany({
      orderBy: [{ orden: "asc" }, { createdAt: "asc" }],
    });
    return ok({ data, total: data.length });
  } catch (e) {
    return serverError(e);
  }
}

/** POST: crea una regla con validación zod + semántica + 409 por nombre único. */
export async function POST(req: NextRequest) {
  try {
    const guard = requireAdmin(req);
    if (guard instanceof Response) return guard;
    const session = guard;

    const parsed = createSchema.safeParse(await req.json());
    if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Datos inválidos");
    const { name, description, enabled, orden, trigger, conditions, actions } = parsed.data;

    // Validación semántica de los valores de las acciones (BD en solo lectura).
    const errSemantico = await validarSemanticamente(actions);
    if (errSemantico) return bad(errSemantico);

    const duplicada = await db.automationRule.findUnique({ where: { name } });
    if (duplicada) {
      return conflict(`Ya existe una regla de automatización llamada «${name}»`);
    }

    try {
      const regla = await db.automationRule.create({
        data: {
          name,
          description: description ?? null,
          enabled: enabled ?? true,
          orden: orden ?? 0,
          trigger,
          conditions: conditions as unknown as Prisma.InputJsonValue,
          actions: actions as unknown as Prisma.InputJsonValue,
          createdById: session.id,
        },
      });
      logAudit({
        user: session.name,
        role: session.role,
        action: "crear",
        entity: "automatizacion",
        entityId: regla.id,
        details: `Regla «${regla.name}» (${trigger}, ${actions.length} acción/es)`,
      });
      return ok({ data: regla });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
        return conflict(`Ya existe una regla de automatización llamada «${name}»`);
      }
      throw e;
    }
  } catch (e) {
    return serverError(e);
  }
}
