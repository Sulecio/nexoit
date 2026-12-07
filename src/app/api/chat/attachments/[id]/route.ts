// Nexo TI — Chat interno · GET /api/chat/attachments/[id] (v3.0, RF-63)
// Descarga autenticada de adjuntos (plan §3.4 servido y §4.4):
// - Autorización: miembro del canal del mensaje O isRoot verificado CONTRA BD
//   (defensa en profundidad, §2.4). No-miembro → 404 no-revelador (§4.6).
// - Jamás se sirven estáticos: Content-Disposition attachment SIEMPRE,
//   X-Content-Type-Options nosniff, Cache-Control private no-store.
// - storagePath es relativa a db/uploads/chat/ y se resuelve con escape-check.
import { NextRequest } from "next/server";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { db, notFound, serverError } from "@/lib/nexoti/server";
import { getSessionFromRequest, unauthorized } from "@/lib/nexoti/auth";
import { UPLOADS_ROOT, contentDisposition } from "../../_lib";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(req: NextRequest, { params }: Params) {
  try {
    const session = getSessionFromRequest(req);
    if (!session) return unauthorized();
    const { id } = await params;

    const attachment = await db.chatAttachment.findUnique({
      where: { id },
      include: { message: { select: { channelId: true } } },
    });
    if (!attachment) return notFound("Adjunto no encontrado");

    // Autorización: miembro del canal del mensaje…
    let autorizado = !!(await db.chatMember.findUnique({
      where: { channelId_userId: { channelId: attachment.message.channelId, userId: session.id } },
      select: { id: true },
    }));
    // …o isRoot re-verificado en BD (nunca solo el payload del token, §2.4)
    if (!autorizado) {
      const usuario = await db.user.findUnique({
        where: { id: session.id },
        select: { isRoot: true },
      });
      autorizado = !!usuario?.isRoot;
    }
    if (!autorizado) return notFound("Adjunto no encontrado");

    // Resolución de ruta con escape-check (belts-and-suspenders, §3.4)
    const abs = path.resolve(UPLOADS_ROOT, attachment.storagePath);
    if (!abs.startsWith(UPLOADS_ROOT + path.sep) || !existsSync(abs)) {
      return notFound("Archivo no disponible");
    }

    const buffer = readFileSync(abs);
    return new Response(new Uint8Array(buffer), {
      status: 200,
      headers: {
        "Content-Type": attachment.mimeType, // re-derivado del MIME verificado, no del disco
        "Content-Length": String(buffer.length),
        "Content-Disposition": contentDisposition(attachment.filename),
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-store",
      },
    });
  } catch (e) {
    return serverError(e);
  }
}
