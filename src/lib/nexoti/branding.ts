// Nexo TI — Personalización de marca (branding) del portal y login
// Constantes compartidas entre servidor (API /api/settings) y cliente
// (portal-view, admin-branding). Sin "use client": es un módulo neutro.
export interface BrandingSettings {
  company_name: string;
  logo_dataurl: string;
  hero_title: string;
  hero_subtitle: string;
  accent_color: string;
  footer_text: string;
  support_email: string;
  login_message: string;
}

export const BRANDING_DEFAULTS: BrandingSettings = {
  company_name: "Nexo TI",
  // Logo corporativo por defecto (asset público; las empresas pueden reemplazarlo
  // desde Administración → Personalización subiendo su propio logo como data-URL).
  logo_dataurl: "/nexoti-logo.png",
  hero_title: "Centro de soporte tecnológico",
  hero_subtitle:
    "Abre un ticket, consulta el estado de tus solicitudes y explora nuestra base de conocimiento.",
  accent_color: "#042556",
  footer_text: "Departamento de Informática",
  support_email: "soporte@nexoti.gt",
  login_message: "Bienvenido",
};

export const BRANDING_KEYS = Object.keys(BRANDING_DEFAULTS) as (keyof BrandingSettings)[];

/** Longitud máxima por clave (logo_dataurl admite data-URLs de imagen grandes). */
export const BRANDING_MAX_LENGTH: Record<keyof BrandingSettings, number> = {
  company_name: 5000,
  logo_dataurl: 400_000,
  hero_title: 5000,
  hero_subtitle: 5000,
  accent_color: 5000,
  footer_text: 5000,
  support_email: 5000,
  login_message: 5000,
};

/** Colores de acento sugeridos (marca navy + paleta sobria coherente). */
export const BRANDING_ACCENT_SWATCHES = [
  "#042556", // navy de marca
  "#0f766e", // teal oscuro
  "#047857", // verde esmeralda
  "#b45309", // ámbar quemado
  "#be123c", // granate
  "#6d28d9", // violeta profundo
] as const;

/** Fusiona filas de Setting con los defaults (solo claves conocidas). */
export function mergeBranding(rows: { key: string; value: string }[]): BrandingSettings {
  const settings: BrandingSettings = { ...BRANDING_DEFAULTS };
  for (const row of rows) {
    if ((BRANDING_KEYS as string[]).includes(row.key)) {
      settings[row.key as keyof BrandingSettings] = row.value;
    }
  }
  return settings;
}

/** Aclara (pct > 0) u oscurece (pct < 0) un color hex #RRGGBB (pct ∈ [-1, 1]). */
export function shadeHex(hex: string, pct: number): string {
  const m = /^#([0-9a-fA-F]{6})$/.exec(hex.trim());
  if (!m) return hex;
  const n = parseInt(m[1]!, 16);
  const t = pct < 0 ? 1 + pct : 1;
  const shade = (v: number) =>
    Math.max(0, Math.min(255, Math.round(pct >= 0 ? v + (255 - v) * pct : v * t)));
  const r = shade((n >> 16) & 255);
  const g = shade((n >> 8) & 255);
  const b = shade(n & 255);
  return `#${((r << 16) | (g << 8) | b).toString(16).padStart(6, "0")}`;
}
