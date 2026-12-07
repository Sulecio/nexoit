/**
 * Nexo TI — TOTP RFC 6238 (v4.7, RF-153: doble factor)
 * Implementación pura con node:crypto, SIN dependencias externas:
 *  - Secretos base32 (RFC 4648, sin padding) de 160 bits
 *  - HMAC-SHA1, 6 dígitos, paso de 30 s con tolerancia ±1 paso
 *  - Códigos de respaldo «XXXX-XXXX» con alfabeto sin caracteres ambiguos
 *    (sin 0/O ni 1/I), guardados en BD como hashes SHA-256 (nunca en claro).
 */
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/** Alfabeto base32 RFC 4648 (sin padding «=»). */
const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

/** Alfabeto de códigos de respaldo: base32 extendida SIN ambiguos 0/O/1/I. */
const BACKUP_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/** Longitud del código TOTP (dígitos). */
const TOTP_DIGITS = 6;

/** Paso del TOTP en segundos (RFC 6238). */
const TOTP_PERIOD_SECONDS = 30;

/**
 * Genera un secreto TOTP nuevo: 20 bytes aleatorios (160 bits, el estándar de
 * facto de Google Authenticator) codificados en base32 RFC 4648 sin padding.
 */
export function generateTotpSecret(): string {
  const bytes = randomBytes(20);
  let bits = 0;
  let value = 0;
  let output = "";
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

/** Decodifica base32 RFC 4648 (tolera minúsculas, espacios y padding). */
function base32Decode(input: string): Buffer {
  const clean = input.replace(/[\s=-]/g, "").toUpperCase();
  if (!clean || /[^A-Z2-7]/.test(clean)) {
    throw new Error("Secreto base32 inválido");
  }
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const char of clean) {
    value = (value << 5) | BASE32_ALPHABET.indexOf(char);
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

/** HOTP RFC 4226: HMAC-SHA1 sobre el contador de 8 bytes big-endian → 6 dígitos. */
function hotp(secret: Buffer, counter: number): string {
  const counterBuf = Buffer.alloc(8);
  counterBuf.writeUInt32BE(Math.floor(counter / 0x100000000), 0);
  counterBuf.writeUInt32BE(counter >>> 0, 4);
  const digest = createHmac("sha1", secret).update(counterBuf).digest();
  const offset = digest[digest.length - 1] & 0x0f;
  const binary =
    ((digest[offset] & 0x7f) << 24) |
    (digest[offset + 1] << 16) |
    (digest[offset + 2] << 8) |
    digest[offset + 3];
  return String(binary % 10 ** TOTP_DIGITS).padStart(TOTP_DIGITS, "0");
}

/**
 * Verifica un código TOTP de 6 dígitos contra el secreto base32.
 * - Limpia espacios del código ingresado (los autocompletadores de SMS/teclados
 *   móviles suelen colar separadores de miles).
 * - Tolerancia temporal: acepta `steps` pasos hacia atrás y adelante del
 *   contador actual (con el default, ±30 s, el margen habitual de desfase de
 *   reloj entre el teléfono y el servidor).
 * - Comparación timing-safe para no filtrar información del código esperado.
 */
export function verifyTotpCode(secret: string, code: string, windowSeconds = 30, steps = 1): boolean {
  const cleaned = (code ?? "").replace(/\s+/g, "");
  if (!/^\d{6}$/.test(cleaned)) return false;
  let key: Buffer;
  try {
    key = base32Decode(secret);
  } catch {
    return false;
  }
  if (key.length === 0) return false;
  const step = windowSeconds > 0 ? windowSeconds : TOTP_PERIOD_SECONDS;
  const counter = Math.floor(Date.now() / 1000 / step);
  const provided = Buffer.from(cleaned, "ascii");
  for (let delta = -steps; delta <= steps; delta++) {
    const candidateCounter = counter + delta;
    if (candidateCounter < 0) continue; // reloj antes de epoch: paso inexistente
    const candidate = Buffer.from(hotp(key, candidateCounter), "ascii");
    // timing-safe: longitud idéntica garantizada (ambos son de 6 dígitos)
    if (candidate.length === provided.length && timingSafeEqual(candidate, provided)) return true;
  }
  return false;
}

/**
 * Código TOTP vigente para `secret` en el paso actual (sin ventana de
 * tolerancia). Expuesto para pruebas E2E y herramientas internas — nunca se
 * usa en las rutas de API ni viaja al cliente.
 */
export function totpNow(secret: string, atMs: number = Date.now()): string {
  const key = base32Decode(secret);
  const counter = Math.floor(atMs / 1000 / TOTP_PERIOD_SECONDS);
  return hotp(key, counter);
}

/**
 * URI otpauth:// lista para renderizar un QR escaneable por Google
 * Authenticator / Authy / Aegis: `otpauth://totp/Nexo%20TI:<account>?secret=…`
 */
export function otpauthUri(secret: string, account: string, issuer = "Nexo TI"): string {
  const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(account)}`;
  // encodeURIComponent (no URLSearchParams) para que el espacio del issuer
  // viaje como %20, el formato canónico de las apps autenticadoras.
  const params = [
    `secret=${encodeURIComponent(secret)}`,
    `issuer=${encodeURIComponent(issuer)}`,
    "algorithm=SHA1",
    "digits=6",
    "period=30",
  ].join("&");
  return `otpauth://totp/${label}?${params}`;
}

/**
 * Genera `n` códigos de respaldo con formato `XXXX-XXXX` (32 bits de
 * entropía cada uno) usando un alfabeto sin 0/O y 1/I para evitar
 * transcripciones ambiguas. Se muestran UNA sola vez al habilitar el 2FA.
 */
export function generateBackupCodes(n = 8): string[] {
  const codes: string[] = [];
  for (let i = 0; i < n; i++) {
    const bytes = randomBytes(8);
    let code = "";
    for (const byte of bytes) {
      code += BACKUP_ALPHABET[byte % BACKUP_ALPHABET.length];
    }
    codes.push(`${code.slice(0, 4)}-${code.slice(4)}`);
  }
  return codes;
}

/**
 * Hash SHA-256 (hex) de un código de respaldo NORMALIZADO: sin guiones y en
 * minúsculas. Así el usuario puede ingresarlo con o sin guion y en cualquier
 * combinación de mayúsculas/minúsculas, y en BD nunca queda el código en claro.
 */
export function hashBackupCode(code: string): string {
  const normalized = (code ?? "").replace(/[\s-]/g, "").toLowerCase();
  return createHash("sha256").update(normalized, "utf8").digest("hex");
}
