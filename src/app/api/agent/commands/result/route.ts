// Nexo TI — Reporte del resultado de un comando remoto (v5.1.4, RF-210) · POST
// /api/agent/commands/result
//
// El agente ejecuta cada comando recogido (con techo de tiempo) y devuelve:
//   {commandId, exitCode, stdout, stderr, durationMs, timedOut?}
// La salida queda acotada (60 KB por stream aquí, 256 KB de payload total) y el
// resultado queda registrado para siempre en la fila del comando + bitácora de
// auditoría (comando_remoto_ejecutado).
//
// Autenticación por token Bearer del agente (mismo patrón que /api/agent/report).
// Ruta exenta del anti-CSRF del middleware (sin cookies ambientales).
import { NextRequest } from "next/server";
import { createHash } from "node:crypto";
import { z } from "zod";
import { db, ok, bad, serverError } from "@/lib/nexoti/server";
import { logAudit } from "@/lib/nexoti/audit";

const MAX_RESULT_BYTES = 256 * 1024;
const MAX_STREAM_CHARS = 60_000;

const resultSchema = z.object({
  commandId: z.string().trim().min(1),
  exitCode: z.number().int().min(-2147483648).max(2147483647).nullable(),
  stdout: z.string().max(MAX_STREAM_CHARS * 2).optional().default(""),
  stderr: z.string().max(MAX_STREAM_CHARS * 2).optional().default(""),
  durationMs: z.number().int().nonnegative().max(3_600_000).optional(),
  timedOut: z.boolean().optional().default(false),
});

export async function POST(req: NextRequest) {
  try {
    // ---- Autenticación por token de agente ----
    const auth = req.headers.get("authorization");
    const presentado = auth?.startsWith("Bearer ") ? auth.slice(7).trim() : "";
    if (!presentado || !presentado.startsWith("nxa_")) {
      return Response.json({ error: "Token de agente ausente o inválido" }, { status: 401 });
    }
    const tokenHash = createHash("sha256").update(presentado).digest("hex");
    const agent = await db.agentRegistry.findUnique({ where: { tokenHash } });
    if (!agent) {
      return Response.json({ error: "Token de agente inválido o revocado" }, { status: 401 });
    }
    if (agent.blocked) {
      return Response.json({ error: "Agente bloqueado" }, { status: 403 });
    }

    // ---- Payload acotado ----
    const raw = await req.text();
    if (raw.length > MAX_RESULT_BYTES) {
      return Response.json(
        { error: `Payload demasiado grande: el límite es ${Math.round(MAX_RESULT_BYTES / 1024)} KB` },
        { status: 413 },
      );
    }
    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      return bad("El cuerpo no es JSON válido");
    }
    const parsed = resultSchema.safeParse(body);
    if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Datos inválidos");

    // ---- El comando debe pertenecer a ESTE agente y estar en vuelo ----
    const comando = await db.agentCommand.findUnique({ where: { id: parsed.data.commandId } });
    if (!comando || comando.agentId !== agent.id) {
      return bad("Comando desconocido para este agente");
    }
    if (comando.status !== "sent") {
      // Reintento de red del propio agente: idempotente, se devuelve el estado.
      return ok({ id: comando.id, status: comando.status, duplicado: true });
    }

    const status =
      parsed.data.timedOut ? "timeout" : parsed.data.exitCode === 0 ? "done" : "failed";

    const actualizado = await db.agentCommand.update({
      where: { id: comando.id },
      data: {
        status,
        exitCode: parsed.data.exitCode,
        stdout: parsed.data.stdout.slice(0, MAX_STREAM_CHARS) || null,
        stderr: parsed.data.stderr.slice(0, MAX_STREAM_CHARS) || null,
        durationMs: parsed.data.durationMs ?? null,
        finishedAt: new Date(),
      },
    });

    await logAudit({
      user: agent.name,
      role: "agente",
      action: "comando_remoto_ejecutado",
      entity: "agent",
      entityId: comando.id,
      details: `Agente ${agent.name} ejecutó «${comando.command}» → ${status}${parsed.data.exitCode != null ? ` (exit ${parsed.data.exitCode})` : ""}${parsed.data.durationMs != null ? ` en ${parsed.data.durationMs} ms` : ""}`,
    });

    return ok({ id: actualizado.id, status: actualizado.status, duplicado: false });
  } catch (e) {
    return serverError(e);
  }
}
