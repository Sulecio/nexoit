#!/usr/bin/env node
/**
 * T3007 · embed-manual-images.mjs — embebe las capturas del manual en el HTML (RF-171).
 *
 * Lee `download/NEXOTI-MANUAL-USUARIO.html` y reemplaza cada marcador
 *
 *   <!--FIG:{archivo.png}:{Figura N · caption}-->
 *
 * por una figura autocontenida con la imagen en base64:
 *
 *   <figure class="figura">
 *     <img src="data:image/png;base64,{b64}" alt="{caption sin «Figura N ·»}">
 *     <figcaption>{caption}</figcaption>
 *   </figure>
 *
 * El PNG se lee de `download/manual-capturas/{archivo}` y se codifica en base64
 * (única transformación; el caption se inserta tal cual). El HTML se reescribe
 * in-place: tras ejecutarlo, el manual HTML ya no depende de archivos externos
 * y el PDF (scripts/make-manual-pdf.mjs) hereda las imágenes automáticamente.
 *
 * Si un marcador referencia un archivo inexistente, falla con la lista completa
 * y NO toca el HTML de entrada.
 *
 * Uso:
 *   node scripts/embed-manual-images.mjs [--input <html>] [--dir <capturas>]
 *   bun scripts/embed-manual-images.mjs
 */

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

function parseArgs(argv) {
  const out = { input: null, dir: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--input" && argv[i + 1]) out.input = argv[++i];
    else if (a === "--dir" && argv[i + 1]) out.dir = argv[++i];
    else {
      console.error(`✖ Argumento no reconocido o incompleto: ${a}`);
      console.error("Uso: node scripts/embed-manual-images.mjs [--input <html>] [--dir <capturas>]");
      process.exit(1);
    }
  }
  return out;
}

const args = parseArgs(process.argv.slice(2));
const MANUAL_HTML = path.resolve(args.input ?? path.join(ROOT, "download", "NEXOTI-MANUAL-USUARIO.html"));
const CAPTURAS_DIR = path.resolve(args.dir ?? path.join(ROOT, "download", "manual-capturas"));

if (!existsSync(MANUAL_HTML)) {
  console.error(`✖ No existe el HTML del manual: ${MANUAL_HTML}`);
  process.exit(1);
}
if (!existsSync(CAPTURAS_DIR)) {
  console.error(`✖ No existe el directorio de capturas: ${CAPTURAS_DIR}`);
  process.exit(1);
}

const html = readFileSync(MANUAL_HTML, "utf8");

// <!--FIG:archivo.png:caption-->  (el archivo no puede contener ':'; el caption
// es todo lo que sigue hasta el cierre del comentario).
const FIG_MARKER = /<!--FIG:([^:\n]+):([\s\S]*?)-->/g;

const markers = [...html.matchAll(FIG_MARKER)];
if (markers.length === 0) {
  console.log("No se encontraron marcadores <!--FIG:…--> (¿ya estaban embebidas?). Nada que hacer.");
  process.exit(0);
}

// Validación previa: todos los archivos referenciados deben existir.
const missing = [...new Set(markers.map((m) => m[1].trim()))].filter(
  (file) => !existsSync(path.join(CAPTURAS_DIR, file))
);
if (missing.length > 0) {
  console.error(`✖ ${missing.length} marcador(es) referencian capturas inexistentes en ${CAPTURAS_DIR}:`);
  for (const file of missing) console.error(`   - ${file}`);
  process.exit(1);
}

let inserted = 0;
const result = html.replace(FIG_MARKER, (_full, file, caption) => {
  const fileName = file.trim();
  const captionText = caption.trim();
  const b64 = readFileSync(path.join(CAPTURAS_DIR, fileName)).toString("base64");
  const alt = captionText.replace(/^Figura \d+\s*·\s*/, ""); // caption sin «Figura N ·»
  inserted++;
  return (
    `<figure class="figura">` +
    `<img src="data:image/png;base64,${b64}" alt="${alt}">` +
    `<figcaption>${captionText}</figcaption>` +
    `</figure>`
  );
});

if (/<!--FIG:/.test(result)) {
  console.error("✖ Quedaron marcadores FIG sin reemplazar (formato inesperado). No se escribió nada.");
  process.exit(1);
}

writeFileSync(MANUAL_HTML, result, "utf8");
console.log(`✔ ${inserted} figura(s) embebida(s) en ${MANUAL_HTML}`);
console.log(`  Capturas leídas de: ${CAPTURAS_DIR}`);
