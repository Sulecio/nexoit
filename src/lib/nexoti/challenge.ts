/**
 * Nexo TI — Desafío efímero firmado (v4.7, RF-153)
 * Token de un solo uso con la MISMA construcción que las sesiones
 * (payload base64url + punto + HMAC-SHA256, ver signSession en auth.ts):
 *  - Login con 2FA: el desafío representa la "autenticación parcial" (la
 *    contraseña ya fue validada); /api/auth/2fa/verify lo canjea por una
 *    sesión real al presentar un código TOTP o de respaldo válido.
 *  - SSO/OIDC: se reutiliza como parámetro `state` del flujo de autorización
 *    (uid="sso", TTL de 10 min) para enlazar la vuelta del proveedor.
 * No hay almacén de consumidos: la vida útil es corta y la firma HMAC
 * garantiza que un desafío no pueda forjarse ni alterarse.
 */
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { getServerHmacKey } from "@/lib/nexoti/auth";

/** Vigencia por defecto del desafío (5 minutos). */
export const CHALLENGE_TTL_MS = 5 * 60_000;

interface ChallengePayload {
  uid: string; // usuario al que pertenece ("sso" en el flujo de autorización)
  exp: number; // expiración en epoch ms
  nonce: string; // aleatorio por emisión (dos desafíos jamás coinciden)
}

/** Firma un desafío para `userId` con vigencia `ttlMs` (default 5 min). */
export function signChallenge(userId: string, ttlMs: number = CHALLENGE_TTL_MS): string {
  const payload: ChallengePayload = {
    uid: userId,
    exp: Date.now() + ttlMs,
    nonce: randomBytes(12).toString("base64url"),
  };
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig = createHmac("sha256", getServerHmacKey()).update(body).digest("base64url");
  return `${body}.${sig}`;
}

/**
 * Verifica firma y expiración de un desafío. Devuelve el `uid` firmado
 * (userId del login-2FA, o "sso" en el state de OIDC) o null si el token es
 * inválido, está corrupto o ya expiró.
 */
export function verifyChallenge(token: string): string | null {
  if (!token || !token.includes(".")) return null;
  const [body, sig] = token.split(".");
  if (!body || !sig) return null;
  const expected = createHmac("sha256", getServerHmacKey()).update(body).digest("base64url");
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as Partial<ChallengePayload>;
    if (typeof payload?.uid !== "string" || !payload.uid) return null;
    if (typeof payload.exp !== "number" || payload.exp < Date.now()) return null;
    return payload.uid;
  } catch {
    return null;
  }
}
