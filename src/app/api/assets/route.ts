// Nexo TI — API de activos · GET/POST /api/assets
// GET ?q=&type=&status=&siteId=&departmentId=&assignedToId= → { data, total }
import { NextRequest } from "next/server";
import { z } from "zod";
import { requireAdmin, requireStaff } from "@/lib/nexoti/auth";
import {
  db, ok, bad, serverError, logActivity, nextCode, parseDate, contains, currencyError,
} from "@/lib/nexoti/server";
import { LIFECYCLE_STAGES } from "@/lib/nexoti/constants";

const ASSET_TYPE_VALUES = [
  "computadora", "laptop", "impresora", "servidor", "equipo_red", "telefono", "otro",
] as const;
const ASSET_STATUS_VALUES = [
  "en_uso", "stock", "mantenimiento", "reparacion", "baja", "perdida",
] as const;
// (v4.0) la moneda ya NO es un enum fijo: se valida contra el catálogo dinámico
// (Administración → Monedas) con currencyError() — así GTQ y cualquier moneda
// activa de la organización son aceptadas.

// (v4.0, RF-67 / v5.1, RF-200) herramientas de acceso remoto — combo ampliado
const REMOTE_TOOL_VALUES = ["rustdesk", "anydesk", "teamviewer", "otro"] as const;
// (v5.1, RF-191) fases de negocio de la FSM (misma tabla que la API de lifecycle)
const LIFECYCLE_STAGE_KEYS = Object.keys(LIFECYCLE_STAGES) as [string, ...string[]];

/** Valida que osInstalls sea un JSON array válido de snapshots. */
function osInstallsError(raw: string): string | null {
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return "osInstalls debe ser un arreglo JSON";
    for (const item of parsed) {
      if (!item || typeof item !== "object" || typeof item.family !== "string") {
        return "Cada SO instalado requiere familyId y family";
      }
    }
    return null;
  } catch {
    return "osInstalls no es JSON válido";
  }
}

/** (v4.1, RF-72) Valida que images sea un JSON array de URLs /api/files (máx 5). */
function assetImagesError(raw: string): string | null {
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return "images debe ser un arreglo JSON";
    if (parsed.length > 5) return "Máximo 5 imágenes por activo";
    for (const u of parsed) {
      if (typeof u !== "string" || !/^\/api\/files\/[A-Za-z0-9]+$/.test(u)) {
        return "Cada imagen debe ser una URL /api/files/<id> (usa POST /api/uploads)";
      }
    }
    return null;
  } catch {
    return "images no es JSON válido";
  }
}

const createSchema = z.object({
  type: z.enum(ASSET_TYPE_VALUES),
  brand: z.string().max(80).nullish(),
  model: z.string().max(80).nullish(),
  serialNumber: z.string().max(80).nullish(),
  specifications: z.string().nullish(),
  remoteTool: z.enum(REMOTE_TOOL_VALUES).nullish(), // (v4.0, RF-67)
  remoteId: z.string().max(120).nullish(),          // (v4.0, RF-67)
  osInstalls: z.string().nullish()                  // (v4.0, RF-68) JSON snapshot
    .refine((v) => v == null || osInstallsError(v) === null, {
      message: "osInstalls debe ser un arreglo JSON válido",
    }),
  images: z.string().nullish()                       // (v4.1, RF-72) JSON [/api/files/<id>…]
    .refine((v) => v == null || assetImagesError(v) === null, {
      message: "images debe ser un arreglo JSON de URLs /api/files (máx 5)",
    }),
  status: z.enum(ASSET_STATUS_VALUES).default("en_uso"),
  location: z.string().max(120).nullish(),
  notes: z.string().max(2000).nullish(),
  purchaseDate: z.string().nullish(),
  purchaseCost: z.number().nonnegative().nullish(),
  warrantyUntil: z.string().nullish(),
  currency: z.string().max(10).default("GTQ"), // validada contra catálogo abajo
  assignedToId: z.string().nullish(),
  departmentId: z.string().nullish(),
  siteId: z.string().nullish(),
  // (v5.1, RF-189) identidad financiera y de ciclo de vida
  uuid: z.string().max(64).nullish(),             // UUID SMBIOS (único, validado abajo)
  assetTag: z.string().max(80).nullish(),
  supplierId: z.string().nullish(),               // validado abajo contra proveedores
  invoiceRef: z.string().max(120).nullish(),
  leaseEnd: z.string().nullish(),
  depreciationYears: z.number().int().positive().max(50).nullish(),
  residualValue: z.number().nonnegative().nullish(),
  lifecycleStage: z.enum(LIFECYCLE_STAGE_KEYS).optional(), // NOT NULL con default: no admite null
  // (v5.1, RF-200) etiqueta libre cuando remoteTool = "otro"
  remoteToolNote: z.string().max(80).nullish(),
});

export async function GET(req: NextRequest) {
  try {
    const guard = requireStaff(req);
    if (guard instanceof Response) return guard;
    const sp = req.nextUrl.searchParams;
    const q = sp.get("q")?.trim() ?? "";
    const type = sp.get("type");
    const status = sp.get("status");
    const siteId = sp.get("siteId");
    const departmentId = sp.get("departmentId");
    const assignedToId = sp.get("assignedToId");

    const where = {
      AND: [
        q
          ? {
              OR: [
                { code: contains(q) },
                { brand: contains(q) },
                { model: contains(q) },
                { serialNumber: contains(q) },
                { location: contains(q) },
                { remoteId: contains(q) }, // (v4.0, RF-67) búsqueda por ID remoto
              ],
            }
          : {},
        type ? { type } : {},
        status ? { status } : {},
        siteId ? { siteId } : {},
        departmentId ? { departmentId } : {},
        assignedToId ? { assignedToId } : {},
      ],
    };

    const data = await db.asset.findMany({
      where,
      orderBy: { code: "asc" },
      include: {
        assignedTo: { select: { id: true, name: true, position: true } },
        department: { select: { id: true, name: true } },
        site: { select: { id: true, name: true } },
        _count: { select: { tickets: true, tasks: true } },
        // (v5.1, RF-197) Última fusión APLICADA donde el activo fue absorbido:
        // alimenta el badge "Fusionado en <código>" de la lista.
        mergesAbsorbed: {
          where: { state: "aplicado" },
          take: 1,
          orderBy: { createdAt: "desc" },
          select: { survivor: { select: { id: true, code: true } } },
        },
      },
    });
    // (v5.1, RF-203) El secreto cifrado NUNCA viaja al cliente: la lista
    // expone el indicador hasRemotePassword y el código del survivor.
    const filas = data.map(({ remotePasswordEnc, mergesAbsorbed, ...rest }) => ({
      ...rest,
      hasRemotePassword: Boolean(remotePasswordEnc),
      mergedIntoCode: mergesAbsorbed[0]?.survivor?.code ?? null,
    }));
    return ok({ data: filas, total: filas.length });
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

    // (v4.0) moneda contra el catálogo dinámico (GTQ, USD, EUR, … las activas)
    const curErr = await currencyError(parsed.data.currency);
    if (curErr) return bad(curErr);

    const {
      purchaseDate, purchaseCost, warrantyUntil, leaseEnd,
      assignedToId, departmentId, siteId, uuid, supplierId, ...rest
    } = parsed.data;

    // (v5.1, RF-189) UUID SMBIOS único entre activos (identidad fuerte de fusión)
    if (uuid) {
      const dup = await db.asset.findUnique({ where: { uuid }, select: { id: true } });
      if (dup) return bad("Ya existe un activo con ese UUID de SMBIOS");
    }
    if (supplierId) {
      const sup = await db.supplier.findUnique({ where: { id: supplierId }, select: { id: true } });
      if (!sup) return bad("El proveedor indicado no existe");
    }

    const code = await nextCode("AST", "asset");
    const asset = await db.asset.create({
      data: {
        ...rest,
        code,
        purchaseDate: parseDate(purchaseDate) ?? null,
        purchaseCost: purchaseCost ?? null,
        warrantyUntil: parseDate(warrantyUntil) ?? null,
        leaseEnd: parseDate(leaseEnd) ?? null,
        uuid: uuid || null,
        supplierId: supplierId || null,
        assignedToId: assignedToId || null,
        departmentId: departmentId || null,
        siteId: siteId || null,
      },
      include: {
        assignedTo: { select: { id: true, name: true, position: true } },
        department: { select: { id: true, name: true } },
        site: { select: { id: true, name: true } },
        _count: { select: { tickets: true, tasks: true } },
      },
    });
    await logActivity({
      entity: "asset", entityId: asset.id, entityLabel: asset.code,
      action: "creado", details: parsed.data,
    });
    // (v5.1, RF-203) El secreto cifrado nunca viaja en la respuesta.
    const { remotePasswordEnc, ...assetSinSecreto } = asset;
    void remotePasswordEnc;
    return ok(assetSinSecreto, 201);
  } catch (e) {
    return serverError(e);
  }
}
