# Nexo TI — Guía de instalación (kit de despliegue v4.4.3)

Instalación completa en un servidor con Docker. Para el arranque exprés, lee
primero `LEEME.md`. Esta guía cubre: instalación estándar, con MariaDB
embebido, con MySQL externo, verificación, configuración y respaldos.

---

## 1. Preparar el servidor

1. Instala Docker Engine con el plugin Compose v2 (Docker 20.10 o superior):

   ```bash
   # Debian/Ubuntu (ejemplo; usa la instrucción oficial de tu distribución)
   curl -fsSL https://get.docker.com | sh
   docker compose version   # debe responder con v2.x
   ```

2. Usuario operativo (opcional pero recomendado): añádelo al grupo `docker`
   para no usar root: `sudo usermod -aG docker $USER` (reinicia sesión).

3. Puertos: libera el puerto **8080** (HTTP público). Opcionalmente **2525**
   (SMTP entrante) y **3030** (webhook de correo). Con MariaDB embebido el
   3306 **no** se publica (solo interno del compose).

## 2. Obtener y abrir el kit

```bash
unzip nexoti-v4.4.3-despliegue.zip
cd nexoti-4.4.3
```

## 3. Elegir el motor de datos

| Escenario | Sección |
|---|---|
| Prueba rápida / instalación pequeña (SQLite en volumen) | §4 |
| MariaDB gestionado por el propio Docker (recomendado en producción mediana) | §5 |
| MySQL/MariaDB corporativo ya existente en otro servidor | §6 (y `MYSQL.md` §2) |

> Las tres vías usan la misma imagen. La elección se hace **solo** por
> variables de entorno y/o el archivo compose que lances.

## 4. Instalación estándar (SQLite)

```bash
cp env.ejemplo .env    # opcional: ajusta NEXOTI_PORT, TZ, SEED_DEMO
docker compose up -d --build
```

- El primer build tarda unos minutos (descarga dependencias y compila).
- `nexoti-init` crea el esquema y siembra datos; luego arranca `nexoti`.
- Comprueba el estado:

  ```bash
  docker compose ps                 # nexoti debe pasar a (healthy)
  docker compose logs nexoti-init   # debe terminar con "BD lista: N usuarios"
  ```

- Abre `http://<servidor>:8080` → **admin / admin** (cambia la contraseña
  cuando el sistema la pida).

`SEED_DEMO=false` en `.env` instala **modo producción**: solo el
administrador root, sin datos de demostración.

## 5. Instalación con MariaDB embebido (docker-compose.mysql.yml)

```bash
cp env.ejemplo .env
nano .env             # CAMBIA: NEXOTI_DB_PASSWORD y MARIADB_ROOT_PASSWORD
docker compose -f docker-compose.mysql.yml up -d --build
```

- Añade el servicio `mariadb` (imagen oficial `mariadb:11`) con volumen
  propio `nexoti-mysql-data` y healthcheck; la app espera a que la BD esté
  sana antes de inicializar.
- Verificación:

  ```bash
  docker compose -f docker-compose.mysql.yml ps     # mariadb (healthy) y nexoti (healthy)
  docker compose -f docker-compose.mysql.yml logs nexoti-init
  # → "[init] aplicando esquema: prisma/schema.mariadb.prisma" y "BD lista: …"
  ```

- Detalles, endurecimiento y migración de datos: `MYSQL.md`.

## 6. Instalación con MySQL/MariaDB externo

1. En tu servidor de BD crea base de datos y usuario (ejemplo MySQL 8):

   ```sql
   CREATE DATABASE nexoti CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
   CREATE USER 'nexoti'@'%' IDENTIFIED BY 'UnaClaveFuerte123!';
   GRANT ALL PRIVILEGES ON nexoti.* TO 'nexoti'@'%';
   FLUSH PRIVILEGES;
   ```

2. En el kit, escribe en `.env`:

   ```ini
   DATABASE_URL=mysql://nexoti:UnaClaveFuerte123!@db.miempresa.com:3306/nexoti
   ```

3. Arranca la vía estándar (elige el esquema dual por la URL):

   ```bash
   docker compose up -d --build
   ```

Ver `MYSQL.md` §2–§4 para charset, usuario de solo despliegue y troubleshooting.

## 7. Respaldo y restauración

### SQLite (volumen `nexoti-data`)

```bash
# Respaldo (app detenida o en horario de baja actividad)
docker compose stop nexoti
docker run --rm -v nexoti_nexoti-data:/db -v "$PWD":/out alpine \
  tar czf /out/nexoti-datos-$(date +%F).tar.gz -C /db .
docker compose start nexoti

# Restauración
docker compose down
docker run --rm -v nexoti_nexoti-data:/db -v "$PWD":/in alpine \
  sh -c "rm -rf /db/* && tar xzf /in/nexoti-datos-2026-11-13.tar.gz -C /db"
docker compose up -d
```

> El nombre real del volumen es `<proyecto>_nexoti-data`; con `name: nexoti`
> en el compose es `nexoti_nexoti-data`. Verifícalo con `docker volume ls`.

### MySQL/MariaDB

```bash
# Respaldo (con la vía embebida)
docker compose -f docker-compose.mysql.yml exec mariadb \
  sh -c 'exec mariadb-dump --databases nexoti -unexoti -p"$MARIADB_PASSWORD"' \
  > nexoti-datos-$(date +%F).sql

# Restauración
cat nexoti-datos-2026-11-13.sql | docker compose -f docker-compose.mysql.yml exec -T mariadb \
  sh -c 'exec mariadb -unexoti -p"$MARIADB_PASSWORD" nexoti'
```

## 8. Configuración de correo (opcional)

- **Saliente (notificaciones)**: se configura dentro de la aplicación,
  *Administración → Correo → SMTP*.
- **Entrante (crear tickets por correo)**: descomenta en el compose los
  puertos `2525` (SMTP) y/o `3030` (webhook de SendGrid/Mailgun/Postmark) y
  apunta tu servidor de correo o proveedor hacia ellos.

### Token del correo entrante (v5.0.1)

Desde v5.0.1, `/api/email-inbound` y `POST :3030/inbound` exigen un **secreto
compartido** (`?token=` o cabecera `x-inbound-token`); sin él la app responde
`401`. El valor vive en `db/security/inbound-token` (dentro del volumen
`nexoti-data`) o en la variable `INBOUND_TOKEN` del `.env` — la variable tiene
prioridad. Sin ninguna de las dos, el correo entrante queda deshabilitado
(la app responde `503 Webhook entrante no configurado`).

- **Configurar un proveedor** (SendGrid/Mailgun/Postmark): apunta el webhook a
  `https://tu-host/api/email-inbound?token=<token>` — o envía la cabecera
  `x-inbound-token: <token>` si tu proveedor lo permite —, o publica el `:3030`
  y usa `https://tu-host:3030/inbound?token=<token>`.
- **SMTP local (`:2525`)**: el gateway reenvía internamente los correos con el
  token; no requiere configuración. El bind se controla con `SMTP_BIND`
  (127.0.0.1 por defecto; 0.0.0.0 dentro de Docker — si lo expones al exterior,
  protégelo con firewall, el SMTP no implementa AUTH).
- **Rotar el token**: genera uno nuevo (`openssl rand -hex 32`), sobrescribe
  `db/security/inbound-token` **o** cambia `INBOUND_TOKEN=` en `.env`, aplica
  `docker compose up -d` y actualiza la URL del webhook en tu proveedor.

## 9. Verificación post-instalación (checklist)

- [ ] `docker compose ps` → `nexoti` en `(healthy)`
- [ ] `http://<servidor>:8080` carga la pantalla de login
- [ ] Login `admin/admin` y cambio de contraseña forzado funciona
- [ ] Chat interno abre y conecta (icono de chat en la consola)
- [ ] Administración → Diagnóstico de BD muestra el motor correcto
- [ ] Respaldo inicial realizado y guardado fuera del servidor

## 10. Problemas frecuentes

| Síntoma | Causa probable | Solución |
|---|---|---|
| Build falla ANTES de construir: `resolve image config … docker.io/docker/dockerfile:1` · `lookup auth.docker.io … server misbehaving` | DNS del anfitrión caído/inestable (systemd-resolved); la vieja directiva `# syntax=` obligaba a descargar un frontend de docker.io | Kit v4.4.3: la directiva ya no existe. Si falla dentro de `apk add`/`bun install`: `sudo bash fix-docker-dns.sh` (raíz del kit) y reintenta — ver `NEXOTI-DESPLIEGUE-DOCKER.md` §9d |
| `port is already allocated` | otro servicio usa 8080 | cambia `NEXOTI_PORT` en `.env` |
| `nexoti-init` falla con `P1001` (no conecta) | BD externa inalcanzable o credenciales | revisa `DATABASE_URL`, firewall y usuario `'nexoti'@'%'` |
| `nexoti` reinicia en bucle | revisa `docker compose logs nexoti`; suele ser BD caída o volumen corrupto | restaura el último respaldo (§7) |
| Build lento la primera vez | descarga de dependencias | normal; las capas quedan cacheadas |
| No llegan correos | SMTP saliente sin configurar | §8 y *Administración → Correo* |
| Chat queda «conectando…» | proxy/firewall bloqueando websocket (el cliente ya cae a polling solo); si persiste, el servicio pudo caer | `docker exec nexoti wget -qO- http://127.0.0.1:3003/health` (espera `{"ok":true,...,"secretReadable":true}`) y `docker compose logs nexoti \| grep chat-service` — desde v4.4.4 cada rechazo de handshake dice su CAUSA exacta (`[firma-invalida]`, `[secreto-no-disponible]`…). Desde v4.4.2 el contenedor se marca `unhealthy` si el chat cae y se reinicia solo sin detener la app |
| Test de velocidad distinto a fast.com | mide la ruta tu-equipo↔Nexo TI (LAN), no tu enlace a Internet | comportamiento esperado: usa la prueba «Salida a Internet (servidor)» del propio panel o fast.com para la WAN |
| Diagnóstico solo muestra red 172.x | namespace de red propio del contenedor (normal) | usa `docker-compose.host-net.yml` (Linux, SQLite) o las herramientas del anfitrión |
| Registro de clientes: «Tu correo aún no está verificado» | la cuenta se creó con SMTP activo y el enlace no se ha visitado | revisa spam; el enlace dura 24 h. Sin SMTP configurado las cuentas nacen verificadas |
| Quiero ver queries SQL en los logs | se silenciaron en v4.4.2 | `NEXOTI_LOG_QUERIES=1` en `.env` |
| Olvidé la clave (cualquier usuario) | — | v4.4.4: «¿Olvidaste tu contraseña?» en el login. Con SMTP activo llega un correo con enlace de 1 h; sin SMTP se notifica a los administradores para el cambio manual. El root de respaldo sigue siendo la vía maestra |
| Build falla con `error: Cannot find module '.prisma/client/default' from '/app/node_modules/@prisma/client/default.js'` | el gestor de BD importaba `@prisma/client` antes de generarlo (solo ocurre en instalaciones limpias: Docker) | usa el kit reconstruido de v4.4.1 (R2, 13-11-2026 o posterior); si construyes desde fuentes propias, actualiza `scripts/db-manager.ts` a la versión con carga diferida. No requiere borrar datos ni volúmenes: `docker compose build --no-cache nexoti nexoti-init` (o rebuild normal) tras actualizar fuentes |

## 11. Desinstalar

```bash
docker compose down            # conserva volúmenes (datos)
docker compose down -v         # ¡BORRA también todos los datos!
docker image rm nexoti-nexoti nexoti-nexoti-init   # libera disco
```
