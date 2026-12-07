// ===== Motor CPM/ruta crítica — SPEC v4.2 RF-80 =====
// Librería PURA server-side: sin BD, sin React y sin dependencias externas.
// computeCpm opera con offsets de días laborables (intervalos half-open [es, ef));
// las fechas ISO "YYYY-MM-DD" solo aparecen en las utilidades de calendario,
// con aritmética Date.UTC pura (sin DST ni zonas horarias).

export type DepType = "FS" | "SS" | "FF" | "SF";

/** Arista del grafo de tareas de un proyecto. lag en días laborables (puede ser negativo). */
export interface CpmEdge {
  from: string;
  to: string;
  type: DepType;
  lag: number;
}

export interface CpmNodeInput {
  id: string;
  /** duración en días laborables ya convertida (hito = 0; degradado = 1) */
  duration: number;
  /** restricción de calendario en offset de días laborables desde el inicio del proyecto */
  constraint?: { type: "no_iniciar_antes" | "no_terminar_despues"; offsetDays: number };
  /** modo degradado: piso fijo de ES (offset días laborables); ancla la barra a su dueDate */
  anchorOffset?: number;
}

export interface CpmNodeResult {
  id: string;
  /** offsets en días laborables (half-open: la tarea ocupa [es, ef)) */
  es: number;
  ef: number;
  ls: number;
  lf: number;
  totalFloat: number;
  freeFloat: number;
  /** |totalFloat| < 1e-6 */
  critical: boolean;
}

export interface CpmResult {
  nodes: CpmNodeResult[];
  /** duración del proyecto en días laborables = max(ef) */
  projectDuration: number;
  /** ids de tareas de la cadena crítica en orden topológico */
  criticalPath: string[];
  hasCycle: boolean;
  /** si hasCycle, las aristas que forman/participan del ciclo (para el 409 de la API) */
  cycleEdges: CpmEdge[];
}

const EPS = 1e-6;
const DEP_TYPES: readonly DepType[] = ["FS", "SS", "FF", "SF"];

// ---------- candidatos por tipo de dependencia (documento §4) ----------

/** cota inferior que una arista entrante impone sobre ES (forward pass, paso 2) */
function forwardCand(type: DepType, lag: number, p: CpmNodeResult, dur: number): number {
  switch (type) {
    case "FS": return p.ef + lag;
    case "SS": return p.es + lag;
    case "FF": return p.ef + lag - dur;
    case "SF": return p.es + lag - dur;
  }
}

/** cota superior que una arista saliente impone sobre LF (backward pass, paso 4) */
function backwardCand(type: DepType, lag: number, s: CpmNodeResult, dur: number): number {
  switch (type) {
    case "FS": return s.ls - lag;
    case "SS": return s.ls - lag + dur;
    case "FF": return s.lf - lag;
    case "SF": return s.lf - lag + dur;
  }
}

/** holgura libre que exige una arista hacia la sucesora (paso 5) */
function freeFloatCand(type: DepType, s: CpmNodeResult, r: CpmNodeResult): number {
  switch (type) {
    case "FS": return s.es - r.ef;
    case "SS": return s.es - r.es;
    case "FF": return s.ef - r.ef;
    case "SF": return s.ef - r.es;
  }
}

/** ¿enlace crítico consistente ("arista ajustada") con tolerancia 1e-6? (paso 6).
 *  El lag se aplica a los cuatro tipos: es la condición de arista activa. */
function isTightLink(type: DepType, lag: number, p: CpmNodeResult, s: CpmNodeResult): boolean {
  switch (type) {
    case "FS": return Math.abs(p.ef + lag - s.es) < EPS;
    case "SS": return Math.abs(p.es + lag - s.es) < EPS;
    case "FF": return Math.abs(p.ef + lag - s.ef) < EPS;
    case "SF": return Math.abs(p.es + lag - s.ef) < EPS;
  }
}

/** ---------- computeCpm ---------- */

export function computeCpm(nodes: CpmNodeInput[], edges: CpmEdge[]): CpmResult {
  const nodeList = Array.isArray(nodes) ? nodes : [];
  const edgeList = Array.isArray(edges) ? edges : [];

  // saneamiento: ids duplicados (gana la última ocurrencia), duración >= 0
  const nodeMap = new Map<string, CpmNodeInput>();
  for (const n of nodeList) {
    if (!n || typeof n.id !== "string") continue;
    const dur = typeof n.duration === "number" && Number.isFinite(n.duration) ? Math.max(0, n.duration) : 0;
    nodeMap.set(n.id, { ...n, duration: dur });
  }
  const ids = [...nodeMap.keys()];
  const idSet = new Set(ids);

  // aristas válidas: extremos conocidos, tipo conocido y lag finito (los self-loops se quedan → ciclo)
  const validEdges: CpmEdge[] = [];
  for (const e of edgeList) {
    if (!e || !idSet.has(e.from) || !idSet.has(e.to)) continue;
    if (!DEP_TYPES.includes(e.type)) continue;
    validEdges.push({
      from: e.from,
      to: e.to,
      type: e.type,
      lag: typeof e.lag === "number" && Number.isFinite(e.lag) ? e.lag : 0,
    });
  }

  // adyacencias
  const inEdges = new Map<string, CpmEdge[]>(ids.map((id): [string, CpmEdge[]] => [id, []]));
  const outEdges = new Map<string, CpmEdge[]>(ids.map((id): [string, CpmEdge[]] => [id, []]));
  const inDeg = new Map<string, number>(ids.map((id): [string, number] => [id, 0]));
  for (const e of validEdges) {
    outEdges.get(e.from)!.push(e);
    inEdges.get(e.to)!.push(e);
    inDeg.set(e.to, inDeg.get(e.to)! + 1);
  }

  // --- paso 1: Kahn (cola FIFO → orden topológico determinista por inserción) ---
  const queue: string[] = ids.filter(id => inDeg.get(id) === 0);
  const topo: string[] = [];
  for (let qi = 0; qi < queue.length; qi++) {
    const id = queue[qi]!;
    topo.push(id);
    for (const e of outEdges.get(id)!) {
      const remain = inDeg.get(e.to)! - 1;
      inDeg.set(e.to, remain);
      if (remain === 0) queue.push(e.to);
    }
  }
  const topoSet = new Set(topo);
  const hasCycle = topo.length < ids.length;
  const cycleNodes = new Set(ids.filter(id => !topoSet.has(id)));
  // aristas entre nodos no procesados = las que forman/participan del ciclo
  const cycleEdges = hasCycle
    ? validEdges.filter(e => cycleNodes.has(e.from) && cycleNodes.has(e.to))
    : [];

  // resultados: los nodos en ciclo quedan en cero (sin excepción; la API decide el 409)
  const res = new Map<string, CpmNodeResult>(
    ids.map((id): [string, CpmNodeResult] => [
      id,
      { id, es: 0, ef: 0, ls: 0, lf: 0, totalFloat: 0, freeFloat: 0, critical: false },
    ]),
  );

  // --- paso 2: forward pass (ES/EF) en orden topológico ---
  for (const id of topo) {
    const node = nodeMap.get(id)!;
    const r = res.get(id)!;
    const dur = node.duration;
    // piso: ES >= 0; el ancla degradada y no_iniciar_antes se respetan también tras las aristas
    let es = 0;
    if (typeof node.anchorOffset === "number" && Number.isFinite(node.anchorOffset)) {
      es = Math.max(es, node.anchorOffset);
    }
    const c = node.constraint;
    if (c && c.type === "no_iniciar_antes" && Number.isFinite(c.offsetDays)) {
      es = Math.max(es, c.offsetDays);
    }
    for (const e of inEdges.get(id)!) {
      const p = res.get(e.from)!; // predecesor ya procesado (garantizado por Kahn)
      es = Math.max(es, forwardCand(e.type, e.lag, p, dur));
    }
    r.es = es;
    r.ef = es + dur;
  }

  // --- paso 3: duración del proyecto = max(EF) ---
  let projectDuration = 0;
  for (const id of topo) projectDuration = Math.max(projectDuration, res.get(id)!.ef);

  // sucesoras efectivas: solo entre nodos procesados (los del ciclo no tienen LS/LF válidos)
  const succOf = new Map<string, CpmEdge[]>(ids.map((id): [string, CpmEdge[]] => [id, []]));
  for (const e of validEdges) {
    if (topoSet.has(e.from) && topoSet.has(e.to)) succOf.get(e.from)!.push(e);
  }

  // --- paso 4: backward pass (LF/LS) en orden inverso ---
  for (let i = topo.length - 1; i >= 0; i--) {
    const id = topo[i]!;
    const node = nodeMap.get(id)!;
    const r = res.get(id)!;
    const dur = node.duration;
    const succs = succOf.get(id)!;
    // sin sucesoras → cierra con el proyecto; no_terminar_despues = cota superior
    let lf = succs.length === 0 ? projectDuration : Number.POSITIVE_INFINITY;
    const c = node.constraint;
    if (c && c.type === "no_terminar_despues" && Number.isFinite(c.offsetDays)) {
      lf = Math.min(lf, c.offsetDays);
    }
    for (const e of succs) {
      lf = Math.min(lf, backwardCand(e.type, e.lag, res.get(e.to)!, dur));
    }
    r.lf = lf;
    r.ls = lf - dur;
  }

  // --- paso 5: holguras y criticidad ---
  for (const id of topo) {
    const r = res.get(id)!;
    const succs = succOf.get(id)!;
    r.totalFloat = r.ls - r.es;
    if (succs.length === 0) {
      r.freeFloat = projectDuration - r.ef;
    } else {
      let ff = Number.POSITIVE_INFINITY;
      for (const e of succs) ff = Math.min(ff, freeFloatCand(e.type, res.get(e.to)!, r));
      r.freeFloat = ff;
    }
    r.critical = Math.abs(r.totalFloat) < EPS;
  }

  // --- paso 6: cadena crítica = cadena más larga del subgrafo crítico con aristas ajustadas ---
  const chainLen = new Map<string, number>();
  const chainPred = new Map<string, string>();
  for (const id of topo) {
    const r = res.get(id)!;
    if (!r.critical) continue;
    let len = 1;
    for (const e of inEdges.get(id)!) {
      const p = res.get(e.from)!;
      if (!p.critical || !isTightLink(e.type, e.lag, p, r)) continue;
      const pl = chainLen.get(e.from) ?? 1;
      if (pl + 1 > len) {
        len = pl + 1;
        chainPred.set(id, e.from);
      }
    }
    chainLen.set(id, len);
  }
  let bestEnd: string | null = null;
  let bestLen = 0;
  for (const id of topo) {
    const l = chainLen.get(id);
    if (l !== undefined && l > bestLen) {
      bestLen = l;
      bestEnd = id;
    }
  }
  const criticalPath: string[] = [];
  let cur: string | null = bestEnd;
  while (cur !== null) {
    criticalPath.push(cur);
    cur = chainPred.get(cur) ?? null;
  }
  criticalPath.reverse();

  return {
    nodes: ids.map(id => res.get(id)!),
    projectDuration,
    criticalPath,
    hasCycle,
    cycleEdges,
  };
}

// ===== Calendario laborable (fechas ISO, UTC puro) =====

export interface WorkCalendar {
  /** días ISO laborables, 1=lunes … 7=domingo. Default [1,2,3,4,5] */
  workingDays: number[];
  /** feriados como fechas ISO "YYYY-MM-DD" */
  holidays: string[];
}

/** Calendario por defecto (lun–vie, sin feriados). Congelado: construye calendarios
 *  propios con literales o spread, no mutando este. */
export const DEFAULT_CALENDAR: WorkCalendar = (() => {
  const cal: WorkCalendar = { workingDays: [1, 2, 3, 4, 5], holidays: [] };
  Object.freeze(cal.workingDays);
  Object.freeze(cal.holidays);
  Object.freeze(cal);
  return cal;
})();

const MS_PER_DAY = 86_400_000;
const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** "YYYY-MM-DD" → número de día desde epoch UTC. NaN si el string no es una fecha válida. */
function isoToDayNum(iso: string): number {
  const m = ISO_DATE_RE.exec(typeof iso === "string" ? iso : "");
  if (!m) return Number.NaN;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const ms = Date.UTC(y, mo - 1, d);
  if (!Number.isFinite(ms)) return Number.NaN;
  const dt = new Date(ms);
  // rechaza desbordes de calendario (p.ej. 2026-02-30, que Date.UTC normaliza a marzo)
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) {
    return Number.NaN;
  }
  return Math.round(ms / MS_PER_DAY);
}

/** número de día desde epoch → "YYYY-MM-DD" */
function dayNumToIso(dayNum: number): string {
  const dt = new Date(dayNum * MS_PER_DAY);
  const y = dt.getUTCFullYear();
  const mo = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const d = String(dt.getUTCDate()).padStart(2, "0");
  return `${y}-${mo}-${d}`;
}

/** día de semana ISO (1=lunes … 7=domingo) de un día-epoch */
function isoWeekday(dayNum: number): number {
  const g = new Date(dayNum * MS_PER_DAY).getUTCDay(); // 0=domingo
  return g === 0 ? 7 : g;
}

interface NormCal {
  working: Set<number>;
  holidays: Set<number>;
}

/** normaliza: workingDays vacío/inválido → [1..5]; feriados con fecha inválida se ignoran */
function normalizeCalendar(cal?: WorkCalendar | null): NormCal {
  const raw =
    cal && Array.isArray(cal.workingDays) && cal.workingDays.length > 0
      ? cal.workingDays
      : [1, 2, 3, 4, 5];
  const working = new Set(raw.filter(d => Number.isInteger(d) && d >= 1 && d <= 7));
  if (working.size === 0) for (const d of [1, 2, 3, 4, 5]) working.add(d);
  const holidays = new Set<number>();
  if (cal && Array.isArray(cal.holidays)) {
    for (const h of cal.holidays) {
      const dn = isoToDayNum(h);
      if (Number.isFinite(dn)) holidays.add(dn);
    }
  }
  return { working, holidays };
}

function isWorkingDay(dayNum: number, nc: NormCal): boolean {
  return nc.working.has(isoWeekday(dayNum)) && !nc.holidays.has(dayNum);
}

/**
 * Fecha ISO del n-ésimo (0-based) día laborable a partir de startISO (inclusive).
 * Índice 0 = startISO si es laborable (si no, el primer laborable posterior).
 */
export function workingDayIndexToDate(startISO: string, index: number, cal?: WorkCalendar): string {
  const start = isoToDayNum(startISO);
  if (!Number.isFinite(start)) {
    throw new TypeError(`workingDayIndexToDate: startISO inválido: ${String(startISO)}`);
  }
  const nc = normalizeCalendar(cal);
  let i = Number.isFinite(index) ? Math.trunc(index) : 0;
  let d = start;
  if (i >= 0) {
    while (!isWorkingDay(d, nc)) d += 1;
    while (i > 0) {
      d += 1;
      if (isWorkingDay(d, nc)) i -= 1;
    }
  } else {
    // índices negativos (fuera de contrato): espejo hacia atrás
    while (!isWorkingDay(d, nc)) d -= 1;
    while (i < 0) {
      d -= 1;
      if (isWorkingDay(d, nc)) i += 1;
    }
  }
  return dayNumToIso(d);
}

/**
 * Inversa: índice (0-based) de dateISO. Cuenta laborables en [startISO, dateISO)
 * con clamp a >= 0. Si dateISO cae en día no laborable, devuelve el índice del
 * último laborable previo ("el sábado cuenta hasta el viernes").
 */
export function dateToWorkingDayIndex(startISO: string, dateISO: string, cal?: WorkCalendar): number {
  const start = isoToDayNum(startISO);
  const end = isoToDayNum(dateISO);
  if (!Number.isFinite(start)) {
    throw new TypeError(`dateToWorkingDayIndex: startISO inválido: ${String(startISO)}`);
  }
  if (!Number.isFinite(end)) {
    throw new TypeError(`dateToWorkingDayIndex: dateISO inválido: ${String(dateISO)}`);
  }
  const nc = normalizeCalendar(cal);
  if (end <= start) return 0;
  let count = 0;
  for (let d = start; d < end; d++) {
    if (isWorkingDay(d, nc)) count += 1;
  }
  if (!isWorkingDay(end, nc)) count = Math.max(0, count - 1);
  return count;
}
