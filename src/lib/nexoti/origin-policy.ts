/**
 * Nexo TI — Núcleo PURO de la política anti-CSRF · v5.1.5 (RF-213)
 * ============================================================================
 * Extraído 1:1 de src/middleware.ts (RF-206/RF-207) SIN cambio de
 * comportamiento para poder verificarlo con PRUEBAS DE PROPIEDADES
 * (props/origen.test.ts, fast-check): cada decisión del middleware es una
 * función total sobre datos planos de cabecera — sin NextRequest, sin I/O.
 * El middleware sigue siendo el único punto de aplicación (edge runtime);
 * esta es su lógica, aislada y verificable.
 *
 * Regla (en orden de evaluación, idéntica al middleware histórico):
 *  1. GET/HEAD/OPTIONS → pasa (lecturas sin efecto lateral).
 *  2. `Sec-Fetch-Site: same-origin` → pasa (atestación del navegador, RF-207:
 *     cabecera PROHIBIDA — ningún JS puede fijarla — inmune a proxies que
 *     reescriben Host; `same-site`/`none` NO se aceptan).
 *  3. Sin cabecera Origin → pasa (curl / servidor-a-servidor: sin cookies
 *     ambientales no hay escenario CSRF).
 *  4. `Origin: null` (iframe sandboxeada, RF-206) → pasa SOLO sin cookies;
 *     null + cookies → rechaza (las cookies de sesión son SameSite=Lax).
 *  5. Origin malformado → rechaza (cerrar en falso es más seguro).
 *  6. Host del Origin (case-insensitive, esquema ignorado: el gateway
 *     termina TLS) ∈ {Host, X-Forwarded-Host (CSV), orígenes extra de
 *     operaciones} → pasa.
 *  7. Deriva de puertos tras gateway doble (RF-206): mismo hostname, puerto
 *     distinto → pasa.
 *  8. Cualquier otra cosa → rechaza («host de origen distinto»).
 */
import { NextResponse } from "next/server";

/** Entrada de decisión: cabeceras planas, sin dependencias de runtime. */
export interface PeticionOrigen {
  /** Método HTTP (se normaliza a mayúsculas antes de comparar). */
  metodo: string;
  /** Origin tal cual llega (null = ausente). */
  origin: string | null;
  /** Sec-Fetch-Site tal cual llega (null = ausente). */
  secFetchSite: string | null;
  /** Cabecera Host (puede venir como lista CSV en X-Forwarded-Host). */
  host: string | null;
  xForwardedHost: string | null;
  /** Cabecera Cookie (presencia de credenciales ambientales). */
  cookie: string | null;
  /** Hosts adicionales fijados por operaciones (ORIGENES_PERMITIDOS ya
   *  parseados: cada entrada puede ser host[:puerto] o URL completa). */
  origenesPermitidos: string[];
}

export type DecisionOrigen =
  | { permitir: true }
  | { permitir: false; motivo: string };

/**
 * Normaliza una cabecera de host (Host / X-Forwarded-Host / allowlist) a la
 * lista de valores `host:puerto` en minúsculas que se aceptan. El CSV de
 * X-Forwarded-Host (cadena de proxies) acepta cualquiera de sus elementos.
 */
export function headerHosts(value: string | null): string[] {
  if (!value) return [];
  return value
    .split(",")
    .map((v) => v.trim().toLowerCase())
    .filter(Boolean);
}

/** Quita el sufijo `:puerto` de un host (deja intacto IPv6 entre corchetes). */
export function stripPort(host: string): string {
  return host.replace(/:\d+$/, "");
}

/**
 * Normaliza una entrada de la allowlist: URL completa → su host (con puerto
 * si lo trae); cualquier otra cosa se usa tal cual (ya lowercase por
 * headerHosts). Entradas con `://` malformado caen al valor literal —
 * idéntico al comportamiento pre-extracción.
 */
function normalizarEntrada(entry: string): string {
  try {
    return entry.includes("://") ? new URL(entry).host.toLowerCase() : entry;
  } catch {
    return entry;
  }
}

/** Decide si una mutación pasa la política de origen. Función PURA. */
export function evaluarOrigen(p: PeticionOrigen): DecisionOrigen {
  const metodo = p.metodo.toUpperCase();
  // 1. Lecturas y preflight: sin efecto lateral, pasan sin validación.
  if (metodo === "GET" || metodo === "HEAD" || metodo === "OPTIONS") {
    return { permitir: true };
  }

  // 2. Atestación del navegador (RF-207): el propio navegador garantiza que
  //    la petición nace del mismo origen que la URL solicitada.
  if (p.secFetchSite === "same-origin") {
    return { permitir: true };
  }

  // 3. Sin Origin → cliente no-navegador: sin cookies ambientales no hay CSRF.
  if (!p.origin) {
    return { permitir: true };
  }

  // 4. Origin null (iframe sandboxeada, RF-206): aceptar SOLO sin cookies.
  if (p.origin === "null") {
    const tieneCookies = Boolean(p.cookie && p.cookie.trim().length > 0);
    return tieneCookies
      ? { permitir: false, motivo: "origen null con cookies" }
      : { permitir: true };
  }

  // 5. Host del Origin: un Origin malformado se rechaza (fail-closed).
  let originHost: string | null = null;
  try {
    originHost = new URL(p.origin).host.toLowerCase();
  } catch {
    return { permitir: false, motivo: "origen malformado" };
  }
  if (!originHost) return { permitir: false, motivo: "origen vacío" };

  // 6. Aceptación exacta: host:puerto (case-insensitive) del Origin en la
  //    lista de hosts legítimos de la petición.
  const allowedHosts = new Set<string>([
    ...headerHosts(p.host),
    ...headerHosts(p.xForwardedHost),
    ...p.origenesPermitidos.map(normalizarEntrada),
  ]);
  if (allowedHosts.size > 0 && allowedHosts.has(originHost)) {
    return { permitir: true };
  }

  // 7. Deriva de puertos tras gateway doble (RF-206): mismo hostname.
  const originName = stripPort(originHost);
  const mismoHostname = Array.from(allowedHosts).some((h) => stripPort(h) === originName);
  if (allowedHosts.size > 0 && mismoHostname) {
    return { permitir: true };
  }

  // 8. Rechazo estándar.
  return { permitir: false, motivo: "host de origen distinto" };
}

/**
 * Constructor de respuesta de rechazo (el middleware lo usa tal cual): el
 * 403 incluye el origen y la atestación recibidos (solo datos que el propio
 * solicitante envió — cero fuga de información) y deja el detalle COMPLETO
 * en el log del servidor (recomendación R1 de la auditoría T5123).
 */
export function rechazarOrigen(detalle: {
  origin: string | null;
  host: string | null;
  xForwardedHost: string | null;
  secFetchSite: string | null;
  path: string;
  motivo: string;
}): NextResponse {
  const leido = (v: string | null) => v ?? "-";
  console.warn(
    `[origin] rechazo (${detalle.motivo}): origin=${leido(detalle.origin)} host=${leido(detalle.host)} xfh=${leido(detalle.xForwardedHost)} sec-fetch-site=${leido(detalle.secFetchSite)} path=${detalle.path}`
  );
  return NextResponse.json(
    {
      error: `Origen no permitido (${detalle.motivo}). Diagnóstico: origin=${leido(detalle.origin)} sec-fetch-site=${leido(detalle.secFetchSite)}`,
      code: "origin_no_permitido",
      motivo: detalle.motivo,
    },
    { status: 403 }
  );
}
