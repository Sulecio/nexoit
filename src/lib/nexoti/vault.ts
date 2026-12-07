/**
 * Nexo TI — Bóveda de credenciales remotas (v5.1, RF-203)
 *
 * Cifrado simétrico AES-256-GCM para la contraseña OPCIONAL de acceso remoto
 * de un activo (Asset.remotePasswordEnc). La bóveda es OPT-IN: por defecto el
 * campo es null y NADA se almacena.
 *
 * - La clave vive en `db/security/vault-key` (hex de 32 bytes), auto-generada
 *   en el primer uso con el MISMO patrón que el session-secret de auth.ts
 *   (mkdirSync + writeFileSync si no existe; ruta lazy por NEXOTI_ROOT vía
 *   dbPath para sobrevivir al Docker standalone).
 * - Formato del payload: `v1:<iv_b64>:<tag_b64>:<data_b64>`. El prefijo de
 *   versión deja espacio para rotar el algoritmo sin migrar datos viejos.
 * - decryptVault es tolerante a errores (devuelve null): un payload corrupto
 *   o una clave rotada NO tumba la conexión remota, solo la degrada a "sin
 *   contraseña" (el técnico la escribe a mano en su cliente).
 * - El plaintext NUNCA se loguea: los errores se reportan sin incluir el
 *   secreto ni el payload.
 */
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { dbPath } from "@/lib/nexoti/paths";

const VAULT_KEY_BYTES = 32; // AES-256

/** Ruta del archivo de clave (lazy: se resuelve por llamada, como session-secret). */
const vaultKeyFile = (): string => path.join(dbPath("security"), "vault-key");

/** Clave cacheada por proceso: el archivo se lee UNA vez por runtime. */
let cachedKey: Buffer | null = null;

function getVaultKey(): Buffer {
  if (cachedKey) return cachedKey;
  const file = vaultKeyFile();
  if (!existsSync(file)) {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, randomBytes(VAULT_KEY_BYTES).toString("hex"));
  }
  const key = Buffer.from(readFileSync(file, "utf8").trim(), "hex");
  if (key.length !== VAULT_KEY_BYTES) {
    // Clave corrupta: NO se regenera en silencio (perdería todo lo cifrado).
    // La ruta llamante devuelve 500 genérico; operación documentada: borrar el
    // archivo y re-guardar las contraseñas desde la ficha del activo.
    throw new Error("vault-key inválida: se esperaban 32 bytes en hex");
  }
  cachedKey = key;
  return key;
}

/** Cifra texto → `v1:<iv>:<tag>:<data>` (segmentos en base64). */
export function encryptVault(text: string): string {
  const iv = randomBytes(12); // GCM estándar: IV de 96 bits
  const cipher = createCipheriv("aes-256-gcm", getVaultKey(), iv);
  const data = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString("base64")}:${tag.toString("base64")}:${data.toString("base64")}`;
}

/**
 * Descifra `v1:<iv>:<tag>:<data>` → texto, o null si el payload está vacío,
 * corrupto o fue cifrado con otra clave. Nunca lanza.
 */
export function decryptVault(payload: string | null | undefined): string | null {
  if (!payload) return null;
  try {
    const [version, ivB64, tagB64, dataB64] = payload.split(":");
    if (version !== "v1" || !ivB64 || !tagB64 || !dataB64) return null;
    const decipher = createDecipheriv("aes-256-gcm", getVaultKey(), Buffer.from(ivB64, "base64"));
    decipher.setAuthTag(Buffer.from(tagB64, "base64"));
    const out = Buffer.concat([decipher.update(Buffer.from(dataB64, "base64")), decipher.final()]);
    return out.toString("utf8");
  } catch {
    // payload corrupto o clave rotada → degradar a "sin contraseña"
    return null;
  }
}
