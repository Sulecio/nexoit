/**
 * Nexo TI — Webhooks salientes (v4.6.0 · RF-137)
 *
 * Notifica a sistemas externos los eventos del ticket:
 *  - Payload JSON estable: { evento, ocurridoEn, ticket } — SIN ids de usuario.
 *  - Firma HMAC-SHA256 del body en X-Nexoti-Signature ("sha256=<hex>") para
 *    que el receptor verifique autenticidad con el secret del webhook.
 *  - Cada envío queda registrado en WebhookDelivery (pendiente → entregado |
 *    fallido) con reintentos de backoff 1-2-4-8-16 min (máx 5 intentos).
 *
 * dispatchWebhooks NUNCA lanza: los webhooks son efectos secundarios y no
 * pueden romper la operación del ticket que los originó.
 *
 * (v5.0.1, RS-18) Defensa SSRF: assertPublicHttpUrl() rechaza URLs hacia
 * IPs privadas/reservadas (IPv4 10/8, 172.16/12, 192.168/16, 127/8,
 * 169.254/16, 0/8, 100.64/10 · IPv6 ::1, fc00::/7, fe80::/10, ::ffff:IPv4)
 * y hostnames internos (localhost, *.local, *.internal) o que resuelvan por
 * DNS a alguna IP privada. Se aplica en la ENTREGA (revalidación antes de
 * cada envío — el DNS puede cambiar tras el alta) y en el ping de prueba;
 * los fetch usan redirect:"error" para no seguir redirects hacia la red
 * interna.
 */
import { createHmac } from "node:crypto";
import { lookup } from "node:dns/promises";
import type { LookupAddress } from "node:dns";
import { db } from "@/lib/db";
import type { EventoTicket, EventoWebhook } from "@/lib/nexoti/automation/types";

/** Traduce el evento interno del motor a la taxonomía de webhooks. */
export function mapEventoWebhook(evento: EventoTicket): EventoWebhook {
  switch (evento) {
    case "ticket_creado":
      return "ticket.created";
    case "ticket_actualizado":
      return "ticket.updated";
    case "comentario_agregado":
      return "ticket.commented";
    case "sla_vencido":
      return "ticket.escalated";
  }
}

/** Parsea el JSON `events` del webhook (array de strings); corrupto = []. */
function parseEvents(raw: unknown): string[] {
  try {
    const parsed =
      typeof raw === "string" ? JSON.parse(raw) : raw;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((e): e is string => typeof e === "string");
  } catch {
    return [];
  }
}

/** Firma HMAC-SHA256 del body con el secret del webhook (hex). */
export function firmarWebhook(secret: string, body: string): string {
  return createHmac("sha256", secret).update(body, "utf8").digest("hex");
}

// ==================== (v5.0.1, RS-18) Guarda SSRF ====================

/** Resultado de la validación de URL pública (unión discriminada). */
export type AssertPublicUrlResult =
  | { ok: true; url: URL }
  | { ok: false; error: string };

/**
 * Parsea una IPv4 decimal punteada, incluidas las formas abreviadas de
 * inet_aton ("10.1" = 10.0.0.1, "1.2.3" = 1.2.0.3) que el resolvedor
 * también aceptaría. Devuelve los 4 octetos o null si no es IPv4.
 */
function parseIPv4(host: string): [number, number, number, number] | null {
  if (!/^(\d{1,3})(?:\.\d{1,3}){0,3}$/.test(host)) return null;
  const partes = host.split(".").map(Number);
  const ultima = partes.pop() as number;
  // Formas abreviadas de inet_aton: la última parte concentra los bytes
  // restantes (1 parte ≤ 2^32-1 · 2 partes ≤ 2^24-1 · 3 partes ≤ 2^16-1).
  const tope = [4294967295, 16777215, 65535, 255][partes.length] ?? 255;
  if (partes.some((p) => p > 255) || ultima > tope) return null;
  const bytes: [number, number, number, number] = [partes[0] ?? 0, partes[1] ?? 0, partes[2] ?? 0, 0];
  // Expande la última parte en los octetos que faltan, del final hacia atrás.
  let resto = ultima;
  for (let i = 3; i >= partes.length; i--) {
    bytes[i] = resto & 0xff;
    resto = Math.floor(resto / 256);
  }
  return bytes;
}

/**
 * Expande una IPv6 (con o sin "::", incluida la forma ::ffff:1.2.3.4) a sus
 * 16 bytes. Devuelve null si no es una IPv6 válida.
 */
function parseIPv6(host: string): Uint8Array | null {
  let h = host.toLowerCase();
  if (!h.includes(":")) return null;
  // Cola IPv4 punteada → convertir a los 2 grupos hex finales.
  const ultimoDosPuntos = h.lastIndexOf(":");
  const cola = h.slice(ultimoDosPuntos + 1);
  if (cola.includes(".")) {
    const v4 = parseIPv4(cola);
    if (!v4) return null;
    h =
      h.slice(0, ultimoDosPuntos + 1) +
      `${((v4[0] << 8) | v4[1]).toString(16)}:${((v4[2] << 8) | v4[3]).toString(16)}`;
  }
  const mitades = h.split("::");
  if (mitades.length > 2) return null;
  let grupos: number[];
  if (mitades.length === 2) {
    const izq = mitades[0] ? mitades[0].split(":") : [];
    const der = mitades[1] ? mitades[1].split(":") : [];
    const todas = [...izq, ...der];
    if (todas.some((g) => !/^[0-9a-f]{1,4}$/.test(g)) || todas.length > 7) return null;
    grupos = [
      ...izq.map((g) => Number.parseInt(g, 16)),
      ...new Array<number>(8 - todas.length).fill(0),
      ...der.map((g) => Number.parseInt(g, 16)),
    ];
  } else {
    const partes = h.split(":");
    if (partes.length !== 8 || partes.some((g) => !/^[0-9a-f]{1,4}$/.test(g))) return null;
    grupos = partes.map((g) => Number.parseInt(g, 16));
  }
  const bytes = new Uint8Array(16);
  grupos.forEach((g, i) => {
    bytes[i * 2] = g >> 8;
    bytes[i * 2 + 1] = g & 0xff;
  });
  return bytes;
}

/** ¿El host es una IP literal IPv4 (decimal, abreviada) o contiene ":" (IPv6)? */
function pareceIpLiteral(host: string): boolean {
  return /^[\d.]+$/.test(host) || host.includes(":");
}

/** ¿IPv4 privada/reservada/loopback? Solo hacen falta los 2 primeros octetos. */
function esIpv4Privada(a: number, b: number): boolean {
  if (a === 10) return true; // 10/8 — privada
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16/12 — privada
  if (a === 192 && b === 168) return true; // 192.168/16 — privada
  if (a === 127) return true; // 127/8 — loopback
  if (a === 169 && b === 254) return true; // 169.254/16 — link-local + metadata cloud
  if (a === 0) return true; // 0/8 — "esta red" (reservada)
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64/10 — CGNAT
  return false;
}

/** ¿Bytes de red privados/reservados? Cubre IPv6 y la IPv4 mapeada en IPv6. */
function esIpv6Privada(bytes: Uint8Array): boolean {
  // ::1 loopback y :: unspecified
  let todoCero = true;
  for (let i = 0; i < 15; i++) if (bytes[i] !== 0) { todoCero = false; break; }
  if (todoCero && (bytes[15] === 0 || bytes[15] === 1)) return true;
  // fc00::/7 — ULA
  if ((bytes[0] & 0xfe) === 0xfc) return true;
  // fe80::/10 — link-local
  if (bytes[0] === 0xfe && (bytes[1] & 0xc0) === 0x80) return true;
  // ::ffff:0:0/96 — IPv4 mapeada: aplica las reglas de IPv4 a los 4 bytes finales
  let mapeada = true;
  for (let i = 0; i < 10; i++) if (bytes[i] !== 0) { mapeada = false; break; }
  if (mapeada && bytes[10] === 0xff && bytes[11] === 0xff) {
    return esIpv4Privada(bytes[12], bytes[13]);
  }
  return false;
}

/** ¿La IP (texto v4 o v6) es privada/reservada/loopback? */
function esIpPrivada(ip: string): boolean {
  const v4 = parseIPv4(ip);
  if (v4) return esIpv4Privada(v4[0], v4[1]);
  const v6 = parseIPv6(ip);
  if (v6) return esIpv6Privada(v6);
  return true; // no parseable como IP: fail-closed
}

/**
 * lookup() con tope de tiempo (v5.0.1, RS-18): un resolvedor lento o caído no
 * debe colgar la petición que valida la URL. El timer se libera siempre y se
 * desancla del event loop (unref) para no retrasar el apagado del proceso.
 */
function lookupConTimeout(hostname: string, ms: number): Promise<LookupAddress[]> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Resolución DNS excedió ${ms} ms`)), ms);
    if (typeof timer === "object" && timer && "unref" in timer) timer.unref();
    lookup(hostname, { all: true }).then(
      (r) => { clearTimeout(timer); resolve(r); },
      (e) => { clearTimeout(timer); reject(e); }
    );
  });
}

/**
 * IPv4/IPv6/host privado o reservado → bloqueado (SSRF).
 *
 * Validación de una URL de webhook:
 *  1. Solo esquemas http/https.
 *  2. Host IP literal → se bloquean los rangos privados/reservados de IPv4
 *     (10/8, 172.16/12, 192.168/16, 127/8, 169.254/16, 0/8, 100.64/10) y de
 *     IPv6 (::1, fc00::/7, fe80::/10, :: y ::ffff:<ipv4-privado>).
 *  3. Hostname textual → se bloquean "localhost", "*.local", "*.internal".
 *  4. Resolución DNS (lookup {all:true}, tope 2.5 s): si ALGUNA de las IPs
 *     resultantes es privada → error. Es best-effort: si el nombre no resuelve
 *     ahora (o el resolvedor expira) no se rechaza (el DNS puede cambiar),
 *     PERO la entrega revalida antes de cada envío, así que una URL que
 *     apunte a la red interna no sale jamás.
 *
 * Nota: es async porque el paso 4 usa node:dns/promises.
 */
export async function assertPublicHttpUrl(raw: string): Promise<AssertPublicUrlResult> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, error: "URL no válida" };
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return { ok: false, error: "Solo se permiten URLs http:// o https://" };
  }
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!host) return { ok: false, error: "URL sin host" };

  // 2) IP literal (decimal punteada, abreviada o IPv6).
  if (pareceIpLiteral(host)) {
    if (esIpPrivada(host)) {
      return { ok: false, error: `IP de destino no permitida (privada/reservada): ${host}` };
    }
    return { ok: true, url };
  }

  // 3) Hostnames internos por nombre.
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  ) {
    return { ok: false, error: `Host no permitido (red interna): ${host}` };
  }

  // 4) Resolución DNS: TODAS las IPs deben ser públicas. Tope de 2.5 s para
  //    no colgar la petición (best-effort: si expira o falla, la
  //    revalidación de la entrega lo cubre).
  try {
    const direcciones = await lookupConTimeout(host, 2_500);
    for (const d of direcciones) {
      if (esIpPrivada(d.address)) {
        return { ok: false, error: `${host} resuelve a una IP privada (${d.address})` };
      }
    }
  } catch {
    // best-effort: si hoy no resuelve, la revalidación de la entrega lo cubre.
  }
  return { ok: true, url };
}

interface TicketPayload {
  code: string;
  title: string;
  status: string;
  priority: string;
  type: string;
  category: string | null;
  requesterName: string | null;
  requesterEmail: string | null;
  assigneeName: string | null;
  slaDueAt: string | null;
}

/** Recorta un texto a 300 caracteres para el responseSnippet. */
function snippet(texto: string): string {
  return texto.length > 300 ? texto.slice(0, 300) : texto;
}

/**
 * Envía UNA entrega (delivery) a su webhook: construye el payload, lo firma,
 * hace POST con timeout de 10 s y registra el resultado en la misma fila.
 * Nunca lanza: cualquier fallo queda como intento "fallido" en la BD.
 */
async function entregar(deliveryId: string): Promise<void> {
  try {
    const delivery = await db.webhookDelivery.findUnique({
      where: { id: deliveryId },
      include: { webhook: true },
    });
    if (!delivery) return;
    const webhook = delivery.webhook;

    // El webhook pudo desactivarse o borrarse entre la creación y el envío.
    if (!webhook || !webhook.enabled) {
      await db.webhookDelivery
        .update({
          where: { id: delivery.id },
          data: {
            status: "fallido",
            attempts: { increment: 1 },
            responseSnippet: "Webhook no disponible o desactivado",
          },
        })
        .catch(() => {});
      return;
    }

    // Payload: datos públicos del ticket, NUNCA ids de usuario.
    let ticket: TicketPayload | null = null;
    if (delivery.ticketCode) {
      const t = await db.ticket.findUnique({
        where: { code: delivery.ticketCode },
        include: {
          requester: { select: { name: true, email: true } },
          assignee: { select: { name: true } },
        },
      });
      if (t) {
        ticket = {
          code: t.code,
          title: t.title,
          status: t.status,
          priority: t.priority,
          type: t.type,
          category: t.category,
          requesterName: t.requester?.name ?? t.requesterName ?? null,
          requesterEmail: t.requester?.email ?? t.requesterEmail ?? null,
          assigneeName: t.assignee?.name ?? null,
          slaDueAt: t.slaDueAt ? t.slaDueAt.toISOString() : null,
        };
      }
    }

    const payload = {
      evento: delivery.evento,
      ocurridoEn: new Date().toISOString(),
      ticket,
    };
    const body = JSON.stringify(payload);
    const firma = firmarWebhook(webhook.secret, body);

    // (v5.0.1, RS-18) Revalidación SSRF justo antes de cada envío: el DNS pudo
    // cambiar desde el alta y la URL pudo editarse; nada sale hacia la red
    // interna. redirect:"error" impide seguir un 30x hacia una IP privada.
    const chequeo = await assertPublicHttpUrl(webhook.url);
    if (!chequeo.ok) {
      await db.webhookDelivery.update({
        where: { id: delivery.id },
        data: {
          status: "fallido",
          attempts: { increment: 1 },
          responseSnippet: snippet(`URL bloqueada por política SSRF: ${chequeo.error}`),
        },
      });
      return;
    }

    try {
      const res = await fetch(chequeo.url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Nexoti-Event": delivery.evento,
          "X-Nexoti-Delivery": delivery.id,
          "X-Nexoti-Signature": `sha256=${firma}`,
        },
        body,
        redirect: "error",
        signal: AbortSignal.timeout(10_000),
      });
      const texto = await res.text().catch(() => "");

      if (res.ok) {
        await db.webhookDelivery.update({
          where: { id: delivery.id },
          data: {
            status: "entregado",
            attempts: { increment: 1 },
            responseStatus: res.status,
            responseSnippet: snippet(texto) || null,
            deliveredAt: new Date(),
          },
        });
      } else {
        await db.webhookDelivery.update({
          where: { id: delivery.id },
          data: {
            status: "fallido",
            attempts: { increment: 1 },
            responseStatus: res.status,
            responseSnippet: snippet(`HTTP ${res.status}: ${texto}`),
          },
        });
      }
    } catch (err) {
      // Timeout, DNS, conexión rechazada... queda como intento fallido.
      await db.webhookDelivery.update({
        where: { id: delivery.id },
        data: {
          status: "fallido",
          attempts: { increment: 1 },
          responseStatus: null,
          responseSnippet: snippet(err instanceof Error ? err.message : String(err)),
        },
      });
    }
  } catch (err) {
    console.error("[webhooks] no se pudo procesar la entrega:", err);
  }
}

/**
 * Dispara los webhooks habilitados suscritos al evento: crea una entrega
 * "pendiente" por webhook y la envía fire-and-forget (sin await) para no
 * demorar la operación del ticket. NUNCA lanza.
 */
export async function dispatchWebhooks(evento: EventoWebhook, ticketId: string): Promise<void> {
  try {
    const ticket = await db.ticket.findUnique({
      where: { id: ticketId },
      select: { code: true },
    });
    if (!ticket) return; // sin ticket no hay payload que enviar

    const webhooks = await db.webhook.findMany({ where: { enabled: true } });
    const destino = webhooks.filter((w) => parseEvents(w.events).includes(evento));
    if (destino.length === 0) return;

    for (const webhook of destino) {
      try {
        const delivery = await db.webhookDelivery.create({
          data: {
            webhookId: webhook.id,
            evento,
            ticketCode: ticket.code,
            status: "pendiente",
          },
        });
        // Fire-and-forget: el POST nunca debe bloquear ni romper el flujo.
        void entregar(delivery.id).catch(() => {});
      } catch (err) {
        console.error("[webhooks] no se pudo crear la entrega:", err);
      }
    }
  } catch (err) {
    console.error("[webhooks] dispatchWebhooks:", err);
  }
}

/**
 * Reintenta entregas pendientes/fallidas con backoff exponencial
 * [1,2,4,8,16] min según el número de intentos acumulados (máx 5).
 *
 * Nota de diseño: WebhookDelivery no tiene columna updatedAt, así que la
 * ventana de backoff se ancla en createdAt (elegible si
 * now >= createdAt + backoff[attempts]); como cada corrida incrementa
 * attempts, el espaciado efectivo entre reintentos se conserva.
 *
 * Procesa máx 20 entregas por corrida, en serie, cada una aislada en
 * try/catch. Devuelve los conteos para el trabajo programado (T809).
 */
export async function deliverPendingWebhooks(): Promise<{
  reintentados: number;
  entregados: number;
  fallidos: number;
}> {
  const BACKOFF_MINUTOS = [1, 2, 4, 8, 16];
  const MAX_INTENTOS = 5;
  const MAX_POR_CORRIDA = 20;

  let reintentados = 0;
  let entregados = 0;
  let fallidos = 0;

  try {
    const ahora = Date.now();
    const candidatos = await db.webhookDelivery.findMany({
      where: {
        status: { in: ["pendiente", "fallido"] },
        attempts: { lt: MAX_INTENTOS },
      },
      orderBy: { createdAt: "asc" },
      take: 100, // se filtra por backoff y se topa en 20 procesadas
    });

    for (const d of candidatos) {
      if (reintentados >= MAX_POR_CORRIDA) break;

      const backoffIdx = Math.min(Math.max(d.attempts, 0), BACKOFF_MINUTOS.length - 1);
      const backoffMs = (d.attempts <= 0 ? 0 : BACKOFF_MINUTOS[backoffIdx]) * 60_000;
      if (ahora < d.createdAt.getTime() + backoffMs) continue; // aún en ventana de espera

      reintentados++;
      try {
        await entregar(d.id);
        const despues = await db.webhookDelivery.findUnique({
          where: { id: d.id },
          select: { status: true },
        });
        if (despues?.status === "entregado") entregados++;
        else fallidos++;
      } catch (err) {
        fallidos++;
        console.error("[webhooks] reintento falló:", err);
      }
    }
  } catch (err) {
    console.error("[webhooks] deliverPendingWebhooks:", err);
  }

  return { reintentados, entregados, fallidos };
}

/**
 * (RF-137) Envía un payload de prueba al webhook: { evento: "test", ticket: null },
 * firmado igual que una entrega real, con AWAIT (el admin espera el resultado
 * en pantalla). Crea la WebhookDelivery con evento "test" para dejar huella.
 *
 * Devuelve { ok, status, snippet, firma } para mostrar en la UI — el estado
 * HTTP de la llamada externa NO se propaga como error de la API: un destino
 * que rechaza el ping es un resultado válido del test, no un fallo de la ruta.
 */
export async function enviarPruebaWebhook(
  webhookId: string
): Promise<{ ok: boolean; status: number | null; snippet: string | null; firma: string }> {
  const webhook = await db.webhook.findUnique({ where: { id: webhookId } });
  if (!webhook) throw new Error("Webhook no encontrado");

  const payload = {
    evento: "test",
    ocurridoEn: new Date().toISOString(),
    ticket: null,
  };
  const body = JSON.stringify(payload);
  const firma = firmarWebhook(webhook.secret, body);

  const delivery = await db.webhookDelivery.create({
    data: { webhookId: webhook.id, evento: "test", status: "pendiente" },
  });

  // (v5.0.1, RS-18) El ping de prueba también pasa la guarda SSRF: es la
  // primera entrega real y evita que el admin sondee la red interna desde
  // el botón "Probar".
  const chequeo = await assertPublicHttpUrl(webhook.url);
  if (!chequeo.ok) {
    const motivo = `URL bloqueada por política SSRF: ${chequeo.error}`;
    await db.webhookDelivery.update({
      where: { id: delivery.id },
      data: { status: "fallido", attempts: { increment: 1 }, responseSnippet: snippet(motivo) },
    });
    return { ok: false, status: null, snippet: snippet(motivo), firma };
  }

  try {
    const res = await fetch(chequeo.url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Nexoti-Event": "test",
        "X-Nexoti-Delivery": delivery.id,
        "X-Nexoti-Signature": `sha256=${firma}`,
      },
      body,
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
    });
    const texto = await res.text().catch(() => "");
    const exito = res.ok;

    await db.webhookDelivery.update({
      where: { id: delivery.id },
      data: {
        status: exito ? "entregado" : "fallido",
        attempts: { increment: 1 },
        responseStatus: res.status,
        responseSnippet: snippet(exito ? texto : `HTTP ${res.status}: ${texto}`) || null,
        ...(exito ? { deliveredAt: new Date() } : {}),
      },
    });

    return {
      ok: exito,
      status: res.status,
      snippet: snippet(texto) || null,
      firma,
    };
  } catch (err) {
    const mensaje = err instanceof Error ? err.message : String(err);
    await db.webhookDelivery.update({
      where: { id: delivery.id },
      data: {
        status: "fallido",
        attempts: { increment: 1 },
        responseStatus: null,
        responseSnippet: snippet(mensaje),
      },
    });
    return { ok: false, status: null, snippet: snippet(mensaje), firma };
  }
}
