/**
 * Nexo TI — mcp-server · Núcleo compartido (v5.0, RF-177)
 *
 * - resolveProjectRoot(): mismo criterio agnóstico al motor que el chat-service
 *   (NEXOTI_ROOT o ../../ validando que exista <raíz>/db) — la divergencia de
 *   raíces fue la causa raíz del «chat no conecta» de Docker (RF-104).
 * - SlidingWindowLimiter: rate-limit por ventana deslizante (réplica).
 * - logAudit(): réplica fiel del formato de la bitácora de la app
 *   (db/audit/audit-log.json) para que las invociones MCP aparezcan en la
 *   MISMA vista de auditoría de la consola. Best-effort: jamás lanza.
 * - Cliente de la app: reenvío del Bearer del llamador a /api/v1/* (hereda
 *   scopes, cuotas mensuales, rate-limit por token, telemetría por endpoint
 *   y auditoría «api» ya construidas) + resolución de identidad por
 *   GET /api/v1/me con caché de 60 s por hash del token.
 */
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

// ---------- Raíz del proyecto (patrón RF-104) ----------

export function resolveProjectRoot(): string | null {
  const root = process.env.NEXOTI_ROOT?.trim() || path.resolve(process.cwd(), "..", "..");
  return existsSync(path.join(root, "db")) ? root : null;
}

// ---------- Rate-limit (réplica chat-service) ----------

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

// ---------- Bitácora (réplica del formato de la app) ----------

export interface AuditEntry {
  id: string;
  at: string;
  user: string;
  role: string;
  action: string;
  entity: string;
  entityId?: string;
  details?: string;
}

interface AuditFile {
  version: 1;
  entries: AuditEntry[];
}

function auditFile(): string | null {
  const root = resolveProjectRoot();
  return root ? path.join(root, "db", "audit", "audit-log.json") : null;
}

function readAuditFile(file: string): AuditFile {
  try {
    return JSON.parse(readFileSync(file, "utf8")) as AuditFile;
  } catch {
    return { version: 1, entries: [] };
  }
}

const MAX_ENTRIES = 5000;

/** Registra una invocación MCP en la bitácora unificada. Nunca lanza. */
export function logAudit(entry: Omit<AuditEntry, "id" | "at">): void {
  try {
    const file = auditFile();
    if (!file) return;
    const data = readAuditFile(file);
    data.entries.push({ ...entry, id: randomUUID(), at: new Date().toISOString() });
    if (data.entries.length > MAX_ENTRIES) data.entries = data.entries.slice(-MAX_ENTRIES);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify(data, null, 2));
  } catch (err) {
    console.error("[mcp-server] no se pudo registrar en la bitácora:", err);
  }
}

// ---------- Cliente de la app (reenvío /api/v1/*) ----------

/** URL base de la app Next (el único borde público es el gateway). */
export const APP_BASE = process.env.NEXOTI_APP_URL?.trim() || "http://127.0.0.1:3000";

export interface AppUser {
  id: string;
  name: string;
  email: string;
  role: string;
  isBot?: boolean;
  tokenPrefix: string;
  scopes: string[];
}

interface CachedIdentity {
  user: AppUser | null;
  cachedAt: number;
}

const IDENTITY_TTL_MS = 60_000;
const identityCache = new Map<string, CachedIdentity>();

/** Extrae "Bearer <t>" del header Authorization; null si no aplica. */
export function readBearer(req: Request): string | null {
  const auth = req.headers.get("authorization");
  if (!auth?.startsWith("Bearer ")) return null;
  const token = auth.slice(7).trim();
  return token || null;
}

/**
 * Resuelve la identidad del token personal llamando a GET /api/v1/me de la
 * app con el MISMO token (caché 60 s por hash). Devuelve null si el token es
 * inválido/revocado/expirado o la app no responde.
 */
export async function resolveTokenUser(token: string): Promise<AppUser | null> {
  const key = createHash("sha256").update(token).digest("hex").slice(0, 24);
  const cached = identityCache.get(key);
  if (cached && Date.now() - cached.cachedAt < IDENTITY_TTL_MS) return cached.user;
  let user: AppUser | null = null;
  try {
    const res = await fetch(`${APP_BASE}/api/v1/me`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(10_000),
    });
    if (res.ok) {
      const json = (await res.json()) as {
        data?: { user?: AppUser; token?: { prefix?: string; scopes?: string[] } };
        user?: AppUser;
        token?: { prefix?: string; scopes?: string[] };
      };
      const u = json.data?.user ?? json.user;
      const tok = json.data?.token ?? json.token;
      if (u?.id) {
        user = {
          id: u.id,
          name: u.name,
          email: u.email,
          role: u.role,
          tokenPrefix: tok?.prefix ?? "—",
          scopes: Array.isArray(tok?.scopes) ? (tok!.scopes as string[]) : [],
        };
      }
    }
  } catch {
    user = null; // app caída o inalcanzable → fail-closed
  }
  identityCache.set(key, { user, cachedAt: Date.now() });
  if (identityCache.size > 1000) identityCache.clear();
  return user;
}

/** Resultado de un reenvío a la app. */
export interface AppCall {
  status: number;
  body: unknown;
}

/**
 * Reenvía una petición a /api/v1/* de la app CON el token del llamador:
 * la REST aplica scope, cuota, rate-limit por token, telemetría por endpoint
 * y auditoría «api». El MCP es una capa de contrato que angosta, nunca ensancha.
 */
export async function callApp(
  token: string,
  method: "GET" | "POST" | "PATCH",
  pathname: string,
  body?: unknown
): Promise<AppCall> {
  const init: RequestInit = {
    method,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    signal: AbortSignal.timeout(30_000),
  };
  if (body !== undefined) init.body = JSON.stringify(body);
  try {
    const res = await fetch(`${APP_BASE}${pathname}`, init);
    let parsed: unknown = null;
    const text = await res.text();
    if (text) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = { raw: text.slice(0, 2000) };
      }
    }
    return { status: res.status, body: parsed };
  } catch (err) {
    return { status: 503, body: { error: `La app no responde (${String(err).slice(0, 120)})` } };
  }
}

/** true si el rol es personal TI (agente o admin). */
export function isStaff(role: string): boolean {
  return role === "agente" || role === "admin";
}
