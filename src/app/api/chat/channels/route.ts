// Nexo TI — Chat interno · GET/POST /api/chat/channels (v3.0, RF-63)
// Plan NEXOTI-PLAN-CHAT.md §4.1:
// - GET: canales donde soy miembro y active=true (filtro en el WHERE, nunca
//   post-filtrado — garantía estructural de privacidad §4.6), ordenados por
//   lastMessageAt desc NULLS LAST, con unreadCount y preview del último mensaje.
// - POST: crear canal de equipo o abrir un directo (get-or-create por directKey).
//   Solo roles admin/agente (el chat interno es entre agentes, §4.1).
import { NextRequest } from "next/server";
import { z } from "zod";
import { db, ok, bad, serverError } from "@/lib/nexoti/server";
import { getSessionFromRequest, unauthorized, forbidden } from "@/lib/nexoti/auth";
import {
  MEMBERS_INCLUDE,
  MESSAGE_LIST_INCLUDE,
  shapeCanal,
  ultimoMensaje,
  contarNoLeidos,
  type MensajeConAutor,
} from "../_lib";

export const dynamic = "force-dynamic";

// ---------- GET: lista de mis canales ----------

export async function GET(req: NextRequest) {
  try {
    const session = getSessionFromRequest(req);
    if (!session) return unauthorized();

    // El filtro de membresía viaja en el WHERE (privacidad por diseño, §4.6)
    const memberships = await db.chatMember.findMany({
      where: { userId: session.id, channel: { active: true } },
      include: { channel: { include: MEMBERS_INCLUDE } },
    });
    if (memberships.length === 0) return ok({ data: [] });

    // v5.1.5 (RF-211): N+1 → 4 consultas exactas. ANTES por cada membresía se
    // hacían 2 consultas (contarNoLeidos + ultimoMensaje) → 2N+1 con N canales
    // (la ruta la sondea el badge del chat cada 30 s). AHORA:
    //  (1) los candidatos a no-leído llegan en UNA consulta (desde el
    //      lastReadAt más antiguo de mis membresías) y se cuentan en memoria
    //      con el umbral PROPIO de cada canal — mismo resultado exacto que
    //      contarNoLeidos por canal (propios y borrados excluidos);
    //  (2) el último mensaje de cada canal se resuelve con groupBy(max
    //      createdAt) + UNA consulta exacta de esos pares canal+fecha
    //      (desempate por id, igual que ultimoMensaje).
    const porCanal = new Map(memberships.map((m) => [m.channelId, m]));
    const epoch = new Date(0);
    const umbralGlobal = memberships.reduce(
      (min, m) => {
        const umbral = m.lastReadAt ?? epoch;
        return umbral < min ? umbral : min;
      },
      new Date()
    );
    const candidatos = await db.chatMessage.findMany({
      where: {
        channelId: { in: [...porCanal.keys()] },
        createdAt: { gt: umbralGlobal },
        deletedAt: null,
        userId: { not: session.id },
      },
      select: { channelId: true, createdAt: true },
    });
    const unread = new Map<string, number>();
    for (const c of candidatos) {
      const m = porCanal.get(c.channelId);
      if (!m) continue;
      const umbral = m.lastReadAt ?? epoch;
      if (c.createdAt > umbral) {
        unread.set(c.channelId, (unread.get(c.channelId) ?? 0) + 1);
      }
    }

    const maxes = await db.chatMessage.groupBy({
      by: ["channelId"],
      where: { channelId: { in: [...porCanal.keys()] } },
      _max: { createdAt: true },
    });
    const pares = maxes.flatMap((g) =>
      g._max.createdAt ? [{ channelId: g.channelId, createdAt: g._max.createdAt }] : []
    );
    const ultimoPorCanal = new Map<string, MensajeConAutor>();
    if (pares.length > 0) {
      const mensajes = await db.chatMessage.findMany({
        where: { OR: pares.map((p) => ({ channelId: p.channelId, createdAt: p.createdAt })) },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        include: MESSAGE_LIST_INCLUDE,
      });
      for (const msg of mensajes) {
        const prev = ultimoPorCanal.get(msg.channelId);
        const mismoInstante =
          prev && prev.createdAt.getTime() === msg.createdAt.getTime();
        if (!prev || msg.createdAt > prev.createdAt || (mismoInstante && msg.id > prev.id)) {
          ultimoPorCanal.set(msg.channelId, msg);
        }
      }
    }

    const items = memberships.map((m) =>
      shapeCanal(
        m.channel,
        session.id,
        unread.get(m.channelId) ?? 0,
        ultimoPorCanal.get(m.channelId) ?? null
      )
    );

    // lastMessageAt desc NULLS LAST (los sin actividad al final, por antigüedad)
    items.sort((a, b) => {
      const ta = a.lastMessageAt ? Date.parse(a.lastMessageAt) : 0;
      const tb = b.lastMessageAt ? Date.parse(b.lastMessageAt) : 0;
      if (tb !== ta) return tb - ta;
      return Date.parse(b.createdAt) - Date.parse(a.createdAt);
    });

    return ok({ data: items });
  } catch (e) {
    return serverError(e);
  }
}

// ---------- POST: crear canal (equipo) o abrir directo (get-or-create) ----------

const createSchema = z.object({
  kind: z.enum(["directo", "equipo"]),
  memberIds: z.array(z.string().trim().min(1).max(40)).max(21).default([]),
  name: z.string().trim().min(1).max(120).optional(),
});

export async function POST(req: NextRequest) {
  try {
    const session = getSessionFromRequest(req);
    if (!session) return unauthorized();
    // Solo agentes/admins crean canales internos (§4.1); el canal de soporte del
    // portal se abre por su endpoint dedicado /api/chat/portal/support-channel.
    if (session.role !== "admin" && session.role !== "agente") {
      return forbidden();
    }

    const parsed = createSchema.safeParse(await req.json());
    if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Datos inválidos");
    const { kind, name } = parsed.data;
    // miembros únicos, sin contarme
    const otros = [...new Set(parsed.data.memberIds)].filter((id) => id !== session.id);

    if (kind === "directo") {
      // exactamente 2 miembros: yo + otro (si memberIds trae 1, es "el otro")
      if (otros.length !== 1) {
        return bad("Un canal directo requiere exactamente un destinatario además de ti");
      }
      const destino = await db.user.findUnique({
        where: { id: otros[0] },
        select: { id: true, name: true, active: true },
      });
      if (!destino || !destino.active) return bad("El destinatario no existe o está inactivo");

      const directKey = [session.id, destino.id].sort().join(":");
      const existente = await db.chatChannel.findUnique({ where: { directKey }, include: MEMBERS_INCLUDE });
      if (existente) {
        const [unreadCount, lastMessage] = await Promise.all([
          contarNoLeidos(existente.id, session.id, null),
          ultimoMensaje(existente.id),
        ]);
        return ok({ data: shapeCanal(existente, session.id, unreadCount, lastMessage), created: false });
      }

      const canal = await db.chatChannel.create({
        data: {
          name: name?.trim() || `${session.name} ⇄ ${destino.name}`,
          kind: "directo",
          directKey,
          createdById: session.id,
          members: { create: [{ userId: session.id }, { userId: destino.id }] },
        },
        include: MEMBERS_INCLUDE,
      });
      return ok({ data: shapeCanal(canal, session.id, 0, null), created: true }, 201);
    }

    // ---- equipo ----
    if (!name) return bad("El canal de equipo requiere un nombre");
    if (otros.length > 20) return bad("Máximo 20 miembros además de ti");

    const usuarios = await db.user.findMany({
      where: { id: { in: otros }, active: true },
      select: { id: true },
    });
    if (usuarios.length !== otros.length) return bad("Hay miembros inválidos o inactivos en la lista");

    const canal = await db.chatChannel.create({
      data: {
        name,
        kind: "equipo",
        createdById: session.id,
        members: {
          // el creador queda como admin del canal (puede añadir/expulsar, §3.1)
          create: [{ userId: session.id, role: "admin" }, ...usuarios.map((u) => ({ userId: u.id }))],
        },
      },
      include: MEMBERS_INCLUDE,
    });
    return ok({ data: shapeCanal(canal, session.id, 0, null), created: true }, 201);
  } catch (e) {
    return serverError(e);
  }
}
