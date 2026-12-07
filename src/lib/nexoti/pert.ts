// Nexo TI — motor PERT (Program Evaluation and Review Technique) (v4.3, RF-84)
// Librería PURA: sin BD, sin React y sin dependencias externas; importable
// desde cliente y servidor. Opera en días laborables (misma unidad que el CPM).
//
// ADVERTENCIA METODOLÓGICA (doc §5): PERT clásico aproxima la duración de la
// RUTA CRÍTICA con una distribución normal y asume UNA SOLA ruta dominante.
// Cuando existen varias rutas casi críticas, la probabilidad real de cumplir
// una fecha objetivo es MENOR que la aquí calculada (el proyecto termina cuando
// terminan TODAS las cadenas, no solo la crítica): tratar estos valores como
// cota optimista, nunca como garantía. Para rutas paralelas casi críticas se
// recomienda simular (Monte Carlo) o evaluar cada ruta por separado.

/** Duración esperada beta ponderada: te = (o + 4m + p) / 6. */
export function pertTe(o: number, m: number, p: number): number {
  return (o + 4 * m + p) / 6;
}

/** Desviación estándar de la actividad: σ = (p − o) / 6. */
export function pertSigma(o: number, p: number): number {
  return (p - o) / 6;
}

/**
 * CDF de la normal estándar Φ(z) — aproximación Abramowitz–Stegun 26.2.17
 * (error absoluto < 7.5e-8), suficiente para probabilidades de gestión.
 * Simetría: z < 0 se resuelve como Φ(z) = φ(−z)·P(−z).
 */
export function normalPhi(z: number): number {
  if (!Number.isFinite(z)) return Number.NaN;
  // densidad de la normal estándar
  const pdf = (x: number): number => Math.exp(-0.5 * x * x) / Math.sqrt(2 * Math.PI);
  // polinomio de Horner con los coeficientes de A&S 26.2.17
  const poly = (x: number): number => {
    const t = 1 / (1 + 0.2316419 * x);
    return (
      t *
      (0.31938153 +
        t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))))
    );
  };
  return z >= 0 ? 1 - pdf(z) * poly(z) : pdf(-z) * poly(-z);
}

/**
 * P(duración de la ruta ≤ targetDays) dado te y σ de la ruta:
 *   p = Φ((T − te) / σ)
 * Caso degenerado σ ≤ 0 (ruta determinista): 1 si te ≤ T, 0 si no
 * (z se reporta como 0 al no existir escala de dispersión).
 */
export function pertProbability(
  targetDays: number,
  te: number,
  sigma: number,
): { z: number; p: number } {
  if (!(sigma > 0)) {
    return { z: 0, p: te <= targetDays ? 1 : 0 };
  }
  const z = (targetDays - te) / sigma;
  return { z, p: normalPhi(z) };
}

/**
 * Duración (en días laborables) con la confianza pedida (ej. 0.90):
 *   T = te + z(conf) · σ
 * invierte Φ por bisección sobre normalPhi: 40 iteraciones sobre [−10, 10]
 * reducen el intervalo a ~2e-11 (muy por debajo de cualquier tolerancia de
 * gestión). Confianza se acota a (0, 1) para no perseguir asíntotas.
 */
export function pertDaysAtConfidence(confidence: number, te: number, sigma: number): number {
  if (!(sigma > 0)) return te; // determinista: la confianza no cambia nada
  const conf = Math.min(0.9999999999, Math.max(1e-10, confidence));
  let lo = -10;
  let hi = 10;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (normalPhi(mid) < conf) lo = mid;
    else hi = mid;
  }
  return te + ((lo + hi) / 2) * sigma;
}
