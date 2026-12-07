/**
 * Nexo TI — Modalidades de acceso del portal (v4.4.6, RF-115).
 *
 * Módulo CLIENT-SEGURO (sin imports de servidor): constantes y copy que
 * comparten el admin (radio-cards), el portal (gating de UI) y la API
 * (allowlist de PUT /api/settings). El lector de BD vive en server.ts.
 */

export const PORTAL_ACCESS_MODES = ["authenticated", "both", "public"] as const;
export type PortalAccessMode = (typeof PORTAL_ACCESS_MODES)[number];

/** Defecto adoptado (recomendación del cliente, alineada con osTicket). */
export const PORTAL_ACCESS_DEFAULT: PortalAccessMode = "both";

export function isPortalAccessMode(v: unknown): v is PortalAccessMode {
  return typeof v === "string" && (PORTAL_ACCESS_MODES as readonly string[]).includes(v);
}

interface ModeInfo {
  value: PortalAccessMode;
  label: string;
  hint: string;
  detail: string;
}

/** Copy de las radio-cards del admin (Administración → Centro de ayuda → Portal). */
export const PORTAL_ACCESS_MODE_INFO: ModeInfo[] = [
  {
    value: "authenticated",
    label: "Solo autenticados",
    hint: "Máximo control, sin tickets anónimos",
    detail:
      "Para crear tickets es obligatorio tener cuenta. Nadie reporta sin identificarse: útil cuando toda la base de usuarios es interna y conocida.",
  },
  {
    value: "both",
    label: "Autenticados y públicos",
    hint: "Recomendado — la más flexible",
    detail:
      "Conviven las dos vías: los clientes frecuentes usan su cuenta con historial completo y quien tiene una incidencia puntual reporta sin registrarse, recibiendo un enlace privado por correo.",
  },
  {
    value: "public",
    label: "Solo público",
    hint: "Sin fricción para el visitante",
    detail:
      "El formulario sin cuenta es la vía principal del portal. Seguirá disponible iniciar sesión para quien quiera consultar su historial, pero no se exige registro.",
  },
];

/** Matriz de capacidades (RF-115.4): qué puede hacer cada perfil en cada modalidad. */
export const PORTAL_CAPABILITY_MATRIX: Array<{
  capability: string;
  authenticated: string;
  anonymous: string;
}> = [
  { capability: "Crear tickets", authenticated: "Sí", anonymous: "Sí" },
  { capability: "Consultar tickets", authenticated: "Sí", anonymous: "Mediante enlace seguro" },
  { capability: "Consultar historial", authenticated: "Sí", anonymous: "No" },
  { capability: "Responder tickets", authenticated: "Sí", anonymous: "Mediante enlace seguro" },
  { capability: "Adjuntar archivos", authenticated: "Sí", anonymous: "Sí, con restricciones" },
  { capability: "Consultar todos sus tickets", authenticated: "Sí", anonymous: "No" },
];
