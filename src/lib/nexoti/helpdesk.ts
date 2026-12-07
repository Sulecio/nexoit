// Nexo TI — lógica de mesa de servicio estilo osTicket (servidor)
// Procesamiento de correo entrante, filtros con reglas, temas de ayuda,
// auto-respuestas, escalamiento SLA, notificaciones, reglas de baneo,
// plantillas de correo editables y horarios laborales.
import { db } from "@/lib/db";
import { SLA_HOURS } from "@/lib/nexoti/constants";
import type { SlaSchedule } from "@/lib/nexoti/types";
import { logActivity, nextCode } from "@/lib/nexoti/server";
import { notifyUsers, notifyRoles } from "@/lib/nexoti/notify";
// v5.1 (RF-205): auto-cierre C4 + recordatorios de pendiente_usuario, enganchados
// a este mismo barrido (sweepSla) — ver autocierre.ts. Sin ciclo de imports:
// autocierre → {db, notify} únicamente.
import { sweepAutoCloseC4 } from "@/lib/nexoti/autocierre";
// v4.6.0 (RF-142): el barrido de SLA emite el evento al motor de automatización
// y a los webhooks salientes. Sin ciclo de imports: engine → {db, notify,
// roundrobin, types, webhooks} y ninguno de ellos importa helpdesk.ts.
import { emitTicketEvent } from "@/lib/nexoti/automation/engine";

// ---------- Tipos ----------

export interface InboundEmail {
  from: string;
  fromName?: string | null;
  to?: string | null;
  subject: string;
  text?: string | null;
  html?: string | null;
  messageId?: string | null;
  source?: string; // smtp | webhook | simulador
}

interface FilterRule {
  field: "fromEmail" | "subject" | "body";
  op: "contiene" | "igual" | "comienza" | "termina" | "regex" | "no_contiene";
  value: string;
}

interface FilterActions {
  priority?: string;
  departmentId?: string | null;
  teamId?: string | null;
  assigneeId?: string | null;
  helpTopicId?: string | null;
  reject?: boolean;
}

// ---------- Utilidades ----------

/** Elimina HTML de un cuerpo de correo (aproximación robusta) */
export function stripHtml(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|tr|li|h[1-6])>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Sustituye {{variables}} en una plantilla */
export function renderTemplate(template: string, vars: Record<string, string>): string {
  return template.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k: string) => vars[k] ?? "");
}

/** Sustituye {{variables.con.puntos}} en una plantilla de correo */
export function renderVars(template: string, vars: Record<string, string>): string {
  return template.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_, k: string) => vars[k] ?? "");
}

/** Fecha legible dd/MM/yyyy HH:mm para variables de plantilla */
export function formatDateTimeEs(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** Extrae el código de ticket (TKT-0001) de un asunto de correo */
export function extractTicketCode(subject: string): string | null {
  const m = subject.match(/\[?(TKT-\d{3,6})\]?/i);
  return m ? m[1].toUpperCase() : null;
}

const PRIORITY_ORDER = ["baja", "media", "alta", "critica"];

/** Calcula la fecha de vencimiento SLA combinando plan y prioridad */
export function computeSlaDueAt(priority: string, graceHours?: number | null): Date {
  const hours = graceHours ?? SLA_HOURS[priority] ?? 24;
  return new Date(Date.now() + hours * 3_600_000);
}

// ---------- Horario laboral (SLA con calendario) ----------

/** Parsea el JSON schedule de un plan SLA; null si está ausente o es inválido */
export function parseSlaSchedule(raw: string | null | undefined): SlaSchedule | null {
  if (!raw) return null;
  try {
    const s = JSON.parse(raw) as Partial<SlaSchedule>;
    if (
      !s || typeof s !== "object" || !Array.isArray(s.days) ||
      typeof s.start !== "string" || typeof s.end !== "string"
    ) return null;
    const days = s.days.filter((d): d is number => typeof d === "number" && d >= 0 && d <= 6);
    if (days.length === 0) return null;
    return {
      timezone: typeof s.timezone === "string" ? s.timezone : "America/Guatemala",
      days,
      start: s.start,
      end: s.end,
      holidays: Array.isArray(s.holidays) ? s.holidays.filter((h) => typeof h === "string") : [],
    };
  } catch {
    return null;
  }
}

const isoDay = (d: Date): string =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** Ventana laboral (inicio/fin) del día de `day`; null si no es laboral */
function businessWindow(day: Date, sched: SlaSchedule): { start: Date; end: Date } | null {
  if (!sched.days.includes(day.getDay())) return null;
  if (sched.holidays.includes(isoDay(day))) return null;
  const [sh, sm] = sched.start.split(":").map(Number);
  const [eh, em] = sched.end.split(":").map(Number);
  if (![sh, sm, eh, em].every((n) => typeof n === "number" && !isNaN(n))) return null;
  const start = new Date(day.getFullYear(), day.getMonth(), day.getDate(), sh, sm);
  const end = new Date(day.getFullYear(), day.getMonth(), day.getDate(), eh, em);
  return end > start ? { start, end } : null;
}

/**
 * Suma `graceHours` en horas laborales al instante `from` según el horario
 * (timezone-naive — America/Guatemala no tiene cambio de horario).
 * Recorre hora a hora contando solo las horas dentro del horario laboral
 * y omitiendo días no laborables y feriados; tope de 5000 iteraciones.
 */
function addBusinessHours(graceHours: number, from: Date, sched: SlaSchedule): Date {
  const HOUR = 3_600_000;
  let cursor = new Date(from.getTime());
  let remaining = graceHours;
  let iterations = 0;
  while (remaining > 1e-9 && iterations < 5000) {
    iterations++;
    const win = businessWindow(cursor, sched);
    if (win && cursor < win.end) {
      const from2 = cursor < win.start ? win.start : cursor;
      const available = (win.end.getTime() - from2.getTime()) / HOUR;
      if (available > 0) {
        const used = Math.min(available, remaining);
        cursor = new Date(from2.getTime() + used * HOUR);
        remaining -= used;
        continue;
      }
    }
    // Hora no laboral: avanza al siguiente bloque horario
    cursor = new Date(cursor.getTime() + HOUR);
  }
  return cursor;
}

/**
 * Calcula el vencimiento SLA de un plan: con horario laboral suma solo horas
 * hábiles; sin horario (o plan nulo) aplica las horas corridas del plan o,
 * en su defecto, las de la prioridad.
 */
export function computeSlaDue(
  plan: { graceHours: number; schedule?: string | null } | null | undefined,
  from: Date,
  priority = "media"
): Date {
  if (plan) {
    const sched = parseSlaSchedule(plan.schedule);
    if (sched) return addBusinessHours(plan.graceHours, from, sched);
    return new Date(from.getTime() + plan.graceHours * 3_600_000);
  }
  return new Date(from.getTime() + (SLA_HOURS[priority] ?? 24) * 3_600_000);
}

// ---------- Filtros de tickets ----------

function ruleMatches(rule: FilterRule, email: InboundEmail, body: string): boolean {
  const field =
    rule.field === "fromEmail" ? email.from.toLowerCase() :
    rule.field === "subject" ? email.subject.toLowerCase() :
    body.toLowerCase();
  const value = rule.value.toLowerCase();
  switch (rule.op) {
    case "contiene": return field.includes(value);
    case "no_contiene": return !field.includes(value);
    case "igual": return field === value;
    case "comienza": return field.startsWith(value);
    case "termina": return field.endsWith(value);
    case "regex":
      try {
        return new RegExp(rule.value, "i").test(field);
      } catch {
        return false;
      }
    default: return false;
  }
}

/** Evalúa los filtros activos (cualquier regla que coincida activa el filtro) */
export async function evaluateTicketFilters(
  email: InboundEmail,
  body: string
): Promise<{ matched: string[]; actions: FilterActions }> {
  const filters = await db.ticketFilter.findMany({
    where: { active: true },
    orderBy: { sortOrder: "asc" },
  });
  const matched: string[] = [];
  const merged: FilterActions = {};
  for (const f of filters) {
    let rules: FilterRule[] = [];
    try { rules = JSON.parse(f.rules) as FilterRule[]; } catch { continue; }
    if (!Array.isArray(rules) || rules.length === 0) continue;
    const hit = rules.some((r) => ruleMatches(r, email, body));
    if (!hit) continue;
    matched.push(f.name);
    try {
      const actions = JSON.parse(f.actions) as FilterActions;
      // el filtro más específico (último en coincidir) prevalece por campo
      if (actions.reject) merged.reject = true;
      if (actions.priority && (!merged.priority || PRIORITY_ORDER.indexOf(actions.priority) >= PRIORITY_ORDER.indexOf(merged.priority)))
        merged.priority = actions.priority;
      if (actions.departmentId) merged.departmentId = actions.departmentId;
      if (actions.teamId) merged.teamId = actions.teamId;
      if (actions.assigneeId) merged.assigneeId = actions.assigneeId;
      if (actions.helpTopicId) merged.helpTopicId = actions.helpTopicId;
    } catch { /* acciones inválidas se ignoran */ }
  }
  return { matched, actions: merged };
}

// ---------- Temas de ayuda ----------

/** Coincidencia de tema por asunto/cuerpo o bandeja receptora */
export async function matchHelpTopic(
  email: InboundEmail,
  body: string
): Promise<{ id: string; name: string; priority: string; departmentId: string | null; slaPlanId: string | null; autoRespond: boolean } | null> {
  // 1) Bandeja receptora con tema asignado
  if (email.to) {
    const inbox = await db.emailInbox.findFirst({
      where: { email: email.to.toLowerCase(), active: true, helpTopicId: { not: null } },
      include: { helpTopic: true },
    });
    if (inbox?.helpTopic && inbox.helpTopic.active) {
      const t = inbox.helpTopic;
      return { id: t.id, name: t.name, priority: t.priority, departmentId: t.departmentId, slaPlanId: t.slaPlanId, autoRespond: t.autoRespond };
    }
  }
  // 2) Coincidencia por nombre del tema en el texto (con raíz de palabra:
  //    "impres" coincide con imprimir/impresora/impresión)
  const topics = await db.helpTopic.findMany({ where: { active: true }, orderBy: { sortOrder: "asc" } });
  const text = `${email.subject} ${body}`.toLowerCase();
  for (const t of topics) {
    const keys = t.name
      .toLowerCase()
      .split(/[^a-záéíóúüñ0-9]+/)
      .filter((w) => w.length > 3)
      .map((w) => w.slice(0, Math.max(5, w.length - 2)));
    if (keys.length > 0 && keys.some((stem) => stem.length >= 4 && text.includes(stem))) {
      return { id: t.id, name: t.name, priority: t.priority, departmentId: t.departmentId, slaPlanId: t.slaPlanId, autoRespond: t.autoRespond };
    }
  }
  // 3) Tema por defecto: "Consulta general" o el primero
  const fallback = topics.find((t) => t.name.toLowerCase().includes("consulta")) ?? topics[0];
  if (fallback) {
    return { id: fallback.id, name: fallback.name, priority: fallback.priority, departmentId: fallback.departmentId, slaPlanId: fallback.slaPlanId, autoRespond: fallback.autoRespond };
  }
  return null;
}

// ---------- Plantillas de correo editables ----------

export interface TemplateTicketVars {
  id?: string | null;
  code: string;
  title: string;
  status?: string | null;
  slaDueAt?: Date | null;
  /** v4.4.6 (RF-116): enlace privado del portal (solo tickets sin cuenta). */
  link?: string | null;
  // ---- v4.5.0 (RF-124c): variables extra, TODAS opcionales (compatibilidad
  // total con callers v4.x). Si se omiten y el ticket trae id, se resuelven
  // desde la BD en una sola consulta; el valor explícito siempre gana. ----
  /** Prioridad tal cual (sin traducir): critica | alta | media | baja. */
  priority?: string | null;
  /** Nombre del solicitante (requester.name o requesterName si no hay cuenta). */
  requester?: string | null;
  /** Nombre del agente asignado; vacío si sigue sin asignar. */
  assignee?: string | null;
  /** Enlace público de consulta por código (/?ticket=CODE). */
  url?: string | null;
  /** Organización del ticket (o la del solicitante). */
  organization?: string | null;
  /** Teléfono del solicitante con cuenta; vacío si no tiene. */
  requesterPhone?: string | null;
  /** Activo relacionado con formato "AST-0004 · Dell OptiPlex"; vacío si no hay. */
  asset?: string | null;
  /** Último comentario público no-sistema, truncado a 500 caracteres. */
  lastComment?: string | null;
}

/**
 * (v4.5.0, RF-124c) Enlace público de consulta del ticket por código: mismo
 * origen (host absoluto) que el enlace privado `ticket.link` — construido por
 * los callers con originFromReq — combinado con el deep-link del portal
 * `/?ticket=CODE` (RF-107, botón «abrir en nueva pestaña»). Sin enlace privado
 * no hay origen conocido, así que se degrada a "" (fallback documentado: el
 * correo entonces solo ofrece {{portal_url}} o {{ticket.link}}).
 */
export function publicTicketUrl(link: string | null | undefined, code: string): string {
  if (!link) return "";
  try {
    const u = new URL(link);
    u.search = "";
    u.hash = "";
    return `${u.origin}/?ticket=${encodeURIComponent(code)}`;
  } catch {
    return ""; // enlace malformado: nunca rompe el render
  }
}

/** (v4.5.0, RF-124c) Etiqueta del activo: "AST-0004 · Dell OptiPlex" (marca+modelo, o tipo si no hay). */
function assetLabel(a: { code: string; type: string; brand: string | null; model: string | null } | null | undefined): string {
  if (!a) return "";
  const brandModel = [a.brand, a.model].filter(Boolean).join(" ").trim();
  return `${a.code} · ${brandModel || a.type}`;
}

/** (v4.5.0, RF-124c) Recorta a `max` caracteres con elipsis tipográfica. */
function ellipsize(text: string, max = 500): string {
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

/**
 * (v4.5.0, RF-124c) Resuelve las variables extra de plantilla: lo explícito
 * que pasó el caller gana; lo que falte se completa con UNA consulta por
 * ticket (solo si hay id). Así los callers externos que solo pasan
 * {id, code, title, ...} —p. ej. las rutas de tickets vía notifyRequester—
 * también ven las variables nuevas sin cambios de su parte.
 */
async function resolveExtraVars(ticket: TemplateTicketVars): Promise<{
  "ticket.priority": string;
  "ticket.requester": string;
  "ticket.assignee": string;
  "ticket.url": string;
  "organization.name": string;
  "requester.phone": string;
  "ticket.asset": string;
  "ticket.lastComment": string;
}> {
  /** undefined = "no lo pasó" (→ resolver); null/string = valor explícito */
  const val = (v: string | null | undefined): string | undefined => (v === undefined ? undefined : v ?? "");
  const tid = ticket.id ?? null;
  const needsDb =
    tid != null &&
    (ticket.priority === undefined || ticket.requester === undefined || ticket.assignee === undefined ||
      ticket.url === undefined || ticket.organization === undefined || ticket.requesterPhone === undefined ||
      ticket.asset === undefined || ticket.lastComment === undefined);

  const t = needsDb && tid
    ? await db.ticket.findUnique({
        where: { id: tid },
        select: {
          priority: true,
          requesterName: true,
          requester: { select: { name: true, phone: true, organization: { select: { name: true } } } },
          assignee: { select: { name: true } },
          organization: { select: { name: true } },
          asset: { select: { code: true, type: true, brand: true, model: true } },
          // Último comentario público no-sistema (excluye internas y auto-respuestas)
          comments: {
            where: { isInternal: false, isSystem: false },
            orderBy: { createdAt: "desc" },
            take: 1,
            select: { body: true },
          },
        },
      })
    : null;

  return {
    "ticket.priority": val(ticket.priority) ?? t?.priority ?? "",
    "ticket.requester": val(ticket.requester) ?? t?.requester?.name ?? t?.requesterName ?? "",
    "ticket.assignee": val(ticket.assignee) ?? t?.assignee?.name ?? "",
    "ticket.url": val(ticket.url) ?? publicTicketUrl(ticket.link, ticket.code),
    "organization.name": val(ticket.organization) ?? t?.organization?.name ?? t?.requester?.organization?.name ?? "",
    "requester.phone": val(ticket.requesterPhone) ?? t?.requester?.phone ?? "",
    "ticket.asset": val(ticket.asset) ?? assetLabel(t?.asset),
    "ticket.lastComment": val(ticket.lastComment) ?? ellipsize(t?.comments[0]?.body ?? ""),
  };
}

/**
 * Busca la plantilla activa del tipo indicado y la renderiza con las variables
 * {{ticket.code}}, {{ticket.title}}, {{ticket.status}}, {{user.name}},
 * {{sla.dueAt}}, {{ticket.link}} y {{portal_url}}, más las extra de v4.5.0
 * (RF-124c): {{ticket.priority}}, {{ticket.requester}}, {{ticket.assignee}},
 * {{ticket.url}}, {{organization.name}}, {{requester.phone}}, {{ticket.asset}}
 * y {{ticket.lastComment}}. Si no existe plantilla activa devuelve los
 * textos por defecto que recibe como argumento.
 */
export async function renderEmailTemplate(
  type: string,
  defaults: { subject: string; body: string },
  ticket: TemplateTicketVars,
  userName?: string | null
): Promise<{ subject: string; body: string }> {
  try {
    const vars: Record<string, string> = {
      "ticket.code": ticket.code,
      "ticket.title": ticket.title,
      "ticket.status": ticket.status ?? "",
      "user.name": userName ?? "",
      "sla.dueAt": ticket.slaDueAt ? formatDateTimeEs(ticket.slaDueAt) : "",
      "ticket.link": ticket.link ?? "",
      portal_url: "/",
      // v4.5.0 (RF-124c): variables extra (explícitas o resueltas desde BD)
      ...(await resolveExtraVars(ticket)),
    };
    const tpl = await db.emailTemplate.findUnique({ where: { type } });
    if (!tpl || !tpl.active) {
      // Sin plantilla: se respetan los textos por defecto (con variables si las usan)
      return {
        subject: renderVars(defaults.subject, vars),
        body: renderVars(defaults.body, vars),
      };
    }
    return { subject: renderVars(tpl.subject, vars), body: renderVars(tpl.body, vars) };
  } catch {
    return defaults; // la plantilla nunca debe romper la notificación
  }
}

// ---------- Auto-respuesta y notificaciones ----------

const AUTO_SUBJECT = "[{{code}}] {{title}} — Solicitud recibida";
const AUTO_BODY = `Hola {{nombre}},

Hemos recibido tu solicitud "{{title}}" y quedó registrada con el código {{code}}.

  Tema:       {{tema}}
  Prioridad:  {{prioridad}}
{{seccion_enlace}}
Puedes consultar el estado en cualquier momento desde el Portal del Cliente.

Saludos,
Mesa de Servicio — Departamento de Informática`;

/** Sección del cuerpo de auto-respuesta con el enlace privado (v4.4.6). */
const AUTO_LINK_SECTION = `
Tu enlace privado para consultar y responder este ticket (sin necesidad de cuenta, válido 180 días):

  {{link}}
`;

/**
 * Crea el comentario de sistema, la notificación de auto-respuesta y —novedad
 * v4.4.6— la envía de verdad por SMTP cuando está configurado (antes solo se
 * registraba). El enlace privado (si viene) viaja dentro del correo: es la
 * vía de acceso del cliente sin cuenta.
 */
export async function autoRespondNewTicket(ticket: {
  id: string; code: string; title: string; priority: string;
  // v4.5.0 (RF-124c): passthrough opcional de las variables extra — si no
  // vienen, renderEmailTemplate las resuelve desde la BD por id.
  requester?: string | null; assignee?: string | null; url?: string | null;
  organization?: string | null; requesterPhone?: string | null;
  asset?: string | null; lastComment?: string | null;
}, requesterEmail: string | null, requesterName: string | null, topicName: string, link?: string | null): Promise<{ emailed: boolean }> {
  if (!requesterEmail) return { emailed: false };
  const vars = {
    code: ticket.code,
    title: ticket.title,
    nombre: requesterName ?? "estimado(a) usuario(a)",
    tema: topicName,
    prioridad: ticket.priority,
    link: link ?? "",
  };
  const rendered = await renderEmailTemplate(
    "autorespuesta",
    {
      subject: renderTemplate(AUTO_SUBJECT, vars),
      body: renderTemplate(AUTO_BODY, {
        ...vars,
        seccion_enlace: link ? renderTemplate(AUTO_LINK_SECTION, vars) : "",
      }),
    },
    {
      id: ticket.id, code: ticket.code, title: ticket.title, status: "abierto", link,
      // v4.5.0 (RF-124c): variables extra disponibles en la plantilla
      priority: ticket.priority, requester: requesterName,
      assignee: ticket.assignee, url: ticket.url ?? publicTicketUrl(link, ticket.code),
      organization: ticket.organization, requesterPhone: ticket.requesterPhone,
      asset: ticket.asset, lastComment: ticket.lastComment,
    },
    requesterName
  );
  // Salvaguarda (RF-116.2): el enlace privado es la vía de acceso del cliente
  // sin cuenta — se garantiza aunque la plantilla editada no use {{ticket.link}}.
  const body =
    link && !rendered.body.includes(link)
      ? `${rendered.body.replace(/\s*$/, "\n\n")}${renderTemplate(AUTO_LINK_SECTION, vars).trim()}\n`
      : rendered.body;
  await db.notificationLog.create({
    data: {
      type: "autorespuesta",
      toEmail: requesterEmail,
      subject: rendered.subject,
      body,
      ticketId: ticket.id,
    },
  });
  await db.ticketComment.create({
    data: {
      ticketId: ticket.id,
      body: `Auto-respuesta enviada a ${requesterEmail}: confirmación de recepción del ticket${link ? " con enlace privado de acceso." : "."}`,
      isInternal: true,
      isSystem: true,
    },
  });
  // Envío real (v4.4.6): sin SMTP queda simulado en el registro de correos y
  // el propio ticket devolverá el enlace en pantalla como respaldo.
  try {
    const { sendMail } = await import("./mailer");
    const envio = await sendMail({
      to: requesterEmail,
      subject: rendered.subject,
      text: body,
      ticketId: ticket.id,
    });
    return { emailed: envio.ok && !envio.simulated };
  } catch {
    return { emailed: false };
  }
}

/** Notifica un cambio relevante al solicitante (respeta plantillas editables) */
export async function notifyRequester(
  ticketId: string,
  code: string,
  title: string,
  requesterEmail: string | null,
  type: string,
  subject: string,
  body: string,
  ctx?: {
    status?: string | null; slaDueAt?: Date | null; userName?: string | null; link?: string | null;
    // v4.5.0 (RF-124c): passthrough opcional de variables extra — si no vienen,
    // renderEmailTemplate las resuelve desde la BD con ticketId.
    priority?: string | null; requester?: string | null; assignee?: string | null;
    url?: string | null; organization?: string | null; requesterPhone?: string | null;
    asset?: string | null; lastComment?: string | null;
  }
) {
  if (!requesterEmail) return;
  const rendered = await renderEmailTemplate(
    type,
    { subject, body },
    {
      id: ticketId, code, title,
      status: ctx?.status, slaDueAt: ctx?.slaDueAt, link: ctx?.link,
      // v4.5.0 (RF-124c): variables extra (opcionales para los callers existentes)
      priority: ctx?.priority, requester: ctx?.requester, assignee: ctx?.assignee,
      url: ctx?.url ?? publicTicketUrl(ctx?.link, code),
      organization: ctx?.organization, requesterPhone: ctx?.requesterPhone,
      asset: ctx?.asset, lastComment: ctx?.lastComment,
    },
    ctx?.userName
  );
  await db.notificationLog.create({
    data: {
      type,
      toEmail: requesterEmail,
      subject: rendered.subject,
      body: rendered.body,
      ticketId,
    },
  });
}

// ---------- Reglas de baneo (estilo osTicket banlist) ----------

/** Evalúa si un correo incumple alguna regla de baneo activa */
export async function checkBanRules(
  fromEmail: string,
  subject: string
): Promise<string | null> {
  const rules = await db.banRule.findMany({ where: { active: true } });
  const from = fromEmail.toLowerCase();
  const subj = subject.toLowerCase();
  for (const rule of rules) {
    const pattern = rule.pattern.trim().toLowerCase();
    if (!pattern) continue;
    const hit =
      rule.type === "email" ? from === pattern :
      rule.type === "dominio" ? from.endsWith(`@${pattern}`) || from === pattern || from.endsWith(pattern) :
      rule.type === "asunto" ? subj.includes(pattern) :
      false;
    if (hit) return rule.reason?.trim() || `Regla de baneo (${rule.type}): ${rule.pattern}`;
  }
  return null;
}

// ---------- Pipeline de correo entrante ----------

export interface InboundResult {
  status: "procesado" | "rechazado" | "duplicado" | "error" | "respuesta";
  ticketCode?: string;
  message: string;
}

/** Procesa un correo entrante: crea ticket, responde hilo o rechaza */
export async function processInboundEmail(email: InboundEmail): Promise<InboundResult> {
  const from = (email.from || "").trim().toLowerCase();
  if (!from || !/.+@.+\..+/.test(from)) return { status: "error", message: "Remitente inválido" };
  const subject = (email.subject || "(Sin asunto)").trim();
  const body = email.text?.trim() || (email.html ? stripHtml(email.html) : "") || "(Sin contenido)";

  // ---- Deduplicación por Message-ID ----
  if (email.messageId) {
    const existing = await db.emailLog.findUnique({ where: { messageId: email.messageId } });
    if (existing) return { status: "duplicado", message: "El correo ya fue procesado", ticketCode: existing.ticketId ?? undefined };
  }

  // ---- Registro del correo ----
  const log = await db.emailLog.create({
    data: {
      messageId: email.messageId ?? null,
      fromEmail: from,
      fromName: email.fromName ?? null,
      toEmail: email.to?.toLowerCase() ?? null,
      subject,
      bodyPreview: body.slice(0, 280),
      status: "recibido",
    },
  });

  const closeLog = async (status: string, ticketId?: string, error?: string) => {
    await db.emailLog.update({
      where: { id: log.id },
      data: { status, ticketId: ticketId ?? null, error: error ?? null },
    });
  };

  try {
    // ---- ¿Respuesta a un ticket existente? ----
    const codeInSubject = extractTicketCode(subject);
    if (codeInSubject) {
      const ticket = await db.ticket.findUnique({
        where: { code: codeInSubject },
        include: { requester: true },
      });
      if (ticket) {
        const author = await db.user.findUnique({ where: { email: from } });
        await db.ticketComment.create({
          data: {
            ticketId: ticket.id,
            authorId: author?.id ?? null,
            body,
            isInternal: false,
          },
        });
        // Un mensaje del cliente reabre el ticket si estaba resuelto/cerrado
        const shouldReopen = ticket.status === "resuelto" || ticket.status === "cerrado";
        await db.ticket.update({
          where: { id: ticket.id },
          data: {
            lastMessageAt: new Date(),
            ...(shouldReopen ? { status: "abierto", resolvedAt: null, closedAt: null } : {}),
          },
        });
        await db.ticketEvent.create({
          data: {
            ticketId: ticket.id,
            type: "correo",
            toValue: `Respuesta de ${author?.name ?? from}`,
            byUserId: author?.id ?? null,
          },
        });
        if (shouldReopen) {
          await db.ticketEvent.create({
            data: { ticketId: ticket.id, type: "estado", fromValue: ticket.status, toValue: "abierto" },
          });
        }
        await closeLog("procesado", ticket.id);
        return {
          status: "respuesta",
          ticketCode: ticket.code,
          message: shouldReopen ? "Respuesta agregada y ticket reabierto" : "Respuesta agregada al ticket",
        };
      }
    }

    // ---- Filtros ----
    const { actions, matched } = await evaluateTicketFilters(email, body);
    if (actions.reject) {
      await closeLog("rechazado", undefined, `Filtros: ${matched.join(", ")}`);
      return { status: "rechazado", message: `Correo rechazado por filtros (${matched.join(", ")})` };
    }

    // ---- Reglas de baneo (estilo osTicket banlist) ----
    const banReason = await checkBanRules(from, subject);
    if (banReason) {
      await closeLog("rechazado", undefined, `Regla de baneo: ${banReason}`);
      return { status: "rechazado", message: `Correo rechazado por regla de baneo: ${banReason}` };
    }

    // ---- Solicitante: buscar o crear por correo ----
    let requester = await db.user.findUnique({ where: { email: from } });
    if (!requester) {
      requester = await db.user.create({
        data: {
          name: email.fromName?.trim() || from.split("@")[0],
          email: from,
          role: "solicitante",
        },
      });
      await logActivity({
        entity: "user",
        entityId: requester.id,
        entityLabel: requester.name,
        action: "creado",
        details: { origen: "correo entrante", email: from },
      });
    }

    // ---- Tema de ayuda ----
    const topicFromFilter = actions.helpTopicId
      ? await db.helpTopic.findUnique({ where: { id: actions.helpTopicId } })
      : null;
    const matchedTopic = topicFromFilter ?? (await matchHelpTopic(email, body));
    const slaPlan = matchedTopic?.slaPlanId
      ? await db.slaPlan.findUnique({ where: { id: matchedTopic.slaPlanId } })
      : null;

    // ---- Creación del ticket ----
    const priority = actions.priority ?? matchedTopic?.priority ?? "media";
    const code = await nextCode("TKT", "ticket");
    const ticket = await db.ticket.create({
      data: {
        code,
        title: subject.slice(0, 140),
        description: body,
        type: "incidente",
        priority,
        status: "abierto",
        requesterId: requester.id,
        departmentId: actions.departmentId ?? matchedTopic?.departmentId ?? null,
        teamId: actions.teamId ?? null,
        assigneeId: actions.assigneeId ?? null,
        helpTopicId: matchedTopic?.id ?? null,
        source: "email",
        sourceMeta: JSON.stringify({
          messageId: email.messageId ?? null,
          fromEmail: from,
          fromName: email.fromName ?? null,
          toEmail: email.to ?? null,
          via: email.source ?? "webhook",
        }),
        slaDueAt: computeSlaDue(slaPlan, new Date(), priority),
        lastMessageAt: new Date(),
      },
    });

    await db.ticketEvent.create({
      data: { ticketId: ticket.id, type: "creado", toValue: "abierto", byUserId: requester.id },
    });
    // (v4.6.0, RF-134) los tickets creados por correo también disparan reglas y webhooks
    void emitTicketEvent("ticket_creado", ticket.id, { byUserId: requester.id });
    await db.ticketEvent.create({
      data: {
        ticketId: ticket.id,
        type: "correo",
        toValue: `Correo de ${email.fromName ?? from} → ${email.to ?? "soporte"}`,
      },
    });
    if (matched.length > 0) {
      await db.ticketEvent.create({
        data: { ticketId: ticket.id, type: "filtro", toValue: matched.join(", ") },
      });
    }

    // ---- Auto-respuesta ----
    if (matchedTopic?.autoRespond !== false) {
      await autoRespondNewTicket(
        { id: ticket.id, code, title: ticket.title, priority },
        from,
        requester.name,
        matchedTopic?.name ?? "General"
      );
    }

    await logActivity({
      entity: "ticket",
      entityId: ticket.id,
      entityLabel: `${code} · ${ticket.title}`,
      action: "creado",
      details: { origen: "correo", from, filtros: matched },
    });
    await closeLog("procesado", ticket.id);
    return { status: "procesado", ticketCode: code, message: "Ticket creado desde correo" };
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Error desconocido";
    await closeLog("error", undefined, msg);
    return { status: "error", message: msg };
  }
}

// ---------- Barrido de SLA (escalamiento) ----------

export interface SweepResult {
  revisados: number;
  vencidos: number;
  escalados: number;
  // v5.1 (RF-205): resultado del auto-cierre C4 + recordatorios que corren
  // dentro de este mismo barrido. Opcional: si el paso falla no altera el
  // shape básico que consumen jobs.ts y POST /api/tickets/sweep.
  autocierreC4?: { avisos: number; cerrados: number; recordatorios: number };
}

/**
 * Marca tickets vencidos, escala prioridad y notifica (llamado por el gateway cada minuto).
 * v5.1 (RF-205): al final engancha el auto-cierre C4 (resueltos por resolvedAt +
 * autoCloseDays, con aviso 24 h antes) y los recordatorios de pendiente_usuario
 * inactivo — Settings autoCloseDays/pendingReminderDays (defaults 7/3, 0 = off).
 */
export async function sweepSla(): Promise<SweepResult> {
  const now = new Date();
  const active = await db.ticket.findMany({
    where: {
      status: { in: ["abierto", "en_progreso", "pendiente_usuario"] },
      slaDueAt: { lt: now },
      // v4.8 (RF-165): un ticket con pausa ACTIVA (SlaPause sin endedAt) no se
      // escala — su SLA está congelado hasta que la pausa se reanude.
      pauses: { none: { endedAt: null } },
    },
    include: {
      requester: { select: { email: true, name: true, phone: true, organization: { select: { name: true } } } },
      // v4.5.0 (RF-124c): relaciones para las variables extra de plantilla sin
      // consulta adicional por ticket dentro del bucle.
      assignee: { select: { name: true } },
      organization: { select: { name: true } },
      asset: { select: { code: true, type: true, brand: true, model: true } },
      comments: {
        where: { isInternal: false, isSystem: false },
        orderBy: { createdAt: "desc" },
        take: 1,
        select: { body: true },
      },
    },
  });
  let escalados = 0;
  for (const t of active) {
    if (t.escalated) continue;
    const nextPriority =
      t.priority === "baja" ? "media" :
      t.priority === "media" ? "alta" :
      t.priority === "alta" ? "critica" : "critica";
    const changedPriority = nextPriority !== t.priority;
    await db.ticket.update({
      where: { id: t.id },
      data: {
        escalated: true,
        escalatedAt: now,
        ...(changedPriority ? { priority: nextPriority } : {}),
      },
    });
    await db.ticketEvent.create({
      data: { ticketId: t.id, type: "sla", toValue: "Vencido", fromValue: t.code },
    });
    if (changedPriority) {
      await db.ticketEvent.create({
        data: { ticketId: t.id, type: "escalamiento", fromValue: t.priority, toValue: nextPriority },
      });
    }
    // v4.6.0 (RF-142): el vencimiento de SLA también dispara el motor de
    // automatización (trigger sla_vencido) y los webhooks salientes
    // (ticket.escalated). Fire-and-forget: nunca frena el barrido.
    await emitTicketEvent("sla_vencido", t.id, { cambios: { prioridad: nextPriority } }).catch(() => {});
    if (t.requester?.email) {
      const rendered = await renderEmailTemplate(
        "sla_vencido",
        {
          subject: `[${t.code}] ${t.title} — Escalado por vencimiento de SLA`,
          body: `El ticket ${t.code} superó su tiempo de atención (SLA) y fue escalado a prioridad ${nextPriority}. Un supervisor lo atenderá con mayor urgencia.`,
        },
        {
          id: t.id, code: t.code, title: t.title, status: t.status, slaDueAt: t.slaDueAt,
          // v4.5.0 (RF-124c): variables extra resueltas de la consulta del
          // barrido (sin origen de request no hay enlace público → "" documentado)
          priority: nextPriority,
          requester: t.requester?.name ?? t.requesterName ?? "",
          assignee: t.assignee?.name ?? "",
          url: publicTicketUrl(null, t.code),
          organization: t.organization?.name ?? t.requester?.organization?.name ?? "",
          requesterPhone: t.requester?.phone ?? "",
          asset: assetLabel(t.asset),
          lastComment: ellipsize(t.comments[0]?.body ?? ""),
        },
        t.requester.name
      );
      await db.notificationLog.create({
        data: {
          type: "sla_vencido",
          toEmail: t.requester.email,
          subject: rendered.subject,
          body: rendered.body,
          ticketId: t.id,
        },
      });
    }
    escalados++;
    // Notificación interna de escalamiento (RF-52): al asignado + admins
    await notifyUsers([t.assigneeId], {
      type: "ticket_escalado",
      title: `${t.code} fue escalado por SLA`,
      body: `${t.title} · nueva prioridad ${nextPriority}`,
      link: `tickets:${t.code}`,
    });
    await notifyRoles(["admin"], {
      type: "ticket_escalado",
      title: `${t.code} escalado (SLA vencido)`,
      body: `${t.title} · prioridad ${nextPriority}`,
      link: `tickets:${t.code}`,
    });
  }

  // v5.1 (RF-205): auto-cierre C4 + recordatorios en el MISMO barrido periódico
  // (este archivo/function es donde vive sweepSla). Aislado en try/catch: un
  // fallo del auto-cierre JAMÁS rompe el escalamiento SLA y se reporta en consola.
  let autocierreC4: SweepResult["autocierreC4"];
  try {
    const c4 = await sweepAutoCloseC4(now);
    autocierreC4 = { avisos: c4.avisos, cerrados: c4.cerrados, recordatorios: c4.recordatorios };
  } catch (e) {
    console.error("[sweepSla] auto-cierre C4 (RF-205):", e);
  }

  return {
    revisados: active.length,
    vencidos: active.filter((t) => !t.escalated).length,
    escalados,
    ...(autocierreC4 ? { autocierreC4 } : {}),
  };
}
