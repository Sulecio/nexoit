// Nexo TI — API de elemento de infraestructura individual · GET/PATCH/DELETE /api/infrastructure/[id]
import { NextRequest } from "next/server";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { requireAdmin } from "@/lib/nexoti/auth";
import {
  db, ok, bad, notFound, serverError, logActivity, parseDate,
} from "@/lib/nexoti/server";

const KIND_VALUES = [
  "servidor", "vm", "almacenamiento", "equipo_red", "base_datos", "aplicacion",
  "servicio", "dominio", "certificado", "dns", "hosting", "nube", "enlace",
] as const;
const ENVIRONMENT_VALUES = ["produccion", "staging", "desarrollo"] as const;
const CRITICALITY_VALUES = ["critica", "alta", "media", "baja"] as const;
const STATUS_VALUES = ["operativo", "degradado", "caido", "mantenimiento", "retirado"] as const;

const updateSchema = z.object({
  name: z.string().trim().min(2, "El nombre debe tener al menos 2 caracteres").max(120).optional(),
  kind: z.enum(KIND_VALUES).optional(),
  environment: z.enum(ENVIRONMENT_VALUES).optional(),
  criticality: z.enum(CRITICALITY_VALUES).optional(),
  status: z.enum(STATUS_VALUES).optional(),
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

type Params = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, { params }: Params) {
  try {
    const { id } = await params;
    const item = await db.infraItem.findUnique({
      where: { id },
      include: {
        responsibleUser: {
          include: { site: { select: { id: true, name: true } } },
        },
        supplier: true,
        site: true,
        parent: { select: { id: true, name: true, kind: true } },
        children: {
          select: { id: true, name: true, kind: true, status: true, criticality: true },
          orderBy: { name: "asc" },
        },
        tasks: {
          select: { id: true, title: true, type: true, status: true, dueDate: true },
          orderBy: [{ dueDate: { sort: "desc", nulls: "last" } }],
          take: 20,
        },
        _count: { select: { children: true, tasks: true } },
      },
    });
    if (!item) return notFound("Elemento de infraestructura no encontrado");
    return ok(item);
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

    const existing = await db.infraItem.findUnique({ where: { id } });
    if (!existing) return notFound("Elemento de infraestructura no encontrado");

    const {
      certificateExpiresAt, lastBackupAt,
      responsibleUserId, supplierId, siteId, parentId, ...rest
    } = parsed.data;

    // Solo se actualizan los campos presentes en el body:
    // undefined = no tocar · null/"" = limpiar el valor
    const data: Prisma.InfraItemUncheckedUpdateInput = { ...rest };
    if (parsed.data.certificateExpiresAt !== undefined) {
      data.certificateExpiresAt = parseDate(certificateExpiresAt) ?? null;
    }
    if (parsed.data.lastBackupAt !== undefined) {
      data.lastBackupAt = parseDate(lastBackupAt) ?? null;
    }
    if (parsed.data.responsibleUserId !== undefined) data.responsibleUserId = responsibleUserId || null;
    if (parsed.data.supplierId !== undefined) data.supplierId = supplierId || null;
    if (parsed.data.siteId !== undefined) data.siteId = siteId || null;
    if (parsed.data.parentId !== undefined) {
      const newParentId = parentId || null;
      if (newParentId) {
        if (newParentId === id) return bad("Un elemento no puede depender de sí mismo");
        const parent = await db.infraItem.findUnique({
          where: { id: newParentId },
          select: { parentId: true },
        });
        if (!parent) return bad("El elemento del que depende no existe");
        if (parent.parentId === id) return bad("No se puede crear una dependencia circular");
      }
      data.parentId = newParentId;
    }

    const item = await db.infraItem.update({
      where: { id },
      data,
      include: {
        responsibleUser: { select: { id: true, name: true, position: true } },
        supplier: { select: { id: true, name: true } },
        site: { select: { id: true, name: true } },
        parent: { select: { id: true, name: true, kind: true } },
        children: {
          select: { id: true, name: true, kind: true, status: true },
          orderBy: { name: "asc" },
        },
        _count: { select: { children: true, tasks: true } },
      },
    });
    await logActivity({
      entity: "infrastructure", entityId: id, entityLabel: item.name,
      action: "actualizado", details: parsed.data,
    });
    return ok(item);
  } catch (e) {
    return serverError(e);
  }
}

export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    const guard = requireAdmin(_req);
    if (guard instanceof Response) return guard;
    const { id } = await params;
    const existing = await db.infraItem.findUnique({ where: { id } });
    if (!existing) return notFound("Elemento de infraestructura no encontrado");
    await db.infraItem.delete({ where: { id } });
    await logActivity({
      entity: "infrastructure", entityId: id, entityLabel: existing.name, action: "eliminado",
    });
    return ok({ deleted: true });
  } catch (e) {
    return serverError(e);
  }
}
