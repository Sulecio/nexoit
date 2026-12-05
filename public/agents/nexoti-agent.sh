#!/usr/bin/env bash
# Nexo TI — Agente de inventario para Linux/macOS (v5.1.4, RF-196/209/210)
# Requisitos: bash + curl. En Linux usa /proc, /sys (DMI), lsblk, ip y TODOS los
# gestores de paquetes disponibles (dpkg/rpm + snap + flatpak); en macOS usa
# system_profiler/sysctl, brew y las apps de /Applications con su versión real.
# Sin permisos de root se omiten los campos que el DMI protege (serie/UUID).
#
# Configuracion (variables de entorno):
#   NEXOTI_URL   → URL base de Nexo TI (p. ej. https://inventario.empresa.com)
#   NEXOTI_TOKEN → token del agente (nxa_...), mostrado UNA vez al crearlo
#                  en Administración → Agentes de inventario
#
# Ejecucion manual:    ./nexoti-agent.sh
# Programacion (cron, cada hora):  0 * * * *  /opt/nexoti/nexoti-agent.sh
#
# v1.1 (RF-209): el software se escanea de TODAS las fuentes a la vez y se
#   fusiona por nombre — antes solo se consultaba el primer gestor disponible
#   y se perdía el resto (Firefox/Thunderbird son snap en Ubuntu 22.04+).
# v1.1 (RF-210): tras enviar el reporte, el agente recoge comandos remotos
#   pendientes, los ejecuta con techo de tiempo y reporta el resultado — todo
#   queda registrado en la plataforma (quién lo envió, cuándo, qué devolvió).
#
# SEGURIDAD: el agente SOLO envía metadatos de hardware/software/usuario y el
#   resultado de los comandos que la Administración le envía (con registro de
#   auditoría en la plataforma). NUNCA envía credenciales ni documentos.
set -u

URL="${NEXOTI_URL:-}"
TOKEN="${NEXOTI_TOKEN:-}"
if [ -z "$URL" ] || [ -z "$TOKEN" ]; then
  echo "ERROR: define las variables de entorno NEXOTI_URL y NEXOTI_TOKEN." >&2
  exit 1
fi
URL="${URL%/}"

# ---------- Utilidades ----------
json_escape() { printf '%s' "$1" | sed 's/\\/\\\\/g; s/"/\\"/g'; }
jstr()        { local v; v="$(json_escape "$2")"; [ -n "$v" ] && printf '"%s":"%s"' "$1" "$v"; }
# Lee un archivo DMI o de /proc devolviendo cadena vacía si falla (sin root).
lee() { cat "$1" 2>/dev/null | tr -d '\n' | sed 's/^[[:space:]]*//;s/[[:space:]]*$//'; }

MACOS=0; [ "$(uname -s)" = "Darwin" ] && MACOS=1
ES_LINUX=0; [ "$MACOS" = "0" ] && [ -d /proc ] && ES_LINUX=1

# ---------- Identidad (DMI en Linux / system_profiler en macOS) ----------
DMI="/sys/class/dmi/id"
UUID=""; SERIE=""; TAG=""; FAB=""; MODELO=""
if [ "$MACOS" = "1" ]; then
  SP="$(system_profiler SPHardwareDataType 2>/dev/null || true)"
  UUID="$(printf '%s' "$SP"  | awk -F': ' '/UUID/{print $2; exit}')"
  SERIE="$(printf '%s' "$SP" | awk -F': ' '/Serial Number/{print $2; exit}')"
  FAB="Apple"
  MODELO="$(printf '%s' "$SP" | awk -F': ' '/Model Name/{print $2; exit}')"
else
  UUID="$(lee "$DMI/product_uuid")"
  SERIE="$(lee "$DMI/product_serial")"
  TAG="$(lee "$DMI/board_asset_tag")"
  FAB="$(lee "$DMI/sys_vendor")"
  MODELO="$(lee "$DMI/product_name")"
fi
HOSTNAME="$(hostname 2>/dev/null || true)"

IDENTITY="{"
SEP=""
for par in "uuid:$UUID" "serialNumber:$SERIE" "assetTag:$TAG" "manufacturer:$FAB" "model:$MODELO" "hostname:$HOSTNAME"; do
  k="${par%%:*}"; v="${par#*:}"
  if [ -n "$v" ]; then IDENTITY="$IDENTITY$SEP$(jstr "$k" "$v")"; SEP=","; fi
done
IDENTITY="$IDENTITY}"

# ---------- Hardware: CPU, RAM, discos ----------
NOMBRE_CPU=""; CPU_NUCLEOS=""; RAM_GB=""
if [ "$ES_LINUX" = "1" ]; then
  NOMBRE_CPU="$(awk -F': ' '/^model name/{print $2; exit}' /proc/cpuinfo 2>/dev/null)"
  CPU_NUCLEOS="$(nproc 2>/dev/null || grep -c '^processor' /proc/cpuinfo 2>/dev/null)"
  MEM_KB="$(awk '/^MemTotal:/{print $2; exit}' /proc/meminfo 2>/dev/null)"
  [ -n "$MEM_KB" ] && RAM_GB=$(( MEM_KB / 1024 / 1024 ))
elif [ "$MACOS" = "1" ]; then
  NOMBRE_CPU="$(sysctl -n machdep.cpu.brand_string 2>/dev/null || true)"
  CPU_NUCLEOS="$(sysctl -n hw.ncpu 2>/dev/null || true)"
  MEM_B="$(sysctl -n hw.memsize 2>/dev/null || true)"
  [ -n "$MEM_B" ] && RAM_GB=$(( MEM_B / 1024 / 1024 / 1024 ))
fi
CPU_JSON=""; [ -n "$NOMBRE_CPU" ] && CPU_JSON="{\"name\":\"$(json_escape "$NOMBRE_CPU")\"$( [ -n "$CPU_NUCLEOS" ] && printf ',"cores":%s' "$CPU_NUCLEOS" )}"
RAM_JSON=""; [ -n "$RAM_GB" ] && RAM_JSON="{\"name\":\"Memoria del sistema\",\"capacityGb\":$RAM_GB}"

DISKS_JSON=""; SEP3=""
if [ "$ES_LINUX" = "1" ] && command -v lsblk >/dev/null 2>&1; then
  # MODEL va al final porque puede contener espacios ("Samsung SSD 870 EVO")
  while read -r dev tipo tam ser modelo; do
    [ "$tipo" = "disk" ] || continue
    cap=""
    case "$tam" in
      *T) cap="$(printf '%s' "$tam" | tr ',.' '  ' | awk '{printf "%d", $1 * 1024}')" ;;
      *G) cap="$(printf '%s' "$tam" | tr ',.' '  ' | awk '{printf "%d", $1}')" ;;
    esac
    item="{\"name\":\"$(json_escape "${modelo:-$dev}")\""
    [ -n "$ser" ] && item="$item,\"serial\":\"$ser\""
    [ -n "$cap" ] && item="$item,\"capacityGb\":$cap"
    DISKS_JSON="$DISKS_JSON$SEP3$item}"
    SEP3=","
  done < <(lsblk -dnpo NAME,TYPE,SIZE,SERIAL,MODEL 2>/dev/null)
fi

# ---------- Red: MACs + IPs por interfaz ----------
NICS_JSON=""; SEP2=""
if [ "$ES_LINUX" = "1" ] && command -v ip >/dev/null 2>&1; then
  while IFS= read -r linea; do
    nom="$(printf '%s' "$linea" | awk -F': ' '{print $2}')"
    mac="$(printf '%s' "$linea" | grep -oE '([0-9a-f]{2}:){5}[0-9a-f]{2}' | head -1)"
    # Sin MAC (lo, túneles) o MAC nula → no es NIC física
    [ -z "$mac" ] && continue
    [ "$mac" = "00:00:00:00:00:00" ] && continue
    mac="$(printf '%s' "$mac" | tr 'a-f' 'A-F')"
    ips="$(ip -4 -o addr show dev "$nom" 2>/dev/null | awk '{gsub(/\/.*/,"",$4); printf "\"%s\",", $4}' | sed 's/,$//')"
    item="{\"mac\":\"$mac\",\"name\":\"$(json_escape "$nom")\""
    [ -n "$ips" ] && item="$item,\"ips\":[$ips]"
    NICS_JSON="$NICS_JSON$SEP2$item}"
    SEP2=","
  done < <(ip -o link show 2>/dev/null)
fi

# ---------- Sistema operativo, usuario, uptime ----------
OS_JSON=""
if [ "$MACOS" = "1" ]; then
  VER_MAC="$(sw_vers -productVersion 2>/dev/null || true)"
  OS_JSON="{\"family\":\"macOS\"$( [ -n "$VER_MAC" ] && printf ',"version\":\"%s\"' "$VER_MAC" )}"
elif [ -r /etc/os-release ]; then
  PRETTY="$(. /etc/os-release 2>/dev/null; printf '%s' "${PRETTY_NAME:-}")"
  OS_JSON="{\"family\":\"Linux\"$( [ -n "$PRETTY" ] && printf ',"version\":\"%s\"' "$(json_escape "$PRETTY")" )}"
fi
USUARIO="$(id -un 2>/dev/null || whoami 2>/dev/null || true)"
UPTIME_S=""
if [ -r /proc/uptime ]; then
  UPTIME_S="$(awk '{printf "%d", $1}' /proc/uptime 2>/dev/null)"
elif command -v sysctl >/dev/null 2>&1; then
  UPTIME_S="$(sysctl -n kern.boottime 2>/dev/null | awk -F'[ =]' '/sec/{printf "%d", systime()-$6}')"
fi

# ---------- Software instalado (v1.1, RF-209: TODAS las fuentes, merge) ----------
# El mismo equipo tiene software en VARIOS orígenes a la vez (dpkg/rpm del
# sistema, snap, flatpak, brew y las apps GUI de macOS): la v1.0 escaneaba
# solo el primero disponible y perdía el resto — p. ej. Firefox y Thunderbird
# son paquetes snap en Ubuntu 22.04+ y no salían nunca. Se escanea TODO lo
# disponible y se fusiona por nombre en minúsculas (gana el primer origen:
# sistema → snap → flatpak → brew → /Applications).
SOFT_LINES=""
soft_add() {  # $1 = bloque de líneas "nombre<TAB>versión"
  [ -n "$1" ] && SOFT_LINES="${SOFT_LINES}${1}"$'\n'
}
if command -v dpkg-query >/dev/null 2>&1; then
  soft_add "$(dpkg-query -W -f='${Package}\t${Version}\n' 2>/dev/null | grep -v '^lib')"
fi
if command -v rpm >/dev/null 2>&1; then
  soft_add "$(rpm -qa --qf '%{NAME}\t%{VERSION}\n' 2>/dev/null)"
fi
if command -v snap >/dev/null 2>&1; then
  # sin root: "Name  Version  Rev ..." → columnas 1 y 2
  soft_add "$(snap list 2>/dev/null | awk 'NR>1 {printf "%s\t%s\n", $1, $2}')"
fi
if command -v flatpak >/dev/null 2>&1; then
  # --columns=name,version da el nombre humano ("Firefox"), no el ID
  soft_add "$(flatpak list --app --columns=name,version 2>/dev/null)"
fi
if command -v brew >/dev/null 2>&1; then
  soft_add "$(brew list --versions 2>/dev/null)"
fi
if [ "$MACOS" = "1" ]; then
  # Las apps GUI de macOS no viven en brew: nombre desde el bundle y versión
  # desde Info.plist (PlistBuddy viene de fábrica en macOS)
  for dir_app in /Applications/*.app /System/Applications/*.app "$HOME/Applications/"*.app; do
    [ -d "$dir_app" ] || continue
    nom="$(basename "$dir_app" .app)"
    ver="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$dir_app/Contents/Info.plist" 2>/dev/null | tr -d '\r\n')"
    soft_add "$(printf '%s\t%s\n' "$nom" "$ver")"
  done
fi
SOFT_JSON="$(printf '%s' "$SOFT_LINES" | awk -F'\t' '
  NF >= 1 && $1 != "" && n < 1000 {
    k = tolower($1)
    if (!(k in visto)) {
      visto[k] = 1; n++
      # Escape JSON sin secuencias frágiles: q = comilla doble por codigo
      q = sprintf("%c", 34)
      gsub(/\\/, "\\\\", $1)
      gsub(q, "\\" q, $1)
      v = $2
      gsub(/\\/, "\\\\", v)
      gsub(q, "\\" q, v)
      if (length(v) > 80) v = substr(v, 1, 80)
      printf "%s{" q "name" q ":%s", (n > 1 ? "," : ""), q $1 q
      if (v != "") printf "," q "version" q ":%s%s%s", q, v, q
      print "}"
    }
  }
)"

# ---------- Reporte canónico ----------
AHORA="$(date -u +%Y-%m-%dT%H:%M:%S.000Z)"
JSON="{"
JSON="$JSON\"collectedAt\":\"$AHORA\""
JSON="$JSON,\"agent\":{\"version\":\"1.1.0\",\"platform\":\"$([ "$MACOS" = "1" ] && echo macos || echo linux)\"}"
JSON="$JSON,\"identity\":$IDENTITY"
JSON="$JSON,\"hardware\":{\"cpu\":[ $CPU_JSON],\"ram\":[ $RAM_JSON],\"disks\":[ $DISKS_JSON],\"nics\":[ $NICS_JSON]}"
JSON="$JSON,\"os\":$OS_JSON"
JSON="$JSON,\"software\":[ $SOFT_JSON]"
[ -n "$USUARIO" ] && JSON="$JSON,\"loggedUser\":\"$(json_escape "$USUARIO")\""
[ -n "$UPTIME_S" ] && JSON="$JSON,\"uptimeSeconds\":$UPTIME_S"
JSON="$JSON}"

# ---------- Envío ----------
# Comandos remotos (v1.1, RF-210): tras el reporte se consultan comandos
# pendientes; cada uno se ejecuta con techo de tiempo y el resultado (exit,
# salida, duración) vuelve a la plataforma, donde queda registrado con quién
# lo envió y cuándo. Se consultan SIEMPRE (un fallo de red del reporte no
# impide recoger comandos) y cada comando es independiente.
consultar_comandos() {
  local lineas cid cmd tmo
  lineas="$(curl -sS --max-time 30 -H "Authorization: Bearer $TOKEN" \
    "$URL/api/agent/commands?format=lines" 2>/dev/null)" || return 0
  [ -n "$lineas" ] || return 0
  while IFS=$'\t' read -r cid cmd tmo; do
    [ -n "$cid" ] && [ -n "$cmd" ] || continue
    case "$tmo" in ''|*[!0-9]*) tmo=120 ;; esac
    ejecutar_y_reportar "$cid" "$cmd" "$tmo"
  done <<< "$lineas"
}

# stdin → contenido de string JSON (escapado, saltos como \n literales, máx 60 KB)
json_lineas() { sed 's/\\/\\\\/g; s/"/\\"/g' | awk '{printf "%s\\n", $0}' | head -c 60000; }

# Milisegundos de época portables (Linux %3N; macOS/BS sin %N → segundos×1000)
ahora_ms() {
  local t
  t="$(date +%s%3N 2>/dev/null || true)"
  case "$t" in ''|*[!0-9]*) t="$(( $(date +%s) * 1000 ))" ;; esac
  printf '%s' "$t"
}

ejecutar_y_reportar() {
  local cid="$1" cmd="$2" tmo="$3"
  local ini out err rc dur timedout tmp_err cuerpo
  ini="$(ahora_ms)"
  tmp_err="$(mktemp 2>/dev/null || echo "/tmp/nexoti.err.$$")"
  timedout="false"
  if command -v timeout >/dev/null 2>&1; then
    out="$(timeout "${tmo}s" bash -c "$cmd" 2>"$tmp_err")"; rc=$?
    [ "$rc" = "124" ] && timedout="true"
  else
    # macOS sin coreutils: se ejecuta sin techo (documentado en la guía)
    out="$(bash -c "$cmd" 2>"$tmp_err")"; rc=$?
  fi
  err="$(cat "$tmp_err" 2>/dev/null || true)"; rm -f "$tmp_err" 2>/dev/null || true
  dur=$(( $(ahora_ms) - ini )); [ "$dur" -lt 0 ] && dur=0
  cuerpo="{\"commandId\":\"$cid\",\"exitCode\":$rc,\"stdout\":\"$(printf '%s' "$out" | json_lineas)\",\"stderr\":\"$(printf '%s' "$err" | json_lineas)\",\"durationMs\":$dur,\"timedOut\":$timedout}"
  curl -sS --max-time 30 -X POST -H "Authorization: Bearer $TOKEN" \
    -H "Content-Type: application/json" \
    --data-binary "$cuerpo" "$URL/api/agent/commands/result" >/dev/null 2>&1 || true
}

RESP="$(curl -sS --max-time 60 -w '\n%{http_code}' -X POST \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  --data-binary "$JSON" "$URL/api/agent/report" 2>&1)" || RESP="$(printf '%s\n000' "$RESP")"
CODIGO="${RESP##*$'\n'}"
CUERPO="${RESP%$'\n'*}"
if [ "$CODIGO" = "200" ]; then
  echo "Nexo TI: reporte procesado — $(printf '%s' "$CUERPO" | head -c 200)"
else
  echo "ERROR: Nexo TI respondió HTTP $CODIGO — $CUERPO" >&2
fi

# El código de salida del agente sigue siendo el del reporte.
consultar_comandos
[ "$CODIGO" = "200" ] && exit 0
exit 2
