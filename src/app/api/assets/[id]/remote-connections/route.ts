// Nexo TI — Historial de conexiones remotas · GET /api/assets/[id]/remote-connections
// (v5.1, RF-202) Últimas 10 conexiones auditadas del activo (con usuario),
// para la ficha del activo. Personal TI (mismo gate que ver activos).
import { NextRequest } from "next/server";
import { requireStaff } from "@/lib/nexoti/auth";
import { db, ok, notFound, serverError } from "@/lib/nexoti/server";

type Params = { params: Promise<{ id: string }> };

export async function GET(req: NextRequest, { params }: Params) {
  try {
    const guard = requireStaff(req);
    if (guard instanceof Response) return guard;
    const { id } = await params;

    const asset = await db.asset.findUnique({ where: { id }, select: { id: true, code: true } });
    if (!asset) return notFound("Activo no encontrado");

    const data = await db.remoteConnectionLog.findMany({
      where: { assetId: id },
      orderBy: { createdAt: "desc" },
      take: 10,
      include: { user: { select: { id: true, name: true } } },
    });
    return ok({ data, total: data.length });
  } catch (e) {
    return serverError(e);
  }
}
