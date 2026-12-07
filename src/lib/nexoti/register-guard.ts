/**
 * Nexo TI — Guardas anti-abuso del auto-registro (v4.4.2, RF-100)
 *
 * El portal se publica en Internet: el alta de cuentas debe resistir bots y
 * spam sin depender de servicios externos (sin reCAPTCHA de terceros). Tres
 * capas, todas server-side:
 *
 *  1. **Captcha aritmético firmado** (GET /api/auth/captcha): el servidor
 *     emite "¿Cuánto es a + b?" con un token HMAC(answer|expira|nonce). El
 *     nonce se registra como consumido al validarlo → el reto es de UN SOLO
 *     uso y expira en 10 min. Un bot que no ejecuta JS-human no resuelve el
 *     reto; un script que lo resuelve una vez no puede repetir el token.
 *  2. **Rate-limit por IP**: ventana deslizante en memoria (mismo mecanismo
 *     que el login): registros 5/hora, captchas 30/10 min. 429 con minutos
 *     restantes.
 *  3. **Honeypot**: campo "website" oculto en el formulario — los bots lo
 *     rellenan, los humanos no lo ven.
 *
 * La clave HMAC es el secreto de sesiones (auth.getServerHmacKey): un solo
 * material de clave operado.
 */
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { getServerHmacKey } from "./auth";

const CAPTCHA_TTL_MS = 10 * 60 * 1000; // 10 minutos
const CAPTCHA_MAX = 30; // por 10 min por IP
const REGISTER_MAX = 5; // por hora por IP
const REGISTER_WINDOW_MS = 60 * 60 * 1000;
// v4.4.4 (RF-106): recuperación de contraseña — misma disciplina anti-abuso:
// un atacante no puede sondear cuentas ni bombardear correos/admins.
const FORGOT_MAX = 5; // por hora por IP
const FORGOT_WINDOW_MS = 60 * 60 * 1000;
// v4.4.5 (T401): staging de adjuntos del chat — 30 archivos / 10 min por USUARIO
// (la clave es el id de sesión, no la IP: detrás de un proxy todo el staff comparte
// IP). Coherente con el límite de 5 adjuntos/mensaje × 30 msg/min del servicio.
const CHAT_UPLOAD_MAX = 30; // por 10 min por usuario
const CHAT_UPLOAD_WINDOW_MS = 10 * 60 * 1000;
// v4.4.6 (RF-116/117): portal público — apertura de tickets y subida de
// adjuntos por IP (aquí sí es la IP: no hay sesión que ratelimitar).
const PORTAL_OPEN_MAX = 10; // tickets / hora por IP (anónimos)
const PORTAL_OPEN_WINDOW_MS = 60 * 60 * 1000;
const PORTAL_UPLOAD_MAX = 20; // archivos / 10 min por IP
const PORTAL_UPLOAD_WINDOW_MS = 10 * 60 * 1000;

// ---------- Rate-limit de ventana deslizante (en memoria, por IP) ----------

interface Limiter {
  hits: number[];
  max: number;
  windowMs: number;
}

const limiters = new Map<string, Limiter>();

function prune(l: Limiter, now: number): void {
  while (l.hits.length > 0 && now - l.hits[0] > l.windowMs) l.hits.shift();
}

/** true si el evento pasa; false si excede el límite (y NO se cuenta). */
export function rateAllow(
  key: string,
  kind: "captcha" | "register" | "forgot" | "chat-upload" | "portal-open" | "portal-upload"
): boolean {
  const now = Date.now();
  const spec =
    kind === "captcha"
      ? { max: CAPTCHA_MAX, windowMs: CAPTCHA_TTL_MS }
      : kind === "forgot"
        ? { max: FORGOT_MAX, windowMs: FORGOT_WINDOW_MS }
        : kind === "chat-upload"
          ? { max: CHAT_UPLOAD_MAX, windowMs: CHAT_UPLOAD_WINDOW_MS }
          : kind === "portal-upload"
            ? { max: PORTAL_UPLOAD_MAX, windowMs: PORTAL_UPLOAD_WINDOW_MS }
            : kind === "portal-open"
              ? { max: PORTAL_OPEN_MAX, windowMs: PORTAL_OPEN_WINDOW_MS }
              : { max: REGISTER_MAX, windowMs: REGISTER_WINDOW_MS };
  const mapKey = `${kind}:${key}`;
  let l = limiters.get(mapKey);
  if (!l) {
    l = { hits: [], ...spec };
    limiters.set(mapKey, l);
  }
  prune(l, now);
  if (l.hits.length >= l.max) return false;
  l.hits.push(now);
  // barrido ocasional del mapa completo (evita crecimiento indefinido)
  if (limiters.size > 5000) {
    for (const [k, v] of limiters) {
      prune(v, now);
      if (v.hits.length === 0) limiters.delete(k);
    }
  }
  return true;
}

/** Minutos hasta que la ventana se despeje (para el mensaje del 429). */
export function rateRetryMinutes(
  key: string,
  kind: "captcha" | "register" | "forgot" | "chat-upload" | "portal-open" | "portal-upload"
): number {
  const l = limiters.get(`${kind}:${key}`);
  if (!l || l.hits.length === 0) return 1;
  const oldest = l.hits[0]!;
  const windowMs =
    kind === "captcha" ? CAPTCHA_TTL_MS
      : kind === "forgot" ? FORGOT_WINDOW_MS
      : kind === "chat-upload" ? CHAT_UPLOAD_WINDOW_MS
      : kind === "portal-upload" ? PORTAL_UPLOAD_WINDOW_MS
      : kind === "portal-open" ? PORTAL_OPEN_WINDOW_MS
      : REGISTER_WINDOW_MS;
  return Math.max(1, Math.ceil((oldest + windowMs - Date.now()) / 60_000));
}

// ---------- Captcha aritmético firmado ----------

export interface CaptchaChallenge {
  question: string;
  token: string;
  expiresInMs: number;
}

const usedNonces = new Map<string, number>(); // nonce → expira (barrido perezoso)

function hmac(payload: string): string {
  return createHmac("sha256", getServerHmacKey()).update(payload).digest("base64url");
}

/** Emite un reto nuevo (la respuesta JAMÁS viaja al cliente). */
export function issueCaptcha(): CaptchaChallenge {
  const a = 2 + Math.floor(Math.random() * 8); // 2..9
  const b = 2 + Math.floor(Math.random() * 8); // 2..9
  const answer = a + b;
  const nonce = randomBytes(12).toString("hex");
  const expires = Date.now() + CAPTCHA_TTL_MS;
  const payload = `${answer}|${expires}|${nonce}`;
  return {
    question: `¿Cuánto es ${a} + ${b}? (verificación humana)`,
    token: `${Buffer.from(payload).toString("base64url")}.${hmac(payload)}`,
    expiresInMs: CAPTCHA_TTL_MS,
  };
}

/**
 * Valida el reto: firma + expiración + respuesta + uso único.
 * Devuelve null si es correcto, o un motivo humano si falla.
 */
export function verifyCaptcha(token: unknown, answer: unknown): string | null {
  if (typeof token !== "string" || typeof answer !== "number" || !Number.isFinite(answer)) {
    return "Resuelve la verificación humana";
  }
  const [body, sig] = token.split(".");
  if (!body || !sig) return "Verificación inválida — solicita un reto nuevo";
  let payload: string;
  try {
    payload = Buffer.from(body, "base64url").toString("utf8");
  } catch {
    return "Verificación inválida — solicita un reto nuevo";
  }
  const expected = hmac(payload);
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return "Verificación inválida — solicita un reto nuevo";
  }
  const [ansStr, expStr, nonce] = payload.split("|");
  const expires = Number(expStr);
  if (!ansStr || !expires || !nonce || Date.now() > expires) {
    return "La verificación expiró — solicita un reto nuevo";
  }
  if (usedNonces.has(nonce)) {
    return "La verificación ya fue usada — solicita un reto nuevo";
  }
  if (Number(ansStr) !== answer) {
    // la respuesta incorrecta TAMBIÉN consume el nonce (no hay segunda oportunidad con el mismo reto)
    usedNonces.set(nonce, expires);
    return "La respuesta de la verificación no es correcta";
  }
  usedNonces.set(nonce, expires);
  // barrido perezoso de nonces expirados
  if (usedNonces.size > 2000) {
    const now = Date.now();
    for (const [k, exp] of usedNonces) if (exp < now) usedNonces.delete(k);
  }
  return null;
}

/** IP del cliente desde los encabezados de proxy (fallback local). */
export function clientIpFromReq(req: Request): string {
  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) return fwd.split(",")[0]!.trim();
  return req.headers.get("x-real-ip") ?? "local";
}
