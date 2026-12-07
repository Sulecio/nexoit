// Nexo TI — Panel del asistente IA · GET /api/admin/ia (v5.0, RF-181)
// Overview para la pestaña «Asistente IA» de Administración:
//  - configuración vigente (interruptores, tono, idioma, autonomía, cuota)
//  - usuario bot (id, nombre, estado)
//  - uso de IA por día (14 días) y agregados
//  - actividad reciente del bot: últimos turnos + acciones con efecto
import { requireAdmin } from "@/lib/nexoti/auth";
import { db } from "@/lib/db";
import { getAiSettings } from "@/lib/nexoti/ai/quotas";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const guard = requireAdmin(req);
  if (guard instanceof Response) return guard;
  try {
    const s = await getAiSettings();

    const bot = await db.user.findFirst({
      where: { isBot: true },
      select: { id: true, name: true, username: true, active: true, createdAt: true },
    });

    const desde = new Date(Date.now() - 13 * 24 * 60 * 60 * 1000);
    const [uso, acciones, conversaciones, turnosRecientes] = await Promise.all([
      db.aiUsageLog.findMany({
        where: { createdAt: { gte: desde } },
        select: { createdAt: true, kind: true, ok: true, latencyMs: true },
      }),
      db.botActionLog.findMany({
        orderBy: { createdAt: "desc" },
        take: 20,
        select: {
          id: true,
          tool: true,
          targetType: true,
          result: true,
          createdAt: true,
          botUser: { select: { name: true } },
          approver: { select: { name: true } },
        },
      }),
      db.botConversation.count(),
      db.botTurn.findMany({
        orderBy: { createdAt: "desc" },
        take: 20,
        select: {
          id: true,
          role: true,
          content: true,
          latencyMs: true,
          createdAt: true,
          conversation: {
            select: {
              mode: true,
              status: true,
              user: { select: { name: true } },
              channel: { select: { name: true } },
            },
          },
        },
      }),
    ]);

    // Uso por día (clave YYYY-MM-DD) para la mini-gráfica.
    const porDia = new Map<string, { llamadas: number; errores: number }>();
    for (let i = 13; i >= 0; i--) {
      const d = new Date(Date.now() - i * 24 * 60 * 60 * 1000);
      porDia.set(d.toISOString().slice(0, 10), { llamadas: 0, errores: 0 });
    }
    let latenciaTotal = 0;
    let latenciaN = 0;
    for (const u of uso) {
      const dia = u.createdAt.toISOString().slice(0, 10);
      const bucket = porDia.get(dia);
      if (!bucket) continue;
      bucket.llamadas += 1;
      if (!u.ok) bucket.errores += 1;
      if (u.latencyMs != null) {
        latenciaTotal += u.latencyMs;
        latenciaN += 1;
      }
    }

    return Response.json({
      config: {
        aiEnabled: s.enabled,
        provider: s.provider,
        quotaDaily: s.quotaDaily,
        nexobotEnabled: s.nexobotEnabled,
        nexobotTone: s.nexobotTone,
        nexobotLanguage: s.nexobotLanguage,
        nexobotAutonomy: s.nexobotAutonomy,
        nexobotEscalateKeywords: s.nexobotEscalateKeywords,
      },
      bot: bot ?? null,
      uso: {
        porDia: Array.from(porDia.entries()).map(([dia, v]) => ({ dia, ...v })),
        total14d: uso.length,
        errores14d: uso.filter((u) => !u.ok).length,
        latenciaMediaMs: latenciaN > 0 ? Math.round(latenciaTotal / latenciaN) : null,
      },
      acciones,
      conversaciones,
      turnosRecientes: turnosRecientes.map((t) => ({
        id: t.id,
        role: t.role,
        content: t.content.slice(0, 400),
        latencyMs: t.latencyMs,
        createdAt: t.createdAt.toISOString(),
        mode: t.conversation?.mode ?? null,
        status: t.conversation?.status ?? null,
        usuario: t.conversation?.user?.name ?? null,
        canal: t.conversation?.channel?.name ?? null,
      })),
    });
  } catch (e) {
    console.error("[api/admin/ia]", e);
    return Response.json({ error: "No se pudo cargar el panel del asistente IA" }, { status: 500 });
  }
}
