/**
 * Nexo TI — Autenticación (v2.1)
 * - Contraseñas: scrypt con salt aleatorio por usuario (formato "scrypt:salt:hash")
 * - Sesiones: cookie firmada HMAC-SHA256 (HttpOnly) con payload base64url
 * - Sin dependencias externas: solo node:crypto
 */
import { createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { readFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { dbPath } from "@/lib/nexoti/paths";

export const SESSION_COOKIE = "nexoti_session";
export const SESSION_TTL_HOURS = 8;

export interface SessionUser {
  id: string;
  name: string;
  email: string;
  role: string; // admin | agente | solicitante
  exp: number; // epoch ms
  // v4.8 (RF-159): sesión emitida bajo política 2FA obligatoria mientras el
  // usuario está dentro de su periodo de gracia SIN segundo factor configurado
  // (el resto de la API la bloquea salvo el flujo de configuración del 2FA).
  // Opcional a propósito: los tokens firmados antes de v4.8 no traen el campo
  // y siguen siendo válidos como sesiones plenas (retrocompatibilidad).
  twoFaPending?: boolean;
  // v5.0.1 (RS-12, T5004-b): sesión emitida para una cuenta con
  // `mustChangePassword=true` (contraseña de fábrica del root —H-4— o cambio
  // forzado por un administrador). El resto de la API la bloquea con 403
  // `cambio_password_pendiente` salvo las rutas del propio flujo
  // (/api/auth/me, /api/auth/logout, /api/auth/change-password). Opcional a
  // propósito, mismo criterio de retrocompatibilidad que twoFaPending: los
  // tokens firmados antes de v5.0.1 no traen el campo y siguen válidos hasta
  // su expiración (TTL 8 h).
  mustChangePassword?: boolean;
}

// ---------- Contraseñas (scrypt) ----------

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString("hex");
  const hash = scryptSync(password, salt, 64).toString("hex");
  return `scrypt:${salt}:${hash}`;
}

export function verifyPassword(password: string, stored: string | null | undefined): boolean {
  if (!stored) return false;
  const parts = stored.split(":");
  if (parts.length !== 3 || parts[0] !== "scrypt") return false;
  const [, salt, hash] = parts;
  try {
    const computed = scryptSync(password, salt, 64);
    const expected = Buffer.from(hash, "hex");
    return computed.length === expected.length && timingSafeEqual(computed, expected);
  } catch {
    return false;
  }
}

// ---------- Secreto de sesión ----------

// v5.1.5 (RF-211): el secreto se memoiza UNA VEZ por proceso. ANTES cada
// verifySessionToken/signSession hacía existsSync+readFileSync — 2-4 syscalls
// síncronos POR PETICIÓN en TODA la API autenticada (y 2 más por firma SSO).
// La rotación del archivo ya exige reinicio de todos modos (las cookies
// firmadas con el secreto anterior viven hasta 8 h: no hay rotación en caliente).
let cachedSessionSecret: string | null = null;

function getSessionSecret(): string {
  if (cachedSessionSecret !== null) return cachedSessionSecret;
  // v4.4.4 (RF-104): raíz por NEXOTI_ROOT (paridad con el chat-service). En
  // Docker el cwd de la app standalone es /app/app y el secreto DEBE vivir en
  // el volumen /app/db aunque los symlinks de imagen fallen silenciosamente.
  const dir = dbPath("security");
  const file = path.join(dir, "session-secret");
  if (!existsSync(file)) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(file, randomBytes(48).toString("hex"));
  }
  cachedSessionSecret = readFileSync(file, "utf8").trim();
  return cachedSessionSecret;
}

/**
 * Clave HMAC del servidor (v4.4.2, RF-100): el mismo secreto de las sesiones
 * firma los retos del captcha del auto-registro — un único material de clave
 * operado, sin secretos adicionales que rotar.
 */
export function getServerHmacKey(): string {
  return getSessionSecret();
}

// ---------- Tokens de sesión (HMAC firmado) ----------

function b64url(input: string | Buffer): string {
  return Buffer.from(input).toString("base64url");
}

export function signSession(user: Omit<SessionUser, "exp">): { token: string; maxAgeSeconds: number } {
  const payload: SessionUser = {
    ...user,
    exp: Date.now() + SESSION_TTL_HOURS * 3600_000,
  };
  const body = b64url(JSON.stringify(payload));
  const sig = createHmac("sha256", getSessionSecret()).update(body).digest("base64url");
  return { token: `${body}.${sig}`, maxAgeSeconds: SESSION_TTL_HOURS * 3600 };
}

export function verifySessionToken(token: string | undefined | null): SessionUser | null {
  if (!token || !token.includes(".")) return null;
  const [body, sig] = token.split(".");
  if (!body || !sig) return null;
  const expected = createHmac("sha256", getSessionSecret()).update(body).digest("base64url");
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as SessionUser;
    if (!payload?.id || typeof payload.exp !== "number" || payload.exp < Date.now()) return null;
    return payload;
  } catch {
    return null;
  }
}

/**
 * Extrae la sesión de un Request (route handlers) por cualquiera de los dos
 * canales soportados (v2.1.1):
 *  1. Cabecera `Authorization: Bearer <token>` — imprescindible cuando la app
 *     corre embebida en un iframe de otro origen (live preview), donde el
 *     navegador descarta las cookies SameSite=Lax.
 *  2. Cookie HttpOnly `nexoti_session` — navegación normal.
 * Ambos transportan el mismo token firmado HMAC-SHA256.
 */
export function getSessionFromRequest(req: Request): SessionUser | null {
  const authHeader = req.headers.get("authorization");
  if (authHeader?.startsWith("Bearer ")) {
    const user = verifySessionToken(authHeader.slice(7).trim());
    if (user) return user;
  }
  const cookieHeader = req.headers.get("cookie") ?? "";
  const match = cookieHeader
    .split(";")
    .map((c) => c.trim())
    .find((c) => c.startsWith(`${SESSION_COOKIE}=`));
  if (!match) return null;
  const token = decodeURIComponent(match.slice(SESSION_COOKIE.length + 1));
  return verifySessionToken(token);
}

/** Respuesta 401 estándar para endpoints protegidos. */
export function unauthorized(): Response {
  return Response.json({ error: "No autenticado" }, { status: 401 });
}

/** Respuesta 403 estándar para endpoints solo-admin. */
export function forbidden(): Response {
  return Response.json({ error: "Requiere rol de administrador" }, { status: 403 });
}

export function isAdmin(session: SessionUser | null): boolean {
  return session?.role === "admin";
}

/** Personal TI: admin o agente (v4.4.2, RF-99). */
export function isStaff(session: SessionUser | null): boolean {
  return session?.role === "admin" || session?.role === "agente";
}

// ---------- Guards reutilizables para route handlers (v4.4.2, RF-99) ----------
//
// Patrón de uso (devuelve la respuesta 401/403 O la sesión):
//
//   const guard = requireAdmin(req);
//   if (guard instanceof Response) return guard;
//   const session = guard; // SessionUser
//
// Antes de v4.4.2 cada ruta validaba a mano (o no validaba): la auditoría
// encontró rutas de escritura sin NINGÚN guard (POST /api/users permitía
// crear administradores a un llamador anónimo) y reportes gerenciales
// públicos. Estos helpers concentran la política en un único lugar.

export type SessionGuard = SessionUser | Response;

/** Opciones de los guards (v4.8, RF-159). */
export interface SessionOptions {
  /** Permite pasar el guard con una sesión marcada `twoFaPending` (usar SOLO
   *  en las rutas del propio flujo de configuración del 2FA, /api/auth/me y
   *  /api/auth/logout — jamás en APIs de negocio). */
  allowTwoFaPending?: boolean;
  /** Permite pasar el guard con una sesión marcada `mustChangePassword`
   *  (v5.0.1, RS-12). Usar SOLO en /api/auth/me, /api/auth/logout y
   *  /api/auth/change-password — jamás en APIs de negocio. */
  allowPasswordPending?: boolean;
}

/** Exige sesión válida (cualquier rol). */
export function requireSession(req: Request, opts?: SessionOptions): SessionGuard {
  const session = getSessionFromRequest(req);
  if (!session) return unauthorized();
  // v4.8 (RF-159): una sesión pendiente de configurar el segundo factor solo
  // circula por las rutas que explícitamente lo permiten; el resto de la API
  // responde 403 con el código neutro `two_fa_pending` hasta completar el factor.
  if (session.twoFaPending === true && !opts?.allowTwoFaPending) {
    return Response.json(
      { error: "Verificación en dos pasos pendiente de configuración", code: "two_fa_pending" },
      { status: 403 }
    );
  }
  // v5.0.1 (RS-12, H-4): mismo patrón que twoFaPending — una sesión cuya cuenta
  // debe rotar su contraseña (root con clave de fábrica o cambio forzado por
  // admin) solo circula por las rutas que explícitamente lo permiten; el resto
  // de la API responde 403 con el código `cambio_password_pendiente` hasta
  // completar el cambio. Antes de v5.0.1 el cerrojo era solo un diálogo de UI:
  // la API emitía sesiones plenas (incl. root) a cuentas con contraseña
  // conocida/pendiente de rotar.
  if (session.mustChangePassword === true && !opts?.allowPasswordPending) {
    return Response.json(
      { error: "Debes cambiar tu contraseña antes de continuar", code: "cambio_password_pendiente" },
      { status: 403 }
    );
  }
  return session;
}

/** Exige personal TI (admin o agente). */
export function requireStaff(req: Request, opts?: SessionOptions): SessionGuard {
  // Delega en requireSession → hereda el bloqueo de sesiones twoFaPending (v4.8).
  const guard = requireSession(req, opts);
  if (guard instanceof Response) return guard;
  if (!isStaff(guard)) {
    return Response.json({ error: "Requiere personal TI (administrador o agente)" }, { status: 403 });
  }
  return guard;
}

/** Exige administrador. */
export function requireAdmin(req: Request, opts?: SessionOptions): SessionGuard {
  // Delega en requireSession → hereda el bloqueo de sesiones twoFaPending (v4.8).
  const guard = requireSession(req, opts);
  if (guard instanceof Response) return guard;
  if (!isAdmin(guard)) return forbidden();
  return guard;
}
