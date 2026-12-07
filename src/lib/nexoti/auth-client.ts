"use client";

/**
 * Nexo TI — Almacén de token de sesión (lado cliente) · v2.1.1
 *
 * PROBLEMA QUE RESUELVE: en el "live preview" la app corre dentro de un iframe
 * de otro origen. Los navegadores descartan cookies `SameSite=Lax` en contextos
 * de terceros, por lo que aunque /api/auth/login responda 200, la cookie nunca
 * se guarda y /api/auth/me devuelve 401 (bucle de login).
 *
 * SOLUCIÓN (doble canal):
 *  1. Cookie firmada HttpOnly (canal clásico, para navegación normal).
 *  2. Token Bearer guardado en localStorage (particionado en iframes) que se
 *     adjunta automáticamente a TODA petición `/api/...` mediante un parche
 *     idempotente de window.fetch. El servidor acepta ambos canales.
 *
 * El token es el mismo payload firmado HMAC-SHA256 que viaja en la cookie;
 * su falsificación es inviable sin el secreto del servidor.
 */

const TOKEN_KEY = "nexoti_token";

/** Token en memoria (respaldo si localStorage está bloqueado por el navegador). */
let memoryToken: string | null = null;

export function setAuthToken(token: string | null): void {
  memoryToken = token;
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    // localStorage bloqueado (iframe con política estricta) → queda el respaldo en memoria
  }
}

export function getAuthToken(): string | null {
  if (memoryToken) return memoryToken;
  try {
    memoryToken = localStorage.getItem(TOKEN_KEY);
  } catch {
    // sin acceso a localStorage → solo memoria
  }
  return memoryToken;
}

/**
 * (v4.8, RF-159) Reemplaza el token de sesión tras completar la activación del
 * doble factor desde una sesión MARCADA (twoFaPending): /api/auth/2fa/enable
 * responde con un token NUEVO sin el claim y el cliente debe canjiarlo por el
 * pendiente ANTES de refrescar la sesión (si no, /api/auth/me seguiría viendo
 * la sesión bloqueada). Es el mismo almacenamiento que usa el login — solo un
 * nombre explícito para el flujo del cerrojo de configuración (T2005).
 */
export function setSessionToken(token: string): void {
  setAuthToken(token);
}

// ---------- Parche global de fetch (idempotente) ----------

let installed = false;

/**
 * Intercepta window.fetch para adjuntar `Authorization: Bearer <token>` a toda
 * petición relativa `/api/...` que aún no traiga cabecera Authorization.
 * Así quedan cubiertos tanto el helper api() como los fetch directos de
 * componentes y hooks. Se instala una sola vez, antes del primer render.
 */
export function installFetchAuth(): void {
  if (installed || typeof window === "undefined") return;
  installed = true;

  const originalFetch = window.fetch.bind(window);
  const hasAuthorization = (h: HeadersInit | undefined): boolean => {
    if (!h) return false;
    try {
      return new Headers(h).has("Authorization");
    } catch {
      return false;
    }
  };

  // v5.1.5 (RF-213): el cast preserva el contrato completo de window.fetch —
  // @types/node (traído por bun-types tras ajustar dependencias) intersecta el
  // tipo global de fetch con sus propiedades estáticas, y una función plana
  // no es asignable a esa intersección. El wrapper mantiene el comportamiento
  // idéntico (mismos argumentos, mismo retorno).
  window.fetch = ((input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const token = getAuthToken();
    if (!token) return originalFetch(input, init);

    try {
      // Solo peticiones internas de API con ruta relativa (regla del gateway:
      // jamás se usan URLs absolutas en el cliente de este proyecto).
      if (typeof input === "string" && input.startsWith("/api/") && !hasAuthorization(init?.headers)) {
        const headers = new Headers(init?.headers || undefined);
        headers.set("Authorization", `Bearer ${token}`);
        return originalFetch(input, { ...init, headers });
      }
    } catch {
      // ante cualquier duda, no interferir con la petición original
    }
    return originalFetch(input, init);
  }) as typeof window.fetch;
}
