// Nexo TI — Chat interno · POST /api/chat/channels/[id]/read (v3.0, RF-63)
// Marca el canal como leído para el miembro autenticado (ChatMember.lastReadAt).
// Solo miembros: 404 no-revelador para el resto (plan §4.6).
import { NextRequest } from "next/server";
import { db, ok, notFound, serverError } from "@/lib/nexoti/server";
import { getSessionFromRequest, unauthorized } from "@/lib/nexoti/auth";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function POST(req: NextRequest, { params }: Params) {
  try {
    const session = getSessionFromRequest(req);
    if (!session) return unauthorized();
    const { id } = await params;

    const lastReadAt = new Date();
    const result = await db.chatMember.updateMany({
      where: { channelId: id, userId: session.id },
      data: { lastReadAt },
    });
    if (result.count === 0) return notFound("Canal no encontrado");

    return ok({ ok: true, lastReadAt: lastReadAt.toISOString() });
  } catch (e) {
    return serverError(e);
  }
}
