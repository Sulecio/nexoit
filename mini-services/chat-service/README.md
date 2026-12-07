# Nexo TI · chat-service (v3.0 · RF-63)

Mini-servicio **independiente (Bun + socket.io)** que implementa el backend en
tiempo real del chat interno, según el plan `download/NEXOTI-PLAN-CHAT.md`
(fase F1 + adjuntos básicos). No forma parte del proceso de Next.js.

```
Browser ── io("/?XTransformPort=3003") ──► Caddy (:81, único borde)
                                              │ query XTransformPort=3003
                                              ▼
                              chat-service (:3003, socket.io path "/")
                                              │ Prisma (WAL)
                                              ▼
                         db/custom.db + db/uploads/chat/ (compartidos con Next)
```

## Qué hace

| Responsabilidad | Detalle |
|---|---|
| Handshake autenticado | `auth.token` = token de sesión HMAC de la app (`db/security/session-secret` compartido). Revalidado en **cada** (re)conexión. Sin token válido → `connect_error "no_autenticado"`. Fail-closed si no se resuelve la raíz del proyecto. |
| Rooms | `channel:{id}` (solo tras `channel:join` con membresía verificada en BD) y `user:{id}` (siempre, para notificaciones/presencia). |
| Mensajería | `message:send` → membresía + `mustChangePassword` + rate-limit (30 msg/min) + sanitización (máx 4000, sin controles, HTML neutralizado) + idempotencia por `clientRef` + transacción con `seq` por canal → emite `message:new` + ack. |
| Adjuntos | El upload se hace por REST (`POST /api/chat/upload` en la app Next) que deja el archivo en **staging** `db/uploads/chat/tmp/{cuid}{ext}` + sidecar `{cuid}.json`. Al enviar el mensaje, este servicio verifica el sha256, mueve el archivo a `db/uploads/chat/YYYY-MM/{cuid}{ext}` y crea la fila `ChatAttachment`. Purga horaria de staging > 24 h. |
| Presencia / typing | Map en memoria `userId → Set<socketId>` (identidad = usuario de BD, no sockets). `presence:list` al conectar y en `presence:sync`; `presence:update` a todos al conectar/desconectar. `typing` con auto-stop a los 8 s y throttle 1 señal / 2 s. |
| No leídos | `channel:join` responde `unreadCount` (mensajes > `lastReadAt`); `message:read` actualiza `lastReadAt`. |
| Notificaciones | Para miembros **sin** el canal abierto crea `Notification` (type `chat`, link `chat:{channelId}`) con colapso anti-ruido (1 no leída por canal en 15 min) y emite `notify` a `user:{id}`. |

## Arrancar

```bash
cd mini-services/chat-service
bun install          # socket.io + @prisma/client (+ socket.io-client para pruebas)
bun run generate     # cliente Prisma → ./generated/client (desde el esquema raíz, sin tocarlo)
bun run dev          # bun --hot index.ts → http://127.0.0.1:3003
```

Variables (`.env`):

- `DATABASE_URL` — **obligatoria, absoluta**: `file:/home/z/my-project/db/custom.db` (misma base que la app; WAL ya activo).
- `NEXOTI_ROOT` — opcional; si no se define se usa `path.resolve(cwd, "..", "..")`. Se valida que exista `<root>/db/custom.db`, si no el servicio arranca **degradado** y rechaza toda conexión (fail-closed).
- `CHAT_RATE_LIMIT_MAX` — mensajes/min por usuario (default 30).

> El `generate` usa `scripts/generate.ts`: Prisma 6 no admite `--output` en la
> CLI, así que escribe una copia temporal del esquema raíz (`prisma/generated.schema.prisma`)
> con `output = "../generated/client"` y genera desde ahí. El esquema del repo
> **jamás** se modifica.

## Puertos y red

- **3003 fijo** (tabla de mini-servicios: 3000 app · 3030 email-gateway · 2525 SMTP · 3003 chat).
- Escucha en `127.0.0.1` — el único borde público es el gateway Caddy (`?XTransformPort=3003`).
- `path: "/"` **obligatorio** en socket.io: el gateway reenvía la petición tal cual (ver `examples/websocket/server.ts`).
- Healthcheck HTTP: `curl http://localhost:3003/` → `{"ok":true,...}` (también `/health`).

## Depurar

- Logs a stdout con prefijo `[chat-service <ISO>]`; en background quedan en `chat.log`.
- Prueba end-to-end (login real + join + envío + ack + casos negativos):
  ```bash
  bun test-client.ts
  ```
- Prueba manual por el gateway (como el navegador):
  ```js
  io("/?XTransformPort=3003", { auth: { token }, transports: ["websocket","polling"] })
  ```
- `bun --hot` reinicia el servidor al guardar; los clientes reconectan con backoff y re-emitir `channel:join` (buen ensayo de resiliencia).

## Eventos

**Cliente → servidor** (allowlist; todo lo demás se ignora y se registra):
`channel:join {channelId}` · `channel:leave {channelId}` ·
`message:send {channelId, body, clientRef?, attachmentIds?}` ·
`message:read {channelId}` · `typing:start|stop {channelId}` · `presence:sync`

**Servidor → cliente**:
`message:new {mensaje poblado}` · `typing {channelId, userId, name, typing}` ·
`presence:list {online:[{userId,name}]}` · `presence:update {userId, name, online}` ·
`notify {notificación chat}`

Errores de ack: `no_miembro`, `debe_cambiar_contrasena`, `rate_limit`,
`body_invalido|body_demasiado_largo`, `adjuntos_invalidos|demasiados_adjuntos|adjunto_corrupto`,
`canal_invalido`, `error_interno`.
