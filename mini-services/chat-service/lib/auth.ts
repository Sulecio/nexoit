/**
 * Nexo TI — chat-service · Verificación de sesión HMAC (v3.0)
 *
 * Réplica mínima e independiente del verificador de tokens de
 * `src/lib/nexoti/auth.ts` de la app Next (NO se importa: este mini-servicio
 * es un proyecto aparte, plan §2.4). Mismo formato:
 *   token = base64url(JSON {id,name,email,role,exp}) + "." + HMAC-SHA256(base64url)
 *
 * - El secreto se lee de `<raíz>/db/security/session-secret` compartido con la app.
 * - La raíz se resuelve con NEXOTI_ROOT o `path.resolve(cwd, "..", "..")`
 *   (cwd = mini-services/chat-service) y se VALIDA comprobando que existe el
 *   directorio `<raíz>/db` (agnóstico al motor, v4.4.1 R2: con MariaDB/MySQL
 *   no hay db/custom.db y la validación por archivo dejaba el chat en
 *   fail-closed); si no, fail-closed: verifySessionToken devuelve null
 *   y el middleware rechaza la conexión con "no_autenticado".
 * - Firma comparada con timingSafeEqual y exp verificada en cada handshake
 *   (la reconexión revalida el token, plan §2.4).
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

export interface SessionPayload {
  id: string;
  name: string;
  email: string;
  role: string;
  exp?: number;
  isRoot?: boolean;
}

/**
 * Resuelve la raíz del repo (cwd = mini-services/chat-service).
 *
 * Marcador agnóstico al motor (v4.4.1 R2): se valida el DIRECTORIO `db`
 * (uploads/secretos/bitácora existen con SQLite y con MariaDB/MySQL por igual);
 * el archivo db/custom.db solo existiría en SQLite y rompía la resolución de
 * raíz en despliegues Docker con MySQL (chat fail-closed + uploads nulos).
 */
export function resolveProjectRoot(): string | null {
  const root = process.env.NEXOTI_ROOT?.trim() || path.resolve(process.cwd(), "..", "..");
  return existsSync(path.join(root, "db")) ? root : null;
}

// Caché del secreto con invalidación por mtime (rotación sin reiniciar el servicio)
let secretCache: { value: string; mtimeMs: number } | null = null;

function getSessionSecret(): string | null {
  const root = resolveProjectRoot();
  if (!root) return null; // fail-closed
  const file = path.join(root, "db", "security", "session-secret");
  try {
    const mtimeMs = statSync(file).mtimeMs;
    if (secretCache && secretCache.mtimeMs === mtimeMs) return secretCache.value;
    const value = readFileSync(file, "utf8").trim();
    if (!value) return null;
    secretCache = { value, mtimeMs };
    return value;
  } catch {
    return null;
  }
}

/** Verifica firma + expiración. Devuelve null si algo falla (fail-closed). */
export function verifySessionToken(token: unknown): SessionPayload | null {
  if (typeof token !== "string" || !token.includes(".")) return null;
  const [body, sig] = token.split(".");
  if (!body || !sig) return null;
  const secret = getSessionSecret();
  if (!secret) return null;
  const expected = createHmac("sha256", secret).update(body).digest("base64url");
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as SessionPayload;
    if (!payload?.id || typeof payload.exp !== "number" || payload.exp < Date.now()) return null;
    return payload;
  } catch {
    return null;
  }
}

/**
 * Motivo EXACTO de un rechazo (v4.4.4, RF-104) — para logs operativos.
 * El mensaje de error al cliente sigue siendo el genérico "no_autenticado"
 * (no filtrar detalles), pero el operador deja de adivinar entre cuatro
 * causas distintas bajo un mismo "token inválido/expirado o configuración
 * no disponible": esa ambigüedad costó tres sesiones de diagnóstico al
 * chat de Docker (secreto divergente entre app y chat-service).
 */
export type TokenRejectReason =
  | "sin-token"
  | "malformado"
  | "secreto-no-disponible"
  | "firma-invalida"
  | "expirado";

export function diagnoseSessionToken(token: unknown): TokenRejectReason {
  if (typeof token !== "string" || !token.includes(".")) return "sin-token";
  const [body, sig] = token.split(".");
  if (!body || !sig) return "malformado";
  const secret = getSessionSecret();
  if (!secret) return "secreto-no-disponible";
  const expected = createHmac("sha256", secret).update(body).digest("base64url");
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return "firma-invalida";
  try {
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as SessionPayload;
    if (!payload?.id) return "malformado";
    if (typeof payload.exp !== "number" || payload.exp < Date.now()) return "expirado";
    return "sin-token"; // no debería llegar: token válido
  } catch {
    return "malformado";
  }
}

/** ¿El secreto de sesiones es legible desde este servicio? (para /health) */
export function secretReadable(): boolean {
  return getSessionSecret() !== null;
}
