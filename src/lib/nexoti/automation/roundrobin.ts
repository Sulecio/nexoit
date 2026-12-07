/**
 * Nexo TI — Asignación round-robin (v4.6.0 · RF-134)
 *
 * Reparte tickets entre el personal TI elegible de forma equitativa: cada
 * llamada devuelve el siguiente candidato del pool y avanza un puntero
 * persistente (Setting "rr_pointer", un JSON { [ambito]: contador } con un
 * ámbito por equipo más el ámbito "global").
 *
 * El orden de los candidatos es ESTABLE (createdAt asc, luego id asc) para que
 * el reparto sea reproducible entre reinicios del servidor.
 */
import { db } from "@/lib/db";

/** Clave del Setting donde viven los punteros round-robin. */
const RR_POINTER_KEY = "rr_pointer";

interface CandidatoRR {
  id: string;
  createdAt: Date;
}

/** Roles con licencia para recibir tickets por round-robin. */
const ROLES_ASIGNABLES = ["admin", "agente"];

/**
 * Devuelve el userId del siguiente agente/admin en el reparto circular.
 *
 * - Con teamId: candidatos = miembros de ese equipo con rol admin/agente y
 *   activos (un equipo sin miembros elegibles devuelve null).
 * - Sin teamId (null/""/undefined): pool global de todo el staff activo.
 * - Sin candidatos: null (el llamador decide cómo registrar el fallo).
 *
 * Los errores de BD propagan hacia arriba — el motor de automatización los
 * atrapa por acción y quedan en la bitácora AutomationLog.
 */
export async function pickRoundRobinAssignee(teamId?: string | null): Promise<string | null> {
  const equipo = teamId?.trim() || null;
  let candidatos: CandidatoRR[];

  if (equipo) {
    const membresias = await db.teamMember.findMany({
      where: { teamId: equipo },
      select: {
        user: {
          select: { id: true, role: true, active: true, createdAt: true },
        },
      },
    });
    candidatos = membresias
      .map((m) => m.user)
      .filter((u) => u.active && ROLES_ASIGNABLES.includes(u.role))
      .map((u) => ({ id: u.id, createdAt: u.createdAt }));
  } else {
    candidatos = await db.user.findMany({
      where: { role: { in: ROLES_ASIGNABLES }, active: true },
      select: { id: true, createdAt: true },
    });
  }

  if (candidatos.length === 0) return null;

  // Orden estable e independiente del motor de BD subyacente.
  candidatos.sort((a, b) => {
    const porFecha = a.createdAt.getTime() - b.createdAt.getTime();
    return porFecha !== 0 ? porFecha : (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  });

  // ---- Puntero persistente por ámbito (equipo o "global") ----
  const ambito = equipo ?? "global";
  const row = await db.setting.findUnique({ where: { key: RR_POINTER_KEY } });

  let puntero: Record<string, number> = {};
  if (row) {
    try {
      const parsed: unknown = JSON.parse(row.value);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        puntero = parsed as Record<string, number>;
      }
    } catch {
      puntero = {}; // JSON corrupto: reinicia el reparto, no rompe la operación
    }
  }

  const actualRaw = puntero[ambito];
  const actual = Number.isFinite(actualRaw) ? Math.floor(actualRaw as number) : 0;
  const indice = ((actual % candidatos.length) + candidatos.length) % candidatos.length; // tolera contadores corruptos negativos

  puntero[ambito] = actual + 1;
  await db.setting.upsert({
    where: { key: RR_POINTER_KEY },
    update: { value: JSON.stringify(puntero) },
    create: { key: RR_POINTER_KEY, value: JSON.stringify(puntero) },
  });

  return candidatos[indice].id;
}
