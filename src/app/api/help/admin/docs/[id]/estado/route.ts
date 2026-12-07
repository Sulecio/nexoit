// Nexo TI — API del sistema de ayuda: cambio de estado · POST /api/help/admin/docs/[id]/estado
// (v4.5.1, RF-127) Solo admin. Reescribe la línea `estado:` del frontmatter
// del documento en disco (escritura atómica) y registra el evento de
// auditoría HelpDocEvent + log de actividad. Si el sistema de archivos está
// montado en solo lectura → 409 con mensaje accionable.
import { NextRequest } from "next/server";
import { z } from "zod";
import { db, ok, bad, notFound, serverError, forbidden, logActivity } from "@/lib/nexoti/server";
import { requireSession, isAdmin } from "@/lib/nexoti/auth";
import { obtenerDoc, cambiarEstadoDoc } from "@/lib/nexoti/help/registry";

export const dynamic = "force-dynamic";

const bodySchema = z.object({
  estado: z.enum(["borrador", "publicado", "desactualizado"]),
  detalle: z.string().max(300, "El detalle admite hasta 300 caracteres").optional(),
});

const MSJ_READONLY =
  "El sistema de archivos es de solo lectura: no se pudo actualizar el estado del documento. " +
  "Monta el volumen de docs/ayuda con permisos de escritura o aplica el cambio en el repositorio.";

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const guard = requireSession(req);
    if (guard instanceof Response) return guard;
    if (!isAdmin(guard)) return forbidden();
    const session = guard;

    const { id } = await params;
    const parsed = bodySchema.safeParse(await req.json());
    if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Datos inválidos");

    // Estado anterior para el evento de auditoría (y 404 temprano).
    const anterior = await obtenerDoc(id);

    const resultado = await cambiarEstadoDoc(id, parsed.data.estado);
    if ("error" in resultado) {
      if (resultado.error === "readonly") {
        return Response.json({ error: MSJ_READONLY }, { status: 409 });
      }
      return notFound("Documento de ayuda no encontrado");
    }

    await db.helpDocEvent.create({
      data: {
        docId: id,
        accion: "cambio_estado",
        estadoAnterior: anterior?.meta.estado ?? null,
        estadoNuevo: parsed.data.estado,
        actorId: session.id,
        actorName: session.name, // denormalizado: el historial no necesita join
        detalle: parsed.data.detalle ?? null,
      },
    });
    await logActivity({
      entity: "helpDoc",
      entityId: id,
      entityLabel: resultado.meta.titulo,
      action: "cambio_estado",
      details: {
        estadoAnterior: anterior?.meta.estado ?? null,
        estadoNuevo: parsed.data.estado,
        detalle: parsed.data.detalle ?? null,
      },
    });

    return ok({ ok: true, doc: resultado.meta });
  } catch (e) {
    return serverError(e);
  }
}
