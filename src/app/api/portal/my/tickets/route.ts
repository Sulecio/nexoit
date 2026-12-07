// Nexo TI — Portal del cliente · GET /api/portal/my/tickets (v4.4.2, RF-100)
// "Mis tickets": listado de los tickets del cliente autenticado (sesión
// solicitante). El matching es por requesterId O por el correo de la cuenta —
// así los tickets abiertos ANTES de registrarse (vía código+correo anónimo,
// que crea el usuario implícito) también aparecen.
import { NextRequest } from "next/server";
import { db, ok, serverError } from "@/lib/nexoti/server";
import { requireSession } from "@/lib/nexoti/auth";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const guard = requireSession(req);
    if (guard instanceof Response) return guard;

    const email = guard.email.toLowerCase();
    const data = await db.ticket.findMany({
      where: {
        OR: [{ requesterId: guard.id }, { requester: { email } }],
      },
      orderBy: { updatedAt: "desc" },
      select: {
        id: true,
        code: true,
        title: true,
        status: true,
        priority: true,
        type: true,
        category: true,
        createdAt: true,
        updatedAt: true,
        slaDueAt: true,
        resolvedAt: true,
        closedAt: true,
        lastMessageAt: true,
        satisfactionRating: true,
        assignee: { select: { id: true, name: true } },
        helpTopic: { select: { id: true, name: true } },
        site: { select: { id: true, name: true } },
        _count: { select: { comments: true } },
      },
      take: 200,
    });
    return ok({ data, total: data.length });
  } catch (e) {
    return serverError(e);
  }
}
