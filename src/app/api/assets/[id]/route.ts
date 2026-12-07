// Nexo TI — API de activo individual · GET/PATCH/DELETE /api/assets/[id]
// (v5.1, RF-190/191/192/197/202/203) El GET devuelve el activo CON sus
// colecciones del inventario vivo (components, softwareInstalled,
// networkInterfaces, lifecycleEvents, remoteConnections) en UNA consulta —
// la ficha del activo no hace N+1. costEvents (dinero) solo para admin
// (RBAC financiero RF-192); el secreto remotePasswordEnc NUNCA viaja: se
// reemplaza por el indicador hasRemotePassword, y mergedIntoCode expone la
// última fusión aplicada donde este activo fue absorbido (badge de la lista).
import { NextRequest } from "next/server";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { requireAdmin, requireStaff } from "@/lib/nexoti/auth";
import {
  db, ok, bad, notFound, serverError, logActivity, parseDate, currencyError,
} from "@/lib/nexoti/server";
import { LIFECYCLE_STAGES } from "@/lib/nexoti/constants";

const ASSET_TYPE_VALUES = [
  "computadora", "laptop", "impresora", "servidor", "equipo_red", "telefono", "otro",
] as const;
const ASSET_STATUS_VALUES = [
  "en_uso", "stock", "mantenimiento", "reparacion", "baja", "perdida",
] as const;
// (v4.0) moneda validada contra el catálogo dinámico con currencyError()

// (v4.0, RF-67 / v5.1, RF-200) herramientas de acceso remoto — combo ampliado
const REMOTE_TOOL_VALUES = ["rustdesk", "anydesk", "teamviewer", "otro"] as const;
// (v5.1, RF-191) fases de negocio de la FSM (misma tabla que la API de lifecycle)
const LIFECYCLE_STAGE_KEYS = Object.keys(LIFECYCLE_STAGES) as [string, ...string[]];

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

const updateSchema = z.object({
  type: z.enum(ASSET_TYPE_VALUES).optional(),
  brand: z.string().max(80).nullish(),
  model: z.string().max(80).nullish(),
  serialNumber: z.string().max(80).nullish(),
  specifications: z.string().nullish(),
  remoteTool: z.enum(REMOTE_TOOL_VALUES).nullish(), // (v4.0, RF-67)
  remoteId: z.string().max(120).nullish(),          // (v4.0, RF-67)
  osInstalls: z.string().nullish(),                  // (v4.0, RF-68) JSON snapshot
  images: z.string().nullish()                       // (v4.1, RF-72) JSON [/api/files/<id>…]
    .refine((v) => v == null || assetImagesError(v) === null, {
      message: "images debe ser un arreglo JSON de URLs /api/files (máx 5)",
    }),
  status: z.enum(ASSET_STATUS_VALUES).optional(),
  location: z.string().max(120).nullish(),
  notes: z.string().max(2000).nullish(),
  purchaseDate: z.string().nullish(),
  purchaseCost: z.number().nonnegative().nullish(),
  warrantyUntil: z.string().nullish(),
  currency: z.string().max(10).optional(), // validada contra catálogo abajo
  assignedToId: z.string().nullish(),
  departmentId: z.string().nullish(),
  siteId: z.string().nullish(),
  // (v5.1, RF-189) identidad financiera y de ciclo de vida
  uuid: z.string().max(64).nullish(),
  assetTag: z.string().max(80).nullish(),
  supplierId: z.string().nullish(),
  invoiceRef: z.string().max(120).nullish(),
  leaseEnd: z.string().nullish(),
  depreciationYears: z.number().int().positive().max(50).nullish(),
  residualValue: z.number().nonnegative().nullish(),
  lifecycleStage: z.enum(LIFECYCLE_STAGE_KEYS).optional(), // NOT NULL con default; lo normal es POST /lifecycle
  // (v5.1, RF-200) etiqueta libre cuando remoteTool = "otro"
  remoteToolNote: z.string().max(80).nullish(),
});

type Params = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, { params }: Params) {
  try {
    const guard = requireStaff(_req);
    if (guard instanceof Response) return guard;
    const { id } = await params;
    const asset = await db.asset.findUnique({
      where: { id },
      include: {
        assignedTo: {
          include: {
            department: { select: { id: true, name: true } },
            site: { select: { id: true, name: true } },
          },
        },
        department: true,
        site: true,
        tickets: {
          select: {
            id: true, code: true, title: true, status: true,
            priority: true, createdAt: true, resolvedAt: true,
          },
          orderBy: { createdAt: "desc" },
        },
        tasks: {
          select: {
            id: true, title: true, type: true, status: true,
            dueDate: true, completedAt: true, recurrence: true,
          },
          orderBy: [{ dueDate: { sort: "desc", nulls: "last" } }],
        },
        _count: { select: { tickets: true, tasks: true } },
        // ---- v5.1: colecciones del inventario vivo (una sola consulta) ----
        components: { orderBy: [{ kind: "asc" }, { name: "asc" }] }, // (RF-190)
        softwareInstalled: { orderBy: { name: "asc" } },             // (RF-190)
        networkInterfaces: { orderBy: { lastSeenAt: "desc" } },      // (RF-190)
        lifecycleEvents: {                                          // (RF-191)
          take: 50, orderBy: { createdAt: "desc" },
          include: {
            actor: { select: { id: true, name: true } },
            ticket: { select: { id: true, code: true, title: true } },
          },
        },
        remoteConnections: {                                        // (RF-202)
          take: 10, orderBy: { createdAt: "desc" },
          include: { user: { select: { id: true, name: true } } },
        },
        // Última fusión APLICADA donde este activo fue el absorbido (RF-197):
        // solo el código del survivor para el badge "Fusionado en …".
        mergesAbsorbed: {
          where: { state: "aplicado" },
          take: 1,
          orderBy: { createdAt: "desc" },
          select: { survivor: { select: { id: true, code: true } } },
        },
        // (RF-192) Se consulta siempre pero SOLO se expone a administradores.
        costEvents: {
          orderBy: [{ date: "desc" }, { createdAt: "desc" }],
          select: {
            id: true, kind: true, amount: true, currency: true, date: true,
            reference: true, notes: true,
            supplier: { select: { id: true, name: true } },
          },
        },
      },
    });
    if (!asset) return notFound("Activo no encontrado");

    // (v5.1, RF-203) El secreto cifrado NUNCA viaja al cliente: indicador.
    // (v5.1, RF-192) El dinero solo para admin (mismo gate que /financials).
    const { remotePasswordEnc, costEvents, mergesAbsorbed, ...rest } = asset;
    const esAdmin = guard.role === "admin";
    return ok({
      ...rest,
      hasRemotePassword: Boolean(remotePasswordEnc),
      mergedIntoCode: mergesAbsorbed[0]?.survivor?.code ?? null,
      ...(esAdmin ? { costEvents } : {}),
    });
  } catch (e) {
    return serverError(e);
  }
}

export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    const guard = requireAdmin(req);
    if (guard instanceof Response) return guard;
    const { id } = await params;
    const body = await req.json();
    const parsed = updateSchema.safeParse(body);
    if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Datos inválidos");

    // (v4.0) moneda contra el catálogo dinámico (solo si viene en el body)
    const curErr = await currencyError(parsed.data.currency);
    if (curErr) return bad(curErr);

    const existing = await db.asset.findUnique({
      where: { id },
      include: {
        assignedTo: { select: { name: true } },
        site: { select: { name: true } },
      },
    });
    if (!existing) return notFound("Activo no encontrado");

    const {
      purchaseDate, purchaseCost, warrantyUntil, leaseEnd,
      assignedToId, departmentId, siteId, uuid, supplierId, ...rest
    } = parsed.data;

    // Solo se actualizan los campos presentes en el body:
    // undefined = no tocar · null/"" = limpiar el valor
    const data: Prisma.AssetUncheckedUpdateInput = { ...rest };
    if (parsed.data.purchaseDate !== undefined) data.purchaseDate = parseDate(purchaseDate) ?? null;
    if (parsed.data.purchaseCost !== undefined) data.purchaseCost = purchaseCost ?? null;
    if (parsed.data.warrantyUntil !== undefined) data.warrantyUntil = parseDate(warrantyUntil) ?? null;
    if (parsed.data.leaseEnd !== undefined) data.leaseEnd = parseDate(leaseEnd) ?? null;
    if (parsed.data.assignedToId !== undefined) data.assignedToId = assignedToId || null;
    if (parsed.data.departmentId !== undefined) data.departmentId = departmentId || null;
    if (parsed.data.siteId !== undefined) data.siteId = siteId || null;
    if (parsed.data.uuid !== undefined) {
      // (v5.1, RF-189) UUID SMBIOS único entre activos (identidad fuerte de fusión)
      if (uuid) {
        const dup = await db.asset.findFirst({ where: { uuid, id: { not: id } }, select: { id: true } });
        if (dup) return bad("Ya existe un activo con ese UUID de SMBIOS");
      }
      data.uuid = uuid || null;
    }
    if (parsed.data.supplierId !== undefined) {
      if (supplierId) {
        const sup = await db.supplier.findUnique({ where: { id: supplierId }, select: { id: true } });
        if (!sup) return bad("El proveedor indicado no existe");
      }
      data.supplierId = supplierId || null;
    }

    const asset = await db.asset.update({
      where: { id },
      data,
      include: {
        assignedTo: { select: { id: true, name: true, position: true } },
        department: { select: { id: true, name: true } },
        site: { select: { id: true, name: true } },
        _count: { select: { tickets: true, tasks: true } },
      },
    });
    await logActivity({
      entity: "asset", entityId: id, entityLabel: asset.code,
      action: "actualizado", details: parsed.data,
    });

    // (v5.1, RF-191) Timeline de ciclo de vida: los cambios de asignación y de
    // ubicación quedan en el historial del activo. Fire-and-forget: el historial
    // es valor agregado y su fallo NO revierte la edición del activo.
    try {
      const nextAssigned = parsed.data.assignedToId !== undefined ? (assignedToId || null) : existing.assignedToId;
      if (nextAssigned !== existing.assignedToId) {
        let nuevoNombre = "Sin asignar";
        if (nextAssigned) {
          const u = await db.user.findUnique({ where: { id: nextAssigned }, select: { name: true } });
          nuevoNombre = u?.name ?? "Sin asignar";
        }
        await db.lifecycleEvent.create({
          data: {
            assetId: id,
            kind: "asignacion",
            fromValue: existing.assignedTo?.name ?? null,
            toValue: nuevoNombre,
            actorId: guard.id,
          },
        });
      }
      const nextSite = parsed.data.siteId !== undefined ? (siteId || null) : existing.siteId;
      const nextLocation = parsed.data.location !== undefined ? (parsed.data.location || null) : existing.location;
      if (nextSite !== existing.siteId || nextLocation !== existing.location) {
        let nombreSitioNuevo: string | null = null;
        if (nextSite && nextSite !== existing.siteId) {
          const s = await db.site.findUnique({ where: { id: nextSite }, select: { name: true } });
          nombreSitioNuevo = s?.name ?? null;
        } else if (nextSite) {
          nombreSitioNuevo = existing.site?.name ?? null;
        }
        const etiqueta = (loc: string | null, sitio: string | null) =>
          [loc, sitio].filter(Boolean).join(" / ") || null;
        await db.lifecycleEvent.create({
          data: {
            assetId: id,
            kind: "ubicacion",
            fromValue: etiqueta(existing.location, existing.site?.name ?? null),
            toValue: etiqueta(nextLocation ?? null, nombreSitioNuevo),
            actorId: guard.id,
          },
        });
      }
    } catch {
      // historial best-effort (documentado en la bitácora del blackboard)
    }
    // (v5.1, RF-203) El secreto cifrado nunca viaja en la respuesta.
    const { remotePasswordEnc, ...assetSinSecreto } = asset;
    void remotePasswordEnc;
    return ok(assetSinSecreto);
  } catch (e) {
    return serverError(e);
  }
}

export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    const guard = requireAdmin(_req);
    if (guard instanceof Response) return guard;
    const { id } = await params;
    const existing = await db.asset.findUnique({ where: { id } });
    if (!existing) return notFound("Activo no encontrado");
    await db.asset.delete({ where: { id } });
    await logActivity({
      entity: "asset", entityId: id, entityLabel: existing.code, action: "eliminado",
    });
    return ok({ deleted: true });
  } catch (e) {
    return serverError(e);
  }
}
