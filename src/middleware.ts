// Nexo TI — Middleware anti-CSRF (v5.0.1, RS-10, H-2) · T5004-b
// v5.1.1 (RF-206): tolerancia de origen para despliegues tras gateway doble
// y paneles de vista previa embebidos (parche del sandbox de demo).
// v5.1.2 (RF-207): atestación del navegador Sec-Fetch-Site — cubre proxies
// superiores que REESCRIBEN la cabecera Host (evidencia real del panel de
// vista previa: Origin=preview-chat…space-z.ai vs Host=ws-bdd…fcapp.run).
//
// Validación server-side de la cabecera `Origin` para TODA mutación de /api/*
// (método ≠ GET/HEAD/OPTIONS). Antes de v5.0.1 la única defensa CSRF era el
// atributo SameSite de la cookie — y tras el gateway HTTPS la cookie viajaba
// como `SameSite=None`, dejando TODA mutación expuesta (la auditoría T5002-c
// creó recursos cross-site con cookie ambiental: H-2).
//
// v5.1.5 (RF-213): la LÓGICA de decisión vive ahora en
// src/lib/nexoti/origin-policy.ts (núcleo puro, extraído 1:1 SIN cambio de
// comportamiento) para poder verificarla con PRUEBAS DE PROPIEDADES
// (props/origen.test.ts con fast-check). Este archivo queda como el punto de
// aplicación en el runtime de Edge: rutas exentas, lectura de cabeceras y
// del entorno, y respuesta de rechazo con autodiagnóstico. El análisis de
// seguridad completo de cada regla está en la cabecera de origin-policy.ts.
//
// Exentos: /api/auth/sso/callback (flujo OIDC protegido por state firmado
// + PKCE S256), /api/email-inbound (webhook protegido por token de
// servicio, RS-19) y las rutas del agente de inventario v5.1 (ingesta
// /api/agent/report y comandos /api/agent/commands* — token Bearer propio
// con hash SHA-256 en BD, sin cookies).
//
// NOTA edge-runtime: este archivo corre en el runtime de Edge — solo APIs
// estándar de Web; nada de node:fs/node:crypto. process.env SÍ está
// disponible (variables inyectadas al compilar).
import { NextRequest, NextResponse } from "next/server";
import { evaluarOrigen, headerHosts, rechazarOrigen } from "@/lib/nexoti/origin-policy";

/** Rutas de mutación exentas de la validación de Origin (protegidas por otros medios). */
const EXEMPT_PATHS = new Set<string>([
  "/api/auth/sso/callback", // OIDC: state firmado HMAC + PKCE S256 (v4.8)
  "/api/email-inbound", // webhook de correo: token de servicio dedicado (RS-19)
  "/api/agent/report", // v5.1 (RF-195): ingesta del agente de inventario — token Bearer propio (sha256 en BD), sin cookies
  "/api/agent/commands", // v5.1.4 (RF-210): consulta de comandos pendientes — token Bearer propio del agente, sin cookies
  "/api/agent/commands/result", // v5.1.4 (RF-210): reporte de resultado de comando — token Bearer propio del agente, sin cookies
]);

/**
 * v5.1.1 (RF-206): hosts adicionales fijados por operaciones vía la variable
 * de entorno `ORIGENES_PERMITIDOS` (se acepta también el nombre estándar
 * `ALLOWED_ORIGINS`). Formato: lista por comas; cada entrada puede ser un
 * host con o sin puerto, o una URL completa (se toma su host). Ejemplos
 * válidos: "preview.ejemplo.com", "https://panel.ejemplo.com, infra:8443".
 */
function extraAllowedHosts(): string[] {
  const raw = process.env.ORIGENES_PERMITIDOS ?? process.env.ALLOWED_ORIGINS ?? "";
  return headerHosts(raw);
}

export function middleware(req: NextRequest): NextResponse {
  const method = req.method.toUpperCase();
  // Lecturas y preflight: sin efecto lateral, pasan sin validación.
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") {
    return NextResponse.next();
  }

  // Rutas exentas (protegidas por otros controles criptográficos/de servicio).
  if (EXEMPT_PATHS.has(req.nextUrl.pathname)) {
    return NextResponse.next();
  }

  // v5.1.5 (RF-213): decisión pura delegada al núcleo verificable.
  const decision = evaluarOrigen({
    metodo: req.method,
    origin: req.headers.get("origin"),
    secFetchSite: req.headers.get("sec-fetch-site"),
    host: req.headers.get("host"),
    xForwardedHost: req.headers.get("x-forwarded-host"),
    cookie: req.headers.get("cookie"),
    origenesPermitidos: extraAllowedHosts(),
  });
  if (decision.permitir) {
    return NextResponse.next();
  }
  return rechazarOrigen({
    origin: req.headers.get("origin"),
    host: req.headers.get("host"),
    xForwardedHost: req.headers.get("x-forwarded-host"),
    secFetchSite: req.headers.get("sec-fetch-site"),
    path: req.nextUrl.pathname,
    motivo: decision.motivo,
  });
}

export const config = { matcher: "/api/:path*" };
