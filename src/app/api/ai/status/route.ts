// Nexo TI — Capa IA: estado y cuota · GET /api/ai/status (v5.0, RF-182)
// Sesión (cualquier rol): flags para el gating de UI + cuota diaria del usuario.
import { requireSession } from "@/lib/nexoti/auth";
import { getAiSettings, aiQuotaStatus } from "@/lib/nexoti/ai/quotas";

export async function GET(req: Request) {
  const guard = requireSession(req);
  if (guard instanceof Response) return guard;
  try {
    const s = await getAiSettings();
    const quota = await aiQuotaStatus(guard.id);
    return Response.json({
      aiEnabled: s.enabled,
      provider: s.provider,
      nexobotEnabled: s.nexobotEnabled,
      nexobotTone: s.nexobotTone,
      nexobotLanguage: s.nexobotLanguage,
      quota,
    });
  } catch {
    return Response.json({ error: "No se pudo leer la configuración de IA" }, { status: 500 });
  }
}
