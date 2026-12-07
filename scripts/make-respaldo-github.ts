#!/usr/bin/env bun
/**
 * Nexo TI — Generador del respaldo público para GitHub (v5.1.5)
 * ============================================================================
 *
 * Empaqueta el árbol verificado del producto en un tar.gz SIN prefijo de
 * raíz, listo para que .github/workflows/restore.yml lo descargue, valide
 * contra el SHA-256, reconstruya el repositorio en commits limpios por
 * subsistema, etiquete v5.1.5 y publique la release con el tarball fuente
 * adjunto.
 *
 *     bun scripts/make-respaldo-github.ts [--ref <commit>] [--salida <dir>]
 *
 * - `--ref`  : confirmación git de la que se exporta el árbol (p. ej. una
 *              etiqueta o un SHA verificado). Por defecto HEAD.
 * - `--salida`: directorio de trabajo (por defecto /tmp/respaldo-nexoit).
 *
 * El árbol se exporta de git con una LISTA BLANCA de rutas: nunca entran
 * node_modules, .next, bases de datos, secretos de entorno, material interno
 * del sandbox de desarrollo ni pruebas históricas.
 *
 * El material de publicación (README, LICENSE, plantillas .env.example, CI y
 * notas de versión) se toma del staging .github-nexoit/ del entorno de
 * origen; en un clon del repositorio público ya está colocado en la raíz y
 * el generador lo toma de ahí.
 *
 * El tarball se publica en public/ para que la instancia de origen lo sirva
 * por HTTPS y el workflow de restauración lo descargue (la API de contenidos
 * no admite binarios de este tamaño en esta vía).
 *
 * Nota deliberada: .github/workflows/restore.yml NO se empaqueta. Vive en
 * main mediante push directo porque su campo SHA256_TARBALL depende del
 * tarball y un ciclo de auto-inclusión sería indeterminable.
 */

import { execSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { resolve } from "node:path";

// ---------------------------------------------------------------------------
// Parámetros
// ---------------------------------------------------------------------------
const args = process.argv.slice(2);
const leerArg = (nombre: string, defecto: string): string => {
  const i = args.indexOf(`--${nombre}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : defecto;
};
const REF = leerArg("ref", "HEAD");
const SALIDA = resolve(leerArg("salida", "/tmp/respaldo-nexoit"));
const STAGING = ".github-nexoit";
const TARBALL = "nexoti-v5.1.5-respaldo.tar.gz";
/** Origen de la URL pública que sirve el tarball durante la publicación. */
const URL_BASE = "https://preview-chat-6ec5be8d-12e5-4cb0-a9b3-4f85f3fb0599.space-z.ai";

// ---------------------------------------------------------------------------
// Lista blanca del producto (exportada desde git)
// ---------------------------------------------------------------------------
const ARCHIVOS_RAIZ = [
  ".dockerignore",
  ".gitignore",
  "Dockerfile",
  "bun.lock",
  "components.json",
  "docker-compose.host-net.yml",
  "docker-compose.mysql.yml",
  "docker-compose.yml",
  "eslint.config.mjs",
  "next.config.ts",
  "package.json",
  "postcss.config.mjs",
  "tailwind.config.ts",
  "tsconfig.json",
];

const DIRECTORIOS = ["prisma", "props", "scripts", "src", "public", "deploy", "docker", "docs"];

const DB = ["db/seed.ts", "db/security/master-key.json", "db/security/vault-key"];

// mini-servicios: proyectos bun independientes. Se excluyen deliberadamente
// los .env de desarrollo y las pruebas temporales del servicio de chat.
const MINI_SERVICES = [
  "mini-services/.gitkeep",
  "mini-services/chat-service/README.md",
  "mini-services/chat-service/index.ts",
  "mini-services/chat-service/package.json",
  "mini-services/chat-service/bun.lock",
  "mini-services/chat-service/lib",
  "mini-services/chat-service/prisma",
  "mini-services/chat-service/scripts",
  "mini-services/email-gateway",
  "mini-services/mcp-server",
  "mini-services/oidc-mock",
];

/** Material de publicación: subrutas que van a la raíz del tarball. */
const PUBLICACION = [
  "README.md",
  "LICENSE",
  ".env.example",
  ".github/workflows/ci.yml",
  "docs/releases/v5.1.5.md",
  "mini-services/chat-service/.env.example",
];

// ---------------------------------------------------------------------------
// Validaciones del contenido
// ---------------------------------------------------------------------------
const PROHIBIDOS: RegExp[] = [
  /^\.env$/, // secretos de entorno (raíz)
  /^\.env\.local$/,
  /^skills\//, // material del sandbox de desarrollo
  /^\.elianai-ai\//,
  /^upload\//,
  /^blackboard\//,
  /^tool-results\//,
  /^tests\//, // infra del sandbox + capturas históricas (git local las conserva)
  /^examples\//, // demos de referencia del entorno, no del producto
  /^bk\//,
  /^Caddyfile$/, // gateway del sandbox (el producto usa docker/Caddyfile)
  /^db\/custom\.db/,
  /^db\/writetest\.txt$/,
  /^db\/uploads\//,
  /^db\/audit\//,
  /node_modules\//,
  /^\.next\//,
  /^\.github-nexoit\//,
  /^mini-services\/chat-service\/\.env$/,
  /^\.github\/workflows\/restore\.yml$/, // vive en main por push directo (SHA auto-referente)
  new RegExp(`^public/${TARBALL}$`), // un respaldo previo servido no puede auto-incluirse
];

const OBLIGATORIOS = [
  "package.json",
  "src/app/page.tsx",
  "prisma/schema.prisma",
  "db/seed.ts",
  "db/security/master-key.json",
  "public/agents/nexoti-agent.sh",
  "public/agents/nexoti-agent.ps1",
  "props/origen.test.ts",
  "scripts/make-respaldo-github.ts",
  "mini-services/chat-service/index.ts",
  "mini-services/mcp-server/index.ts",
  "README.md",
  "LICENSE",
  ".env.example",
  ".github/workflows/ci.yml",
  "docs/releases/v5.1.5.md",
  "mini-services/chat-service/.env.example",
];

// ---------------------------------------------------------------------------
// Ejecución
// ---------------------------------------------------------------------------
const sh = (cmd: string): string =>
  execSync(cmd, { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 }).trim();

const kb = (n: number): string => `${(n / 1024).toFixed(0)} KB`;

// 1) Validar la referencia y el origen del material de publicación.
execSync(`git rev-parse --verify ${REF}^{commit}`, { stdio: "pipe" });
const BASE_PUBLICACION = existsSync(`${STAGING}/README.md`) ? STAGING : ".";
for (const p of PUBLICACION) {
  readFileSync(`${BASE_PUBLICACION}/${p}`); // falla si falta material de publicación
}

mkdirSync(SALIDA, { recursive: true });
rmSync(`${SALIDA}/${TARBALL}`, { force: true });
rmSync(`public/${TARBALL}`, { force: true }); // regeneración limpia (sin auto-inclusión)

// 2) Exportar el árbol del producto desde git.
const tar = `${SALIDA}/fuente.tar`;
const rutas = [...ARCHIVOS_RAIZ, ...DIRECTORIOS, ...DB, ...MINI_SERVICES]
  .map((p) => `'${p}'`)
  .join(" ");
execSync(`git archive --format=tar -o '${tar}' ${REF} -- ${rutas}`);

// 3) Colocar el material de publicación en la raíz del tarball.
for (const p of PUBLICACION) {
  execSync(`tar rf '${tar}' -C '${BASE_PUBLICACION}' '${p}'`);
}

// 4) Comprimir y validar.
const targz = `${SALIDA}/${TARBALL}`;
execSync(`gzip -9 -c '${tar}' > '${targz}'`);
rmSync(tar);

const lista = sh(`tar tzf '${targz}'`).split("\n").filter(Boolean);
const archivos = lista.filter((l) => !l.endsWith("/"));

const violaciones = archivos.filter((f) => PROHIBIDOS.some((re) => re.test(f)));
if (violaciones.length > 0) {
  console.error("✗ Contenido prohibido en el respaldo:\n  " + violaciones.join("\n  "));
  process.exit(1);
}
const faltantes = OBLIGATORIOS.filter((f) => !archivos.includes(f));
if (faltantes.length > 0) {
  console.error("✗ Archivos obligatorios ausentes:\n  " + faltantes.join("\n  "));
  process.exit(1);
}

// 5) SHA-256 y exposición pública para el workflow de restauración.
const buf = readFileSync(targz);
const sha256 = createHash("sha256").update(buf).digest("hex");
copyFileSync(targz, `public/${TARBALL}`);

// 6) Resumen.
console.log(`✓ Respaldo generado desde ${REF} (${BASE_PUBLICACION === STAGING ? "staging" : "raíz"})`);
console.log(`  tarball : ${targz} (${kb(buf.length)}, ${archivos.length} archivos)`);
console.log(`  SHA-256 : ${sha256}`);
console.log(`  expuesto: public/${TARBALL} → ${URL_BASE}/${TARBALL}`);
console.log();
console.log("Siguientes pasos:");
console.log("  1. Ajustar en .github/workflows/restore.yml (staging .github-nexoit/):");
console.log(`     SHA256_TARBALL: ${sha256}`);
console.log(`     URL_TARBALL: ${URL_BASE}/${TARBALL}`);
console.log("  2. Subir restore.yml (junto a README y ci.yml) a main — el push");
console.log("     dispara la restauración del árbol, la etiqueta v5.1.5 y la release.");
console.log("  3. Al confirmar la restauración, retirar public/" + TARBALL + " de la instancia.");
