/**
 * ============================================================
 * Nexo TI — mcp-server · Servidor MCP (Model Context Protocol)
 * v5.0, RF-177 — SPEC: download/NEXOTI-SPEC-v5.0.md
 * Análisis fuente: download/NEXOTI-ANALISIS-v5-MCP-NEXOBOT.md (§2)
 * ============================================================
 *
 * - HTTP streamable MCP sobre JSON-RPC 2.0 (POST / o /mcp) en el PUERTO
 *   FIJO 3004 con bind 127.0.0.1: el gateway Caddy demultiplexa por
 *   ?XTransformPort=3004. Implementación propia del contrato (decisión
 *   D2-bis: cero dependencias nuevas — initialize/tools/resources/prompts
 *   son superficie estable de MCP 2025-03-26).
 * - Auth: Authorization: Bearer nexoti_... (token personal). La identidad
 *   se resuelve contra GET /api/v1/me de la app (caché 60 s) y cada
 *   tools/call REENVÍA el mismo token a /api/v1/* → hereda scopes, cuotas
 *   mensuales, rate-limit por token, telemetría por endpoint y auditoría.
 * - Rate-limit propio: 60 lecturas/min y 10 escrituras/min por usuario.
 * - Bitácora: cada invocación registra mcp:<herramienta> en la MISMA
 *   bitácora JSON de la app (db/audit/audit-log.json). Si el actor es el
 *   usuario bot (isBot) y la herramienta es de escritura, además deja
 *   BotActionLog (RF-180).
 * - GET /health → diagnóstico (raíz, motor, app viva, catálogo).
 *
 * Métodos: initialize · notifications/initialized · ping · tools/list ·
 * tools/call · resources/list · resources/read · prompts/list · prompts/get
 */
import { randomUUID } from "node:crypto";
import { db, initDb } from "./lib/db";
import { resolveProjectRoot, readBearer, resolveTokenUser, logAudit, SlidingWindowLimiter, isStaff, APP_BASE } from "./lib/core";
import {
  TOOLS,
  PROMPTS,
  RESOURCES,
  toolByName,
  readResource,
  ToolError,
  AppError,
  type ToolContext,
} from "./tools";

const PORT = 3004; // fijo (tabla de puertos: 3000 app · 3003 chat · 3030 email · 3031 oidc · 3004 MCP)
const HOST = "127.0.0.1"; // bind local: el único borde público es el gateway
const ROOT = resolveProjectRoot();
const ENGINE = /^(mysql|mariadb):\/\//i.test(process.env.DATABASE_URL ?? "") ? "MariaDB/MySQL" : "SQLite";
const PROTOCOL_VERSION = "2025-03-26";
const SERVER_INFO = { name: "nexoti-mcp", version: "5.0.0" };

/** Rate-limits por usuario (SPEC §B): lecturas 60/min · escrituras 10/min. */
const readLimiter = new SlidingWindowLimiter(60, 60_000);
const writeLimiter = new SlidingWindowLimiter(10, 60_000);

const log = (...args: unknown[]) => console.log(`[mcp-server ${new Date().toISOString()}]`, ...args);

// ---------- JSON-RPC ----------

interface JsonRpcRequest {
  jsonrpc?: string;
  id?: unknown;
  method?: string;
  params?: unknown;
}

function rpcResult(id: unknown, result: unknown): Response {
  return Response.json({ jsonrpc: "2.0", id: id ?? null, result }, { status: 200 });
}

function rpcError(id: unknown, code: number, message: string, data?: unknown, status = 200): Response {
  const error: Record<string, unknown> = { code, message };
  if (data !== undefined) error.data = data;
  return Response.json({ jsonrpc: "2.0", id: id ?? null, error }, { status });
}

// ---------- Handlers MCP ----------

function handleInitialize(id: unknown): Response {
  const res = rpcResult(id, {
    protocolVersion: PROTOCOL_VERSION,
    capabilities: {
      tools: { listChanged: false },
      resources: { subscribe: false, listChanged: false },
      prompts: { listChanged: false },
    },
    serverInfo: SERVER_INFO,
    instructions:
      "Servidor MCP de Nexo TI (gestión de TI). Herramientas con prefijo nexoti_. " +
      "Los permisos son los del token personal utilizado (un solicitante solo ve sus tickets; " +
      "el personal TI ve la mesa completa; reportes solo admin). Nunca se exponen auth, " +
      "administración, bitácras sensibles ni diagnósticos de red.",
  });
  res.headers.set("Mcp-Session-Id", randomUUID());
  return res;
}

function handleToolsList(id: unknown): Response {
  return rpcResult(id, {
    tools: TOOLS.map((t) => ({
      name: t.name,
      description: t.description,
      inputSchema: t.inputSchema,
    })),
  });
}

async function handleToolsCall(id: unknown, params: unknown, ctx: ToolContext): Promise<Response> {
  const p = (params ?? {}) as { name?: string; arguments?: Record<string, unknown> };
  const tool = toolByName(String(p.name ?? ""));
  if (!tool) {
    return rpcError(id, -32602, `Herramienta desconocida: ${String(p.name ?? "—")}`, {
      disponibles: TOOLS.map((t) => t.name),
    });
  }
  // Autorización: la capa MCP angosta, nunca ensancha (§2.5).
  if (tool.scope && !ctx.user.scopes.includes(tool.scope)) {
    return rpcError(id, -32003, `Alcance insuficiente: la herramienta exige el scope '${tool.scope}'`, {
      scopeRequerido: tool.scope,
      scopesDelToken: ctx.user.scopes,
    });
  }
  if (tool.staffOnly && !isStaff(ctx.user.role)) {
    return rpcError(id, -32003, "Esta herramienta requiere personal TI (agente o administrador)");
  }
  if (tool.adminOnly && ctx.user.role !== "admin") {
    return rpcError(id, -32003, "Esta herramienta requiere rol administrador");
  }
  // Rate-limit propio por usuario.
  const limiter = tool.write ? writeLimiter : readLimiter;
  if (!limiter.allow(`${ctx.user.id}:${tool.write ? "w" : "r"}`)) {
    return rpcError(id, -32004, `Límite MCP excedido (${tool.write ? 10 : 60} ${tool.write ? "escrituras" : "lecturas"}/min)`, undefined);
  }

  const args = (p.arguments ?? {}) as Record<string, unknown>;
  const started = Date.now();
  try {
    const result = await tool.handler(args, ctx);
    auditToolCall(tool.name, tool.write, ctx, "ok", Date.now() - started);
    return rpcResult(id, {
      content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
      isError: false,
    });
  } catch (err) {
    const latencia = Date.now() - started;
    if (err instanceof ToolError) {
      auditToolCall(tool.name, tool.write, ctx, "error_param", latencia);
      return rpcResult(id, {
        content: [{ type: "text", text: `Error de parámetros: ${err.message}` }],
        isError: true,
      });
    }
    if (err instanceof AppError) {
      auditToolCall(tool.name, tool.write, ctx, `error_app_${err.status}`, latencia);
      const msg =
        (err.body as { error?: string })?.error ?? `La app respondió ${err.status}`;
      return rpcResult(id, {
        content: [{ type: "text", text: `La aplicación rechazó la operación (${err.status}): ${msg}` }],
        isError: true,
      });
    }
    auditToolCall(tool.name, tool.write, ctx, "error_interno", latencia);
    log("error en tools/call", tool.name, err);
    return rpcResult(id, {
      content: [{ type: "text", text: "Error interno del servidor MCP (ver bitácora del servicio)" }],
      isError: true,
    });
  }
}

/** Bitácora unificada + BotActionLog cuando el actor es el bot (RF-180). */
function auditToolCall(tool: string, write: boolean, ctx: ToolContext, result: string, latencyMs: number): void {
  logAudit({
    user: ctx.user.name,
    role: `${ctx.user.role}+mcp`,
    action: `mcp:${tool}`,
    entity: "mcp",
    entityId: ctx.user.tokenPrefix,
    details: `${write ? "escritura" : "lectura"} · ${result} · ${latencyMs}ms`,
  });
  if (write) {
    // Best-effort: si falla, la invocación ya quedó en la bitácora general.
    void (async () => {
      try {
        const bot = await db.user.findFirst({ where: { isBot: true, active: true }, select: { id: true } });
        if (bot?.id === ctx.user.id) {
          await db.botActionLog.create({
            data: {
              botUserId: ctx.user.id,
              tool: `mcp:${tool}`,
              targetType: "mcp",
              result,
              params: null,
            },
          });
        }
      } catch {
        /* telemetría, no gate */
      }
    })();
  }
}

function handleResourcesList(id: unknown): Response {
  return rpcResult(id, { resources: RESOURCES });
}

async function handleResourcesRead(id: unknown, params: unknown, ctx: ToolContext): Promise<Response> {
  const uri = String((params as { uri?: string })?.uri ?? "");
  if (!uri) return rpcError(id, -32602, "Falta 'uri'");
  const content = await readResource(uri, ctx);
  if (!content) return rpcError(id, -32002, `Recurso no encontrado o sin permisos: ${uri}`);
  return rpcResult(id, { contents: [{ uri, mimeType: content.mimeType, text: content.text }] });
}

function handlePromptsList(id: unknown): Response {
  return rpcResult(id, {
    prompts: PROMPTS.map((p) => ({
      name: p.name,
      description: p.description,
      arguments: p.arguments,
    })),
  });
}

function handlePromptsGet(id: unknown, params: unknown): Response {
  const p = (params ?? {}) as { name?: string; arguments?: Record<string, string> };
  const prompt = PROMPTS.find((x) => x.name === p.name);
  if (!prompt) return rpcError(id, -32602, `Prompt desconocido: ${String(p.name ?? "—")}`);
  const args = p.arguments ?? {};
  for (const a of prompt.arguments) {
    if (a.required && !args[a.name]) return rpcError(id, -32602, `El argumento '${a.name}' es obligatorio`);
  }
  return rpcResult(id, {
    description: prompt.description,
    messages: [
      {
        role: "user",
        content: { type: "text", text: prompt.build(args) },
      },
    ],
  });
}

// ---------- Servidor HTTP ----------

async function appAlive(): Promise<boolean> {
  try {
    const res = await fetch(`${APP_BASE}/api/portal/status`, { signal: AbortSignal.timeout(3000) });
    return res.ok;
  } catch {
    return false;
  }
}

const server = Bun.serve({
  port: PORT,
  hostname: HOST,
  idleTimeout: 60,
  async fetch(req): Promise<Response> {
    const url = new URL(req.url);

    // ---- Health (patrón chat-service) ----
    if (url.pathname === "/health") {
      return Response.json({
        ok: ROOT !== null,
        service: "nexoti-mcp",
        version: SERVER_INFO.version,
        root: ROOT,
        engine: ENGINE,
        appAlive: await appAlive(),
        tools: TOOLS.length,
        recursos: RESOURCES.length,
        prompts: PROMPTS.length,
        uptimeSec: Math.round(process.uptime()),
      });
    }

    // ---- Documento informativo (GET) ----
    if (req.method === "GET") {
      return Response.json({
        service: "Nexo TI — Servidor MCP (Model Context Protocol)",
        version: SERVER_INFO.version,
        protocol: `MCP streamable HTTP (JSON-RPC 2.0) · ${PROTOCOL_VERSION}`,
        uso: "POST / (o /mcp) con Authorization: Bearer <token personal nexoti_...>",
        herramientas: TOOLS.map((t) => t.name),
        recursos: RESOURCES.map((r) => r.uri),
        prompts: PROMPTS.map((p) => p.name),
        gateway: "/?XTransformPort=3004",
        health: "/health",
      });
    }

    if (req.method !== "POST" || (url.pathname !== "/" && url.pathname !== "/mcp")) {
      return Response.json({ error: "Ruta no encontrada" }, { status: 404 });
    }

    // ---- Auth obligatoria en TODO el endpoint (SPEC §B RF-177) ----
    const token = readBearer(req);
    if (!token || !token.startsWith("nexoti_")) {
      return rpcError(null, -32001, "Se requiere Authorization: Bearer nexoti_... (token personal de Nexo TI)", undefined, 401);
    }
    const user = await resolveTokenUser(token);
    if (!user) {
      return rpcError(null, -32001, "Token inválido, revocado o expirado", undefined, 401);
    }

    // ---- Parse JSON-RPC ----
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return rpcError(null, -32700, "JSON malformado");
    }

    // Lote (batch): procesar cada petición y responder con un arreglo.
    if (Array.isArray(body)) {
      if (body.length === 0) return rpcError(null, -32600, "Lote vacío");
      // v5.0.1 (RS-07, hallazgo M4-a): tope de ítems del lote — una sola
      // petición HTTP no puede amplificar N despachos internos (CPU, fetches
      // a la app, memoria de respuestas). Se rechaza el lote ENTERO sin
      // procesar nada.
      if (body.length > 10) {
        return rpcError(null, -32603, "Lote demasiado grande: máx. 10 ítems");
      }
      const results: unknown[] = [];
      for (const item of body) {
        const r = await dispatch(item, token, user);
        if (r) results.push(await r.json());
      }
      return Response.json(results);
    }

    const res = await dispatch(body, token, user);
    if (res) return res;
    // Notificación (sin id): aceptada sin cuerpo de respuesta.
    return new Response(null, { status: 202 });
  },
});

/** Despacha UNA petición JSON-RPC; null si es notificación (sin id). */
async function dispatch(body: unknown, token: string, user: Awaited<ReturnType<typeof resolveTokenUser>>): Promise<Response | null> {
  const req = (body ?? {}) as JsonRpcRequest;
  const id = req.id;
  const hasId = id !== undefined && id !== null;
  const method = String(req.method ?? "");
  const ctx: ToolContext | null = user ? { token, user, db } : null;

  switch (method) {
    case "initialize":
      return handleInitialize(id);
    case "notifications/initialized":
    case "notifications/cancelled":
      return null; // notificación: 202 sin cuerpo
    case "ping":
      return rpcResult(id, {});
    case "tools/list":
      return handleToolsList(id);
    case "tools/call":
      if (!ctx) return rpcError(id, -32001, "Sin identidad", undefined, 401);
      return handleToolsCall(id, req.params, ctx);
    case "resources/list":
      if (!ctx) return rpcError(id, -32001, "Sin identidad", undefined, 401);
      return handleResourcesList(id);
    case "resources/read":
      if (!ctx) return rpcError(id, -32001, "Sin identidad", undefined, 401);
      return handleResourcesRead(id, req.params, ctx);
    case "prompts/list":
      return handlePromptsList(id);
    case "prompts/get":
      return handlePromptsGet(id, req.params);
    default:
      if (!hasId) return null; // notificación desconocida: ignorar (spec JSON-RPC)
      return rpcError(id, -32601, `Método no soportado: ${method}`);
  }
}

// ---------- Arranque ----------

await initDb();
log(`Servidor MCP escuchando en http://${HOST}:${PORT} (raíz: ${ROOT ?? "NO RESUELTA"})`);
log(`Motor: ${ENGINE} · Herramientas: ${TOOLS.length} · Recursos: ${RESOURCES.length} · Prompts: ${PROMPTS.length}`);
log(`App objetivo (reenvío /api/v1/*): ${APP_BASE} · Gateway público: /?XTransformPort=${PORT}`);

process.on("SIGTERM" /* caddy/restart */, () => {
  server.stop(true);
  process.exit(0);
});
