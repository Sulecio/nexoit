#!/bin/sh
# =============================================================================
# Nexo TI v4.4.1 — Supervisor del contenedor todo-en-uno (RF-87 + RF-90 dual)
# =============================================================================
# Arranca y vigila los 4 procesos del producto con la MISMA topología del
# entorno de desarrollo (no se reconstruye el sistema, se contieniza):
#
#   1. gateway Caddy        :8080        borde público del contenedor
#   2. app Next.js          :3000        standalone, bun
#   3. chat-service         :3003        socket.io, bun (proyecto propio)
#   4. email-gateway        :3030/:2525  webhook + SMTP, bun
#
# tini (PID 1) recolecta zombies; este script reenvía SIGTERM/SIGINT a los
# hijos y vigila los procesos caídos (v4.4.2):
#   · app Next.js y gateway Caddy (núcleo): máx. 5 caídas → el contenedor se
#     detiene y compose decide (comportamiento original).
#   · chat-service y email-gateway (complementos): reintento INDEFINIDO con
#     backoff progresivo 2→5→10→30 s — un fallo aislado del chat JAMÁS tira
#     la plataforma completa; antes, 5 caídas del chat detenían TODO el
#     contenedor aunque la app siguiera sana.
# Registro con prefijo [nexoti] hacia stdout.
#
# Motor de datos (v4.4.1): DATABASE_URL decide en runtime — file:… → SQLite
# (volumen /app/db); mysql://… | mariadb://… → MariaDB/MySQL externo o el
# servicio compose embebido (docker-compose.mysql.yml). En MariaDB los PRAGMA
# de SQLite no aplican (los omite chat-service) y /app/db conserva uploads,
# secretos de sesión y bitácora.
#
# NOTA DE IMPLEMENTACIÓN: los reinicios se ejecutan en el shell PRINCIPAL
# (nunca dentro de una sustitución $(...)): un proceso lanzado en subshell
# perdería la variable de PID y la supervisión dejaría de verlo.
# =============================================================================
set -u

DB_FILE="/app/db/custom.db"
FAIL_LIMIT=5
RETRY_DELAY=2
POLL_INTERVAL=2
# Backoff de los servicios complementarios (chat/email): 2 → 5 → 10 → 30 s
AUX_BACKOFF_MAX=30
aux_delay() {
  _n="$1"
  if [ "$_n" -le 1 ]; then echo 2; elif [ "$_n" -eq 2 ]; then echo 5; elif [ "$_n" -eq 3 ]; then echo 10; else echo "$AUX_BACKOFF_MAX"; fi
}

log() { echo "[nexoti $(date '+%Y-%m-%d %H:%M:%S')] $*"; }

# ---- Valores por defecto (idempotentes: respetan lo que inyecte compose) ----
: "${DATABASE_URL:=file:${DB_FILE}}"
: "${NEXOTI_UPLOAD_DIR:=/app/db/uploads/images}"
: "${PORT:=3000}"
export DATABASE_URL NEXOTI_UPLOAD_DIR PORT

# Raíz del proyecto para los mini-servicios (v4.4.1 R2): el chat resuelve
# uploads/secretos con NEXOTI_ROOT (fallback cwd/../..). Fijarla explícitamente
# elimina toda ambigüedad de layout dentro del contenedor y funciona igual con
# SQLite y con MariaDB/MySQL (la raíz se valida por el directorio db/).
export NEXOTI_ROOT=/app

mkdir -p /app/db/security /app/db/audit /app/db/uploads/images

# ---- Motor de datos activo (v4.4.1): se detecta por DATABASE_URL -----------
DB_ENGINE="sqlite"
case "${DATABASE_URL:-}" in
  mysql://*|mariadb://*) DB_ENGINE="mariadb" ;;
esac
# URL con la contraseña enmascarada (nunca/log seguro)
DB_URL_MASKED=$(printf '%s' "${DATABASE_URL:-}" | sed -E 's#://([^:/@]+):[^@]*@#://\1:***@#')

if [ "$DB_ENGINE" = "sqlite" ] && [ ! -s "$DB_FILE" ]; then
  log "AVISO: ${DB_FILE} no existe o está vacío."
  log "  Con docker compose el inicializador corre solo (nexoti-init)."
  log "  Manual: docker compose run --rm nexoti-init"
fi

STOP=0
trap 'STOP=1' TERM INT

# ---- Lanzadores: `exec` dentro de subshell → PID estable por servicio ------
start_caddy() { caddy run --config /etc/caddy/Caddyfile --adapter caddyfile & CADDY_PID=$!; }
start_app()   { ( cd /app && exec bun /app/app/server.js ) & APP_PID=$!; }
start_chat()  { ( cd /app/mini-services/chat-service && exec bun index.ts ) & CHAT_PID=$!; }
start_mail()  { ( cd /app && exec bun /app/mini-services/email-gateway/index.ts ) & MAIL_PID=$!; }

CADDY_PID=0; APP_PID=0; CHAT_PID=0; MAIL_PID=0
fails_caddy=0; fails_app=0; fails_chat=0; fails_mail=0

# ---- Vivo = PID existe y NO es zombi (kill -0 devuelve 0 para zombies) -----
alive() {
  _pid="$1"
  [ "$_pid" != "0" ] || return 1
  kill -0 "$_pid" 2>/dev/null || return 1
  _state=$(awk '{print $3}' "/proc/$_pid/stat" 2>/dev/null) || _state="Z"
  [ "$_state" != "Z" ]
}

shutdown() {
  log "deteniendo servicios (SIGTERM)…"
  for _p in "$CADDY_PID" "$APP_PID" "$CHAT_PID" "$MAIL_PID"; do
    if [ "$_p" != "0" ]; then kill -TERM "$_p" 2>/dev/null; fi
  done
  wait 2>/dev/null
  log "adiós."
  exit 0
}

log "Nexo TI · contenedor iniciado · motor=${DB_ENGINE} · DATABASE_URL=${DB_URL_MASKED}"
log "arrancando gateway Caddy :8080"; start_caddy
log "arrancando app Next.js :${PORT}"; start_app
sleep 2
log "arrancando chat-service :3003"; start_chat
log "arrancando email-gateway :3030/:2525"; start_mail
log "supervisión activa (poll cada ${POLL_INTERVAL}s)."

# ---- Bucle de supervisión (polling: portable en busybox ash) ---------------
while [ "$STOP" -eq 0 ]; do
  sleep "$POLL_INTERVAL"

  if ! alive "$CADDY_PID"; then
    wait "$CADDY_PID" 2>/dev/null
    fails_caddy=$((fails_caddy + 1))
    if [ "$fails_caddy" -ge "$FAIL_LIMIT" ]; then
      log "FATAL: caddy cayó ${fails_caddy} veces — el contenedor se detiene (compose lo reinicia)."
      shutdown
    fi
    log "caddy cayó (intento ${fails_caddy}/${FAIL_LIMIT}) — reinicio en ${RETRY_DELAY}s."
    sleep "$RETRY_DELAY"
    [ "$STOP" -eq 0 ] || break
    start_caddy
  fi

  if ! alive "$APP_PID"; then
    wait "$APP_PID" 2>/dev/null
    fails_app=$((fails_app + 1))
    if [ "$fails_app" -ge "$FAIL_LIMIT" ]; then
      log "FATAL: app Next.js cayó ${fails_app} veces — el contenedor se detiene (compose lo reinicia)."
      shutdown
    fi
    log "app Next.js cayó (intento ${fails_app}/${FAIL_LIMIT}) — reinicio en ${RETRY_DELAY}s."
    sleep "$RETRY_DELAY"
    [ "$STOP" -eq 0 ] || break
    start_app
  fi

  if ! alive "$CHAT_PID"; then
    wait "$CHAT_PID" 2>/dev/null
    fails_chat=$((fails_chat + 1))
    _delay=$(aux_delay "$fails_chat")
    log "chat-service cayó (intento ${fails_chat}) — reinicio en ${_delay}s. Diagnóstico rápido:"
    log "  docker compose logs nexoti | grep chat-service   · docker exec nexoti wget -qO- http://127.0.0.1:3003/health"
    sleep "$_delay"
    [ "$STOP" -eq 0 ] || break
    start_chat
  fi

  if ! alive "$MAIL_PID"; then
    wait "$MAIL_PID" 2>/dev/null
    fails_mail=$((fails_mail + 1))
    _delay=$(aux_delay "$fails_mail")
    log "email-gateway cayó (intento ${fails_mail}) — reinicio en ${_delay}s (la app sigue operativa)."
    sleep "$_delay"
    [ "$STOP" -eq 0 ] || break
    start_mail
  fi
done

shutdown
