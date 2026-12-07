// Nexo TI — Gates del sistema de ayuda integrada (v4.5.1, gates G-E1/G-E3)
// Script plano SIN framework de tests NI ajv. Ejecutar desde la raíz:
//   bun scripts/help-gate.ts mapa|docs|todo
//   · mapa → G-E1: valida docs/ayuda/_data/mapa-funcional.json contra el
//     contrato .elianai-ai/contracts/v451-mapafuncional.schema.json
//     (validación MANUAL equivalente: required, tipos, enums de roles,
//     patrones de id, minItems ≥18 módulos y ≥3 funcionalidades/módulo).
//   · docs → G-E3: valida TODOS los .md de docs/ayuda/{modulos,guias} contra
//     .elianai-ai/contracts/v451-frontmatter.schema.json (mismo rigor manual:
//     campos requeridos, enums tipo/estado/categoria, patrones de id/versión/
//     fecha, roles ≥1), ids únicos y cobertura módulo→doc modulo.<id>.
//   · todo → ambos.
// Imprime PASS/FAIL por aserción (ANSI verde/rojo) + resumen. Exit 0 si todo
// PASS, 1 si algún FAIL. La ausencia de insumos (T701/T703 en paralelo) es un
// FAIL claro y accionable, nunca un crash.

import fs from "node:fs";
import path from "node:path";
import { parseFrontmatter } from "../src/lib/nexoti/help/frontmatter";

// Raíz del repo: cwd (requisito de ejecución, como db-manager.ts) con
// respaldo en la ubicación del propio script si se invoca desde otra parte.
// (import.meta.url en lugar de import.meta.dir: el primero es estándar y no
// marca error en tsc — el script corre igual bajo bun.)
const RAIZ = fs.existsSync(path.join(process.cwd(), "package.json"))
  ? process.cwd()
  : path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");

const DIR_AYUDA = path.join(RAIZ, "docs", "ayuda");
const DIR_MODULOS = path.join(DIR_AYUDA, "modulos");
const DIR_GUIAS = path.join(DIR_AYUDA, "guias");
const MAPA_FILE = path.join(DIR_AYUDA, "_data", "mapa-funcional.json");

// ---- Constantes de los contratos v4.5.1 ----
const ROLES_VALIDOS = new Set(["admin", "agente", "solicitante", "portal"]);
// (T703) Sincronizado con el contrato v451-frontmatter.schema.json: T700b
// (bbded9b) añadió "Productividad" al enum de categoria después de que T702
// escribiera este set — sin esta línea, los docs de los módulos del grupo
// Productividad (preferencias, chat-flotante, atajos) fallaban el gate pese
// a cumplir el contrato.
const CATEGORIAS_VALIDAS = new Set([
  "Operación", "Recursos", "Gestión", "Sistema", "Acceso", "Portal", "Guías",
  "Productividad",
]);
const ESTADOS_VALIDOS = new Set(["borrador", "publicado", "desactualizado"]);
const RE_ID_MODULO = /^[a-z0-9-]+$/;
const RE_ID_FUNCIONALIDAD = /^[a-z0-9-]+\.[a-z0-9-]+$/;
const RE_ID_DOC = /^(modulo|guia|concepto)\.[a-z0-9-]+$/;
const RE_VERSION = /^\d+\.\d+(\.\d+)?$/;
const RE_FECHA = /^\d{4}-\d{2}-\d{2}$/;

// ---- Salida con color ANSI (verde/rojo/amarillo) ----
const VERDE = "\x1b[32m";
const ROJO = "\x1b[31m";
const AMARILLO = "\x1b[33m";
const CIANO = "\x1b[36m";
const RESET = "\x1b[0m";

/** Colector de aserciones de un gate: PASS/FAIL por línea + resumen final. */
class Gate {
  private pasadas = 0;
  private fallidas = 0;
  private avisos = 0;
  private nombresFallidos: string[] = [];

  constructor(private readonly titulo: string) {}

  check(nombre: string, cond: boolean, detalle = ""): void {
    if (cond) {
      this.pasadas += 1;
      console.log(`  ${VERDE}PASS${RESET} ${nombre}`);
    } else {
      this.fallidas += 1;
      this.nombresFallidos.push(nombre);
      console.log(`  ${ROJO}FAIL${RESET} ${nombre}${detalle ? ` — ${detalle}` : ""}`);
    }
  }

  warn(nombre: string, detalle = ""): void {
    this.avisos += 1;
    console.log(`  ${AMARILLO}WARN${RESET} ${nombre}${detalle ? ` — ${detalle}` : ""}`);
  }

  /** Imprime el resumen y devuelve true si el gate pasó (0 fallos). */
  resumen(): boolean {
    const total = this.pasadas + this.fallidas;
    console.log("");
    if (this.fallidas === 0) {
      console.log(
        `${VERDE}GATE ${this.titulo}: PASS${RESET} (${this.pasadas}/${total} aserciones` +
          `${this.avisos > 0 ? `, ${this.avisos} avisos` : ""})`,
      );
    } else {
      console.log(
        `${ROJO}GATE ${this.titulo}: FAIL${RESET} (${this.pasadas}/${total} aserciones, ${this.fallidas} fallidas):`,
      );
      for (const nombre of this.nombresFallidos) console.log(`  ${ROJO}✗${RESET} ${nombre}`);
    }
    return this.fallidas === 0;
  }
}

const esString = (v: unknown): v is string => typeof v === "string";
const esArray = Array.isArray;
const esBoolean = (v: unknown): v is boolean => typeof v === "boolean";
const comoObjeto = (v: unknown): Record<string, unknown> =>
  (v && typeof v === "object" && !Array.isArray(v) ? v : {}) as Record<string, unknown>;

// ============================ GATE G-E1: mapa ============================

/** Valida un módulo del mapa (aserciones agregadas con detalle de fallos). */
function validarModulo(g: Gate, modulo: unknown, indice: number): void {
  const m = comoObjeto(modulo);
  const id = esString(m.id) ? m.id : `#${indice}`;
  const scope = `módulo «${id}»`;

  const requeridos = [
    "id", "nombre", "grupo", "roles", "versionIntroducida", "resumen",
    "funcionalidades", "conceptosClave", "relacionados",
  ];
  const faltan = requeridos.filter((k) => !(k in m));
  g.check(
    `${scope}: campos requeridos`,
    faltan.length === 0,
    `faltan: ${faltan.join(", ")}`,
  );

  const extras = Object.keys(m).filter((k) => !requeridos.includes(k));
  g.check(
    `${scope}: sin propiedades adicionales`,
    extras.length === 0,
    `inesperadas: ${extras.join(", ")}`,
  );

  g.check(`${scope}: patrón de id ^[a-z0-9-]+$`, esString(m.id) && RE_ID_MODULO.test(m.id));
  g.check(
    `${scope}: tipos (nombre/grupo/versionIntroducida/resumen strings; roles/conceptosClave/relacionados arrays)`,
    esString(m.nombre) && esString(m.grupo) && esString(m.versionIntroducida) &&
      esString(m.resumen) && esArray(m.roles) && esArray(m.conceptosClave) && esArray(m.relacionados),
  );
  g.check(
    `${scope}: roles del enum (admin|agente|solicitante|portal)`,
    esArray(m.roles) && m.roles.every((r) => ROLES_VALIDOS.has(String(r))),
    `roles: ${JSON.stringify(m.roles)}`,
  );

  const funcionalidades = esArray(m.funcionalidades) ? m.funcionalidades : [];
  g.check(
    `${scope}: ≥3 funcionalidades (minItems)`,
    funcionalidades.length >= 3,
    `hay ${funcionalidades.length}`,
  );

  const errores: string[] = [];
  funcionalidades.forEach((f, j) => {
    const fn = comoObjeto(f);
    const fid = esString(fn.id) ? fn.id : `#${j}`;
    const requeridas = ["id", "nombre", "descripcion", "roles", "versionIntroducida", "requiereContexto"];
    const faltanF = requeridas.filter((k) => !(k in fn));
    if (faltanF.length > 0) errores.push(`${fid}: faltan ${faltanF.join("/")}`);
    const extrasF = Object.keys(fn).filter(
      (k) => !requeridas.includes(k) && k !== "documentadoEn" && k !== "fuente",
    );
    if (extrasF.length > 0) errores.push(`${fid}: propiedades adicionales ${extrasF.join("/")}`);
    if (!esString(fn.id) || !RE_ID_FUNCIONALIDAD.test(fn.id)) errores.push(`${fid}: patrón de id`);
    if (!esString(fn.nombre)) errores.push(`${fid}: nombre no es string`);
    if (!esString(fn.descripcion) || fn.descripcion.length < 15) {
      errores.push(`${fid}: descripción debe ser string ≥15 caracteres`);
    }
    if (!esArray(fn.roles) || !fn.roles.every((r) => ROLES_VALIDOS.has(String(r)))) {
      errores.push(`${fid}: roles fuera del enum`);
    }
    if (!esString(fn.versionIntroducida)) errores.push(`${fid}: versionIntroducida no es string`);
    if (!esBoolean(fn.requiereContexto)) errores.push(`${fid}: requiereContexto no es boolean`);
    if ("documentadoEn" in fn && fn.documentadoEn != null && !esString(fn.documentadoEn)) {
      errores.push(`${fid}: documentadoEn debe ser string|null`);
    }
    if ("fuente" in fn && fn.fuente !== undefined && !esString(fn.fuente)) {
      errores.push(`${fid}: fuente debe ser string`);
    }
  });
  g.check(
    `${scope}: funcionalidades válidas (required/patrones/descripción ≥15/enum/boolean)`,
    errores.length === 0,
    errores.length > 5
      ? `${errores.slice(0, 5).join("; ")} … (+${errores.length - 5})`
      : errores.join("; "),
  );
}

function gateMapa(): boolean {
  console.log(`\n${CIANO}== GATE G-E1: mapa funcional (docs/ayuda/_data/mapa-funcional.json) ==${RESET}`);
  const g = new Gate("G-E1 (mapa funcional)");

  if (!fs.existsSync(MAPA_FILE)) {
    g.check("mapa-funcional.json existe", false, "mapa-funcional.json aún no existe (T701)");
    return g.resumen();
  }
  g.check("mapa-funcional.json existe", true);

  let crudo: unknown;
  try {
    crudo = JSON.parse(fs.readFileSync(MAPA_FILE, "utf8"));
  } catch (e) {
    g.check(
      "mapa-funcional.json es JSON válido",
      false,
      e instanceof Error ? e.message : String(e),
    );
    return g.resumen();
  }
  g.check("mapa-funcional.json es JSON válido", true);

  const raiz = comoObjeto(crudo);
  const requeridosRaiz = ["version", "generado", "modulos"];
  const faltanRaiz = requeridosRaiz.filter((k) => !(k in raiz));
  g.check(
    "campos requeridos (version, generado, modulos)",
    faltanRaiz.length === 0,
    `faltan: ${faltanRaiz.join(", ")}`,
  );
  const extrasRaiz = Object.keys(raiz).filter((k) => !requeridosRaiz.includes(k));
  g.check(
    "sin propiedades adicionales en la raíz",
    extrasRaiz.length === 0,
    `inesperadas: ${extrasRaiz.join(", ")}`,
  );
  g.check("version es string", esString(raiz.version));
  g.check(
    "generado es fecha YYYY-MM-DD",
    esString(raiz.generado) && RE_FECHA.test(raiz.generado),
    `got ${JSON.stringify(raiz.generado)}`,
  );
  g.check("modulos es array", esArray(raiz.modulos));

  const modulos = esArray(raiz.modulos) ? raiz.modulos : [];
  g.check("mínimo 18 módulos (minItems)", modulos.length >= 18, `hay ${modulos.length}`);

  const ids = modulos
    .map((m) => comoObjeto(m).id)
    .filter((v): v is string => esString(v));
  const duplicados = ids.filter((id, i) => ids.indexOf(id) !== i);
  if (duplicados.length > 0) {
    g.warn("ids de módulo duplicados", [...new Set(duplicados)].join(", "));
  }

  modulos.forEach((m, i) => validarModulo(g, m, i));
  return g.resumen();
}

// ============================ GATE G-E3: docs ============================

/** Ids de módulo del mapa (para la cobertura); null si no se puede leer. */
function idsModulosDelMapa(): string[] | null {
  try {
    const raiz = comoObjeto(JSON.parse(fs.readFileSync(MAPA_FILE, "utf8")));
    if (!esArray(raiz.modulos)) return null;
    return raiz.modulos
      .map((m) => comoObjeto(m).id)
      .filter((v): v is string => esString(v));
  } catch {
    return null;
  }
}

function gateDocs(): boolean {
  console.log(`\n${CIANO}== GATE G-E3: documentos markdown (docs/ayuda/{modulos,guias}) ==${RESET}`);
  const g = new Gate("G-E3 (documentos)");

  const archivos: string[] = [];
  for (const dir of [DIR_MODULOS, DIR_GUIAS]) {
    if (!fs.existsSync(dir)) continue;
    for (const nombre of fs.readdirSync(dir)) {
      if (nombre.endsWith(".md")) archivos.push(path.join(dir, nombre));
    }
  }
  archivos.sort();

  if (archivos.length === 0) {
    g.check("existen documentos .md", false, "docs aún no existen (T703)");
    return g.resumen();
  }
  g.check(`existen documentos .md (${archivos.length} archivos)`, true);

  const ids: string[] = [];
  for (const archivo of archivos) {
    const rel = path.relative(RAIZ, archivo);

    let meta: Record<string, unknown>;
    try {
      meta = parseFrontmatter(fs.readFileSync(archivo, "utf8")).meta;
      g.check(`${rel}: frontmatter parseable`, true);
    } catch (e) {
      g.check(
        `${rel}: frontmatter parseable`,
        false,
        e instanceof Error ? e.message : String(e),
      );
      continue;
    }

    const id = esString(meta.id) ? meta.id : "";
    const scope = id || rel;
    ids.push(id);

    const requeridos = [
      "id", "titulo", "categoria", "tipo", "roles", "versionIntroducida",
      "versionAplicable", "ultimaActualizacion", "estado", "resumen", "palabrasClave",
    ];
    const faltan = requeridos.filter((k) => !(k in meta));
    g.check(
      `${scope}: campos requeridos`,
      faltan.length === 0,
      `faltan: ${faltan.join(", ")}`,
    );

    const extras = Object.keys(meta).filter(
      (k) => !requeridos.includes(k) && k !== "modulosRelacionados",
    );
    g.check(
      `${scope}: sin propiedades adicionales`,
      extras.length === 0,
      `inesperadas: ${extras.join(", ")}`,
    );

    g.check(
      `${scope}: enums (categoria/tipo/estado/roles)`,
      CATEGORIAS_VALIDAS.has(String(meta.categoria)) &&
        (meta.tipo === "usuario" || meta.tipo === "administracion") &&
        ESTADOS_VALIDOS.has(String(meta.estado)) &&
        esArray(meta.roles) && meta.roles.every((r) => ROLES_VALIDOS.has(String(r))),
      `categoria=${JSON.stringify(meta.categoria)} tipo=${JSON.stringify(meta.tipo)} ` +
        `estado=${JSON.stringify(meta.estado)} roles=${JSON.stringify(meta.roles)}`,
    );

    g.check(
      `${scope}: patrón de id ^(modulo|guia|concepto)\\.[a-z0-9-]+$`,
      RE_ID_DOC.test(id),
      `got ${JSON.stringify(id)}`,
    );

    g.check(
      `${scope}: patrón de versiones ^\\d+\\.\\d+(\\.\\d+)?$`,
      RE_VERSION.test(String(meta.versionIntroducida ?? "")) &&
        RE_VERSION.test(String(meta.versionAplicable ?? "")),
      `versionIntroducida=${JSON.stringify(meta.versionIntroducida)} ` +
        `versionAplicable=${JSON.stringify(meta.versionAplicable)}`,
    );

    g.check(
      `${scope}: patrón de fecha YYYY-MM-DD (ultimaActualizacion)`,
      esString(meta.ultimaActualizacion) && RE_FECHA.test(meta.ultimaActualizacion),
      `got ${JSON.stringify(meta.ultimaActualizacion)}`,
    );

    g.check(
      `${scope}: roles ≥1 (minItems)`,
      esArray(meta.roles) && meta.roles.length >= 1,
    );

    g.check(
      `${scope}: longitudes mínimas (titulo ≥3, resumen ≥10)`,
      esString(meta.titulo) && meta.titulo.trim().length >= 3 &&
        esString(meta.resumen) && meta.resumen.trim().length >= 10,
    );

    g.check(
      `${scope}: tipos de listas (modulosRelacionados/palabrasClave)`,
      (meta.modulosRelacionados === undefined || esArray(meta.modulosRelacionados)) &&
        esArray(meta.palabrasClave),
    );
  }

  const duplicados = ids.filter((x, i) => x !== "" && ids.indexOf(x) !== i);
  g.check(
    "ids únicos entre todos los documentos",
    duplicados.length === 0,
    `duplicados: ${[...new Set(duplicados)].join(", ")}`,
  );

  // Cobertura: cada módulo del mapa (salvo pseudo-entradas guia.*) necesita
  // su doc modulo.<id>. Sin mapa (T701 en paralelo) se avisa y se omite.
  if (!fs.existsSync(MAPA_FILE)) {
    g.warn("cobertura módulo→doc", "se omite: mapa-funcional.json aún no existe (T701)");
  } else {
    const idsMapa = idsModulosDelMapa();
    if (idsMapa === null) {
      g.warn("cobertura módulo→doc", "se omite: mapa-funcional.json ilegible");
    } else {
      const sinDoc = idsMapa
        .filter((mid) => !mid.startsWith("guia."))
        .filter((mid) => !ids.includes(`modulo.${mid}`));
      g.check(
        "cobertura: cada módulo del mapa tiene doc modulo.<id>",
        sinDoc.length === 0,
        `sin doc: ${sinDoc.join(", ")}`,
      );
    }
  }

  return g.resumen();
}

// ================================ Main ===================================

const objetivo = process.argv[2];
if (objetivo !== "mapa" && objetivo !== "docs" && objetivo !== "todo") {
  console.error("Uso: bun scripts/help-gate.ts mapa|docs|todo");
  process.exit(1);
}

const resultados: boolean[] = [];
if (objetivo === "mapa" || objetivo === "todo") resultados.push(gateMapa());
if (objetivo === "docs" || objetivo === "todo") resultados.push(gateDocs());

const todoOk = resultados.every(Boolean);
console.log("");
console.log(
  todoOk
    ? `${VERDE}help-gate (${objetivo}): PASS global${RESET}`
    : `${ROJO}help-gate (${objetivo}): FAIL global${RESET}`,
);
process.exit(todoOk ? 0 : 1);
