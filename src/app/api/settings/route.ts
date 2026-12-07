// Nexo TI — API de personalización de marca · GET/PUT /api/settings
// GET: público (el login lo consulta antes de autenticar para pintar la marca).
// PUT: solo administradores; valida claves, longitudes y formato del acento.
import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { forbidden, getSessionFromRequest, isAdmin } from "@/lib/nexoti/auth";
import { logAudit } from "@/lib/nexoti/audit";
import {
  BRANDING_KEYS, BRANDING_MAX_LENGTH, mergeBranding, type BrandingSettings,
} from "@/lib/nexoti/branding";
import { isPortalAccessMode, type PortalAccessMode } from "@/lib/nexoti/portal-access";
import { readPortalAccessMode } from "@/lib/nexoti/server";
import { getPriorityMatrix, setPriorityMatrix } from "@/lib/nexoti/priority-matrix";
import { invalidateAiSettingsCache } from "@/lib/nexoti/ai/quotas";

const ACCENT_RE = /^#[0-9a-fA-F]{6}$/;

/** Roles válidos para usuarios aprovisionados por SSO (v4.7). */
const SSO_ROLES = ["solicitante", "agente"] as const;
/** Roles válidos en el mapeo de grupos SSO (v4.8 · RF-168). */
const SSO_MAP_ROLES = ["solicitante", "agente", "administrador"] as const;
/** Políticas de doble factor soportadas (v4.7 + v4.8 «obligatorio»). */
const POLITICAS_2FA = ["opcional", "recomendado", "obligatorio"] as const;
/** Literal especial que limpia el client secret (nunca se envía vacío). */
const SECRET_LIMPIAR = "(limpiar)";

/** Claves operativas públicas/bool gestionadas junto al branding (v2.2). */
const BOOL_KEYS = ["show_demo_credentials", "notify_agents_email"] as const;
type BoolKey = (typeof BOOL_KEYS)[number];

async function readBool(key: BoolKey): Promise<boolean> {
  const row = await db.setting.findUnique({ where: { key } });
  if (key === "show_demo_credentials") return row?.value !== "false"; // default: visible
  return row?.value === "true"; // notify_agents_email default: off
}

async function readSetting(key: string): Promise<string | null> {
  return (await db.setting.findUnique({ where: { key } }))?.value ?? null;
}

/**
 * Configuración del auto-cierre por inactividad (v4.6.0 · RF-142), leída con
 * los mismos defectos que aplica el trabajo programado (jobs.ts): activo,
 * 7 días y aviso 2 días antes. Solo se expone a administradores.
 */
async function readAutoclose(): Promise<{
  autoclose_enabled: boolean;
  autoclose_days: number;
  autoclose_aviso_dias: number;
}> {
  const [enabled, days, aviso] = await Promise.all([
    readSetting("autoclose_enabled"),
    readSetting("autoclose_days"),
    readSetting("autoclose_aviso_dias"),
  ]);
  return {
    autoclose_enabled: enabled !== "false", // default: activo (coincide con jobs.ts)
    autoclose_days: parseInt(days ?? "", 10) || 7,
    autoclose_aviso_dias: parseInt(aviso ?? "", 10) || 2,
  };
}

async function readSettings(): Promise<BrandingSettings> {
  const rows = await db.setting.findMany();
  return mergeBranding(rows);
}

/**
 * Configuración de seguridad (v4.7 · T1009 + v4.8 · RF-159/168): SSO/OIDC
 * (con mapeo de roles), política 2FA (con gracia) y facturación de la API.
 * Solo para administradores. El client secret JAMÁS viaja: solo si está
 * configurado (la UI de administración usa un placeholder, nunca el valor).
 */
async function readSeguridad(): Promise<{
  sso_enabled: boolean;
  sso_nombre: string;
  sso_issuer: string;
  sso_client_id: string;
  sso_auto_provision: boolean;
  sso_rol_default: "solicitante" | "agente";
  politica_2fa: "opcional" | "recomendado" | "obligatorio";
  politica_2fa_gracia_dias: number;
  politica_2fa_desde: string | null;
  sso_roles_claim: string;
  sso_role_map: string;
  sso_client_secret_configurado: boolean;
  api_billing_enabled: boolean;
  api_costo_por_llamada: string;
  api_moneda: string;
  api_alerta_80: boolean;
  api_alerta_100: boolean;
}> {
  const [
    enabled, nombre, issuer, clientId, secret, autoProvision, rolDefault, politica,
    graciaDias, desde, rolesClaim, roleMap,
    billingEnabled, costo, moneda, alerta80, alerta100,
  ] = await Promise.all([
    readSetting("sso_enabled"),
    readSetting("sso_nombre"),
    readSetting("sso_issuer"),
    readSetting("sso_client_id"),
    readSetting("sso_client_secret"),
    readSetting("sso_auto_provision"),
    readSetting("sso_rol_default"),
    readSetting("politica_2fa"),
    readSetting("politica_2fa_gracia_dias"),
    readSetting("politica_2fa_desde"),
    readSetting("sso_roles_claim"),
    readSetting("sso_role_map"),
    readSetting("api_billing_enabled"),
    readSetting("api_costo_por_llamada"),
    readSetting("api_moneda"),
    readSetting("api_alerta_80"),
    readSetting("api_alerta_100"),
  ]);
  const gracia = parseInt(graciaDias ?? "", 10);
  return {
    sso_enabled: enabled === "true", // default: desactivado (igual que authorize)
    sso_nombre: nombre ?? "",
    sso_issuer: issuer ?? "",
    sso_client_id: clientId ?? "",
    sso_auto_provision: autoProvision === "true", // default: off
    sso_rol_default: rolDefault === "agente" ? "agente" : "solicitante",
    politica_2fa:
      politica === "recomendado" || politica === "obligatorio" ? politica : "opcional",
    politica_2fa_gracia_dias: Number.isFinite(gracia) && gracia >= 0 && gracia <= 90 ? gracia : 7,
    politica_2fa_desde: desde ?? null,
    sso_roles_claim: rolesClaim?.trim() || "groups",
    sso_role_map: roleMap ?? "",
    sso_client_secret_configurado: Boolean(secret && secret.trim().length > 0),
    api_billing_enabled: billingEnabled === "true", // default: off (informativo)
    api_costo_por_llamada: costo ?? "0.00",
    api_moneda: moneda ?? "GTQ",
    api_alerta_80: alerta80 !== "false", // default: on
    api_alerta_100: alerta100 !== "false", // default: on
  };
}

/**
 * Configuración del asistente IA (v5.0 · RF-181): interruptores, proveedor,
 * cuota diaria y personalidad/escalado de Nexobot. Solo administradores.
 */
async function readIaSettings(): Promise<{
  ai_enabled: boolean;
  ai_provider: string;
  ai_quota_daily: number;
  nexobot_enabled: boolean;
  nexobot_tone: string;
  nexobot_language: string;
  nexobot_autonomy: number;
  nexobot_escalate_keywords: string;
}> {
  const rows = await db.setting.findMany({
    where: {
      key: {
        in: [
          "ai.enabled",
          "ai.provider",
          "ai.quota.daily",
          "nexobot.enabled",
          "nexobot.tone",
          "nexobot.language",
          "nexobot.autonomy",
          "nexobot.escalate_keywords",
        ],
      },
    },
  });
  const map = new Map(rows.map((r) => [r.key, r.value]));
  const quota = parseInt(map.get("ai.quota.daily") ?? "50", 10);
  const autonomy = parseInt(map.get("nexobot.autonomy") ?? "1", 10);
  return {
    ai_enabled: map.get("ai.enabled") === "true",
    ai_provider: map.get("ai.provider") ?? "zai",
    ai_quota_daily: Number.isFinite(quota) && quota > 0 ? quota : 50,
    nexobot_enabled: map.get("nexobot.enabled") === "true",
    nexobot_tone: map.get("nexobot.tone") ?? "formal",
    nexobot_language: map.get("nexobot.language") ?? "es",
    nexobot_autonomy: [0, 1, 2].includes(autonomy) ? autonomy : 1,
    nexobot_escalate_keywords: map.get("nexobot.escalate_keywords") ?? "seguridad,pago,legal,contraseña,factura",
  };
}

export async function GET(req: NextRequest) {
  try {
    const session = getSessionFromRequest(req);
    // Claves bool operativas: demo creds es pública (el login la necesita antes
    // de autenticar); notify_agents_email solo para administradores.
    const showDemo = await readBool("show_demo_credentials");
    const notifyEmail = session && isAdmin(session) ? await readBool("notify_agents_email") : undefined;
    // v4.6.0 (RF-142): parámetros del auto-cierre por inactividad (solo admin).
    const autoclose = session && isAdmin(session) ? await readAutoclose() : undefined;
    // v4.7 (T1009): SSO/OIDC y política 2FA (solo admin; sin sesión se omiten).
    const seguridad = session && isAdmin(session) ? await readSeguridad() : undefined;
    // v5.0 (RF-181): configuración del asistente IA (solo admin).
    const ia = session && isAdmin(session) ? await readIaSettings() : undefined;
    const settings = await readSettings();
    const portalAccessMode = await readPortalAccessMode();
    // v4.5.0 (RF-124a): matriz de prioridad ITIL (urgencia x impacto)
    const priorityMatrix = await getPriorityMatrix();
    return Response.json({
      settings,
      show_demo_credentials: showDemo,
      notify_agents_email: notifyEmail,
      ...(autoclose ?? {}),
      ...(seguridad ?? {}),
      ia,
      portal_access_mode: portalAccessMode,
      priority_matrix: priorityMatrix,
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Error interno";
    console.error("[api/settings]", msg);
    return Response.json({ error: "No se pudo cargar la personalización" }, { status: 500 });
  }
}

export async function PUT(req: NextRequest) {
  const session = getSessionFromRequest(req);
  if (!session || !isAdmin(session)) return forbidden();

  try {
    const body = (await req.json().catch(() => null)) as {
      settings?: unknown;
      show_demo_credentials?: unknown;
      notify_agents_email?: unknown;
      portal_access_mode?: unknown;
      priority_matrix?: unknown;
      // v4.6.0 (RF-142): auto-cierre por inactividad
      autoclose_enabled?: unknown;
      autoclose_days?: unknown;
      autoclose_aviso_dias?: unknown;
      // v4.7 (T1009): SSO/OIDC y política 2FA
      sso_enabled?: unknown;
      sso_nombre?: unknown;
      sso_issuer?: unknown;
      sso_client_id?: unknown;
      sso_client_secret?: unknown;
      sso_auto_provision?: unknown;
      sso_rol_default?: unknown;
      politica_2fa?: unknown;
      // v4.8 (RF-159/168): gracia de la política obligatoria y mapeo de roles SSO
      politica_2fa_gracia_dias?: unknown;
      sso_roles_claim?: unknown;
      sso_role_map?: unknown;
      // v4.8 (RF-166): facturación informativa de la API
      api_billing_enabled?: unknown;
      api_costo_por_llamada?: unknown;
      api_moneda?: unknown;
      api_alerta_80?: unknown;
      api_alerta_100?: unknown;
      // v5.0 (RF-181): asistente IA y Nexobot.
      ai_enabled?: unknown;
      ai_quota_daily?: unknown;
      nexobot_enabled?: unknown;
      nexobot_tone?: unknown;
      nexobot_language?: unknown;
      nexobot_autonomy?: unknown;
      nexobot_escalate_keywords?: unknown;
    } | null;

    // ---- Modalidad de acceso del portal (v4.4.6, RF-115) ----
    let portalMode: PortalAccessMode | null = null;
    if (body?.portal_access_mode !== undefined) {
      if (!isPortalAccessMode(body.portal_access_mode)) {
        return Response.json(
          { error: `Modalidad inválida: debe ser una de authenticated | both | public` },
          { status: 400 }
        );
      }
      portalMode = body.portal_access_mode;
    }

    // ---- Claves booleanas operativas (v2.2) ----
    const boolUpdates: { key: BoolKey; value: string }[] = [];
    for (const key of BOOL_KEYS) {
      const raw = body?.[key];
      if (raw === undefined) continue;
      if (typeof raw !== "boolean") {
        return Response.json({ error: `El campo "${key}" debe ser booleano` }, { status: 400 });
      }
      boolUpdates.push({ key, value: raw ? "true" : "false" });
    }

    // ---- Auto-cierre por inactividad (v4.6.0 · RF-142) ----
    const autocloseUpdates: { key: string; value: string }[] = [];
    if (body?.autoclose_enabled !== undefined) {
      if (typeof body.autoclose_enabled !== "boolean") {
        return Response.json({ error: "El campo \"autoclose_enabled\" debe ser booleano" }, { status: 400 });
      }
      autocloseUpdates.push({ key: "autoclose_enabled", value: body.autoclose_enabled ? "true" : "false" });
    }
    if (body?.autoclose_days !== undefined) {
      const raw = body.autoclose_days;
      if (typeof raw !== "number" || !Number.isInteger(raw) || raw < 1 || raw > 90) {
        return Response.json(
          { error: "El campo \"autoclose_days\" debe ser un entero entre 1 y 90" },
          { status: 400 }
        );
      }
      autocloseUpdates.push({ key: "autoclose_days", value: String(raw) });
    }
    if (body?.autoclose_aviso_dias !== undefined) {
      const raw = body.autoclose_aviso_dias;
      if (typeof raw !== "number" || !Number.isInteger(raw) || raw < 0 || raw > 30) {
        return Response.json(
          { error: "El campo \"autoclose_aviso_dias\" debe ser un entero entre 0 y 30" },
          { status: 400 }
        );
      }
      autocloseUpdates.push({ key: "autoclose_aviso_dias", value: String(raw) });
    }

    // ---- Seguridad: SSO/OIDC y política 2FA (v4.7 · T1009) ----
    const seguridadUpdates: { key: string; value: string }[] = [];
    if (body?.sso_enabled !== undefined) {
      if (typeof body.sso_enabled !== "boolean") {
        return Response.json({ error: "El campo \"sso_enabled\" debe ser booleano" }, { status: 400 });
      }
      seguridadUpdates.push({ key: "sso_enabled", value: body.sso_enabled ? "true" : "false" });
    }
    if (body?.sso_nombre !== undefined) {
      if (typeof body.sso_nombre !== "string") {
        return Response.json({ error: "El campo \"sso_nombre\" debe ser texto" }, { status: 400 });
      }
      const raw = body.sso_nombre.trim();
      if (raw.length < 1 || raw.length > 60) {
        return Response.json(
          { error: "El campo \"sso_nombre\" debe tener entre 1 y 60 caracteres" },
          { status: 400 }
        );
      }
      seguridadUpdates.push({ key: "sso_nombre", value: raw });
    }
    if (body?.sso_issuer !== undefined) {
      if (typeof body.sso_issuer !== "string") {
        return Response.json({ error: "El campo \"sso_issuer\" debe ser texto" }, { status: 400 });
      }
      const raw = body.sso_issuer.trim();
      if (raw.length > 200) {
        return Response.json(
          { error: "El campo \"sso_issuer\" excede el máximo de 200 caracteres" },
          { status: 400 }
        );
      }
      // Vacía permitida (= limpiar); si trae valor debe ser URL http(s) absoluta.
      if (raw !== "") {
        let url: URL;
        try {
          url = new URL(raw);
        } catch {
          return Response.json(
            { error: "El campo \"sso_issuer\" debe ser una URL válida (https://… o http://…)" },
            { status: 400 }
          );
        }
        if (url.protocol !== "http:" && url.protocol !== "https:") {
          return Response.json(
            { error: "El campo \"sso_issuer\" debe iniciar con http:// o https://" },
            { status: 400 }
          );
        }
      }
      seguridadUpdates.push({ key: "sso_issuer", value: raw });
    }
    if (body?.sso_client_id !== undefined) {
      if (typeof body.sso_client_id !== "string") {
        return Response.json({ error: "El campo \"sso_client_id\" debe ser texto" }, { status: 400 });
      }
      const raw = body.sso_client_id.trim();
      if (raw.length > 120) {
        return Response.json(
          { error: "El campo \"sso_client_id\" excede el máximo de 120 caracteres" },
          { status: 400 }
        );
      }
      seguridadUpdates.push({ key: "sso_client_id", value: raw }); // vacía permitida (= limpiar)
    }
    if (body?.sso_client_secret !== undefined) {
      if (typeof body.sso_client_secret !== "string") {
        return Response.json({ error: "El campo \"sso_client_secret\" debe ser texto" }, { status: 400 });
      }
      if (body.sso_client_secret.length > 200) {
        return Response.json(
          { error: "El campo \"sso_client_secret\" excede el máximo de 200 caracteres" },
          { status: 400 }
        );
      }
      // Vacía = conservar el actual (no se actualiza). "(limpiar)" = borrarlo.
      if (body.sso_client_secret !== "") {
        seguridadUpdates.push({
          key: "sso_client_secret",
          value: body.sso_client_secret === SECRET_LIMPIAR ? "" : body.sso_client_secret,
        });
      }
    }
    if (body?.sso_auto_provision !== undefined) {
      if (typeof body.sso_auto_provision !== "boolean") {
        return Response.json({ error: "El campo \"sso_auto_provision\" debe ser booleano" }, { status: 400 });
      }
      seguridadUpdates.push({ key: "sso_auto_provision", value: body.sso_auto_provision ? "true" : "false" });
    }
    if (body?.sso_rol_default !== undefined) {
      const raw = body.sso_rol_default;
      if (typeof raw !== "string" || !SSO_ROLES.includes(raw as (typeof SSO_ROLES)[number])) {
        return Response.json(
          { error: "El campo \"sso_rol_default\" debe ser uno de: solicitante | agente" },
          { status: 400 }
        );
      }
      seguridadUpdates.push({ key: "sso_rol_default", value: raw });
    }
    if (body?.politica_2fa !== undefined) {
      const raw = body.politica_2fa;
      if (typeof raw !== "string" || !POLITICAS_2FA.includes(raw as (typeof POLITICAS_2FA)[number])) {
        return Response.json(
          { error: "El campo \"politica_2fa\" debe ser uno de: opcional | recomendado | obligatorio" },
          { status: 400 }
        );
      }
      seguridadUpdates.push({ key: "politica_2fa", value: raw });
      // v4.8 (RF-159): al ACTIVAR «obligatorio» se sella el inicio del periodo
      // de gracia (politica_2fa_desde). Volver a activarla tras desactivarla
      // reinicia la gracia — decisión explícita y auditable.
      if (raw === "obligatorio") {
        const previa = await readSetting("politica_2fa");
        if (previa !== "obligatorio") {
          seguridadUpdates.push({ key: "politica_2fa_desde", value: new Date().toISOString() });
        }
      }
    }
    // v4.8 (RF-159): días de gracia antes del bloqueo duro (0 = inmediato).
    if (body?.politica_2fa_gracia_dias !== undefined) {
      const raw = body.politica_2fa_gracia_dias;
      if (typeof raw !== "number" || !Number.isInteger(raw) || raw < 0 || raw > 90) {
        return Response.json(
          { error: "El campo \"politica_2fa_gracia_dias\" debe ser un entero entre 0 y 90" },
          { status: 400 }
        );
      }
      seguridadUpdates.push({ key: "politica_2fa_gracia_dias", value: String(raw) });
    }
    // v4.8 (RF-168): claim del token/userinfo donde leer grupos/roles (ej. "groups").
    if (body?.sso_roles_claim !== undefined) {
      if (typeof body.sso_roles_claim !== "string") {
        return Response.json({ error: "El campo \"sso_roles_claim\" debe ser texto" }, { status: 400 });
      }
      const raw = body.sso_roles_claim.trim();
      if (raw.length > 60) {
        return Response.json(
          { error: "El campo \"sso_roles_claim\" excede el máximo de 60 caracteres" },
          { status: 400 }
        );
      }
      seguridadUpdates.push({ key: "sso_roles_claim", value: raw }); // vacía = default "groups"
    }
    // v4.8 (RF-168): mapeo grupos→rol como JSON {"grupo": "agente", ...}.
    if (body?.sso_role_map !== undefined) {
      if (typeof body.sso_role_map !== "string") {
        return Response.json({ error: "El campo \"sso_role_map\" debe ser texto JSON" }, { status: 400 });
      }
      const raw = body.sso_role_map.trim();
      if (raw.length > 2000) {
        return Response.json(
          { error: "El campo \"sso_role_map\" excede el máximo de 2000 caracteres" },
          { status: 400 }
        );
      }
      if (raw !== "") {
        let mapa: unknown;
        try {
          mapa = JSON.parse(raw);
        } catch {
          return Response.json({ error: "El campo \"sso_role_map\" debe ser JSON válido" }, { status: 400 });
        }
        if (typeof mapa !== "object" || mapa === null || Array.isArray(mapa)) {
          return Response.json(
            { error: "El campo \"sso_role_map\" debe ser un objeto { grupo: rol }" },
            { status: 400 }
          );
        }
        const entradas = Object.entries(mapa as Record<string, unknown>);
        if (entradas.length > 30) {
          return Response.json(
            { error: "El campo \"sso_role_map\" admite hasta 30 grupos" },
            { status: 400 }
          );
        }
        for (const [grupo, rol] of entradas) {
          if (!grupo || grupo.length > 60) {
            return Response.json(
              { error: "Grupo inválido en \"sso_role_map\" (1-60 caracteres)" },
              { status: 400 }
            );
          }
          if (typeof rol !== "string" || !SSO_MAP_ROLES.includes(rol as (typeof SSO_MAP_ROLES)[number])) {
            return Response.json(
              { error: `Rol inválido para "${grupo}": debe ser solicitante | agente | administrador` },
              { status: 400 }
            );
          }
        }
      }
      seguridadUpdates.push({ key: "sso_role_map", value: raw }); // vacía = sin mapeo
    }
    // v4.8 (RF-166): facturación informativa del consumo de la API.
    if (body?.api_billing_enabled !== undefined) {
      if (typeof body.api_billing_enabled !== "boolean") {
        return Response.json({ error: "El campo \"api_billing_enabled\" debe ser booleano" }, { status: 400 });
      }
      seguridadUpdates.push({ key: "api_billing_enabled", value: body.api_billing_enabled ? "true" : "false" });
    }
    if (body?.api_costo_por_llamada !== undefined) {
      if (typeof body.api_costo_por_llamada !== "string") {
        return Response.json({ error: "El campo \"api_costo_por_llamada\" debe ser texto decimal (ej. \"0.35\")" }, { status: 400 });
      }
      const raw = body.api_costo_por_llamada.trim();
      if (!/^\d{1,4}(\.\d{1,4})?$/.test(raw)) {
        return Response.json(
          { error: "El campo \"api_costo_por_llamada\" debe ser un decimal ≥ 0 (ej. \"0.35\")" },
          { status: 400 }
        );
      }
      seguridadUpdates.push({ key: "api_costo_por_llamada", value: raw });
    }
    if (body?.api_moneda !== undefined) {
      if (typeof body.api_moneda !== "string") {
        return Response.json({ error: "El campo \"api_moneda\" debe ser texto" }, { status: 400 });
      }
      const raw = body.api_moneda.trim().toUpperCase();
      if (raw.length < 1 || raw.length > 8) {
        return Response.json(
          { error: "El campo \"api_moneda\" debe tener entre 1 y 8 caracteres" },
          { status: 400 }
        );
      }
      seguridadUpdates.push({ key: "api_moneda", value: raw });
    }
    for (const alerta of ["api_alerta_80", "api_alerta_100"] as const) {
      const raw = body?.[alerta];
      if (raw === undefined) continue;
      if (typeof raw !== "boolean") {
        return Response.json({ error: `El campo "${alerta}" debe ser booleano` }, { status: 400 });
      }
      seguridadUpdates.push({ key: alerta, value: raw ? "true" : "false" });
    }

    // ---- Asistente IA y Nexobot (v5.0, RF-181) ----
    const iaUpdates: { key: string; value: string }[] = [];
    if (body?.ai_enabled !== undefined) {
      if (typeof body.ai_enabled !== "boolean") {
        return Response.json({ error: "El campo \"ai_enabled\" debe ser booleano" }, { status: 400 });
      }
      iaUpdates.push({ key: "ai.enabled", value: body.ai_enabled ? "true" : "false" });
    }
    if (body?.ai_quota_daily !== undefined) {
      const n = typeof body.ai_quota_daily === "number" ? body.ai_quota_daily : Number.NaN;
      if (!Number.isInteger(n) || n < 1 || n > 10000) {
        return Response.json({ error: "El campo \"ai_quota_daily\" debe ser un entero entre 1 y 10000" }, { status: 400 });
      }
      iaUpdates.push({ key: "ai.quota.daily", value: String(n) });
    }
    if (body?.nexobot_enabled !== undefined) {
      if (typeof body.nexobot_enabled !== "boolean") {
        return Response.json({ error: "El campo \"nexobot_enabled\" debe ser booleano" }, { status: 400 });
      }
      iaUpdates.push({ key: "nexobot.enabled", value: body.nexobot_enabled ? "true" : "false" });
    }
    if (body?.nexobot_tone !== undefined) {
      if (!["formal", "cercano", "tecnico"].includes(String(body.nexobot_tone))) {
        return Response.json({ error: "El campo \"nexobot_tone\" debe ser formal | cercano | tecnico" }, { status: 400 });
      }
      iaUpdates.push({ key: "nexobot.tone", value: String(body.nexobot_tone) });
    }
    if (body?.nexobot_language !== undefined) {
      if (!["es", "en"].includes(String(body.nexobot_language))) {
        return Response.json({ error: "El campo \"nexobot_language\" debe ser es | en" }, { status: 400 });
      }
      iaUpdates.push({ key: "nexobot.language", value: String(body.nexobot_language) });
    }
    if (body?.nexobot_autonomy !== undefined) {
      const n = typeof body.nexobot_autonomy === "number" ? body.nexobot_autonomy : -1;
      if (![0, 1, 2].includes(n)) {
        return Response.json({ error: "El campo \"nexobot_autonomy\" debe ser 0 (sugerir), 1 (responder L1) o 2 (responder+clasificar)" }, { status: 400 });
      }
      iaUpdates.push({ key: "nexobot.autonomy", value: String(n) });
    }
    if (body?.nexobot_escalate_keywords !== undefined) {
      if (typeof body.nexobot_escalate_keywords !== "string") {
        return Response.json({ error: "El campo \"nexobot_escalate_keywords\" debe ser texto (palabras separadas por comas)" }, { status: 400 });
      }
      const raw = body.nexobot_escalate_keywords.trim();
      if (raw.length > 300) {
        return Response.json({ error: "El campo \"nexobot_escalate_keywords\" excede el máximo de 300 caracteres" }, { status: 400 });
      }
      iaUpdates.push({ key: "nexobot.escalate_keywords", value: raw });
    }

    const incoming = body?.settings;
    if (incoming !== undefined && (typeof incoming !== "object" || Array.isArray(incoming))) {
      return Response.json({ error: "Body inválido: se espera { settings }" }, { status: 400 });
    }

    // Filtra claves desconocidas y valida tipos/longitudes/formatos.
    // (incoming puede ser undefined cuando solo se actualizan los toggles bool)
    const partial: Partial<BrandingSettings> = {};
    const changedKeys: string[] = [];
    const src = (incoming ?? {}) as Record<string, unknown>;
    for (const key of BRANDING_KEYS) {
      if (!(key in src)) continue;
      const raw = src[key];
      if (typeof raw !== "string") {
        return Response.json({ error: `El campo "${key}" debe ser texto` }, { status: 400 });
      }
      if (raw.length > BRANDING_MAX_LENGTH[key]) {
        return Response.json(
          { error: `El campo "${key}" excede el máximo de ${BRANDING_MAX_LENGTH[key]} caracteres` },
          { status: 400 }
        );
      }
      if (key === "accent_color" && !ACCENT_RE.test(raw)) {
        return Response.json(
          { error: "El color de acento debe tener formato hexadecimal #RRGGBB" },
          { status: 400 }
        );
      }
      partial[key] = raw;
      changedKeys.push(key);
    }

    // ---- Matriz de prioridad ITIL (v4.5.0, RF-124a) ----
    // setPriorityMatrix valida la 4x4 (critica/alta/media/baja en ambos ejes)
    // y hace el upsert de Setting.priority_matrix; si es inválida -> 400.
    let matrixChanged = false;
    if (body?.priority_matrix !== undefined) {
      try {
        await setPriorityMatrix(body.priority_matrix);
        matrixChanged = true;
      } catch {
        return Response.json(
          { error: "Matriz de prioridad inválida: requiere 4 niveles (critica/alta/media/baja) en ambos ejes con prioridades válidas" },
          { status: 400 }
        );
      }
    }

    if (
      changedKeys.length === 0 &&
      boolUpdates.length === 0 &&
      autocloseUpdates.length === 0 &&
      seguridadUpdates.length === 0 &&
      iaUpdates.length === 0 &&
      !portalMode &&
      !matrixChanged
    ) {
      return Response.json({ error: "No hay campos válidos que actualizar" }, { status: 400 });
    }

    // Upsert clave por clave (Setting usa key como @id).
    await db.$transaction([
      ...changedKeys.map((key) =>
        db.setting.upsert({
          where: { key },
          update: { value: partial[key as keyof BrandingSettings] as string },
          create: { key, value: partial[key as keyof BrandingSettings] as string },
        })
      ),
      ...boolUpdates.map((u) =>
        db.setting.upsert({ where: { key: u.key }, update: { value: u.value }, create: { key: u.key, value: u.value } })
      ),
      ...autocloseUpdates.map((u) =>
        db.setting.upsert({ where: { key: u.key }, update: { value: u.value }, create: { key: u.key, value: u.value } })
      ),
      ...seguridadUpdates.map((u) =>
        db.setting.upsert({ where: { key: u.key }, update: { value: u.value }, create: { key: u.key, value: u.value } })
      ),
      // v5.0 (RF-181): claves del asistente IA/Nexobot.
      ...iaUpdates.map((u) =>
        db.setting.upsert({ where: { key: u.key }, update: { value: u.value }, create: { key: u.key, value: u.value } })
      ),
      ...(portalMode
        ? [db.setting.upsert({
            where: { key: "portal_access_mode" },
            update: { value: portalMode },
            create: { key: "portal_access_mode", value: portalMode },
          })]
        : []),
    ]);

    // v4.7 (T1009): la configuración de seguridad audita con acción propia.
    // El client secret NUNCA se registra: solo que se actualizó.
    // v5.0 (RF-181): la configuración de IA audita con acción propia y
    // desactiva la caché de la capa IA (los cambios aplican en caliente).
    if (iaUpdates.length > 0) {
      logAudit({
        user: session.name,
        role: session.role,
        action: "config_ia",
        entity: "configuración",
        details: `Claves cambiadas: ${iaUpdates.map((u) => u.key).join(", ")}`,
      });
      invalidateAiSettingsCache();
    }
    if (seguridadUpdates.length > 0) {
      logAudit({
        user: session.name,
        role: session.role,
        action: "config_seguridad",
        entity: "configuración",
        details: `Claves cambiadas: ${seguridadUpdates
          .map((u) => (u.key === "sso_client_secret" ? "sso_client_secret: (actualizado)" : u.key))
          .join(", ")}`,
      });
    }

    // El resto de claves mantiene su auditoría histórica (si alguna cambió).
    if (
      changedKeys.length > 0 ||
      boolUpdates.length > 0 ||
      autocloseUpdates.length > 0 ||
      portalMode ||
      matrixChanged
    ) {
      logAudit({
        user: session.name,
        role: session.role,
        action: "actualizar",
        entity: "personalización",
        details: `Claves cambiadas: ${[
          ...changedKeys,
          ...boolUpdates.map((u) => u.key),
          ...autocloseUpdates.map((u) => u.key),
          ...(portalMode ? ["portal_access_mode"] : []),
          ...(matrixChanged ? ["priority_matrix"] : []),
        ].join(", ")}`,
      });
    }

    const settings = await readSettings();
    return Response.json({ settings, priority_matrix: await getPriorityMatrix() });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Error interno";
    console.error("[api/settings]", msg);
    return Response.json({ error: "No se pudo guardar la personalización" }, { status: 500 });
  }
}
