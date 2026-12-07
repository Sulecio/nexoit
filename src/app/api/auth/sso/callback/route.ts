// Nexo TI — SSO/OIDC: retorno del proveedor · GET /api/auth/sso/callback?code&state (v4.8, RF-168)
// Verifica el `state` firmado (sso-state → recupera el code_verifier PKCE),
// intercambia el código por un access_token (POST {issuer}/token incluyendo
// code_verifier), consulta /userinfo, MAPEA el rol desde el claim configurado
// (sso_roles_claim → sso_role_map → sso_rol_default), localiza (o
// auto-provisiona) al usuario por email y firma la sesión con la MISMA cookie
// que el login. Todo error → 302 a /?sso_error=<motivo>; éxito → 302 /?sso=ok.
import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { SESSION_COOKIE, signSession } from "@/lib/nexoti/auth";
import { logAudit } from "@/lib/nexoti/audit";
import { verifySsoState } from "@/lib/nexoti/sso-state";
import { originFromReq } from "@/lib/nexoti/server";

export const dynamic = "force-dynamic";

/** Timeout de las llamadas al proveedor (intercambio de token y userinfo). */
const PROVIDER_TIMEOUT_MS = 8_000;

/** Patrón de username válido (mismo que el login, RF-60). */
const USERNAME_RE = /^[a-z0-9._-]{3,32}$/;

/** Roles locales a los que el mapeo SSO puede asignar (RF-168). */
const VALID_ROLES = new Set(["solicitante", "agente", "administrador"]);

/** Configuración SSO (misma lectura que /authorize: los route handlers de
 * Next no admiten exports auxiliares compartidos). */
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
          "sso_roles_claim",
          "sso_role_map",
        ],
      },
    },
  });
  const map = new Map(rows.map((r) => [r.key, r.value]));
  const get = (key: string): string => (map.get(key) ?? "").trim();
  return {
    enabled: get("sso_enabled").toLowerCase() === "true",
    issuer: get("sso_issuer").replace(/\/+$/, ""),
    clientId: get("sso_client_id"),
    clientSecret: get("sso_client_secret"),
    autoProvision: get("sso_auto_provision").toLowerCase() === "true",
    rolDefault: get("sso_rol_default") === "agente" ? "agente" : "solicitante",
    // v4.8 (RF-168): claim del IdP con los grupos y mapa grupo → rol local
    rolesClaim: get("sso_roles_claim") || "groups",
    roleMapRaw: map.get("sso_role_map") ?? "", // JSON {"grupo":"rol"}; "" o null = sin mapa
  };
}

/** UserInfo OIDC: solo los campos que interesan, en forma tolerante (unknown).
 * Firma de índice para leer claims dinámicos (p.ej. "groups") del mapeo. */
interface OidcUserinfo {
  email?: unknown;
  name?: unknown;
  preferred_username?: unknown;
  [claim: string]: unknown;
}

/** Redirección 302 a la raíz con el motivo del fallo (siempre URL-encoded). */
function ssoErrorRedirect(error: string): Response {
  return new Response(null, {
    status: 302,
    headers: { location: `/?sso_error=${encodeURIComponent(error)}` },
  });
}

/** Búsqueda de usuario por email INSENSIBLE a mayúsculas: normaliza a
 * minúsculas (cómo se guarda todo en Nexo TI) y cae a SQL LOWER() por si
 * existiera un correo histórico con mayúsculas. */
async function findUserByEmailCi(email: string) {
  const norm = email.trim().toLowerCase();
  const exact = await db.user.findUnique({ where: { email: norm } });
  if (exact) return exact;
  const rows = await db.$queryRaw<{ id: string }[]>`SELECT "id" FROM "User" WHERE LOWER("email") = ${norm} LIMIT 1`;
  const id = rows[0]?.id;
  return id ? await db.user.findUnique({ where: { id } }) : null;
}

/** Sanea un identificador a username válido en minúsculas (o "" si queda
 * fuera del patrón tras la limpieza). */
function sanitizeUsername(raw: string): string {
  return raw.toLowerCase().replace(/[^a-z0-9._-]+/g, ".").replace(/^[._-]+|[._-]+$/g, "");
}

/** Username derivado para la auto-provisión SSO (v4.8, RF-168): se prefiere
 * el claim OIDC `preferred_username` (sanado) cuando pasa el patrón — es el
 * identificador que el IdP ya resolvió para la persona — y se cae a la parte
 * local del correo (comportamiento v4.7) si falta o es inválido. Prueba los
 * candidatos libres y sufijos -2..-9; renuncia (null) antes que colisionar. */
async function deriveUsername(email: string, preferred?: string): Promise<string | null> {
  const candidates = [sanitizeUsername(preferred ?? ""), sanitizeUsername(email.split("@")[0] ?? "")].filter(
    (c): c is string => USERNAME_RE.test(c)
  );
  if (candidates.length === 0) return null;
  const taken = new Set(
    (
      await db.user.findMany({
        where: { OR: candidates.map((c) => ({ username: { startsWith: c } })) },
        select: { username: true },
      })
    )
      .map((u) => u.username)
      .filter((u): u is string => !!u)
  );
  for (const base of candidates) {
    if (!taken.has(base)) return base;
    for (let i = 2; i <= 9; i++) {
      const candidate = `${base}${i}`;
      if (!taken.has(candidate)) return candidate;
    }
  }
  return null;
}

/**
 * Mapeo de roles SSO (v4.8, RF-168): claim del IdP → rol local.
 * Normaliza el claim (string | string[]) a array y toma el PRIMER valor con
 * entrada en sso_role_map cuyo rol sea válido (solicitante|agente|administrador);
 * sin coincidencia (o mapa vacío/corrupto) → sso_rol_default. Devuelve además
 * el claim que produjo el match (null si cayó al defecto) para auditoría.
 */
function mapSsoRole(
  userinfo: OidcUserinfo,
  cfg: { rolesClaim: string; roleMapRaw: string; rolDefault: string }
): { rol: string; claim: string | null } {
  let roleMap: Record<string, string> = {};
  const raw = cfg.roleMapRaw.trim();
  if (raw) {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        roleMap = parsed as Record<string, string>;
      }
    } catch {
      // JSON corrupto en settings → se ignora y cae al rol por defecto
    }
  }
  const rawClaim = userinfo[cfg.rolesClaim];
  const groups =
    typeof rawClaim === "string"
      ? [rawClaim]
      : Array.isArray(rawClaim)
        ? rawClaim.filter((g): g is string => typeof g === "string")
        : [];
  for (const group of groups) {
    const mapped = roleMap[group];
    if (typeof mapped === "string" && VALID_ROLES.has(mapped)) {
      return { rol: mapped, claim: group };
    }
  }
  return { rol: cfg.rolDefault, claim: null };
}

/**
 * Cookie de sesión (v5.0.1, RS-09, H-2): MISMO patrón que /api/auth/login —
 * SIEMPRE `SameSite=Lax` (la rama `SameSite=None` tras el gateway exponía a
 * CSRF; el canal Bearer de auth-client.ts cubre el iframe del live preview).
 * `Secure` solo bajo HTTPS (x-forwarded-proto del gateway).
 */
function sessionCookie(token: string, maxAgeSeconds: number, req: NextRequest): string {
  const viaHttps = (req.headers.get("x-forwarded-proto") ?? "").split(",")[0]?.trim() === "https";
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax${viaHttps ? "; Secure" : ""}; Max-Age=${maxAgeSeconds}`;
}

export async function GET(req: NextRequest) {
  try {
    const code = req.nextUrl.searchParams.get("code") ?? "";
    const state = req.nextUrl.searchParams.get("state") ?? "";
    // El state firmado transporta el code_verifier PKCE: si la firma no pasa
    // (manipulado, de otro flujo o expirado) no hay nada que canjear.
    const ssoState = state ? verifySsoState(state) : null;
    if (!ssoState) return ssoErrorRedirect("estado_invalido");
    if (!code) return ssoErrorRedirect("codigo_invalido");

    const cfg = await readSsoConfig();
    if (!cfg.enabled) return ssoErrorRedirect("desactivado");
    if (!cfg.issuer || !cfg.clientId || !cfg.clientSecret) return ssoErrorRedirect("configuracion");

    // ---- Intercambio del código por access_token (timeout 8 s) ----
    // El code_verifier viaja en el body: sin él el IdP con PKCE exigente
    // rechaza el canje (invalid_grant) — es la prueba de posesión S256.
    const redirectUri = `${originFromReq(req)}/api/auth/sso/callback`;
    let accessToken: string | null = null;
    try {
      const tokenRes = await fetch(`${cfg.issuer}/token`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
        body: new URLSearchParams({
          client_id: cfg.clientId,
          client_secret: cfg.clientSecret,
          code,
          redirect_uri: redirectUri,
          grant_type: "authorization_code",
          code_verifier: ssoState.verifier,
        }).toString(),
        signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
      });
      if (tokenRes.ok) {
        const data = (await tokenRes.json().catch(() => null)) as { access_token?: unknown } | null;
        if (typeof data?.access_token === "string" && data.access_token) accessToken = data.access_token;
      }
    } catch {
      // timeout / red → mismo tratamiento que un intercambio fallido
    }
    if (!accessToken) return ssoErrorRedirect("token");

    // ---- UserInfo (timeout 8 s) ----
    // Nota: el cast usa un tipo con nombre — un `as typeof userinfo`
    // autorreferencial se resolvería al tipo ESTRECHADO (null) y colapsaría
    // la variable a `never` tras el gate de abajo (v4.7, fix T1002b).
    let userinfo: OidcUserinfo | null = null;
    try {
      const infoRes = await fetch(`${cfg.issuer}/userinfo`, {
        headers: { authorization: `Bearer ${accessToken}`, accept: "application/json" },
        signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
      });
      if (infoRes.ok) {
        userinfo = (await infoRes.json().catch(() => null)) as OidcUserinfo | null;
      }
    } catch {
      // timeout / red → mismo tratamiento que un userinfo fallido
    }
    if (!userinfo) return ssoErrorRedirect("userinfo");

    const email = typeof userinfo.email === "string" ? userinfo.email.trim().toLowerCase() : "";
    if (!email || !email.includes("@")) return ssoErrorRedirect("sin_correo");
    const displayName =
      (typeof userinfo.name === "string" && userinfo.name.trim()) ||
      (typeof userinfo.preferred_username === "string" && userinfo.preferred_username.trim()) ||
      email;

    // ---- Mapeo de rol (RF-168): claim del IdP → rol local ----
    const { rol: rolMapeado, claim: matchedClaim } = mapSsoRole(userinfo, cfg);

    // ---- Usuario local: localizar o auto-provisionar ----
    let user = await findUserByEmailCi(email);
    let provisioned = false;
    if (!user) {
      if (!cfg.autoProvision) return ssoErrorRedirect("usuario_no_encontrado");
      try {
        user = await db.user.create({
          data: {
            name: displayName,
            email,
            username: await deriveUsername(
              email,
              typeof userinfo.preferred_username === "string" ? userinfo.preferred_username : undefined
            ),
            role: rolMapeado, // rol resultante del mapeo (no el default directo)
            active: true,
            emailVerified: true, // el correo lo acredita el proveedor SSO
            // sin contraseña local: solo entra por SSO
          },
        });
        provisioned = true;
        logAudit({
          user: user.name,
          role: user.role,
          action: "crear",
          entity: "usuario",
          entityId: user.id,
          details: `SSO auto-provisionado: ${email} (rol ${user.role})`,
        });
      } catch {
        return ssoErrorRedirect("provision");
      }
    } else if (!user.isRoot && rolMapeado !== user.role) {
      // ---- Sincronización de rol (RF-168): el claim del IdP manda ----
      // Si el rol mapeado difiere del local, se actualiza y la sesión de abajo
      // se emite con el rol NUEVO. El superadministrador (isRoot) JAMÁS se
      // degrada por SSO: es el último recurso de recuperación si el IdP se
      // compromete o se mal configura (un admin root solo cambia a mano).
      user = await db.user.update({
        where: { id: user.id },
        data: { role: rolMapeado },
      });
      logAudit({
        user: email,
        role: rolMapeado,
        action: "sso_rol_mapeado",
        entity: "usuario",
        entityId: user.id,
        details: `Rol actualizado por mapeo SSO (${matchedClaim ?? "defecto"} → ${rolMapeado})`,
      });
    }
    if (user.active === false) return ssoErrorRedirect("usuario_inactivo");

    // ---- Sesión: misma firma y cookie que el login ----
    // SIN desafío 2FA pendiente: en SSO el segundo factor lo gestiona el IdP
    // (si la organización exige MFA, se configura en el proveedor de identidad,
    // no localmente como en el login contraseña + TOTP de v4.7 RF-153).
    const { token, maxAgeSeconds } = signSession({
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role, // rol vigente tras la sincronización del mapeo
    });
    logAudit({
      user: user.name,
      role: user.role,
      action: "login_sso",
      entity: "auth",
      entityId: user.id,
      details: provisioned
        ? `Inicio de sesión SSO con auto-provisión (${email})`
        : `Inicio de sesión SSO (${email})`,
    });

    const res = new Response(null, { status: 302, headers: { location: "/?sso=ok" } });
    res.headers.append("set-cookie", sessionCookie(token, maxAgeSeconds, req));
    return res;
  } catch {
    return ssoErrorRedirect("error_interno");
  }
}
