"use client";
// Nexo TI — Hooks de datos compartidos del sistema de ayuda integrada.
// Los consumen ContextualHelp (nivel 2, RF-129) y HelpTerm (nivel 3, RF-130):
// una sola petición de glosario alimenta a TODAS las instancias de HelpTerm
// (React Query deduplica por cache key) y cada payload contextual se cachea
// 5 minutos por módulo.
// (v4.5.1, RF-129/RF-130)
//
// Convenciones alineadas con src/lib/nexoti/hooks.ts (que NO se edita):
// retry 1 · refetchOnWindowFocus false · errores en español vía body.error.
// Aquí el fetch se hace con un wrapper propio para conservar el status HTTP
// en el error: la UI contextual necesita distinguir el 404 («módulo fuera
// del mapa») de un fallo de red/servidor.

import { useQuery } from "@tanstack/react-query";
import { installFetchAuth } from "@/lib/nexoti/auth-client";
import type { ContextualHelpPayload, GlossaryTerm } from "@/lib/nexoti/help/types";

// Parche Bearer idempotente (el mismo que instala use-auth al importarse):
// garantiza que las peticiones /api/help/** lleven sesión también en el live
// preview embebido, aunque el consumidor no importe use-auth por sí mismo.
installFetchAuth();

/** Error de /api/help/** que conserva el status HTTP. */
export class HelpApiError extends Error {
  readonly status: number;

  constructor(mensaje: string, status: number) {
    super(mensaje);
    this.name = "HelpApiError";
    this.status = status;
  }
}

interface GlosarioResponse {
  terminos: GlossaryTerm[];
}

/** GET JSON con el contrato de errores de la app (body.error en español);
 *  adjunta el status al error para que la UI pueda clasificarlo. */
async function pedirJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  const body = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    throw new HelpApiError(body.error || `Error ${res.status}`, res.status);
  }
  return body;
}

/** Retry estándar (1 reintento) salvo 4xx definitivos: 401/403/404 no se
 *  arreglan reintentando y solo retrasarían el mensaje hacia el usuario. */
function reintentoEstandar(failureCount: number, error: unknown): boolean {
  if (error instanceof HelpApiError && error.status >= 400 && error.status < 500) {
    return false;
  }
  return failureCount < 1;
}

const STALE_AYUDA = 5 * 60_000; // 5 min: glosario y mapa casi no cambian

/**
 * Glosario de términos, filtrable por módulo del mapa (?modulo=).
 * Cache key compartida ["help","glosario", modulo ?? ""]: todas las
 * instancias de HelpTerm sin filtro comparten exactamente la misma query —
 * una petición, N consumidores (deduplicación de React Query). `select`
 * entrega ya la lista de términos.
 */
export function useGlosario(modulo?: string) {
  const filtro = modulo?.trim() ?? "";
  return useQuery({
    queryKey: ["help", "glosario", filtro],
    queryFn: async (): Promise<GlosarioResponse> => {
      const url = filtro
        ? `/api/help/glosario?modulo=${encodeURIComponent(filtro)}`
        : "/api/help/glosario";
      const body = await pedirJson<GlosarioResponse>(url);
      // Payload degradado (glosario aún no escrito por T703): lista vacía.
      return { terminos: Array.isArray(body.terminos) ? body.terminos : [] };
    },
    select: (d) => d.terminos,
    staleTime: STALE_AYUDA,
    retry: reintentoEstandar,
    refetchOnWindowFocus: false,
  });
}

/**
 * Ayuda contextual de un módulo (mapa funcional + doc + conceptos).
 * Un 404 (módulo fuera del mapa, o mapa aún sin escribir) llega como
 * HelpApiError(status 404) para que la UI muestre el mensaje honesto
 * «No hay ayuda contextual para este módulo» en lugar del error genérico.
 */
export function useContextoAyuda(modulo: string) {
  return useQuery({
    queryKey: ["help", "contexto", modulo],
    queryFn: () =>
      pedirJson<ContextualHelpPayload>(`/api/help/context/${encodeURIComponent(modulo)}`),
    enabled: !!modulo,
    staleTime: STALE_AYUDA,
    retry: reintentoEstandar,
    refetchOnWindowFocus: false,
  });
}
