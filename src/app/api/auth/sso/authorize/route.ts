// Nexo TI — SSO/OIDC: inicio del flujo de autorización · GET /api/auth/sso/authorize (v4.8, RF-168)
// Redirige (302) al endpoint /authorize del proveedor con client_id,
// redirect_uri, response_type=code, scope, un `state` firmado que TRANSPORTA
// el code_verifier (sso-state, TTL 10 min) y el par PKCE S256:
//   code_challenge = base64url(SHA-256(code_verifier)), method S256.
// El callback verifica el state para recuperar el verifier y presentarlo en
// el intercambio de token. Cualquier problema redirige a /?sso_error=<motivo>
// — nunca HTML de error.
import { createHash, randomBytes } from "node:crypto";
import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { originFromReq } from "@/lib/nexoti/server";
import { signSsoState } from "@/lib/nexoti/sso-state";

export const dynamic = "force-dynamic";

/** Configuración SSO desde la tabla Setting (clave-valor). Local a este
 * archivo: los route handlers de Next no admiten exports auxiliares y el
 * callback lleva su propia copia (dos lecturas triviales). */
async function readSsoConfig() {
  const rows = await db.setting.findMany({
    where: {
      key: {
        in: [
          "sso_enabled",
          "sso_issuer",
          "sso_client_id",
          "sso_client_secret",
          "sso_auto_provision",
          "sso_rol_default",
        ],
      },
    },
  });
  const map = new Map(rows.map((r) => [r.key, r.value]));
  const get = (key: string): string => (map.get(key) ?? "").trim();
  return {
    enabled: get("sso_enabled").toLowerCase() === "true",
    // issuer = URL base del proveedor, sin barra final para concatenar rutas
    issuer: get("sso_issuer").replace(/\/+$/, ""),
    clientId: get("sso_client_id"),
    clientSecret: get("sso_client_secret"),
    autoProvision: get("sso_auto_provision").toLowerCase() === "true",
    rolDefault: get("sso_rol_default") === "agente" ? "agente" : "solicitante",
  };
}

/** Redirección 302 a la raíz con el motivo del fallo (siempre URL-encoded). */
function ssoErrorRedirect(error: string): Response {
  return new Response(null, {
    status: 302,
    headers: { location: `/?sso_error=${encodeURIComponent(error)}` },
  });
}

export async function GET(req: NextRequest) {
  const cfg = await readSsoConfig();
  if (!cfg.enabled) return ssoErrorRedirect("desactivado");
  if (!cfg.issuer || !cfg.clientId || !cfg.clientSecret) {
    return ssoErrorRedirect("configuracion");
  }

  // ---- PKCE (RFC 7636, método S256): stateless vía el state firmado ----
  // verifier aleatorio (48 bytes → 64 chars base64url, ≥43 exigidos) y
  // challenge = SHA-256(verifier) en base64url SIN padding.
  const codeVerifier = randomBytes(48).toString("base64url");
  const codeChallenge = createHash("sha256").update(codeVerifier).digest("base64url");

  const redirectUri = `${originFromReq(req)}/api/auth/sso/callback`;
  const state = signSsoState({ verifier: codeVerifier });
  const params = new URLSearchParams({
    client_id: cfg.clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: "openid email profile", // URLSearchParams lo serializa como openid+email+profile
    state,
    code_challenge: codeChallenge,
    code_challenge_method: "S256",
  });

  return new Response(null, {
    status: 302,
    headers: { location: `${cfg.issuer}/authorize?${params.toString()}` },
  });
}
