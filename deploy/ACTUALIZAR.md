# Nexo TI — Actualización a versiones futuras (kit v4.4.1+)

Cómo pasar el despliegue a una versión nueva del producto sin perder datos.
La regla de oro: **la imagen es el código, los volúmenes son los datos**.
Actualizar = reconstruir la imagen con las fuentes nuevas; los datos nunca
se hornean ni se tocan salvo migración explícita de esquema.

---

## 1. Modelo de actualización (por qué es seguro)

- El kit ZIP trae las fuentes exactas que construyen la imagen (Dockerfile
  multi-etapa con `--frozen-lockfile`: reproducibilidad total).
- Al arrancar, `nexoti-init` (servicio one-shot) re-aplica el esquema con
  `prisma db push` de forma **idempotente**:
  - Esquema sin cambios → no hace nada.
  - Cambios aditivos (tablas/columnas nuevas) → se aplican y **conserva todos
    los datos**.
  - Cambios destructivos → **falla a propósito** (sin
    `--accept-data-loss`): el operador decide con respaldo en la mano (§5).
- Los volúmenes (`nexoti-data`, `nexoti-mysql-data`) son externos a la
  imagen: `down`/`up` no los borra (solo `down -v`).

## 2. Procedimiento estándar (5 pasos)

```bash
# 1) Respaldo OBLIGATORIO antes de tocar nada (INSTALAR.md §7 / MYSQL.md §6)

# 2) Detén la app (mariadb embebido sigue vivo si usas la vía MySQL)
docker compose down                 # vía SQLite / MySQL externo
# docker compose -f docker-compose.mysql.yml down   # vía MariaDB embebido

# 3) Descomprime el kit NUEVO junto al anterior y conserva tu .env
unzip nexoti-v4.5.0-despliegue.zip          # (ejemplo de versión futura)
cd nexoti-4.5.0
cp ../nexoti-4.4.1/.env .                   # MISMAS variables, mismos valores

# 4) Construye y arranca (compose detecta el cambio de imagen y la rebuild)
docker compose up -d --build                # o: docker compose -f docker-compose.mysql.yml up -d --build

# 5) Verifica
docker compose logs nexoti-init             # esquema aplicado / datos preservados
docker compose ps                           # (healthy)
```

> El volumen se reutiliza automáticamente porque el proyecto compose se
> llama igual (`name: nexoti`) en todas las versiones del kit.

> ¿Vienes de un kit v4.4.1 anterior a la revisión R2 (el que fallaba al
> construir con el error de `.prisma/client/default`)? Reemplaza TODAS las
> fuentes del directorio por las del kit nuevo y reconstruye; los volúmenes
> de datos no se tocan.

## 3. Cambios de esquema destructivos (el fail-fast)

Si la nueva versión requiere una transformación destructiva, `nexoti-init`
se detiene con un error de Prisma explicando la inconsistencia. Entonces:

1. Lee la nota de la versión (`ACTUALIZAR.md` del kit nuevo y la SPEC
   entregada): indicará si hay un paso de migración especial.
2. Respalda (otra vez) antes de decidir.
3. Si la nota autoriza aceptar la pérdida, aplícala manualmente:

   ```bash
   docker compose run --rm nexoti-init sh -c '
     case "$DATABASE_URL" in
       mysql://*|mariadb://*) SCHEMA=prisma/schema.mariadb.prisma;;
       *) SCHEMA=prisma/schema.prisma;;
     esac
     bunx prisma db push --skip-generate --accept-data-loss --schema "$SCHEMA"'
   docker compose up -d
   ```

4. Si no la autoriza, quédate en la versión anterior (roll-back, §6) y
   reporta el caso al canal de soporte.

## 4. Actualizar SOLO el contenedor (sin tocar datos ni BD)

Para reconstrucciones de la misma versión (p. ej. cambio de `TZ` o puerto):

```bash
docker compose up -d --build --force-recreate nexoti
```

## 5. Migraciones de datos opcionales entre versiones

Herramientas del producto que pueden intervenir en una actualización
(ejecútalas dentro del contenedor de inicialización):

| Herramienta | Para qué | Comando |
|---|---|---|
| `scripts/docker-init.ts` | reafirma catálogos del sistema (idempotente) | corre solo en cada arranque |
| `scripts/db-manager.ts migrate` | copia datos SQLite → MariaDB | `MYSQL.md` §5 |

## 6. Roll-back (volver a la versión anterior)

1. `docker compose down` (con la vía que uses).
2. Vuelve a la carpeta del kit anterior (`cd ../nexoti-4.4.1`).
3. `docker compose up -d --build`.
4. Si la versión nueva ya migró el esquema de forma aditiva, la anterior
   normalmente tolera las columnas extra; si no, restaura el respaldo del §2.1
   (INSTALAR.md §7 / MYSQL.md §6) **en la base de datos correspondiente**.

> Consejo: guarda SIEMPRE el ZIP de la versión que funcionaba hasta validar
> la nueva en producción.

## 7. Checklist de actualización

- [ ] Respaldo de BD y volumen hecho y verificado (restaurable)
- [ ] `.env` copiado al kit nuevo sin cambios accidentales
- [ ] `docker compose logs nexoti-init` revisado línea a línea
- [ ] Login, chat y módulos críticos probados tras actualizar
- [ ] ZIP de la versión anterior conservado para roll-back
