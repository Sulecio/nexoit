// Nexo TI — Ciclo de vida del activo (v5.1, RF-191)
//
// FSM de fases de negocio: planificado → pedido → recibido → desplegado →
// retirado (desplegado ⇄ retirado reversible con motivo). La tabla de verdad
// vive en LIFECYCLE_TRANSITIONS (constants.ts) y aquí se valida/aplica:
//   - validarTransicion(): chequeo puro de la FSM (reutilizable por API e importación).
//   - aplicarTransicion(): actualiza Asset.lifecycleStage Y escribe el
//     LifecycleEvent kind "stage" en la MISMA transacción (nunca fase cambiada
//     sin historial).
//   - obtenerTimeline(): eventos con actor y ticket resueltos (take acotado).
//   - registrarEventoEstado(): utilidad exportable kind "status", disponible
//     para cualquier flujo que mute `status` fuera del PATCH manual (la
//     importación CSV hoy escribe sus eventos inline con el mismo shape).
//
// Nota de consolidación v5.1 (ronda de integración T5112+T5113+T5114):
// RESUELTO — esta lib es la definición canónica de la FSM; inventario.ts ya
// NO define transicionValida()/etiquetaEtapa() propias, solo re-exporta estos
// alias (transicionValida = validarTransicion). La lib duplicada financials.ts
// y la ruta /api/assets/[id]/costs fueron eliminadas: la única API de costos
// es /api/assets/[id]/cost-events + /api/cost-events/[id], y los cálculos
// financieros canónicos son calcularFinancieros() (inventario.ts), expuestos
// por GET /api/assets/[id]/financials.
//
// PENDIENTE (v5.1, RF-191): alerta de EOL de sistema operativo — requiere un
// flag/fecha de fin de vida (o notas) en OsVersion del catálogo para poder
// barrerlo; las alertas automáticas de garantía (-30/-7), arrendamiento (-30)
// y activo no visto (>90 días) ya viven en sweepAssets (inventario.ts).
import { db } from "@/lib/db";
import type { Prisma } from "@prisma/client";
import { LIFECYCLE_STAGES, LIFECYCLE_TRANSITIONS } from "@/lib/nexoti/constants";

/** Evento del timeline con actor y ticket resueltos (shape que consume la API). */
export type EventoCicloVida = Prisma.LifecycleEventGetPayload<{
  include: {
    actor: { select: { id: true; name: true } };
    ticket: { select: { id: true; code: true; title: true } };
  };
}>;

/** Select de relaciones incluido en cada evento del timeline. */
const INCLUDE_EVENTO = {
  actor: { select: { id: true, name: true } },
  ticket: { select: { id: true, code: true, title: true } },
} satisfies Prisma.LifecycleEventInclude;

/** ¿La cadena es una fase de negocio válida (clave de LIFECYCLE_STAGES)? */
export function esEtapaValida(etapa: string): boolean {
  return etapa in LIFECYCLE_STAGES;
}

/** Etiqueta legible de una fase (fallback: el valor crudo, nunca revienta). */
export function etiquetaFase(etapa: string | null | undefined): string {
  if (!etapa) return "—";
  return LIFECYCLE_STAGES[etapa as keyof typeof LIFECYCLE_STAGES] ?? etapa;
}

/**
 * ¿Es válida la transición `desde → hacia` según la FSM?
 * Misma fase no es transición; fases desconocidas se rechazan.
 */
export function validarTransicion(desde: string | null | undefined, hacia: string): boolean {
  if (!desde || !esEtapaValida(desde) || !esEtapaValida(hacia)) return false;
  if (desde === hacia) return false;
  return (LIFECYCLE_TRANSITIONS[desde] ?? []).includes(hacia);
}

/** Parámetros de una transición de fase aplicada con historial. */
export interface TransicionCicloVida {
  assetId: string;
  hacia: string;
  motivo?: string | null;
  ticketId?: string | null;
  costo?: number | null;
  actorId?: string | null;
}

/** Resultado discriminado: nunca lanza por reglas de negocio, solo por fallos de BD. */
export type ResultadoTransicion =
  | { ok: true; code: string; etapaAnterior: string; etapa: string; evento: EventoCicloVida }
  | { ok: false; error: "no_encontrado" | "transicion_invalida"; detalle: string };

/**
 * Aplica una transición de la FSM y registra el LifecycleEvent kind "stage".
 * La actualización del activo y la creación del evento van en UNA transacción:
 * no queda fase cambiada sin historial. La validación del ticket vinculado es
 * responsabilidad de la ruta llamante (FK suave con mensaje de negocio).
 */
export async function aplicarTransicion(params: TransicionCicloVida): Promise<ResultadoTransicion> {
  const asset = await db.asset.findUnique({
    where: { id: params.assetId },
    select: { id: true, code: true, lifecycleStage: true },
  });
  if (!asset) {
    return { ok: false, error: "no_encontrado", detalle: "Activo no encontrado" };
  }
  if (!validarTransicion(asset.lifecycleStage, params.hacia)) {
    return {
      ok: false,
      error: "transicion_invalida",
      detalle: `Transición no permitida: ${etiquetaFase(asset.lifecycleStage)} → ${etiquetaFase(params.hacia)}. ` +
        "FSM válida: planificado → pedido → recibido → desplegado → retirado (desplegado ⇄ retirado con motivo).",
    };
  }

  const [evento] = await db.$transaction([
    db.lifecycleEvent.create({
      data: {
        assetId: asset.id,
        kind: "stage",
        fromValue: asset.lifecycleStage,
        toValue: params.hacia,
        reason: params.motivo || null,
        actorId: params.actorId || null,
        ticketId: params.ticketId || null,
        cost: params.costo ?? null,
      },
      include: INCLUDE_EVENTO,
    }),
    db.asset.update({
      where: { id: asset.id },
      data: { lifecycleStage: params.hacia },
    }),
  ]);

  return {
    ok: true,
    code: asset.code,
    etapaAnterior: asset.lifecycleStage,
    etapa: params.hacia,
    evento,
  };
}

/**
 * Timeline de ciclo de vida del activo: eventos (stage/status/asignacion/
 * ubicacion/otro) con actor y ticket incluidos, más recientes primero.
 * `take` acota el volumen (default 100, tope duro 500).
 */
export async function obtenerTimeline(assetId: string, take = 100): Promise<EventoCicloVida[]> {
  return db.lifecycleEvent.findMany({
    where: { assetId },
    orderBy: { createdAt: "desc" },
    take: Math.min(Math.max(1, take), 500),
    include: INCLUDE_EVENTO,
  });
}

/** Parámetros del evento de cambio de estado operativo (kind "status"). */
export interface EventoEstadoParams {
  assetId: string;
  de: string | null;
  a: string;
  motivo?: string | null;
  actorId?: string | null;
  ticketId?: string | null;
}

/**
 * Registra un LifecycleEvent kind "status" (cambio del status OPERATIVO:
 * en_uso/stock/mantenimiento/…, distinto de la fase de negocio). Utilidad
 * exportable: la usan la importación CSV y cualquier flujo que mute `status`
 * fuera del PATCH manual, para que el timeline refleje la verdad completa.
 */
export async function registrarEventoEstado(params: EventoEstadoParams): Promise<EventoCicloVida> {
  return db.lifecycleEvent.create({
    data: {
      assetId: params.assetId,
      kind: "status",
      fromValue: params.de,
      toValue: params.a,
      reason: params.motivo || null,
      actorId: params.actorId || null,
      ticketId: params.ticketId || null,
    },
    include: INCLUDE_EVENTO,
  });
}
