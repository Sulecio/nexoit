#!/usr/bin/env bash
# =============================================================================
# Nexo TI v4.4.3 — Reparación de DNS de Docker (fix-docker-dns.sh)
# =============================================================================
# SÍNTOMA que resuelve (build que muere antes de construir nada):
#
#   ERROR [nexoti-init] resolve image config for
#         docker-image://docker.io/docker/dockerfile:1
#   failed to fetch anonymous token: Get "https://auth.docker.io/token?…":
#   dial tcp: lookup auth.docker.io on 127.0.0.53:53: server misbehaving
#
#   (y variantes: "lookup registry-1.docker.io … server misbehaving",
#    "Temporary failure in name resolution" en `apk add` / `bun install`)
#
# QUÉ HACE (idempotente, se puede ejecutar las veces que haga falta):
#   1. Diagnóstico: muestra el resolver activo y prueba resoluciones reales.
#   2. Arreglo rápido: reinicia systemd-resolved (Fedora/Ubuntu) y limpia su
#      caché — la causa más frecuente ("server misbehaving" = SERVFAIL del
#      resolver local o de su upstream).
#   3. Arreglo duradero: fija DNS públicos (1.1.1.1 y 8.8.8.8) en
#      /etc/docker/daemon.json — los CONTENEDORES de build (apk add, bun
#      install) dejan de depender del resolver del anfitrión — y reinicia
#      Docker. Las claves existentes de daemon.json se CONSERVAN.
#
# USO:  sudo bash fix-docker-dns.sh
# =============================================================================
set -u

DNS1="1.1.1.1"     # Cloudflare
DNS2="8.8.8.8"     # Google
DAEMON_JSON="/etc/docker/daemon.json"

say()  { printf '\n\033[1;36m▸ %s\033[0m\n' "$*"; }
okmsg(){ printf '  \033[0;32m✔\033[0m %s\n' "$*"; }
warn() { printf '  \033[0;33m⚠\033[0m %s\n' "$*"; }
fail() { printf '  \033[0;31m✘\033[0m %s\n' "$*"; }

# ---------- 0) Requisitos ----------
if [ "$(id -u)" -ne 0 ]; then
  fail "Este script debe ejecutarse como root:  sudo bash $0"
  exit 1
fi

say "Nexo TI · reparación de DNS de Docker (v4.4.3)"

# ---------- 1) Diagnóstico ----------
say "1) Diagnóstico del resolver"
if command -v resolvectl >/dev/null 2>&1; then
  resolvectl status 2>/dev/null | sed -n '1,12p' || true
elif [ -r /etc/resolv.conf ]; then
  echo "  --- /etc/resolv.conf ---"
  grep -v '^#' /etc/resolv.conf | sed '/^$/d' | sed 's/^/  /'
fi

resolver_test() {
  # $1 = dominio · devuelve 0 si resuelve
  if command -v getent >/dev/null 2>&1; then
    getent hosts "$1" >/dev/null 2>&1
  else
    nslookup "$1" >/dev/null 2>&1
  fi
}

if resolver_test auth.docker.io; then
  okmsg "auth.docker.io SÍ resuelve ahora mismo"
else
  warn "auth.docker.io NO resuelve (este es el fallo del build)"
fi

# ---------- 2) Arreglo rápido: systemd-resolved ----------
say "2) Reinicio de systemd-resolved (si existe)"
if command -v systemctl >/dev/null 2>&1 && systemctl is-active systemd-resolved >/dev/null 2>&1; then
  systemctl restart systemd-resolved && okmsg "systemd-resolved reiniciado" || fail "no se pudo reiniciar systemd-resolved"
  resolvectl flush-caches >/dev/null 2>&1 && okmsg "caché de resolución vaciada" || true
  sleep 1
  if resolver_test auth.docker.io; then
    okmsg "La resolución se recuperó tras reiniciar systemd-resolved"
    okmsg "Prueba de nuevo el build:  docker compose up -d --build"
    printf '\n'
    # Continuamos igualmente con el arreglo duradero (DNS de Docker): el
    # resolved local puede volver a fallar y el build no debe depender de él.
  else
    warn "Sigue sin resolver; aplicamos el arreglo duradero"
  fi
else
  warn "systemd-resolved no está activo en este sistema (se omite)"
fi

# ---------- 3) Arreglo duradero: DNS de los contenedores ----------
say "3) DNS públicos para los contenedores de Docker ($DNS1 · $DNS2)"

merge_daemon_json() {
  # Fusiona {"dns":[...]} en daemon.json CONSERVANDO las claves existentes.
  # Usa python3 si está (casi siempre en servidores Linux); si no, y el
  # archivo no existe, escribe el JSON mínimo a mano.
  local tmp="$DAEMON_JSON.nexoti.tmp"
  if command -v python3 >/dev/null 2>&1; then
    if python3 - "$DAEMON_JSON" "$DNS1" "$DNS2" <<'PY'
import json, sys, os
path, dns1, dns2 = sys.argv[1], sys.argv[2], sys.argv[3]
cfg = {}
if os.path.exists(path) and os.path.getsize(path) > 0:
    try:
        with open(path) as f:
            cfg = json.load(f)
    except Exception as e:
        print(f"    daemon.json existente no es JSON válido ({e}); revísalo a mano", file=sys.stderr)
        sys.exit(1)
cfg["dns"] = [dns1, dns2]
tmp = path + ".nexoti.tmp"
with open(tmp, "w") as f:
    json.dump(cfg, f, indent=2)
    f.write("\n")
PY
    then
      mv "$tmp" "$DAEMON_JSON" && okmsg "$DAEMON_JSON actualizado (claves previas conservadas)"
      return 0
    else
      rm -f "$tmp"
      return 1
    fi
  elif [ ! -e "$DAEMON_JSON" ]; then
    printf '{\n  "dns": ["%s", "%s"]\n}\n' "$DNS1" "$DNS2" > "$DAEMON_JSON" \
      && okmsg "$DAEMON_JSON creado" && return 0
    return 1
  else
    warn "Hay un $DAEMON_JSON sin python3 disponible para fusionar:"
    sed 's/^/    /' "$DAEMON_JSON"
    warn "Añade manualmente:  \"dns\": [\"$DNS1\", \"$DNS2\"]"
    return 1
  fi
}

if merge_daemon_json; then
  say "4) Reinicio de Docker (aplica el DNS nuevo)"
  if command -v systemctl >/dev/null 2>&1 && systemctl is-active docker >/dev/null 2>&1; then
    if systemctl restart docker; then
      okmsg "Docker reiniciado"
    else
      fail "Docker no reinició; revisa:  journalctl -u docker -n 30"
      exit 1
    fi
  else
    warn "systemd no gestiona Docker aquí (¿Docker Desktop / servicio manual?)"
    warn "Reinicia Docker manualmente para aplicar el DNS nuevo."
  fi
else
  fail "No se pudo actualizar $DAEMON_JSON automáticamente"
  exit 1
fi

# ---------- 5) Verificación final ----------
say "5) Verificación"
if resolver_test auth.docker.io; then
  okmsg "El anfitrión resuelve auth.docker.io"
else
  warn "El anfitrión sigue sin resolver (los contenedores usarán $DNS1/$DNS2 igualmente)"
fi
printf '\n  Siguiente paso:\n'
printf '    docker compose up -d --build\n\n'
printf '  Nota: el kit v4.4.3 ya NO depende del frontend docker.io/docker/dockerfile:1\n'
printf '  (se eliminó la directiva # syntax), así que el build arranca sin tocar el\n'
printf '  registry. Si una capa necesita red (apk add / bun install), usará el DNS\n'
printf '  público configurado ahora en el demonio.\n\n'
