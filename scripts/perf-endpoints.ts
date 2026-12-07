// Nexo TI — Medidor de latencias por endpoint · v5.1.5 (R15, RF-211)
// ============================================================================
// PROPÓSITO: línea base reproducible de rendimiento ANTES y DESPUÉS del trabajo
// de optimización. Mide p50/p95/min/max en ms (caliente: 2 peticiones de
// calentamiento por endpoint para amortizar la compilación de dev) más el
// tamaño de la respuesta. Todo contra el dev server de :3000 (modo dev,
// Turbopack — nota honesta: el modo producción es más rápido aún, pero la
// comparación antes/después en el MISMO modo es válida y reproducible).
//
// Uso:  bun scripts/perf-endpoints.ts baseline
//       bun scripts/perf-endpoints.ts post
//
// Salida: tabla en consola + download/NEXOTI-PERF-v5.1.5-<etiqueta>.{json,md}
// ============================================================================
import { writeFileSync } from "node:fs";
import { join } from "node:path";

const BASE = process.env.PERF_BASE ?? "http://localhost:3000";
const ETIQUETA = process.argv[2] ?? "baseline";
const N = 15; // iteraciones medidas por endpoint
const N_MUTACION = 10; // iteraciones para mutaciones (login)

interface Medicion {
  endpoint: string;
  metodo: string;
  status: number[];
  ms: number[];
  bytes: number;
}

async function login(): Promise<string> {
  const res = await fetch(`${BASE}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      identifier: "miguel.torres@empresa.com",
      password: "NexoAdmin2025!",
    }),
  });
  if (!res.ok) throw new Error(`login ${res.status}: ${await res.text()}`);
  const cookie = res.headers.get("set-cookie") ?? "";
  const m = /nexoti_session=([^;]+)/.exec(cookie);
  if (!m) throw new Error("login sin cookie nexoti_session");
  return `nexoti_session=${m[1]}`;
}

async function medir(
  endpoint: string,
  metodo: string,
  cookie: string | null,
  body?: string
): Promise<Medicion> {
  const status: number[] = [];
  const ms: number[] = [];
  let bytes = 0;
  const iter = metodo === "POST" ? N_MUTACION : N;
  // Calentamiento: 2 peticiones (compilación dev amortizada fuera de la medida)
  for (let w = 0; w < 2; w++) {
    const r = await fetch(`${BASE}${endpoint}`, {
      method: metodo,
      headers: {
        ...(body ? { "Content-Type": "application/json" } : {}),
        ...(cookie ? { cookie } : {}),
      },
      body,
    });
    await r.text();
  }
  for (let i = 0; i < iter; i++) {
    const t0 = performance.now();
    const r = await fetch(`${BASE}${endpoint}`, {
      method: metodo,
      headers: {
        ...(body ? { "Content-Type": "application/json" } : {}),
        ...(cookie ? { cookie } : {}),
      },
      body,
    });
    const text = await r.text();
    const t1 = performance.now();
    status.push(r.status);
    ms.push(Math.round((t1 - t0) * 100) / 100);
    bytes = text.length;
  }
  return { endpoint, metodo, status: [...new Set(status)], ms, bytes };
}

function stats(arr: number[]) {
  const s = [...arr].sort((a, b) => a - b);
  const p50 = s[Math.floor(s.length / 2)]!;
  const p95 = s[Math.min(s.length - 1, Math.ceil(s.length * 0.95) - 1)]!;
  const mean = Math.round((s.reduce((a, b) => a + b, 0) / s.length) * 100) / 100;
  return {
    p50,
    p95,
    min: s[0]!,
    max: s[s.length - 1]!,
    mean,
  };
}

function kb(bytes: number): string {
  return bytes >= 1024 * 1024
    ? `${(bytes / 1024 / 1024).toFixed(2)} MB`
    : `${Math.round(bytes / 1024)} KB`;
}

async function main() {
  console.log(`\n=== NEXOTI PERF · etiqueta=${ETIQUETA} · ${new Date().toISOString()} ===`);
  console.log(`Base: ${BASE} · modo dev · ${N} iteraciones (mutaciones: ${N_MUTACION})\n`);

  // Login admin (dispara la auto-cura de la demo si la BD fue reciclada)
  const cookie = await login();
  console.log("Login admin OK (dataset garantizado por auto-cura v5.1.3)\n");

  const endpoints: Array<[string, string, boolean, string?]> = [
    ["/", "GET", false],
    ["/api/dashboard", "GET", true],
    ["/api/tickets", "GET", true],
    ["/api/tickets?queue=abiertos", "GET", true],
    ["/api/assets", "GET", true],
    ["/api/notifications", "GET", true],
    ["/api/activity", "GET", true],
    ["/api/chat/channels", "GET", true],
    ["/api/audit", "GET", true],
    ["/api/auth/me", "GET", true],
    ["/api/inventory/dashboard", "GET", true],
    ["/api/help/glosario", "GET", true],
  ];

  const resultados: Medicion[] = [];
  for (const [ep, metodo, auth, body] of endpoints) {
    process.stdout.write(`Midiendo ${metodo} ${ep}…`);
    const m = await medir(ep, metodo, auth ? cookie : null, body);
    resultados.push(m);
    const st = stats(m.ms);
    console.log(
      ` p50=${st.p50}ms p95=${st.p95}ms min=${st.min} max=${st.max} status=${m.status.join(",")} ${kb(m.bytes)}`
    );
  }
  // El login se mide aparte (mutación: firma de sesión + scrypt + auditoría)
  const body = JSON.stringify({
    identifier: "miguel.torres@empresa.com",
    password: "NexoAdmin2025!",
  });
  process.stdout.write("Midiendo POST /api/auth/login…");
  const loginM = await medir("/api/auth/login", "POST", null, body);
  resultados.push(loginM);
  const stL = stats(loginM.ms);
  console.log(` p50=${stL.p50}ms p95=${stL.p95}ms min=${stL.min} max=${stL.max}\n`);

  // ---- Reporte ----
  const filas = resultados.map((m) => {
    const st = stats(m.ms);
    return {
      endpoint: `${m.metodo} ${m.endpoint}`,
      status: m.status.join(","),
      p50_ms: st.p50,
      p95_ms: st.p95,
      min_ms: st.min,
      max_ms: st.max,
      media_ms: st.mean,
      bytes: m.bytes,
    };
  });

  const md = [
    `# NEXOTI — Medición de rendimiento (${ETIQUETA}) · v5.1.5 R15 (RF-211)`,
    ``,
    `- Fecha: ${new Date().toISOString()}`,
    `- Modo: dev server (Turbopack, puerto 3000), peticiones calientes (2 de calentamiento por endpoint)`,
    `- Iteraciones: ${N} por GET · ${N_MUTACION} por mutación`,
    `- Dataset: demo (restaurado por auto-cura si el sandbox recicló la BD)`,
    ``,
    `| Endpoint | Status | p50 (ms) | p95 (ms) | min | max | media | Respuesta |`,
    `|---|---|---|---|---|---|---|---|`,
    ...filas.map(
      (f) =>
        `| \`${f.endpoint}\` | ${f.status} | ${f.p50_ms} | ${f.p95_ms} | ${f.min_ms} | ${f.max_ms} | ${f.media_ms} | ${kb(f.bytes)} |`
    ),
    ``,
  ].join("\n");
  writeFileSync(join(process.cwd(), "download", `NEXOTI-PERF-v5.1.5-${ETIQUETA}.md`), md);
  writeFileSync(
    join(process.cwd(), "download", `NEXOTI-PERF-v5.1.5-${ETIQUETA}.json`),
    JSON.stringify({ etiqueta: ETIQUETA, fecha: new Date().toISOString(), filas }, null, 2)
  );
  console.log(md);
  console.log(`\nGuardado: download/NEXOTI-PERF-v5.1.5-${ETIQUETA}.{md,json}\n`);
}

main().catch((e) => {
  console.error("FALLÓ la medición:", e);
  process.exit(1);
});
