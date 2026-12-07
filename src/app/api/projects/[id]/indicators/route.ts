// Nexo TI — API de indicadores PERT/EVM · GET /api/projects/[id]/indicators (v4.3, RF-84/85)
// Personal TI (admin|agente); solicitante → 403; sin sesión → 401.
// Devuelve el IndicatorsData completo (contrato src/lib/nexoti/indicators-types.ts):
// bloque PERT de la ruta crítica, EVM (BAC/PV/EV/AC, SPI/CPI, EAC/ETC/VAC/TCPI),
// salud ponderada, curva S, burndown semanal y tabla de tareas críticas.
// no-store: los indicadores dependen de "hoy" y del estado vivo del proyecto.
import { NextRequest } from "next/server";
import { ok, notFound, serverError } from "@/lib/nexoti/server";
import { requireStaff } from "@/lib/nexoti/gantt-server";
import { buildIndicatorsData } from "@/lib/nexoti/indicators-server";

type Params = { params: Promise<{ id: string }> };

export async function GET(req: NextRequest, { params }: Params) {
  try {
    const guard = requireStaff(req);
    if ("response" in guard) return guard.response;

    const { id } = await params;
    const data = await buildIndicatorsData(id);
    if (!data) return notFound("Proyecto no encontrado");
    const res = ok(data);
    res.headers.set("Cache-Control", "no-store");
    return res;
  } catch (e) {
    return serverError(e);
  }
}
