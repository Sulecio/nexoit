// Nexo TI — Salida a Internet del servidor · POST /api/diagnostics/internet
// v4.4.3 (T214, RF-102): rediseño multi-proveedor POR FASES.
//
// QUÉ MIDE: el enlace de SALIDA A INTERNET del propio servidor (la velocidad
// contratada del proveedor del sitio donde vive Nexo TI) — no la ruta del
// navegador. Es la medición PRINCIPAL del panel Velocidad.
//
// SERVIDORES DE PRUEBA CON RESPALDO AUTOMÁTICO (si Cloudflare falla o está
// filtrado, se intenta el siguiente):
//   1. Cloudflare   — speed.cloudflare.com (__down/__up)
//   2. Ookla        — servidor más cercano de speedtest.net (lista pública
//                     /api/js/servers; descarga random4000x4000.jpg, subida
//                     upload.php, latencia latency.txt)
//   3. OVH          — proof.ovh.net/files/100Mb.dat
//   4. Hetzner      — nbg1-speed.hetzner.com/100MB.bin
//
// FASES (la UI las orquesta en secuencia; cada petición es corta):
//   {phase:"probe"}                  → elige el primer servidor que responda
//   {phase:"latency", provider}      → 6 sondas: RTT mínimo + jitter
//   {phase:"download", provider}     → 2 intentos lecturados a 25 MB, el mejor
//   {phase:"upload"}                 → POST 8 MB (Cloudflare → Ookla; reintento
//                                      de 2 MB en enlaces lentos)
//
// Seguridad (anti-SSRF): las URLs NUNCA vienen del cliente; el parámetro
// `provider` solo elige dentro del registro fijo de esta ruta.
//
// Errores tipificados (siempre HTTP 200 con ok:false, nunca 500): sin_salida /
// bloqueado / timeout / no_disponible. Guard idéntico: solo personal TI.
import { randomBytes } from "node:crypto";
import { NextRequest } from "next/server";
import { z } from "zod";
import { ok, bad, forbidden, serverError } from "@/lib/nexoti/server";
import { getSessionFromRequest, unauthorized } from "@/lib/nexoti/auth";
import { logAudit } from "@/lib/nexoti/audit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// ---------------------------------------------------------------------------
// Presupuestos de tiempo POR FASE (la UI orquesta la secuencia)
// ---------------------------------------------------------------------------
const PROBE_TIMEOUT_MS = 4_000; // por proveedor al elegir servidor
const SERVER_LIST_TIMEOUT_MS = 4_000; // lista de servidores Ookla
const LATENCY_PROBES = 6;
const LATENCY_TIMEOUT_MS = 3_000; // por sonda
const DOWN_ATTEMPTS = 2;
const DOWN_TIMEOUT_MS = 8_000; // por intento (lectura cortada por tiempo)
const DOWN_BYTES = 25_000_000; // 25 MB pedidos a Cloudflare
const DOWN_MIN_PARTIAL = 1_000_000; // 1 MB mínimo para validar un intento
const UP_BYTES = 8_000_000; // 8 MB por intento de subida
const UP_TIMEOUT_MS = 10_000;
const UP_RETRY_BYTES = 2_000_000; // reintento en enlaces lentos
const UP_RETRY_TIMEOUT_MS = 6_000;

// ---------------------------------------------------------------------------
// Registro de proveedores (defensa SSRF: SOLO estas URLs, jamás del cliente)
// ---------------------------------------------------------------------------
type ProviderKey = "cloudflare" | "ookla" | "ovh" | "hetzner";
const PROVIDER_KEYS: ProviderKey[] = ["cloudflare", "ookla", "ovh", "hetzner"];

interface ProviderDef {
  key: ProviderKey;
  label: string;
  host: string;
  /** Descarga grande con cache-buster. */
  downUrl: () => string;
  /** Sonda mínima (respuesta diminuta completa); si no existe, se cancela el cuerpo de downUrl tras los encabezados. */
  tinyUrl?: () => string;
}

const bust = () => Math.random().toString(36).slice(2);

const STATIC_PROVIDERS: ProviderDef[] = [
  {
    key: "cloudflare",
    label: "Cloudflare",
    host: "speed.cloudflare.com",
    downUrl: () => `https://speed.cloudflare.com/__down?bytes=${DOWN_BYTES}&r=${bust()}`,
    tinyUrl: () => `https://speed.cloudflare.com/__down?bytes=1200&r=${bust()}`,
  },
  {
    key: "ovh",
    label: "OVH",
    host: "proof.ovh.net",
    downUrl: () => `https://proof.ovh.net/files/100Mb.dat?r=${bust()}`,
  },
  {
    key: "hetzner",
    label: "Hetzner",
    host: "nbg1-speed.hetzner.com",
    downUrl: () => `https://nbg1-speed.hetzner.com/100MB.bin?r=${bust()}`,
  },
];

// ---------- Ookla (speedtest.net): servidor más cercano por lista pública ----
interface OoklaServer {
  base: string; // p. ej. http://servidor:8080/speedtest/
  upUrl: string; // …/upload.php?cors=true
  label: string;
}
let ooklaCache: OoklaServer | null = null;
let ooklaCacheAt = 0;
const OOKLA_TTL_MS = 10 * 60 * 1000;

async function resolveOokla(): Promise<OoklaServer> {
  if (ooklaCache && Date.now() - ooklaCacheAt < OOKLA_TTL_MS) return ooklaCache;
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), SERVER_LIST_TIMEOUT_MS);
  try {
    const res = await fetch("https://www.speedtest.net/api/js/servers?engine=js&limit=10", {
      signal: ac.signal,
      cache: "no-store",
      headers: {
        "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) NexoTI-diagnostico/4.4",
        Accept: "application/json",
      },
    });
    if (!res.ok) throw new Error(`http:${res.status}`);
    const list = (await res.json()) as Array<{ url?: string; sponsor?: string; name?: string }>;
    const first = list.find((s) => typeof s.url === "string" && s.url.includes("://"));
    if (!first?.url) throw new Error("sin_servidores");
    const url = first.url;
    const base = url.slice(0, url.lastIndexOf("/") + 1);
    ooklaCache = {
      base,
      upUrl: `${url}${url.includes("?") ? "&" : "?"}cors=true`,
      label: `Ookla · ${first.sponsor ?? first.name ?? "servidor más cercano"}`,
    };
    ooklaCacheAt = Date.now();
    return ooklaCache;
  } finally {
    clearTimeout(timer);
  }
}

/** Resuelve la definición de un proveedor (Ookla es dinámico). */
async function providerFor(key: ProviderKey): Promise<ProviderDef> {
  if (key === "ookla") {
    const s = await resolveOokla();
    let host = s.base;
    try {
      host = new URL(s.base).host;
    } catch {
      /* se conserva la base como etiqueta */
    }
    return {
      key: "ookla",
      label: s.label,
      host,
      downUrl: () => `${s.base}random4000x4000.jpg?cors=true&X-Net-Cache-Control=no-cache&r=${bust()}`,
      tinyUrl: () => `${s.base}latency.txt?r=${bust()}`,
    };
  }
  const def = STATIC_PROVIDERS.find((p) => p.key === key);
  if (!def) throw new Error("proveedor_desconocido");
  return def;
}

// ---------------------------------------------------------------------------
// Medidores de bajo nivel
// ---------------------------------------------------------------------------
/** Sonda de un URL: TTFB + estado HTTP. `tiny` = respuesta diminuta que se lee completa. */
async function probeOnce(
  url: string,
  tiny: boolean,
  timeoutMs: number,
): Promise<{ httpOk: boolean; status: number; ttfbMs: number }> {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const t0 = performance.now();
    const res = await fetch(url, { signal: ac.signal, cache: "no-store" });
    const ttfbMs = performance.now() - t0;
    if (tiny) {
      await res.arrayBuffer(); // respuesta mínima: se consume completa
    } else {
      try {
        await res.body?.cancel(); // archivo grande: solo se quería el TTFB
      } catch {
        /* cancelar un cuerpo ya cerrado no es un error */
      }
    }
    return { httpOk: res.ok, status: res.status, ttfbMs };
  } finally {
    clearTimeout(timer);
  }
}

/** Descarga contando los bytes REALES del cuerpo (lectura de flujo). */
async function downloadOnce(
  url: string,
  timeoutMs: number,
): Promise<{ httpOk: boolean; status: number; bytes: number; ms: number }> {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const t0 = performance.now();
    const res = await fetch(url, { signal: ac.signal, cache: "no-store" });
    if (!res.ok) {
      try {
        await res.body?.cancel();
      } catch {
        /* ignorar */
      }
      return { httpOk: false, status: res.status, bytes: 0, ms: performance.now() - t0 };
    }
    let bytes = 0;
    if (res.body) {
      const reader = res.body.getReader();
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          bytes += value?.byteLength ?? 0;
        }
      } catch {
        // Abort a mitad de flujo: se conservan los bytes contados hasta ahora
      }
    } else {
      bytes = (await res.arrayBuffer()).byteLength;
    }
    return { httpOk: true, status: res.status, bytes, ms: performance.now() - t0 };
  } finally {
    clearTimeout(timer);
  }
}

// Buffers de subida reutilizados (aleatorios => no comprimibles por proxies)
const upBuffers = new Map<number, Buffer>();
function upPayload(size: number): Buffer {
  let b = upBuffers.get(size);
  if (!b) {
    b = randomBytes(size);
    upBuffers.set(size, b);
  }
  return b;
}

/** Sube `bytes` aleatorios por POST y mide el tiempo hasta la respuesta. */
async function uploadOnce(
  url: string,
  bytes: number,
  timeoutMs: number,
): Promise<{ httpOk: boolean; status: number; ms: number }> {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const t0 = performance.now();
    const res = await fetch(`${url}${url.includes("?") ? "&" : "?"}r=${bust()}`, {
      method: "POST",
      signal: ac.signal,
      cache: "no-store",
      headers: { "Content-Type": "application/octet-stream" },
      // v4.7 (F-001): el Buffer de Node (Uint8Array<ArrayBufferLike>) no calza
      // con BodyInit del DOM (ArrayBufferView<ArrayBuffer>); es el mismo
      // payload en runtime — solo ajuste de tipos.
      body: upPayload(bytes) as BodyInit,
    });
    try {
      await res.body?.cancel();
    } catch {
      /* ignorar */
    }
    return { httpOk: res.ok, status: res.status, ms: performance.now() - t0 };
  } finally {
    clearTimeout(timer);
  }
}

// ---------------------------------------------------------------------------
// Fases
// ---------------------------------------------------------------------------
interface SessionLike {
  name: string;
  role: string;
}

/** Fase 1 — probe: elige el primer servidor de prueba que responda. */
async function phaseProbe() {
  const failed: Array<{ key: string; reason: string }> = [];
  let sawHttpResponse = false;
  for (const key of PROVIDER_KEYS) {
    let def: ProviderDef;
    try {
      def = await providerFor(key);
    } catch (e) {
      failed.push({ key, reason: e instanceof Error ? e.message : "error" });
      continue;
    }
    const hasTiny = Boolean(def.tinyUrl);
    try {
      const p = await probeOnce(def.tinyUrl?.() ?? def.downUrl(), hasTiny, PROBE_TIMEOUT_MS);
      if (p.httpOk) {
        return ok({
          ok: true,
          provider: { key: def.key, label: def.label, host: def.host },
          rttMs: Math.round(p.ttfbMs),
          failed,
        });
      }
      sawHttpResponse = true;
      failed.push({ key, reason: `http:${p.status}` });
    } catch {
      failed.push({ key, reason: "sin_respuesta" });
    }
  }
  const error = sawHttpResponse ? "bloqueado" : "sin_salida";
  return ok({
    ok: false,
    error,
    failed,
    hint:
      error === "bloqueado"
        ? "El servidor alcanza la red pero TODOS los servidores de prueba rechazaron la petición (¿salida a Internet filtrada por proxy o firewall?)."
        : "El servidor no pudo alcanzar ningún servidor de prueba (¿salida a Internet bloqueada o DNS caído? Si es el anfitrión de Docker, ejecuta: sudo bash fix-docker-dns.sh).",
  });
}

/** Fase 2 — latency: RTT mínimo y jitter contra el servidor elegido. */
async function phaseLatency(key: ProviderKey) {
  let def: ProviderDef;
  try {
    def = await providerFor(key);
  } catch {
    return ok({ ok: false, error: "sin_salida", hint: "El servidor de prueba dejó de estar disponible." });
  }
  const hasTiny = Boolean(def.tinyUrl);
  const rtts: number[] = [];
  for (let i = 0; i < LATENCY_PROBES; i++) {
    try {
      const p = await probeOnce(def.tinyUrl?.() ?? def.downUrl(), hasTiny, LATENCY_TIMEOUT_MS);
      if (!p.httpOk) break;
      rtts.push(p.ttfbMs);
    } catch {
      break;
    }
  }
  if (rtts.length < 3) {
    return ok({
      ok: false,
      error: "bloqueado",
      hint: "El servidor de prueba dejó de responder durante las sondas de latencia.",
    });
  }
  const rtt = Math.min(...rtts);
  let jitterSum = 0;
  for (let i = 1; i < rtts.length; i++) jitterSum += Math.abs(rtts[i]! - rtts[i - 1]!);
  const jitter = jitterSum / (rtts.length - 1);
  return ok({
    ok: true,
    rttMs: Math.round(rtt),
    jitterMs: Math.round(jitter * 10) / 10,
    samples: rtts.length,
  });
}

/** Fase 3 — download: 2 intentos lecturados, se reporta el mejor. */
async function phaseDownload(session: SessionLike, key: ProviderKey) {
  let def: ProviderDef;
  try {
    def = await providerFor(key);
  } catch {
    return ok({ ok: false, error: "sin_salida", hint: "El servidor de prueba dejó de estar disponible." });
  }
  interface Attempt {
    bytes: number;
    ms: number;
    mbps: number;
  }
  const attempts: Attempt[] = [];
  let netFail = false;
  let blockedStatus: number | null = null;
  for (let i = 0; i < DOWN_ATTEMPTS; i++) {
    try {
      const r = await downloadOnce(def.downUrl(), DOWN_TIMEOUT_MS);
      if (!r.httpOk) {
        blockedStatus = r.status;
        break;
      }
      if (r.bytes >= DOWN_MIN_PARTIAL) {
        attempts.push({ bytes: r.bytes, ms: r.ms, mbps: (r.bytes * 8) / (r.ms / 1000) / 1e6 });
      }
    } catch {
      netFail = true; // red cortada a mitad: se prueba el siguiente intento
    }
  }
  if (blockedStatus !== null) {
    return ok({
      ok: false,
      error: "bloqueado",
      hint: `El servidor de prueba (${def.label}) respondió HTTP ${blockedStatus} sin datos (¿salida filtrada o IP bloqueada por el destino?).`,
    });
  }
  const best = attempts.reduce<Attempt | null>((b, a) => (!b || a.mbps > b.mbps ? a : b), null);
  if (!best) {
    return ok({
      ok: false,
      error: netFail ? "sin_salida" : "timeout",
      hint: netFail
        ? "La conexión con el servidor de prueba se cortó durante la descarga."
        : `La descarga no reunió ${DOWN_MIN_PARTIAL / 1e6} MB en ${DOWN_ATTEMPTS} intentos de ${DOWN_TIMEOUT_MS / 1000} s (enlace extremadamente lento o degradado).`,
    });
  }
  logAudit({
    user: session.name,
    role: session.role,
    action: "diagnóstico",
    entity: "herramienta:salida-internet",
    entityId: def.host,
    details: `Salida a Internet · bajada ${best.mbps.toFixed(1)} Mbps vía ${def.label} (${(best.bytes / 1e6).toFixed(1)} MB)`,
  });
  return ok({
    ok: true,
    mbps: Math.round(best.mbps * 10) / 10,
    bytes: best.bytes,
    ms: Math.round(best.ms),
    provider: def.label,
  });
}

/** Fase 4 — upload: POST de 8 MB (Cloudflare → Ookla), reintento de 2 MB si es lento. */
async function phaseUpload(session: SessionLike) {
  // Destinos de subida en orden de preferencia (Cloudflare es el único gran
  // endpoint abierto que acepta POST arbitrarios; Ookla como respaldo).
  const targets: Array<{ label: string; url: string }> = [
    { label: "Cloudflare (speed.cloudflare.com)", url: "https://speed.cloudflare.com/__up" },
  ];
  try {
    const s = await resolveOokla();
    targets.push({ label: s.label, url: s.upUrl });
  } catch {
    /* sin lista Ookla: queda Cloudflare */
  }

  let lastTimeout = false;
  for (const target of targets) {
    // Intento principal: 8 MB
    try {
      const r = await uploadOnce(target.url, UP_BYTES, UP_TIMEOUT_MS);
      if (r.httpOk) {
        const mbps = (UP_BYTES * 8) / (r.ms / 1000) / 1e6;
        logAudit({
          user: session.name,
          role: session.role,
          action: "diagnóstico",
          entity: "herramienta:salida-internet",
          entityId: "subida",
          details: `Salida a Internet · subida ${mbps.toFixed(1)} Mbps vía ${target.label} (${(UP_BYTES / 1e6).toFixed(0)} MB)`,
        });
        return ok({ ok: true, mbps: Math.round(mbps * 10) / 10, bytes: UP_BYTES, ms: Math.round(r.ms), target: target.label });
      }
      // HTTP rechazado (bloqueado): se prueba el SIGUIENTE destino
      lastTimeout = false;
      continue;
    } catch {
      // Timeout (enlace lento) o corte de red: reintento ligero en el MISMO destino
      lastTimeout = true;
      try {
        const r2 = await uploadOnce(target.url, UP_RETRY_BYTES, UP_RETRY_TIMEOUT_MS);
        if (r2.httpOk) {
          const mbps = (UP_RETRY_BYTES * 8) / (r2.ms / 1000) / 1e6;
          logAudit({
            user: session.name,
            role: session.role,
            action: "diagnóstico",
            entity: "herramienta:salida-internet",
            entityId: "subida",
            details: `Salida a Internet · subida ${mbps.toFixed(1)} Mbps vía ${target.label} (${(UP_RETRY_BYTES / 1e6).toFixed(0)} MB, bloque corto)`,
          });
          return ok({
            ok: true,
            mbps: Math.round(mbps * 10) / 10,
            bytes: UP_RETRY_BYTES,
            ms: Math.round(r2.ms),
            target: target.label,
            shortBlock: true,
          });
        }
        lastTimeout = false;
        continue;
      } catch {
        lastTimeout = true;
        continue;
      }
    }
  }
  return ok({
    ok: false,
    error: lastTimeout ? "timeout" : "no_disponible",
    hint: lastTimeout
      ? `La subida de ${UP_RETRY_BYTES / 1e6} MB no completó en ${UP_RETRY_TIMEOUT_MS / 1000} s (enlace de subida extremadamente lento o saturado).`
      : "Ningún servidor de prueba aceptó la subida (Cloudflare y Ookla la rechazaron: ¿salida filtrada por proxy o firewall?).",
  });
}

// ---------------------------------------------------------------------------
// Enrutador de fases
// ---------------------------------------------------------------------------
const BodySchema = z.object({
  phase: z.enum(["probe", "latency", "download", "upload"]),
  provider: z.enum(["cloudflare", "ookla", "ovh", "hetzner"]).optional(),
});

export async function POST(req: NextRequest) {
  try {
    // Guard idéntico al de /api/diagnostics/speed: personal TI solamente
    const session = getSessionFromRequest(req);
    if (!session) return unauthorized();
    if (session.role === "solicitante") return forbidden("Medición exclusiva del personal de TI");

    const parsed = BodySchema.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) return bad("Fase de medición no válida");
    const { phase, provider } = parsed.data;
    if ((phase === "latency" || phase === "download") && !provider) {
      return bad("Falta el proveedor elegido en la fase probe");
    }

    switch (phase) {
      case "probe":
        return await phaseProbe();
      case "latency":
        return await phaseLatency(provider!);
      case "download":
        return await phaseDownload(session, provider!);
      case "upload":
        return await phaseUpload(session);
    }
  } catch (e) {
    return serverError(e);
  }
}
