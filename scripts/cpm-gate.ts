// GATE G2 — aceptación del motor CPM (SPEC v4.2 §4, RF-80)
// Script plano SIN framework de tests. Ejecutar: bun scripts/cpm-gate.ts
// Imprime ✓/✗ por aserción y termina con "GATE G2: PASS (n/n)" o "FAIL"
// (exit code 1 si falla alguna aserción).

import {
  computeCpm,
  dateToWorkingDayIndex,
  workingDayIndexToDate,
  DEFAULT_CALENDAR,
  type CpmEdge,
  type CpmNodeInput,
  type CpmNodeResult,
} from "../src/lib/nexoti/cpm";

let pass = 0;
let fail = 0;
const failed: string[] = [];

function check(name: string, cond: boolean, detail = ""): void {
  if (cond) {
    pass += 1;
    console.log(`✓ ${name}`);
  } else {
    fail += 1;
    failed.push(name);
    console.log(`✗ ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

function near(a: number, b: number): boolean {
  return Math.abs(a - b) < 1e-6;
}

function fmt(r: CpmNodeResult | undefined): string {
  if (!r) return "nodo ausente";
  return `es=${r.es} ef=${r.ef} ls=${r.ls} lf=${r.lf} HT=${r.totalFloat} HL=${r.freeFloat} crítica=${r.critical}`;
}

const N = (id: string, duration: number, extra: Partial<CpmNodeInput> = {}): CpmNodeInput => ({
  id,
  duration,
  ...extra,
});
const E = (from: string, to: string, type: CpmEdge["type"] = "FS", lag = 0): CpmEdge => ({
  from,
  to,
  type,
  lag,
});
const byId = (rs: CpmNodeResult[], id: string): CpmNodeResult | undefined => rs.find(n => n.id === id);

// ============================== Caso 1 ==============================
// Ejemplo numérico §4.2: 7 tareas, todas FS lag 0, inicio lunes 2026-11-09.
console.log("== Caso 1: ejemplo numérico §4.2 (7 tareas, todas FS lag 0) ==");
const c1 = computeCpm(
  [N("A", 2), N("B", 5), N("C", 4), N("D", 6), N("E", 5), N("F", 3), N("G", 0)],
  [E("A", "B"), E("A", "C"), E("B", "D"), E("C", "E"), E("D", "E"), E("E", "F"), E("F", "G")],
);
// tabla exacta del documento: ES, EF, LS, LF, HT, HL, crítica
const c1Expected: Array<[string, number, number, number, number, number, number, boolean]> = [
  ["A", 0, 2, 0, 2, 0, 0, true],
  ["B", 2, 7, 2, 7, 0, 0, true],
  ["C", 2, 6, 9, 13, 7, 7, false],
  ["D", 7, 13, 7, 13, 0, 0, true],
  ["E", 13, 18, 13, 18, 0, 0, true],
  ["F", 18, 21, 18, 21, 0, 0, true],
  ["G", 21, 21, 21, 21, 0, 0, true],
];
for (const [id, es, ef, ls, lf, tf, ff, crit] of c1Expected) {
  const r = byId(c1.nodes, id);
  const ok =
    !!r &&
    near(r.es, es) &&
    near(r.ef, ef) &&
    near(r.ls, ls) &&
    near(r.lf, lf) &&
    near(r.totalFloat, tf) &&
    near(r.freeFloat, ff) &&
    r.critical === crit;
  check(
    `C1 tabla ${id}: ES,EF,LS,LF,HT,HL,crítica = ${es},${ef},${ls},${lf},${tf},${ff},${crit ? "SÍ" : "NO"}`,
    ok,
    `got ${fmt(r)}`,
  );
}
check("C1 projectDuration === 21", c1.projectDuration === 21, `got ${c1.projectDuration}`);
check(
  'C1 criticalPath === ["A","B","D","E","F","G"] (orden topológico)',
  JSON.stringify(c1.criticalPath) === JSON.stringify(["A", "B", "D", "E", "F", "G"]),
  `got ${JSON.stringify(c1.criticalPath)}`,
);
check("C1 hasCycle === false y sin cycleEdges", c1.hasCycle === false && c1.cycleEdges.length === 0);

// ============================== Caso 1b ==============================
// Calendario laborable (projectStart = lunes 2026-11-09).
console.log("\n== Caso 1b: calendario laborable (inicio lunes 2026-11-09) ==");
check(
  'workingDayIndexToDate("2026-11-09", 0) === "2026-11-09"',
  workingDayIndexToDate("2026-11-09", 0) === "2026-11-09",
);
check(
  'workingDayIndexToDate("2026-11-09", 5) === "2026-11-16" (salta finde 14-15 nov)',
  workingDayIndexToDate("2026-11-09", 5) === "2026-11-16",
);
check(
  'workingDayIndexToDate("2026-11-09", 10) === "2026-11-23"',
  workingDayIndexToDate("2026-11-09", 10) === "2026-11-23",
);
check(
  'dateToWorkingDayIndex("2026-11-09", "2026-11-13") === 4',
  dateToWorkingDayIndex("2026-11-09", "2026-11-13") === 4,
);
check(
  'dateToWorkingDayIndex("2026-11-09", "2026-11-16") === 5',
  dateToWorkingDayIndex("2026-11-09", "2026-11-16") === 5,
);
check(
  'dateToWorkingDayIndex("2026-11-09", "2026-11-14") === 4 (sábado cuenta hasta el viernes)',
  dateToWorkingDayIndex("2026-11-09", "2026-11-14") === 4,
);
const conFeriado = { workingDays: [1, 2, 3, 4, 5], holidays: ["2026-11-11"] };
check(
  'feriado 2026-11-11 → workingDayIndexToDate("2026-11-09", 2, cal) === "2026-11-12"',
  workingDayIndexToDate("2026-11-09", 2, conFeriado) === "2026-11-12",
);
check(
  "DEFAULT_CALENDAR = lunes a viernes, sin feriados",
  DEFAULT_CALENDAR.workingDays.join(",") === "1,2,3,4,5" && DEFAULT_CALENDAR.holidays.length === 0,
);

// ============================== Caso 2 ==============================
// Ciclo A→B→C→A más D aislada.
console.log("\n== Caso 2: ciclo A→B→C→A más D aislada ==");
const c2 = computeCpm(
  [N("A", 2), N("B", 3), N("C", 1), N("D", 4)],
  [E("A", "B"), E("B", "C"), E("C", "A")],
);
check("C2 hasCycle === true", c2.hasCycle === true);
check("C2 cycleEdges >= 2 (aristas que participan del ciclo)", c2.cycleEdges.length >= 2, `got ${c2.cycleEdges.length}`);
check("C2 projectDuration === 4 (aporta solo D)", c2.projectDuration === 4, `got ${c2.projectDuration}`);
const c2d = byId(c2.nodes, "D");
check(
  "C2 D fuera del ciclo: es=0, ef=4 (cálculo normal)",
  !!c2d && c2d.es === 0 && c2d.ef === 4,
  fmt(c2d),
);
check(
  "C2 nodos del ciclo con ES/EF/LS/LF = 0 (sin excepción)",
  ["A", "B", "C"].every(id => {
    const r = byId(c2.nodes, id);
    return !!r && r.es === 0 && r.ef === 0 && r.ls === 0 && r.lf === 0;
  }),
);

// ============================== Caso 3 ==============================
// Tipos SS/FF y lag negativo.
console.log("\n== Caso 3: tipos SS/FF y lag negativo ==");
const ss = byId(computeCpm([N("A", 3), N("B", 2)], [E("A", "B", "SS", 1)]).nodes, "B");
check("C3 SS lag 1: B.ES=1, B.EF=3", !!ss && ss.es === 1 && ss.ef === 3, fmt(ss));
const ff = byId(computeCpm([N("A", 3), N("B", 2)], [E("A", "B", "FF", 0)]).nodes, "B");
check("C3 FF lag 0: B.EF=3, B.ES=1", !!ff && ff.ef === 3 && ff.es === 1, fmt(ff));
const fsn = byId(computeCpm([N("A", 5), N("B", 2)], [E("A", "B", "FS", -2)]).nodes, "B");
check("C3 FS lag −2: B.ES=3", !!fsn && fsn.es === 3, fmt(fsn));
const clamp = byId(computeCpm([N("A", 1), N("B", 5)], [E("A", "B", "FF", 0)]).nodes, "B");
check(
  "C3 extra: ES nunca < 0 (FF empuja a −4 → B.ES=0, B.EF=5)",
  !!clamp && clamp.es === 0 && clamp.ef === 5,
  fmt(clamp),
);

// ============================== Caso 4 ==============================
// Restricciones y modo degradado.
console.log("\n== Caso 4: restricciones y modo degradado ==");

// 4a — no_iniciar_antes como piso, con arista A→B:
//   B.ES=4 (la restricción manda sobre A.EF=1); el proyecto cierra en B.EF=6.
//   NOTA: el enunciado del gate dice "A crítica, B totalFloat=3", pero con
//   B.ES=4 y dur(B)=2 eso es matemáticamente imposible en §4 (B define el fin
//   del proyecto → B crítica con HT=0, y A queda con HT=3): los valores reales
//   son los mismos con A/B intercambiados. Se asertan los valores del algoritmo.
const c4a = computeCpm(
  [N("A", 1), N("B", 2, { constraint: { type: "no_iniciar_antes", offsetDays: 4 } })],
  [E("A", "B")],
);
const c4aA = byId(c4a.nodes, "A");
const c4aB = byId(c4a.nodes, "B");
check("C4a B.ES=4 (piso no_iniciar_antes aplica también sobre la arista)", !!c4aB && c4aB.es === 4, fmt(c4aB));
check(
  "C4a B crítica con HT=0 (cierra el proyecto) y A.totalFloat=3",
  !!c4aA && !!c4aB && c4aB.critical === true && near(c4aB.totalFloat, 0) && near(c4aA.totalFloat, 3),
  `A: ${fmt(c4aA)} / B: ${fmt(c4aB)}`,
);

// 4a-bis — la otra reconstrucción coherente del enunciado: restricción sobre la
//   tarea de dur 1 (sin aristas). Aquí las conclusiones literales sí se cumplen:
//   "A crítica, B totalFloat=3" (con A.ES=4).
const c4a2 = computeCpm(
  [N("A", 1, { constraint: { type: "no_iniciar_antes", offsetDays: 4 } }), N("B", 2)],
  [],
);
const c4a2A = byId(c4a2.nodes, "A");
const c4a2B = byId(c4a2.nodes, "B");
check(
  "C4a-bis A.ES=4, A crítica y B.totalFloat=3 (conclusiones del enunciado con NIA en la tarea dur 1)",
  !!c4a2A && !!c4a2B && c4a2A.es === 4 && c4a2A.critical === true && near(c4a2B.totalFloat, 3),
  `A: ${fmt(c4a2A)} / B: ${fmt(c4a2B)}`,
);
check(
  'C4a-bis criticalPath === ["A"]',
  JSON.stringify(c4a2.criticalPath) === JSON.stringify(["A"]),
  `got ${JSON.stringify(c4a2.criticalPath)}`,
);

// 4b — no_terminar_despues como cota superior de LF.
const c4b = computeCpm(
  [N("A", 5), N("B", 2, { constraint: { type: "no_terminar_despues", offsetDays: 3 } })],
  [],
);
const c4bA = byId(c4b.nodes, "A");
const c4bB = byId(c4b.nodes, "B");
check("C4b B.LF=3", !!c4bB && c4bB.lf === 3, fmt(c4bB));
check(
  "C4b B.totalFloat=1 y NO crítica",
  !!c4bB && near(c4bB.totalFloat, 1) && c4bB.critical === false,
  fmt(c4bB),
);
check("C4b A crítica (cierra el proyecto en 5)", !!c4bA && c4bA.critical === true, fmt(c4bA));

// 4c — ancla de tarea degradada (piso fijo de ES).
const c4c = byId(computeCpm([N("T", 1, { anchorOffset: 6 })], []).nodes, "T");
check("C4c tarea degradada anclada: es=6, ef=7", !!c4c && c4c.es === 6 && c4c.ef === 7, fmt(c4c));

// ============================== Extra ==============================
console.log("\n== Extra: proyecto vacío ==");
const c0 = computeCpm([], []);
check(
  "Extra proyecto vacío: PD=0, sin ciclo, sin nodos ni ruta",
  c0.projectDuration === 0 && c0.hasCycle === false && c0.nodes.length === 0 && c0.criticalPath.length === 0,
);

// ============================== Resumen ==============================
console.log("");
if (fail === 0) {
  console.log(`GATE G2: PASS (${pass}/${pass + fail})`);
} else {
  console.log(`GATE G2: FAIL (${pass}/${pass + fail} aprobadas, ${fail} fallidas):`);
  for (const name of failed) console.log(`  ✗ ${name}`);
  process.exit(1);
}
