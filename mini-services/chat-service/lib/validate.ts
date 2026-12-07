/**
 * Nexo TI — chat-service · Validación y anti-abuso (v3.0, plan §5.3–§5.5)
 *
 * - sanitizeBody: trim, máx 4000, sin caracteres de control, neutralización
 *   HTML (el body se guarda NEUTRALIZADO: defensa server-side contra XSS
 *   almacenado además del escape de React) y colapso de saltos.
 * - SlidingWindowLimiter: rate-limit en memoria (por defecto 30 msg/min por
 *   usuario; el plan §5.5 contempla 20 — se deja configurable por entorno).
 * - Allowlist de eventos: solo existen handlers para los eventos permitidos;
 *   cualquier otro evento se ignora y se registra (observabilidad).
 */

/** Eventos que el cliente puede emitir (catálogo plan §5.2, fase F1). */
export const ALLOWED_CLIENT_EVENTS = new Set([
  "channel:join",
  "channel:leave",
  "message:send",
  "message:read",
  "typing:start",
  "typing:stop",
  "presence:sync",
]);

/** Formato cuid de Prisma (ids de canal/mensaje/usuario). */
export const CUID_RE = /^c[a-z0-9]{20,32}$/;
/** stagingId emitido por POST /api/chat/upload (mismo generador cuid). */
export const STAGING_RE = /^c[a-z0-9]{10,40}$/;

export const MAX_BODY_LENGTH = 4000;
export const MAX_ATTACHMENTS_PER_MESSAGE = 5; // plan §4.3

/**
 * Sanitiza el cuerpo de un mensaje (plan §5.4):
 *  1. debe ser string
 *  2. strip de caracteres de control excepto \n y \t (anti log-forging)
 *  3. trim + rechazo de vacíos
 *  4. longitud UTF-16 ≤ 4000
 *  5. neutralización de < > & " ' (entidades HTML)
 *  6. colapsar >2 saltos de línea consecutivos a 2
 */
export function sanitizeBody(raw: unknown): { ok: true; body: string } | { ok: false; error: string } {
  if (typeof raw !== "string") return { ok: false, error: "body_invalido" };
  let s = raw.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "");
  s = s.trim();
  if (!s.length) return { ok: false, error: "body_invalido" };
  if (s.length > MAX_BODY_LENGTH) return { ok: false, error: "body_demasiado_largo" };
  s = s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
  s = s.replace(/\n{3,}/g, "\n\n");
  return { ok: true, body: s };
}

/** Limitador por ventana deslizante en memoria (anti-ruido, plan §5.5). */
export class SlidingWindowLimiter {
  private hits = new Map<string, number[]>();

  constructor(
    private readonly max: number,
    private readonly windowMs: number,
    private readonly maxKeys = 10_000
  ) {}

  /** true si la acción está permitida; false si se agotó la ventana. */
  allow(key: string): boolean {
    const now = Date.now();
    const recent = (this.hits.get(key) ?? []).filter((t) => now - t < this.windowMs);
    if (recent.length >= this.max) {
      this.hits.set(key, recent);
      if (this.hits.size > this.maxKeys) this.prune(now);
      return false;
    }
    recent.push(now);
    this.hits.set(key, recent);
    if (this.hits.size > this.maxKeys) this.prune(now);
    return true;
  }

  private prune(now: number): void {
    for (const [key, times] of this.hits) {
      const alive = times.filter((t) => now - t < this.windowMs);
      if (alive.length === 0) this.hits.delete(key);
      else this.hits.set(key, alive);
    }
  }
}

/** Genera un id estilo cuid (mismo formato que Prisma) para adjuntos en disco. */
export function newCuid(): string {
  // hex de 24 caracteres: subconjunto válido del alfabeto cuid
  return "c" + Array.from({ length: 24 }, () => "0123456789abcdef"[Math.floor(Math.random() * 16)]).join("");
}
