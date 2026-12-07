// Nexo TI — Chat interno · POST /api/chat/portal/support-channel (v3.0, RF-63)
// Abre (get-or-create) el canal de soporte del portal para un SOLICITANTE:
//   kind "equipo", directKey "support:{mi id}", nombre "Soporte · {mi name}",
//   miembros: yo + todos los usuarios activos con role in (agente, admin).
// Si el canal ya existe, sincroniza miembros: añade los agentes/admins nuevos
// que falten (p. ej. altas posteriores de personal de TI).
// v5.0 (RF-179): si Nexobot está activo (ai.enabled + nexobot.enabled), el
// usuario sintético (isBot) se añade como miembro — atiende L1 el canal.
import { NextRequest } from "next/server";
import { db, ok, forbidden, serverError } from "@/lib/nexoti/server";
import { getSessionFromRequest, unauthorized } from "@/lib/nexoti/auth";
import { MEMBERS_INCLUDE, contarNoLeidos, shapeCanal, ultimoMensaje } from "../../_lib";
import { getAiSettings } from "@/lib/nexoti/ai/quotas";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const session = getSessionFromRequest(req);
    if (!session) return unauthorized();
    // El canal de soporte se abre desde el portal del solicitante; los agentes
    // acceden al mismo canal desde su lista de canales.
    if (session.role !== "solicitante") {
      return forbidden();
    }

    const directKey = `support:${session.id}`;
    let canal = await db.chatChannel.findUnique({ where: { directKey }, include: MEMBERS_INCLUDE });
    let created = false;

    if (!canal) {
      // Personal interno activo: todos los agentes y admins
      const internos = await db.user.findMany({
        where: { active: true, role: { in: ["agente", "admin"] } },
        select: { id: true },
      });
      // v5.0 (RF-179): Nexobot como miembro si la IA está activa.
      const aiCfg = await getAiSettings();
      const bot =
        aiCfg.enabled && aiCfg.nexobotEnabled
          ? await db.user.findFirst({ where: { isBot: true, active: true }, select: { id: true } })
          : null;
      canal = await db.chatChannel.create({
        data: {
          name: `Soporte · ${session.name}`,
          kind: "equipo",
          directKey,
          createdById: session.id,
          members: {
            create: [
              { userId: session.id },
              ...internos.map((u) => ({ userId: u.id })),
              ...(bot ? [{ userId: bot.id }] : []),
            ],
          },
        },
        include: MEMBERS_INCLUDE,
      });
      created = true;
    } else {
      // Sincronía de miembros: alta de agentes/admins posteriores a la creación
      const actuales = new Set(canal.members.map((m) => m.userId));
      const faltantes = (
        await db.user.findMany({
          where: { active: true, role: { in: ["agente", "admin"] } },
          select: { id: true },
        })
      ).filter((u) => !actuales.has(u.id));
      if (faltantes.length > 0) {
        const canalId = canal.id; // const: el estrechamiento sobrevive a la clausura
        await db.chatMember.createMany({
          data: faltantes.map((u) => ({ channelId: canalId, userId: u.id })),
        });
        canal = (await db.chatChannel.findUnique({ where: { id: canalId }, include: MEMBERS_INCLUDE })) ?? canal;
      }
    }
    // Estrechamiento de tipos: el canal existe (creado o sincronizado arriba)
    if (!canal) {
      return serverError(new Error("No se pudo obtener el canal de soporte"));
    }

    // Mismo shape que un item de GET /api/chat/channels
    const myMembership = await db.chatMember.findUnique({
      where: { channelId_userId: { channelId: canal.id, userId: session.id } },
      select: { lastReadAt: true },
    });
    const [unreadCount, lastMessage] = await Promise.all([
      contarNoLeidos(canal.id, session.id, myMembership?.lastReadAt ?? null),
      ultimoMensaje(canal.id),
    ]);

    return ok({ data: shapeCanal(canal, session.id, unreadCount, lastMessage), created });
  } catch (e) {
    return serverError(e);
  }
}
