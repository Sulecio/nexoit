// Nexo TI — API del sistema de ayuda: historial de auditoría · GET /api/help/admin/historial
// (v4.5.1, RF-127) Solo admin. Eventos HelpDocEvent (cambios de estado,
// sincronizaciones) en orden descendente, filtrables por ?docId=, últimos 200.
import { NextRequest } from "next/server";
import { z } from "zod";
import { db, ok, bad, serverError, forbidden } from "@/lib/nexoti/server";
import { requireSession, isAdmin } from "@/lib/nexoti/auth";

export const dynamic = "force-dynamic";

const querySchema = z.object({
  docId: z.string().trim().max(80).optional(),
});

export async function GET(req: NextRequest) {
  try {
    const guard = requireSession(req);
    if (guard instanceof Response) return guard;
    if (!isAdmin(guard)) return forbidden();

    const parsed = querySchema.safeParse(Object.fromEntries(new URL(req.url).searchParams));
    if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Filtros inválidos");

    const eventos = await db.helpDocEvent.findMany({
      where: parsed.data.docId ? { docId: parsed.data.docId } : undefined,
      orderBy: { createdAt: "desc" },
      take: 200,
      select: {
        id: true,
        docId: true,
        accion: true,
        estadoAnterior: true,
        estadoNuevo: true,
        actorName: true,
        detalle: true,
        createdAt: true,
      },
    });
    return ok({ eventos });
  } catch (e) {
    return serverError(e);
  }
}
