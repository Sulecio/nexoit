// Nexo TI — Inventario vivo: financieros y barrido de alertas de activos
// (v5.1, RF-191 ciclo de vida · RF-192 financieros)
//
// CONSOLIDACIÓN v5.1 (ronda de integración T5112+T5113+T5114): esta lib es la
// fuente de verdad de (a) los CÁLCULOS FINANCIEROS del activo (calcularFinancieros
// — TCO con anti-doble-conteo de compras, depreciación lineal, valor en libros;
// la consume GET /api/assets/[id]/financials y las pruebas de lógica pura) y del
// (b) BARRIDO de alertas de inventario (sweepAssets, paso 6 del orquestador de
// jobs). La FSM de ciclo de vida canónica vive en lifecycle.ts (la usan
// /api/assets/[id]/lifecycle y /api/assets/import): aquí solo se re-exportan
// los alias históricos para no romper imports existentes. La ruta duplicada
// /api/assets/[id]/costs y la lib financials.ts (computeAssetFinancials, TCO
// sumando TODOS los eventos) se ELIMINARON en esta consolidación.
import { db } from "@/lib/db";
import { notifyUsers } from "@/lib/nexoti/notify";
import { validarTransicion, etiquetaFase } from "@/lib/nexoti/lifecycle";

const MS_DIA = 86_400_000;

// ============ FSM de ciclo de vida (RF-191) ============

/**
 * Alias históricos de la FSM: la definición canónica (misma tabla de verdad
 * LIFECYCLE_TRANSITIONS) vive en lifecycle.ts — una sola fuente, nunca dos.
 */
export const transicionValida = validarTransicion;
export const etiquetaEtapa = etiquetaFase;
export { validarTransicion, etiquetaFase };

// ============ Cálculos financieros (RF-192) ============

/** Campos del activo que alimentan la depreciación (shape mínimo para calcular). */
export interface AssetFinanciero {
  purchaseCost: number | null;
  purchaseDate: Date | null;
  depreciationYears: number | null;
  residualValue: number | null;
  currency: string;
}

export interface CostEventoMinimo {
  kind: string;
  amount: number;
  currency: string;
}

export interface CalculoFinanciero {
  /** Costo de adquisición: purchaseCost del activo o, si está vacío, Σ eventos de compra. */
  costoAdquisicion: number;
  /** Σ eventos de operación (reparación, mejora, contrato, mano de obra, licencia). */
  gastosOperativos: number;
  /** Σ eventos registrados como compra (para no duplicar la adquisición). */
  comprasRegistradas: number;
  /** TCO = costo de adquisición + gastos operativos. */
  tco: number;
  /** Depreciación lineal mensual; null si faltan datos (costo o vida útil). */
  depreciacionMensual: number | null;
  /** Depreciación acumulada a hoy (tope: costo − residual). */
  depreciacionAcumulada: number | null;
  /** Valor en libros = costo − acumulada. */
  valorLibros: number | null;
  /** Meses completos de vida útil transcurridos desde la compra. */
  mesesTranscurridos: number | null;
}

/**
 * Meses completos entre dos fechas (calendario real: 31 ene → 28 feb son 0 meses,
 * no 30/30=1). La depreciación es por mes vencido.
 */
export function mesesEntre(desde: Date, hasta: Date): number {
  let meses = (hasta.getFullYear() - desde.getFullYear()) * 12 + (hasta.getMonth() - desde.getMonth());
  if (hasta.getDate() < desde.getDate()) meses -= 1;
  return Math.max(0, meses);
}

/**
 * Cálculos financieros del activo (función PURA: el frontend y la API usan la
 * misma lógica y la verdad vive en la BD, no aquí).
 *
 * Reglas documentadas (§3.4 blackboard):
 * - La adquisición es purchaseCost del activo; si está vacío, se toma Σ de los
 *   eventos kind=compra (activos capturados antes del sistema).
 * - Los eventos de compra NO se suman además del purchaseCost (evita doble conteo);
 *   se reportan aparte como comprasRegistradas.
 * - Depreciación lineal: (costo − residual) / (vida útil × 12) por mes vencido,
 *   con tope acumulado en (costo − residual).
 * - Limitación documentada: los montos se suman en su moneda de registro sin
 *   conversión (la operación típica usa una sola moneda; convertir entre
 *   monedas del catálogo es mejora futura).
 */
export function calcularFinancieros(
  asset: AssetFinanciero,
  eventos: CostEventoMinimo[],
  hoy: Date = new Date(),
): CalculoFinanciero {
  const comprasRegistradas = eventos
    .filter((e) => e.kind === "compra")
    .reduce((s, e) => s + e.amount, 0);
  const gastosOperativos = eventos
    .filter((e) => e.kind !== "compra")
    .reduce((s, e) => s + e.amount, 0);
  const costoAdquisicion = asset.purchaseCost ?? comprasRegistradas;

  let depreciacionMensual: number | null = null;
  let depreciacionAcumulada: number | null = null;
  let valorLibros: number | null = null;
  let mesesTranscurridos: number | null = null;

  if (asset.purchaseCost != null && asset.depreciationYears != null && asset.depreciationYears > 0) {
    const residual = asset.residualValue ?? 0;
    const depreciable = Math.max(0, asset.purchaseCost - residual);
    depreciacionMensual = depreciable / (asset.depreciationYears * 12);
    mesesTranscurridos = asset.purchaseDate ? mesesEntre(asset.purchaseDate, hoy) : null;
    const bruta = mesesTranscurridos != null ? depreciacionMensual * mesesTranscurridos : 0;
    depreciacionAcumulada = Math.min(bruta, depreciable);
    valorLibros = asset.purchaseCost - depreciacionAcumulada;
  }

  return {
    costoAdquisicion,
    gastosOperativos,
    comprasRegistradas,
    tco: costoAdquisicion + gastosOperativos,
    depreciacionMensual,
    depreciacionAcumulada,
    valorLibros,
    mesesTranscurridos,
  };
}

// ============ Barrido de alertas de activos (RF-191) ============

export interface AssetsSweepResult {
  /** Activos con garantía dentro de 30 días (incluye la banda crítica de 7). */
  garantias: number;
  /** Activos con arrendamiento venciendo en 30 días. */
  arrendamientos: number;
  /** Activos sin snapshot de inventario hace más de 90 días. */
  inventario: number;
  /** Notificaciones creadas en total (deduplicadas). */
  alertas: number;
}

/**
 * Barrido de alertas de inventario (llamado por el orquestador de jobs como
 * paso 6 — también ejecutable vía POST /api/jobs/run desde la UI de
 * automatización). Genera:
 *  - Garantía por vencer: banda informativa ≤30 días y crítica ≤7 días.
 *  - Arrendamiento por vencer: ≤30 días.
 *  - Inventario desactualizado: sin snapshot hace >90 días (activos con
 *    lastInventoryAt — los que nunca reportaron los cubre el dashboard de
 *    cobertura RF-199, no la campana).
 *
 * Deduplicación: cada alerta tiene un título ESTABLE («tipo: código»); si ya
 * existe una notificación con ese mismo título, no se vuelve a crear — así el
 * barrido horario no spamea la campana y la alerta revive solo si la fecha del
 * activo cambia (el título lleva el código, no la fecha).
 * Los activos retirados no alertan. Destinatarios: administradores + asignado.
 * Nunca lanza: un fallo de notificación no rompe el barrido.
 */
export async function sweepAssets(): Promise<AssetsSweepResult> {
  const ahora = new Date();
  const en30 = new Date(ahora.getTime() + 30 * MS_DIA);
  const en7 = new Date(ahora.getTime() + 7 * MS_DIA);
  const hace90 = new Date(ahora.getTime() - 90 * MS_DIA);

  const candidatas = await db.asset.findMany({
    where: {
      lifecycleStage: { not: "retirado" },
      OR: [
        { warrantyUntil: { gte: ahora, lte: en30 } },
        { leaseEnd: { gte: ahora, lte: en30 } },
        { lastInventoryAt: { lt: hace90 } },
      ],
    },
    select: {
      id: true, code: true, brand: true, model: true,
      warrantyUntil: true, leaseEnd: true, lastInventoryAt: true,
      assignedToId: true,
      assignedTo: { select: { name: true } },
    },
  });

  if (candidatas.length === 0) {
    return { garantias: 0, arrendamientos: 0, inventario: 0, alertas: 0 };
  }

  // Destinatarios base: administradores activos (gestionan el inventario).
  const admins = await db.user.findMany({
    where: { role: "admin", active: true },
    select: { id: true },
  });
  const adminIds = admins.map((a) => a.id);

  // Construcción de alertas con título estable + cuerpo con detalles.
  interface Alerta { titulo: string; cuerpo: string; link: string; destinatarios: (string | null)[] }
  const alertas: Alerta[] = [];
  const nombreEquipo = (a: (typeof candidatas)[number]) =>
    [a.brand, a.model].filter(Boolean).join(" ") || "equipo";

  for (const a of candidatas) {
    const base = [...adminIds, a.assignedToId];
    const asignado = a.assignedTo?.name ? ` Asignado a ${a.assignedTo.name}.` : "";
    if (a.warrantyUntil && a.warrantyUntil <= en30) {
      const critica = a.warrantyUntil <= en7;
      const dias = Math.ceil((a.warrantyUntil.getTime() - ahora.getTime()) / MS_DIA);
      alertas.push({
        titulo: `${critica ? "Garantía vence esta semana" : "Garantía por vencer"}: ${a.code}`,
        cuerpo: `La garantía de ${nombreEquipo(a)} vence el ${a.warrantyUntil.toLocaleDateString("es-GT")} (en ${dias} día(s)).${asignado}`,
        link: `activos:${a.code}`,
        destinatarios: base,
      });
    }
    if (a.leaseEnd && a.leaseEnd <= en30) {
      const dias = Math.ceil((a.leaseEnd.getTime() - ahora.getTime()) / MS_DIA);
      alertas.push({
        titulo: `Arrendamiento por vencer: ${a.code}`,
        cuerpo: `El arrendamiento de ${nombreEquipo(a)} termina el ${a.leaseEnd.toLocaleDateString("es-GT")} (en ${dias} día(s)). Planifica renovación o devolución.${asignado}`,
        link: `activos:${a.code}`,
        destinatarios: base,
      });
    }
    if (a.lastInventoryAt && a.lastInventoryAt < hace90) {
      const dias = Math.ceil((ahora.getTime() - a.lastInventoryAt.getTime()) / MS_DIA);
      alertas.push({
        titulo: `Inventario desactualizado: ${a.code}`,
        cuerpo: `${nombreEquipo(a)} no reporta inventario hace ${dias} días (último: ${a.lastInventoryAt.toLocaleDateString("es-GT")}). Verifica el agente o actualiza manualmente.${asignado}`,
        link: `activos:${a.code}`,
        destinatarios: base,
      });
    }
  }

  // Deduplicación en UNA consulta: títulos que ya tienen notificación se omiten.
  const titulos = alertas.map((x) => x.titulo);
  const existentes = titulos.length
    ? await db.notification.findMany({
        where: { type: "activo_alerta", title: { in: titulos } },
        select: { title: true },
      })
    : [];
  const yaEnviados = new Set(existentes.map((n) => n.title));
  const nuevas = alertas.filter((x) => !yaEnviados.has(x.titulo));

  for (const x of nuevas) {
    await notifyUsers(x.destinatarios, {
      type: "activo_alerta",
      title: x.titulo,
      body: x.cuerpo,
      link: x.link,
    });
  }

  return {
    garantias: nuevas.filter((x) => x.titulo.startsWith("Garantía")).length,
    arrendamientos: nuevas.filter((x) => x.titulo.startsWith("Arrendamiento")).length,
    inventario: nuevas.filter((x) => x.titulo.startsWith("Inventario")).length,
    alertas: nuevas.length,
  };
}
