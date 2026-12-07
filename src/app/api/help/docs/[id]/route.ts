// Nexo TI — API del sistema de ayuda: documento individual · GET /api/help/docs/[id]
// (v4.5.1, RF-127) Devuelve meta + cuerpo markdown del registro en disco.
// Los documentos tipo "administracion" ocultan el cuerpo a los no-admin
// (ok con cuerpo: null y restringido: true). 404 si el id no existe.
import { NextRequest } from "next/server";
import { ok, notFound, serverError } from "@/lib/nexoti/server";
import { requireSession, isAdmin } from "@/lib/nexoti/auth";
import { obtenerDoc } from "@/lib/nexoti/help/registry";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const guard = requireSession(req);
    if (guard instanceof Response) return guard;
    const session = guard;

    const { id } = await params;
    const doc = await obtenerDoc(id);
    if (!doc) return notFound("Documento de ayuda no encontrado");

    if (doc.meta.tipo === "administracion" && !isAdmin(session)) {
      return ok({ meta: doc.meta, cuerpo: null, restringido: true });
    }
    return ok({ meta: doc.meta, cuerpo: doc.cuerpo });
  } catch (e) {
    return serverError(e);
  }
}
