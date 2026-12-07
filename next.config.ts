import type { NextConfig } from "next";

/**
 * (v5.0.1, RS-17) Cabeceras de seguridad HTTP para TODAS las respuestas.
 *
 * DECISIÓN DE PRODUCTO — sin X-Frame-Options ni frame-ancestors: la consola
 * DEBE seguir siendo embebible en el iframe del Preview Panel (requisito del
 * producto), por lo que se omite expresamente cualquier política de
 * enmarcado. El resto de cabeceras sí aplica de forma global.
 *
 * Limitaciones documentadas de la CSP:
 *  · script-src incluye 'unsafe-eval' porque el dev server de Next.js lo
 *    requiere para HMR/React Refresh (en producción el bundle standalone no
 *    lo necesita, pero mantener una sola política evita divergencias).
 *  · 'unsafe-inline' en script-src/style-src: Next inyecta scripts y estilos
 *    inline sin nonce (bootstrap de hydration + CSS crítico). Una CSP con
 *    nonce requeriría middleware que reescriba el HTML — anotado como deuda.
 *  · HSTS se envía siempre; los navegadores la IGNORAN sobre HTTP local
 *    (dev :3000) y solo la aplican tras el gateway HTTPS (Caddy/borde TLS).
 */
const securityHeaders = [
  { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  {
    key: "Content-Security-Policy",
    value: [
      "default-src 'self'",
      "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob:",
      "font-src 'self' data:",
      "connect-src 'self' ws: wss:",
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      // Sin frame-ancestors a propósito: ver DECISIÓN DE PRODUCTO arriba.
    ].join("; "),
  },
];

const nextConfig: NextConfig = {
  output: "standalone",
  // (v5.0.1, RS-17) No revelar el fingerprint X-Powered-By: Next.js.
  poweredByHeader: false,
  async headers() {
    return [
      {
        source: "/:path*",
        headers: securityHeaders,
      },
    ];
  },
  typescript: {
    ignoreBuildErrors: true,
  },
  reactStrictMode: false,
};

export default nextConfig;
