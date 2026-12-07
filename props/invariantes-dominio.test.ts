// Nexo TI — Pruebas de propiedades: invariantes de dominio (v5.1.5, RF-213)
// Tarea T15-5b (subagente de propiedades), ronda R15.
// Ejecutar con: bun test props/   (fast-check ya es devDependency).
/// <reference types="bun-types" />
//
// CONVENCIONES (blackboard §1): español, RFs en comentarios, sin dependencias
// nuevas. Cada propiedad usa fc.assert + fc.property con 100 corridas y sin
// semillas fijas. Los «espejos» reimplementan las fórmulas DOCUMENTADAS
// (doc §7.1 EVM, doc §4 CPM, RFC 6238/4226, §3.3 fusión, §3.5 FSM) de forma
// independiente del código bajo prueba: son el oráculo de contraste.
//
// Módulos que requieren BD (Prisma) NO se prueban aquí (regla del encargo):
//  - pickRoundRobinAssignee (automation/roundrobin.ts) → db.* — cubierta por E2E.
//  - findMatch / applyMerge / revertMerge (inventory/fusion.ts) → db.* — cubiertas por E2E;
//    aquí se contrastan las invariantes PURAS de scoring que sí garantiza el
//    motor (pesos §3.3 + umbrales MERGE_THRESHOLDS + jerarquía de fuentes §3.4).
import { describe, it, expect } from "bun:test";
import * as fc from "fast-check";

import { computeEvm, plannedFraction, type EvmInput } from "@/lib/nexoti/evm";
import { computeCpm, type CpmEdge, type CpmNodeInput, type DepType } from "@/lib/nexoti/cpm";
import { pertTe, pertSigma, normalPhi, pertProbability, pertDaysAtConfidence } from "@/lib/nexoti/pert";
import {
  MERGE_RULE_WEIGHTS,
  MERGE_THRESHOLDS,
  LIFECYCLE_TRANSITIONS,
  PRIORITIES,
  SLA_HOURS,
} from "@/lib/nexoti/constants";
import { sourceRank } from "@/lib/nexoti/inventory/fusion";
import { validarTransicion } from "@/lib/nexoti/lifecycle";
import { encryptVault, decryptVault } from "@/lib/nexoti/vault";
import { generateTotpSecret, totpNow, verifyTotpCode } from "@/lib/nexoti/totp";
import { computeSlaDue, computeSlaDueAt, parseSlaSchedule } from "@/lib/nexoti/helpdesk";

// ---------- utilidades ----------

/** Redondeo a 2 decimales (contrato documentado de evm.ts: solo valores finales). */
const r2 = (x: number): number => Math.round(x * 100) / 100;

/** Hace nullable un arbitrario (50 %): modela los `… | null` de los payloads reales. */
const opcionalNull = <T>(arb: fc.Arbitrary<T>): fc.Arbitrary<T | null> =>
  fc.oneof(arb, fc.constant(null));

/** Centavos → importe con 2 decimales exactos (evita ruido de coma flotante). */
const centavos = (max = 1_000_000) => fc.integer({ min: 0, max }).map((c) => c / 100);

/** Cadena sobre un alfabeto propio (fast-check v4 retiró fc.stringOf). */
const textoDe = (chars: string[], opts: { minLength: number; maxLength: number }) =>
  fc.array(fc.constantFrom(...chars), opts).map((a) => a.join(""));

// ============================================================
// 1) EVM — identidades de gestión del valor ganado (doc §7.1)
// ============================================================

/** Espejo de la fracción planificada (doc §7.1, reimplementada del documento). */
function fracPlanEsp(es: number, ef: number, corte: number): number {
  const span = Math.max(ef - es, 0);
  if (span <= 0) return ef <= corte ? 1 : 0;
  const raw = (Math.min(ef, corte) - es) / span;
  return Math.min(1, Math.max(0, raw));
}

/** Umbral del semáforo de un índice (contrato del resultado EvmResult). */
function tonoEsp(idx: number | null): "verde" | "ambar" | "rojo" | null {
  if (idx == null) return null;
  if (idx >= 0.95) return "verde";
  if (idx >= 0.85) return "ambar";
  return "rojo";
}

/** Tarea con offsets CPM coherentes (ef = es + duración). */
const tareaEvmArb = fc
  .record({
    budgetCost: opcionalNull(centavos()),
    progressPct: fc.integer({ min: 0, max: 100 }),
    actualCost: opcionalNull(centavos()),
    hoursSpent: opcionalNull(fc.integer({ min: 0, max: 200 })),
    status: fc.constantFrom("pendiente", "en_curso", "hecha"),
    esDays: fc.integer({ min: 0, max: 20 }),
    durDays: fc.integer({ min: 0, max: 10 }),
    critical: fc.boolean(),
    totalFloat: fc.integer({ min: -5, max: 15 }),
    dueDate: opcionalNull(fc.constant("2026-03-15")),
  })
  .map((t) => ({
    budgetCost: t.budgetCost,
    progressPct: t.progressPct,
    actualCost: t.actualCost,
    hoursSpent: t.hoursSpent,
    status: t.status,
    esDays: t.esDays,
    efDays: t.esDays + t.durDays,
    durationDays: t.durDays,
    critical: t.critical,
    totalFloat: t.totalFloat,
    dueDate: t.dueDate,
  }));

const evmInputArb = fc
  .record({
    tasks: fc.array(tareaEvmArb, { minLength: 0, maxLength: 12 }),
    hourlyRate: opcionalNull(centavos(50_000)),
    todayIdx: fc.integer({ min: 0, max: 30 }),
  })
  .map((r): EvmInput => ({
    tasks: r.tasks,
    hourlyRate: r.hourlyRate,
    todayIdx: r.todayIdx,
    todayIso: "2026-01-01",
  }));

/** Oráculo: acumuladores crudos + índices según las fórmulas del doc §7.1. */
function espejoEvm(input: EvmInput) {
  let bac = 0;
  let ev = 0;
  let pv = 0;
  let ac = 0;
  let hasActualCosts = false;
  for (const t of input.tasks) {
    if (t.budgetCost != null) {
      bac += t.budgetCost;
      ev += t.budgetCost * (t.progressPct / 100);
      pv += t.budgetCost * fracPlanEsp(t.esDays, t.efDays, input.todayIdx);
    }
    const actual =
      t.actualCost != null
        ? t.actualCost
        : t.hoursSpent != null && input.hourlyRate != null
          ? t.hoursSpent * input.hourlyRate
          : 0;
    ac += actual;
    if (actual > 0) hasActualCosts = true;
  }
  const sv = ev - pv;
  const cv = ev - ac;
  const spi = pv > 0 ? ev / pv : null;
  const cpi = ac > 0 ? ev / ac : null;
  const eac = cpi != null && cpi > 0 ? bac / cpi : null;
  const etc = eac != null ? eac - ac : null;
  const vac = eac != null ? bac - eac : null;
  const tcpi = bac - ev > 0 && bac - ac > 0 ? (bac - ev) / (bac - ac) : null;
  return {
    bac,
    ev,
    pv,
    ac,
    sv,
    cv,
    spi,
    cpi,
    eac,
    etc,
    vac,
    tcpi,
    hasActualCosts,
    tonoSpi: tonoEsp(spi),
    tonoCpi: tonoEsp(cpi),
  };
}

describe("EVM — identidades de gestión del valor (doc §7.1)", () => {
  it("EVM-1 · plannedFraction ∈ [0,1], monótona en el corte, satura en 1 y en 0", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 20 }),
        fc.integer({ min: 0, max: 12 }),
        fc.integer({ min: 0, max: 30 }),
        (es, extra, corte) => {
          const ef = es + extra;
          const f = plannedFraction(es, ef, corte);
          expect(f).toBeGreaterThanOrEqual(0);
          expect(f).toBeLessThanOrEqual(1);
          // monotonía: un día más de corte nunca resta PV
          expect(plannedFraction(es, ef, corte + 1)).toBeGreaterThanOrEqual(f);
          if (corte >= ef) expect(f).toBe(1);
          if (corte <= es && ef > es) expect(f).toBe(0);
          // espejo exacto de la fórmula documentada
          expect(f).toBe(fracPlanEsp(es, ef, corte));
        },
      ),
      { numRuns: 100 },
    );
  });

  it("EVM-2 · CV=EV−AC, SV=EV−PV, CPI=EV/AC, SPI=EV/PV, EAC=BAC/CPI, TCPI/ETC/VAC según doc §7.1", () => {
    fc.assert(
      fc.property(evmInputArb, (input) => {
        const esp = espejoEvm(input);
        const r = computeEvm(input);
        expect(r.available).toBe(esp.bac > 0);
        expect(r.bac).toBe(r2(esp.bac));
        expect(r.pv).toBe(r2(esp.pv));
        expect(r.ev).toBe(r2(esp.ev));
        expect(r.ac).toBe(r2(esp.ac));
        expect(r.sv).toBe(r2(esp.sv));
        expect(r.cv).toBe(r2(esp.cv));
        expect(r.spi).toBe(esp.spi == null ? null : r2(esp.spi));
        expect(r.cpi).toBe(esp.cpi == null ? null : r2(esp.cpi));
        expect(r.eac).toBe(esp.eac == null ? null : r2(esp.eac));
        expect(r.etc).toBe(esp.etc == null ? null : r2(esp.etc));
        expect(r.vac).toBe(esp.vac == null ? null : r2(esp.vac));
        expect(r.tcpi).toBe(esp.tcpi == null ? null : r2(esp.tcpi));
        expect(r.hasActualCosts).toBe(esp.hasActualCosts);
        expect(r.spiTone).toBe(esp.tonoSpi);
        expect(r.cpiTone).toBe(esp.tonoCpi);
      }),
      { numRuns: 100 },
    );
  });

  it("EVM-3 · identidades algebraicas sobre los valores PUBLICADOS (±0,02 de redondeo)", () => {
    fc.assert(
      fc.property(evmInputArb, (input) => {
        const r = computeEvm(input);
        // CV ≡ EV − AC y SV ≡ EV − PV, sobre los valores ya redondeados (el tipo
        // EvmResult admite null en CV/SV: primero se descarta con el assert)
        expect(r.cv).not.toBeNull();
        expect(r.sv).not.toBeNull();
        expect(Math.abs((r.cv ?? 0) - (r.ev - r.ac))).toBeLessThanOrEqual(0.02);
        expect(Math.abs((r.sv ?? 0) - (r.ev - r.pv))).toBeLessThanOrEqual(0.02);
        // sin costo actual (AC=0) no hay CPI ni EAC. (La condición análoga con PV
        // redondeado NO es sana: PV puede redondear a 0,00 con fracciones 1/3
        // de hitos — por eso la condición exacta del SPI la cubre EVM-2 sobre
        // el PV crudo del oráculo.)
        if (r.ac === 0) {
          expect(r.cpi).toBeNull();
          expect(r.eac).toBeNull();
        }
        // EAC = BAC/CPI ⇒ EAC·CPI = BAC (mal condicionado con CPI grande: el
        // redondeo ±0,005 del EAC se multiplica por el CPI — tolerancia derivada)
        if (r.eac != null && r.cpi != null && r.cpi > 0) {
          expect(Math.abs(r.bac - r.eac * r.cpi)).toBeLessThanOrEqual(
            0.006 * (Math.abs(r.cpi) + Math.abs(r.eac) + 1),
          );
        }
      }),
      { numRuns: 100 },
    );
  });
});

// ============================================================
// 2) CPM — camino crítico sobre DAGs generados (doc §4)
// ============================================================

const tipoDepArb = fc.constantFrom<DepType>("FS", "SS", "FF", "SF");

/** Cota inferior que una arista entrante impone sobre ES (paso 2 del doc §4). */
function candForwardEsp(tipo: DepType, lag: number, p: { es: number; ef: number }, dur: number): number {
  switch (tipo) {
    case "FS":
      return p.ef + lag;
    case "SS":
      return p.es + lag;
    case "FF":
      return p.ef + lag - dur;
    case "SF":
      return p.es + lag - dur;
  }
}

/**
 * DAG generado por construcción: cada nodo solo depende de índices ANTERIORES
 * (deps.atras ≥ 1) ⇒ acíclico garantizado. `lagMin` permite excluir/incluir
 * lags negativos (el contrato del modelo los admite).
 */
const grafoCpmArb = (lagMin: number, lagMax: number, tipos: readonly DepType[] = ["FS", "SS", "FF", "SF"]) => {
  const tipoEnGrafoArb = fc.constantFrom<DepType>(...tipos);
  const nodoArb = fc.record({
    dur: fc.integer({ min: 0, max: 10 }),
    deps: fc.array(
      fc.record({
        atras: fc.integer({ min: 1, max: 12 }),
        tipo: tipoEnGrafoArb,
        lag: fc.integer({ min: lagMin, max: lagMax }),
      }),
      { maxLength: 4 },
    ),
    ancla: opcionalNull(fc.integer({ min: 0, max: 8 })),
    cotaIni: opcionalNull(fc.integer({ min: 0, max: 8 })),
  });
  return fc.array(nodoArb, { minLength: 1, maxLength: 12 }).map((specs) => {
    const nodes: CpmNodeInput[] = specs.map((s, i) => ({
      id: `t${i}`,
      duration: s.dur,
      ...(s.ancla != null ? { anchorOffset: s.ancla } : {}),
      ...(s.cotaIni != null ? { constraint: { type: "no_iniciar_antes" as const, offsetDays: s.cotaIni } } : {}),
    }));
    const edges: CpmEdge[] = [];
    specs.forEach((s, i) => {
      for (const d of s.deps) {
        const j = i - d.atras;
        if (j >= 0) edges.push({ from: `t${j}`, to: `t${i}`, type: d.tipo, lag: d.lag });
      }
    });
    return { nodes, edges };
  });
};

/** Oráculo del forward pass (paso 2): ES = max(0, ancla, cota, …cotas de aristas). */
function espejoForward(nodes: CpmNodeInput[], edges: CpmEdge[]) {
  const esp = new Map<string, { es: number; ef: number }>();
  for (const n of nodes) {
    let es = 0;
    if (typeof n.anchorOffset === "number" && Number.isFinite(n.anchorOffset)) {
      es = Math.max(es, n.anchorOffset);
    }
    const c = n.constraint;
    if (c && c.type === "no_iniciar_antes" && Number.isFinite(c.offsetDays)) {
      es = Math.max(es, c.offsetDays);
    }
    for (const e of edges) {
      if (e.to !== n.id) continue;
      const p = esp.get(e.from); // predecesor de índice menor: ya procesado
      if (!p) continue;
      es = Math.max(es, candForwardEsp(e.type, e.lag, p, n.duration));
    }
    esp.set(n.id, { es, ef: es + n.duration });
  }
  let duracion = 0;
  esp.forEach((v) => {
    duracion = Math.max(duracion, v.ef);
  });
  return { esp, duracion };
}

describe("CPM — camino crítico sobre DAGs generados (doc §4)", () => {
  it("CPM-1 · duración del proyecto = max(EF) y el DAG nunca reporta ciclo", () => {
    fc.assert(
      fc.property(grafoCpmArb(-4, 8), ({ nodes, edges }) => {
        const r = computeCpm(nodes, edges);
        expect(r.hasCycle).toBe(false);
        expect(r.cycleEdges).toEqual([]);
        expect(r.nodes.length).toBe(nodes.length);
        expect(r.projectDuration).toBe(espejoForward(nodes, edges).duracion);
        for (const n of r.nodes) expect(n.ef).toBeLessThanOrEqual(r.projectDuration);
      }),
      { numRuns: 100 },
    );
  });

  it("CPM-2 · ES = max(predecesoras/ancla) y EF = ES + duración; holgura 0 ⟺ crítica", () => {
    fc.assert(
      fc.property(grafoCpmArb(-4, 8), ({ nodes, edges }) => {
        const r = computeCpm(nodes, edges);
        const espejo = espejoForward(nodes, edges);
        for (const n of r.nodes) {
          const e = espejo.esp.get(n.id);
          const dur = nodes.find((x) => x.id === n.id)!.duration;
          expect(e).toBeDefined();
          expect(n.es).toBe(e!.es); // forward pass exacto contra el oráculo
          expect(n.ef).toBe(n.es + dur);
          expect(n.ef).toBe(e!.ef);
          expect(n.totalFloat).toBe(n.ls - n.es); // holgura total = LS − ES
          expect(n.ls).toBe(n.lf - dur);
          // contrato documentado: crítica ⟺ |holgura total| < 1e-6
          expect(n.critical).toBe(Math.abs(n.totalFloat) < 1e-6);
        }
      }),
      { numRuns: 100 },
    );
  });

  it("CPM-3 · determinismo: mismas entradas → mismas salidas (deep equal)", () => {
    fc.assert(
      fc.property(grafoCpmArb(-4, 8), ({ nodes, edges }) => {
        const a = computeCpm(nodes, edges);
        const b = computeCpm(nodes, edges);
        expect(JSON.stringify(a)).toBe(JSON.stringify(b));
      }),
      { numRuns: 100 },
    );
  });

  it("CPM-4 · la cadena crítica son nodos críticos CONECTADOS por aristas del grafo (solo FS, lag ≥ 0)", () => {
    fc.assert(
      fc.property(grafoCpmArb(0, 8, ["FS"]), ({ nodes, edges }) => {
        const r = computeCpm(nodes, edges);
        // con dependencias FS y lags ≥ 0 siempre existe un nodo crítico: el
        // ÚLTIMO nodo en orden topológico con EF = duración del proyecto es un
        // sumidero ⇒ holgura 0. (Con SS/SF una sucesora puede terminar antes que
        // su predecesora y puede NO haber nodos críticos — no se afirma aquí.)
        expect(r.criticalPath.length).toBeGreaterThanOrEqual(1);
        const critico = new Set(r.nodes.filter((n) => n.critical).map((n) => n.id));
        for (const id of r.criticalPath) expect(critico.has(id)).toBe(true);
        for (let i = 1; i < r.criticalPath.length; i++) {
          const de = r.criticalPath[i - 1]!;
          const a = r.criticalPath[i]!;
          expect(edges.some((e) => e.from === de && e.to === a)).toBe(true);
        }
      }),
      { numRuns: 100 },
    );
  });

  it("CPM-5 · un self-loop en cualquier grafo sano ⇒ hasCycle y la arista queda en cycleEdges", () => {
    fc.assert(
      fc.property(grafoCpmArb(0, 8), ({ nodes, edges }) => {
        const id = nodes[0]!.id;
        const r = computeCpm(nodes, [...edges, { from: id, to: id, type: "FS", lag: 0 }]);
        expect(r.hasCycle).toBe(true);
        expect(r.cycleEdges.some((e) => e.from === id && e.to === id)).toBe(true);
      }),
      { numRuns: 100 },
    );
  });
});

// ============================================================
// 3) PERT — media, desviación y probabilidades (RF-84)
// ============================================================

describe("PERT — media beta, σ y probabilidad", () => {
  it("PERT-1 · te = (O+4M+P)/6 exacto, acotado por [O,P] y trasladable", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 200 }),
        fc.integer({ min: 0, max: 200 }),
        fc.integer({ min: 0, max: 200 }),
        fc.integer({ min: -50, max: 50 }),
        (o, m, p, k) => {
          expect(pertTe(o, m, p)).toBe((o + 4 * m + p) / 6);
          // te es combinación convexa ⇒ vive entre el min y el max de (O,M,P)
          const te = pertTe(o, m, p);
          expect(te).toBeGreaterThanOrEqual(Math.min(o, m, p));
          expect(te).toBeLessThanOrEqual(Math.max(o, m, p));
          // invariancia por traslación: desplazar las 3 estimaciones desplaza te
          expect(pertTe(o + k, m + k, p + k)).toBeCloseTo(te + k, 9);
        },
      ),
      { numRuns: 100 },
    );
  });

  it("PERT-2 · σ = (P−O)/6 exacto, ≥ 0 cuando O ≤ P, y σ(O,O) = 0", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 200 }),
        fc.integer({ min: 0, max: 200 }),
        (o, p) => {
          expect(pertSigma(o, p)).toBe((p - o) / 6);
          // antisimetría: σ(p,o) + σ(o,p) = 0 (con toBe el −0 de IEEE fallaría)
          expect(pertSigma(p, o) + pertSigma(o, p)).toBe(0);
          expect(pertSigma(o, o)).toBe(0);
          if (o <= p) expect(pertSigma(o, p)).toBeGreaterThanOrEqual(0);
        },
      ),
      { numRuns: 100 },
    );
  });

  it("PERT-3 · Φ(z) ∈ [0,1], simétrica Φ(z)+Φ(−z)=1 y monótona creciente", () => {
    fc.assert(
      fc.property(
        fc.double({ min: -6, max: 6, noNaN: true }),
        fc.double({ min: -6, max: 6, noNaN: true }),
        (z1, z2) => {
          expect(normalPhi(z1)).toBeGreaterThanOrEqual(0);
          expect(normalPhi(z1)).toBeLessThanOrEqual(1);
          expect(normalPhi(z1) + normalPhi(-z1)).toBeCloseTo(1, 6);
          const lo = Math.min(z1, z2);
          const hi = Math.max(z1, z2);
          if (hi - lo >= 0.05) expect(normalPhi(hi)).toBeGreaterThan(normalPhi(lo));
        },
      ),
      { numRuns: 100 },
    );
  });

  it("PERT-4 · pertProbability: p ∈ [0,1], monótona en T, y σ ≤ 0 ⇒ determinista (0/1)", () => {
    fc.assert(
      fc.property(
        fc.double({ min: -100, max: 100, noNaN: true }),
        fc.double({ min: -100, max: 100, noNaN: true }),
        fc.double({ min: 0.1, max: 50, noNaN: true }),
        fc.double({ min: 0, max: 1, noNaN: true }),
        (te, target, sigma, extra) => {
          const { z, p } = pertProbability(target, te, sigma);
          expect(p).toBeGreaterThanOrEqual(0);
          expect(p).toBeLessThanOrEqual(1);
          // z comparte signo con T−te salvo underflow subnormal (|T−te| < σ·min doble)
          if (z !== 0) expect(Math.sign(z)).toBe(Math.sign(target - te));
          // monotonía: aplazar la fecha objetivo nunca baja la probabilidad
          expect(pertProbability(target + extra, te, sigma).p).toBeGreaterThanOrEqual(p);
          // ruta determinista: te ≤ T ⇒ 1, si no 0 (z reportado 0)
          const det = pertProbability(target, te, 0);
          expect(det.p).toBe(te <= target ? 1 : 0);
          expect(det.z).toBe(0);
          // probabilidad de cumplir JUSTO la media ≈ 0,5
          expect(pertProbability(te, te, sigma).p).toBeCloseTo(0.5, 5);
        },
      ),
      { numRuns: 100 },
    );
  });

  it("PERT-5 · pertDaysAtConfidence(0.5) = te y la duración crece con la confianza", () => {
    fc.assert(
      fc.property(
        fc.double({ min: 0, max: 200, noNaN: true }),
        fc.double({ min: 0.1, max: 10, noNaN: true }),
        (te, sigma) => {
          // mediana de la normal = te (bisección + A–S ⇒ tolerancia 1e-4)
          expect(pertDaysAtConfidence(0.5, te, sigma)).toBeCloseTo(te, 4);
          // cuantiles monótonos: 90 % de confianza ≥ 10 % por ≈ 2,56σ
          expect(pertDaysAtConfidence(0.9, te, sigma) - pertDaysAtConfidence(0.1, te, sigma)).toBeGreaterThanOrEqual(2.5 * sigma);
          // σ ≤ 0 ⇒ determinista, la confianza no mueve nada
          expect(pertDaysAtConfidence(0.9, te, 0)).toBe(te);
        },
      ),
      { numRuns: 100 },
    );
  });
});

// ============================================================
// 4) Fusión — invariantes PURAS del scoring (RF-197, §3.3)
//    (findMatch/applyMerge/revertMerge requieren BD → cubiertas por E2E)
// ============================================================

const CLAVES_PESO = Object.keys(MERGE_RULE_WEIGHTS) as Array<keyof typeof MERGE_RULE_WEIGHTS>;
/** Identidad de fábrica: las ÚNICAS señales que pueden alcanzar la banda auto. */
const CLAVES_FABRICA: string[] = ["uuid", "serialBrand", "assetTag"];
/** Señales débiles (red): jamás escalan a fusión automática, por diseño. */
const CLAVES_DEBILES: string[] = ["mac", "hostname", "ip", "netbios"];

describe("Fusión — scoring y umbrales (RF-197, §3.3)", () => {
  it("FUS-1 · score = MAYOR peso coincidente ∈ [0,1]; señales débiles JAMÁS alcanzan la banda auto; uuid ⇒ 1,00", () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(fc.constantFrom(...CLAVES_PESO), { minLength: 1, maxLength: CLAVES_PESO.length }),
        (claves) => {
          // regla del motor (fusion.ts): score = máx de los pesos de las reglas que coincidieron
          const score = Math.max(...claves.map((c) => MERGE_RULE_WEIGHTS[c]));
          expect(score).toBeGreaterThan(0);
          expect(score).toBeLessThanOrEqual(1);
          for (const c of claves) expect(score).toBeGreaterThanOrEqual(MERGE_RULE_WEIGHTS[c]);
          // §3.3: solo identidad de fábrica (≥0.90) dispara fusión automática
          if (claves.every((c) => CLAVES_DEBILES.includes(c))) {
            expect(score).toBeLessThan(MERGE_THRESHOLDS.auto);
          }
          // UUID SMBIOS = identidad de fábrica absoluta ⇒ 1,00
          if (claves.includes("uuid")) expect(score).toBe(1);
        },
      ),
      { numRuns: 100 },
    );
  });

  it("FUS-2 · pesos y bandas exactas del §3.3 por regla individual", () => {
    // valores puntuales del §3.3 (uuid 1.00 · serie+marca 0.95 · tag 0.95 · MAC 0.70 · hostname+FQDN 0.60 · IP 0.30 · NetBIOS 0.30)
    expect(MERGE_RULE_WEIGHTS.uuid).toBe(1.0);
    expect(MERGE_RULE_WEIGHTS.serialBrand).toBe(0.95);
    expect(MERGE_RULE_WEIGHTS.assetTag).toBe(0.95);
    expect(MERGE_RULE_WEIGHTS.mac).toBe(0.7);
    expect(MERGE_RULE_WEIGHTS.hostname).toBe(0.6);
    expect(MERGE_RULE_WEIGHTS.ip).toBe(0.3);
    expect(MERGE_RULE_WEIGHTS.netbios).toBe(0.3);
    // umbrales §3.3: ≥0.90 auto · 0.50–0.89 revisión · <0.50 alta nueva
    expect(MERGE_THRESHOLDS.auto).toBe(0.9);
    expect(MERGE_THRESHOLDS.review).toBe(0.5);
    fc.assert(
      fc.property(fc.constantFrom(...CLAVES_PESO), (clave) => {
        const w = MERGE_RULE_WEIGHTS[clave];
        if (CLAVES_FABRICA.includes(clave)) {
          expect(w).toBeGreaterThanOrEqual(MERGE_THRESHOLDS.auto);
        } else {
          expect(w).toBeLessThan(MERGE_THRESHOLDS.auto);
          if (clave === "mac" || clave === "hostname") {
            expect(w).toBeGreaterThanOrEqual(MERGE_THRESHOLDS.review); // banda de revisión
          } else {
            expect(w).toBeLessThan(MERGE_THRESHOLDS.review); // señal aislada débil: alta nueva
          }
        }
      }),
      { numRuns: 100 },
    );
  });

  it("FUS-3 · jerarquía de fuentes §3.4: agente > snmp > escáner > importación > manual > sin fuente", () => {
    expect(sourceRank("agente")).toBeGreaterThan(sourceRank("snmp"));
    expect(sourceRank("snmp")).toBeGreaterThan(sourceRank("escaner"));
    expect(sourceRank("escaner")).toBeGreaterThan(sourceRank("importacion"));
    expect(sourceRank("importacion")).toBeGreaterThan(sourceRank("manual"));
    expect(sourceRank(null)).toBe(-1);
    const fuenteArb = fc.oneof(
      fc.constantFrom("agente", "snmp", "escaner", "importacion", "manual"),
      // alfabeto que NO puede formar ninguna fuente conocida (sin n/t/s/r/i/o/p/m/u/l)
      textoDe("abcdefghXYZ0123456 ".split(""), { minLength: 1, maxLength: 10 }),
      fc.constant(null),
      fc.constant(undefined),
    );
    fc.assert(
      fc.property(fuenteArb, (s) => {
        const r = sourceRank(s);
        expect(r).toBeGreaterThanOrEqual(-1);
        expect(r).toBeLessThanOrEqual(4);
        if (s == null || s === "") expect(r).toBe(-1);
        else if ((["agente", "snmp", "escaner", "importacion", "manual"] as const).includes(s as "agente")) {
          const rango = { agente: 4, snmp: 3, escaner: 2, importacion: 1, manual: 0 } as const;
          expect(r).toBe(rango[s as keyof typeof rango]);
        } else {
          expect(r).toBe(0); // fuente desconocida = tan débil como manual
        }
      }),
      { numRuns: 100 },
    );
  });

  it.skip("FUS-4 · score de un PAR de activos generado (findMatch) — requiere BD (Prisma: db.asset/db.networkInterface/db.mergeLog), cubierta por E2E (scripts/test-t51-int-e2e.sh)", () => {});

  it.skip("FUS-5 · monotonía de la clasificación auto/cola/nuevo en ingest — vive incrustada en processReport (BD), sin función pura extraíble; ver informe T15-5b", () => {});
});

// ============================================================
// 5) Ciclo de vida — FSM (RF-191, §3.5)
// ============================================================

/** Conjunto EXACTO de transiciones válidas según §3.5 del blackboard. */
const TRANSICIONES_S35 = new Set([
  "planificado|pedido",
  "pedido|recibido",
  "recibido|desplegado",
  "desplegado|retirado",
  "retirado|desplegado",
]);

describe("Ciclo de vida — FSM de fases (RF-191, §3.5)", () => {
  it("FSM-1 · las 5 transiciones del §3.5 se aceptan (núcleo de la FSM)", () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...[...TRANSICIONES_S35].map((t) => t.split("|") as [string, string])),
        ([de, a]) => {
          expect(validarTransicion(de, a)).toBe(true);
        },
      ),
      { numRuns: 100 },
    );
  });

  it("FSM-2 · validarTransicion acepta EXACTAMENTE lo que dice la tabla LIFECYCLE_TRANSITIONS", () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...(Object.keys(LIFECYCLE_TRANSITIONS) as string[])),
        fc.constantFrom(...(Object.keys(LIFECYCLE_TRANSITIONS) as string[])),
        (de, a) => {
          expect(validarTransicion(de, a)).toBe(de !== a && (LIFECYCLE_TRANSITIONS[de] ?? []).includes(a));
        },
      ),
      { numRuns: 100 },
    );
  });

  it("FSM-3 · se rechazan misma fase, fases desconocidas y from nulo", () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...(Object.keys(LIFECYCLE_TRANSITIONS) as string[])),
        textoDe("abcdefghijklmnoprstuvwxyz".split(""), { minLength: 1, maxLength: 12 }).filter(
          (s) => !(s in LIFECYCLE_TRANSITIONS),
        ),
        (fase, chatarra) => {
          expect(validarTransicion(fase, fase)).toBe(false); // misma fase no es transición
          expect(validarTransicion(chatarra, "desplegado")).toBe(false);
          expect(validarTransicion("planificado", chatarra)).toBe(false);
          expect(validarTransicion(null, "desplegado")).toBe(false);
          expect(validarTransicion(undefined, "pedido")).toBe(false);
          expect(validarTransicion("desplegado", "")).toBe(false);
        },
      ),
      { numRuns: 100 },
    );
  });

  it("FSM-4 · §3.5 EXACTO: el conjunto aceptado debe ser SOLO {p→ped, ped→rec, rec→des, des→ret, ret→des}", () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...(Object.keys(LIFECYCLE_TRANSITIONS) as string[])),
        fc.constantFrom(...(Object.keys(LIFECYCLE_TRANSITIONS) as string[])),
        (de, a) => {
          // Propiedad del encargo: contrastar contra §3.5 (fuente de verdad del release).
          // CONTRAEJEMPLO REAL documentado en el informe T15-5b: LIFECYCLE_TRANSITIONS
          // (constants.ts) es un superconjunto de §3.5 — añade planificado→recibido,
          // planificado→desplegado, pedido→desplegado, pedido→planificado y recibido→retirado.
          expect(validarTransicion(de, a)).toBe(TRANSICIONES_S35.has(`${de}|${a}`));
        },
      ),
      { numRuns: 100 },
    );
  });
});

// ============================================================
// 6) Bóveda AES-256-GCM (RF-203)
// ============================================================

const BASE64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
/**
 * Cambia el bit más significativo del valor base64 del carácter: los bytes
 * decodificados CAMBIAN SIEMPRE (los bits altos de cada carácter base64
 * siempre participan del byte decodificado, incluso en el último grupo).
 */
const voltearB64 = (c: string): string => BASE64[BASE64.indexOf(c) ^ 32] ?? "A";

describe("Bóveda AES-256-GCM (RF-203)", () => {
  // dominio de la API (PUT /remote-vault): z.string().min(1).max(256)
  const textoVaultArb = textoDe(Array.from("abcÁÉíÑñ 0123456789_-./:@#€😀日本"), {
    minLength: 1,
    maxLength: 120,
  });

  it("VAULT-1 · descifrar(cifrar(texto)) = texto, también con Unicode multibyte", () => {
    fc.assert(
      fc.property(textoVaultArb, (texto) => {
        expect(decryptVault(encryptVault(texto))).toBe(texto);
      }),
      { numRuns: 100 },
    );
  });

  it("VAULT-2 · cifrar dos veces el mismo texto da ciphertexts DISTINTOS (nonce único) con formato v1:iv:tag:datos", () => {
    fc.assert(
      fc.property(textoVaultArb, (texto) => {
        const c1 = encryptVault(texto);
        const c2 = encryptVault(texto);
        expect(c1).not.toBe(c2);
        expect(c1.startsWith("v1:")).toBe(true);
        expect(c1.split(":").length).toBe(4);
        expect(c2.split(":").length).toBe(4);
      }),
      { numRuns: 100 },
    );
  });

  it("VAULT-3 · alterar 1 carácter (iv/tag/datos o versión) ⇒ descifrar RECHAZA (null), nunca el texto en claro", () => {
    fc.assert(
      fc.property(textoVaultArb, fc.nat(3), fc.nat(23), (texto, seg, pos) => {
        const partes = encryptVault(texto).split(":");
        const manipulado = partes.map((p, i) => {
          if (i !== seg) return p;
          if (seg === 0) return "X1"; // versión inválida
          // el padding '=' no altera los bytes decodificados (el decodificador
          // se detiene ahí): se tuerce el último carácter base64 REAL
          let k = Math.min(pos, p.length - 1);
          while (p[k] === "=") k -= 1;
          return p.slice(0, k) + voltearB64(p[k]!) + p.slice(k + 1);
        });
        const resultado = decryptVault(manipulado.join(":"));
        expect(resultado).toBeNull();
      }),
      { numRuns: 100 },
    );
  });

  it("VAULT-4 · payloads basura nunca revientan y devuelven null (degradación, no excepción)", () => {
    fc.assert(
      fc.property(
        textoDe("abcXY019:.!_- ".split(""), { minLength: 0, maxLength: 40 }),
        (chatarra) => {
          // alfabeto sin 'v' ⇒ jamás pasa la comprobación de versión "v1"
          let resultado: string | null | undefined = undefined;
          expect(() => {
            resultado = decryptVault(chatarra);
          }).not.toThrow();
          expect(resultado).toBeNull();
        },
      ),
      { numRuns: 100 },
    );
  });
});

// ============================================================
// 7) TOTP RFC 6238 (RF-153)
// ============================================================

describe("TOTP — códigos de 6 dígitos (RFC 6238, RF-153)", () => {
  it("TOTP-1 · el secreto es base32 RFC 4648 de 32 caracteres y el código SIEMPRE tiene 6 dígitos", () => {
    fc.assert(
      fc.property(fc.nat(1_000_000), () => {
        const secreto = generateTotpSecret();
        expect(secreto).toMatch(/^[A-Z2-7]+$/);
        expect(secreto.length).toBe(32); // 160 bits = 20 bytes = 32 caracteres base32
        expect(totpNow(secreto)).toMatch(/^\d{6}$/);
        // decodificación tolerante: minúsculas/espacios/padding → misma clave → mismo
        // código (ventana FIJA para que la comparación sea determinista)
        const sucio = `${secreto.slice(0, 10).toLowerCase()} ${secreto.slice(10)}==`;
        expect(totpNow(sucio, 123_450_000)).toBe(totpNow(secreto, 123_450_000));
      }),
      { numRuns: 100 },
    );
  });

  it("TOTP-2 · determinista dentro de la misma ventana de 30 s (paso RFC 6238)", () => {
    fc.assert(
      fc.property(
        fc.nat(1_000_000),
        fc.nat(29_999),
        fc.nat(29_999),
        (ventana, o1, o2) => {
          const secreto = generateTotpSecret();
          const lo = Math.min(o1, o2);
          const hi = Math.max(o1, o2);
          const base = ventana * 30_000;
          expect(totpNow(secreto, base + lo)).toBe(totpNow(secreto, base + hi));
        },
      ),
      { numRuns: 100 },
    );
  });

  it("TOTP-3 · verify ACEPTA el código de su ventana (con y sin espacios alrededor)", () => {
    fc.assert(
      fc.property(fc.nat(1_000_000), () => {
        const secreto = generateTotpSecret();
        const codigo = totpNow(secreto, Date.now());
        expect(verifyTotpCode(secreto, codigo)).toBe(true);
        expect(verifyTotpCode(secreto, ` ${codigo} `)).toBe(true);
      }),
      { numRuns: 100 },
    );
  });

  it("TOTP-4 · verify RECHAZA códigos corruptos y de ventanas lejanas", () => {
    fc.assert(
      fc.property(fc.nat(1_000_000), () => {
        const secreto = generateTotpSecret();
        const contador = Math.floor(Date.now() / 1000 / 30);
        // conjunto amplio de códigos que verify podría aceptar ahora (cubre un
        // cambio de ventana durante la prueba: verify usa ±1 paso del "ahora")
        const aceptables = new Set<string>();
        for (let d = -1; d <= 3; d++) aceptables.add(totpNow(secreto, (contador + d) * 30_000));
        // corrupto garantizado ≠ aceptable: cambia el primer dígito
        const codigo = totpNow(secreto, Date.now());
        let corrupto = "";
        for (const d of "0123456789") {
          const cand = `${d}${codigo.slice(1)}`;
          if (!aceptables.has(cand)) {
            corrupto = cand;
            break;
          }
        }
        expect(corrupto).not.toBe("");
        expect(verifyTotpCode(secreto, corrupto)).toBe(false);
        // un código de una ventana LEJANA (≥2 pasos) también se rechaza
        let lejano = "";
        for (let d = 2; d <= 12 && !lejano; d++) {
          const cand = totpNow(secreto, (contador + d) * 30_000);
          if (!aceptables.has(cand)) lejano = cand;
        }
        if (lejano) expect(verifyTotpCode(secreto, lejano)).toBe(false);
      }),
      { numRuns: 100 },
    );
  });

  it("TOTP-5 · verify RECHAZA basura: longitudes ≠ 6 y códigos no numéricos", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 99_999 }),
        fc.integer({ min: 1_000_000, max: 9_999_999 }),
        textoDe("abcdefghXYZ".split(""), { minLength: 1, maxLength: 8 }),
        (corto, largo, letras) => {
          const secreto = generateTotpSecret();
          // 1–5 dígitos y 7 dígitos: garantizados ≠ 6 dígitos tras limpiar espacios
          expect(verifyTotpCode(secreto, String(corto))).toBe(false);
          expect(verifyTotpCode(secreto, String(largo))).toBe(false);
          expect(verifyTotpCode(secreto, letras)).toBe(false);
        },
      ),
      { numRuns: 100 },
    );
  });
});

// ============================================================
// 8) SLA — horas por prioridad y cálculo del vencimiento
// ============================================================

const MS_HORA = 3_600_000;
const PRIORIDADES_VALIDAS = Object.keys(PRIORITIES) as string[];

describe("SLA — horas por prioridad y vencimiento al crear ticket", () => {
  it("SLA-1 · toda prioridad válida tiene horas > 0 y dueAt = createdAt + horas (plan nulo)", () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...PRIORIDADES_VALIDAS),
        fc.integer({ min: 0, max: 4_102_444_800_000 }),
        (prioridad, epoch) => {
          const horas = SLA_HOURS[prioridad];
          expect(horas).toBeDefined();
          expect(horas).toBeGreaterThan(0);
          const created = new Date(epoch);
          const due = computeSlaDue(null, created, prioridad);
          expect(due.getTime()).toBe(created.getTime() + horas * MS_HORA);
        },
      ),
      { numRuns: 100 },
    );
  });

  it("SLA-2 · plan SLA sin horario laboral: dueAt = createdAt + graceHours exactas", () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...PRIORIDADES_VALIDAS),
        fc.integer({ min: 1, max: 500 }),
        fc.integer({ min: 0, max: 4_102_444_800_000 }),
        (prioridad, graceHours, epoch) => {
          const from = new Date(epoch);
          const due = computeSlaDue({ graceHours, schedule: null }, from, prioridad);
          expect(due.getTime()).toBe(from.getTime() + graceHours * MS_HORA);
        },
      ),
      { numRuns: 100 },
    );
  });

  it("SLA-3 · prioridad desconocida ⇒ fallback documentado de 24 h (SLA_HOURS[p] ?? 24)", () => {
    fc.assert(
      fc.property(
        textoDe("abcdefghijklmnoprstuvwxyz".split(""), { minLength: 1, maxLength: 12 }).filter(
          // prioridad desconocida garantizada (excluye critica/alta/media/baja)
          (s) => SLA_HOURS[s] === undefined,
        ),
        fc.integer({ min: 0, max: 4_102_444_800_000 }),
        (chatarra, epoch) => {
          const from = new Date(epoch);
          expect(SLA_HOURS[chatarra]).toBeUndefined();
          expect(computeSlaDue(null, from, chatarra).getTime()).toBe(from.getTime() + 24 * MS_HORA);
        },
      ),
      { numRuns: 100 },
    );
  });

  it("SLA-4 · horario laboral: parseSlaSchedule válido/inválido y el vencimiento NUNCA queda en el pasado", () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(fc.integer({ min: 0, max: 6 }), { minLength: 1, maxLength: 7 }),
        fc.integer({ min: 0, max: 11 }),
        fc.integer({ min: 12, max: 23 }),
        fc.integer({ min: 1, max: 200 }),
        (dias, hIni, hFin, graceHours) => {
          const schedule = JSON.stringify({
            timezone: "America/Guatemala",
            days: dias,
            start: `${String(hIni).padStart(2, "0")}:00`,
            end: `${String(hFin).padStart(2, "0")}:00`,
            holidays: [],
          });
          const parsed = parseSlaSchedule(schedule);
          expect(parsed).not.toBeNull();
          expect(parsed!.days.length).toBeGreaterThan(0);
          const from = new Date();
          const due = computeSlaDue({ graceHours, schedule }, from, "media");
          // con graceHours > 0 el vencimiento siempre avanza desde createdAt
          expect(due.getTime()).toBeGreaterThan(from.getTime());
        },
      ),
      { numRuns: 100 },
    );
    fc.assert(
      fc.property(
        textoDe("abcXY019 :".split(""), { minLength: 0, maxLength: 30 }),
        (chatarra) => {
          // sin llaves/comillas en el alfabeto ⇒ jamás JSON de horario válido
          expect(parseSlaSchedule(chatarra)).toBeNull();
        },
      ),
      { numRuns: 100 },
    );
  });

  it("SLA-5 · computeSlaDueAt (ruta sin plan) cae entre [ahora+horas, después+horas]", () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...PRIORIDADES_VALIDAS),
        fc.integer({ min: 1, max: 500 }),
        (prioridad, graceHours) => {
          const horas = SLA_HOURS[prioridad];
          const antes = Date.now();
          const due = computeSlaDueAt(prioridad);
          const despues = Date.now();
          expect(due.getTime()).toBeGreaterThanOrEqual(antes + horas * MS_HORA);
          expect(due.getTime()).toBeLessThanOrEqual(despues + horas * MS_HORA);
          // el graceHours explícito manda sobre la prioridad
          const antes2 = Date.now();
          const due2 = computeSlaDueAt(prioridad, graceHours);
          const despues2 = Date.now();
          expect(due2.getTime()).toBeGreaterThanOrEqual(antes2 + graceHours * MS_HORA);
          expect(due2.getTime()).toBeLessThanOrEqual(despues2 + graceHours * MS_HORA);
        },
      ),
      { numRuns: 100 },
    );
  });
});

// ============================================================
// 9) Round-robin — requiere BD (regla del encargo: cubierta por E2E)
// ============================================================

describe("Round-robin — asignación equitativa (RF-134)", () => {
  it.skip("RR-1 · justicia del reparto (carga máx − mín ≤ 1), determinismo y nunca un agente inactivo — pickRoundRobinAssignee requiere BD (Prisma: db.teamMember/db.user/db.setting), cubierta por E2E", () => {});
});
