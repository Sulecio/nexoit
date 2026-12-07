#!/usr/bin/env node
/**
 * T2010 · make-manual-pdf.mjs — PDF nativo del manual de usuario (RF-169).
 *
 * Genera `download/NEXOTI-MANUAL-USUARIO.pdf` a partir del HTML autocontenido
 * `download/NEXOTI-MANUAL-USUARIO.html` usando Chromium (print-to-pdf de Skia,
 * no rasterizado) con:
 *   - Portada editorial a sangre completa (margin 0 en :first) y SIN cabecera/pie.
 *   - Páginas interiores con cabecera ("Nexo TI — Manual del usuario · Elianai
 *     Systems") y pie ("Plataforma integral de gestión de TI · Página X de Y").
 *
 * ESTRATEGIA (plan B verificado empíricamente):
 *   Chromium dibuja las plantillas de cabecera/pie en TODAS las páginas,
 *   incluida la primera aunque `@page :first { margin: 0 }` la deje a sangre.
 *   Para que la portada quede limpia se hacen DOS pasadas de impresión sobre
 *   el mismo HTML y se fusionan con pdf-lib:
 *     Pasada A → solo la portada (se oculta el resto del body), sin
 *                displayHeaderFooter, márgenes 0 → 1 página prístina.
 *     Pasada B → documento completo con cabecera/pie (su página 1, que es la
 *                portada con cabecera/pie, se DESCARTA).
 *     Fusión   → página 1 de A + páginas 2..N de B. La numeración queda
 *                físicamente exacta: la página 2 del PDF final dice
 *                "Página 2 de N" (la portada es muda, como en un libro).
 *
 * INTERACCIÓN @page vs page.pdf({ margin }) (medida con Chromium 143):
 *   - Los `@page` del documento (incluidos los inyectados aquí con
 *     `!important`) controlan el layout del CONTENIDO y pisan tanto los
 *     `@page` del propio HTML como los márgenes pasados a page.pdf().
 *   - Los márgenes de page.pdf() solo delimitan las franjas donde se dibujan
 *     cabecera (texto a ~5–7 mm del borde superior) y pie (~289–291 mm).
 *   Por eso ambos conjuntos usan los mismos valores (16/12/18/12 mm):
 *   coherencia total pase lo que pase, y franja suficiente para no pisar
 *   contenido (contenido superior a 16 mm; inferior termina a 279 mm).
 *
 * Uso:
 *   bun scripts/make-manual-pdf.mjs [--input <html>] [--output <pdf>]
 *   node scripts/make-manual-pdf.mjs [--input <html>] [--output <pdf>]
 *
 * Requisitos: playwright-core y pdf-lib (devDependencies), y un Chromium
 * (binario del caché de Playwright o el que indique $PLAYWRIGHT_CHROME).
 * Es repetible: sin estado, sobreescribe la salida; tras actualizar el HTML
 * basta re-ejecutar. NO modifica el HTML de entrada.
 */

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { PDFDocument } from "pdf-lib";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

// ---------------------------------------------------------------------------
// Argumentos
// ---------------------------------------------------------------------------
function usage() {
  console.log(
    "Uso: bun scripts/make-manual-pdf.mjs [--input <manual.html>] [--output <manual.pdf>]\n" +
      "  --input   HTML fuente (por defecto download/NEXOTI-MANUAL-USUARIO.html)\n" +
      "  --output  PDF destino (por defecto download/NEXOTI-MANUAL-USUARIO.pdf)"
  );
}

function parseArgs(argv) {
  const out = { input: null, output: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--input" && argv[i + 1]) out.input = argv[++i];
    else if (a === "--output" && argv[i + 1]) out.output = argv[++i];
    else if (a === "--help" || a === "-h") {
      usage();
      process.exit(0);
    } else {
      console.error(`✖ Argumento no reconocido o incompleto: ${a}`);
      usage();
      process.exit(1);
    }
  }
  return out;
}

const args = parseArgs(process.argv.slice(2));
const MANUAL_HTML = path.resolve(args.input ?? path.join(ROOT, "download", "NEXOTI-MANUAL-USUARIO.html"));
const PDF_OUT = path.resolve(args.output ?? path.join(ROOT, "download", "NEXOTI-MANUAL-USUARIO.pdf"));

// ---------------------------------------------------------------------------
// Configuración de impresión
// ---------------------------------------------------------------------------

/** Rutas candidatas al binario de Chromium (la primera que exista gana). */
const CHROME_CANDIDATES = [
  process.env.PLAYWRIGHT_CHROME, // override explícito
  "/home/z/.cache/ms-playwright/chromium-1200/chrome-linux64/chrome", // caché del sandbox
].filter(Boolean);

/**
 * CSS de refuerzo que se inyecta ANTES de imprimir (page.addStyleTag).
 * Los `!important` pisan los @page del propio HTML SOLO dentro de este
 * pipeline (el archivo fuente no se toca). Verificado con Chromium 143:
 * estos @page controlan el layout del contenido; los margenes de page.pdf()
 * solo reservan las franjas de cabecera/pie.
 */
const PAGE_REINFORCE_CSS = `
  @page :first { margin: 0 !important; }              /* portada a sangre completa */
  @page { margin: 16mm 12mm 18mm 12mm !important; }  /* interior: hueco para cabecera (16) y pie (18) */
`;

/** Extra solo para la pasada A: imprimir únicamente la portada, 1 página exacta. */
const COVER_ONLY_CSS = `
  body > *:not(.portada) { display: none !important; } /* el resto del manual no se imprime */
  .portada { page-break-after: auto !important; }      /* evita una página en blanco final */
`;

/** Márgenes de page.pdf(): franjas para cabecera/pie (coinciden con el @page interior). */
const PDF_MARGIN = { top: "16mm", bottom: "18mm", left: "12mm", right: "12mm" };

const HEADER_TEMPLATE =
  '<div style="width:100%; font-size:7.5px; color:#6b7280; padding:0 12mm; display:flex; justify-content:space-between;">' +
  '<span>Nexo TI — Manual del usuario</span><span style="color:#9ca3af;">Elianai Systems</span></div>';

const FOOTER_TEMPLATE =
  '<div style="width:100%; font-size:8px; color:#6b7280; padding:0 12mm; display:flex; justify-content:space-between;">' +
  '<span>Plataforma integral de gestión de TI</span>' +
  '<span>Página <span class="pageNumber"></span> de <span class="totalPages"></span></span></div>';

// ---------------------------------------------------------------------------
// Utilidades
// ---------------------------------------------------------------------------

function humanSize(bytes) {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

async function resolveChrome() {
  for (const c of CHROME_CANDIDATES) {
    if (existsSync(c)) return c;
  }
  // Fallback: si playwright-core trae navegador propio (playwright-core NO
  // descarga navegadores por sí solo, pero el entorno podría tener uno).
  try {
    const p = chromium.executablePath();
    if (p && existsSync(p)) return p;
  } catch {
    /* sin navegador empaquetado */
  }
  throw new Error(
    "No se encontró un binario de Chromium.\n" +
      `  Rutas probadas: ${CHROME_CANDIDATES.join(", ")}\n` +
      "  Solución: instala Chromium (p.ej. `bunx playwright install chromium`) o apunta la variable\n" +
      "  de entorno PLAYWRIGHT_CHROME al ejecutable de Chrome/Chromium existente."
  );
}

/** Abre el HTML y espera fuentes, imágenes y red quieta. Devuelve la Page lista. */
async function openManual(browser, fileUrl) {
  const page = await browser.newPage();
  await page.goto(fileUrl, { waitUntil: "networkidle" });
  await page.evaluate(() => document.fonts.ready);
  // Las figuras van embebidas en base64: espera a que todas estén decodificadas
  // antes de imprimir (best-effort: si algo tarda más de 30 s, se continúa).
  await page
    .waitForFunction(() => Array.from(document.images).every((img) => img.complete), { timeout: 30000 })
    .catch(() => {});
  return page;
}

// ---------------------------------------------------------------------------
// Pasada A: portada prístina (sin cabecera/pie, a sangre)
// ---------------------------------------------------------------------------
async function printCover(browser, fileUrl, outPath) {
  const page = await openManual(browser, fileUrl);
  try {
    if (!(await page.$(".portada"))) {
      throw new Error("El HTML no contiene un elemento .portada directo del body (¿cambió la estructura del manual?).");
    }
    await page.addStyleTag({ content: PAGE_REINFORCE_CSS + COVER_ONLY_CSS });
    await page.pdf({
      path: outPath,
      preferCSSPageSize: true,
      printBackground: true,
      displayHeaderFooter: false,
      margin: { top: "0", bottom: "0", left: "0", right: "0" },
    });
  } finally {
    await page.close();
  }
}

// ---------------------------------------------------------------------------
// Pasada B: documento completo con cabecera y pie
// ---------------------------------------------------------------------------
async function printBody(browser, fileUrl, outPath) {
  const page = await openManual(browser, fileUrl);
  try {
    await page.addStyleTag({ content: PAGE_REINFORCE_CSS });
    await page.pdf({
      path: outPath,
      preferCSSPageSize: true,
      printBackground: true,
      displayHeaderFooter: true,
      headerTemplate: HEADER_TEMPLATE,
      footerTemplate: FOOTER_TEMPLATE,
      margin: PDF_MARGIN,
    });
  } finally {
    await page.close();
  }
}

// ---------------------------------------------------------------------------
// Fusión: página 1 de la portada + páginas 2..N del cuerpo (pdf-lib)
// ---------------------------------------------------------------------------
async function mergePdfs(coverPath, bodyPath, outPath) {
  const cover = await PDFDocument.load(readFileSync(coverPath));
  const body = await PDFDocument.load(readFileSync(bodyPath));
  if (cover.getPageCount() < 1) {
    throw new Error("La pasada de portada no produjo páginas (PDF vacío).");
  }
  if (cover.getPageCount() > 1) {
    console.warn(`⚠ La pasada de portada produjo ${cover.getPageCount()} páginas; se toma solo la primera.`);
  }
  if (body.getPageCount() < 2) {
    throw new Error(`La pasada del cuerpo produjo ${body.getPageCount()} página(s); se esperaban ≥ 2 (portada + contenido).`);
  }

  const merged = await PDFDocument.create();
  const [coverPage] = await merged.copyPages(cover, [0]);
  merged.addPage(coverPage);
  const bodyIndexes = [];
  for (let i = 1; i < body.getPageCount(); i++) bodyIndexes.push(i); // 0 = portada con cabecera/pie → se descarta
  const bodyPages = await merged.copyPages(body, bodyIndexes);
  for (const p of bodyPages) merged.addPage(p);

  // Metadatos editoriales del documento final.
  merged.setTitle("NEXOTI — Manual del usuario v4.9.0");
  merged.setAuthor("Elianai Systems");
  merged.setSubject("Plataforma integral de gestión de TI — manual de usuario final");
  merged.setProducer("NEXOTI make-manual-pdf (Chromium print-to-pdf + pdf-lib)");
  merged.setCreator("scripts/make-manual-pdf.mjs");

  const bytes = await merged.save();
  mkdirSync(path.dirname(outPath), { recursive: true });
  writeFileSync(outPath, bytes);
  return merged.getPageCount();
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------
async function main() {
  const t0 = performance.now();

  if (!existsSync(MANUAL_HTML)) {
    throw new Error(`No existe el HTML del manual: ${MANUAL_HTML} (usa --input <ruta>).`);
  }

  const chromePath = await resolveChrome();
  const fileUrl = "file://" + MANUAL_HTML;

  const tmp = mkdtempSync(path.join(tmpdir(), "nexoti-manual-"));
  const coverPdf = path.join(tmp, "cover.pdf");
  const bodyPdf = path.join(tmp, "body.pdf");

  console.log(` Manual     : ${MANUAL_HTML}`);
  console.log(` Salida     : ${PDF_OUT}`);
  console.log(` Chromium   : ${chromePath}`);

  let browser;
  try {
    browser = await chromium.launch({
      executablePath: chromePath,
      args: ["--no-sandbox", "--disable-gpu", "--font-render-hinting=none"],
    });

    console.log("[1/3] Imprimiendo portada (a sangre, sin cabecera/pie)…");
    await printCover(browser, fileUrl, coverPdf);

    console.log("[2/3] Imprimiendo documento completo con cabecera y numeración…");
    await printBody(browser, fileUrl, bodyPdf);

    console.log("[3/3] Fusionando portada + cuerpo…");
    const pages = await mergePdfs(coverPdf, bodyPdf, PDF_OUT);

    const elapsed = ((performance.now() - t0) / 1000).toFixed(1);
    const size = humanSize(statSync(PDF_OUT).size);
    console.log(`✔ PDF generado: ${pages} páginas · ${size} · ${elapsed}s`);
  } finally {
    if (browser) await browser.close().catch(() => {});
    rmSync(tmp, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(`✖ Error generando el PDF del manual: ${err?.message ?? err}`);
  if (err?.stack && process.env.DEBUG) console.error(err.stack);
  process.exit(1);
});
