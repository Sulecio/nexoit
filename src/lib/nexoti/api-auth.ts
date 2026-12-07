/**
 * Nexo TI — Autenticación de API por tokens personales (v1, RF-136)
 *
 * Los tokens personales permiten llamar a /api/v1/* sin sesión de navegador:
 *   Authorization: Bearer nexoti_<48 chars>
 *
 * Seguridad:
 * - El token en claro (raw) SOLO se muestra una vez al crearse; en base de
 *   datos se guarda su hash SHA-256 (tokenHash) + un prefijo legible de 12
 *   chars para identificarlo en la UI sin exponer material de clave.
 * - Cada token declara scopes (alcances) granulares; la ruta valida el scope
 *   que exige antes de ejecutar lógica de negocio.
 * - Rate-limit por token: ventana deslizante de 60 s con límite global de
 *   120 peticiones o el propio del token (rateLimitPerMin, 1..600).
 * - Cuota mensual de uso (quotaMonthly): contador persistido (usageCount)
 *   con ventana de 30 días. v4.8 (RF-167): write-through — cada llamada
 *   válida se persiste con AWAIT en una transacción (contador + lastUsedAt
 *   + ledger ApiUsageMonthly), de modo que el conteo es visible en tiempo
 *   real: la BD es la fuente de verdad, sin estado en memoria.
 * - v4.8 (RF-166): alertas de cuota al 80 % y 100 % vía notificaciones
 *   in-app al dueño del token, deduplicadas por token+mes+umbral.
 * - v4.9 (RF-176): analítica por endpoint — cada llamada autorizada también
 *   hace upsert de ApiUsageEndpoint (ruta NORMALIZADA: segmentos > 20 chars
 *   → ":id", tope 200) y los rechazos con token identificado (scope 403 /
 *   cuota 429 / rate 429) persisten SOLO el contador `errores` (nunca
 *   usageCount ni ApiUsageMonthly, consistencia con v4.8).
 * - v4.9 (RF-175): alertas de presupuesto mensual de organización al 80 % y
 *   100 % hacia los admins de la org + roots, deduplicadas por Setting
 *   persistente `org_budget_alerta_${orgId}|${YYYY-MM}|${umbral}`.
 * - Caducidad (expiresAt) y revocación (revokedAt) evaluadas en cada uso.
 *
 * Además expone verifyServiceToken() para llamadas servidor-a-servidor
 * internas (jobs programados): compara timing-safe contra el secreto del
 * archivo db/security/jobs-token, que se genera por fuera de la app.
 */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { db } from "@/lib/db";
import { dbPath } from "@/lib/nexoti/paths";
import { logAudit } from "@/lib/nexoti/audit";
import { notifyUsers } from "@/lib/nexoti/notify";

// ---------- Scopes ----------

export type ApiScope =
  | "tickets:read"
  | "tickets:write"
  | "comments:write"
  | "kb:read"
  | "assets:read"
  | "reports:read"
  | "dashboard:read"
  | "jobs:run";

/** Catálogo con etiquetas en español para la UI de gestión de tokens. */
export const API_SCOPES: { scope: ApiScope; etiqueta: string }[] = [
  { scope: "tickets:read", etiqueta: "Leer tickets (con alcance por rol)" },
  { scope: "tickets:write", etiqueta: "Crear y modificar tickets" },
  { scope: "comments:write", etiqueta: "Publicar comentarios en tickets" },
  { scope: "kb:read", etiqueta: "Leer base de conocimiento" },
  { scope: "assets:read", etiqueta: "Leer inventario de activos" },
  { scope: "reports:read", etiqueta: "Leer reportes de desempeño" },
  { scope: "dashboard:read", etiqueta: "Leer tablero de indicadores" },
  { scope: "jobs:run", etiqueta: "Ejecutar trabajos programados" },
];

const API_SCOPE_VALUES = API_SCOPES.map((s) => s.scope);

// ---------- Generación ----------

/**
 * Genera un token nuevo: raw (se muestra UNA vez), hash (se guarda) y
 * prefijo legible (se muestra siempre como identidad del token).
 */
export function generateApiToken(): { raw: string; hash: string; prefix: string } {
  const raw = "nexoti_" + randomBytes(36).toString("base64url");
  const hash = createHash("sha256").update(raw).digest("hex");
  return { raw, hash, prefix: raw.slice(0, 12) };
}

// ---------- Tipos del guard ----------

export type ApiTokenUser = {
  id: string;
  name: string;
  email: string;
  role: string;
  token: { id: string; prefix: string };
};

export type ApiTokenGuard = ApiTokenUser | Response;

/** Interno: usuario validado + scopes parseados del JSON del token. */
type ValidatedUser = ApiTokenUser & { scopes: ApiScope[] };
type ValidatedGuard = ValidatedUser | Response;

// ---------- Rate-limit (ventana deslizante por token) ----------

const RATE_WINDOW_MS = 60_000;
const RATE_MAX = 120;
const rateBuckets = new Map<string, number[]>();

/** Registra un intento; devuelve true si el token ya agotó la ventana.
 *  v4.7 (RF-156): el límite es el propio del token (rateLimitPerMin) o el
 *  global RATE_MAX — el token ya viene cargado, cero queries extra. */
// v5.1.5 (RF-213): exportado para pruebas de propiedades (props/utilidades.test.ts)
export function rateLimitHit(key: string, max: number): boolean {
  const now = Date.now();
  const cutoff = now - RATE_WINDOW_MS;
  const fresh = (rateBuckets.get(key) ?? []).filter((t) => t > cutoff);
  if (fresh.length >= max) {
    rateBuckets.set(key, fresh);
    return true;
  }
  fresh.push(now);
  rateBuckets.set(key, fresh);
  // Limpieza oportunista: purgar buckets agotados cuando el mapa crece.
  if (rateBuckets.size > 512) {
    for (const [k, stamps] of rateBuckets) {
      if (!stamps.some((t) => t > cutoff)) rateBuckets.delete(k);
    }
  }
  return false;
}

// ---------- Cuota de uso mensual (v4.7 RF-156 · v4.8 RF-167 write-through) ----------

/** Ventana mensual de facturación de consumo: 30 días. */
const QUOTA_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

/** v4.7 (RF-156): ¿la ventana mensual de uso venció (o nunca se abrió)? */
function mesVencido(windowStart: Date | null): boolean {
  return !windowStart || Date.now() - windowStart.getTime() > QUOTA_WINDOW_MS;
}

/** v4.8 (RF-166): primer día del mes UTC en curso — clave del ledger mensual. */
function mesActual(): Date {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

/**
 * v4.9 (RF-176): normaliza la ruta para agrupar handlers dinámicos — cada
 * segmento de más de 20 caracteres es un id (cuid/uuid) y se colapsa a
 * ":id"; el resultado se trunca a 200 (tope de la columna ApiUsageEndpoint.ruta).
 *   /api/v1/tickets/cmwh0ppyt0000u1lv31o7a2sb → /api/v1/tickets/:id
 * v5.1.5 (RF-213): exportado para pruebas de propiedades (props/utilidades.test.ts).
 */
export function normalizarRuta(pathname: string): string {
  return pathname
    .split("/")
    .map((s) => (s.length > 20 ? ":id" : s))
    .join("/")
    .slice(0, 200);
}

/** Ruta+método de un Request; jamás lanza ("/" y "GET" como refugio). */
function rutaMetodo(req: Request): { ruta: string; metodo: string } {
  let pathname = "/";
  try {
    pathname = new URL(req.url).pathname;
  } catch {
    /* URL irrelevante: agrupa en "/" */
  }
  return { ruta: normalizarRuta(pathname), metodo: req.method.toUpperCase() };
}

/** Datos del token que necesita la persistencia de uso (subset del findUnique). */
type UsageToken = {
  id: string;
  name: string;
  userId: string;
  usageCount: number;
  usageWindowStart: Date | null;
  quotaMonthly: number | null;
};

/**
 * v4.8 (RF-167): persiste UNA llamada válida con write-through síncrono —
 * una sola transacción actualiza el contador (usageCount, reiniciando la
 * ventana si venció) + lastUsedAt del token, hace upsert del ledger
 * mensual ApiUsageMonthly y (v4.9, RF-176) del consumo por endpoint
 * ApiUsageEndpoint con la ruta normalizada. Update por PK en SQLite =
 * sub-ms: el objetivo ES el tiempo real (la petición siguiente ya lee el
 * valor fresco).
 *
 * Es telemetría, no gate: si la transacción falla se registra en consola y
 * la petición continúa igual (nunca rompe la respuesta).
 *
 * @returns el nuevo conteo estimado de usageCount (para las alertas).
 */
async function persistUsage(token: UsageToken, req: Request): Promise<number> {
  const ahora = new Date();
  const mes = mesActual();
  const ventanaNueva = token.usageWindowStart == null || mesVencido(token.usageWindowStart);
  // Conteo estimado tras esta llamada (lo que deja la BD si todo va bien).
  const nuevo = ventanaNueva ? 1 : token.usageCount + 1;
  const { ruta, metodo } = rutaMetodo(req);
  try {
    await db.$transaction([
      db.apiToken.update({
        where: { id: token.id },
        data: ventanaNueva
          ? { usageCount: 1, usageWindowStart: ahora, lastUsedAt: ahora }
          : { usageCount: { increment: 1 }, lastUsedAt: ahora },
      }),
      db.apiUsageMonthly.upsert({
        where: { tokenId_mes: { tokenId: token.id, mes } },
        update: { llamadas: { increment: 1 } },
        create: { tokenId: token.id, mes, llamadas: 1 },
      }),
      // v4.9 (RF-176): una fila por token+mes+ruta normalizada+método.
      db.apiUsageEndpoint.upsert({
        where: { tokenId_mes_ruta_metodo: { tokenId: token.id, mes, ruta, metodo } },
        update: { llamadas: { increment: 1 } },
        create: { tokenId: token.id, mes, ruta, metodo, llamadas: 1 },
      }),
    ]);
  } catch (err) {
    // Telemetría, no gate: el conteo jamás frena la petición.
    console.error("[api-auth] no se pudo persistir el uso del token:", err);
  }
  return nuevo;
}

/** Token ya identificado, para persistir rechazos por endpoint (RF-176). */
type EndpointToken = { id: string };

/**
 * v4.9 (RF-176): persiste UN rechazo (scope 403 / cuota 429 / rate 429) en
 * ApiUsageEndpoint — SOLO incrementa `errores`; jamás toca usageCount ni
 * ApiUsageMonthly (la cuota y el rate cuentan llamadas AUTORIZADAS,
 * consistencia con v4.8). Best-effort: envuelto en try/catch, un fallo
 * aquí nunca sustituye la respuesta de rechazo original.
 */
async function persistUsageError(token: EndpointToken, req: Request): Promise<void> {
  try {
    const mes = mesActual();
    const { ruta, metodo } = rutaMetodo(req);
    await db.apiUsageEndpoint.upsert({
      where: { tokenId_mes_ruta_metodo: { tokenId: token.id, mes, ruta, metodo } },
      update: { errores: { increment: 1 } },
      create: { tokenId: token.id, mes, ruta, metodo, llamadas: 0, errores: 1 },
    });
  } catch (err) {
    console.error("[api-auth] no se pudo persistir el rechazo del endpoint:", err);
  }
}

// ---------- Alertas de cuota 80/100 % (v4.8, RF-166) ----------

/** Cache TTL 60 s de los flags api_alerta_80 / api_alerta_100. */
const alertFlagCache = new Map<string, { valor: boolean; leidoAt: number }>();

/** ¿Está activa la alerta? (Setting "true"/"false", default activada.) */
async function alertaActiva(key: "api_alerta_80" | "api_alerta_100"): Promise<boolean> {
  const cached = alertFlagCache.get(key);
  if (cached && Date.now() - cached.leidoAt < 60_000) return cached.valor;
  try {
    const row = await db.setting.findUnique({ where: { key } });
    const valor = row?.value !== "false";
    alertFlagCache.set(key, { valor, leidoAt: Date.now() });
    return valor;
  } catch {
    return true; // ante duda, notificar
  }
}

/** Dedupe de alertas ya enviadas: `${tokenId}|${YYYY-MM}|${80|100}`. */
const quotaAlertsSent = new Set<string>();

/**
 * v4.8 (RF-166): dispara (fire-and-forget) las notificaciones de cuota al
 * 80 % y al 100 % hacia el dueño del token. Deduplicadas por token+mes+
 * umbral; si el Set crece sin control (>1000 claves) se purga entero como
 * protección de memoria. Nunca lanza: es telemetría, no parte del gate.
 */
function notificarCuota(token: UsageToken, nuevo: number): void {
  const quota = token.quotaMonthly;
  if (quota == null || quota < 1) return;
  if (quotaAlertsSent.size > 1000) quotaAlertsSent.clear();
  const mes = mesActual().toISOString().slice(0, 7);
  if (nuevo >= quota) {
    const key = `${token.id}|${mes}|100`;
    if (quotaAlertsSent.has(key)) return;
    void alertaActiva("api_alerta_100")
      .then((activa) => {
        if (!activa || quotaAlertsSent.has(key)) return;
        quotaAlertsSent.add(key);
        return notifyUsers([token.userId], {
          type: "sistema",
          title: "Cuota de API agotada (100%)",
          body: `El token "${token.name}" alcanzó ${nuevo} de ${quota} llamadas de este mes. `
            + "Las peticiones adicionales recibirán 429 hasta el reinicio de la ventana.",
        });
      })
      .catch(() => {});
    return;
  }
  if (nuevo >= 0.8 * quota) {
    const key = `${token.id}|${mes}|80`;
    if (quotaAlertsSent.has(key)) return;
    void alertaActiva("api_alerta_80")
      .then((activa) => {
        if (!activa || quotaAlertsSent.has(key)) return;
        quotaAlertsSent.add(key);
        return notifyUsers([token.userId], {
          type: "sistema",
          title: "Cuota de API al 80%",
          body: `El token "${token.name}" acumula ${nuevo} de ${quota} llamadas de este mes (80%). `
            + "Revisa los límites del token en la administración para evitar un corte de servicio.",
        });
      })
      .catch(() => {});
  }
}

// ---------- Alertas de presupuesto de organización 80/100 % (v4.9, RF-175) ----------

/** Token con la organización del dueño cargada (include de validateApiToken). */
type BudgetToken = {
  user: {
    organizationId: string | null;
    organization: { id: string; name: string; presupuestoMensual: number | null } | null;
  };
};

/**
 * v4.9 (RF-175): tras cada llamada autorizada, comprueba (best-effort, con
 * await pero envuelto en try/catch — jamás rompe la petición) el consumo
 * acumulado del mes de TODA la organización del dueño del token contra su
 * presupuesto mensual. Al 80 % y al 100 % notifica a los admins de la org
 * MÁS los usuarios root, deduplicado por Setting persistente
 * `org_budget_alerta_${orgId}_${YYYY-MM}_${umbral}` (sobrevive reinicios,
 * a diferencia del Set en memoria de notificarCuota). El dedupe persistente
 * es atómico por PK: si dos llamadas concurrentes lo intentan, la segunda
 * falla el create y se descarta sola.
 */
async function notificarPresupuesto(token: BudgetToken): Promise<void> {
  try {
    const org = token.user.organization;
    if (!org || org.presupuestoMensual == null || org.presupuestoMensual <= 0) return;
    // Sin facturación no hay costo que comparar (mismo gate que el informe).
    const billingRow = await db.setting.findUnique({ where: { key: "api_billing_enabled" } });
    if (billingRow?.value !== "true") return;
    const costoRow = await db.setting.findUnique({ where: { key: "api_costo_por_llamada" } });
    const costoParseado = Number.parseFloat(costoRow?.value ?? "");
    const costoPorLlamada =
      Number.isFinite(costoParseado) && costoParseado >= 0 ? costoParseado : 0;
    // Consumo del mes de TODOS los tokens de la org (where anidado por relación).
    const mes = mesActual();
    const agg = await db.apiUsageMonthly.aggregate({
      _sum: { llamadas: true },
      where: { mes, token: { user: { organizationId: org.id } } },
    });
    const costoOrg = Math.round((agg._sum.llamadas ?? 0) * costoPorLlamada * 100) / 100;
    const pct = (costoOrg / org.presupuestoMensual) * 100;
    const mesISO = mes.toISOString().slice(0, 7);
    const pctTxt = Math.round(pct * 10) / 10;
    for (const umbral of [80, 100] as const) {
      if (pct < umbral) continue;
      const key = `org_budget_alerta_${org.id}_${mesISO}_${umbral}`;
      const yaEnviada = await db.setting.findUnique({ where: { key } });
      if (yaEnviada) continue;
      // Marca ANTES de notificar: el create es el dedupe (PK única).
      await db.setting.create({ data: { key, value: new Date().toISOString() } });
      const destinatarios = await db.user.findMany({
        where: { active: true, OR: [{ role: "admin", organizationId: org.id }, { isRoot: true }] },
        select: { id: true },
      });
      await notifyUsers(
        destinatarios.map((u) => u.id),
        {
          type: "sistema",
          title: `Presupuesto de ${org.name}: ${pctTxt}% consumido`,
          body: `Presupuesto de ${org.name}: ${pctTxt}% consumido (${costoOrg} de ${org.presupuestoMensual}). `
            + (umbral >= 100
              ? "El gasto de API del mes superó el presupuesto asignado."
              : "Revisa el consumo de API antes de superar el presupuesto asignado."),
        }
      );
    }
  } catch (err) {
    // Telemetría, no gate: jamás rompe la llamada autorizada.
    console.error("[api-auth] no se pudo evaluar el presupuesto de la organización:", err);
  }
}

// ---------- Guard principal ----------

/** Extrae "Bearer <t>" del header Authorization; null si no aplica. */
function readBearer(req: Request): string | null {
  const auth = req.headers.get("authorization");
  if (!auth?.startsWith("Bearer ")) return null;
  const token = auth.slice(7).trim();
  return token || null;
}

/**
 * Núcleo de validación (async: consulta el hash en base de datos).
 * Orden del brief RF-136: formato → existencia → revocación → caducidad →
 * usuario activo → scope → rate-limit → telemetría (lastUsedAt + auditoría).
 */
async function validateApiToken(req: Request, requiredScope: ApiScope | null): Promise<ValidatedGuard> {
  const raw = readBearer(req);
  if (!raw || !raw.startsWith("nexoti_")) {
    return Response.json(
      { error: "Token ausente o con formato inválido: se espera Authorization: Bearer nexoti_..." },
      { status: 401 }
    );
  }

  const tokenHash = createHash("sha256").update(raw).digest("hex");
  const token = await db.apiToken.findUnique({
    where: { tokenHash },
    // v4.9 (RF-175): la organización del dueño alimenta las alertas de
    // presupuesto mensual (presupuestoMensual en Organization).
    include: {
      user: { include: { organization: { select: { id: true, name: true, presupuestoMensual: true } } } },
    },
  });

  if (!token) {
    return Response.json({ error: "Token inválido" }, { status: 401 });
  }
  if (token.revokedAt) {
    return Response.json({ error: "Token revocado" }, { status: 401 });
  }
  if (token.expiresAt && token.expiresAt.getTime() < Date.now()) {
    return Response.json({ error: "Token expirado" }, { status: 401 });
  }
  if (!token.user.active) {
    return Response.json({ error: "El usuario del token está desactivado" }, { status: 401 });
  }

  const scopes: ApiScope[] = Array.isArray(token.scopes)
    ? (token.scopes as unknown[]).filter((s): s is ApiScope =>
        typeof s === "string" && (API_SCOPE_VALUES as string[]).includes(s)
      )
    : [];

  if (requiredScope !== null && !scopes.includes(requiredScope)) {
    // v4.9 (RF-176): rechazo con token identificado → cuenta como error del
    // endpoint (best-effort, jamás sustituye el 403).
    await persistUsageError(token, req);
    return Response.json(
      { error: `Alcance insuficiente: se requiere ${requiredScope}` },
      { status: 403 }
    );
  }
  if (requiredScope === null && scopes.length === 0) {
    await persistUsageError(token, req);
    return Response.json({ error: "El token no tiene alcances asignados" }, { status: 403 });
  }

  // v4.8 (RF-167): cuota mensual — la BD es la fuente de verdad: el
  // findUnique de arriba ya trae el usageCount fresco del write-through de
  // la petición anterior (sin pendientes en memoria). Si la ventana venció,
  // no se bloquea aún: el write-through de ESTA petición la reinicia.
  if (token.quotaMonthly !== null && !mesVencido(token.usageWindowStart)) {
    if (token.usageCount >= token.quotaMonthly) {
      await persistUsageError(token, req);
      return Response.json(
        { error: `Cuota mensual excedida: ${token.usageCount} de ${token.quotaMonthly} llamadas` },
        { status: 429, headers: { "Retry-After": "3600" } }
      );
    }
  }

  // v4.7 (RF-156): rate-limit con el límite propio del token (o el global).
  const limit = token.rateLimitPerMin ?? RATE_MAX;
  if (rateLimitHit(token.id, limit)) {
    await persistUsageError(token, req);
    return Response.json(
      { error: `Límite de peticiones excedido: máximo ${limit} por minuto` },
      { status: 429, headers: { "Retry-After": "60" } }
    );
  }

  // Telemetría (solo si pasó TODO): write-through síncrono (v4.8, RF-167) —
  // UNA transacción persiste usageCount (o reinicia la ventana vencida),
  // lastUsedAt, el ledger mensual ApiUsageMonthly y el consumo por endpoint
  // ApiUsageEndpoint (v4.9, RF-176, ruta normalizada). Update por PK en
  // SQLite = sub-ms; si falla, solo queda en consola (telemetría, no gate).
  const nuevo = await persistUsage(token, req);
  // v4.8 (RF-166): alertas de cuota 80/100 % al dueño (fire-and-forget).
  notificarCuota(token, nuevo);
  // v4.9 (RF-175): alertas de presupuesto de organización 80/100 % a sus
  // admins + roots (best-effort con await, dedupe por Setting persistente).
  await notificarPresupuesto(token);

  logAudit({
    user: token.user.name,
    role: `${token.user.role}+api`,
    action: "api",
    entity: requiredScope ?? "cualquiera",
    entityId: token.prefix,
    details: `${req.method} ${new URL(req.url).pathname}`,
  });

  return {
    id: token.user.id,
    name: token.user.name,
    email: token.user.email,
    role: token.user.role,
    token: { id: token.id, prefix: token.prefix },
    scopes,
  };
}

/**
 * Guard para rutas /api/v1: exige token válido CON el scope indicado.
 * Devuelve el usuario del token o la Response de error (401/403/429).
 *
 *   const guard = await requireApiToken(req, "tickets:read");
 *   if (guard instanceof Response) return guard;
 */
export async function requireApiToken(req: Request, scope: ApiScope): Promise<ApiTokenGuard> {
  return validateApiToken(req, scope);
}

/**
 * Guard para /api/v1/me: valida el token SIN exigir un scope específico —
 * basta con que tenga al menos un alcance conocido.
 */
export async function requireAnyApiToken(req: Request): Promise<ApiTokenGuard> {
  return validateApiToken(req, null);
}

// ---------- Token de servicio (llamadas internas servidor-a-servidor) ----------

/**
 * Verifica el token de servicio (jobs programados) contra el secreto del
 * archivo db/security/jobs-token. Mismo patrón de lectura que el
 * session-secret de auth.ts, pero SIN crear el archivo si no existe:
 * el secreto lo genera el operador (o el servicio de jobs) por fuera.
 * Comparación timing-safe; longitudes distintas → false.
 *
 * v5.1.5 (RF-211): caché con TTL de 30 s — antes cada POST /api/jobs/run
 * (el gateway lo dispara cada 60 s) pagaba existsSync+readFileSync. TTL
 * corto a propósito: si el operador rota el secreto del archivo, la ventana
 * máxima de inconsistencia es de medio minuto.
 */
let serviceTokenCache: { valor: string; leidoAt: number } | null = null;

export function verifyServiceToken(req: Request): boolean {
  const presented = readBearer(req);
  if (!presented) return false;
  let expected: string;
  const cached = serviceTokenCache;
  if (cached && Date.now() - cached.leidoAt < 30_000) {
    expected = cached.valor;
  } else {
    const file = path.join(dbPath("security"), "jobs-token");
    if (!existsSync(file)) return false;
    try {
      expected = readFileSync(file, "utf8").trim();
    } catch {
      return false;
    }
    if (!expected) return false;
    serviceTokenCache = { valor: expected, leidoAt: Date.now() };
  }
  const a = Buffer.from(presented);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}
