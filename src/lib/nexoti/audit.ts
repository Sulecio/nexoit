/**
 * Nexo TI — Bitácora de auditoría (v2.1)
 * Registro JSON en disco (db/audit/audit-log.json) de accesos y operaciones:
 * quién, qué acción, sobre qué entidad, cuándo y detalles.
 * - Ver la bitácora: requiere sesión (cualquier rol autenticado)
 * - Descargar / vaciar: requiere CLAVE MAESTRA verificada contra
 *   db/security/master-key.json (PBKDF2-SHA256, unidireccional)
 */
import { pbkdf2Sync, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { dbPath } from "@/lib/nexoti/paths";

// v4.4.4 (RF-104): rutas LAZY por NEXOTI_ROOT — antes eran constantes de
// módulo contra process.cwd(), que en Docker standalone es /app/app y dejaba
// la bitácora y el master-key en la capa efímera (se perdían al recrear el
// contenedor) en vez del volumen /app/db.
const auditDir = (): string => dbPath("audit");
const auditFile = (): string => path.join(auditDir(), "audit-log.json");
const masterKeyFile = (): string => dbPath("security", "master-key.json");
const MAX_ENTRIES = 5000; // se recortan las más antiguas

export interface AuditEntry {
  id: string;
  at: string; // ISO timestamp
  user: string; // nombre del usuario (o "anónimo"/"sistema")
  role: string; // admin | agente | solicitante | sistema | anónimo
  action: string; // login | login_fallido | logout | crear | actualizar | eliminar | exportar | vaciar | restablecer...
  entity: string; // auth | ticket | usuario | organización | artículo_kb | plantilla_correo | configuración | datos_demo...
  entityId?: string;
  details?: string;
}

interface AuditFile {
  version: 1;
  entries: AuditEntry[];
}

// v5.1.5 (RF-211): caché en memoria del archivo de auditoría. ANTES cada
// logAudit releía y re-parseaba el JSON COMPLETO (hasta 5.000 entradas,
// ~1,5-2 MB con indentación) para luego reescribirlo entero — por CADA
// acción auditable (login, cada llamada /api/v1, cada mutación de tickets,
// jobs…). AHORA: el archivo se lee una vez por proceso y logAudit solo
// hace push + escritura (sin releer). Las LECTURAS (readAudit/auditStats/
// auditFileBuffer) revalidan por mtime para no perder escrituras de
// procesos externos (p. ej. scripts/reseed.ts en su propio proceso).
let cacheAudit: AuditFile | null = null;
let cacheAuditMtimeMs = -1;
let cacheAuditExiste = false;

/** Estado actual del archivo (existe + mtime) sin lanzar nunca. */
function estadoArchivo(): { existe: boolean; mtimeMs: number } {
  try {
    const st = statSync(auditFile());
    return { existe: true, mtimeMs: st.mtimeMs };
  } catch {
    return { existe: false, mtimeMs: -1 };
  }
}

function ensureFile(): AuditFile {
  const st = estadoArchivo();
  if (cacheAudit && cacheAuditExiste === st.existe && st.mtimeMs === cacheAuditMtimeMs) {
    return cacheAudit;
  }
  if (!st.existe) {
    const empty: AuditFile = { version: 1, entries: [] };
    mkdirSync(auditDir(), { recursive: true });
    writeFileSync(auditFile(), JSON.stringify(empty, null, 2));
    cacheAudit = empty;
    cacheAuditExiste = true;
  } else {
    try {
      cacheAudit = JSON.parse(readFileSync(auditFile(), "utf8")) as AuditFile;
    } catch {
      cacheAudit = { version: 1, entries: [] };
    }
    cacheAuditExiste = true;
  }
  cacheAuditMtimeMs = estadoArchivo().mtimeMs;
  return cacheAudit;
}

function persist(file: AuditFile) {
  mkdirSync(auditDir(), { recursive: true });
  writeFileSync(auditFile(), JSON.stringify(file, null, 2));
  // La escritura movió el mtime: actualiza la firma de la caché para que la
  // propia escritura no invalide la coherencia (nosotros somos el escritor).
  const st = estadoArchivo();
  cacheAuditExiste = st.existe;
  cacheAuditMtimeMs = st.mtimeMs;
}

/** Registra un evento en la bitácora. Nunca lanza (la auditoría no debe romper la operación). */
export function logAudit(entry: Omit<AuditEntry, "id" | "at">): void {
  try {
    // Escritura propia: usa la caché sin revalidar mtime (nosotros somos el
    // último escritor conocido; una revalidación aquí restauraría el costo
    // de 1 stat por evento sin ganar coherencia).
    const file =
      cacheAudit ??
      (() => {
        const st = estadoArchivo();
        if (st.existe) {
          try {
            cacheAudit = JSON.parse(readFileSync(auditFile(), "utf8")) as AuditFile;
          } catch {
            cacheAudit = { version: 1, entries: [] };
          }
        } else {
          cacheAudit = { version: 1, entries: [] };
        }
        // Si el archivo no existía, persist() lo creará con esta entrada.
        cacheAuditExiste = st.existe;
        cacheAuditMtimeMs = st.mtimeMs;
        return cacheAudit;
      })();
    file.entries.push({ ...entry, id: randomUUID(), at: new Date().toISOString() });
    if (file.entries.length > MAX_ENTRIES) {
      file.entries = file.entries.slice(-MAX_ENTRIES);
    }
    persist(file);
  } catch (err) {
    console.error("[audit] no se pudo registrar:", err);
  }
}

export interface AuditQuery {
  limit?: number;
  offset?: number;
  q?: string; // búsqueda libre en user/entity/details
  action?: string;
}

export function readAudit(query: AuditQuery = {}): { entries: AuditEntry[]; total: number } {
  const file = ensureFile();
  let entries = [...file.entries].reverse(); // más recientes primero
  const q = query.q?.trim().toLowerCase();
  if (q) {
    entries = entries.filter(
      (e) =>
        e.user.toLowerCase().includes(q) ||
        e.entity.toLowerCase().includes(q) ||
        (e.details ?? "").toLowerCase().includes(q) ||
        e.action.toLowerCase().includes(q)
    );
  }
  if (query.action && query.action !== "todas") {
    entries = entries.filter((e) => e.action === query.action);
  }
  const total = entries.length;
  const offset = Math.max(0, query.offset ?? 0);
  const limit = Math.min(200, Math.max(1, query.limit ?? 50));
  return { entries: entries.slice(offset, offset + limit), total };
}

export function auditStats(): { total: number; lastAt: string | null } {
  const file = ensureFile();
  const last = file.entries[file.entries.length - 1];
  return { total: file.entries.length, lastAt: last?.at ?? null };
}

/** Vacía la bitácora (requiere clave maestra validada antes de llamar). */
export function clearAudit(): number {
  const file = ensureFile();
  const removed = file.entries.length;
  file.entries = [];
  persist(file);
  return removed;
}

export function auditFileBuffer(): Buffer {
  const file = ensureFile();
  return Buffer.from(JSON.stringify(file, null, 2), "utf8");
}

// ---------- Clave maestra (PBKDF2 unidireccional) ----------

interface MasterKeyFile {
  algorithm: string;
  iterations: number;
  keyLength: number;
  salt: string;
  hash: string;
}

/** Regenera el archivo de clave maestra con una nueva clave (rotación). */
export function rotateMasterKey(newKey: string): void {
  const salt = randomBytes(16).toString("hex");
  const hash = pbkdf2Sync(newKey, salt, 120000, 32, "sha256").toString("hex");
  const file: MasterKeyFile = { algorithm: "pbkdf2_sha256", iterations: 120000, keyLength: 32, salt, hash };
  mkdirSync(path.dirname(masterKeyFile()), { recursive: true });
  writeFileSync(
    masterKeyFile(),
    JSON.stringify(
      {
        ...file,
        purpose: "Clave maestra para operaciones restringidas (bitácora y datos destructivos)",
        warning: "La clave en claro no se almacena. Verificación unidireccional. Rotable desde Administración → Bitácora.",
        createdAt: new Date().toISOString(),
      },
      null,
      2
    )
  );
}

export function verifyMasterKey(key: string): boolean {
  try {
    const mk = JSON.parse(readFileSync(masterKeyFile(), "utf8")) as MasterKeyFile;
    if (mk.algorithm !== "pbkdf2_sha256") return false;
    const computed = pbkdf2Sync(key, mk.salt, mk.iterations, mk.keyLength, "sha256");
    const expected = Buffer.from(mk.hash, "hex");
    return computed.length === expected.length && timingSafeEqual(computed, expected);
  } catch {
    return false;
  }
}

/**
 * Cambia la clave maestra: exige la clave ACTUAL correcta y una nueva válida
 * (≥8 caracteres). Devuelve true si la rotación se aplicó.
 */
export function changeMasterKey(currentKey: string, newKey: string): boolean {
  if (!verifyMasterKey(currentKey)) return false;
  if (typeof newKey !== "string" || newKey.length < 8 || newKey.length > 128) return false;
  rotateMasterKey(newKey);
  return true;
}
