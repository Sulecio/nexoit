// Nexo TI — Comandos remotos de agente (admin) (v5.1.4, RF-210) · POST/GET
// POST /api/agents/[id]/commands (admin/root) {command, timeoutSeconds?} →
//   crea un comando pendiente que el agente recoge en su siguiente consulta
//   (cada reporte programado o ejecución manual) y ejecuta con techo de tiempo.
// GET  /api/agents/[id]/commands (admin/root) → historial del agente con el
//   registro completo: quién envió, cuándo, resultado, salida y duración.
//
// SALVAGUARDAS (la ejecución remota de comandos es by-design una puerta con
// llave, no un agujero):
//  - Solo administración (requireAdmin) puede enviar.
//  - El agente debe estar registrado y NO bloqueado.
//  - Registro inmutable: el comando queda trazado para siempre con el
//    administrador que lo envió (logAudit + logActivity + fila AgentCommand).
//  - Ventana de recogida de 24 h: vencida sin recoger → estado "expirado".
//  - Salida acotada (60 KB por stream) y payload de resultado ≤ 256 KB.
//  - La organización puede apagar la vía por completo con el ajuste
//    `comandos_remotos_agente` = "deshabilitado" (se chequea en el envío).
import { NextRequest } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/nexoti/auth";
import { db, ok, bad, notFound, serverError, logActivity } from "@/lib/nexoti/server";
import { logAudit } from "@/lib/nexoti/audit";

/** Ventana de recogida: el agente tiene 24 h para consultar el comando. */
export const COMANDO_VENTANA_MS = 24 * 3_600_000;

const createSchema = z.object({
  command: z
    .string()
    .trim()
    .min(1, "El comando no puede estar vacío")
    .max(2000, "El comando admite hasta 2000 caracteres")
    // Una sola línea: el protocolo de recogida del agente (formato de líneas
    // tabulado) y el propio shell lo mantienen robusto ante cualquier contenido.
    .refine((c) => !/[\r\n]/.test(c), "El comando debe ser de una sola línea (sin saltos de línea)"),
  timeoutSeconds: z
    .number()
    .int()
    .min(5, "El tiempo límite mínimo es 5 s")
    .max(600, "El tiempo límite máximo es 600 s")
    .optional()
    .default(120),
});

type Params = { params: Promise<{ id: string }> };

export async function POST(req: NextRequest, { params }: Params) {
  try {
    const guard = requireAdmin(req);
    if (guard instanceof Response) return guard;
    const { id } = await params;
    const body = await req.json();
    const parsed = createSchema.safeParse(body);
    if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Datos inválidos");

    // Corte de seguridad opcional por organización (Setting)
    const corte = await db.setting.findUnique({ where: { key: "comandos_remotos_agente" } });
    if (corte?.value === "deshabilitado") {
      return Response.json(
        { error: "Los comandos remotos están deshabilitados en la configuración de la organización" },
        { status: 403 },
      );
    }

    const agent = await db.agentRegistry.findUnique({
      where: { id },
      include: { asset: { select: { id: true, code: true } } },
    });
    if (!agent) return notFound("Agente no encontrado");
    if (agent.blocked) {
      return bad("El agente está bloqueado y no puede recibir comandos");
    }

    const comando = await db.agentCommand.create({
      data: {
        agentId: agent.id,
        agentName: agent.name,
        assetId: agent.assetId,
        assetCode: agent.asset?.code ?? null,
        command: parsed.data.command,
        timeoutSeconds: parsed.data.timeoutSeconds,
        status: "pending",
        requestedById: guard.id,
        requestedByName: guard.name,
        expiresAt: new Date(Date.now() + COMANDO_VENTANA_MS),
      },
    });

    await logAudit({
      user: guard.name,
      role: guard.role,
      action: "comando_remoto_enviado",
      entity: "agent",
      entityId: comando.id,
      details: `Comando remoto al agente ${agent.name}${agent.asset?.code ? ` (activo ${agent.asset.code})` : ""}: ${parsed.data.command}`,
    });
    await logActivity({
      entity: "agent",
      entityId: agent.id,
      entityLabel: agent.name,
      action: "comando_remoto_enviado",
      details: { command: parsed.data.command, timeoutSeconds: parsed.data.timeoutSeconds },
    });

    return ok({
      id: comando.id,
      status: comando.status,
      expiresAt: comando.expiresAt,
      note: "El agente recoge el comando en su siguiente consulta (reporte programado o ejecución manual).",
    });
  } catch (e) {
    return serverError(e);
  }
}

export async function GET(req: NextRequest, { params }: Params) {
  try {
    const guard = requireAdmin(req);
    if (guard instanceof Response) return guard;
    const { id } = await params;
    const agent = await db.agentRegistry.findUnique({ where: { id } });
    if (!agent) return notFound("Agente no encontrado");

    // Barrido perezoso de vencidos (sin transacción: es idempotente y la
    // actualización condicional evita carreras con el propio agente).
    await db.agentCommand.updateMany({
      where: { agentId: id, status: "pending", expiresAt: { lt: new Date() } },
      data: { status: "expirado" },
    });

    const comandos = await db.agentCommand.findMany({
      where: { agentId: id },
      orderBy: { requestedAt: "desc" },
      take: 50,
    });

    return ok({ commands: comandos });
  } catch (e) {
    return serverError(e);
  }
}
