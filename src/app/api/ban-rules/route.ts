// Nexo TI — API de reglas de baneo de remitentes (osTicket banlist) · GET/POST /api/ban-rules
import { NextRequest } from "next/server";
import { z } from "zod";
import { db, ok, bad, serverError, logActivity } from "@/lib/nexoti/server";
import { logAudit } from "@/lib/nexoti/audit";
import { getSessionFromRequest, requireAdmin, requireStaff } from "@/lib/nexoti/auth";
import { ensureSeed } from "@/lib/nexoti/seed";

const createSchema = z.object({
  type: z.enum(["email", "dominio", "asunto"]),
  pattern: z.string().min(3, "El patrón debe tener al menos 3 caracteres").max(200),
  reason: z.string().max(280).nullish(),
  active: z.boolean().default(true),
});

export async function GET(req: Request) {
  try {
    const guard = requireStaff(req);
    if (guard instanceof Response) return guard;
    await ensureSeed();
    const data = await db.banRule.findMany({ orderBy: { createdAt: "desc" } });
    return ok({ data, total: data.length });
  } catch (e) {
    return serverError(e);
  }
}

export async function POST(req: NextRequest) {
  try {
    const guard = requireAdmin(req);
    if (guard instanceof Response) return guard;
    await ensureSeed();
    const session = getSessionFromRequest(req);
    const parsed = createSchema.safeParse(await req.json());
    if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Datos inválidos");
    const { reason, ...rest } = parsed.data;
    const rule = await db.banRule.create({ data: { ...rest, reason: reason || null } });
    await logActivity({
      entity: "banRule",
      entityId: rule.id,
      entityLabel: `${rule.type}: ${rule.pattern}`,
      action: "creado",
    });
    logAudit({
      user: session?.name ?? "sistema",
      role: session?.role ?? "sistema",
      action: "crear",
      entity: "regla de baneo",
      entityId: rule.id,
      details: `${rule.type}: ${rule.pattern}`,
    });
    return ok(rule, 201);
  } catch (e) {
    return serverError(e);
  }
}
