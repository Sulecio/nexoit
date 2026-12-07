// Nexo TI — API de bitácora de correos y simulador · GET/POST /api/emails
// GET  → últimos correos recibidos + notificaciones salientes
// POST → simula un correo entrante (pasa por todo el pipeline: filtros, tema, auto-respuesta)
import { NextRequest } from "next/server";
import { z } from "zod";
import { db, ok, bad, serverError } from "@/lib/nexoti/server";
import { ensureSeed } from "@/lib/nexoti/seed";
import { processInboundEmail } from "@/lib/nexoti/helpdesk";
import { requireStaff } from "@/lib/nexoti/auth";

const simulateSchema = z.object({
  from: z.string().email("Correo del remitente inválido"),
  fromName: z.string().max(120).nullish(),
  to: z.string().email("Correo destino inválido").nullish(),
  subject: z.string().min(3, "El asunto debe tener al menos 3 caracteres").max(200),
  text: z.string().max(10000).nullish(),
  html: z.string().max(50000).nullish(),
  messageId: z.string().max(200).nullish(),
});

export async function GET(req: NextRequest) {
  try {
    const guard = requireStaff(req);
    if (guard instanceof Response) return guard;
    await ensureSeed();
    const limit = Math.min(Number(req.nextUrl.searchParams.get("limit")) || 30, 100);
    const [emails, notifications] = await Promise.all([
      db.emailLog.findMany({
        orderBy: { createdAt: "desc" },
        take: limit,
      }),
      db.notificationLog.findMany({
        orderBy: { createdAt: "desc" },
        take: limit,
      }),
    ]);
    return ok({ emails, notifications, total: emails.length });
  } catch (e) {
    return serverError(e);
  }
}

export async function POST(req: NextRequest) {
  try {
    const guard = requireStaff(req);
    if (guard instanceof Response) return guard;
    const parsed = simulateSchema.safeParse(await req.json());
    if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Datos inválidos");
    const result = await processInboundEmail({
      from: parsed.data.from,
      fromName: parsed.data.fromName ?? null,
      to: parsed.data.to ?? null,
      subject: parsed.data.subject,
      text: parsed.data.text ?? null,
      html: parsed.data.html ?? null,
      messageId: parsed.data.messageId ?? `sim-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      source: "simulador",
    });
    return ok(result, result.status === "error" ? 400 : 201);
  } catch (e) {
    return serverError(e);
  }
}
