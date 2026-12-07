// Nexo TI — API de organización individual · GET/PATCH/DELETE /api/organizations/[id]
// GET devuelve detalle: usuarios, tickets (mínimos), direcciones y conteos
// (v4.1.1, RF-76) PATCH acepta addresses[] con replace atómico en transacción
// v4.9 (RF-175): PATCH acepta presupuestoMensual (Float ≥ 0, null = sin
// seguimiento) para el rollup de consumo de API del informe de uso.
import { NextRequest } from "next/server";
import { db, ok, bad, notFound, serverError, logActivity } from "@/lib/nexoti/server";
import { logAudit } from "@/lib/nexoti/audit";
import { getSessionFromRequest, unauthorized, requireStaff } from "@/lib/nexoti/auth";
import { normOrgAddress, orgAddressesInclude, orgUpdateSchema } from "@/lib/nexoti/org-schema";

const detailInclude = {
  ...orgAddressesInclude,
  users: {
    select: { id: true, name: true, email: true, role: true, position: true, active: true },
    orderBy: { name: "asc" as const },
  },
  tickets: {
    select: {
      id: true, code: true, title: true, status: true, priority: true,
      slaDueAt: true, createdAt: true,
    },
    orderBy: { createdAt: "desc" as const },
    take: 50,
  },
  _count: { select: { users: true, tickets: true } },
};

type Params = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, { params }: Params) {
  try {
    const { id } = await params;
    const org = await db.organization.findUnique({ where: { id }, include: detailInclude });
    if (!org) return notFound("Organización no encontrada");
    return ok(org);
  } catch (e) {
    return serverError(e);
  }
}

export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    const guard = requireStaff(req);
    if (guard instanceof Response) return guard;
    const session = getSessionFromRequest(req);
    if (!session) return unauthorized();
    const { id } = await params;
    const parsed = orgUpdateSchema.safeParse(await req.json());
    if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Datos inválidos");
    const existing = await db.organization.findUnique({ where: { id } });
    if (!existing) return notFound("Organización no encontrada");
    const { account, notes, taxId, country, phone, email, website, addresses, presupuestoMensual, ...rest } =
      parsed.data;
    const data = {
      ...rest,
      ...(account !== undefined ? { account: account?.trim() || null } : {}),
      ...(notes !== undefined ? { notes: notes?.trim() || null } : {}),
      ...(taxId !== undefined ? { taxId: taxId?.trim() || null } : {}),
      ...(country !== undefined ? { country: country ? country.toUpperCase() : null } : {}),
      ...(phone !== undefined ? { phone: phone?.trim() || null } : {}),
      ...(email !== undefined ? { email: email?.trim() || null } : {}),
      ...(website !== undefined ? { website: website?.trim() || null } : {}),
      // v4.9 (RF-175): null limpia el presupuesto (org fuera del rollup).
      ...(presupuestoMensual !== undefined ? { presupuestoMensual } : {}),
    };
    // Direcciones: replace atómico — las direcciones son datos de formulario
    // (tabla propia 4FN), no entidades con identidad valiosa por sí mismas.
    const org = await db.$transaction(async (tx) => {
      if (addresses !== undefined) {
        await tx.orgAddress.deleteMany({ where: { orgId: id } });
        if (addresses.length > 0) {
          await tx.orgAddress.createMany({
            data: addresses.map((a) => ({ ...normOrgAddress(a), orgId: id })),
          });
        }
      }
      return tx.organization.update({ where: { id }, data, include: detailInclude });
    });
    await logActivity({ entity: "organization", entityId: id, entityLabel: org.name, action: "actualizado" });
    logAudit({
      user: session.name,
      role: session.role,
      action: "actualizar",
      entity: "organización",
      entityId: id,
      details: org.name,
    });
    return ok(org);
  } catch (e) {
    return serverError(e);
  }
}

export async function DELETE(req: NextRequest, { params }: Params) {
  try {
    const guard = requireStaff(req);
    if (guard instanceof Response) return guard;
    const session = getSessionFromRequest(req);
    if (!session) return unauthorized();
    const { id } = await params;
    const existing = await db.organization.findUnique({
      where: { id },
      include: { _count: { select: { users: true, tickets: true } } },
    });
    if (!existing) return notFound("Organización no encontrada");
    if (existing._count.users > 0 || existing._count.tickets > 0) {
      await db.organization.update({ where: { id }, data: { active: false } });
      logAudit({
        user: session.name,
        role: session.role,
        action: "actualizar",
        entity: "organización",
        entityId: id,
        details: `${existing.name} desactivada (tiene registros asociados)`,
      });
      return ok({
        deleted: false,
        deactivated: true,
        reason: `La organización tiene ${existing._count.users} usuario(s) y ${existing._count.tickets} ticket(s); se desactivó para preservar el historial.`,
      });
    }
    // Las direcciones (OrgAddress) caen en cascada junto con la organización
    await db.organization.delete({ where: { id } });
    await logActivity({ entity: "organization", entityId: id, entityLabel: existing.name, action: "eliminado" });
    logAudit({
      user: session.name,
      role: session.role,
      action: "eliminar",
      entity: "organización",
      entityId: id,
      details: existing.name,
    });
    return ok({ deleted: true });
  } catch (e) {
    return serverError(e);
  }
}
