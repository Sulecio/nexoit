// Nexo TI — matriz de prioridad ITIL (v4.5.0, RF-124a)
// Urgencia x impacto -> prioridad. La matriz vive en Setting.priority_matrix
// (JSON 4x4, mismo vocabulario que la prioridad) y estos helpers centralizan
// la lectura (con fallback al default), la sugerencia y la escritura validada
// para /api/settings (admin) y la creación/edición de tickets.
import { db } from "@/lib/db";
import { parsePriorityMatrix } from "@/lib/nexoti/constants";

/** Niveles válidos de ambos ejes (mismos 4 que la prioridad). */
const LEVELS = ["critica", "alta", "media", "baja"];

/** Matriz configurada en Setting.priority_matrix; default si falta o está corrupta. */
export async function getPriorityMatrix(): Promise<Record<string, Record<string, string>>> {
  const row = await db.setting.findUnique({ where: { key: "priority_matrix" } });
  // parsePriorityMatrix ya cae en DEFAULT_PRIORITY_MATRIX ante valor ausente/inválido
  return parsePriorityMatrix(row?.value);
}

/**
 * Prioridad sugerida por la matriz para el par urgencia x impacto.
 * null si alguno de los ejes no es un nivel válido (o la celda no existe).
 */
export function suggestPriority(
  matrix: Record<string, Record<string, string>>,
  urgency: string,
  impact: string
): string | null {
  if (!LEVELS.includes(urgency) || !LEVELS.includes(impact)) return null;
  return matrix[urgency]?.[impact] ?? null;
}

/** true si el objeto es una matriz 4x4 completa con prioridades válidas. */
function isValidMatrix(m: unknown): m is Record<string, Record<string, string>> {
  if (!m || typeof m !== "object" || Array.isArray(m)) return false;
  const matrix = m as Record<string, Record<string, string>>;
  return LEVELS.every(
    (u) =>
      !!matrix[u] &&
      typeof matrix[u] === "object" &&
      !Array.isArray(matrix[u]) &&
      LEVELS.every((i) => LEVELS.includes(matrix[u][i]))
  );
}

/**
 * Valida y persiste (upsert) la matriz en Setting.priority_matrix.
 * Lanza Error("Matriz de prioridad inválida") si el objeto no es una 4x4
 * completa; devuelve la matriz validada tal como quedó guardada.
 */
export async function setPriorityMatrix(m: unknown): Promise<Record<string, Record<string, string>>> {
  if (!isValidMatrix(m)) throw new Error("Matriz de prioridad inválida");
  const value = JSON.stringify(m);
  await db.setting.upsert({
    where: { key: "priority_matrix" },
    update: { value },
    create: { key: "priority_matrix", value },
  });
  return m;
}
