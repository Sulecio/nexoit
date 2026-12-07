// Nexo TI — Auditoría de código muerto por alcanzabilidad · v5.1.5 (R15, RF-212)
// ============================================================================
// knip muere en este sandbox (oxc-parser no logra asignar su buffer), así que
// este script replica el análisis esencial SIN dependencias: construye el grafo
// de imports de src/ con regex sobre `from "…"`, `import("…")` y `require("…")`,
// resuelve alias @/ y rutas relativas (con extensiones ts/tsx e /index), y hace
// BFS desde las ENTRADAS de la app (middleware, layout, page, route.ts y
// archivos especiales de Next). Todo archivo NO alcanzable queda listado como
// CANDIDATO a muerto — la eliminación exige verificación manual adicional
// (referencias por cadena dinámica, uso en scripts/ o docs).
// Uso: bun scripts/auditoria-muertos.ts
// ============================================================================
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, dirname, resolve, relative } from "node:path";

const RAIZ = process.cwd();
const SRC = join(RAIZ, "src");

/** Camina un directorio y devuelve todos los archivos .ts/.tsx/.js/.jsx/.mjs. */
function caminar(dir: string, out: string[] = []): string[] {
  for (const nombre of readdirSync(dir)) {
    const completo = join(dir, nombre);
    const st = statSync(completo);
    if (st.isDirectory()) caminar(completo, out);
    else if (/\.(tsx?|jsx?|mjs)$/.test(nombre)) out.push(completo);
  }
  return out;
}

const archivos = caminar(SRC).map((f) => relative(RAIZ, f).split("\\").join("/"));

/** Extrae especificadores de import de un archivo (from/import()/require). */
function importesDe(contenido: string): string[] {
  const specs = new Set<string>();
  const patrones = [
    /\bfrom\s+["']([^"']+)["']/g,
    /\bimport\s*\(\s*["']([^"']+)["']\s*\)/g,
    /\brequire\s*\(\s*["']([^"']+)["']\s*\)/g,
  ];
  for (const p of patrones) {
    for (const m of contenido.matchAll(p)) specs.add(m[1]!);
  }
  return [...specs];
}

/** Resuelve un especificador a un archivo real del proyecto (o null = externo). */
function resolver(spec: string, desde: string): string | null {
  let base: string;
  if (spec.startsWith("@/")) base = join(SRC, spec.slice(2));
  else if (spec.startsWith("./") || spec.startsWith("../")) base = resolve(dirname(join(RAIZ, desde)), spec);
  else return null; // paquete externo
  const candidatas = [
    base,
    `${base}.ts`, `${base}.tsx`, `${base}.js`, `${base}.jsx`,
    join(base, "index.ts"), join(base, "index.tsx"),
  ];
  for (const c of candidatas) {
    const rel = relative(RAIZ, c).split("\\").join("/");
    if (archivos.includes(rel)) return rel;
  }
  return null;
}

// ---- Grafo: archivo → dependencias internas ----
const grafo = new Map<string, string[]>();
const importesExternos = new Map<string, Set<string>>();
for (const archivo of archivos) {
  const contenido = readFileSync(join(RAIZ, archivo), "utf8");
  const internos: string[] = [];
  const externos = new Set<string>();
  for (const spec of importesDe(contenido)) {
    const r = resolver(spec, archivo);
    if (r) internos.push(r);
    else if (!spec.startsWith("@/") && !spec.startsWith(".")) {
      // paquete (con subruta: @scope/paquete/sub → @scope/paquete)
      const partes = spec.split("/");
      externos.add(spec.startsWith("@") ? partes.slice(0, 2).join("/") : partes[0]!);
    }
  }
  grafo.set(archivo, internos);
  importesExternos.set(archivo, externos);
}

// ---- Entradas: Next + middleware ----
const ESPECIALES_NEXT = /^(page|layout|route|loading|error|global-error|not-found|template|default|instrumentation|instrumentation-client|proxy|sitemap|robots|manifest)\.(tsx?|jsx?|mjs)$/;
const entradas = archivos.filter((f) => {
  const nombre = f.split("/").pop()!;
  if (f === "src/middleware.ts") return true;
  if (!f.startsWith("src/app/")) return false;
  return ESPECIALES_NEXT.test(nombre);
});

// ---- BFS desde las entradas ----
const alcanzados = new Set<string>();
const cola = [...entradas];
while (cola.length > 0) {
  const actual = cola.pop()!;
  if (alcanzados.has(actual)) continue;
  alcanzados.add(actual);
  for (const dep of grafo.get(actual) ?? []) if (!alcanzados.has(dep)) cola.push(dep);
}

// ---- Reporte: no alcanzados = candidatos a muerto ----
const muertos = archivos.filter((f) => !alcanzados.has(f));
function loc(f: string): number {
  return readFileSync(join(RAIZ, f), "utf8").split("\n").length;
}

console.log(`=== ALCANZABILIDAD src/ (R15, RF-212) ===`);
console.log(`Archivos analizados: ${archivos.length} · Entradas: ${entradas.length} · Alcanzados: ${alcanzados.size}`);
console.log(`\n--- CANDIDATOS a código muerto (${muertos.length}) ---`);
let totalLoc = 0;
for (const m of [...muertos].sort()) {
  const l = loc(m);
  totalLoc += l;
  console.log(`${String(l).padStart(5)} LOC  ${m}`);
}
console.log(`\nTotal candidatos: ${muertos.length} archivos · ${totalLoc} LOC`);

// ---- Dependencias sin uso en código src/ ----
console.log(`\n--- Dependencias de package.json SIN import en src/ ---`);
const pkg = JSON.parse(readFileSync(join(RAIZ, "package.json"), "utf8")) as {
  dependencies: Record<string, string>;
  devDependencies: Record<string, string>;
};
const usados = new Set<string>();
for (const set of importesExternos.values()) for (const p of set) usados.add(p);
const mantenerSiempre = new Set([
  "z-ai-web-dev-sdk", "prisma", "@prisma/client", "typescript", "eslint", "eslint-config-next",
  "tailwindcss", "@tailwindcss/postcss", "tw-animate-css", "bun-types", "playwright-core",
  "@types/react", "@types/react-dom", "@types/nodemailer", "@types/qrcode",
]);
for (const dep of Object.keys(pkg.dependencies)) {
  if (usados.has(dep) || mantenerSiempre.has(dep)) continue;
  console.log(`  dependencies: ${dep}`);
}
for (const dep of Object.keys(pkg.devDependencies)) {
  if (usados.has(dep) || mantenerSiempre.has(dep)) continue;
  console.log(`  devDependencies: ${dep}`);
}
