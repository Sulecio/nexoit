// Nexo TI — API de regla de automatización individual (v4.6.0 · RF-134) · PATCH/DELETE /api/automatizacion/[id]
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { db, ok, bad, notFound, serverError } from "@/lib/nexoti/server";
import { requireAdmin } from "@/lib/nexoti/auth";
import { logAudit } from "@/lib/nexoti/audit";
import { validarSemanticamente } from "@/lib/nexoti/automation/engine";
import {
  CAMPOS_CONDICION,
  TIPOS_ACCION_VALIDOS,
  TRIGGERS_VALIDOS,
} from "@/lib/nexoti/automation/types";

type Params = { params: Promise<{ id: string }> };

/** 409 con mensaje claro (no existe helper en server.ts para este código). */
function conflict(error: string) {
  return NextResponse.json({ error }, { status: 409 });
}

// Espejo de los esquemas de POST (todo opcional para PATCH parcial).
const condicionSchema = z.object({
  campo: z.enum(CAMPOS_CONDICION.map((c) => c.campo) as [string, ...string[]]),
  op: z.enum(["es", "no_es", "contiene"]),
  valor: z.string().min(1).max(200),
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

const updateSchema = z.object({
  name: z.string().min(3, "El nombre debe tener al menos 3 caracteres").max(80).optional(),
  description: z.string().max(300).nullish(),
  enabled: z.boolean().optional(),
  orden: z.number().int().min(0).max(999).optional(),
  trigger: z.enum(TRIGGERS_VALIDOS).optional(),
  conditions: z.array(condicionSchema).max(10, "Máximo 10 condiciones").optional(),
  actions: z.array(accionSchema).min(1, "La regla necesita al menos una acción").max(10).optional(),
});

/** PATCH: actualiza campos presentes; valida semántica y nombre duplicado. */
export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    const guard = requireAdmin(req);
    if (guard instanceof Response) return guard;
    const session = guard;
    const { id } = await params;

    const parsed = updateSchema.safeParse(await req.json());
    if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Datos inválidos");
    const { name, description, enabled, orden, trigger, conditions, actions } = parsed.data;

    const existing = await db.automationRule.findUnique({ where: { id } });
    if (!existing) return notFound("Regla de automatización no encontrada");

    // Cambio de nombre: el nombre es único (409 si ya está tomado).
    if (name && name !== existing.name) {
      const duplicada = await db.automationRule.findUnique({ where: { name } });
      if (duplicada) {
        return conflict(`Ya existe una regla de automatización llamada «${name}»`);
      }
    }

    // Semántica de acciones cuando se reemplazan.
    if (actions) {
      const errSemantico = await validarSemanticamente(actions);
      if (errSemantico) return bad(errSemantico);
    }

    const data: Prisma.AutomationRuleUpdateInput = {};
    if (name !== undefined) data.name = name;
    if (description !== undefined) data.description = description ?? null;
    if (enabled !== undefined) data.enabled = enabled;
    if (orden !== undefined) data.orden = orden;
    if (trigger !== undefined) data.trigger = trigger;
    if (conditions !== undefined) data.conditions = conditions as unknown as Prisma.InputJsonValue;
    if (actions !== undefined) data.actions = actions as unknown as Prisma.InputJsonValue;

    try {
      const regla = await db.automationRule.update({ where: { id }, data });
      logAudit({
        user: session.name,
        role: session.role,
        action: "actualizar",
        entity: "automatizacion",
        entityId: id,
        details: `Regla «${regla.name}» actualizada${enabled !== undefined ? ` (enabled=${enabled})` : ""}`,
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

/** DELETE: elimina la regla (sus logs van en Cascade y preservan ruleName). */
export async function DELETE(req: NextRequest, { params }: Params) {
  try {
    const guard = requireAdmin(req);
    if (guard instanceof Response) return guard;
    const session = guard;
    const { id } = await params;

    const existing = await db.automationRule.findUnique({ where: { id } });
    if (!existing) return notFound("Regla de automatización no encontrada");

    await db.automationRule.delete({ where: { id } });
    logAudit({
      user: session.name,
      role: session.role,
      action: "eliminar",
      entity: "automatizacion",
      entityId: id,
      details: `Regla «${existing.name}» eliminada (${existing.trigger})`,
    });
    return ok({ ok: true, id });
  } catch (e) {
    return serverError(e);
  }
}
