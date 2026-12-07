// Nexo TI — POST /api/projects/notify-scan (v4.3, RF-88)
// Dispara el motor de alertas de proyecto (notify-scan.ts): tareas críticas
// retrasadas y hitos a ≤ 3 días laborables. Personal TI únicamente.
//
// Body opcional: { "projectId": "..." } para escanear un solo proyecto
// (lo usa el cierre del Gantt tras reprogramar); sin body escanea todos los
// proyectos activos/planificación con datos de planificación.
//
// Respuesta: { scannedProjects, criticalAlerts, milestoneAlerts, created }
// — `created: 0` con alertas > 0 significa que ya se notificaron hoy
// (anti-spam §9.4: una notificación por tarea por día).
import { scanProjectAlerts } from "@/lib/nexoti/notify-scan";
import { requireStaff } from "@/lib/nexoti/gantt-server";

export async function POST(req: Request) {
  const guard = requireStaff(req);
  // v4.7 (F-001): StaffGuard es una unión sin discriminante {session}|{response}
  // — se estrecha con "in" (guard.response directo no compila en TS estricto).
  if ("response" in guard) return guard.response;

  let projectId: string | undefined;
  try {
    const body = (await req.json()) as { projectId?: unknown } | null;
    if (body && typeof body.projectId === "string" && body.projectId.length > 0) {
      projectId = body.projectId;
    }
  } catch {
    // body vacío o no-JSON → escaneo global (caso de la vista al montar)
  }

  const summary = await scanProjectAlerts(projectId);
  return Response.json(summary);
}
