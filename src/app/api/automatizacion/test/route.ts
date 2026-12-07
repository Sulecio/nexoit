// Nexo TI — Dry-run del motor de automatización (v4.6.0 · RF-134) · POST /api/automatizacion/test
//
// Evalúa una regla (persistida por reglaId o inline en el body) contra un
// ticket REAL y devuelve el veredicto SIN tocar la BD: misma función de
// evaluación que usa el motor en vivo (evaluarCondiciones) + descripciones
// legibles de las acciones.
import { NextRequest } from "next/server";
import { z } from "zod";
import { db, ok, bad, notFound, serverError } from "@/lib/nexoti/server";
import { requireAdmin } from "@/lib/nexoti/auth";
import { logAudit } from "@/lib/nexoti/audit";
import {
  describirAccion,
  evaluarCondiciones,
  includeMotor,
  parseAcciones,
  parseCondiciones,
} from "@/lib/nexoti/automation/engine";
import type {
  AccionAutomatizacion,
  CondicionAutomatizacion,
} from "@/lib/nexoti/automation/types";
import {
  CAMPOS_CONDICION,
  TIPOS_ACCION_VALIDOS,
  TRIGGERS_VALIDOS,
} from "@/lib/nexoti/automation/types";

const condicionSchema = z.object({
  campo: z.enum(CAMPOS_CONDICION.map((c) => c.campo) as [string, ...string[]]),
  op: z.enum(["es", "no_es", "contiene"]),
  valor: z.string().min(1).max(200),
});

const accionSchema = z.object({
  tipo: z.enum(TIPOS_ACCION_VALIDOS),
  valor: z.string().max(1000),
});

// Regla "objeto completo" en vivo (borrador de la UI sin guardar aún).
const reglaInlineSchema = z.object({
  name: z.string().min(3).max(80).optional(),
  trigger: z.enum(TRIGGERS_VALIDOS).optional(),
  conditions: z.array(condicionSchema).max(10).default([]),
  actions: z.array(accionSchema).max(10).default([]),
});

const testSchema = z
  .object({
    reglaId: z.string().min(1).optional(),
    regla: reglaInlineSchema.optional(),
    ticketId: z.string().min(1, "Indica el ticket sobre el que probar la regla"),
  })
  .refine((v) => !!v.reglaId || !!v.regla, {
    message: "Indica reglaId (regla guardada) o regla (objeto completo) para probar",
  });

/** POST: dry-run — veredicto de condiciones + descripción de acciones. */
export async function POST(req: NextRequest) {
  try {
    const guard = requireAdmin(req);
    if (guard instanceof Response) return guard;
    const session = guard;

    const parsed = testSchema.safeParse(await req.json());
    if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Datos inválidos");
    const { reglaId, regla } = parsed.data;

    // Ticket real: mismas relaciones que carga el motor.
    const ticket = await db.ticket.findUnique({
      where: { id: parsed.data.ticketId },
      include: includeMotor,
    });
    if (!ticket) return notFound("Ticket no encontrado");

    // Regla a evaluar: persistida (reglaId) o inline (regla).
    let condiciones: CondicionAutomatizacion[];
    let acciones: AccionAutomatizacion[];
    let nombre = "(regla sin guardar)";

    if (reglaId) {
      const persistida = await db.automationRule.findUnique({ where: { id: reglaId } });
      if (!persistida) return notFound("Regla de automatización no encontrada");
      nombre = persistida.name;
      condiciones = parseCondiciones(persistida.conditions);
      acciones = parseAcciones(persistida.actions);
    } else if (regla) {
      nombre = regla.name ?? nombre;
      condiciones = regla.conditions;
      acciones = regla.actions;
    } else {
      return bad("Indica reglaId (regla guardada) o regla (objeto completo) para probar");
    }

    // Misma evaluación que el motor en vivo: veredicto idéntico garantizado.
    const evaluacion = evaluarCondiciones(condiciones, ticket);
    const descripciones = await Promise.all(acciones.map((a) => describirAccion(a, ticket)));

    logAudit({
      user: session.name,
      role: session.role,
      action: "probar",
      entity: "automatizacion",
      entityId: reglaId ?? undefined,
      details: `Dry-run de «${nombre}» sobre ${ticket.code}: ${
        evaluacion.aplica ? "aplicaría" : "no aplicaría"
      }`,
    });

    return ok({
      aplicaría: evaluacion.aplica,
      ticket: { id: ticket.id, code: ticket.code, title: ticket.title },
      regla: nombre,
      condiciones: evaluacion.detalle,
      acciones: acciones.map((a, i) => ({
        tipo: a.tipo,
        valor: a.valor,
        descripcion: descripciones[i],
      })),
    });
  } catch (e) {
    return serverError(e);
  }
}
