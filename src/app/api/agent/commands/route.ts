// Nexo TI — Recogida de comandos por el agente (v5.1.4, RF-210) · GET /api/agent/commands
//
// El agente consulta esta ruta en CADA ejecución (tras enviar su reporte):
// devuelve hasta 5 comandos pendientes y los marca "sent" de forma condicional
// (updateMany con status="pending" — si dos ejecuciones del agente se cruzan,
// una sola se queda el comando; la otra no lo ve).
//
// Autenticación SIN sesión: `Authorization: Bearer nxa_...` (mismo patrón que
// /api/agent/report: sha256 del token en BD). Ruta exenta del anti-CSRF en el
// middleware (sin cookies ambientales no existe el vector).
import { NextRequest } from "next/server";
import { createHash } from "node:crypto";
import { db, ok, serverError } from "@/lib/nexoti/server";

// ---------- Rate-limit en memoria (60 consultas/agente/hora) ----------
// El agente consulta una vez por ejecución: el cron horario da 24/día; el
// límite deja margen para ejecuciones manuales sin abrir martilleo.
const RL_VENTANA_MS = 3_600_000;
const RL_MAX = 60;
const rlBuckets = new Map<string, number[]>();

function rateLimitHit(agentId: string): boolean {
  const ahora = Date.now();
  const corte = ahora - RL_VENTANA_MS;
  const frescos = (rlBuckets.get(agentId) ?? []).filter((t) => t > corte);
  if (frescos.length >= RL_MAX) {
    rlBuckets.set(agentId, frescos);
    return true;
  }
  frescos.push(ahora);
  rlBuckets.set(agentId, frescos);
  if (rlBuckets.size > 512) {
    for (const [k, stamps] of rlBuckets) {
      if (!stamps.some((t) => t > corte)) rlBuckets.delete(k);
    }
  }
  return false;
}

export async function GET(req: NextRequest) {
  try {
    // ---- Autenticación por token de agente ----
    const auth = req.headers.get("authorization");
    const presentado = auth?.startsWith("Bearer ") ? auth.slice(7).trim() : "";
    if (!presentado || !presentado.startsWith("nxa_")) {
      return Response.json(
        { error: "Token de agente ausente o con formato inválido: se espera Authorization: Bearer nxa_..." },
        { status: 401 },
      );
    }
    const tokenHash = createHash("sha256").update(presentado).digest("hex");
    const agent = await db.agentRegistry.findUnique({ where: { tokenHash } });
    if (!agent) {
      return Response.json({ error: "Token de agente inválido o revocado" }, { status: 401 });
    }
    if (agent.blocked) {
      return Response.json(
        { error: "Agente bloqueado", blockedReason: agent.blockedReason ?? "Sin motivo especificado" },
        { status: 403 },
      );
    }
    if (rateLimitHit(agent.id)) {
      return Response.json(
        { error: `Límite de consultas excedido: máximo ${RL_MAX} por hora` },
        { status: 429, headers: { "Retry-After": "3600" } },
      );
    }

    // ---- Corte de seguridad por organización (defense in depth) ----
    const corte = await db.setting.findUnique({ where: { key: "comandos_remotos_agente" } });
    if (corte?.value === "deshabilitado") {
      return ok({ commands: [], disabled: true });
    }

    // ---- Barrido perezoso de vencidos ----
    await db.agentCommand.updateMany({
      where: { agentId: agent.id, status: "pending", expiresAt: { lt: new Date() } },
      data: { status: "expirado" },
    });

    // ---- Entrega condicional: solo pendientes, más antiguos primero ----
    const pendientes = await db.agentCommand.findMany({
      where: { agentId: agent.id, status: "pending" },
      orderBy: { requestedAt: "asc" },
      take: 5,
    });
    const entregados: Array<{ id: string; command: string; timeoutSeconds: number }> = [];
    for (const c of pendientes) {
      const res = await db.agentCommand.updateMany({
        where: { id: c.id, status: "pending" },
        data: { status: "sent", sentAt: new Date() },
      });
      if (res.count === 1) {
        entregados.push({ id: c.id, command: c.command, timeoutSeconds: c.timeoutSeconds });
      }
    }

    // ---- Formato de líneas (agentes shell sin jq/python) ----
    // ?format=lines → "id<TAB>comando<TAB>segundos" por línea: parseo trivial
    // en bash/zsh sin librerías. Tabuladores y saltos del comando se normalizan
    // a espacios para no romper la separación de campos.
    if (new URL(req.url).searchParams.get("format") === "lines") {
      const cuerpo = entregados
        .map((c) => `${c.id}\t${c.command.replace(/[\t\r\n]+/g, " ")}\t${c.timeoutSeconds}`)
        .join("\n");
      return new Response(cuerpo, {
        status: 200,
        headers: { "content-type": "text/plain; charset=utf-8" },
      });
    }

    return ok({ commands: entregados });
  } catch (e) {
    return serverError(e);
  }
}
