<div align="center">

<img src="public/logo.svg" alt="Nexo TI" width="130" />

# Nexo TI

**Plataforma integral de gestión de servicios TI (ITSM) — en español, lista para producción.**

[![Release](https://img.shields.io/github/v/release/Sulecio/nexoit?sort=semver&label=release)](https://github.com/Sulecio/nexoit/releases)
[![CI](https://github.com/Sulecio/nexoit/actions/workflows/ci.yml/badge.svg)](https://github.com/Sulecio/nexoit/actions/workflows/ci.yml)
![Next.js](https://img.shields.io/badge/Next.js%2016-App%20Router-000?logo=nextdotjs)
![TypeScript](https://img.shields.io/badge/TypeScript%205-strict-3178C6?logo=typescript&logoColor=white)
![Prisma](https://img.shields.io/badge/Prisma%206-SQLite%20%2F%20MariaDB-2D3748?logo=prisma&logoColor=white)
![Bun](https://img.shields.io/badge/Bun-runtime-f9f1e5?logo=bun)
![Licencia](https://img.shields.io/badge/licencia-propietaria-8a6d0b)

Mesa de ayuda · Inventario con agentes multiplataforma · Chat · Base de conocimiento · Proyectos (Gantt/CPM/PERT) · Portal del cliente · Asistente IA

</div>

---

## ✨ Características

| Módulo | Qué hace |
|---|---|
| **Mesa de ayuda** | Tickets con folios únicos, FSM de estados validado, SLA con escalado, macros, respuestas predefinidas, automatización y recurrencias |
| **Activos e inventario** | Inventario completo por equipo: hardware, licencias y software fusionado de **todas** las fuentes (dpkg/rpm/snap/flatpak en Linux; HKLM/HKCU/Appx en Windows; brew y `/Applications` en macOS) |
| **Agentes remotos** | Agente ligero multiplataforma (bash · PowerShell · LaunchAgent) con anclaje por token de servicio y **comandos remotos con auditoría inmutable** |
| **Chat interno** | Chat en tiempo real (Socket.IO) con presencia, adjuntos, rate-limit y canales |
| **Base de conocimiento** | Artículos con categorías, visibilidad por organización y búsqueda |
| **Proyectos** | Planificación con diagrama de Gantt, dependencias e indicadores **CPM/PERT/EVM** |
| **Proveedores y contratos** | Directorio de proveedores con contratos, costes y eventos |
| **Infraestructura y diagnóstico** | Elementos de infraestructura, diagnósticos y monitoreo por sitio |
| **Portal del cliente** | Acceso externo para crear y seguir tickets con notificaciones por correo |
| **Reportes** | Reportes programados, exportación CSV (RFC 4180) y dashboards ejecutivos |
| **Asistente IA** | Asistente conversacional RAG con guardrails y cuotas por usuario |
| **Administración** | Organizaciones, sitios, departamentos, equipos, roles, tokens de servicio y helpdesk |

## 🏗️ Arquitectura

```mermaid
flowchart LR
    U["Usuarios · Portal del cliente"] --> GW["Caddy (TLS / proxy)"]
    AG["Agentes de inventario<br/>Linux · Windows · macOS"] -->|"API REST + token de servicio"| APP
    GW --> APP["Nexo TI — Next.js 16 (App Router)<br/>205 rutas API · 16 vistas"]
    APP --> ORM["Prisma 6 · 82 modelos"]
    ORM -->|"SQLite + WAL"| DB[("demo / departamental")]
    ORM -->|"MariaDB / MySQL"| DB2[("producción")]
    APP --> CHAT["chat-service<br/>Socket.IO"]
    APP --> MAIL["email-gateway<br/>SMTP"]
    APP --> MCP["mcp-server<br/>herramientas IA"]
```

## 🚀 Inicio rápido

**Prerrequisitos:** [Bun](https://bun.sh) 1.2+ (o Node 20+ con npm).

```bash
git clone https://github.com/Sulecio/nexoit.git
cd nexoit
bun install
cp .env.example .env          # DATABASE_URL apunta a SQLite local
bun run db:push               # crea el esquema (82 modelos)
bun scripts/reseed.ts         # siembra el dataset de demostración
bun run dev                   # http://localhost:3000
```

> 💡 Con la base de datos vacía no hace falta reseed manual: el **auto-arranque (v5.1.3)** siembra el dataset demo en el primer inicio de sesión válido (idempotente y protegido contra concurrencia).

### Credenciales de demostración

| Rol | Usuario | Contraseña |
|---|---|---|
| Administrador | `miguel.torres@empresa.com` | `NexoAdmin2025!` |
| Agente | `carlos.mendoza@empresa.com` | `NexoAgente2025!` |

> ⚠️ Dataset de demostración: rota todas las contraseñas antes de exponer la instancia.

## 🧪 Calidad

- **78 pruebas de propiedades** ([fast-check](https://github.com/dubzzz/fast-check)): núcleo de autenticación, política anti-CSRF, folios bajo concurrencia real (48 creaciones simultáneas sin colisión), invariantes de dominio (FSM, EVM, CPM, PERT, TOTP).
- **Inventario formal de invariantes**: 26 probadas + 6 por constraint estática + 3 por E2E, con contraejemplos históricos corregidos.
- **CI en cada push** (`.github/workflows/ci.yml`): ESLint 0 · `tsc --noEmit` · suite de propiedades completa.

```bash
bun run lint        # ESLint (0 errores)
bunx tsc --noEmit   # TypeScript estricto
bun test props/     # 78 pruebas de propiedades
```

## 📡 Agentes de inventario

Scripts listos para producción en [`public/agents/`](public/agents/):

| Plataforma | Script |
|---|---|
| Linux (bash) | `nexoti-agent.sh` |
| Windows (PowerShell) | `nexoti-agent.ps1` |
| macOS (LaunchAgent) | `com.elianai.nexoti.agent.plist` |

Cada agente se ancla con un **token de servicio** generado desde la consola (Administración → Tokens), reporta hardware y el inventario de software de todas las fuentes del sistema, y ejecuta comandos remotos autorizados por el administrador — cada comando queda registrado en la **bitácora inmutable** con autor, resultado, salida y duración.

## 🐳 Despliegue con Docker

Tres vías, todas con Caddy incluido y plantilla de entorno en [`deploy/env.ejemplo`](deploy/env.ejemplo):

```bash
cp deploy/env.ejemplo .env   # NEXOTI_PORT · TZ · SEED_DEMO · credenciales MariaDB…

docker compose up -d                                  # vía rápida: SQLite embebido
docker compose -f docker-compose.mysql.yml up -d      # MariaDB embebido
docker compose -f docker-compose.host-net.yml up -d    # red del anfitrión
```

Guías detalladas: [`deploy/LEEME.md`](deploy/LEEME.md) · [`deploy/INSTALAR.md`](deploy/INSTALAR.md) · [`deploy/ACTUALIZAR.md`](deploy/ACTUALIZAR.md) · [`deploy/MYSQL.md`](deploy/MYSQL.md).

## 🛡️ Seguridad

| Capa | Implementación |
|---|---|
| Autenticación | scrypt + sesiones firmadas HMAC, rotación de claves |
| 2FA | TOTP con códigos de respaldo y ventana de tolerancia |
| Autorización | RBAC por rol/organización en API y UI |
| Anti-CSRF | Atestación `Sec-Fetch-Site: same-origin` + allowlist (`ORIGENES_PERMITIDOS`), fail-closed |
| Auditoría | Bitácora append-only de acciones administrativas y comandos remotos |
| Secretos | Bóveda con claves derivadas PBKDF2; tokens de servicio rotables desde la UI |
| Entrada | Validación zod en las rutas; rate-limit en chat e inicio de sesión |

## 🧩 Mini-servicios

| Servicio | Rol |
|---|---|
| `chat-service` | Chat en tiempo real (Socket.IO) sobre la misma BD en modo WAL |
| `mcp-server` | Servidor MCP con herramientas del dominio |
| `email-gateway` | SMTP interno (:2525) y webhook de correo entrante firmado |
| `oidc-mock` | Proveedor OIDC de pruebas para desarrollo |

## 📁 Estructura del proyecto

```
nexoit/
├─ src/app/          # 205 rutas API + consola Next.js (App Router)
├─ src/components/   # 156 componentes (kit shadcn/ui + componentes Nexo TI)
├─ src/lib/          # 79 módulos de dominio (auth, RBAC, folios, auditoría…)
├─ prisma/           # Esquema dual SQLite/MariaDB (82 modelos)
├─ db/               # Semilla demo + claves derivadas
├─ mini-services/    # chat · MCP · email-gateway · OIDC mock
├─ public/agents/    # Agente de inventario multiplataforma
├─ props/            # 78 pruebas de propiedades (fast-check)
├─ scripts/          # Despliegue, rendimiento, paridad BD, manual PDF
├─ docs/ayuda/       # Sistema de ayuda integrado (ES)
└─ deploy/           # Guías de instalación y actualización
```

## 📚 Documentación

- **Sistema de ayuda integrado**: [`docs/ayuda/`](docs/ayuda) — guías (primeros pasos, roles y permisos, automatización, seguridad avanzada, novedades) y 20 módulos documentados.
- **Notas de versión**: [`docs/releases/`](docs/releases) y la pestaña [Releases](https://github.com/Sulecio/nexoit/releases).
- **Registro de cambios**: [CHANGELOG.md](CHANGELOG.md) — hitos de la línea 5.1.x.
- **Manual de operación**: se genera con `bun run manual:pdf`.

## 🗺️ Línea de versiones 5.1.x

| Versión | Hitos |
|---|---|
| v5.1.0 | Cierre de la línea: 17/17 requerimientos en verde |
| v5.1.1 | Tolerancia de puertos en la validación de orígenes |
| v5.1.2 | Política anti-CSRF tolerante a proxies (`Sec-Fetch-Site`) |
| v5.1.3 | Auto-arranque de la BD demo en el primer login |
| v5.1.4 | Inventario de software de todas las fuentes + comandos remotos auditados |
| v5.1.5 | Rendimiento (code-splitting por vista, WAL, índices) · dieta de código · 78 pruebas de propiedades e invariantes formales |

## 🤝 Contribuir

Los aportes externos se revisan vía pull request hacia `main`. Ejecuta `bun run lint && bunx tsc --noEmit && bun test props/` antes de abrir el PR; la CI repite exactamente esas tres puertas. Guía completa de convenciones: [CONTRIBUTING.md](CONTRIBUTING.md).

## 📄 Licencia

Copyright © 2025–2026 **ELIANAI SYSTEMS**. Todos los derechos reservados — ver [LICENSE](LICENSE).
