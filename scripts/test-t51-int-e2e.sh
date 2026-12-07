#!/bin/bash
# E2E de integración v5.1 (T5112+T5113+T5114) — RF-193..199, 202, 205 contra :3000
# Requiere: DB re-sembrada (tokens demo nxa_demo_gui_0001 / nxa_demo_srv_0002 activos)
set -u
BASE="http://localhost:3000"
C="/tmp/t51int-admin.txt"
P=0; F=0
check() { if [ "$2" = "0" ]; then P=$((P+1)); echo "  OK   $1"; else F=$((F+1)); echo "  FALLO $1"; fi }
jget() { JSON_VAL="$1" python3 -c "
import json, os, sys
d = json.loads(os.environ['JSON_VAL'])
for k in sys.argv[1:]:
    if isinstance(d, dict): d = d.get(k)
    elif isinstance(d, list) and k.lstrip('-').isdigit(): d = d[int(k)]
    else: d = None
    if d is None: break
print('' if d is None else d)
" "${@:2}" 2>/dev/null
}
rm -f "$C"

echo "== Login admin =="
R=$(curl -s -c "$C" -H "Content-Type: application/json" -d '{"identifier":"miguel.torres@empresa.com","password":"NexoAdmin2025!"}' "$BASE/api/auth/login")
check "login admin" $([ -n "$(jget "$R" user id)" ]; echo $?)

echo "== RF-198: cola de fusión (seed) =="
R=$(curl -s -b "$C" "$BASE/api/inventory/merges")
PEND=$(jget "$R" pending 0 id)
check "GET merges → 1 sugerido del seed" $([ -n "$PEND" ]; echo $?)
check "score del sugerido = 0.7" $([ "$(jget "$R" pending 0 score)" = "0.7" ]; echo $?)
SURV=$(jget "$R" pending 0 survivor code); ABS=$(jget "$R" pending 0 absorbed code)
echo "   sugerido: $ABS → $SURV (score 0.7)"

echo "== RF-195: ingesta con token demo (agente vinculado → actualizado) =="
NOW=$(date -u +%Y-%m-%dT%H:%M:%SZ)
PAYLOAD='{"collectedAt":"'"$NOW"'","agent":{"version":"5.1.0","platform":"windows"},"identity":{"uuid":"4C4C4544-0042-3510-8054-B7C04F443532","serialNumber":"SN-OC-1000","manufacturer":"Dell","model":"OptiPlex 3080","hostname":"AST0001"},"hardware":{"cpu":[{"name":"Intel Core i5-10400","cores":6}],"ram":[{"name":"Kingston KVR26S19D8/16","capacityGb":16}],"nics":[{"mac":"A4:BB:6D:1E:22:33","name":"Ethernet","ips":["192.168.10.45"]}]},"os":{"family":"Windows","version":"11 Pro"},"software":[{"name":"Google Chrome","version":"126.0.6478.127","publisher":"Google"}]}'
R=$(curl -s -X POST -H "Authorization: Bearer nxa_demo_gui_0001" -H "Content-Type: application/json" -d "$PAYLOAD" "$BASE/api/agent/report")
check "reporte sin sesión → outcome actualizado" $([ "$(jget "$R" outcome)" = "actualizado" ]; echo $?)
check "respuesta trae assetId" $([ -n "$(jget "$R" assetId)" ]; echo $?)

echo "== RF-195: idempotencia (mismo collectedAt) =="
R=$(curl -s -X POST -H "Authorization: Bearer nxa_demo_gui_0001" -H "Content-Type: application/json" -d "$PAYLOAD" "$BASE/api/agent/report")
check "reenvío → duplicado=true" $([ "$(jget "$R" duplicado)" = "True" ]; echo $?)

echo "== RF-195: token inválido y agente bloqueado =="
R=$(curl -s -o /dev/null -w "%{http_code}" -X POST -H "Authorization: Bearer nxa_inexistente" -H "Content-Type: application/json" -d "$PAYLOAD" "$BASE/api/agent/report")
check "token desconocido → 401" $([ "$R" = "401" ]; echo $?)

echo "== RF-194: alta de agente (token una vez) =="
R=$(curl -s -b "$C" -H "Content-Type: application/json" -d '{"name":"Agente E2E INT","platform":"linux"}' "$BASE/api/agents")
NEWTOK=$(jget "$R" token); NEWID=$(jget "$R" id)
check "POST agents devuelve token plano" $([ -n "$NEWTOK" ]; echo $?)
R2=$(curl -s -b "$C" "$BASE/api/agents")
check "lista NO devuelve el token" $([ -z "$(jget "$R2" data 0 token)" ]; echo $?)

echo "== RF-197: fusión por uuid (score 1.0 → auto) con el agente nuevo =="
NOW2=$(date -u +%Y-%m-%dT%H:%M:%SZ)
P2='{"collectedAt":"'"$NOW2"'","agent":{"version":"5.1.0","platform":"linux"},"identity":{"uuid":"4C4C4544-0042-3510-8054-B7C04F443532","serialNumber":"SN-E2E-INT-1","manufacturer":"Dell","model":"OptiPlex 3080 CLON","hostname":"CLON-E2E"},"hardware":{"nics":[{"mac":"AA:BB:CC:DD:EE:FF","name":"eth0","ips":["10.0.0.99"]}]},"os":{"family":"Linux","version":"Debian 12"}}'
R=$(curl -s -X POST -H "Authorization: Bearer $NEWTOK" -H "Content-Type: application/json" -d "$P2" "$BASE/api/agent/report")
check "uuid idéntico → outcome fusionado" $([ "$(jget "$R" outcome)" = "fusionado" ]; echo $?)
check "score reportado = 1" $([ "$(jget "$R" score)" = "1" ]; echo $?)

echo "== RF-198: aprobar + revertir la fusión sugerida del seed =="
R=$(curl -s -b "$C" -X PATCH -H "Content-Type: application/json" -d '{"action":"aprobar"}' "$BASE/api/inventory/merges/$PEND")
check "PATCH aprobar → state aplicado" $([ "$(jget "$R" merge state)" = "aplicado" ] || [ "$(jget "$R" state)" = "aplicado" ]; echo $?)
R=$(curl -s -b "$C" "$BASE/api/inventory/merges")
check "tras aprobar, pending vacío" $([ -z "$(jget "$R" pending 0 id)" ]; echo $?)
R=$(curl -s -b "$C" -X PATCH -H "Content-Type: application/json" -d '{"action":"revertir"}' "$BASE/api/inventory/merges/$PEND")
check "PATCH revertir → state revertido" $([ "$(jget "$R" merge state)" = "revertido" ] || [ "$(jget "$R" state)" = "revertido" ]; echo $?)

echo "== RF-199: dashboard de inventario =="
R=$(curl -s -b "$C" "$BASE/api/inventory/dashboard")
check "dashboard → total > 0" $([ -n "$(jget "$R" total)" ] && [ "$(jget "$R" total)" != "0" ]; echo $?)
COV=$(jget "$R" coveragePct); echo "   cobertura: $COV% · huérfanos: $(jget "$R" orphans) · pendientes: $(jget "$R" pendingMerges)"
check "dashboard → bySource con agente" $([ -n "$(jget "$R" bySource 0 source)" ]; echo $?)

echo "== RF-193: importación CSV =="
CSV='codigo,tipo,marca,modelo,serie,estado,fase,ubicacion,notas
AST-9001,laptop,HP,ProBook 450 G10,SN-IMP-9001,en_uso,desplegado,Oficina E2E,Importado por CSV E2E
AST-0001,computadora,Dell,OptiPlex 3080 EDITADO,SN-OC-1000,en_uso,desplegado,Oficina Editado,Edición vía CSV
FILA-MALA,tipoinexistente,X,Y,Z,en_uso,desplegado,U,Debe fallar'
R=$(curl -s -b "$C" -X POST -H "Content-Type: application/json" -d "{\"csv\":$(python3 -c "import json,sys;print(json.dumps(sys.argv[1]))" "$CSV")}" "$BASE/api/assets/import")
check "import → created=1" $([ "$(jget "$R" created)" = "1" ]; echo $?)
check "import → updated=1" $([ "$(jget "$R" updated)" = "1" ]; echo $?)
check "import → errors=1" $([ "$(jget "$R" errors 0 motivo)" != "" ] || [ "$(jget "$R" errors)" != "[]" ]; echo $?)

echo "== RF-202: conexión remota auditada =="
LISTA=$(curl -s -b "$C" "$BASE/api/assets")
AID=$(jget "$LISTA" data 0 id)
R=$(curl -s -b "$C" -X POST -H "Content-Type: application/json" -d '{"origin":"deep_link"}' "$BASE/api/assets/$AID/remote-connect")
TOOL=$(jget "$R" tool); DL=$(jget "$R" deepLink); RID=$(jget "$R" remoteId)
echo "   tool=$TOOL id=$RID deepLink=$DL"
COND=1
if [ "$TOOL" = "rustdesk" ] && [ "${DL#rustdesk://connection/new/}" != "$DL" ]; then COND=0; fi
if [ "$TOOL" = "anydesk" ] && [ "${DL#anydesk://}" != "$DL" ]; then COND=0; fi
if [ "$TOOL" != "rustdesk" ] && [ "$TOOL" != "anydesk" ] && [ -n "$RID" ]; then COND=0; fi
check "deepLink o copia de ID segun herramienta" $COND
R=$(curl -s -b "$C" "$BASE/api/assets/$AID/remote-connections")
check "historial de conexiones ≥1" $([ -n "$(jget "$R" data 0 id)" ] || [ -n "$(jget "$R" 0 id)" ]; echo $?)

echo "== RF-205: jobs/run con autocierre (seguro, idempotente) =="
R=$(curl -s -b "$C" -X POST "$BASE/api/jobs/run")
check "jobs/run → bloque autocierre" $([ -n "$(jget "$R" autocierre cerrados)" ]; echo $?)
check "jobs/run → bloque inventario" $([ -n "$(jget "$R" inventario alertas)" ]; echo $?)

echo ""
echo "RESULTADO INT-E2E: $P OK / $F FALLOS"
[ "$F" = "0" ]
