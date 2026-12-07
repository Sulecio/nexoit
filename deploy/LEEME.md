# Nexo TI — Kit de despliegue v4.6.0

**Plataforma integral de gestión de TI** · © Elianai Systems

Este ZIP contiene **solo lo necesario para desplegar Nexo TI con Docker** en
cualquier servidor con Docker instalado. No hay que descargar el repositorio
completo ni clasificar fuentes: las instrucciones, la configuración y el
código exacto que construye la imagen ya están aquí.

---

## Requisitos del servidor

| Requisito | Versión mínima |
|---|---|
| Docker (con plugin `compose`) | Docker 20.10+ / Compose v2 |
| RAM libre | 1 GB |
| Disco libre | 2 GB (imagen + datos) |

Nada más: **no** hace falta Node.js, Bun, npm ni ninguna herramienta de
desarrollo en el servidor. Todo vive dentro de la imagen.

## Arranque en 3 comandos (SQLite, modo por defecto)

```bash
unzip nexoti-v4.6.0-despliegue.zip && cd nexoti-4.6.0
docker compose up -d --build
docker compose ps        # espera a que nexoti quede "healthy"
```

Abre `http://<tu-servidor>:8080` e inicia sesión con **admin / admin**
(el sistema fuerza el cambio de contraseña).

> ¿El build falló antes de construir nada con `lookup auth.docker.io …
> server misbehaving`? Es el DNS del anfitrión (systemd-resolved) caído.
> Ejecuta `sudo bash fix-docker-dns.sh` (incluido en la raíz de este kit) y
> reintenta `docker compose up -d --build`. Detalle completo en
> `INSTALAR.md` §10 y la §9d de la guía Docker de la entrega.

## ¿Con MySQL/MariaDB en lugar de SQLite?

| Quiero… | Comando de arranque | Guía |
|---|---|---|
| Probar rápido (SQLite en un volumen) | `docker compose up -d --build` | — |
| MariaDB **dentro** de Docker, gestionado por el compose | `docker compose -f docker-compose.mysql.yml up -d --build` | `MYSQL.md` |
| Usar un **MySQL/MariaDB que ya tengo** en otro servidor | definir `DATABASE_URL` en `.env` y `docker compose up -d --build` | `MYSQL.md` §2 |

Las tres vías comparten la misma imagen, el mismo inicializador y los mismos
volúmenes: cambiar de motor más adelante no rompe nada (ver `MYSQL.md` §5).

## Contenido del kit

```
nexoti-4.4.4/
├── LEEME.md                  ← este archivo (inicio rápido)
├── INSTALAR.md               ← instalación completa paso a paso
├── ACTUALIZAR.md             ← cómo actualizar a versiones futuras
├── MYSQL.md                  ← MySQL/MariaDB: embebido, externo y migración
├── env.ejemplo               ← plantilla de configuración (.env)
├── fix-docker-dns.sh         ← repara el DNS de Docker si el build falla por
│                                «auth.docker.io … server misbehaving»
├── Dockerfile                ← imagen multi-etapa (app + chat + correo + gateway)
├── docker-compose.yml        ← despliegue estándar (SQLite)
├── docker-compose.mysql.yml  ← despliegue con MariaDB embebido
├── docker-compose.host-net.yml ← red del anfitrión (diagnóstico de LAN física)
├── .dockerignore
├── docker/                   └─ Caddyfile · entrypoint.sh
├── prisma/                   └─ schema.prisma · schema.mariadb.prisma
├── src/                      ← código fuente de la aplicación (lo construye la imagen)
├── scripts/                  └─ inicializador y gestor dual de BD
├── db/seed.ts                └─ semilla de datos
├── mini-services/            └─ chat-service · email-gateway
├── public/ · package.json · bun.lock · tsconfig.json · next.config.ts …
```

## Qué NO incluye (a propósito)

- Datos: la base de datos, los archivos subidos y los secretos **nunca** van
  en la imagen; viven en volúmenes de Docker (`nexoti-data`, `nexoti-mysql-data`).
- Entorno de desarrollo: tests, gates de validación, pizarra de orquestación,
  entregables históricos y dependencias locales no entran al build.

## Dónde viven mis datos

| Volumen | Contenido | Vía SQLite | Vía MariaDB |
|---|---|---|---|
| `nexoti-data` | BD SQLite + imágenes subidas + secretos + bitácora | todo aquí | solo imágenes/secretos/bitácora |
| `nexoti-mysql-data` | archivos de MariaDB | no se usa | BD completa |

Respaldo y restauración: `INSTALAR.md` §7 (SQLite) y `MYSQL.md` §6 (MySQL).

## Documentación completa del producto

La guía de usuario funcional (módulos, tickets, inventario, proyectos,
Gantt/PERT, chat…) está en el repositorio del proyecto
(`download/NEXOTI-GUIA-USUARIO.md` de la entrega) y no necesita el código.

Desde **v4.6.0** la aplicación automatiza el mantenimiento de la mesa: reglas de automatización, acciones en lote y macros, API REST con tokens personales, webhooks salientes firmados, auto-cierre, round-robin, tickets recurrentes y reportes programados — todo administrable desde la pestaña Automatización y afines de Administración. El correo interno del contenedor (email-gateway) ahora ejecuta los trabajos programados con token de servicio.

Desde **v4.5.1** la aplicación incluye además un **sistema de ayuda integrado**:
Centro de ayuda (vista «Ayuda» en la barra lateral, atajo `g`+`h`), ayuda
contextual por módulo («Ayuda» en el encabezado de cada vista y del portal) y
términos con definición inmediata. Esa documentación viaja **dentro de la
imagen** (`docs/`, copiada en el build): para modificarla en producción hay que
reconstruir la imagen (es intencional — la documentación evoluciona con el
código y se audita desde Administración → Documentación). El panel de
administración permite consultar cobertura, pendientes de actualización y el
historial de cambios de estado; la edición del contenido se hace en el
repositorio siguiendo el contrato documentado en la guía
«El sistema de ayuda de Nexo TI» del propio Centro de ayuda.
