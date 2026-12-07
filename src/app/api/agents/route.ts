// Nexo TI — API de agentes de inventario (v5.1, RF-194) · GET/POST /api/agents
// GET  (admin/root) → lista de AgentRegistry con activo vinculado y conteo de
//      snapshots, ordenada por lastSeenAt desc.
// POST (admin/root) { name, platform? } → crea el agente y devuelve el token
//      plano UNA sola vez (en BD solo vive su SHA-256 + prefijo de 8 chars).
import { NextRequest } from "next/server";
import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { requireAdmin } from "@/lib/nexoti/auth";
import { db, ok, bad, serverError, logActivity } from "@/lib/nexoti/server";

const PLATFORM_VALUES = ["windows", "linux", "macos"] as const;

const createSchema = z.object({
  name: z.string().trim().min(2, "El nombre requiere al menos 2 caracteres").max(80),
  platform: z.enum(PLATFORM_VALUES).optional(),
});

export async function GET(req: NextRequest) {
  try {
    const guard = requireAdmin(req);
    if (guard instanceof Response) return guard;

    const agents = await db.agentRegistry.findMany({
      orderBy: [{ lastSeenAt: { sort: "desc", nulls: "last" } }, { createdAt: "desc" }],
      include: {
        asset: { select: { id: true, code: true, type: true } },
        _count: { select: { snapshots: true } },
      },
    });
    return ok({ data: agents, total: agents.length });
  } catch (e) {
    return serverError(e);
  }
}

export async function POST(req: NextRequest) {
  try {
    const guard = requireAdmin(req);
    if (guard instanceof Response) return guard;
    const body = await req.json();
    const parsed = createSchema.safeParse(body);
    if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Datos inválidos");

    // Token del agente: "nxa_" + 48 caracteres hex (crypto random). En BD solo
    // se guarda sha256(token) + los primeros 8 chars como prefijo legible —
    // el token plano se muestra ESTA única vez y no se puede recuperar.
    const token = `nxa_${randomBytes(24).toString("hex")}`;
    const tokenHash = createHash("sha256").update(token).digest("hex");
    const tokenPrefix = token.slice(0, 8);

    const agent = await db.agentRegistry.create({
      data: {
        name: parsed.data.name,
        platform: parsed.data.platform ?? null,
        tokenHash,
        tokenPrefix,
      },
    });
    await logActivity({
      entity: "agent", entityId: agent.id, entityLabel: agent.name,
      action: "creado", details: { platform: parsed.data.platform ?? null },
    });
    return ok(
      {
        id: agent.id,
        name: agent.name,
        tokenPrefix: agent.tokenPrefix,
        token,
        advertencia:
          "Guarda este token AHORA en un lugar seguro: por diseño no volverá a mostrarse. " +
          "Si se pierde, deberás eliminar el agente y crear uno nuevo. Configúralo en el " +
          "equipo como variable de entorno NEXOTI_TOKEN (junto con NEXOTI_URL) antes de " +
          "ejecutar el script del agente.",
      },
      201,
    );
  } catch (e) {
    return serverError(e);
  }
}
