# =============================================================================
# Nexo TI v4.4.3 — Imagen de despliegue reproducible (RF-87 + RF-90 dual DB)
# =============================================================================
# NOTA v4.4.3 — SIN directiva `# syntax=docker/dockerfile:1` A PROPÓSITO:
# esa línea ordena a BuildKit DESCARGAR el frontend docker.io/docker/dockerfile:1
# ANTES de evaluar una sola instrucción; si el anfitrión tiene DNS inestable
# (p. ej. systemd-resolved respondiendo "server misbehaving") el build muere en
#   "ERROR [nexoti-init] resolve image config for docker-image://docker.io/
#    docker/dockerfile:1 ... lookup auth.docker.io ... server misbehaving"
# sin haber construido nada. Este Dockerfile NO usa características que exijan
# ese frontend externo (no hay `RUN --mount` ni heredocs): el frontend EMPAQUETADO
# en Docker/BuildKit lo construye idéntico, con CERO dependencia del registry al
# arranque. Si además el DNS sigue caído para `apk add`/`bun install`, ejecuta
# `sudo bash fix-docker-dns.sh` (incluido en la raíz del kit).
# Arquitectura todo-en-uno, FIEL a la topología del entorno de desarrollo del
# producto (no se reconstruye nada, se contieniza lo existente):
#
#   gateway Caddy :8080 (borde público; query ?XTransformPort=3003|3030)
#     ├─ app Next.js (standalone)      :3000   bun /app/app/server.js
#     ├─ chat-service (socket.io)      :3003   bun mini-services/chat-service
#     └─ email-gateway (webhook+SMTP)  :3030/:2525
#
# Estado persistente:
#   SQLite (por defecto) → volumen /app/db (WAL + uploads + secretos + bitácora)
#   MariaDB/MySQL (v4.4.1) → servidor externo o servicio compose embebido
#     (docker-compose.mysql.yml); /app/db conserva uploads/secretos/bitácora.
#
# Motor de datos elegido en RUNTIME por DATABASE_URL (nada se hornea):
#   file:…                  → cliente SQLite  (prisma/schema.prisma)
#   mysql://… | mariadb://… → cliente MariaDB (prisma/schema.mariadb.prisma)
# Ambos clientes se generan en build; init y app eligen por URL.
#
# Objetivos de la construcción (SPEC v4.4):
#   * Caché de capas: manifiestos primero (package.json/bun.lock), fuentes después.
#   * Nada del entorno de desarrollo entra (ver .dockerignore).
#   * Tamaño final optimizado: multi-stage + salida standalone de Next.js +
#     etapas de herramientas (prisma CLI/seed) separadas de la de ejecución.
#
# Targets:
#   app  (default) — imagen de ejecución
#   init           — herramienta one-shot: `prisma db push` + seed (efímera)
#
# Nota: se instala `nodejs` SOLO en las etapas de construcción porque los CLIs
# (next, prisma) usan intérprete node; la imagen final ejecuta todo con bun.
# =============================================================================

ARG BUN_IMAGE=oven/bun:1-alpine

# ---------- Etapa 1: dependencias raíz (capa cacheable) ---------------------
FROM ${BUN_IMAGE} AS deps
WORKDIR /app
COPY package.json bun.lock ./
# --frozen-lockfile: reproducibilidad total con el lockfile versionado
RUN bun install --frozen-lockfile

# ---------- Etapa 2: inicializador de BD (target `init`) --------------------
# Imagen EFÍMERA de administración: prisma CLI + fuentes del seed.
# docker compose la ejecuta una vez (nexoti-init) antes de arrancar la app.
# Genera AMBOS clientes (SQLite en node_modules/.prisma y MariaDB en
# generated/mariadb): docker-init.ts importa src/lib/db, que elige en runtime.
FROM deps AS init
RUN apk add --no-cache nodejs
COPY prisma ./prisma
# tsconfig.json es OBLIGATORIO aquí (v4.4.1 R2, auditoría A-112): los módulos
# del seed (demo-seed, seed, root-admin, uploads) importan con el alias "@/*"
# y Bun solo resuelve ese alias vía `paths` de tsconfig.json. Sin este archivo
# docker-init.ts muere con MODULE_NOT_FOUND y nexoti nunca arranca.
COPY tsconfig.json ./
COPY src ./src
COPY scripts/docker-init.ts scripts/reseed.ts scripts/db-manager.ts ./scripts/
COPY db/seed.ts ./db/seed.ts
RUN bun scripts/db-manager.ts generate
ENV DATABASE_URL=file:/app/db/custom.db
WORKDIR /app
# El esquema a aplicar se elige por DATABASE_URL (file: → SQLite; mysql:// o
# mariadb:// → MariaDB). Sin --accept-data-loss a propósito: sobre una BD
# existente con cambios destructivos de esquema, falla de forma visible y el
# operador decide.
CMD ["sh", "-c", "case \"$DATABASE_URL\" in mysql://*|mariadb://*) SCHEMA=prisma/schema.mariadb.prisma;; *) SCHEMA=prisma/schema.prisma;; esac && echo \"[init] aplicando esquema: $SCHEMA\" && bunx prisma db push --skip-generate --schema \"$SCHEMA\" && bun scripts/docker-init.ts"]

# ---------- Etapa 3: builder de la app Next.js (standalone) -----------------
FROM deps AS builder
RUN apk add --no-cache nodejs
ENV NODE_ENV=production \
    DATABASE_URL=file:/app/db/custom.db \
    NEXT_TELEMETRY_DISABLED=1
COPY . .
# db-manager generate crea los DOS clientes Prisma ANTES del build (las rutas
# API importan @prisma/client en tiempo de módulo y src/lib/db resuelve el
# dual generated/mariadb en runtime); `bun run build` produce .next/standalone
# y copia .next/static + public dentro (script versionado del proyecto).
# mkdir /app/db: defensa frente a cualquier evaluación de módulos con la URL
# SQLite por defecto (el directorio de runtime nunca falta en el build).
# v4.4.1 R2: db-manager carga @prisma/client de forma DIFERIDA — un import
# estático reventaba `generate` en node_modules recién instalados (Docker),
# donde .prisma/client aún no existe (findings/F-002).
RUN mkdir -p /app/db && bun scripts/db-manager.ts generate && bun run build
# Cinturón y tirantes: el trazado de archivos de Next puede omitir binarios
# nativos (motores Prisma, sharp) → se copian explícitamente al standalone.
RUN for mod in .prisma @prisma sharp @img; do \
      if [ -d "node_modules/$mod" ]; then \
        mkdir -p ".next/standalone/node_modules/$mod"; \
        cp -r "node_modules/$mod/." ".next/standalone/node_modules/$mod/"; \
      fi; \
    done

# ---------- Etapa 4: mini-servicio de chat (node_modules propio) ------------
FROM ${BUN_IMAGE} AS chat
RUN apk add --no-cache nodejs
WORKDIR /app/mini-services/chat-service
# Manifiestos primero (caché); los esquemas raíz son insumo de scripts/generate.ts
COPY mini-services/chat-service/package.json mini-services/chat-service/bun.lock ./
COPY prisma/schema.prisma /app/prisma/schema.prisma
COPY prisma/schema.mariadb.prisma /app/prisma/schema.mariadb.prisma
RUN bun install --frozen-lockfile
COPY mini-services/chat-service/ ./
# Genera ./generated/client (SQLite) y ./generated/client-mariadb (dual
# v4.4.1) desde los MISMOS esquemas raíz (sin modificarlos)
RUN bun scripts/generate.ts

# ---------- Etapa 5: imagen de ejecución (target `app`) ---------------------
FROM ${BUN_IMAGE} AS app
# caddy: gateway del contenedor · tini: PID 1 que recoge zombies · tzdata: TZ
# iproute2 + tcpdump (v4.4.2, RF-96): herramientas de diagnóstico de red del
# panel (ss para Netstat, captura de paquetes). Sin ellas el panel Diagnóstico
# reporta "no disponible" dentro del contenedor.
RUN apk add --no-cache caddy tini tzdata iproute2 tcpdump
WORKDIR /app
ENV NODE_ENV=production \
    DATABASE_URL=file:/app/db/custom.db \
    HOSTNAME=0.0.0.0 \
    NEXOTI_UPLOAD_DIR=/app/db/uploads/images \
    PORT=3000 \
    NEXT_TELEMETRY_DISABLED=1 \
    XDG_DATA_HOME=/tmp/caddy-data \
    XDG_CONFIG_HOME=/tmp/caddy-config
# HOSTNAME=0.0.0.0 (v4.4.1 R2, auditoría A-112): Docker inyecta HOSTNAME=<id
# del contenedor> y el server.js standalone de Next lo usa como dirección de
# bind → la app quedaría solo en eth0 y Caddy (127.0.0.1:3000) daría 502.
# App Next.js standalone (server.js + node_modules trazados + static + public)
COPY --from=builder /app/.next/standalone ./app
# Cliente dual MariaDB (v4.4.1): src/lib/db lo resuelve en runtime desde el
# cwd → /app/generated/mariadb. El enlace node_modules permite que el
# cliente generado resuelva @prisma/* sin duplicar dependencias en la imagen.
COPY --from=builder /app/generated ./generated
# Esquemas Prisma para /api/admin/database (paridad/estado dual del panel admin)
COPY prisma ./prisma
# (v4.5.1) documentación de ayuda integrada — registro en caliente
COPY docs ./docs
# Enlaces del standalone (v4.4.1 R2, auditoría A-112): el server.js standalone
# ejecuta process.chdir(__dirname) → el cwd de la app es /app/app. Todo el
# código cwd-relativo (bitácora, master-key, cliente MariaDB, esquemas) se
# re-enruta al estado compartido real:
#   /app/node_modules            → @prisma/* para generated/mariadb
#   /app/app/db        → /app/db        (volumen: secretos/bitácora/uploads)
#   /app/app/generated → /app/generated (cliente dual MariaDB)
#   /app/app/prisma    → /app/prisma    (esquemas del panel admin)
# v4.4.4 (RF-104) — BLINDAJE CRÍTICO: `ln -s A B` con B ya existente como
# directorio NO falla: crea B/A anidado y en silencio (POSIX). Si el trazado
# de Next algún día mete un db/ real dentro del standalone, los enlaces
# quedaban anidados y la app escribía secretos en la capa EFÍMERA mientras
# el chat-service leía el VOLUMEN → "handshake rechazado" para todos. Por eso:
# 1) rm -rf de cualquier rastro antes de enlazar; 2) test -L verifica que cada
# enlace ES enlace (el build revienta a propósito si no); y además la app ya
# resuelve su estado por NEXOTI_ROOT (src/lib/nexoti/paths.ts), así los
# enlaces dejan de ser un punto único de fallo.
RUN rm -rf /app/app/db /app/app/generated /app/app/prisma \
 && ln -s /app/app/node_modules /app/node_modules \
 && ln -s /app/db /app/app/db \
 && ln -s /app/generated /app/app/generated \
 && ln -s /app/prisma /app/app/prisma \
 && test -L /app/app/db && test -L /app/app/generated && test -L /app/app/prisma \
 && test ! -e /app/app/db/db && test ! -e /app/app/generated/generated && test ! -e /app/app/prisma/prisma
# Mini-servicios: chat con su node_modules y clientes Prisma generados; correo
# (email-gateway) sin dependencias, directo del repositorio
COPY --from=chat /app/mini-services ./mini-services
COPY mini-services/email-gateway ./mini-services/email-gateway
# Gateway y supervisor del contenedor
COPY docker/Caddyfile /etc/caddy/Caddyfile
COPY docker/entrypoint.sh /app/docker/entrypoint.sh
RUN chmod +x /app/docker/entrypoint.sh \
 && mkdir -p /app/db/security /app/db/audit /app/db/uploads/images
# 8080 HTTP público · 2525 SMTP entrante (opcional exponer) · 3030 webhook
EXPOSE 8080 2525 3030
# Sondeo profundo (v4.4.2): app+BD vía gateway Y chat-service directo. Antes
# solo se vigilaba la app: un chat caído pasaba desapercibido (contenedor
# "healthy" con el chat en "Conectando…"). La ruta /api/settings consulta la
# BD real (SQLite o MariaDB según DATABASE_URL) y /health es el healthcheck
# HTTP propio del chat-service (sin socket.io).
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1:8080/api/settings \
   && wget -q -O /dev/null http://127.0.0.1:3003/health \
   || exit 1
ENTRYPOINT ["/sbin/tini", "--", "/app/docker/entrypoint.sh"]
CMD ["all"]
