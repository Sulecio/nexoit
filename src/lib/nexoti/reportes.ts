// Nexo TI — Reportes programados por correo (v4.6.0 · RF-139)
//
// Genera informes HTML autocontenidos (estilos inline, sin assets externos)
// con los datos vivos de la mesa y los envía a la lista de destinatarios del
// reporte programado. Cuatro tipos:
//   - resumen: actividad de las últimas 24 h + top de temas abiertos
//   - agentes: abiertos / resueltos 7 d / CSAT por agente
//   - sla:     vencidos activos y por vencer en 24 h
//   - backlog: abiertos agrupados por estado y por prioridad
//
// El envío usa sendMail (mailer.ts): sin SMTP configurado el correo queda
// registrado como simulado (NotificationLog smtp_simulado) y NO se pierde.
import { db } from "@/lib/db";
import { sendMail } from "@/lib/nexoti/mailer";

export type TipoReporte = "resumen" | "agentes" | "sla" | "backlog";

const MS_HORA = 3_600_000;
const MS_DIA = 86_400_000;

/** Estados "abiertos" para efectos de backlog y SLA activo. */
const ESTADOS_ABIERTOS = ["abierto", "en_progreso", "pendiente_usuario"] as const;

const TIPOS_REPORTE: readonly TipoReporte[] = ["resumen", "agentes", "sla", "backlog"];

const NOMBRE_REPORTE: Record<TipoReporte, string> = {
  resumen: "Resumen de la mesa",
  agentes: "Desempeño de agentes",
  sla: "Estado de SLA",
  backlog: "Backlog de tickets",
};

const ETIQUETA_ESTADO: Record<string, string> = {
  abierto: "Abierto",
  en_progreso: "En progreso",
  pendiente_usuario: "Pendiente del usuario",
  resuelto: "Resuelto",
  cerrado: "Cerrado",
  cancelado: "Cancelado",
};

const ETIQUETA_PRIORIDAD: Record<string, string> = {
  critica: "Crítica",
  alta: "Alta",
  media: "Media",
  baja: "Baja",
};

// ---------- Utilidades de presentación ----------

/** Escapa HTML de valores dinámicos (títulos, nombres) para el correo. */
function esc(texto: string): string {
  return texto
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Fecha local YYYY-MM-DD (para el asunto). */
function fechaISO(d: Date): string {
  const p2 = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
}

/** "4,3 / 5" con coma decimal (es) o "—" sin datos. */
function csat(promedio: number | null, n: number): string {
  if (promedio === null || n === 0) return "—";
  return `${promedio.toFixed(1).replace(".", ",")} / 5 (${n})`;
}

/** Diferencia legible: "hace 3,5 h" / "hace 25 min" / "en 12 h". */
function haceHoras(desde: Date, ahora: Date): string {
  const diffMs = ahora.getTime() - desde.getTime();
  const abs = Math.abs(diffMs);
  const prefijo = diffMs >= 0 ? "hace " : "en ";
  if (abs < MS_HORA) return `${prefijo}${Math.max(1, Math.round(abs / 60_000))} min`;
  return `${prefijo}${(abs / MS_HORA).toFixed(1).replace(".", ",")} h`;
}

// ---------- Esqueleto HTML (autocontenido, estilos inline) ----------

function pagina(tipo: TipoReporte, ahora: Date, contenido: string): string {
  return `<!DOCTYPE html>
<html lang="es">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head>
<body style="margin:0;padding:0;background:#eef2f7;font-family:'Segoe UI',Helvetica,Arial,sans-serif;color:#1e293b;">
  <div style="max-width:680px;margin:0 auto;padding:24px 16px;">
    <div style="background:#0f172a;border-radius:8px 8px 0 0;padding:20px 24px;">
      <div style="font-size:20px;font-weight:600;color:#f8fafc;letter-spacing:.5px;">Nexo TI</div>
      <div style="font-size:13px;color:#94a3b8;margin-top:4px;">${esc(NOMBRE_REPORTE[tipo])} · ${fechaISO(ahora)}</div>
    </div>
    <div style="background:#ffffff;border:1px solid #dbe2ea;border-top:none;border-radius:0 0 8px 8px;padding:24px;">
${contenido}
    </div>
    <div style="font-size:11px;color:#94a3b8;text-align:center;margin-top:16px;">
      Reporte generado automáticamente por Nexo TI — Mesa de Servicio. No responda a este correo.
    </div>
  </div>
</body>
</html>`;
}

function tabla(encabezados: string[], filas: string[][], vacio: string): string {
  if (filas.length === 0) {
    return `<p style="margin:0;color:#64748b;font-size:13px;">${esc(vacio)}</p>`;
  }
  const th = encabezados
    .map(
      (h, i) =>
        `<th style="text-align:${i === 0 ? "left" : "right"};padding:8px 10px;background:#f1f5f9;border-bottom:2px solid #cbd5e1;font-size:12px;color:#334155;">${esc(h)}</th>`
    )
    .join("");
  const tr = filas
    .map(
      (f) =>
        `<tr>${f
          .map(
            (c, i) =>
              `<td style="text-align:${i === 0 ? "left" : "right"};padding:8px 10px;border-bottom:1px solid #e6ebf1;font-size:13px;">${c}</td>`
          )
          .join("")}</tr>`
    )
    .join("");
  return `<table style="width:100%;border-collapse:collapse;">\n<tr>${th}</tr>\n${tr}\n</table>`;
}

function kpis(tarjetas: { etiqueta: string; valor: string }[]): string {
  const celdas = tarjetas
    .map(
      (t) =>
        `<td style="width:25%;padding:0 6px;"><div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:6px;padding:14px 10px;text-align:center;"><div style="font-size:24px;font-weight:600;color:#0f172a;">${esc(t.valor)}</div><div style="font-size:11px;color:#64748b;margin-top:4px;">${esc(t.etiqueta)}</div></div></td>`
    )
    .join("");
  return `<table style="width:100%;border-collapse:separate;border-spacing:0;"><tr>${celdas}</tr></table>`;
}

function seccion(titulo: string, cuerpo: string): string {
  return `<h2 style="font-size:15px;margin:24px 0 10px;color:#0f172a;">${esc(titulo)}</h2>\n${cuerpo}`;
}

// ---------- Consultas por tipo ----------

async function renderResumen(ahora: Date): Promise<{ contenido: string; texto: string }> {
  const desde24 = new Date(ahora.getTime() - MS_DIA);
  const [creados, resueltos, abiertos, escalados, temas] = await Promise.all([
    db.ticket.count({ where: { createdAt: { gte: desde24 } } }),
    db.ticket.count({ where: { resolvedAt: { gte: desde24 } } }),
    db.ticket.count({ where: { status: { in: [...ESTADOS_ABIERTOS] } } }),
    db.ticket.count({ where: { escalated: true, status: { in: [...ESTADOS_ABIERTOS] } } }),
    db.ticket.groupBy({
      by: ["helpTopicId"],
      where: { status: { in: [...ESTADOS_ABIERTOS] } },
      _count: { _all: true },
      orderBy: { _count: { helpTopicId: "desc" } },
      take: 5,
    }),
  ]);

  const ids = temas.map((t) => t.helpTopicId).filter((id): id is string => !!id);
  const nombres = new Map(
    (await db.helpTopic.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })).map(
      (h) => [h.id, h.name]
    )
  );

  const contenido =
    kpis([
      { etiqueta: "Creados (24 h)", valor: String(creados) },
      { etiqueta: "Resueltos (24 h)", valor: String(resueltos) },
      { etiqueta: "Abiertos", valor: String(abiertos) },
      { etiqueta: "Escalados activos", valor: String(escalados) },
    ]) +
    seccion(
      "Temas con más tickets abiertos",
      tabla(
        ["Tema de ayuda", "Abiertos"],
        temas.map((t) => [
          esc(t.helpTopicId ? (nombres.get(t.helpTopicId) ?? "Tema eliminado") : "Sin tema"),
          String(t._count._all),
        ]),
        "Sin tickets abiertos."
      )
    );
  const texto =
    `Resumen de las últimas 24 h: ${creados} tickets creados, ${resueltos} resueltos, ` +
    `${abiertos} abiertos y ${escalados} escalados activos. ` +
    `Consulta la mesa de servicio para el detalle.`;
  return { contenido, texto };
}

async function renderAgentes(): Promise<{ contenido: string; texto: string }> {
  const desde7 = new Date(Date.now() - 7 * MS_DIA);
  const [staff, abiertos, resueltos7, calificados] = await Promise.all([
    db.user.findMany({
      where: { role: { in: ["agente", "admin"] } },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
    db.ticket.groupBy({
      by: ["assigneeId"],
      where: { assigneeId: { not: null }, status: { in: [...ESTADOS_ABIERTOS] } },
      _count: { _all: true },
    }),
    db.ticket.groupBy({
      by: ["assigneeId"],
      where: {
        assigneeId: { not: null },
        status: { in: ["resuelto", "cerrado"] },
        resolvedAt: { gte: desde7 },
      },
      _count: { _all: true },
    }),
    db.ticket.findMany({
      where: { assigneeId: { not: null }, satisfactionRating: { not: null } },
      select: { assigneeId: true, satisfactionRating: true },
    }),
  ]);

  const abiertosPor = new Map(abiertos.map((a) => [a.assigneeId, a._count._all]));
  const resueltosPor = new Map(resueltos7.map((r) => [r.assigneeId, r._count._all]));
  const csatSuma = new Map<string, { suma: number; n: number }>();
  for (const c of calificados) {
    if (!c.assigneeId) continue;
    const acc = csatSuma.get(c.assigneeId) ?? { suma: 0, n: 0 };
    acc.suma += c.satisfactionRating ?? 0;
    acc.n += 1;
    csatSuma.set(c.assigneeId, acc);
  }

  const filas = staff
    .map((u) => {
      const csatAcc = csatSuma.get(u.id);
      return {
        nombre: u.name,
        abiertos: abiertosPor.get(u.id) ?? 0,
        resueltos: resueltosPor.get(u.id) ?? 0,
        csat: csatAcc && csatAcc.n > 0 ? csatAcc.suma / csatAcc.n : null,
        csatN: csatAcc?.n ?? 0,
      };
    })
    .filter((f) => f.abiertos > 0 || f.resueltos > 0 || f.csatN > 0)
    .sort((a, b) => b.resueltos - a.resueltos || b.abiertos - a.abiertos || a.nombre.localeCompare(b.nombre));

  return {
    contenido: seccion(
      "Rendimiento por agente (últimos 7 días)",
      tabla(
        ["Agente", "Abiertos", "Resueltos 7 d", "CSAT"],
        filas.map((f) => [esc(f.nombre), String(f.abiertos), String(f.resueltos), esc(csat(f.csat, f.csatN))]),
        "Ningún agente tiene tickets asignados."
      )
    ),
    texto:
      `Reporte de desempeño de agentes (7 días): abiertos, resueltos y satisfacción ` +
      `promedio por agente. Abre el correo con soporte HTML o la consola para ver la tabla.`,
  };
}

async function renderSla(ahora: Date): Promise<{ contenido: string; texto: string }> {
  const [vencidos, porVencer] = await Promise.all([
    db.ticket.findMany({
      where: { slaDueAt: { lt: ahora }, status: { in: [...ESTADOS_ABIERTOS] } },
      select: { code: true, title: true, priority: true, slaDueAt: true },
      orderBy: { slaDueAt: "asc" },
      take: 25,
    }),
    db.ticket.findMany({
      where: {
        slaDueAt: { gte: ahora, lte: new Date(ahora.getTime() + MS_DIA) },
        status: { in: [...ESTADOS_ABIERTOS] },
      },
      select: { code: true, title: true, priority: true, slaDueAt: true },
      orderBy: { slaDueAt: "asc" },
      take: 25,
    }),
  ]);

  const fila = (t: { code: string; title: string; priority: string; slaDueAt: Date | null }) => [
    esc(t.code),
    esc(t.title),
    esc(ETIQUETA_PRIORIDAD[t.priority] ?? t.priority),
    esc(haceHoras(t.slaDueAt ?? ahora, ahora)),
  ];

  return {
    contenido:
      seccion(
        "Vencidos (SLA excedido)",
        tabla(["Código", "Título", "Prioridad", "Vencimiento"], vencidos.map(fila), "Sin tickets vencidos.")
      ) +
      seccion(
        "Por vencer en 24 horas",
        tabla(["Código", "Título", "Prioridad", "Vence"], porVencer.map(fila), "Ningún ticket vence en las próximas 24 h.")
      ),
    texto:
      `Estado de SLA: ${vencidos.length} tickets vencidos en atención y ${porVencer.length} por vencer ` +
      `en las próximas 24 horas. Abre el correo con soporte HTML para ver el detalle.`,
  };
}

async function renderBacklog(): Promise<{ contenido: string; texto: string }> {
  const [porEstado, porPrioridad] = await Promise.all([
    db.ticket.groupBy({
      by: ["status"],
      where: { status: { in: [...ESTADOS_ABIERTOS] } },
      _count: { _all: true },
      orderBy: { _count: { status: "desc" } },
    }),
    db.ticket.groupBy({
      by: ["priority"],
      where: { status: { in: [...ESTADOS_ABIERTOS] } },
      _count: { _all: true },
      orderBy: { _count: { priority: "desc" } },
    }),
  ]);

  return {
    contenido:
      seccion(
        "Abiertos por estado",
        tabla(
          ["Estado", "Tickets"],
          porEstado.map((e) => [esc(ETIQUETA_ESTADO[e.status] ?? e.status), String(e._count._all)]),
          "Sin tickets abiertos."
        )
      ) +
      seccion(
        "Abiertos por prioridad",
        tabla(
          ["Prioridad", "Tickets"],
          porPrioridad.map((p) => [esc(ETIQUETA_PRIORIDAD[p.priority] ?? p.priority), String(p._count._all)]),
          "Sin tickets abiertos."
        )
      ),
    texto:
      `Backlog actual: ${porEstado.reduce((s, e) => s + e._count._all, 0)} tickets abiertos, agrupados ` +
      `por estado y prioridad. Abre el correo con soporte HTML para ver las tablas.`,
  };
}

// ---------- Contrato público (RF-139) ----------

/**
 * Construye el reporte del tipo indicado.
 * Devuelve asunto, HTML autocontenido y una versión breve en texto plano
 * (para clientes de correo sin HTML y para el registro en NotificationLog).
 */
export async function renderReporte(
  tipo: TipoReporte
): Promise<{ asunto: string; html: string; texto: string }> {
  const ahora = new Date();
  let render: { contenido: string; texto: string };

  if (tipo === "resumen") {
    render = await renderResumen(ahora);
  } else if (tipo === "agentes") {
    render = await renderAgentes();
  } else if (tipo === "sla") {
    render = await renderSla(ahora);
  } else {
    render = await renderBacklog();
  }

  return {
    asunto: `Nexo TI — ${NOMBRE_REPORTE[tipo]} — ${fechaISO(ahora)}`,
    html: pagina(tipo, ahora, render.contenido),
    texto: render.texto,
  };
}

/** Parsea el JSON `destinatarios` (string o array): emails válidos, máx 10. */
function parseDestinatarios(raw: unknown): string[] {
  let lista: unknown;
  try {
    lista = typeof raw === "string" ? JSON.parse(raw) : raw;
  } catch {
    return [];
  }
  if (!Array.isArray(lista)) return [];
  const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  return lista
    .filter((e): e is string => typeof e === "string" && EMAIL_RE.test(e.trim()))
    .map((e) => e.trim())
    .slice(0, 10);
}

/**
 * Genera el reporte y lo envía a cada destinatario válido.
 * Cuenta enviados (sendMail ok) y simulados (sin SMTP, registrados en
 * NotificationLog). Nunca lanza por un destinatario concreto: un correo
 * rechazado no frena los demás.
 */
export async function generarYEnviarReporte(reporte: {
  id: string;
  name: string;
  reportType: string;
  destinatarios: unknown;
}): Promise<{ enviados: number; simulados: number }> {
  const tipo = TIPOS_REPORTE.includes(reporte.reportType as TipoReporte)
    ? (reporte.reportType as TipoReporte)
    : "resumen";
  const { asunto, html, texto } = await renderReporte(tipo);
  const destinatarios = parseDestinatarios(reporte.destinatarios);

  let enviados = 0;
  let simulados = 0;
  for (const to of destinatarios) {
    try {
      const resultado = await sendMail({ to, subject: asunto, text: texto, html });
      if (resultado.ok) enviados += 1;
      if (resultado.simulated) simulados += 1;
    } catch {
      // un destinatario caído no frena el resto del envío
    }
  }
  return { enviados, simulados };
}
