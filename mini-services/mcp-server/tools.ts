/**
 * Nexo TI — mcp-server · Catálogo de herramientas, recursos y prompts
 * (v5.0, RF-177 — SPEC §B)
 *
 * Convención `nexoti_<dominio>_<acción>`. Cada herramienta:
 *  1. declara scope mínimo y rol mínimo (la capa MCP angosta, nunca ensancha);
 *  2. reenvía a la REST /api/v1/* de la app CON el token del llamador
 *     (hereda scopes, cuotas, telemetría y auditoría) — decisión D-MCP-ARCH;
 *  3. solo `nexoti_kb_article_get` y los recursos leen por Prisma directo
 *     (lecturas acotadas sin ruta v1 dedicada).
 *
 * Lista negra permanente (SPEC §B, análisis §2.6): /api/audit/*, /api/admin/*,
 * /api/auth/*, /api/settings sensible, /api/diagnostics/*, secretos — jamás
 * se exponen aquí.
 */
import type { Prisma } from "../generated/client";
import type { db as Db } from "./lib/db";
import { callApp, isStaff, type AppUser } from "./lib/core";

export interface ToolContext {
  token: string;
  user: AppUser;
  db: typeof Db;
}

export interface ToolDef {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  scope: string | null; // scope mínimo exigido (null = cualquier token con alcances)
  write: boolean;
  staffOnly?: boolean;
  adminOnly?: boolean;
  handler: (args: Record<string, unknown>, ctx: ToolContext) => Promise<unknown>;
}

// ---------- Utilidades ----------

function asString(v: unknown, def?: string): string | undefined {
  return typeof v === "string" && v.trim() ? v.trim() : def;
}

function asInt(v: unknown, min: number, max: number, def: number): number {
  const n = typeof v === "number" ? v : Number.parseInt(String(v ?? ""), 10);
  if (!Number.isFinite(n)) return def;
  return Math.min(Math.max(Math.round(n), min), max);
}

/** Resuelve "TKT-0046" o cuid → id de ticket (Prisma directo, solo lectura). */
async function resolveTicketId(idOrCode: string, ctx: ToolContext): Promise<string | null> {
  const raw = idOrCode.trim();
  if (/^TKT-\d+$/i.test(raw)) {
    const t = await ctx.db.ticket.findUnique({ where: { code: raw.toUpperCase() }, select: { id: true } });
    return t?.id ?? null;
  }
  if (/^c[a-z0-9]{20,32}$/.test(raw)) return raw;
  return null;
}

// ---------- Herramientas ----------

export const TOOLS: ToolDef[] = [
  {
    name: "nexoti_me",
    description:
      "Identidad del token activo: usuario (nombre, rol) y alcances (scopes) del token. Útil para verificar credenciales antes de operar.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    scope: null,
    write: false,
    handler: async (_a, ctx) => {
      const r = await callApp(ctx.token, "GET", "/api/v1/me");
      return r.body;
    },
  },
  {
    name: "nexoti_ticket_list",
    description:
      "Lista tickets con filtros (q texto, status, priority, type, queue, overdue) y paginación (limit, offset). Un solicitante solo ve SUS tickets; el personal ve la mesa completa. Respuesta: { data: { tickets, total } }.",
    inputSchema: {
      type: "object",
      properties: {
        q: { type: "string", description: "Búsqueda libre (título, código, descripción)" },
        status: { type: "string", enum: ["abierto", "en_proceso", "pendiente_usuario", "resuelto", "cerrado"] },
        priority: { type: "string", enum: ["critica", "alta", "media", "baja"] },
        type: { type: "string", enum: ["incidente", "solicitud", "cambio"] },
        queue: { type: "string", description: "Cola especial: 'mis_abiertos', 'sin_asignar', 'vencidos'" },
        overdue: { type: "boolean", description: "Solo tickets vencidos (SLA)" },
        limit: { type: "number", description: "Máx. resultados (1..200, default 50)" },
        offset: { type: "number", description: "Desplazamiento de paginación" },
      },
      additionalProperties: false,
    },
    scope: "tickets:read",
    write: false,
    handler: async (args, ctx) => {
      const sp = new URLSearchParams();
      const q = asString(args.q);
      if (q) sp.set("q", q);
      for (const [k, enumVals] of [
        ["status", ["abierto", "en_proceso", "pendiente_usuario", "resuelto", "cerrado"]],
        ["priority", ["critica", "alta", "media", "baja"]],
        ["type", ["incidente", "solicitud", "cambio"]],
      ] as const) {
        const v = asString(args[k]);
        if (v && (enumVals as readonly string[]).includes(v)) sp.set(k, v);
      }
      const queue = asString(args.queue);
      if (queue) sp.set("queue", queue);
      if (args.overdue === true) sp.set("overdue", "1");
      sp.set("limit", String(asInt(args.limit, 1, 200, 50)));
      const offset = asInt(args.offset, 0, 100_000, 0);
      if (offset > 0) sp.set("offset", String(offset));
      const r = await callApp(ctx.token, "GET", `/api/v1/tickets?${sp.toString()}`);
      return r.body;
    },
  },
  {
    name: "nexoti_ticket_get",
    description:
      "Ticket completo por código público ('TKT-0046') o id: título, descripción, estado, prioridad, SLA, solicitante, asignado, contadores. Un solicitante solo puede ver sus propios tickets.",
    inputSchema: {
      type: "object",
      properties: { idOrCode: { type: "string", description: "Código 'TKT-XXXX' o id cuid" } },
      required: ["idOrCode"],
      additionalProperties: false,
    },
    scope: "tickets:read",
    write: false,
    handler: async (args, ctx) => {
      const key = asString(args.idOrCode);
      if (!key) throw new ToolError("idOrCode es obligatorio");
      const id = await resolveTicketId(key, ctx);
      if (!id) throw new ToolError(`Ticket no encontrado: ${key}`);
      const r = await callApp(ctx.token, "GET", `/api/v1/tickets/${id}`);
      return r.body;
    },
  },
  {
    name: "nexoti_ticket_comments",
    description:
      "Hilo de conversación de un ticket (sin notas internas para solicitantes). Útil para reconstruir contexto antes de responder.",
    inputSchema: {
      type: "object",
      properties: {
        idOrCode: { type: "string", description: "Código 'TKT-XXXX' o id cuid" },
        limit: { type: "number", description: "Máx. comentarios (1..200, default 50)" },
      },
      required: ["idOrCode"],
      additionalProperties: false,
    },
    scope: "tickets:read",
    write: false,
    handler: async (args, ctx) => {
      const key = asString(args.idOrCode);
      if (!key) throw new ToolError("idOrCode es obligatorio");
      const id = await resolveTicketId(key, ctx);
      if (!id) throw new ToolError(`Ticket no encontrado: ${key}`);
      const limit = asInt(args.limit, 1, 200, 50);
      const r = await callApp(ctx.token, "GET", `/api/v1/tickets/${id}/comments?limit=${limit}`);
      return r.body;
    },
  },
  {
    name: "nexoti_kb_search",
    description:
      "Busca artículos publicados en la base de conocimiento por texto libre (título, resumen, etiquetas). Devuelve los mejores candidatos con id, título, resumen y categoría.",
    inputSchema: {
      type: "object",
      properties: {
        q: { type: "string", description: "Consulta de búsqueda" },
        limit: { type: "number", description: "Máx. artículos (1..50, default 10)" },
      },
      required: ["q"],
      additionalProperties: false,
    },
    scope: "kb:read",
    write: false,
    handler: async (args, ctx) => {
      const q = asString(args.q);
      if (!q) throw new ToolError("q es obligatorio");
      const limit = asInt(args.limit, 1, 50, 10);
      const r = await callApp(ctx.token, "GET", `/api/v1/kb?q=${encodeURIComponent(q)}&limit=${limit}`);
      return r.body;
    },
  },
  {
    name: "nexoti_kb_article_get",
    description:
      "Artículo de la base de conocimiento por id: título, resumen, cuerpo Markdown completo, etiquetas y categoría. Solo artículos publicados para solicitantes.",
    inputSchema: {
      type: "object",
      properties: { id: { type: "string", description: "Id del artículo" } },
      required: ["id"],
      additionalProperties: false,
    },
    scope: "kb:read",
    write: false,
    handler: async (args, ctx) => {
      const id = asString(args.id);
      if (!id || !/^c[a-z0-9]{20,32}$/.test(id)) throw new ToolError("id inválido");
      const a = await ctx.db.kbArticle.findUnique({
        where: { id },
        include: { category: { select: { name: true } } },
      });
      if (!a) throw new ToolError("Artículo no encontrado");
      if (a.status !== "publicado" && !isStaff(ctx.user.role)) {
        throw new ToolError("Artículo no disponible (no publicado)");
      }
      return {
        id: a.id,
        title: a.title,
        summary: a.summary,
        body: a.body,
        tags: a.tags,
        category: a.category?.name ?? null,
        status: a.status,
        featured: a.featured,
        updatedAt: a.updatedAt.toISOString(),
      };
    },
  },
  {
    name: "nexoti_asset_list",
    description:
      "Inventario de activos TI con filtros (q, type, status, siteId) y paginación. Requiere personal TI.",
    inputSchema: {
      type: "object",
      properties: {
        q: { type: "string", description: "Búsqueda (código, marca, modelo, serie)" },
        type: { type: "string" },
        status: { type: "string" },
        limit: { type: "number", description: "Máx. activos (1..200, default 50)" },
        page: { type: "number", description: "Página (default 1)" },
      },
      additionalProperties: false,
    },
    scope: "assets:read",
    write: false,
    staffOnly: true,
    handler: async (args, ctx) => {
      const sp = new URLSearchParams();
      const q = asString(args.q);
      if (q) sp.set("q", q);
      for (const k of ["type", "status", "siteId", "departmentId", "assignedToId"] as const) {
        const v = asString(args[k]);
        if (v) sp.set(k, v);
      }
      sp.set("limit", String(asInt(args.limit, 1, 200, 50)));
      sp.set("page", String(asInt(args.page, 1, 1000, 1)));
      const r = await callApp(ctx.token, "GET", `/api/v1/assets?${sp.toString()}`);
      return r.body;
    },
  },
  {
    name: "nexoti_dashboard",
    description:
      "Indicadores globales de la mesa de servicio: tickets por estado, vencidos, primera respuesta, carga del equipo. Requiere personal TI.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    scope: "dashboard:read",
    write: false,
    staffOnly: true,
    handler: async (_a, ctx) => {
      const r = await callApp(ctx.token, "GET", "/api/v1/dashboard");
      return r.body;
    },
  },
  {
    name: "nexoti_report_agents",
    description:
      "Reporte de desempeño del equipo TI (tickets resueltos, tiempos, valoraciones). Solo administradores.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    scope: "reports:read",
    write: false,
    adminOnly: true,
    handler: async (_a, ctx) => {
      const r = await callApp(ctx.token, "GET", "/api/v1/reports/agents");
      return r.body;
    },
  },
  {
    name: "nexoti_ticket_create",
    description:
      "Crea un ticket (title ≥5 chars, type incidente|solicitud|cambio, opcional category, priority, urgency, impact, description, requesterName/requesterEmail para terceros, helpTopicId, assetId). El origen queda registrado como 'api'. Requiere personal TI.",
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string", minLength: 5, maxLength: 140 },
        type: { type: "string", enum: ["incidente", "solicitud", "cambio"] },
        category: { type: "string", enum: ["hardware", "software", "red", "correo", "sap", "acceso", "impresion", "otro"] },
        priority: { type: "string", enum: ["critica", "alta", "media", "baja"] },
        urgency: { type: "string", enum: ["baja", "media", "alta", "critica"] },
        impact: { type: "string", enum: ["baja", "media", "alta", "critica"] },
        description: { type: "string", maxLength: 4000 },
        requesterName: { type: "string" },
        requesterEmail: { type: "string" },
        helpTopicId: { type: "string" },
        assetId: { type: "string" },
        siteId: { type: "string" },
      },
      required: ["title", "type"],
      additionalProperties: false,
    },
    scope: "tickets:write",
    write: true,
    staffOnly: true,
    handler: async (args, ctx) => {
      const payload: Record<string, unknown> = {};
      const title = asString(args.title);
      const type = asString(args.type);
      if (!title || title.length < 5) throw new ToolError("title debe tener al menos 5 caracteres");
      if (!type || !["incidente", "solicitud", "cambio"].includes(type)) throw new ToolError("type inválido");
      payload.title = title;
      payload.type = type;
      for (const k of [
        "category",
        "priority",
        "urgency",
        "impact",
        "requesterName",
        "requesterEmail",
        "helpTopicId",
        "assetId",
        "siteId",
      ] as const) {
        const v = asString(args[k]);
        if (v) payload[k] = v;
      }
      const description = asString(args.description);
      if (description) payload.description = description;
      const r = await callApp(ctx.token, "POST", "/api/v1/tickets", payload);
      if (r.status >= 400) throw new AppError(r.status, r.body);
      return r.body;
    },
  },
  {
    name: "nexoti_ticket_comment_create",
    description:
      "Publica un comentario en un ticket (body 1..4000, isInternal opcional — solo personal TI). El autor es SIEMPRE el usuario del token. En tickets resueltos/cerrados puede reabrir el caso.",
    inputSchema: {
      type: "object",
      properties: {
        idOrCode: { type: "string", description: "Código 'TKT-XXXX' o id cuid" },
        body: { type: "string", minLength: 1, maxLength: 4000 },
        isInternal: { type: "boolean", description: "Nota interna (solo personal TI)" },
      },
      required: ["idOrCode", "body"],
      additionalProperties: false,
    },
    scope: "comments:write",
    write: true,
    handler: async (args, ctx) => {
      const key = asString(args.idOrCode);
      const body = asString(args.body);
      if (!key) throw new ToolError("idOrCode es obligatorio");
      if (!body) throw new ToolError("body es obligatorio (1..4000)");
      const id = await resolveTicketId(key, ctx);
      if (!id) throw new ToolError(`Ticket no encontrado: ${key}`);
      const payload: Record<string, unknown> = { body };
      if (args.isInternal === true && isStaff(ctx.user.role)) payload.isInternal = true;
      const r = await callApp(ctx.token, "POST", `/api/v1/tickets/${id}/comments`, payload);
      if (r.status >= 400) throw new AppError(r.status, r.body);
      return r.body;
    },
  },
  {
    name: "nexoti_ticket_update",
    description:
      "Actualiza un ticket (status, priority, urgency, impact, category, title, description, slaDueAt). No permite cerrar con tareas pendientes. Requiere personal TI.",
    inputSchema: {
      type: "object",
      properties: {
        idOrCode: { type: "string" },
        status: { type: "string", enum: ["abierto", "en_proceso", "pendiente_usuario", "resuelto", "cerrado"] },
        priority: { type: "string", enum: ["critica", "alta", "media", "baja"] },
        urgency: { type: "string", enum: ["baja", "media", "alta", "critica"] },
        impact: { type: "string", enum: ["baja", "media", "alta", "critica"] },
        category: { type: "string", enum: ["hardware", "software", "red", "correo", "sap", "acceso", "impresion", "otro"] },
        title: { type: "string" },
        description: { type: "string" },
      },
      required: ["idOrCode"],
      additionalProperties: false,
    },
    scope: "tickets:write",
    write: true,
    staffOnly: true,
    handler: async (args, ctx) => {
      const key = asString(args.idOrCode);
      if (!key) throw new ToolError("idOrCode es obligatorio");
      const id = await resolveTicketId(key, ctx);
      if (!id) throw new ToolError(`Ticket no encontrado: ${key}`);
      const payload: Record<string, unknown> = {};
      for (const k of ["status", "priority", "urgency", "impact", "category", "title", "description"] as const) {
        const v = asString(args[k]);
        if (v) payload[k] = v;
      }
      if (Object.keys(payload).length === 0) throw new ToolError("Indica al menos un campo a actualizar");
      const r = await callApp(ctx.token, "PATCH", `/api/v1/tickets/${id}`, payload);
      if (r.status >= 400) throw new AppError(r.status, r.body);
      return r.body;
    },
  },
  {
    name: "nexoti_ticket_assign",
    description:
      "Asigna un ticket a un agente (assigneeId) o a un equipo (teamId). Para desasignar usa el valor vacío ''. Requiere personal TI.",
    inputSchema: {
      type: "object",
      properties: {
        idOrCode: { type: "string" },
        assigneeId: { type: "string", description: "Id cuid del agente (o '' para desasignar)" },
        teamId: { type: "string", description: "Id cuid del equipo (o '' para desasignar)" },
      },
      required: ["idOrCode"],
      additionalProperties: false,
    },
    scope: "tickets:write",
    write: true,
    staffOnly: true,
    handler: async (args, ctx) => {
      const key = asString(args.idOrCode);
      if (!key) throw new ToolError("idOrCode es obligatorio");
      const id = await resolveTicketId(key, ctx);
      if (!id) throw new ToolError(`Ticket no encontrado: ${key}`);
      const payload: Record<string, unknown> = {};
      if (typeof args.assigneeId === "string" && args.assigneeId.trim()) payload.assigneeId = args.assigneeId.trim();
      if (typeof args.teamId === "string" && args.teamId.trim()) payload.teamId = args.teamId.trim();
      if (Object.keys(payload).length === 0) throw new ToolError("Indica assigneeId o teamId");
      const r = await callApp(ctx.token, "PATCH", `/api/v1/tickets/${id}`, payload);
      if (r.status >= 400) throw new AppError(r.status, r.body);
      return r.body;
    },
  },
];

// ---------- Errores de herramienta ----------

export class ToolError extends Error {}
export class AppError extends Error {
  constructor(
    public readonly status: number,
    public readonly body: unknown
  ) {
    super(`La app respondió ${status}`);
  }
}

export function toolByName(name: string): ToolDef | undefined {
  return TOOLS.find((t) => t.name === name);
}

// ---------- Recursos (URI estables, lectura Prisma con estrechamiento) ----------

export interface ResourceDef {
  uri: string; // patrón
  name: string;
  description: string;
  mimeType: string;
}

export const RESOURCES: ResourceDef[] = [
  {
    uri: "nexoti://ticket/{code}",
    name: "Ticket por código",
    description: "Ficha pública del ticket (código TKT-XXXX): título, estado, prioridad, SLA, participantes.",
    mimeType: "application/json",
  },
  {
    uri: "nexoti://kb/article/{id}",
    name: "Artículo de la base de conocimiento",
    description: "Artículo publicado (id cuid): título, resumen, cuerpo Markdown, etiquetas.",
    mimeType: "text/markdown",
  },
];

export async function readResource(uri: string, ctx: ToolContext): Promise<{ mimeType: string; text: string } | null> {
  const mTicket = uri.match(/^nexoti:\/\/ticket\/(TKT-\d+)$/i);
  if (mTicket) {
    const code = mTicket[1].toUpperCase();
    const t = await ctx.db.ticket.findUnique({
      where: { code },
      include: {
        requester: { select: { name: true, email: true } },
        assignee: { select: { name: true } },
        team: { select: { name: true } },
        helpTopic: { select: { name: true } },
      },
    });
    if (!t) return null;
    // Estrechamiento por rol: solicitante solo su propio ticket (§2.5)
    if (ctx.user.role === "solicitante" && t.requester?.email !== ctx.user.email) return null;
    return {
      mimeType: "application/json",
      text: JSON.stringify(
        {
          code: t.code,
          title: t.title,
          status: t.status,
          priority: t.priority,
          type: t.type,
          category: t.category,
          slaDueAt: t.slaDueAt?.toISOString() ?? null,
          createdAt: t.createdAt.toISOString(),
          requester: t.requester?.name ?? null,
          assignee: t.assignee?.name ?? null,
          team: t.team?.name ?? null,
          helpTopic: t.helpTopic?.name ?? null,
        },
        null,
        2
      ),
    };
  }
  const mKb = uri.match(/^nexoti:\/\/kb\/article\/(c[a-z0-9]{20,32})$/);
  if (mKb) {
    const a = await ctx.db.kbArticle.findUnique({
      where: { id: mKb[1] },
      include: { category: { select: { name: true } } },
    });
    if (!a || (a.status !== "publicado" && !isStaff(ctx.user.role))) return null;
    const md =
      `# ${a.title}\n\n> ${a.summary}\n\n` +
      `Categoría: ${a.category?.name ?? "—"} · Etiquetas: ${a.tags ?? "—"}\n\n---\n\n${a.body}`;
    return { mimeType: "text/markdown", text: md };
  }
  return null;
}

// ---------- Prompts (plantillas versionadas) ----------

export interface PromptDef {
  name: string;
  description: string;
  arguments: { name: string; description: string; required?: boolean }[];
  build: (args: Record<string, string>) => string;
}

export const PROMPTS: PromptDef[] = [
  {
    name: "soporte-responder-n1",
    description: "Redacta una respuesta empática de nivel 1 con pasos citados de un artículo de la KB.",
    arguments: [
      { name: "sintoma", description: "Lo que reporta el usuario", required: true },
      { name: "articulo", description: "Título/contenido del artículo KB relevante", required: true },
    ],
    build: (a) =>
      `Eres un agente de soporte nivel 1 de Nexo TI. Redacta una respuesta en español, empática y clara, para este síntoma:\n\nSÍNTOMA: ${a.sintoma ?? "—"}\n\nBasándote EXCLUSIVAMENTE en este artículo de la base de conocimiento:\n\n${a.articulo ?? "—"}\n\nReglas: (1) saluda brevemente; (2) da los pasos numerados del artículo; (3) cita el artículo al final como fuente; (4) ofrece escalar a un especialista si no funciona; (5) firma «— Equipo de Soporte».`,
  },
  {
    name: "soporte-resumir-ticket",
    description: "Resumen ejecutivo del hilo de un ticket para entrega de turno.",
    arguments: [
      { name: "hilo", description: "Transcripción del hilo (ticket + comentarios)", required: true },
    ],
    build: (a) =>
      `Eres un analista de mesa de servicio. Resume este ticket para la entrega de turno (máx. 150 palabras):\n\n${a.hilo ?? "—"}\n\nEstructura: síntoma · lo intentado · estado actual · siguiente paso sugerido · urgencia (baja/media/alta).`,
  },
  {
    name: "kb-borrador-desde-caso",
    description: "Convierte un caso resuelto en un borrador de artículo KB (Markdown).",
    arguments: [
      { name: "caso", description: "Descripción del caso y su solución", required: true },
    ],
    build: (a) =>
      `Eres un documentador técnico. Convierte este caso resuelto en un borrador de artículo para la base de conocimiento, en Markdown:\n\n${a.caso ?? "—"}\n\nEstructura obligatoria: título claro (## ), resumen de una línea, síntoma, causa, pasos de solución numerados, notas de prevención. Tono neutro y reproducible.`,
  },
  {
    name: "escalar-con-contexto",
    description: "Resumen estructurado para escalar un caso a un especialista humano.",
    arguments: [
      { name: "caso", description: "Contexto del caso (síntoma, intentos, urgencia)", required: true },
    ],
    build: (a) =>
      `Eres un coordinador de soporte. Redacta el siguiente resumen para escalar el caso a un especialista:\n\n${a.caso ?? "—"}\n\nEstructura: síntoma en una frase · lo intentado (lista) · datos del solicitante si aplica · urgencia sugerida con justificación · preguntas abiertas para el especialista.`,
  },
];
