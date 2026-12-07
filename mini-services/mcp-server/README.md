# Nexo TI — Servidor MCP (Model Context Protocol) · v5.0

Mini-servicio `:3004` que expone las capacidades de Nexo TI (tickets, base de
conocimiento, inventario, indicadores) como **herramientas MCP** estandarizadas
para cualquier cliente de IA (asistentes corporativos, IDEs, automatizaciones).
SPEC: `download/NEXOTI-SPEC-v5.0.md` (RF-177) · Análisis: `download/NEXOTI-ANALISIS-v5-MCP-NEXOBOT.md`.

## Arquitectura (decisión D-MCP-ARCH)

```
Cliente MCP ──▶ Gateway Caddy /?XTransformPort=3004 ──▶ mcp-server :3004 (bind 127.0.0.1)
                                                            │  Authorization: Bearer nexoti_…
                                                            ▼
                                              Reenvío a la app Next /api/v1/*
                                              (hereda scopes · cuotas · rate-limit
                                               por token · telemetría por endpoint
                                               · auditoría «api» v4.6–v4.9)
```

- **Transporte**: HTTP streamable MCP sobre JSON-RPC 2.0 (POST `/` o `/mcp`).
  Implementación propia (D2-bis): cero dependencias nuevas.
- **Puerto fijo 3004**, bind `127.0.0.1` — el único borde público es el gateway.
- **PrismaClient generado propio** (patrón chat-service): `bun run generate`.

## Auth

`Authorization: Bearer <token personal>` (creado en la consola: Administración →
Tokens de API). El token mantiene sus **scopes**, **cuota mensual**,
**rate-limit por token** y deja **telemetría por endpoint** — el MCP es una capa
de contrato que *angosta* permisos, nunca los ensancha:

| Herramienta | Scope | Rol mínimo |
|---|---|---|
| `nexoti_me` | cualquiera | — |
| `nexoti_ticket_list/get/comments` | `tickets:read` | solicitante (solo propios) |
| `nexoti_kb_search` / `nexoti_kb_article_get` | `kb:read` | solicitante |
| `nexoti_asset_list` | `assets:read` | personal TI |
| `nexoti_dashboard` | `dashboard:read` | personal TI |
| `nexoti_report_agents` | `reports:read` | admin |
| `nexoti_ticket_create/update/assign` | `tickets:write` | personal TI |
| `nexoti_ticket_comment_create` | `comments:write` | solicitante (propios) / personal TI |

Rate-limit propio adicional: **60 lecturas/min** y **10 escrituras/min** por usuario.

**Lista negra permanente** (jamás expuesta): `/api/audit/*`, `/api/admin/*`,
`/api/auth/*`, settings sensibles, `/api/diagnostics/*`, secretos y datos
financieros para solicitantes.

## Recursos y prompts

- Recursos: `nexoti://ticket/TKT-0001` (JSON), `nexoti://kb/article/{id}` (Markdown).
- Prompts: `soporte-responder-n1`, `soporte-resumir-ticket`,
  `kb-borrador-desde-caso`, `escalar-con-contexto`.

## Operación

```bash
bun run dev        # desarrollo (--hot)
bun run start      # producción
bun run generate   # regenerar cliente Prisma tras cambiar el esquema raíz
curl localhost:3004/health
```

Cada `tools/call` registra `mcp:<herramienta>` en la bitácora unificada de la
app (`db/audit/audit-log.json`, visible en la consola). Si el actor es el
usuario bot (`isBot`) y la herramienta es de escritura, se añade `BotActionLog`.

## Ejemplo de sesión

```bash
T="nexoti_…"   # token personal con tickets:read y kb:read
# 1) initialize
curl -s localhost:3004/mcp -H "Authorization: Bearer $T" -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}'
# 2) listar herramientas
curl -s localhost:3004/mcp -H "Authorization: Bearer $T" \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/list"}'
# 3) buscar en la KB
curl -s localhost:3004/mcp -H "Authorization: Bearer $T" \
  -d '{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"nexoti_kb_search","arguments":{"q":"VPN"}}}'
```
