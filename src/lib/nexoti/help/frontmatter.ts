// Nexo TI — Parser/serializador minimal de frontmatter YAML (v4.5.1, RF-127)
// SIN dependencias externas: cubre exactamente el subconjunto del contrato
// .elianai-ai/contracts/v451-frontmatter.schema.json — líneas `clave: valor`
// donde valor puede ser:
//   · string simple            (titulo: Crear y responder tickets)
//   · string entrecomillado    (titulo: "Tickets: primeros pasos")
//   · array en línea           (roles: [admin, agente])
//   · fecha YYYY-MM-DD         (ultimaActualizacion: 2025-11-17)
// Objetos anidados y block scalars están FUERA de contrato: si un archivo no
// arranca con un bloque `---\n…\n---` se lanza un error con mensaje claro y
// el registry lo omite con un warning (nunca revienta el request).
// Este módulo es PURO (sin imports): lo comparten el registry del servidor y
// el gate de CI (scripts/help-gate.ts).

/** Orden de claves del contrato al re-serializar (cambio de estado). */
const ORDEN_CONTRATO: readonly string[] = [
  "id",
  "titulo",
  "categoria",
  "tipo",
  "modulosRelacionados",
  "roles",
  "versionIntroducida",
  "versionAplicable",
  "ultimaActualizacion",
  "estado",
  "resumen",
  "palabrasClave",
];

/** Caracteres que obligan a entrecomillar un escalar al serializar. */
const RE_QUOTE = /[:#\[\]{},"']|^\s|\s$/;

export interface FrontmatterResultado {
  meta: Record<string, unknown>;
  cuerpo: string;
}

/** Parte el interior de un array `[a, "b, c", 'd']` respetando comillas. */
function partirArray(interior: string): string[] {
  const partes: string[] = [];
  let actual = "";
  let comilla: string | null = null;
  for (const ch of interior) {
    if (comilla) {
      if (ch === comilla) comilla = null;
      else actual += ch;
    } else if (ch === '"' || ch === "'") {
      comilla = ch;
    } else if (ch === ",") {
      partes.push(actual.trim());
      actual = "";
    } else {
      actual += ch;
    }
  }
  partes.push(actual.trim());
  return partes.filter((p) => p !== "");
}

/** Interpreta el valor en crudo de una línea `clave: valor`. */
function parsearValor(crudo: string): unknown {
  const v = crudo.trim();
  if (v.startsWith("[") && v.endsWith("]")) {
    return partirArray(v.slice(1, -1));
  }
  if ((v.startsWith('"') && v.endsWith('"') && v.length >= 2) ||
      (v.startsWith("'") && v.endsWith("'") && v.length >= 2)) {
    return v.slice(1, -1);
  }
  // String simple o fecha YYYY-MM-DD: se mantiene como string (así lo consume
  // el contrato HelpDocMeta) — sin coerción a Date para round-trip estable.
  return v;
}

/**
 * Separa y parsea el bloque frontmatter `---\n…\n---` del cuerpo markdown.
 * Lanza Error descriptivo si el archivo no abre con un bloque válido.
 */
export function parseFrontmatter(contenido: string): FrontmatterResultado {
  const texto = contenido.replace(/^\uFEFF/, ""); // tolera BOM
  const match = texto.match(/^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/);
  if (!match) {
    throw new Error("frontmatter inválido: se esperaba un bloque '---\\n…\\n---' al inicio del archivo");
  }
  const meta: Record<string, unknown> = {};
  for (const linea of match[1].split(/\r?\n/)) {
    const recortada = linea.trim();
    if (!recortada || recortada.startsWith("#")) continue; // línea vacía o comentario
    const i = recortada.indexOf(":");
    if (i <= 0) continue; // sin clave o sin separador: se ignora (fuera de contrato)
    const clave = recortada.slice(0, i).trim();
    meta[clave] = parsearValor(recortada.slice(i + 1));
  }
  return { meta, cuerpo: texto.slice(match[0].length) };
}

/** Serializa un valor escalar/array a su forma YAML de una línea. */
function serializarValor(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map((el) => serializarValor(el)).join(", ")}]`;
  if (v === null || v === undefined) return '""';
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  const s = String(v);
  if (RE_QUOTE.test(s) || s === "") {
    return `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
  }
  return s;
}

/**
 * Regenera el bloque frontmatter COMPLETO (delimitadores incluidos, con salto
 * de línea final) preservando el orden de claves del contrato primero y el
 * orden de inserción para cualquier clave extra. `parseFrontmatter(x)` →
 * `serializarFrontmatter(meta) + cuerpo` reproduce el archivo de forma estable.
 */
export function serializarFrontmatter(meta: Record<string, unknown>): string {
  const claves = [
    ...ORDEN_CONTRATO.filter((c) => c in meta),
    ...Object.keys(meta).filter((c) => !ORDEN_CONTRATO.includes(c)),
  ];
  const lineas = claves.map((clave) => `${clave}: ${serializarValor(meta[clave])}`);
  return `---\n${lineas.join("\n")}\n---\n`;
}
