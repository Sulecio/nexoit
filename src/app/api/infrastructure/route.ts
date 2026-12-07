// Nexo TI — API de infraestructura · GET/POST /api/infrastructure
// GET ?q=&kind=&environment=&criticality=&status=&siteId= → { data, total }
import { NextRequest } from "next/server";
import { z } from "zod";
import { requireAdmin, requireStaff } from "@/lib/nexoti/auth";
import {
  db, ok, bad, serverError, logActivity, parseDate, contains,
} from "@/lib/nexoti/server";

const KIND_VALUES = [
  "servidor", "vm", "almacenamiento", "equipo_red", "base_datos", "aplicacion",
  "servicio", "dominio", "certificado", "dns", "hosting", "nube", "enlace",
] as const;
const ENVIRONMENT_VALUES = ["produccion", "staging", "desarrollo"] as const;
const CRITICALITY_VALUES = ["critica", "alta", "media", "baja"] as const;
const STATUS_VALUES = ["operativo", "degradado", "caido", "mantenimiento", "retirado"] as const;

/** Orden de criticidad: crítica primero (el sort se hace en JS) */
const CRITICALITY_ORDER: Record<string, number> = { critica: 0, alta: 1, media: 2, baja: 3 };

const listInclude = {
  responsibleUser: { select: { id: true, name: true, position: true } },
  supplier: { select: { id: true, name: true } },
  site: { select: { id: true, name: true } },
  parent: { select: { id: true, name: true, kind: true } },
  children: { select: { id: true, name: true, kind: true, status: true } },
  _count: { select: { tasks: true } },
};

const createSchema = z.object({
  name: z.string().trim().min(2, "El nombre debe tener al menos 2 caracteres").max(120),
  kind: z.enum(KIND_VALUES),
  environment: z.enum(ENVIRONMENT_VALUES).default("produccion"),
  criticality: z.enum(CRITICALITY_VALUES).default("media"),
  status: z.enum(STATUS_VALUES).default("operativo"),
  host: z.string().max(120).nullish(),
  ipAddress: z.string().max(60).nullish(),
  provider: z.string().max(120).nullish(),
  version: z.string().max(80).nullish(),
  responsibleUserId: z.string().nullish(),
  supplierId: z.string().nullish(),
  siteId: z.string().nullish(),
  parentId: z.string().nullish(),
  certificateExpiresAt: z.string().nullish(),
  lastBackupAt: z.string().nullish(),
  recoveryProcedure: z.string().max(4000).nullish(),
  notes: z.string().max(2000).nullish(),
  config: z.string().max(8000).nullish(),
});

export async function GET(req: NextRequest) {
  try {
    const guard = requireStaff(req);
    if (guard instanceof Response) return guard;
    const sp = req.nextUrl.searchParams;
    const q = sp.get("q")?.trim() ?? "";
    const kind = sp.get("kind");
    const environment = sp.get("environment");
    const criticality = sp.get("criticality");
    const status = sp.get("status");
    const siteId = sp.get("siteId");

    const where = {
      AND: [
        q
          ? {
              OR: [
                { name: contains(q) },
                { host: contains(q) },
                { ipAddress: contains(q) },
                { provider: contains(q) },
              ],
            }
          : {},
        kind ? { kind } : {},
        environment ? { environment } : {},
        criticality ? { criticality } : {},
        status ? { status } : {},
        siteId ? { siteId } : {},
      ],
    };

    const rows = await db.infraItem.findMany({
      where,
      orderBy: { name: "asc" },
      include: listInclude,
    });

    // Criticidad ascendente (crítica → baja) y, a igualdad, por nombre
    const data = [...rows].sort((a, b) => {
      const ca = CRITICALITY_ORDER[a.criticality] ?? 9;
      const cb = CRITICALITY_ORDER[b.criticality] ?? 9;
      if (ca !== cb) return ca - cb;
      return a.name.localeCompare(b.name, "es");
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
    const body = await req.json();
    const parsed = createSchema.safeParse(body);
    if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Datos inválidos");

    const {
      certificateExpiresAt, lastBackupAt,
      responsibleUserId, supplierId, siteId, parentId, ...rest
    } = parsed.data;

    // La dependencia padre debe existir
    if (parentId) {
      const parent = await db.infraItem.findUnique({
        where: { id: parentId },
        select: { id: true },
      });
      if (!parent) return bad("El elemento del que depende no existe");
    }

    const item = await db.infraItem.create({
      data: {
        ...rest,
        certificateExpiresAt: parseDate(certificateExpiresAt) ?? null,
        lastBackupAt: parseDate(lastBackupAt) ?? null,
        responsibleUserId: responsibleUserId || null,
        supplierId: supplierId || null,
        siteId: siteId || null,
        parentId: parentId || null,
      },
      include: listInclude,
    });
    await logActivity({
      entity: "infrastructure", entityId: item.id, entityLabel: item.name,
      action: "creado", details: parsed.data,
    });
    return ok(item, 201);
  } catch (e) {
    return serverError(e);
  }
}
