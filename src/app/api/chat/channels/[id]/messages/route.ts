// Nexo TI — Chat interno · GET /api/chat/channels/[id]/messages (v3.0, RF-63)
// Plan NEXOTI-PLAN-CHAT.md §4.2: histórico paginado por cursor (scroll hacia
// atrás). SOLO miembros: un no-miembro recibe 404 (no 403) para no revelar la
// existencia del canal (privacidad §4.6). Los soft-deleted se listan con body
// vacío y flag deleted (el FE decide cómo mostrarlos).
import { NextRequest } from "next/server";
import { db, ok, bad, notFound, serverError } from "@/lib/nexoti/server";
import { getSessionFromRequest, unauthorized } from "@/lib/nexoti/auth";
import { MESSAGE_LIST_INCLUDE, shapeMensaje } from "../../../_lib";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(req: NextRequest, { params }: Params) {
  try {
    const session = getSessionFromRequest(req);
    if (!session) return unauthorized();
    const { id } = await params;

    // Autorización: sesión válida Y ChatMember existente (404 no-revelador)
    const member = await db.chatMember.findUnique({
      where: { channelId_userId: { channelId: id, userId: session.id } },
      select: { id: true },
    });
    if (!member) return notFound("Canal no encontrado");

    // Parámetros: limit 1–100 (default 50) y cursor before=<ISO8601>
    const sp = req.nextUrl.searchParams;
    const limitRaw = Number(sp.get("limit") ?? 50);
    const limit = Number.isFinite(limitRaw) ? Math.min(100, Math.max(1, Math.trunc(limitRaw))) : 50;
    const beforeRaw = sp.get("before");
    let before: Date | null = null;
    if (beforeRaw) {
      before = new Date(beforeRaw);
      if (isNaN(before.getTime())) return bad("Parámetro before inválido: se esperaba ISO8601");
    }

    // Orden DESC (más nuevos primero); take limit+1 para saber si hay más páginas
    const mensajes = await db.chatMessage.findMany({
      where: { channelId: id, ...(before ? { createdAt: { lt: before } } : {}) },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: limit + 1,
      include: MESSAGE_LIST_INCLUDE,
    });

    const hayMas = mensajes.length > limit;
    const pagina = hayMas ? mensajes.slice(0, limit) : mensajes;
    const nextCursor = hayMas ? pagina[pagina.length - 1]!.createdAt.toISOString() : null;

    return ok({ data: pagina.map(shapeMensaje), nextCursor });
  } catch (e) {
    return serverError(e);
  }
}
