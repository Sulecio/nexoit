// Nexo TI — API de issues/incidentes (osTicket 2.0 Status Page) · GET/POST /api/issues
// GET ?q=&status=&severity= · POST genera código ISS-000N y crea la primera
// actualización con el estado inicial ("Incidente registrado")
import { NextRequest } from "next/server";
import { z } from "zod";
import { db, ok, bad, serverError, logActivity, contains } from "@/lib/nexoti/server";
import { logAudit } from "@/lib/nexoti/audit";
import { getSessionFromRequest, requireAdmin } from "@/lib/nexoti/auth";
import { ensureSeed } from "@/lib/nexoti/seed";

const issueStatuses = ["investigando", "identificado", "monitoreando", "resuelto"] as const;
const issueSeverities = ["critica", "alta", "media", "baja"] as const;

const serviceSchema = z.object({ name: z.string().min(1), status: z.string().min(1) });

const createSchema = z.object({
  title: z.string().min(5, "El título debe tener al menos 5 caracteres").max(140),
  description: z.string().max(2000).nullish(),
  status: z.enum(issueStatuses),
  severity: z.enum(issueSeverities).default("media"),
  impact: z.string().max(500).nullish(),
  services: z.union([z.string().max(4000), z.array(serviceSchema)]).nullish(),
});

/** Normaliza services a JSON string: [{name, status}] */
function normalizeServices(
  services: string | { name: string; status: string }[] | null | undefined
): string | null {
  if (!services) return null;
  if (Array.isArray(services)) return JSON.stringify(services);
  const s = services.trim();
  if (!s) return null;
  try {
    JSON.parse(s);
    return s;
  } catch {
    return null;
  }
}

export async function GET(req: NextRequest) {
  try {
    await ensureSeed();
    const sp = req.nextUrl.searchParams;
    const q = sp.get("q")?.trim() ?? "";
    const status = sp.get("status");
    const severity = sp.get("severity");
    const data = await db.issue.findMany({
      where: {
        AND: [
          q
            ? { OR: [{ title: contains(q) }, { description: contains(q) }, { code: contains(q) }] }
            : {},
          status ? { status } : {},
          severity ? { severity } : {},
        ],
      },
      orderBy: { createdAt: "desc" },
      include: { _count: { select: { updates: true, tickets: true } } },
    });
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
    const { description, impact, services, ...rest } = parsed.data;
    const code = `ISS-${String((await db.issue.count()) + 1).padStart(4, "0")}`;
    const issue = await db.issue.create({
      data: {
        code,
        ...rest,
        description: description || null,
        impact: impact || null,
        services: normalizeServices(services),
        ...(rest.status === "resuelto" ? { resolvedAt: new Date() } : {}),
        updates: {
          create: { status: rest.status, message: "Incidente registrado" },
        },
      },
      include: { _count: { select: { updates: true, tickets: true } } },
    });
    await logActivity({
      entity: "issue",
      entityId: issue.id,
      entityLabel: `${issue.code} · ${issue.title}`,
      action: "creado",
    });
    logAudit({
      user: session?.name ?? "sistema",
      role: session?.role ?? "sistema",
      action: "crear",
      entity: "incidencia",
      entityId: issue.code,
      details: issue.title,
    });
    return ok(issue, 201);
  } catch (e) {
    return serverError(e);
  }
}
