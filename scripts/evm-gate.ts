// GATE G5 — aceptación de los motores PERT y EVM (SPEC v4.3 §5 y §7.1, RF-84/85)
// Script plano SIN framework de tests. Ejecutar: bun scripts/evm-gate.ts
// Valida los EJEMPLOS NUMÉRICOS del documento (casos de aceptación), imprime
// ✓/✗ por verificación y termina con "GATE G5: PASS (n/n verificaciones)"
// o FAIL con exit code 1.
//
// Nota sobre §5: el documento habla de "7 tareas" pero lista 6 estimaciones
// (A, B, D, E, F, G); con esos valores Σte = 22.50 exacto, que es el número
// que el propio documento afirma, así que la ruta de 6 actividades es la
// lectura correcta (las tolerancias declaradas cubren el redondeo del texto).

import {
  normalPhi,
  pertDaysAtConfidence,
  pertProbability,
  pertSigma,
  pertTe,
} from "../src/lib/nexoti/pert";
import { computeEvm, type EvmInput } from "../src/lib/nexoti/evm";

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

function near(a: number, b: number, tol: number): boolean {
  return Math.abs(a - b) <= tol;
}

// ============================== EVM §7.1 ==============================
// BAC=500, PV=250, EV=200, AC=230 → SV=−50, SPI=0.80 (rojo), CV=−30,
// CPI=0.87 (ámbar), EAC≈575, ETC≈345, VAC≈−75, TCPI≈1.11.
// Entrada sintética: 2 tareas de presupuesto 250; al corte (día 5 de 10)
// el plan ha consumido el 50% (PV=250) y la tarea 1 avanzó al 80% (EV=200);
// el costo real se registra como actualCost=230 en la tarea 1.
console.log("== EVM §7.1: BAC=500, PV=250, EV=200, AC=230 ==");
const evmInput: EvmInput = {
  tasks: [
    {
      budgetCost: 250,
      actualCost: 230,
      hoursSpent: null,
      progressPct: 80,
      status: "en_progreso",
      esDays: 0,
      efDays: 10,
      durationDays: 10,
      critical: true,
      totalFloat: 0,
      dueDate: null,
    },
    {
      budgetCost: 250,
      actualCost: null,
      hoursSpent: null,
      progressPct: 0,
      status: "pendiente",
      esDays: 0,
      efDays: 10,
      durationDays: 10,
      critical: false,
      totalFloat: 0,
      dueDate: null,
    },
  ],
  hourlyRate: null,
  todayIdx: 5,
  todayIso: "2026-06-10",
};
const r = computeEvm(evmInput);
check("BAC = 500 (Σ budgetCost)", near(r.bac, 500, 0.02), `got ${r.bac}`);
check("PV = 250 (50% planificado al corte día 5/10)", near(r.pv, 250, 0.02), `got ${r.pv}`);
check("EV = 200 (80% de la tarea 1)", near(r.ev, 200, 0.02), `got ${r.ev}`);
check("AC = 230 (actualCost de la tarea 1)", near(r.ac, 230, 0.02), `got ${r.ac}`);
check("SV = EV − PV = −50", near(r.sv ?? 0, -50, 0.02), `got ${r.sv}`);
check("SPI = 0.80", near(r.spi ?? 0, 0.8, 0.02), `got ${r.spi}`);
check("spiTone = rojo (< 0.85)", r.spiTone === "rojo", `got ${r.spiTone}`);
check("CV = EV − AC = −30", near(r.cv ?? 0, -30, 0.02), `got ${r.cv}`);
check("CPI ≈ 0.87 (200/230)", near(r.cpi ?? 0, 0.87, 0.02), `got ${r.cpi}`);
check("cpiTone = ámbar (0.85–0.95)", r.cpiTone === "ambar", `got ${r.cpiTone}`);
check("EAC = BAC/CPI ≈ 575", near(r.eac ?? 0, 575, 1), `got ${r.eac}`);
check("ETC = EAC − AC ≈ 345", near(r.etc ?? 0, 345, 1), `got ${r.etc}`);
check("VAC = BAC − EAC ≈ −75", near(r.vac ?? 0, -75, 1), `got ${r.vac}`);
check("TCPI ≈ 1.11 (300/270)", near(r.tcpi ?? 0, 1.11, 0.02), `got ${r.tcpi}`);
check("available = true (BAC > 0)", r.available === true);
check("hasActualCosts = true (hay actualCost > 0)", r.hasActualCosts === true);

// Extra EVM: sin plan (PV=0) no hay índice, y AC por hoursSpent × tarifa.
console.log("\n== EVM extra: PV=0 → SPI null; AC = hoursSpent × tarifa ==");
const r2 = computeEvm({
  tasks: [
    {
      budgetCost: 100,
      actualCost: null,
      hoursSpent: 4,
      progressPct: 100,
      status: "hecha",
      esDays: 0,
      efDays: 5,
      durationDays: 5,
      critical: true,
      totalFloat: 0,
      dueDate: null,
    },
  ],
  hourlyRate: 25,
  todayIdx: 0,
  todayIso: "2026-06-10",
});
check("PV=0 al corte día 0 → SPI = null (sin plan no hay índice)", r2.spi === null);
check("AC = hoursSpent × tarifa = 4 × 25 = 100", near(r2.ac, 100, 0.02), `got ${r2.ac}`);
check("EV = 100 (hecha → 100%) y CPI = 1.00", near(r2.ev, 100, 0.02) && near(r2.cpi ?? 0, 1, 0.02));

// ============================== PERT §5 ==============================
// Ruta crítica con te/σ por actividad (días):
//   A:1/2/3 · B:3/5/7 · D:4/6/11 · E:3/5/7 · F:2/3/4 · G:0.5/1/1.5
//   Σte=22.50, σ_ruta≈1.58 (doc 1.5763), σ²≈2.49 (exacto 90/36=2.50)
//   P(≤24)≈83% (0.8276), P(≤21)≈17% (0.1721), días al 90% ≈ 24.52
console.log("\n== PERT §5: ruta crítica (te/σ en días) ==");
const ruta: Array<[string, number, number, number]> = [
  ["A", 1, 2, 3],
  ["B", 3, 5, 7],
  ["D", 4, 6, 11],
  ["E", 3, 5, 7],
  ["F", 2, 3, 4],
  ["G", 0.5, 1, 1.5],
];
const tes = ruta.map(([, o, m, p]) => pertTe(o, m, p));
const sigmas = ruta.map(([, o, , p]) => pertSigma(o, p));
const teTotal = tes.reduce((a, b) => a + b, 0);
const sigma2Total = sigmas.reduce((a, s) => a + s * s, 0);
const sigmaTotal = Math.sqrt(sigma2Total);
check("te(A: 1/2/3) = (1+8+3)/6 = 2.00", near(tes[0] ?? 0, 2, 0.001), `got ${tes[0]}`);
check("σ(A: 1..3) = (3−1)/6 ≈ 0.333", near(sigmas[0] ?? 0, 1 / 3, 0.001), `got ${sigmas[0]}`);
check("Σte = 22.50", near(teTotal, 22.5, 0.001), `got ${teTotal}`);
check("σ²_ruta ≈ 2.49 (exacto 90/36 = 2.50)", near(sigma2Total, 2.49, 0.02), `got ${sigma2Total}`);
check("σ_ruta ≈ 1.58 (doc: 1.5763)", near(sigmaTotal, 1.5763, 0.01), `got ${sigmaTotal}`);
const p24 = pertProbability(24, teTotal, sigmaTotal);
check("P(duración ≤ 24 días) ≈ 0.8276 (~83%)", near(p24.p, 0.8276, 0.01), `got ${p24.p}`);
const p21 = pertProbability(21, teTotal, sigmaTotal);
check("P(duración ≤ 21 días) ≈ 0.1721 (~17%)", near(p21.p, 0.1721, 0.01), `got ${p21.p}`);
check("simetría: P(≤24) + P(≤21) ≈ 1 (z opuestos)", near(p24.p + p21.p, 1, 0.001));
const d90 = pertDaysAtConfidence(0.9, teTotal, sigmaTotal);
check("días al 90% de confianza ≈ 24.52", near(d90, 24.52, 0.1), `got ${d90}`);
check("σ = 0 → P(≤24 | te=22.5) = 1 (determinista)", pertProbability(24, 22.5, 0).p === 1);
check("σ = 0 → P(≤21 | te=22.5) = 0 (determinista)", pertProbability(21, 22.5, 0).p === 0);
check(
  "confianza 0.50 → te (mediana de la normal)",
  near(pertDaysAtConfidence(0.5, teTotal, sigmaTotal), teTotal, 0.01),
);

// ============================== normalPhi ==============================
console.log("\n== normalPhi: sanidad de la CDF (A&S 26.2.17) ==");
check("Φ(0) = 0.5", near(normalPhi(0), 0.5, 1e-6), `got ${normalPhi(0)}`);
check("Φ(1.96) ≈ 0.975 (IC 95%)", near(normalPhi(1.96), 0.975, 0.001), `got ${normalPhi(1.96)}`);
check("Φ(−1.28) ≈ 0.1003 (percentil 10)", near(normalPhi(-1.28), 0.1003, 0.001), `got ${normalPhi(-1.28)}`);
check("Φ(−z) = 1 − Φ(z) (simetría exacta)", near(normalPhi(-0.5), 1 - normalPhi(0.5), 1e-9));

// ============================== Resumen ==============================
console.log("");
if (fail === 0) {
  console.log(`GATE G5: PASS (${pass}/${pass + fail} verificaciones)`);
} else {
  console.log(`GATE G5: FAIL (${pass}/${pass + fail} verificaciones, ${fail} fallidas):`);
  for (const name of failed) console.log(`  ✗ ${name}`);
  process.exit(1);
}
