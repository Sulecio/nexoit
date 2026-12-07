// Nexo TI — contexto 360 del solicitante (v4.5.0, RF-120) · GET /api/tickets/[id]/requester-context
// Panel lateral de la consola de agente: quién es el solicitante del ticket
// (usuario con cuenta o externo v4.4.6), su organización, estadísticas de
// todos sus tickets, últimos tickets, activos asignados y pendientes activos.
// Solo personal TI (agente + admin).
import { NextRequest } from "next/server";
import { db, ok, notFound, serverError } from "@/lib/nexoti/server";
import { requireStaff } from "@/lib/nexoti/auth";
import type { RequesterContext } from "@/lib/nexoti/types";

type Params = { params: Promise<{ id: string }> };

/** Estados activos del ciclo de vida (abiertos a la espera del equipo). */
const ACTIVE_STATUSES = ["abierto", "en_progreso", "pendiente_usuario"];
/** Estados resueltos del ciclo de vida. */
const DONE_STATUSES = ["resuelto", "cerrado"];

export async function GET(req: NextRequest, { params }: Params) {
  try {
    const guard = requireStaff(req);
    if (guard instanceof Response) return guard;
    const { id } = await params;

    // Nota: el select de organización no incluye "type" porque la tabla
    // Organization no tiene esa columna; el contrato la declara opcional y
    // viaja como null.
    const ticket = await db.ticket.findUnique({
      where: { id },
      include: { organization: { select: { id: true, name: true, active: true } } },
    });
    if (!ticket) return notFound("Ticket no encontrado");

    // ---- Solicitante: usuario con cuenta O externo (RF-118) ----
    const user = ticket.requesterId
      ? await db.user.findUnique({
          where: { id: ticket.requesterId },
          include: { organization: { select: { id: true, name: true, active: true } } },
        })
      : null;

    const requester: RequesterContext["requester"] = user
      ? {
          id: user.id,
          name: user.name,
          email: user.email,
          position: user.position,
          phone: user.phone,
          hasAccount: true,
        }
      : ticket.requesterEmail
        ? {
            name: ticket.requesterName ?? ticket.requesterEmail,
            email: ticket.requesterEmail,
            hasAccount: false,
          }
        : { name: "Solicitante externo", hasAccount: false };

    // Organización: la del ticket; si no, la del solicitante con cuenta
    const org = ticket.organization ?? user?.organization ?? null;
    const organization: RequesterContext["organization"] = org
      ? { id: org.id, name: org.name, type: null, active: org.active }
      : null;

    // ---- Ámbito de consulta: TODOS los tickets del solicitante ----
    // Con cuenta se agrupa por requesterId; externo por requesterEmail.
    const statsWhere = user
      ? { requesterId: user.id }
      : ticket.requesterEmail
        ? { requesterEmail: ticket.requesterEmail }
        : null;

    let stats: RequesterContext["stats"] = { total: 0, abiertos: 0, resueltos: 0, csatPromedio: null };
    let tickets: RequesterContext["tickets"] = [];
    let pendientes: RequesterContext["pendientes"] = [];

    if (statsWhere) {
      const [total, abiertos, resueltos, agg, recent, pending] = await Promise.all([
        db.ticket.count({ where: statsWhere }),
        db.ticket.count({ where: { ...statsWhere, status: { in: ACTIVE_STATUSES } } }),
        db.ticket.count({ where: { ...statsWhere, status: { in: DONE_STATUSES } } }),
        db.ticket.aggregate({
          where: { ...statsWhere, satisfactionRating: { not: null } },
          _avg: { satisfactionRating: true },
        }),
        // Últimos 10 tickets del solicitante, excluyendo el actual
        db.ticket.findMany({
          where: { ...statsWhere, id: { not: ticket.id } },
          orderBy: { createdAt: "desc" },
          take: 10,
          select: {
            id: true, code: true, title: true, status: true, priority: true,
            slaDueAt: true, satisfactionRating: true, createdAt: true,
          },
        }),
        // Pendientes activos (excluyendo el actual)
        db.ticket.findMany({
          where: { ...statsWhere, status: { in: ACTIVE_STATUSES }, id: { not: ticket.id } },
          orderBy: { createdAt: "desc" },
          take: 5,
          select: { id: true, code: true, title: true, status: true },
        }),
      ]);
      const avg = agg._avg.satisfactionRating;
      stats = {
        total,
        abiertos,
        resueltos,
        csatPromedio: avg != null ? Math.round(avg * 10) / 10 : null,
      };
      // v4.7 (F-001): el contrato RequesterContext declara fechas ISO string —
      // misma serialización que ya hacía NextResponse.json con Date.
      tickets = recent.map((t) => ({
        id: t.id,
        code: t.code,
        title: t.title,
        status: t.status,
        priority: t.priority,
        slaDueAt: t.slaDueAt?.toISOString() ?? null,
        csat: t.satisfactionRating,
        createdAt: t.createdAt.toISOString(),
      }));
      pendientes = pending;
    }

    // ---- Activos asignados (solo solicitantes con cuenta) ----
    const assignedAssets = user
      ? await db.asset.findMany({
          where: { assignedToId: user.id },
          take: 10,
          orderBy: { code: "asc" },
          include: { site: { select: { name: true } } },
        })
      : [];
    const totalAssets = user ? await db.asset.count({ where: { assignedToId: user.id } }) : 0;
    // Mapeo al contrato del panel: el modelo Asset no tiene columna "name"
    // (marca+modelo con el tipo como respaldo, convención de la consola) y
    // category/estado salen de type/status.
    const assets: RequesterContext["assets"] = assignedAssets.map((a) => ({
      id: a.id,
      code: a.code,
      name: [a.brand, a.model].filter(Boolean).join(" ") || a.type,
      category: a.type,
      estado: a.status,
      siteName: a.site?.name ?? null,
    }));

    const ctx: RequesterContext = {
      requester,
      organization,
      stats,
      tickets,
      assets,
      totalAssets,
      pendientes,
    };
    return ok(ctx);
  } catch (e) {
    return serverError(e);
  }
}
