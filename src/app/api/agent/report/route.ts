// Nexo TI — Ingesta de reportes del agente de inventario (v5.1, RF-195) · POST /api/agent/report
//
// Autenticación SIN sesión de usuario: header `Authorization: Bearer nxa_…`
// (el token plano solo existió al crear el agente; aquí se busca por su
// SHA-256). Desconocido → 401 · bloqueado → 403 con el motivo.
//
// Controles:
//  - Rate-limit en memoria: máx 12 reportes por agente y hora (429 al pasarse).
//  - Payload total acotado a ~512 KB (413 si excede).
//  - Idempotencia: idempotencyKey = sha256(agentId|collectedAt) — un reintento
//    de red devuelve el outcome anterior con `duplicado: true` (200).
//  - Procesamiento en línea (ingest.processReport) → outcome
//    creado|fusionado|actualizado (+ score/reglas en outcomeDetail del snapshot).
//
// Esta ruta está exenta del middleware anti-CSRF (src/middleware.ts): es un
// endpoint de servicio protegido por token Bearer propio (mismo patrón que
// /api/email-inbound), no una mutación de navegador con cookie ambiental.
import { NextRequest } from "next/server";
import { createHash } from "node:crypto";
import { db, ok, bad, serverError } from "@/lib/nexoti/server";
import {
  reportSchema, normalizeReport, processReport, MAX_REPORT_BYTES,
} from "@/lib/nexoti/inventory/ingest";

// ---------- Rate-limit en memoria (12 reportes/agente/hora) ----------

const RL_VENTANA_MS = 3_600_000;
const RL_MAX = 12;
const rlBuckets = new Map<string, number[]>();

/** Ventana deslizante: true si el agente ya gastó su cupo horario. */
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
  // Limpieza oportunista cuando el mapa crece (patrón de api-auth.ts)
  if (rlBuckets.size > 512) {
    for (const [k, stamps] of rlBuckets) {
      if (!stamps.some((t) => t > corte)) rlBuckets.delete(k);
    }
  }
  return false;
}

export async function POST(req: NextRequest) {
  try {
    // ---- 1. Autenticación por token de agente (sin sesión de usuario) ----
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

    // ---- 2. Rate-limit (12/hora por agente) ----
    if (rateLimitHit(agent.id)) {
      return Response.json(
        { error: `Límite de reportes excedido: máximo ${RL_MAX} por hora` },
        { status: 429, headers: { "Retry-After": "3600" } },
      );
    }

    // ---- 3. Payload acotado (~512 KB) y parseo del esquema canónico ----
    const raw = await req.text();
    if (raw.length > MAX_REPORT_BYTES) {
      return Response.json(
        { error: `Payload demasiado grande: el límite es ${Math.round(MAX_REPORT_BYTES / 1024)} KB` },
        { status: 413 },
      );
    }
    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      return bad("El cuerpo no es JSON válido");
    }
    const parsed = reportSchema.safeParse(body);
    if (!parsed.success) {
      return bad(parsed.error.issues[0]?.message ?? "Reporte con esquema inválido");
    }
    const report = normalizeReport(parsed.data);

    // ---- 4. Idempotencia: reintento del mismo agentId|collectedAt ----
    const idempotencyKey = createHash("sha256").update(`${agent.id}|${report.collectedAt}`).digest("hex");
    const previo = await db.inventorySnapshot.findUnique({ where: { idempotencyKey } });
    if (previo) {
      let detalle: { score?: number; rules?: Array<{ clave: string; peso: number }> } = {};
      try {
        detalle = JSON.parse(previo.outcomeDetail ?? "{}");
      } catch {
        // detalle ilegible: se devuelve solo el outcome
      }
      return ok({
        outcome: previo.outcome,
        assetId: previo.assetId ?? undefined,
        score: detalle.score,
        rules: detalle.rules,
        duplicado: true,
      });
    }

    // ---- 5. Procesamiento en línea + snapshot del resultado ----
    let resultado: Awaited<ReturnType<typeof processReport>>;
    try {
      resultado = await processReport(agent, report);
    } catch (e) {
      // El fallo queda trazado como snapshot "error" (visible en cambios
      // recientes del dashboard) y la petición responde 500 genérico.
      console.error("[api/agent/report] fallo al procesar:", e);
      await db.inventorySnapshot
        .create({
          data: {
            agentId: agent.id,
            assetId: null,
            source: "agente",
            idempotencyKey,
            payload: raw.slice(0, MAX_REPORT_BYTES),
            outcome: "error",
            outcomeDetail: JSON.stringify({
              mensaje: e instanceof Error ? e.message : "Error desconocido al procesar el reporte",
            }),
          },
        })
        .catch(() => {});
      return serverError(e);
    }

    await db.inventorySnapshot.create({
      data: {
        agentId: agent.id,
        assetId: resultado.assetId,
        source: "agente",
        idempotencyKey,
        payload: raw.slice(0, MAX_REPORT_BYTES),
        outcome: resultado.outcome,
        outcomeDetail: JSON.stringify({
          score: resultado.score ?? null,
          rules: resultado.rules ?? [],
          mergeLogId: resultado.mergeLogId ?? null,
          agente: agent.name,
        }),
      },
    });

    return ok({
      outcome: resultado.outcome,
      assetId: resultado.assetId,
      score: resultado.score,
      rules: resultado.rules,
      duplicado: false,
    });
  } catch (e) {
    return serverError(e);
  }
}
