// ============================================================
// Nexo TI — email-gateway (puerto 3030)
// Replica la capa de correo de osTicket para la plataforma:
//   1) Webhook HTTP POST /inbound  → recibe JSON de proveedores
//      (SendGrid/Mailgun/Postmark) o del simulador y lo envía a
//      la API principal (POST /api/email-inbound).
//   2) Servidor SMTP mínimo (puerto 2525) → acepta correo real
//      por TCP (telnet/swaks/clientes) y lo convierte en ticket.
//   3) Trabajos programados cada 60 s → POST /api/jobs/run con el
//      token de servicio (SLA, auto-cierre, recurrencias, reportes
//      y reintentos de webhooks — cron estilo osTicket).
// (v5.0.1, RS-19) Toda entrega hacia la app viaja con el secreto
// compartido del correo entrante (header x-inbound-token) y el
// endpoint /inbound de ESTE servicio también lo exige; el SMTP
// se bindea a 127.0.0.1 por defecto (SMTP_BIND para cambiarlo).
// ============================================================

import { existsSync, readFileSync } from "node:fs";
import { timingSafeEqual } from "node:crypto";
import path from "node:path";

const APP_PORT = 3030;      // este servicio (HTTP)
const SMTP_PORT = 2525;     // SMTP entrante local
const MAIN = "http://localhost:3000"; // app Next.js principal

const log = (...args: unknown[]) =>
  console.log(`[email-gateway ${new Date().toISOString()}]`, ...args);

// ---------- Utilidades ----------

/**
 * (v5.0.1, RS-19) Token entrante compartido con la app. Orden de resolución:
 *   1. process.env.INBOUND_TOKEN (despliegues que lo inyectan por compose).
 *   2. <cwd>/../../db/security/inbound-token — desarrollo: el servicio corre
 *      desde mini-services/email-gateway/.
 *   3. <cwd>/db/security/inbound-token — Docker: el entrypoint lanza este
 *      servicio desde /app y el server standalone chdir'a a /app/app, así que
 *      se prueban ambas disposiciones y se logea cuál se usó.
 * Sin token → "" (la app rechazará 401); la advertencia se logea UNA vez.
 */
let inboundTokenFuente = "";
let inboundTokenAviso = false;
function readInboundToken(): string {
  const env = process.env.INBOUND_TOKEN?.trim();
  if (env) {
    if (inboundTokenFuente !== "env:INBOUND_TOKEN") {
      inboundTokenFuente = "env:INBOUND_TOKEN";
      log("token entrante: variable INBOUND_TOKEN");
    }
    return env;
  }
  const candidatos = [
    path.resolve(process.cwd(), "..", "..", "db", "security", "inbound-token"),
    path.resolve(process.cwd(), "db", "security", "inbound-token"),
  ];
  for (const p of candidatos) {
    try {
      const t = readFileSync(p, "utf8").trim();
      if (t) {
        if (inboundTokenFuente !== p) {
          inboundTokenFuente = p;
          log("token entrante:", p);
        }
        return t;
      }
    } catch {
      // candidato no disponible: probar el siguiente
    }
  }
  if (!inboundTokenAviso) {
    inboundTokenAviso = true;
    log(
      "ADVERTENCIA: sin INBOUND_TOKEN ni db/security/inbound-token —",
      "/api/email-inbound rechazará las entregas con 401 hasta que se configure"
    );
  }
  return "";
}

/** Comparación timing-safe de dos tokens (longitudes distintas → false). */
function tokensIguales(a: string, b: string): boolean {
  if (!a || !b) return false;
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ba.length !== bb.length) return false;
  return timingSafeEqual(ba, bb);
}

/** Envía un correo al pipeline de la app principal (con el token entrante). */
async function deliver(payload: Record<string, unknown>): Promise<{ status: number; body: string }> {
  const res = await fetch(`${MAIN}/api/email-inbound`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      // (RS-19) secreto compartido: la app lo exige (header o ?token=).
      "x-inbound-token": readInboundToken(),
    },
    body: JSON.stringify(payload),
  });
  const body = await res.text();
  return { status: res.status, body };
}

/** Extrae nombre y correo de "Nombre <correo@x>" */
function parseAddr(v: string): { name: string | null; email: string } {
  const m = v.match(/^\s*"?([^"<]*)"?\s*<([^>]+)>\s*$/);
  if (m) return { name: m[1].trim() || null, email: m[2].trim() };
  return { name: null, email: v.trim() };
}

/** Convierte texto con HTML en texto plano */
function stripHtml(html: string): string {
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

// ---------- 1) HTTP: webhook + salud ----------

Bun.serve({
  port: APP_PORT,
  async fetch(req) {
    const url = new URL(req.url);

    if (req.method === "GET" && url.pathname === "/health") {
      return Response.json({ ok: true, service: "email-gateway", port: APP_PORT, smtp: SMTP_PORT });
    }

    if (req.method === "POST" && (url.pathname === "/inbound" || url.pathname === "/api/email-inbound")) {
      // (v5.0.1, RS-19) Mismo secreto compartido que la app: ?token= o header
      // x-inbound-token. Sin token o distinto → 401 (no reenviamos nada).
      const esperado = readInboundToken();
      const presentado = req.headers.get("x-inbound-token") ?? url.searchParams.get("token");
      if (!esperado || !presentado || !tokensIguales(presentado, esperado)) {
        return Response.json({ error: "Token de webhook entrante inválido" }, { status: 401 });
      }
      try {
        const payload = (await req.json()) as Record<string, unknown>;
        const result = await deliver(payload);
        log("inbound →", result.status, result.body.slice(0, 200));
        return new Response(result.body, {
          status: result.status,
          headers: { "Content-Type": "application/json" },
        });
      } catch (e) {
        const msg = e instanceof Error ? e.message : "error";
        log("inbound error:", msg);
        return Response.json({ error: msg }, { status: 502 });
      }
    }

    return Response.json({ error: "Ruta no encontrada" }, { status: 404 });
  },
});
log(`HTTP listo en :${APP_PORT} (POST /inbound, GET /health)`);

// ---------- 2) SMTP mínimo (puerto 2525) ----------
// (v5.0.1, RS-19) Bind por defecto a 127.0.0.1: sin AUTH ni rate-limit, el
// SMTP solo debe ser alcanzable localmente (o dentro de la red de contenedores
// vía SMTP_BIND=0.0.0.0 en los docker-compose).
const SMTP_BIND = process.env.SMTP_BIND?.trim() || "127.0.0.1";

interface SmtpSession {
  from: string;
  rcpt: string;
  buffer: string;
  inData: boolean;
  startedAt: number;
}

function handleSmtpData(session: SmtpSession) {
  try {
    const raw = session.buffer;
    const sep = raw.indexOf("\r\n\r\n") >= 0 ? "\r\n\r\n" : "\n\n";
    const [headerBlock, ...rest] = raw.split(sep);
    const body = rest.join(sep);

    const header = (name: string): string => {
      const m = headerBlock.match(new RegExp(`^${name}:\\s*(.*)$`, "mi"));
      return m ? m[1].trim() : "";
    };

    const fromRaw = header("From");
    const toRaw = header("To") || session.rcpt;
    const subject = header("Subject") || "(Sin asunto)";
    const messageId = header("Message-ID") || header("Message-Id") || null;
    const contentType = header("Content-Type") || "";

    const { name, email } = parseAddr(fromRaw || session.from);
    const to = parseAddr(toRaw || "").email;

    const text = /html/i.test(contentType)
      ? stripHtml(body)
      : body.replace(/=\r?\n/g, "").replace(/=3D/g, "=").trim();

    if (!email) {
      log("SMTP: mensaje sin remitente válido, descartado");
      return;
    }

    deliver({
      from: email,
      fromName: name,
      to,
      subject,
      text: text || "(Sin contenido)",
      messageId: messageId ? messageId.replace(/[<>]/g, "") : `smtp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      source: "smtp",
    })
      .then((r) => log(`SMTP entregado (${r.status}): ${subject.slice(0, 60)}`))
      .catch((e) => log("SMTP entrega falló:", e instanceof Error ? e.message : e));
  } catch (e) {
    log("SMTP parse error:", e instanceof Error ? e.message : e);
  }
}

/** Verifica si el buffer de datos terminó con <CRLF>.<CRLF> */
function checkDataEnd(socket: import("bun").Socket<SmtpSession>) {
  const s = socket.data;
  if (!s?.inData) return;
  const ended =
    s.buffer.includes("\r\n.\r\n") || s.buffer.endsWith("\r\n.\n") ||
    s.buffer.endsWith("\n.\n") || s.buffer.endsWith("\n.\r\n") || s.buffer === ".\r\n" || s.buffer === ".\n";
  if (!ended) return;
  s.buffer = s.buffer.replace(/\r?\n\.\r?\n[\s\S]*$/, "").replace(/\r?\n\.$/, "");
  s.inData = false;
  socket.write("250 OK: mensaje aceptado\r\n");
  handleSmtpData(s);
  socket.data = { from: "", rcpt: "", buffer: "", inData: false, startedAt: Date.now() };
}

Bun.listen<SmtpSession>({
  hostname: SMTP_BIND,
  port: SMTP_PORT,
  socket: {
    data(socket, chunk) {
      const text = chunk.toString();
      const s = socket.data;
      if (!s) return;

      // ---- Modo datos: acumular hasta el terminador ----
      if (s.inData) {
        s.buffer += text;
        checkDataEnd(socket);
        return;
      }

      // ---- Modo comandos: procesar línea por línea ----
      const lines = text.split(/\r?\n/);
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        const cmd = line.trim().toUpperCase();
        if (cmd.startsWith("EHLO") || cmd.startsWith("HELO")) {
          socket.write("250 email-gateway hola\r\n");
        } else if (cmd.startsWith("MAIL FROM:")) {
          s.from = line.slice(10).trim().replace(/[<>]/g, "");
          socket.write("250 OK\r\n");
        } else if (cmd.startsWith("RCPT TO:")) {
          s.rcpt = line.slice(8).trim().replace(/[<>]/g, "");
          socket.write("250 OK\r\n");
        } else if (cmd === "DATA") {
          socket.write("354 Inicia el cuerpo del mensaje; termina con <CRLF>.<CRLF>\r\n");
          s.inData = true;
          // el resto del chunk ya pertenece al cuerpo (cabeceras incluidas)
          s.buffer = lines.slice(i + 1).join("\r\n");
          checkDataEnd(socket);
          return;
        } else if (cmd === "QUIT") {
          socket.write("221 Adiós\r\n");
          socket.end();
          return;
        } else if (cmd === "RSET" || cmd === "NOOP") {
          socket.write("250 OK\r\n");
        } else if (cmd) {
          socket.write("502 Comando no implementado\r\n");
        }
      }
    },
    open(socket) {
      socket.data = { from: "", rcpt: "", buffer: "", inData: false, startedAt: Date.now() };
      socket.write("220 email-gateway Nexo TI SMTP listo\r\n");
    },
    error(_socket, err) {
      log("SMTP error:", err.message);
    },
  },
});
log(`SMTP listo en ${SMTP_BIND}:${SMTP_PORT} (soporte@… → tickets)`);

// ---------- 3) Trabajos programados cada 60 s ----------

/**
 * Resuelve <raíz>/db/security/jobs-token igual que la app (paths.ts):
 *   1. NEXOTI_ROOT — en Docker el entrypoint la exporta como /app y el
 *      volumen nexoti-data monta /app/db (secreto compartido con la app).
 *   2. ../../db desde el cwd — desarrollo: <repo>/mini-services/email-gateway.
 *   3. ./db — por si el servicio se lanza desde la raíz del repositorio.
 * El archivo lo genera la propia app en el arranque (ensureSeed de seed.ts);
 * si aún no existe (arranque frío) se reintenta en el próximo ciclo.
 */
function jobsTokenFile(): string | null {
  const candidatos = [
    process.env.NEXOTI_ROOT ? path.join(process.env.NEXOTI_ROOT, "db", "security", "jobs-token") : null,
    path.resolve(process.cwd(), "..", "..", "db", "security", "jobs-token"),
    path.resolve(process.cwd(), "db", "security", "jobs-token"),
  ].filter((p): p is string => p !== null);
  for (const p of candidatos) {
    if (existsSync(p)) return p;
  }
  return null;
}

/** Dispara POST /api/jobs/run con el token de servicio (silencioso ante fallos). */
async function runJobs() {
  try {
    const file = jobsTokenFile();
    if (!file) return; // la app aún no generó el token: reintenta en el próximo ciclo
    const token = readFileSync(file, "utf8").trim();
    if (!token) return;
    const res = await fetch(`${MAIN}/api/jobs/run`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.status === 401) {
      // El token del archivo no coincide (p. ej. se rotó mientras este proceso
      // lo tenía leído): se relee del disco en el próximo ciclo.
      return;
    }
    const data = (await res.json().catch(() => null)) as {
      recurrencias?: { creados: number };
      reportes?: { enviados: number };
      autocierre?: { cerrados: number };
      sla?: { escalados: number };
      errores?: string[];
    } | null;
    if (
      data &&
      ((data.recurrencias?.creados ?? 0) > 0 ||
        (data.reportes?.enviados ?? 0) > 0 ||
        (data.autocierre?.cerrados ?? 0) > 0 ||
        (data.sla?.escalados ?? 0) > 0 ||
        (data.errores?.length ?? 0) > 0)
    ) {
      log("trabajos:", JSON.stringify(data));
    }
  } catch {
    // la app principal puede estar reiniciando; reintentar en el próximo ciclo
  }
}
setInterval(runJobs, 60_000);
runJobs();
log("Trabajos programados activos (cada 60 s)");
