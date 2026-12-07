// Nexo TI — API de issue individual · GET/PATCH/DELETE /api/issues/[id]
// GET: detalle con updates (desc) + tickets vinculados (mínimos) + conteos
// PATCH: si el estado cambia a "resuelto" fija resolvedAt y agrega update
import { NextRequest } from "next/server";
import { z } from "zod";
import { db, ok, bad, notFound, serverError, logActivity } from "@/lib/nexoti/server";
import { logAudit } from "@/lib/nexoti/audit";
import { getSessionFromRequest, requireAdmin } from "@/lib/nexoti/auth";

const issueStatuses = ["investigando", "identificado", "monitoreando", "resuelto"] as const;
const issueSeverities = ["critica", "alta", "media", "baja"] as const;

const updateSchema = z.object({
  title: z.string().min(5, "El título debe tener al menos 5 caracteres").max(140).optional(),
  description: z.string().max(2000).nullish(),
  status: z.enum(issueStatuses).optional(),
  severity: z.enum(issueSeverities).optional(),
  impact: z.string().max(500).nullish(),
  services: z.union([z.string().max(4000), z.array(z.object({ name: z.string(), status: z.string() }))]).nullish(),
});

const detailInclude = {
  updates: { orderBy: { createdAt: "desc" as const } },
  tickets: {
    select: {
      id: true, code: true, title: true, status: true, priority: true,
      slaDueAt: true, createdAt: true,
    },
    orderBy: { createdAt: "desc" as const },
  },
  _count: { select: { updates: true, tickets: true } },
};

type Params = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, { params }: Params) {
  try {
    const { id } = await params;
    const issue = await db.issue.findUnique({ where: { id }, include: detailInclude });
    if (!issue) return notFound("Incidencia no encontrada");
    return ok(issue);
  } catch (e) {
    return serverError(e);
  }
}

export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    const guard = requireAdmin(req);
    if (guard instanceof Response) return guard;
    const session = getSessionFromRequest(req);
    const { id } = await params;
    const parsed = updateSchema.safeParse(await req.json());
    if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Datos inválidos");
    const existing = await db.issue.findUnique({ where: { id } });
    if (!existing) return notFound("Incidencia no encontrada");
    const { description, impact, services, ...rest } = parsed.data;

    const data: Record<string, unknown> = { ...rest };
    if (description !== undefined) data.description = description || null;
    if (impact !== undefined) data.impact = impact || null;
    if (services !== undefined) {
      data.services = Array.isArray(services) ? JSON.stringify(services) : services || null;
    }

    // Ciclo de vida del issue
    if (rest.status && rest.status !== existing.status) {
      if (rest.status === "resuelto") {
        data.resolvedAt = existing.resolvedAt ?? new Date();
      } else {
        data.resolvedAt = null;
      }
    }

    const issue = await db.issue.update({ where: { id }, data, include: detailInclude });

    // Actualización del historial al cambiar de estado
    if (rest.status && rest.status !== existing.status) {
      await db.issueUpdate.create({
        data: {
          issueId: id,
          status: rest.status,
          message: `Estado cambiado a ${rest.status}`,
        },
      });
    }

    await logActivity({
      entity: "issue",
      entityId: id,
      entityLabel: `${issue.code} · ${issue.title}`,
      action: "actualizado",
    });
    logAudit({
      user: session?.name ?? "sistema",
      role: session?.role ?? "sistema",
      action: "actualizar",
      entity: "incidencia",
      entityId: issue.code,
      details: issue.title,
    });
    // Recargar con la actualización recién creada
    const refreshed = await db.issue.findUnique({ where: { id }, include: detailInclude });
    return ok(refreshed ?? issue);
  } catch (e) {
    return serverError(e);
  }
}

export async function DELETE(req: NextRequest, { params }: Params) {
  try {
    const guard = requireAdmin(req);
    if (guard instanceof Response) return guard;
    const session = getSessionFromRequest(req);
    const { id } = await params;
    const existing = await db.issue.findUnique({ where: { id } });
    if (!existing) return notFound("Incidencia no encontrada");
    // Los tickets vinculados quedan sin issue (onDelete: SetNull)
    await db.issue.delete({ where: { id } });
    await logActivity({
      entity: "issue",
      entityId: id,
      entityLabel: `${existing.code} · ${existing.title}`,
      action: "eliminado",
    });
    logAudit({
      user: session?.name ?? "sistema",
      role: session?.role ?? "sistema",
      action: "eliminar",
      entity: "incidencia",
      entityId: existing.code,
      details: existing.title,
    });
    return ok({ deleted: true });
  } catch (e) {
    return serverError(e);
  }
}
