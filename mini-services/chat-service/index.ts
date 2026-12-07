/**
 * ============================================================
 * Nexo TI — chat-service · Chat interno en tiempo real (v3.0, RF-63)
 * Plan maestro: download/NEXOTI-PLAN-CHAT.md (§2, §5, §8) — fase F1
 * ============================================================
 *
 * - socket.io en el PUERTO FIJO 3003 con path: "/" OBLIGATORIO: el gateway
 *   Caddy demultiplexa por ?XTransformPort=3003 y reenvía la petición tal
 *   cual (igual que el demo examples/websocket/server.ts). El frontend
 *   SIEMPRE conecta con io("/?XTransformPort=3003", {...}) — jamás una URL
 *   absoluta con puerto (plan §2.3).
 * - Handshake autenticado: auth.token = token de sesión HMAC de la app
 *   (mismo secreto db/security/session-secret). Se revalida en CADA
 *   (re)conexión (plan §2.4); sin token válido → error "no_autenticado".
 * - Persistencia DIRECTA a la misma SQLite vía Prisma (WAL), rooms
 *   channel:{id} y user:{id} (plan §2.2, §5.2).
 * - Estado volátil en memoria: presencia, typing (8 s), rate-limit.
 *
 * Eventos (catálogo §5.2, F1):
 *   C→S: channel:join, channel:leave, message:send, message:read,
 *        typing:start, typing:stop, presence:sync
 *   S→C: message:new, typing, presence:list, presence:update, notify
 */
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
} from "node:fs";
import path from "node:path";
import { Server } from "socket.io";
import type { Prisma } from "./generated/client";
import { db, initDb } from "./lib/db";
import { resolveProjectRoot, verifySessionToken, diagnoseSessionToken, secretReadable } from "./lib/auth";
import {
  ALLOWED_CLIENT_EVENTS,
  CUID_RE,
  MAX_ATTACHMENTS_PER_MESSAGE,
  STAGING_RE,
  SlidingWindowLimiter,
  newCuid,
  sanitizeBody,
} from "./lib/validate";
import * as presence from "./lib/presence";
import { maybeNexobotTurn, ensureNexobotUser, nexobotActive } from "./lib/nexobot";

// ---------- Configuración ----------

const PORT = 3003; // fijo (tabla de puertos de mini-servicios, plan §2.2)
const HOST = "127.0.0.1"; // bind local: el único borde público es el gateway (plan §9.3)
const ROOT = resolveProjectRoot();
/** Motor de datos activo (para /health y el arranque, v4.4.4). */
const ENGINE = /^(mysql|mariadb):\/\//i.test(process.env.DATABASE_URL ?? "") ? "MariaDB/MySQL" : "SQLite";
const UPLOADS_ROOT = ROOT ? path.join(ROOT, "db", "uploads", "chat") : null;
const TMP_DIR = UPLOADS_ROOT ? path.join(UPLOADS_ROOT, "tmp") : null;

/** Rate-limit de mensajes: 30/min por usuario (configurable, plan §5.5). */
const RATE_LIMIT_MAX = Number(process.env.CHAT_RATE_LIMIT_MAX ?? 30);
const RATE_LIMIT_WINDOW_MS = 60_000;
/** Máximo de sockets simultáneos por usuario (5 pestañas, plan §8.8). */
const MAX_SOCKETS_PER_USER = 5;
/** Límite de channel:join por socket (10 / 10 s, plan §5.5). */
const JOIN_LIMIT_MAX = 10;
const JOIN_LIMIT_WINDOW_MS = 10_000;
/** TTL de la caché de membresía para eventos ligeros (plan §5.3). */
const MEMBER_CACHE_TTL_MS = 30_000;
/** Antigüedad máxima de un archivo en staging antes de purgarse (plan §3.4). */
const STAGING_MAX_AGE_MS = 24 * 60 * 60 * 1000;

const log = (...args: unknown[]) => console.log(`[chat-service ${new Date().toISOString()}]`, ...args);

// ---------- Tipos ----------

interface SocketUser {
  id: string;
  name: string;
  username: string | null;
  email: string;
  role: string;
  isRoot: boolean;
  mustChangePassword: boolean;
}

declare module "socket.io" {
  interface SocketData {
    user: SocketUser;
    /** throttle de typing:start por canal (1 señal / 2 s, plan §5.5). */
    typingLast?: Map<string, number>;
    /** ventana de channel:join (anti-escaneo de canales). */
    joinHits?: number[];
  }
}

const MESSAGE_INCLUDE = {
  user: { select: { id: true, name: true, username: true } },
  attachments: { select: { id: true, filename: true, mimeType: true, sizeBytes: true } },
} satisfies Prisma.ChatMessageInclude;

type MensajePoblado = Prisma.ChatMessageGetPayload<{ include: typeof MESSAGE_INCLUDE }>;

/** Metadatos sidecar de un adjunto en staging (contrato con POST /api/chat/upload). */
interface StagingMeta {
  stagingId: string;
  filename: string;
  ext: string; // extensión canónica con punto: ".png"
  mimeType: string;
  sizeBytes: number;
  checksum: string; // sha256 hex
  uploadedById: string;
  uploadedAt: string; // ISO
}

interface AdjuntoMaterializado {
  filename: string;
  mimeType: string;
  sizeBytes: number;
  checksum: string;
  storagePath: string; // relativa a db/uploads/chat/ (JAMÁS con "..")
  finalAbsPath: string; // absoluta, para rollback si la transacción falla
}

// ---------- Utilidades ----------

/** Payload público de un mensaje (mismo shape en socket y REST). */
function shapeMessage(m: MensajePoblado) {
  return {
    id: m.id,
    channelId: m.channelId,
    author: m.user ? { id: m.user.id, name: m.user.name, username: m.user.username } : null,
    body: m.deletedAt ? "" : m.body, // soft-delete: la UI decide cómo mostrarlo
    createdAt: m.createdAt.toISOString(),
    editedAt: m.editedAt?.toISOString() ?? null,
    deletedAt: m.deletedAt?.toISOString() ?? null,
    deleted: !!m.deletedAt,
    clientRef: m.clientRef,
    seq: m.seq,
    isAi: (m as { isAi?: boolean }).isAi === true, // v5.0: badge «IA» (RF-179)
    attachments: m.attachments.map((a) => ({
      id: a.id,
      filename: a.filename,
      mimeType: a.mimeType,
      sizeBytes: a.sizeBytes,
    })),
  };
}

/** Caché de membresía (30 s) para eventos ligeros como typing (plan §5.3). */
const memberCache = new Map<string, { value: boolean; at: number }>();

async function isMemberCached(userId: string, channelId: string): Promise<boolean> {
  const key = `${channelId}:${userId}`;
  const hit = memberCache.get(key);
  if (hit && Date.now() - hit.at < MEMBER_CACHE_TTL_MS) return hit.value;
  const member = await db.chatMember.findUnique({
    where: { channelId_userId: { channelId, userId } },
    select: { id: true },
  });
  const value = !!member;
  memberCache.set(key, { value, at: Date.now() });
  return value;
}

/**
 * Materializa los adjuntos en staging: valida el sidecar, verifica el checksum
 * sha256 del archivo (detecta corrupción/tamper entre upload y envío, plan
 * §3.4) y MUEVE el archivo a su ruta final mensual db/uploads/chat/YYYY-MM/.
 * El nombre en disco lo genera el servidor (path traversal imposible).
 */
function materializeStaging(
  stagingIds: string[],
  userId: string
): { ok: true; items: AdjuntoMaterializado[] } | { ok: false; error: string } {
  const items: AdjuntoMaterializado[] = [];
  if (stagingIds.length === 0) return { ok: true, items };
  if (!TMP_DIR || !UPLOADS_ROOT) return { ok: false, error: "almacenamiento_no_disponible" };

  for (const stagingId of stagingIds) {
    // 1. sidecar con los metadatos
    let meta: StagingMeta;
    try {
      meta = JSON.parse(readFileSync(path.join(TMP_DIR, `${stagingId}.json`), "utf8")) as StagingMeta;
    } catch {
      return { ok: false, error: "adjunto_invalido" }; // staging inexistente o ya consumido
    }
    // 2. solo el autor del upload puede enlazar el archivo (no expropies adjuntos ajenos)
    if (meta.uploadedById !== userId) return { ok: false, error: "adjunto_invalido" };
    // 3. el archivo físico sigue en staging
    const stagedPath = path.join(TMP_DIR, `${stagingId}${meta.ext ?? ""}`);
    if (!existsSync(stagedPath)) return { ok: false, error: "adjunto_invalido" };

    // 4. integridad: sha256 + tamaño contra el sidecar
    const bytes = readFileSync(stagedPath);
    const checksum = createHash("sha256").update(bytes).digest("hex");
    if (checksum !== meta.checksum || bytes.length !== meta.sizeBytes) {
      return { ok: false, error: "adjunto_corrupto" };
    }

    // 5. destino final mensual con nombre de servidor (plan §3.4)
    const month = new Date().toISOString().slice(0, 7); // YYYY-MM
    const diskName = `${newCuid()}${meta.ext ?? ""}`;
    const finalRel = path.posix.join(month, diskName);
    const finalAbs = path.resolve(UPLOADS_ROOT, finalRel);
    // belts-and-suspenders: la ruta final nunca puede escapar de la raíz
    if (!finalAbs.startsWith(UPLOADS_ROOT + path.sep)) return { ok: false, error: "adjunto_invalido" };

    mkdirSync(path.dirname(finalAbs), { recursive: true });
    renameSync(stagedPath, finalAbs); // mismo filesystem: atómico
    items.push({
      filename: meta.filename,
      mimeType: meta.mimeType,
      sizeBytes: meta.sizeBytes,
      checksum: meta.checksum,
      storagePath: finalRel,
      finalAbsPath: finalAbs,
    });
  }
  return { ok: true, items };
}

/** Elimina archivos ya movidos si la transacción de BD falla (rollback de disco). */
function rollbackAdjuntos(items: AdjuntoMaterializado[]): void {
  for (const item of items) {
    try {
      rmSync(item.finalAbsPath, { force: true });
    } catch {
      /* best-effort */
    }
  }
}

/** Purga de staging: archivos sin enlazar con más de 24 h (plan §3.4). */
function purgeStaging(): void {
  if (!TMP_DIR) return;
  try {
    const now = Date.now();
    for (const entry of readdirSync(TMP_DIR)) {
      if (!entry.endsWith(".json")) continue; // el sidecar manda; el binario va detrás
      const sidecar = path.join(TMP_DIR, entry);
      try {
        const stat = statSync(sidecar);
        if (now - stat.mtimeMs < STAGING_MAX_AGE_MS) continue;
        const meta = JSON.parse(readFileSync(sidecar, "utf8")) as StagingMeta;
        rmSync(path.join(TMP_DIR, `${meta.stagingId}${meta.ext ?? ""}`), { force: true });
        rmSync(sidecar, { force: true });
        log(`staging purgado (>24 h): ${meta.filename}`);
      } catch {
        rmSync(sidecar, { force: true }); // sidecar ilegible: fuera
      }
    }
  } catch (err) {
    log("error purgando staging:", err);
  }
}

// ---------- Servidor HTTP + socket.io ----------

/** HTTP simple para healthcheck (el supervisor y los tests no hablan socket.io). */
function handleHttpRequest(req: IncomingMessage, res: ServerResponse): void {
  const pathname = (req.url ?? "/").split("?")[0];
  if (req.method === "GET" && (pathname === "/" || pathname === "/health")) {
    // v4.4.4 (RF-104): el healthcheck del contenedor ya distingue un chat
    // «vivo pero inoperante» (secreto ilegible → todo handshake rebotado)
    // de un chat sano: antes el contenedor marcaba healthy con el chat
    // muerto en la práctica. Raíz + legibilidad sin exponer material.
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
    res.end(
      JSON.stringify({
        ok: true,
        service: "chat-service",
        puerto: PORT,
        rootOk: !!ROOT,
        root: ROOT,
        secretReadable: secretReadable(),
        engine: ENGINE,
      })
    );
    return;
  }
  res.writeHead(404, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify({ ok: false, error: "no_encontrado" }));
}

const httpServer = createServer(); // sin handler: primero se adjunta socket.io

const io = new Server(httpServer, {
  // OBLIGATORIO path "/" — lo usa Caddy para reenviar al puerto correcto (demo
  // examples/websocket/server.ts: "DO NOT change the path"). El frontend
  // conecta con io("/?XTransformPort=3003").
  path: "/",
  cors: { origin: "*", methods: ["GET", "POST"] }, // igual que el demo (el gateway es el borde)
  serveClient: false,
  pingTimeout: 60000,
  pingInterval: 25000,
  maxHttpBufferSize: 1e6, // payloads pequeños: body ≤ 4000 + ≤ 5 staging ids
});

// engine.io con path "/" reclama TODA petición cuyo path empieza por "/",
// incluido el healthcheck. Envolvemos su listener y demultiplexamos por la
// marca del protocolo (query EIO/transport, presente en handshake, upgrades y
// long-polls): lo que no es engine.io cae al handler HTTP simple.
const engineListeners = httpServer.listeners("request").slice(0) as Array<
  (req: IncomingMessage, res: ServerResponse) => void
>;
httpServer.removeAllListeners("request");
httpServer.on("request", (req, res) => {
  const query = (req.url ?? "").split("?")[1] ?? "";
  const isEngineio = /(^|&)EIO=/.test(query) || /(^|&)transport=/.test(query);
  if (isEngineio) {
    for (const listener of engineListeners) listener.call(httpServer, req, res);
    return;
  }
  handleHttpRequest(req, res);
});

// ---------- Middleware de autenticación (cada handshake / reconexión) ----------

/**
 * Extrae el token de sesión de dos canales (paridad con la app Next, v3.0):
 *  1. `auth.token` — Bearer guardado por el cliente (iframe/live preview).
 *  2. Cookie `nexoti_session` — navegación normal por el gateway (el handshake
 *     es una petición HTTP y las cookies viajan con ella). Cubre el caso de
 *     sesión restaurada por cookie sin token local (p. ej. cambio de origen).
 */
function tokenFromHandshake(socket: { handshake: { auth?: unknown; headers?: Record<string, string | undefined> } }): string | undefined {
  const auth = socket.handshake.auth as Record<string, unknown> | undefined;
  if (typeof auth?.token === "string" && auth.token.includes(".")) return auth.token;
  const cookie = socket.handshake.headers?.cookie ?? "";
  const match = cookie.split(";").map((c) => c.trim()).find((c) => c.startsWith("nexoti_session="));
  if (match) return decodeURIComponent(match.slice("nexoti_session=".length));
  return undefined;
}

io.use(async (socket, next) => {
  const token = tokenFromHandshake(socket);
  const session = verifySessionToken(token);
  if (!session) {
    // v4.4.4 (RF-104): motivo EXACTO en el log — el mensaje único y ambiguo
    // «token inválido/expirado o configuración no disponible» escondía cuatro
    // causas distintas y costó tres sesiones de diagnóstico del chat Docker.
    // «firma-invalida» con login funcionando = la app firma con OTRO secreto
    // (raíz/cwd divergentes); «secreto-no-disponible» = este servicio no ve
    // <raíz>/db/security/session-secret (volumen/NEXOTI_ROOT).
    const motivo = diagnoseSessionToken(token);
    const detalle: Record<string, string> = {
      "sin-token": "el navegador no envió auth.token ni cookie nexoti_session",
      "malformado": "token con formato incorrecto",
      "secreto-no-disponible": `no se puede leer ${ROOT ?? "<raíz sin resolver>"}/db/security/session-secret — revisa NEXOTI_ROOT y el volumen`,
      "firma-invalida": "firma HMAC no coincide: si el login funciona, la app está firmando con otro secreto (raíces divergentes)",
      "expirado": "sesión expirada (TTL 8 h)",
    };
    log(`handshake rechazado [${motivo}]: ${detalle[motivo]}`);
    return next(new Error("no_autenticado"));
  }
  try {
    const user = await db.user.findUnique({
      where: { id: session.id },
      select: {
        id: true,
        name: true,
        username: true,
        email: true,
        role: true,
        active: true,
        isRoot: true,
        mustChangePassword: true,
      },
    });
    if (!user || !user.active) {
      log(`handshake rechazado: usuario inexistente o inactivo (${session.id})`);
      return next(new Error("no_autenticado"));
    }
    if (presence.socketsCount(user.id) >= MAX_SOCKETS_PER_USER) {
      log(`handshake rechazado: demasiadas conexiones simultáneas de ${user.name}`);
      return next(new Error("demasiadas_conexiones"));
    }
    socket.data.user = {
      id: user.id,
      name: user.name,
      username: user.username,
      email: user.email,
      role: user.role,
      isRoot: !!user.isRoot,
      mustChangePassword: !!user.mustChangePassword,
    };
    return next();
  } catch (err) {
    log("handshake: error de BD", err);
    return next(new Error("no_autenticado"));
  }
});

// ---------- Rate limiters ----------

const messageLimiter = new SlidingWindowLimiter(RATE_LIMIT_MAX, RATE_LIMIT_WINDOW_MS);

// ---------- Conexión ----------

io.on("connection", (socket) => {
  const user = socket.data.user;
  log(`conectado: ${user.name} (${user.username ?? user.id}) socket=${socket.id}`);

  // room personal: canal de control para notificaciones y presencia dirigida (§5.2)
  socket.join(`user:${user.id}`);

  const becameOnline = presence.addSocket(user.id, user.name, socket.id);
  // snapshot de presencia para el recién llegado…
  socket.emit("presence:list", { online: presence.onlineList() });
  // …y aviso global si es su primer socket vivo
  if (becameOnline) {
    io.emit("presence:update", { userId: user.id, name: user.name, online: true });
  }

  // observabilidad de eventos fuera de la allowlist (no tienen handler)
  socket.onAny((event) => {
    if (!ALLOWED_CLIENT_EVENTS.has(event)) {
      log(`evento no permitido ignorado (${user.name}): ${event}`);
    }
  });

  type Ack = (response: unknown) => void;
  const respond = (ack: unknown): Ack | null => (typeof ack === "function" ? (ack as Ack) : null);

  const validChannelId = (payload: unknown): string | null => {
    const channelId = (payload as { channelId?: unknown } | null)?.channelId;
    return typeof channelId === "string" && CUID_RE.test(channelId) ? channelId : null;
  };

  // ---------- channel:join ----------
  socket.on("channel:join", async (payload: unknown, ack?: unknown) => {
    const reply = respond(ack);
    try {
      // anti-escaneo de canales: 10 joins / 10 s por socket (§5.5)
      const now = Date.now();
      const hits = (socket.data.joinHits ??= []).filter((t) => now - t < JOIN_LIMIT_WINDOW_MS);
      if (hits.length >= JOIN_LIMIT_MAX) return; // descarte silencioso
      hits.push(now);
      socket.data.joinHits = hits;

      const channelId = validChannelId(payload);
      if (!channelId) return reply?.({ ok: false, error: "canal_invalido" });

      // membresía SIEMPRE contra BD: trae lastReadAt para los no leídos
      const member = await db.chatMember.findUnique({
        where: { channelId_userId: { channelId, userId: user.id } },
        include: { channel: { select: { active: true } } },
      });
      if (!member || !member.channel.active) {
        log(`join denegado (no miembro): ${user.name} → ${channelId}`);
        return reply?.({ ok: false, error: "no_miembro" });
      }

      socket.join(`channel:${channelId}`);
      memberCache.set(`${channelId}:${user.id}`, { value: true, at: Date.now() });
      const unreadCount = await db.chatMessage.count({
        where: {
          channelId,
          createdAt: { gt: member.lastReadAt ?? new Date(0) },
          userId: { not: user.id },
          deletedAt: null,
        },
      });
      log(`join: ${user.name} → canal ${channelId} (no leídos: ${unreadCount})`);
      reply?.({ ok: true, unreadCount });
    } catch (err) {
      log("error en channel:join", err);
      reply?.({ ok: false, error: "error_interno" });
    }
  });

  // ---------- channel:leave ----------
  socket.on("channel:leave", (payload: unknown, ack?: unknown) => {
    const channelId = validChannelId(payload);
    if (!channelId) return respond(ack)?.({ ok: false, error: "canal_invalido" });
    socket.leave(`channel:${channelId}`);
    memberCache.delete(`${channelId}:${user.id}`); // invalidación (plan §5.3)
    respond(ack)?.({ ok: true });
  });

  // ---------- message:send ----------
  socket.on("message:send", async (payload: unknown, ack?: unknown) => {
    const reply = respond(ack);
    try {
      const p = (payload ?? {}) as {
        channelId?: unknown;
        body?: unknown;
        clientRef?: unknown;
        attachmentIds?: unknown;
      };
      const channelId = validChannelId(p);
      if (!channelId) return reply?.({ ok: false, error: "canal_invalido" });
      const clientRef = p.clientRef;
      if (clientRef !== undefined && clientRef !== null && (typeof clientRef !== "string" || clientRef.length > 100)) {
        return reply?.({ ok: false, error: "client_ref_invalido" });
      }

      // 1) sesión con contraseña pendiente: puede leer, no escribir (plan §2.4)
      if (user.mustChangePassword) return reply?.({ ok: false, error: "debe_cambiar_contrasena" });

      // 2) membresía contra BD (un no-miembro NUNCA persiste ni difunde, §11)
      const member = await db.chatMember.findUnique({
        where: { channelId_userId: { channelId, userId: user.id } },
        select: { id: true },
      });
      if (!member) return reply?.({ ok: false, error: "no_miembro" });

      // 3) rate-limit por usuario
      if (!messageLimiter.allow(user.id)) {
        log(`rate-limit: mensaje de ${user.name} descartado`);
        return reply?.({ ok: false, error: "rate_limit" });
      }

      // 4) sanitización del body (§5.4)
      const sanitized = sanitizeBody(p.body);
      if (!sanitized.ok) return reply?.({ ok: false, error: sanitized.error });

      // 5) adjuntos opcionales (staging ids del upload REST)
      let stagingIds: string[] = [];
      if (p.attachmentIds !== undefined && p.attachmentIds !== null) {
        if (!Array.isArray(p.attachmentIds)) return reply?.({ ok: false, error: "adjuntos_invalidos" });
        if (p.attachmentIds.length > MAX_ATTACHMENTS_PER_MESSAGE) {
          return reply?.({ ok: false, error: "demasiados_adjuntos" });
        }
        for (const sid of p.attachmentIds) {
          if (typeof sid !== "string" || !STAGING_RE.test(sid)) {
            return reply?.({ ok: false, error: "adjuntos_invalidos" });
          }
        }
        stagingIds = [...new Set(p.attachmentIds)];
      }

      // 6) idempotencia por clientRef (reenvío tras reconexión, §3.3)
      if (typeof clientRef === "string" && clientRef) {
        const existing = await db.chatMessage.findFirst({
          where: { channelId, clientRef },
          include: MESSAGE_INCLUDE,
        });
        if (existing) {
          log(`mensaje idempotente devuelto a ${user.name} (clientRef=${clientRef})`);
          return reply?.({ ok: true, message: shapeMessage(existing), duplicado: true });
        }
      }

      // 7) materializar adjuntos (staging → ruta final mensual)
      const staged = materializeStaging(stagingIds, user.id);
      if (!staged.ok) return reply?.({ ok: false, error: staged.error });

      // 8) transacción corta: seq por canal + mensaje + adjuntos + lastMessageAt (§2.5)
      let message: MensajePoblado;
      try {
        message = await db.$transaction(async (tx) => {
          const last = await tx.chatMessage.aggregate({
            where: { channelId },
            _max: { seq: true },
          });
          const created = await tx.chatMessage.create({
            data: {
              channelId,
              userId: user.id,
              body: sanitized.body,
              clientRef: typeof clientRef === "string" && clientRef ? clientRef : null,
              seq: (last._max.seq ?? 0) + 1,
              attachments: {
                create: staged.items.map((a) => ({
                  filename: a.filename,
                  mimeType: a.mimeType,
                  sizeBytes: a.sizeBytes,
                  storagePath: a.storagePath,
                  checksum: a.checksum,
                  scanStatus: "limpio", // sin ClamAV en F1 (F4, plan §8.6)
                })),
              },
            },
            include: MESSAGE_INCLUDE,
          });
          await tx.chatChannel.update({
            where: { id: channelId },
            data: { lastMessageAt: created.createdAt },
          });
          return created;
        });
      } catch (err) {
        rollbackAdjuntos(staged.items); // la BD falló: no dejamos huérfanos en disco
        throw err;
      }

      // 9) difusión a la room (todos los sockets con el canal abierto)
      const shaped = shapeMessage(message);
      io.to(`channel:${channelId}`).emit("message:new", shaped);
      reply?.({ ok: true, message: shaped });
      log(
        `mensaje ${message.id} de ${user.name} en canal ${channelId} (seq=${message.seq}, adjuntos=${staged.items.length})`
      );

      // 10) notificación in-app para miembros SIN el canal abierto (plan §7.1)
      notificarMiembrosAusentes(channelId, message).catch((err) => log("error en notificaciones:", err));

      // 11) v5.0 (RF-179): turno de Nexobot si el canal tiene miembro bot
      //     activo — fire-and-forget, jamás rompe el flujo del mensaje humano.
      maybeNexobotTurn(io, channelId, { id: message.id, body: sanitized.body }, {
        id: user.id,
        name: user.name,
      }).catch((err) => log("error en turno nexobot:", err));
    } catch (err) {
      log("error en message:send", err);
      reply?.({ ok: false, error: "error_interno" });
    }
  });

  // ---------- message:read ----------
  socket.on("message:read", async (payload: unknown, ack?: unknown) => {
    const reply = respond(ack);
    try {
      const channelId = validChannelId(payload);
      if (!channelId) return reply?.({ ok: false, error: "canal_invalido" });
      const result = await db.chatMember.updateMany({
        where: { channelId, userId: user.id },
        data: { lastReadAt: new Date() },
      });
      reply?.({ ok: result.count > 0 });
    } catch (err) {
      log("error en message:read", err);
      reply?.({ ok: false, error: "error_interno" });
    }
  });

  // ---------- typing ----------
  socket.on("typing:start", async (payload: unknown) => {
    try {
      const channelId = validChannelId(payload);
      if (!channelId) return;
      // throttle 1 señal / 2 s por socket: descarte silencioso (§5.5)
      const now = Date.now();
      const last = (socket.data.typingLast ??= new Map());
      const prev = last.get(channelId) ?? 0;
      if (now - prev < 2_000) return;
      last.set(channelId, now);

      if (!(await isMemberCached(user.id, channelId))) return;
      const esNuevo = presence.startTyping(channelId, user.id, user.name, () => {
        // auto-stop a los 8 s sin señal
        io.to(`channel:${channelId}`).emit("typing", {
          channelId,
          userId: user.id,
          name: user.name,
          typing: false,
        });
      });
      if (esNuevo) {
        socket.to(`channel:${channelId}`).emit("typing", {
          channelId,
          userId: user.id,
          name: user.name,
          typing: true,
        });
      }
    } catch (err) {
      log("error en typing:start", err);
    }
  });

  socket.on("typing:stop", (payload: unknown) => {
    const channelId = validChannelId(payload);
    if (!channelId) return;
    if (presence.stopTyping(channelId, user.id)) {
      socket.to(`channel:${channelId}`).emit("typing", {
        channelId,
        userId: user.id,
        name: user.name,
        typing: false,
      });
    }
  });

  // ---------- presence:sync ----------
  socket.on("presence:sync", async () => {
    // v5.0 (RF-179): presencia sintética del bot cuando está activo.
    const botActivo = await nexobotActive();
    const online = botActivo
      ? [...presence.onlineList(), { userId: botActivo.id, name: `${botActivo.name} (IA)` }]
      : presence.onlineList();
    socket.emit("presence:list", { online });
  });

  // ---------- desconexión ----------
  socket.on("disconnect", (reason) => {
    // corta el "escribiendo…" en los canales donde estaba activo
    for (const channelId of presence.typingChannels(user.id)) {
      if (presence.stopTyping(channelId, user.id)) {
        io.to(`channel:${channelId}`).emit("typing", {
          channelId,
          userId: user.id,
          name: user.name,
          typing: false,
        });
      }
    }
    const wentOffline = presence.removeSocket(socket.id);
    if (wentOffline) {
      io.emit("presence:update", { userId: user.id, name: user.name, online: false });
    }
    log(`desconectado: ${user.name} (${reason}) socket=${socket.id}`);
  });

  socket.on("error", (err) => log(`error de socket ${socket.id}:`, err));
});

// ---------- Notificaciones in-app (plan §7.1) ----------

/**
 * Crea (o colapsa) una Notification para cada miembro del canal que NO tiene
 * el canal abierto (sin socket en la room) y le emite "notify" a su room
 * personal user:{id} para refrescar la campana en vivo.
 */
async function notificarMiembrosAusentes(channelId: string, message: MensajePoblado): Promise<void> {
  // ¿quiénes tienen el canal abierto? (rooms = sockets que pasaron channel:join)
  const sockets = await io.in(`channel:${channelId}`).fetchSockets();
  const presentes = new Set(
    sockets.map((s) => s.data?.user?.id).filter((id): id is string => typeof id === "string")
  );

  const ausentes = await db.chatMember.findMany({
    where: { channelId, userId: { notIn: [...presentes] } },
    include: {
      user: { select: { id: true, active: true } },
      channel: { select: { name: true } },
    },
  });

  const preview = (message.body ?? "").slice(0, 80);
  const link = `chat:${channelId}`;

  for (const m of ausentes) {
    if (!m.user?.active) continue;
    if (message.userId && m.userId === message.userId) continue; // el autor no se auto-notifica
    try {
      // anti-ruido (§7.1): 1 notificación no leída por canal en ventana de 15 min
      const previa = await db.notification.findFirst({
        where: {
          userId: m.userId,
          type: "chat",
          read: false,
          link,
          createdAt: { gt: new Date(Date.now() - 15 * 60_000) },
        },
      });
      const title = `Chat: ${m.channel.name}`;
      const notification = previa
        ? await db.notification.update({
            where: { id: previa.id },
            data: { title, body: preview, createdAt: new Date() },
          })
        : await db.notification.create({
            data: { userId: m.userId, type: "chat", title, body: preview, link },
          });
      io.to(`user:${m.userId}`).emit("notify", {
        id: notification.id,
        type: "chat",
        title,
        body: preview,
        link,
        read: notification.read,
        createdAt: notification.createdAt.toISOString(),
      });
    } catch (err) {
      log(`no se pudo notificar a ${m.userId}:`, err);
    }
  }
}

// ---------- Arranque ----------

async function main(): Promise<void> {
  // Directorios de uploads garantizados (v4.4.2): en instalaciones limpias
  // (Docker con volumen nuevo) db/uploads/chat/tmp puede no existir aún y el
  // purgado inicial lo reclamaba con ENOENT ruidoso (no fatal, pero confunde).
  if (UPLOADS_ROOT) {
    try {
      mkdirSync(UPLOADS_ROOT, { recursive: true });
      if (TMP_DIR) mkdirSync(TMP_DIR, { recursive: true });
    } catch (err) {
      log("AVISO: no se pudo crear el directorio de staging de adjuntos:", err);
    }
  }
  if (!ROOT) {
    log(
      "ARRANQUE DEGRADADO: no se resolvió la raíz del proyecto (directorio <root>/db inexistente;" +
        " defínela con NEXOTI_ROOT si el layout es distinto)." +
        " El servicio queda arriba pero rechazará todas las conexiones (fail-closed)."
    );
  }
  await initDb();
// v5.0 (RF-179): usuario sintético de Nexobot (idempotente, password=null).
await ensureNexobotUser(); // WAL + busy_timeout (coexistencia con la app Next)
  purgeStaging(); // arranque limpio
  setInterval(purgeStaging, 60 * 60 * 1000).unref?.(); // barrido horario (§3.4)

  httpServer.listen(PORT, HOST, () => {
    log(
      `chat-service escuchando en http://${HOST}:${PORT} (socket.io path "/", gateway vía ?XTransformPort=3003) · motor=${ENGINE} · raíz=${ROOT ?? "NO RESUELTA"}`
    );
    log(`secreto de sesiones: ${secretReadable() ? "legible" : "NO LEGIBLE (fail-closed: todo handshake se rechazará)"}`);
    log(`rate-limit: ${RATE_LIMIT_MAX} msg/min por usuario · typing: auto-stop 8 s · staging: ${TMP_DIR ?? "n/d"}`);
  });
}

main().catch((err) => {
  log("error fatal al arrancar:", err);
  process.exit(1);
});

// ---------- Blindaje del proceso (error handler global sin tirar el proceso) ----------

process.on("uncaughtException", (err) => log("uncaughtException (el proceso sigue vivo):", err));
process.on("unhandledRejection", (err) => log("unhandledRejection (el proceso sigue vivo):", err));

io.engine.on("connection_error", (err) => {
  log("connection_error de engine.io:", err?.req?.url, err?.message);
});

// apagado ordenado (igual que el demo examples/websocket/server.ts)
for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.on(signal, () => {
    log(`señal ${signal}: cerrando chat-service…`);
    io.close(() => {
      httpServer.close(() => process.exit(0));
    });
  });
}
