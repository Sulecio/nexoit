/**
 * Nexo TI — Resolución de rutas de estado (v4.4.4, RF-104)
 *
 * PROBLEMA QUE RESUELVE (causa raíz del "chat no conecta" en Docker):
 * el server.js standalone de Next ejecuta `process.chdir(__dirname)`, de modo
 * que el cwd de la app en el contenedor es `/app/app` y NO la raíz `/app`.
 * Todo estado cwd-relativo (secreto de sesiones, bitácora de auditoría,
 * master-key, staging del chat) quedaba a merced de symlinks
 * `/app/app/db → /app/db` que `ln -s` puede crear ANIDADOS y en silencio si el
 * standalone ya traía un directorio `db/` (POSIX: `ln -s A B` con B existente
 * crea B/A sin error). Resultado: la app firmaba sesiones con un secreto de la
 * capa efímera del contenedor y el chat-service verificaba contra el volumen
 * → "handshake rechazado" para TODOS los usuarios aunque el login funcionase.
 *
 * SOLUCIÓN (paridad con mini-services/chat-service/lib/auth.ts):
 * la raíz del proyecto se resuelve por NEXOTI_ROOT (la exporta el
 * docker/entrypoint.sh como /app, y el init también la recibe) validando que
 * exista `<raíz>/db`; sin la variable se cae al cwd clásico, que en desarrollo
 * ES la raíz del repo. Así app y chat-service SIEMPRE convergen al mismo
 * archivo aunque el cwd difiera.
 */
import path from "node:path";
import { existsSync } from "node:fs";

/** Raíz del proyecto: NEXOTI_ROOT validada, o cwd como fallback (dev). */
export function projectRoot(): string {
  const env = process.env.NEXOTI_ROOT?.trim();
  if (env && existsSync(path.join(env, "db"))) return env;
  return process.cwd();
}

/** Ruta bajo `<raíz>/db/…` (secretos, auditoría, uploads, bitácora). */
export function dbPath(...segments: string[]): string {
  return path.join(projectRoot(), "db", ...segments);
}
