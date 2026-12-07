# Nexo TI — Uso con MySQL/MariaDB (kit v4.4.1)

Guía única para operar Nexo TI sobre MySQL o MariaDB: embebido en Docker,
servidor externo, migración de datos desde SQLite, respaldos y
endurecimiento. Las tres vías de despliegue comparten imagen y esquema dual.

---

## 1. Cómo funciona el soporte dual (concepto)

- El producto mantiene **dos esquemas Prisma idénticos en modelos**:
  `prisma/schema.prisma` (SQLite) y `prisma/schema.mariadb.prisma` (MySQL).
- La imagen Docker genera **ambos clientes** en build; en runtime, la
  variable `DATABASE_URL` decide cuál usar:
  - `file:…` → SQLite (default, volumen `nexoti-data`).
  - `mysql://usuario:clave@host:3306/bd` o `mariadb://…` → MySQL/MariaDB.
- El inicializador (`nexoti-init`) elige el esquema a aplicar por la misma
  URL; el chat interno y la app usan el mismo criterio. **No hay que
  reconstruir la imagen para cambiar de motor.**
- Con motor MySQL, el volumen `nexoti-data` sigue guardando imágenes
  subidas, secretos de sesión y bitácora; la BD vive donde indiques.

## 2. Vía A — MariaDB embebido en Docker (`docker-compose.mysql.yml`)

Escenario recomendado cuando quieres MySQL sin depender de otro equipo.

```bash
cp env.ejemplo .env
nano .env        # cambia NEXOTI_DB_PASSWORD, MARIADB_ROOT_PASSWORD, NEXOTI_PORT
docker compose -f docker-compose.mysql.yml up -d --build
docker compose -f docker-compose.mysql.yml ps     # mariadb y nexoti (healthy)
```

> **Contraseñas con caracteres especiales (v4.4.1 R2):** `NEXOTI_DB_PASSWORD`
> se incrusta en la URL de conexión (`mysql://usuario:contraseña@…`). Si tu
> contraseña usa `@ : / ? # %`, escríbela URL-encoded (p. ej. `@` → `%40`) o
> usa una contraseña alfanumérica; con los valores por defecto no hay problema.

Qué hace el compose:

- Servicio `mariadb` (imagen oficial `mariadb:11`) con volumen
  `nexoti-mysql-data` y healthcheck (`healthcheck.sh --connect
  --innodb_initialized`).
- `nexoti-init` y `nexoti` esperan a que la BD esté **sana** antes de
  inicializar/arrancar (arranque en orden garantizado).
- El 3306 **no se publica** por defecto (solo accesible dentro del compose).

> Los adjuntos de la semilla demo y los uploads viven en el volumen
> `nexoti-data` (montado tanto en `nexoti-init` como en `nexoti`), igual que
> en la vía SQLite — al migrar entre vías no se pierden adjuntos.

Operación cotidiana:

```bash
docker compose -f docker-compose.mysql.yml logs -f nexoti
docker compose -f docker-compose.mysql.yml restart nexoti
docker compose -f docker-compose.mysql.yml exec mariadb \
  sh -c 'exec mariadb -unexoti -p"$MARIADB_PASSWORD" nexoti'
```

> Existe un bloque `adminer` comentado al final del archivo: descoméntalo
> para administrar la BD desde `http://<servidor>:8081` (úsalo solo mientras
> lo necesites y con red protegida).

## 3. Vía B — MySQL/MariaDB externo (corporativo)

Escenario: ya existe un servidor de BD gestionado por otro equipo.

1. Crea BD y usuario en ese servidor (con `utf8mb4`):

   ```sql
   CREATE DATABASE nexoti CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
   CREATE USER 'nexoti'@'%' IDENTIFIED BY 'UnaClaveFuerte123!';
   GRANT ALL PRIVILEGES ON nexoti.* TO 'nexoti'@'%';
   FLUSH PRIVILEGES;
   ```

   - Para MariaDB el esquema de URL acepta `mysql://` o `mariadb://`.
   - Si tu servidor exige TLS, añade `?sslmode=REQUIRED` a la URL.
   - El usuario necesita `ALL` solo en la BD `nexoti` (el `db push` del
     inicializador crea/modifica tablas; no toca nada más).

2. En `.env` del kit (vía estándar `docker-compose.yml`):

   ```ini
   DATABASE_URL=mysql://nexoti:UnaClaveFuerte123!@db.miempresa.com:3306/nexoti
   ```

3. Arranca normal:

   ```bash
   docker compose up -d --build
   docker compose logs nexoti-init   # → "[init] aplicando esquema: prisma/schema.mariadb.prisma"
   ```

Notas de red:

- El contenedor debe alcanzar el host/puerto de la BD (firewall, VPN,
  peering). `P1001: Can't reach database server` = red o credenciales.
- Con DNS interno, usa el nombre resuelble desde Docker (no `localhost`:
  dentro del contenedor es el propio contenedor).

## 4. Buenas prácticas MySQL para producción

| Tema | Recomendación |
|---|---|
| Charset | `utf8mb4` / `utf8mb4_unicode_ci` (obligatorio; el esquema lo espera) |
| Contraseñas | 16+ caracteres; jamás las defaults del `env.ejemplo` |
| Exposición | 3306 sin publicar; si hace falta, solo `127.0.0.1:3306:3306` + firewall |
| Respaldo | `mariadb-dump` diario + retención fuera del servidor (§6) |
| Monitoreo | `docker compose logs mariadb`, `mariadb-admin status` |
| Actualizaciones de MariaDB | cambia la etiqueta de imagen y sigue `ACTUALIZAR.md` (respaldo primero) |

## 5. Migrar datos existentes de SQLite → MySQL/MariaDB

El producto incluye un migrador (orden topológico por FK, lotes de 500
filas, autoreferencias en 2 pasadas). Se ejecuta con el contenedor `init`:

```bash
# 1) Ten el kit corriendo con SQLite y los datos que quieres llevar.
# 2) Respalda ambas vías antes de migrar (INSTALAR.md §7).

# 3) Plan de migración (sin escribir nada):
docker compose run --rm nexoti-init sh -c '
  SQLITE_URL="file:/app/db/custom.db" \
  DATABASE_URL="mysql://nexoti:CLAVE@host:3306/nexoti" \
  bun scripts/db-manager.ts migrate --dry-run'

# 4) Migración real (copia las filas al destino):
docker compose run --rm nexoti-init sh -c '
  SQLITE_URL="file:/app/db/custom.db" \
  DATABASE_URL="mysql://nexoti:CLAVE@host:3306/nexoti" \
  bun scripts/db-manager.ts migrate'

# 5) Verificación de paridad origen vs destino:
docker compose run --rm nexoti-init sh -c '
  SQLITE_URL="file:/app/db/custom.db" \
  DATABASE_URL="mysql://nexoti:CLAVE@host:3306/nexoti" \
  bun scripts/db-manager.ts verify'
```

Para la vía embebida, el destino es `mysql://nexoti:CLAVE@mariadb:3306/nexoti`
(desde dentro del compose, `mariadb` es el host).

Después apunta `DATABASE_URL` de la app al MySQL (`MYSQL.md` §2 o §3) y
reinicia: los adjuntos/imágenes ya están en el volumen compartido
`nexoti-data`, no hay que moverlos.

> `--truncate` (opcional) vacía las tablas del destino antes de copiar.
> Sin él, la migración **añade** sobre lo existente: usa una BD limpia.

## 6. Respaldo y restauración (MySQL)

```bash
# Respaldo (vía embebida; para externa, ejecuta mariadb-dump en tu servidor)
docker compose -f docker-compose.mysql.yml exec mariadb \
  sh -c 'exec mariadb-dump --databases nexoti -unexoti -p"$MARIADB_PASSWORD"' \
  > nexoti-mysql-$(date +%F).sql

# Restauración
cat nexoti-mysql-2026-11-13.sql | \
  docker compose -f docker-compose.mysql.yml exec -T mariadb \
  sh -c 'exec mariadb -unexoti -p"$MARIADB_PASSWORD" nexoti'
```

Volumen completo (BD abajo): detén servicios y copia `nexoti-mysql-data`
igual que se explica para SQLite en `INSTALAR.md` §7 (misma mecánica, otro
volumen).

## 7. Diagnóstico rápido

| Síntoma | Ver |
|---|---|
| `nexoti-init` en `P1001` | URL/host/puerto/firewall/usuario (`'%`'` vs `'nexoti'@'ip'`) |
| `nexoti-init` en `Access denied` | usuario/contraseña de `DATABASE_URL` |
| App sana pero tablas vacías | ¿migraste? `MYSQL.md` §5 |
| `ER_TRUNCATED_WRONG_VALUE` en fechas | usa `TZ` consistente en app y BD |
| Chat no conecta con MySQL | `docker compose logs nexoti` línea `motor=mariadb` y error del cliente dual |
| Quiero volver a SQLite | quita `DATABASE_URL` de `.env` (o pon `file:/app/db/custom.db`) y `docker compose up -d` |
