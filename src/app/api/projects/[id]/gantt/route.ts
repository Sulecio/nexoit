// Nexo TI — API Gantt/CPM de proyecto · GET /api/projects/[id]/gantt (v4.2, RF-81)
// Personal TI (admin|agente); solicitante → 403; sin sesión → 401.
// Devuelve el GanttData completo (contrato src/lib/nexoti/gantt-types.ts):
// proyecto + tareas proyectadas (WBS, ES/EF/LS/LF, criticidad) + dependencias
// + ruta crítica + summary con health.
import { NextRequest } from "next/server";
import { ok, notFound, serverError } from "@/lib/nexoti/server";
import { buildGanttData, requireStaff } from "@/lib/nexoti/gantt-server";

type Params = { params: Promise<{ id: string }> };

export async function GET(req: NextRequest, { params }: Params) {
  try {
    const guard = requireStaff(req);
    if ("response" in guard) return guard.response;

    const { id } = await params;
    const gantt = await buildGanttData(id);
    if (!gantt) return notFound("Proyecto no encontrado");
    return ok(gantt);
  } catch (e) {
    return serverError(e);
  }
}
