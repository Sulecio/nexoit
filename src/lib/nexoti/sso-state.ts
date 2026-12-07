/**
 * Nexo TI — Estado SSO firmado con transporte PKCE (v4.8, RF-168)
 * Token `state` del flujo OIDC que TRANSPORTA el code_verifier de PKCE dentro
 * de su payload firmado — PKCE 100% stateless: el servidor no almacena nada
 * entre /api/auth/sso/authorize y /api/auth/sso/callback.
 *
 * Formato (idéntica construcción a challenge.ts / signSession en auth.ts):
 *   state = base64url(JSON.stringify({ v: <code_verifier>, exp: <epoch ms> }))
 *           + "." + base64url(HMAC-SHA256(body, getServerHmacKey()))
 *
 *   - v   → code_verifier PKCE (base64url de 48 bytes aleatorios, 43+ chars)
 *           que /authorize genera y envía como code_challenge=S256 al IdP;
 *           el callback lo recupera del state y lo presenta en /token.
 *   - exp → expiración (Date.now() + SSO_STATE_TTL_MS = 10 min).
 *   - La firma HMAC (comparada con timingSafeEqual) garantiza que ni el
 *     verifier ni la expiración puedan forjarse ni alterarse en la vuelta.
 *
 * Sustituye al challenge genérico uid="sso" de v4.7: ahora el state además
 * de autenticar la vuelta lleva el secreto PKCE del flujo.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { getServerHmacKey } from "@/lib/nexoti/auth";

/** Vigencia del `state` de OIDC: 10 minutos (paridad con v4.7). */
export const SSO_STATE_TTL_MS = 10 * 60_000;

interface SsoStatePayload {
  v: string; // code_verifier PKCE
  exp: number; // expiración en epoch ms
}

/** Firma un state SSO que transporta el `verifier` PKCE (TTL 10 min). */
export function signSsoState(payload: { verifier: string }): string {
  const body = Buffer.from(
    JSON.stringify({ v: payload.verifier, exp: Date.now() + SSO_STATE_TTL_MS } satisfies SsoStatePayload)
  ).toString("base64url");
  const sig = createHmac("sha256", getServerHmacKey()).update(body).digest("base64url");
  return `${body}.${sig}`;
}

/**
 * Verifica firma (timing-safe) y expiración de un state SSO. Devuelve el
 * `code_verifier` transportado o null si el token es inválido, está corrupto
 * o ya expiró (p.ej. state manipulado o de otro flujo).
 */
export function verifySsoState(state: string): { verifier: string } | null {
  if (!state || !state.includes(".")) return null;
  const [body, sig] = state.split(".");
  if (!body || !sig) return null;
  const expected = createHmac("sha256", getServerHmacKey()).update(body).digest("base64url");
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as Partial<SsoStatePayload>;
    if (typeof payload?.v !== "string" || !payload.v) return null;
    if (typeof payload.exp !== "number" || payload.exp < Date.now()) return null;
    return { verifier: payload.v };
  } catch {
    return null;
  }
}
