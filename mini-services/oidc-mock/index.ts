/**
 * Nexo TI — IdP OIDC de demostración (v4.8, RF-168)
 * Proveedor de identidad OIDC minimalista para verificar el flujo SSO + PKCE
 * (S256) de Nexo TI END-TO-END sin depender de un IdP real:
 *
 *   GET  /.well-known/openid-configuration  → descubrimiento OIDC
 *   GET  /authorize                         → página de login (exige PKCE S256)
 *   POST /authorize/submit                  → valida credenciales → 302 con code
 *   POST /token                             → canje code → access_token (verifica PKCE)
 *   GET  /userinfo                          → claims (sub/email/name/groups)
 *
 * SOLO DEMOSTRACIÓN: credenciales fijas, códigos/tokens en memoria y cero
 * criptografía asimétrica (no hay id_token ni firmas JWS). NUNCA en producción.
 */
import { createHash, randomBytes } from "node:crypto";

// ---- Constantes del IdP demo ----
const PORT = 3031;
const ISSUER = "http://localhost:3031";
const CLIENT_ID = "nexoti-demo";
const CLIENT_SECRET = "secreto-demo";
const DEMO_USER = "demo@elianai.com";
const DEMO_PASS = "demo1234";

// Vigencias: authorization code 5 min (un solo uso), access token 1 h.
const CODE_TTL_MS = 5 * 60_000;
const TOKEN_TTL_MS = 3600_000;

// Códigos de autorización emitidos (pendientes de canjear).
const codes = new Map<string, { redirectUri: string; challenge: string; group: string; exp: number }>();
// Access tokens emitidos.
const tokens = new Map<string, { group: string; exp: number }>();

/** Purga de expirados: se invoca en cada request (mapas acotados en demo). */
function purge() {
  const now = Date.now();
  for (const [code, entry] of codes) if (entry.exp < now) codes.delete(code);
  for (const [token, entry] of tokens) if (entry.exp < now) tokens.delete(token);
}

// ---- Helpers de respuesta ----

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    // CORS liberal: es un IdP de demo, cualquier origen (p.ej. la app en :3000)
    // debe poder descubrirlo y canjear tokens desde el servidor sin fricción.
    headers: { "content-type": "application/json; charset=utf-8", "access-control-allow-origin": "*" },
  });
}

function html(body: string, status = 200): Response {
  return new Response(body, {
    status,
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}

/** Página HTML mínima (tarjeta centrada, botón esmeralda, sin dependencias). */
function page(title: string, content: string): string {
  return `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: system-ui, -apple-system, "Segoe UI", sans-serif; background: #ffffff; color: #0f172a; min-height: 100vh; display: flex; align-items: center; justify-content: center; padding: 24px; }
  .card { background: #ffffff; border: 1px solid #e2e8f0; border-radius: 12px; box-shadow: 0 4px 16px rgba(15, 23, 42, 0.08); padding: 32px; width: 100%; max-width: 380px; }
  h1 { font-size: 18px; margin-bottom: 6px; }
  p.sub { font-size: 13px; color: #64748b; margin-bottom: 20px; }
  label { display: block; font-size: 13px; font-weight: 600; margin: 12px 0 4px; }
  input, select { width: 100%; padding: 9px 10px; border: 1px solid #cbd5e1; border-radius: 8px; font-size: 14px; background: #fff; }
  input:focus, select:focus { outline: 2px solid #10b981; outline-offset: 1px; border-color: #10b981; }
  button { width: 100%; margin-top: 20px; padding: 10px; background: #10b981; color: #fff; border: none; border-radius: 8px; font-size: 14px; font-weight: 600; cursor: pointer; }
  button:hover { background: #059669; }
  .error { color: #b91c1c; font-size: 14px; text-align: center; margin-bottom: 12px; }
  .hint { margin-top: 16px; font-size: 12px; color: #94a3b8; text-align: center; }
</style>
</head>
<body>
  <main class="card">
    <h1>IdP Demo — Nexo TI</h1>
    <p class="sub">Proveedor de identidad de demostración (OIDC + PKCE S256)</p>
    ${content}
    <p class="hint">SOLO demostración — nunca en producción</p>
  </main>
</body>
</html>`;
}

/** SHA-256 en base64url SIN padding (code_challenge / verificación PKCE). */
function b64urlSha256(input: string): string {
  return createHash("sha256").update(input).digest("base64url");
}

// ---- GET /.well-known/openid-configuration ----
function discovery(): Response {
  return json({
    issuer: ISSUER,
    authorization_endpoint: `${ISSUER}/authorize`,
    token_endpoint: `${ISSUER}/token`,
    userinfo_endpoint: `${ISSUER}/userinfo`,
    response_types_supported: ["code"],
    subject_types_supported: ["public"],
    scopes_supported: ["openid", "email", "profile"],
    token_endpoint_auth_methods_supported: ["client_secret_post"],
    code_challenge_methods_supported: ["S256"],
    claims_supported: ["sub", "email", "name", "preferred_username", "groups"],
  });
}

// ---- GET /authorize — página de login (valida la petición del RP) ----
function authorize(url: URL): Response {
  const clientId = url.searchParams.get("client_id") ?? "";
  const responseType = url.searchParams.get("response_type") ?? "";
  const redirectUri = url.searchParams.get("redirect_uri") ?? "";
  const state = url.searchParams.get("state") ?? "";
  const challenge = url.searchParams.get("code_challenge") ?? "";
  const challengeMethod = url.searchParams.get("code_challenge_method") ?? "";

  if (clientId !== CLIENT_ID) return html(page("IdP Demo — Nexo TI", `<p class="error">Cliente desconocido (client_id inválido)</p>`), 400);
  if (responseType !== "code") return html(page("IdP Demo — Nexo TI", `<p class="error">response_type no soportado: se requiere "code"</p>`), 400);
  if (!/^https?:\/\//.test(redirectUri)) return html(page("IdP Demo — Nexo TI", `<p class="error">redirect_uri debe ser una URL http(s) válida</p>`), 400);
  if (!challenge || challengeMethod !== "S256") return html(page("IdP Demo — Nexo TI", `<p class="error">PKCE S256 requerido (code_challenge + code_challenge_method=S256)</p>`), 400);
  if (!state) return html(page("IdP Demo — Nexo TI", `<p class="error">Falta el parámetro state</p>`), 400);

  // Escapado defensivo de los valores que viajan como campos ocultos.
  const esc = (s: string): string => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return html(
    page(
      "IdP Demo — Nexo TI",
      `<form method="post" action="/authorize/submit">
        <input type="hidden" name="redirect_uri" value="${esc(redirectUri)}">
        <input type="hidden" name="state" value="${esc(state)}">
        <input type="hidden" name="code_challenge" value="${esc(challenge)}">
        <label for="usuario">Usuario</label>
        <input type="text" id="usuario" name="usuario" value="${esc(DEMO_USER)}" autocomplete="username">
        <label for="contrasena">Contraseña</label>
        <input type="password" id="contrasena" name="contrasena" placeholder="demo1234" autocomplete="current-password">
        <label for="grupo">Grupo (claim "groups")</label>
        <select id="grupo" name="grupo">
          <option value="helpdesk-agentes" selected>helpdesk-agentes</option>
          <option value="helpdesk-admins">helpdesk-admins</option>
          <option value="">(sin grupo)</option>
        </select>
        <button type="submit">Iniciar sesión</button>
      </form>`
    )
  );
}

// ---- POST /authorize/submit — valida credenciales y emite el code ----
async function authorizeSubmit(req: Request): Promise<Response> {
  const form = new URLSearchParams(await req.text());
  const usuario = (form.get("usuario") ?? "").trim();
  const contrasena = form.get("contrasena") ?? "";
  const redirectUri = form.get("redirect_uri") ?? "";
  const state = form.get("state") ?? "";
  const challenge = form.get("code_challenge") ?? "";
  const group = form.get("grupo") ?? "";

  if (usuario !== DEMO_USER || contrasena !== DEMO_PASS) {
    return html(page("IdP Demo — Nexo TI", `<p class="error">Credenciales incorrectas</p>`), 401);
  }
  if (!redirectUri || !state || !challenge) {
    return html(page("IdP Demo — Nexo TI", `<p class="error">Petición incompleta (faltan redirect_uri, state o code_challenge)</p>`), 400);
  }

  const code = randomBytes(16).toString("hex");
  codes.set(code, { redirectUri, challenge, group, exp: Date.now() + CODE_TTL_MS });
  return new Response(null, {
    status: 302,
    headers: { location: `${redirectUri}?code=${code}&state=${encodeURIComponent(state)}` },
  });
}

// ---- POST /token — canje del code (client_secret_post + PKCE obligatorio) ----
async function token(req: Request): Promise<Response> {
  const form = new URLSearchParams(await req.text());
  const grantType = form.get("grant_type") ?? "";
  const code = form.get("code") ?? "";
  const clientId = form.get("client_id") ?? "";
  const clientSecret = form.get("client_secret") ?? "";
  const redirectUri = form.get("redirect_uri") ?? "";
  const codeVerifier = form.get("code_verifier") ?? "";

  if (grantType !== "authorization_code") {
    return json({ error: "unsupported_grant_type" }, 400);
  }
  const issued = codes.get(code);
  if (!issued || issued.exp < Date.now()) {
    return json({ error: "invalid_grant" }, 400);
  }
  if (clientId !== CLIENT_ID || clientSecret !== CLIENT_SECRET) {
    return json({ error: "invalid_client" }, 400);
  }
  if (redirectUri !== issued.redirectUri) {
    return json({ error: "invalid_grant" }, 400);
  }
  // PKCE (RFC 7636, S256): el verifier presentado debe reproducir el
  // challenge almacenado en /authorize. Es la prueba de posesión del secreto.
  if (!codeVerifier || b64urlSha256(codeVerifier) !== issued.challenge) {
    return json({ error: "invalid_grant", error_description: "PKCE verification failed" }, 400);
  }

  // Un solo uso: el code se consume en el primer canje exitoso.
  codes.delete(code);
  const accessToken = randomBytes(24).toString("hex");
  tokens.set(accessToken, { group: issued.group, exp: Date.now() + TOKEN_TTL_MS });
  return json({
    access_token: accessToken,
    token_type: "Bearer",
    expires_in: 3600,
    scope: "openid email profile",
  });
}

// ---- GET /userinfo — claims del token Bearer ----
function userinfo(req: Request): Response {
  const auth = req.headers.get("authorization") ?? "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  const entry = token ? tokens.get(token) : undefined;
  if (!entry || entry.exp < Date.now()) {
    return json({ error: "invalid_token" }, 401);
  }
  return json({
    sub: "demo-sso-001",
    email: DEMO_USER,
    name: "Demo SSO",
    preferred_username: "demo.sso",
    groups: entry.group ? [entry.group] : [],
  });
}

// ---- Servidor ----
Bun.serve({
  port: PORT,
  async fetch(req): Promise<Response> {
    purge();
    const url = new URL(req.url);
    if (req.method === "GET" && url.pathname === "/.well-known/openid-configuration") return discovery();
    if (req.method === "GET" && url.pathname === "/authorize") return authorize(url);
    if (req.method === "POST" && url.pathname === "/authorize/submit") return authorizeSubmit(req);
    if (req.method === "POST" && url.pathname === "/token") return token(req);
    if (req.method === "GET" && url.pathname === "/userinfo") return userinfo(req);
    return json({ error: "not_found" }, 404);
  },
});

console.log("[oidc-mock] IdP OIDC demo escuchando en http://localhost:3031 (cliente nexoti-demo / PKCE S256)");
