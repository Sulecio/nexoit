#!/usr/bin/env bun
// ============================================================================
// Nexo TI — Constructor del kit de despliegue ZIP (v4.4.1 → v4.4.4)
// ============================================================================
// Empaqueta en download/ SOLO los archivos necesarios para desplegar el
// producto con Docker (docker compose up -d --build): fuentes que la imagen
// construye, orquestación compose, y la documentación de deploy/ aplanada en
// la raíz del kit (LEEME/INSTALAR/ACTUALIZAR/MYSQL/env.ejemplo).
//
// Diseñado para reutilizarse en versiones futuras: la versión se lee de
// package.json y el manifiesto es declarativo. Nada del entorno de desarrollo
// (tests, gates, pizarra, entregables, BD, node_modules) entra al paquete.
//
// Uso:            bun scripts/make-deploy-kit.ts   (desde la raíz del repo)
// Resultado:      download/nexoti-v<versión>-despliegue.zip
// Salida:         0 éxito · 1 archivo crítico ausente · 2 fallo de empaquetado
// ============================================================================
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync, copyFileSync, chmodSync } from "node:fs";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import path from "node:path";

// Como scripts/db-manager.ts: se ejecuta SIEMPRE desde la raíz del repositorio
const ROOT = process.cwd();
const pkg = JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8")) as { version: string };
const VERSION: string = pkg.version;

const KIT_NAME = `nexoti-${VERSION}`;
const STAGING_ROOT = path.join(ROOT, ".zscripts", "kit-staging");
const STAGING = path.join(STAGING_ROOT, KIT_NAME);
const ZIP_PATH = path.join(ROOT, "download", `nexoti-v${VERSION}-despliegue.zip`);

// ---------------------------------------------------------------------------
// Manifiesto: [ruta relativa al repo, carpeta destino dentro del kit]
// "" como destino = raíz del kit.
// ---------------------------------------------------------------------------
const MANIFEST: Array<[string, string]> = [
  // Orquestación y build (v4.4.2: + variante de red host para diagnóstico;
  // v4.4.3: + fix-docker-dns.sh para DNS caído del anfitrión)
  ["Dockerfile", ""],
  ["docker-compose.yml", ""],
  ["docker-compose.mysql.yml", ""],
  ["docker-compose.host-net.yml", ""],
  [".dockerignore", ""],
  ["scripts/fix-docker-dns.sh", ""],
  ["docker/Caddyfile", "docker"],
  ["docker/entrypoint.sh", "docker"],
  // Documentación del kit (deploy/ → raíz del kit, nombres finales)
  ["deploy/LEEME.md", ""],
  ["deploy/INSTALAR.md", ""],
  ["deploy/ACTUALIZAR.md", ""],
  ["deploy/MYSQL.md", ""],
  ["deploy/env.ejemplo", ""],
  // Manifiestos de dependencias y configuración de build
  ["package.json", ""],
  ["bun.lock", ""],
  ["tsconfig.json", ""],
  ["next.config.ts", ""],
  ["postcss.config.mjs", ""],
  ["components.json", ""],
  // Esquemas duales (SQLite + MariaDB)
  ["prisma/schema.prisma", "prisma"],
  ["prisma/schema.mariadb.prisma", "prisma"],
  // Fuente completa de la aplicación (la imagen la compila)
  ["src", "src"],
  // Scripts de operación del despliegue (init dual + migrador + seed runner)
  ["scripts/docker-init.ts", "scripts"],
  ["scripts/db-manager.ts", "scripts"],
  ["scripts/reseed.ts", "scripts"],
  // Semilla
  ["db/seed.ts", "db"],
  // (v4.5.1) Documentación integrada del sistema de ayuda — viaja en la
  // imagen (Dockerfile: COPY docs ./docs) y el registro la lee en caliente
  ["docs", "docs"],
  // Mini-servicios (chat con su proyecto propio; correo sin dependencias)
  ["mini-services/chat-service/index.ts", "mini-services/chat-service"],
  ["mini-services/chat-service/package.json", "mini-services/chat-service"],
  ["mini-services/chat-service/bun.lock", "mini-services/chat-service"],
  ["mini-services/chat-service/README.md", "mini-services/chat-service"],
  ["mini-services/chat-service/lib", "mini-services/chat-service/lib"],
  ["mini-services/chat-service/scripts/generate.ts", "mini-services/chat-service/scripts"],
  ["mini-services/email-gateway/index.ts", "mini-services/email-gateway"],
  ["mini-services/email-gateway/package.json", "mini-services/email-gateway"],
  // (v4.8, RF-168) IdP OIDC de demostración: mini-servicio sin dependencias
  // para verificar el flujo SSO+PKCE completo sin IdP externo.
  ["mini-services/oidc-mock/index.ts", "mini-services/oidc-mock"],
  ["mini-services/oidc-mock/package.json", "mini-services/oidc-mock"],
  ["mini-services/oidc-mock/README.md", "mini-services/oidc-mock"],
  // (v4.8, RF-169) Generador del PDF nativo del manual (playwright-core).
  ["scripts/make-manual-pdf.mjs", "scripts"],
  // Estáticos públicos
  ["public", "public"],
];

// Archivos que JAMÁS deben entrar al kit aunque el manifiesto se relaje.
const DENYLIST: RegExp[] = [
  /(^|\/)node_modules(\/|$)/,
  /(^|\/)generated(\/|$)/,
  /(^|\/)\.next(\/|$)/,
  /(^|\/)custom\.db(-shm|-wal|-journal)?$/,
  /(^|\/)test-[^/]*\.(ts|mjs|tsx)$/,
  /(^|\/)generated\.[^/]*\.prisma$/,
];

// Archivos cuya ausencia hace el kit inservible (fail-fast antes de empaquetar).
const CRITICAL: string[] = [
  "Dockerfile",
  "docker-compose.yml",
  "docker-compose.mysql.yml",
  "docker-compose.host-net.yml",
  ".dockerignore",
  "docker/Caddyfile",
  "docker/entrypoint.sh",
  "LEEME.md",
  "INSTALAR.md",
  "ACTUALIZAR.md",
  "MYSQL.md",
  "env.ejemplo",
  "package.json",
  "bun.lock",
  "tsconfig.json",
  "next.config.ts",
  "postcss.config.mjs",
  "components.json",
  "prisma/schema.prisma",
  "prisma/schema.mariadb.prisma",
  "src/lib/db.ts",
  "src/lib/nexoti/db-provider.ts",
  "src/lib/nexoti/demo-seed.ts",
  "src/lib/nexoti/seed.ts",
  "src/lib/nexoti/root-admin.ts",
  // v4.4.2: RBAC + auto-registro + portal rediseñado · v4.4.3: velocidad multi-proveedor
  // v4.4.4: fix chat Docker (paths) + recuperación de clave + deep-link de ticket
  // v4.4.5: adjuntos del chat (upload) + sonido/notificaciones + burbuja + KPIs clicables
  "src/lib/nexoti/auth.ts",
  "src/lib/nexoti/paths.ts",
  "src/lib/nexoti/register-guard.ts",
  "src/lib/nexoti/chat-notify.ts",
  "src/lib/nexoti/audit.ts",
  "src/app/api/chat/upload/route.ts",
  "src/app/api/chat/_lib.ts",
  "src/components/nexoti/chat/floating-chat.tsx",
  "src/components/nexoti/chat/composer.tsx",
  "src/components/nexoti/chat/chat-thread.tsx",
  "src/components/nexoti/kpi-card.tsx",
  "src/components/nexoti/views/suppliers-view.tsx",
  "src/app/api/auth/register/route.ts",
  "src/app/api/auth/captcha/route.ts",
  "src/app/api/auth/verify-email/route.ts",
  "src/app/api/auth/forgot-password/route.ts",
  "src/app/api/auth/reset-password/route.ts",
  "src/components/nexoti/forgot-password-dialog.tsx",
  "src/components/nexoti/reset-password-screen.tsx",
  "src/components/nexoti/login-screen.tsx",
  "src/components/nexoti/markdown-editor.tsx",
  "src/app/api/portal/my/tickets/route.ts",
  "src/components/nexoti/portal/portal-view.tsx",
  "src/components/nexoti/portal/portal-auth-dialog.tsx",
  "src/components/nexoti/portal/portal-my-tickets.tsx",
  "src/app/page.tsx",
  // v4.5.1: sistema de ayuda y documentación integrada (registro + APIs + UI)
  "docs/ayuda/_data/mapa-funcional.json",
  "docs/ayuda/_data/glosario.json",
  "src/lib/nexoti/help/registry.ts",
  "src/lib/nexoti/help/frontmatter.ts",
  "src/lib/nexoti/help-store.ts",
  "src/app/api/help/docs/route.ts",
  "src/app/api/help/admin/overview/route.ts",
  "src/components/nexoti/views/help-view.tsx",
  "src/components/nexoti/help/doc-viewer.tsx",
  "src/components/nexoti/help/contextual-help.tsx",
  "src/components/nexoti/admin-documentacion.tsx",
  "src/app/api/diagnostics/internet/route.ts",
  "src/components/nexoti/diagnostics/internet-test.tsx",
  "src/components/nexoti/diagnostics/speed-test.tsx",
  "fix-docker-dns.sh",
  "db/seed.ts",
  "scripts/docker-init.ts",
  "scripts/db-manager.ts",
  "scripts/reseed.ts",
  "mini-services/chat-service/index.ts",
  "mini-services/chat-service/package.json",
  "mini-services/chat-service/bun.lock",
  "mini-services/chat-service/lib/db.ts",
  "mini-services/chat-service/scripts/generate.ts",
  "mini-services/email-gateway/index.ts",
  "mini-services/email-gateway/package.json",
  "public/logo.svg",
  // v4.6.0: automatización e integración (RF-134..142) — motor, API pública,
  // webhooks, lote/macros, trabajos programados y sus UIs
  "src/lib/nexoti/automation/engine.ts",
  "src/lib/nexoti/automation/types.ts",
  "src/lib/nexoti/automation/roundrobin.ts",
  "src/lib/nexoti/webhooks.ts",
  "src/lib/nexoti/api-auth.ts",
  "src/lib/nexoti/jobs.ts",
  "src/lib/nexoti/reportes.ts",
  "src/lib/nexoti/bulk-server.ts",
  "src/app/api/v1/tickets/route.ts",
  "src/app/api/v1/dashboard/route.ts",
  "src/app/api/tokens/route.ts",
  "src/app/api/jobs/run/route.ts",
  "src/app/api/automatizacion/route.ts",
  "src/app/api/webhooks/route.ts",
  "src/app/api/macros/route.ts",
  "src/app/api/tickets/bulk/route.ts",
  "src/app/api/recurrencias/route.ts",
  "src/app/api/reportes-programados/route.ts",
  "src/components/nexoti/admin-automatizacion.tsx",
  "src/components/nexoti/admin-webhooks.tsx",
  "src/components/nexoti/admin-tokens.tsx",
  "src/components/nexoti/admin-macros.tsx",
  "src/components/nexoti/admin-reportes.tsx",
  "src/components/nexoti/admin-doc-editor.tsx",
  "src/components/nexoti/bulk-actions-bar.tsx",
  "docs/ayuda/guias/automatizacion.md",
  // v4.8.0: ITSM avanzado, confianza dura y facturación (RF-159..169)
  "src/lib/nexoti/sso-state.ts",
  "src/components/nexoti/two-fa-pending-gate.tsx",
  "src/components/nexoti/ticket-advanced.tsx",
  "src/app/api/auth/2fa/admin-reset/route.ts",
  "src/app/api/auth/sso/authorize/route.ts",
  "src/app/api/tickets/[id]/time/route.ts",
  "src/app/api/tickets/[id]/approvals/route.ts",
  "src/app/api/tickets/[id]/pauses/route.ts",
  "src/app/api/help/feedback/route.ts",
  "src/app/api/admin/api-usage/informe/route.ts",
  "mini-services/oidc-mock/index.ts",
  "mini-services/oidc-mock/package.json",
  "scripts/make-manual-pdf.mjs",
];

/** true si la ruta relativa (con /) está prohibida para el kit. */
function denied(relPath: string): boolean {
  return DENYLIST.some((re) => re.test(relPath));
}

/** Copia recursiva con filtro (portátil: sin depender de fs.cpSync.filter). */
function copyTree(src: string, dest: string, relBase: string): number {
  let count = 0;
  const entries = readdirSync(src, { withFileTypes: true });
  mkdirSync(dest, { recursive: true });
  for (const entry of entries) {
    const rel = relBase ? `${relBase}/${entry.name}` : entry.name;
    if (denied(rel)) continue;
    const from = path.join(src, entry.name);
    const to = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      count += copyTree(from, to, rel);
    } else if (entry.isFile()) {
      copyFileSync(from, to);
      count += 1;
    }
  }
  return count;
}

// ---------- 1) Validación de fuentes ----------------------------------------
const missing: string[] = [];
for (const [srcRel] of MANIFEST) {
  if (!existsSync(path.join(ROOT, srcRel))) missing.push(srcRel);
}
if (missing.length > 0) {
  console.error("✘ Faltan fuentes del kit (manifiesto roto):");
  for (const m of missing) console.error(`    - ${m}`);
  process.exit(1);
}

// ---------- 2) Staging limpio -----------------------------------------------
rmSync(STAGING, { recursive: true, force: true });
mkdirSync(STAGING, { recursive: true });

let files = 0;
for (const [srcRel, destDir] of MANIFEST) {
  const from = path.join(ROOT, srcRel);
  const dest = destDir ? path.join(STAGING, destDir) : STAGING;
  mkdirSync(dest, { recursive: true });
  if (statSync(from).isDirectory()) {
    // destDir ya es la ruta final del árbol dentro del kit (p. ej. "src" →
    // STAGING/src): se copia el CONTENIDO del directorio tal cual ahí.
    files += copyTree(from, dest, path.basename(srcRel));
  } else {
    const target = path.join(dest, path.basename(srcRel));
    copyFileSync(from, target);
    // entrypoint.sh y fix-docker-dns.sh conservan el bit de ejecución en el ZIP
    if (srcRel === "docker/entrypoint.sh" || srcRel === "scripts/fix-docker-dns.sh") chmodSync(target, 0o755);
    files += 1;
  }
}

// ---------- 3) Verificación de críticos --------------------------------------
const absent: string[] = [];
for (const rel of CRITICAL) {
  if (!existsSync(path.join(STAGING, rel))) absent.push(rel);
}
if (absent.length > 0) {
  console.error("✘ El kit quedó incompleto (faltan archivos críticos):");
  for (const a of absent) console.error(`    - ${a}`);
  process.exit(1);
}

// ---------- 4) Nota de versión reproducible ----------------------------------
// build-info.txt registra con qué fuentes se empaquetó (verificable con
// sha256sum contra el repositorio de origen).
const hash = createHash("sha256")
  .update(readFileSync(path.join(ROOT, "bun.lock")))
  .digest("hex");
writeFileSync(
  path.join(STAGING, "build-info.txt"),
  [
    `Nexo TI kit de despliegue v${VERSION}`,
    `Fecha de empaquetado : ${new Date().toISOString()}`,
    `Origen               : fuentes del repositorio (rama en curso)`,
    `sha256(bun.lock)     : ${hash}`,
    `Contenido            : ${files} archivos`,
    ``,
    `Este paquete contiene únicamente lo necesario para desplegar con Docker`,
    `Compose (LEEME.md). No incluye datos, secretos ni entorno de desarrollo.`,
  ].join("\n"),
);

// ---------- 5) Empaquetado ----------------------------------------------------
mkdirSync(path.dirname(ZIP_PATH), { recursive: true });
rmSync(ZIP_PATH, { force: true });
const zip = spawnSync("zip", ["-r", "-X", "-q", ZIP_PATH, KIT_NAME], {
  cwd: STAGING_ROOT,
  stdio: ["ignore", "pipe", "inherit"],
});
if (zip.status !== 0 && zip.status !== null) {
  console.error(`✘ zip terminó con código ${zip.status}`);
  process.exit(2);
}

// ---------- 6) Resumen ---------------------------------------------------------
const zipSize = statSync(ZIP_PATH).size;
const mb = (zipSize / 1024 / 1024).toFixed(2);
console.log(`✔ Kit de despliegue v${VERSION} creado`);
console.log(`  Archivo   : ${path.relative(ROOT, ZIP_PATH)}`);
console.log(`  Tamaño    : ${zipSize.toLocaleString("es-GT")} B (${mb} MiB)`);
console.log(`  Archivos  : ${files + 1} (incl. build-info.txt)`);
console.log(`  Críticos  : ${CRITICAL.length}/${CRITICAL.length} verificados`);
console.log(`  Raíz ZIP  : ${KIT_NAME}/`);
