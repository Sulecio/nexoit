// Nexo TI — Ciclo de vida del activo · GET/POST /api/assets/[id]/lifecycle
// (v5.1, RF-191) GET → timeline de eventos (actor/ticket incluidos, take 100
// desc). POST { toStage, reason?, ticketId?, cost? } → valida la FSM
// (LIFECYCLE_TRANSITIONS; 400 si la transición no es válida) y aplica la
// transición de lifecycleStage registrando el LifecycleEvent kind "stage".
// El `status` operativo (en_uso/stock/…) NO se toca aquí: es otra dimensión.
import { NextRequest } from "next/server";
import { z } from "zod";
import { requireStaff } from "@/lib/nexoti/auth";
import { db, ok, bad, notFound, serverError, logActivity } from "@/lib/nexoti/server";
import { LIFECYCLE_STAGES } from "@/lib/nexoti/constants";
import { aplicarTransicion, obtenerTimeline, validarTransicion, esEtapaValida, etiquetaFase } from "@/lib/nexoti/lifecycle";

const ETAPA_VALUES = Object.keys(LIFECYCLE_STAGES) as [string, ...string[]];

const transitionSchema = z.object({
  toStage: z.enum(ETAPA_VALUES),            // fase destino de la FSM
  reason: z.string().max(500).nullish(),    // motivo (obligatorio en la práctica para retirado⇄desplegado)
  ticketId: z.string().max(64).nullish(),   // ticket vinculado a la transición
  cost: z.number().nonnegative().nullish(), // costo asociado (reparación/mejora del retiro)
});

type Params = { params: Promise<{ id: string }> };

export async function GET(req: NextRequest, { params }: Params) {
  try {
    const guard = requireStaff(req);
    if (guard instanceof Response) return guard;
    const { id } = await params;
    const asset = await db.asset.findUnique({
      where: { id },
      select: { id: true, code: true, lifecycleStage: true },
    });
    if (!asset) return notFound("Activo no encontrado");

    const eventos = await obtenerTimeline(id, 100);
    return ok({ etapa: asset.lifecycleStage, eventos });
  } catch (e) {
    return serverError(e);
  }
}

export async function POST(req: NextRequest, { params }: Params) {
  try {
    const guard = requireStaff(req);
    if (guard instanceof Response) return guard;
    const { id } = await params;
    const body = await req.json();
    const parsed = transitionSchema.safeParse(body);
    if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Datos inválidos");

    const asset = await db.asset.findUnique({
      where: { id },
      select: { id: true, code: true, lifecycleStage: true },
    });
    if (!asset) return notFound("Activo no encontrado");

    const { toStage, reason, ticketId, cost } = parsed.data;

    // FSM: 400 con mensaje accionable si la transición no está permitida.
    if (!esEtapaValida(toStage)) return bad(`Fase de ciclo de vida desconocida: ${toStage}`);
    if (!validarTransicion(asset.lifecycleStage, toStage)) {
      return bad(
        `Transición no permitida: ${etiquetaFase(asset.lifecycleStage)} → ${etiquetaFase(toStage)}. ` +
        "FSM válida: planificado → pedido → recibido → desplegado → retirado (desplegado ⇄ retirado con motivo).",
      );
    }
    // Rehabilitación/retiro reversibles exigen motivo para dejar rastro útil.
    if ((toStage === "retirado" || (asset.lifecycleStage === "retirado" && toStage === "desplegado")) && !reason?.trim()) {
      return bad("Esta transición requiere un motivo (rehabilitación o retiro del activo)");
    }
    if (ticketId) {
      const ticket = await db.ticket.findUnique({ where: { id: ticketId }, select: { id: true } });
      if (!ticket) return bad("El ticket vinculado no existe");
    }

    const resultado = await aplicarTransicion({
      assetId: id,
      hacia: toStage,
      motivo: reason || null,
      ticketId: ticketId || null,
      costo: cost ?? null,
      actorId: guard.id,
    });
    if (!resultado.ok) {
      // La lib re-validó contra el estado fresco (carrera): mapear a su código HTTP.
      if (resultado.error === "no_encontrado") return notFound("Activo no encontrado");
      return bad(resultado.detalle);
    }

    await logActivity({
      entity: "asset", entityId: id, entityLabel: asset.code,
      action: `ciclo_vida:${toStage}`,
      details: { desde: asset.lifecycleStage, hacia: toStage, motivo: reason ?? null, costo: cost ?? null },
    });
    return ok({ etapa: toStage, evento: resultado.evento });
  } catch (e) {
    return serverError(e);
  }
}
