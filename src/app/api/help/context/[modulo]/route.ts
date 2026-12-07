// Nexo TI — API del sistema de ayuda: ayuda contextual · GET /api/help/context/[modulo]
// (v4.5.1, RF-127) Payload listo para el panel "¿Qué puedes hacer aquí?":
// junta mapa funcional + documentos + glosario. 404 si el módulo no está
// en el mapa (o el mapa aún no existe — T701 en paralelo).
import { NextRequest } from "next/server";
import { ok, notFound, serverError } from "@/lib/nexoti/server";
import { requireSession } from "@/lib/nexoti/auth";
import { contextoDeModulo } from "@/lib/nexoti/help/registry";

export const dynamic = "force-dynamic";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ modulo: string }> },
) {
  try {
    const guard = requireSession(req);
    if (guard instanceof Response) return guard;

    const { modulo } = await params;
    const payload = await contextoDeModulo(modulo);
    if (!payload) return notFound("Módulo no encontrado en el mapa funcional");
    return ok(payload);
  } catch (e) {
    return serverError(e);
  }
}
