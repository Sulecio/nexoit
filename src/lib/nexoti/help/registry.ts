// Nexo TI — Registro en caliente de documentos de ayuda (v4.5.1, RF-127)
// (v4.7, RF-152) buscarDocs puntúa multi-término (título 40 > palabrasClave
//   20 > resumen 10 > cuerpo 5/ocurrencia, tope 15) y añade score+fragmento.
// SOLO SERVIDOR (node:fs/promises). Los documentos viven en disco:
//   docs/ayuda/modulos/*.md · docs/ayuda/guias/*.md  (frontmatter + markdown)
//   docs/ayuda/_data/glosario.json · _data/mapa-funcional.json
// Este módulo los escanea, cachea en memoria y revalida con una firma de
// mtimes en CADA acceso: editar/guardar un archivo se refleja en la siguiente
// petición sin reiniciar nada. La AUSENCIA total del directorio (T701/T703
// trabajando en paralelo) es un estado válido: listas vacías, glosario [],
// mapa null — nunca una excepción. La BD solo audita (HelpDocEvent).
import fs from "node:fs/promises";
import path from "node:path";
import { projectRoot } from "@/lib/nexoti/paths";
import { parseFrontmatter, serializarFrontmatter } from "./frontmatter";
import {
  HELP_MODULOS_DIR,
  HELP_GUIAS_DIR,
  HELP_GLOSARIO_FILE,
  HELP_MAPA_FILE,
} from "./paths";
import type {
  ContextualHelpPayload,
  GlossaryTerm,
  HelpDoc,
  HelpDocEstado,
  HelpDocMeta,
  MapaFuncional,
} from "./types";

// ---------- Cache en memoria (nivel módulo) ----------

interface EntradaDoc {
  meta: HelpDocMeta;
  cuerpo: string;
  ruta: string; // absoluta, para el cambio de estado atómico
  mtimeMs: number;
}

interface CacheAyuda {
  docs: HelpDocMeta[];
  porId: Map<string, EntradaDoc>;
  glosario: GlossaryTerm[];
  mapa: MapaFuncional | null;
  firmaMtime: string;
  escaneadoEn: number;
}

const CACHE_VACIO: CacheAyuda = {
  docs: [],
  porId: new Map(),
  glosario: [],
  mapa: null,
  firmaMtime: "",
  escaneadoEn: 0,
};

let cache: CacheAyuda = CACHE_VACIO;

// ---------- Utilidades de coerción defensiva ----------

const ESTADOS_VALIDOS = new Set<string>(["borrador", "publicado", "desactualizado"]);

function comoTexto(v: unknown): string {
  return typeof v === "string" ? v : v == null ? "" : String(v);
}

function comoLista(v: unknown): string[] {
  if (Array.isArray(v)) return v.map((x) => String(x)).filter((s) => s !== "");
  if (typeof v === "string" && v.trim() !== "") return [v.trim()];
  return [];
}

/** Normaliza texto para búsqueda: NFD, sin diacríticos, minúsculas. */
function normalizar(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

/** Coacciona el frontmatter crudo a HelpDocMeta; null (con warning) si no
 *  tiene id — sin id el documento no es direccionable y se omite. */
function normalizarMeta(crudo: Record<string, unknown>, ruta: string): HelpDocMeta | null {
  const id = comoTexto(crudo.id).trim();
  if (!id) {
    console.warn(`[help] ${ruta}: frontmatter sin «id» — archivo omitido`);
    return null;
  }
  return {
    id,
    titulo: comoTexto(crudo.titulo),
    categoria: comoTexto(crudo.categoria),
    tipo: crudo.tipo === "administracion" ? "administracion" : "usuario",
    modulosRelacionados: comoLista(crudo.modulosRelacionados),
    roles: comoLista(crudo.roles),
    versionIntroducida: comoTexto(crudo.versionIntroducida),
    versionAplicable: comoTexto(crudo.versionAplicable),
    ultimaActualizacion: comoTexto(crudo.ultimaActualizacion),
    estado: ESTADOS_VALIDOS.has(comoTexto(crudo.estado))
      ? (crudo.estado as HelpDocEstado)
      : "borrador",
    resumen: comoTexto(crudo.resumen),
    palabrasClave: comoLista(crudo.palabrasClave),
  };
}

// ---------- Firma de mtimes + revalidación ----------

/** Lista los .md de un directorio; [] si el directorio no existe (válido). */
async function listarMd(dir: string): Promise<string[]> {
  try {
    const nombres = await fs.readdir(dir);
    return nombres.filter((n) => n.endsWith(".md")).sort();
  } catch {
    return []; // ENOENT y demás: ausencia = estado válido
  }
}

/** Firma "ruta:mtimeMs|…" de todo el árbol que consume el registro. */
async function firmaActual(): Promise<string> {
  const partes: string[] = [];
  for (const dir of [HELP_MODULOS_DIR, HELP_GUIAS_DIR]) {
    for (const nombre of await listarMd(dir)) {
      const ruta = path.join(dir, nombre);
      try {
        const st = await fs.stat(ruta);
        partes.push(`${ruta}:${st.mtimeMs}`);
      } catch {
        // desapareció entre readdir y stat: la ausencia cambia la firma igual
        partes.push(`${ruta}:-`);
      }
    }
  }
  for (const archivo of [HELP_GLOSARIO_FILE, HELP_MAPA_FILE]) {
    try {
      const st = await fs.stat(archivo);
      partes.push(`${archivo}:${st.mtimeMs}`);
    } catch {
      partes.push(`${archivo}:-`);
    }
  }
  return partes.join("|");
}

async function leerGlosario(): Promise<GlossaryTerm[]> {
  try {
    const crudo = JSON.parse(await fs.readFile(HELP_GLOSARIO_FILE, "utf8"));
    if (!Array.isArray(crudo)) return [];
    return crudo.filter(
      (t): t is GlossaryTerm =>
        !!t && typeof t === "object" && typeof (t as GlossaryTerm).slug === "string",
    );
  } catch (e) {
    const code = (e as NodeJS.ErrnoException)?.code;
    if (code !== "ENOENT") {
      console.warn(`[help] glosario.json ilegible (${code ?? "parse"}): se ignora`);
    }
    return [];
  }
}

async function leerMapa(): Promise<MapaFuncional | null> {
  try {
    const crudo = JSON.parse(await fs.readFile(HELP_MAPA_FILE, "utf8"));
    if (!crudo || typeof crudo !== "object" || !Array.isArray((crudo as MapaFuncional).modulos)) {
      return null;
    }
    return crudo as MapaFuncional;
  } catch {
    return null; // ausente (T701 en paralelo) o corrupto: null, jamás excepción
  }
}

/** Escaneo completo: docs + glosario + mapa. Archivos inválidos → warning. */
async function escanear(firma: string): Promise<CacheAyuda> {
  const porId = new Map<string, EntradaDoc>();
  const docs: HelpDocMeta[] = [];
  for (const dir of [HELP_MODULOS_DIR, HELP_GUIAS_DIR]) {
    for (const nombre of await listarMd(dir)) {
      const ruta = path.join(dir, nombre);
      try {
        const [raw, st] = await Promise.all([fs.readFile(ruta, "utf8"), fs.stat(ruta)]);
        const { meta: crudo, cuerpo } = parseFrontmatter(raw);
        const meta = normalizarMeta(crudo, ruta);
        if (!meta) continue;
        if (porId.has(meta.id)) {
          console.warn(`[help] id duplicado «${meta.id}» en ${ruta}: se conserva el primero`);
          continue;
        }
        porId.set(meta.id, { meta, cuerpo, ruta, mtimeMs: st.mtimeMs });
        docs.push(meta);
      } catch (e) {
        console.warn(`[help] archivo omitido ${ruta}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
  }
  docs.sort((a, b) => a.id.localeCompare(b.id, "es"));
  return {
    docs,
    porId,
    glosario: await leerGlosario(),
    mapa: await leerMapa(),
    firmaMtime: firma,
    escaneadoEn: Date.now(),
  };
}

/** Relee el árbol solo si la firma de mtimes cambió (registro en caliente). */
async function releerSiCambio(): Promise<CacheAyuda> {
  const firma = await firmaActual();
  if (firma === cache.firmaMtime) return cache;
  cache = await escanear(firma);
  return cache;
}

// ---------- API pública ----------

/** Metadato de todos los documentos (ordenado por id). */
export async function listarDocs(): Promise<HelpDocMeta[]> {
  return (await releerSiCambio()).docs;
}

/** Documento completo por id; null si no existe. */
export async function obtenerDoc(id: string): Promise<HelpDoc | null> {
  const entrada = (await releerSiCambio()).porId.get(id);
  return entrada ? { meta: entrada.meta, cuerpo: entrada.cuerpo } : null;
}

/** Filtros opcionales de listado/búsqueda. */
export interface FiltrosDocs {
  modulo?: string; // coincide contra modulosRelacionados
  tipo?: string;
  estado?: string;
  categoria?: string;
}

function pasaFiltros(m: HelpDocMeta, f: FiltrosDocs): boolean {
  return (
    (!f.modulo || m.modulosRelacionados.includes(f.modulo)) &&
    (!f.tipo || m.tipo === f.tipo) &&
    (!f.estado || m.estado === f.estado) &&
    (!f.categoria || m.categoria === f.categoria)
  );
}

// ---------- Búsqueda multi-término ponderada (v4.7, RF-152) ----------

/** Pesos del ranking por campo (mayor → más relevante). */
const PESO_TITULO = 40;
const PESO_PALABRAS_CLAVE = 20;
const PESO_RESUMEN = 10;
const PESO_CUERPO = 5; // por ocurrencia
const MAX_CUERPO_POR_TERMINO = 15; // tope de puntos de cuerpo por término

/** Resultado de búsqueda: metadato ampliado con score (ranking ponderado) y
 *  fragmento (extracto del cuerpo). buscarDocs los garantiza SIEMPRE que hay
 *  términos de búsqueda; el listado sin q los omite (campos opcionales). */
export type DocPuntuado = HelpDocMeta & { score: number; fragmento: string };

/** Términos de búsqueda: split por whitespace, normalizados, ≥2 chars, sin
 *  duplicados, máx 8 (el resto se descarta). */
function terminosDeBusqueda(q: string): string[] {
  const vistos = new Set<string>();
  const terminos: string[] = [];
  for (const termino of normalizar(q).split(/\s+/)) {
    if (termino.length < 2 || vistos.has(termino)) continue;
    vistos.add(termino);
    terminos.push(termino);
    if (terminos.length === 8) break;
  }
  return terminos;
}

/** Ocurrencias no solapadas de `aguja` en `pajar` (ambos ya normalizados). */
function contarOcurrencias(pajar: string, aguja: string): number {
  if (!aguja) return 0;
  let total = 0;
  let i = pajar.indexOf(aguja);
  while (i !== -1) {
    total += 1;
    i = pajar.indexOf(aguja, i + aguja.length);
  }
  return total;
}

/** Primer rango [ini, fin) del texto ORIGINAL cuya ventana equivale a
 *  `termino`: recorre el texto comparando caracteres normalizados uno a uno
 *  (insensible a mayúsculas/diacríticos, sin regex). null si no hay match. */
function rangoNormalizado(texto: string, termino: string): [number, number] | null {
  if (!termino) return null;
  let norm = "";
  const origen: number[] = []; // origen[k] = índice en `texto` de norm[k]
  for (let i = 0; i < texto.length; i++) {
    const n = texto
      .charAt(i)
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase();
    for (let k = 0; k < n.length; k++) {
      norm += n.charAt(k);
      origen.push(i);
    }
  }
  const idx = norm.indexOf(termino);
  if (idx === -1) return null;
  const ini = origen[idx] ?? 0;
  const fin = (origen[idx + termino.length - 1] ?? ini) + 1;
  return [ini, fin];
}

/** Fragmento de ≈160 caracteres del cuerpo alrededor de la primera ocurrencia
 *  de `termino`, recortado a límites de palabra (prefijo/sufijo «…» si recorta).
 *  "" si el término no aparece. */
function extraerFragmento(cuerpo: string, termino: string): string {
  // Colapsa saltos de línea/espacios del markdown: el fragmento es una línea.
  const texto = cuerpo.replace(/\s+/g, " ").trim();
  const rango = rangoNormalizado(texto, termino);
  if (!rango) return "";
  const centro = Math.floor((rango[0] + rango[1]) / 2);
  let desde = Math.max(0, centro - 80);
  let hasta = Math.min(texto.length, centro + 80);
  if (desde > 0) {
    const espacio = texto.indexOf(" ", desde);
    if (espacio !== -1 && espacio < hasta) desde = espacio + 1;
  }
  if (hasta < texto.length) {
    const espacio = texto.lastIndexOf(" ", hasta);
    if (espacio > desde) hasta = espacio;
  }
  if (hasta <= desde) return ""; // defensivo: ventana sin palabras completas
  return `${desde > 0 ? "…" : ""}${texto.slice(desde, hasta)}${hasta < texto.length ? "…" : ""}`;
}

/**
 * Búsqueda con scoring multi-término ponderado (v4.7, RF-152): `q` se parte
 * en términos (≥2 chars, máx 8) y cada uno suma puntos por campo donde
 * coincide — titulo (40) > palabrasClave (20) > resumen (10) > cuerpo (5 por
 * ocurrencia, tope +15 por término). Match = normalizar(campo).includes(termino).
 * Con `q` cada resultado añade `score` y `fragmento` (extracto del cuerpo
 * alrededor del primer término que coincide); sin `q` (o sin términos
 * válidos) degenera en el listado filtrado, sin campos extra. Orden: score
 * descendente, desempate por id (locale "es"). Solo score > 0 cuando hay q.
 */
export async function buscarDocs(q: string, filtros: FiltrosDocs = {}): Promise<HelpDocMeta[]> {
  const c = await releerSiCambio();
  const base = c.docs.filter((m) => pasaFiltros(m, filtros));
  const terminos = terminosDeBusqueda(q);
  if (terminos.length === 0) return base;

  const puntuados: DocPuntuado[] = [];
  for (const meta of base) {
    const entrada = c.porId.get(meta.id);
    const tituloN = normalizar(meta.titulo);
    const resumenN = normalizar(meta.resumen);
    const clavesN = meta.palabrasClave.map((k) => normalizar(k));
    const cuerpoN = entrada ? normalizar(entrada.cuerpo) : "";

    let score = 0;
    let primerTerminoEnCuerpo: string | null = null;
    for (const termino of terminos) {
      if (tituloN.includes(termino)) score += PESO_TITULO;
      if (clavesN.some((k) => k.includes(termino))) score += PESO_PALABRAS_CLAVE;
      if (resumenN.includes(termino)) score += PESO_RESUMEN;
      if (cuerpoN) {
        const ocurrencias = contarOcurrencias(cuerpoN, termino);
        if (ocurrencias > 0) {
          score += Math.min(ocurrencias * PESO_CUERPO, MAX_CUERPO_POR_TERMINO);
          if (primerTerminoEnCuerpo === null) primerTerminoEnCuerpo = termino;
        }
      }
    }
    if (score === 0) continue;
    const fragmento =
      entrada && primerTerminoEnCuerpo
        ? extraerFragmento(entrada.cuerpo, primerTerminoEnCuerpo)
        : "";
    puntuados.push({ ...meta, score, fragmento });
  }
  puntuados.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id, "es"));
  return puntuados;
}

/** Términos del glosario, opcionalmente filtrados por módulo del mapa. */
export async function glosario(modulo?: string | null): Promise<GlossaryTerm[]> {
  const c = await releerSiCambio();
  if (!modulo) return c.glosario;
  return c.glosario.filter((t) => Array.isArray(t.modulos) && t.modulos.includes(modulo));
}

/** Mapa funcional completo; null si _data/mapa-funcional.json aún no existe. */
export async function mapaFuncional(): Promise<MapaFuncional | null> {
  return (await releerSiCambio()).mapa;
}

/** Recorte de descripción para "nombre — descripción" del payload contextual. */
function acortar(s: string, limite = 120): string {
  const texto = comoTexto(s).trim().replace(/\s+/g, " ");
  if (texto.length <= limite) return texto;
  const corte = texto.slice(0, limite);
  const ultimoEspacio = corte.lastIndexOf(" ");
  return `${(ultimoEspacio > limite / 2 ? corte.slice(0, ultimoEspacio) : corte).trimEnd()}…`;
}

/**
 * Ayuda contextual de un módulo: junta mapa + docs + glosario. null si el
 * módulo no está en el mapa (la ruta responde 404).
 * docId/estadoDoc SOLO se exponen cuando existe doc `modulo.<id>` PUBLICADO.
 */
export async function contextoDeModulo(moduloId: string): Promise<ContextualHelpPayload | null> {
  const c = await releerSiCambio();
  const modulo = c.mapa?.modulos.find((m) => m.id === moduloId);
  if (!modulo) return null;
  const entrada = c.porId.get(`modulo.${moduloId}`);
  const publicado = entrada && entrada.meta.estado === "publicado" ? entrada : null;
  const funcionalidades = Array.isArray(modulo.funcionalidades) ? modulo.funcionalidades : [];
  return {
    modulo: {
      id: comoTexto(modulo.id),
      nombre: comoTexto(modulo.nombre),
      grupo: comoTexto(modulo.grupo),
      resumen: comoTexto(modulo.resumen),
      roles: comoLista(modulo.roles),
      versionIntroducida: comoTexto(modulo.versionIntroducida),
    },
    quePuedesHacer: funcionalidades.map((f) => ({
      texto: `${comoTexto(f.nombre)} — ${acortar(f.descripcion)}`,
      roles: comoLista(f.roles),
    })),
    conceptos: c.glosario.filter(
      (t) => Array.isArray(t.modulos) && t.modulos.includes(moduloId),
    ),
    docId: publicado ? publicado.meta.id : null,
    estadoDoc: publicado ? publicado.meta.estado : null,
    relacionados: comoLista(modulo.relacionados),
  };
}

/** Resultado del cambio de estado: meta nueva o error clasificado. */
export type CambioEstado =
  | { meta: HelpDocMeta }
  | { error: "no_encontrado" | "readonly" };

function esErrnoReadOnly(e: unknown): boolean {
  const code = (e as NodeJS.ErrnoException)?.code;
  return code === "EACCES" || code === "EROFS" || code === "EPERM";
}

/**
 * Reescribe SOLO el estado del documento: relee el archivo, regenera el
 * bloque frontmatter (serializarFrontmatter preserva cuerpo y orden de
 * claves del contrato) y lo persiste con escritura atómica (.tmp + rename).
 * EACCES/EROFS/EPERM → { error: "readonly" } (la ruta responde 409).
 */
export async function cambiarEstadoDoc(
  id: string,
  nuevoEstado: HelpDocEstado,
): Promise<CambioEstado> {
  const entrada = (await releerSiCambio()).porId.get(id);
  if (!entrada) return { error: "no_encontrado" };

  let raw: string;
  try {
    raw = await fs.readFile(entrada.ruta, "utf8");
  } catch (e) {
    const code = (e as NodeJS.ErrnoException)?.code;
    if (code === "ENOENT") return { error: "no_encontrado" };
    if (esErrnoReadOnly(e)) return { error: "readonly" };
    throw e;
  }

  const { meta: crudo, cuerpo } = parseFrontmatter(raw); // ya validado al escanear
  crudo.estado = nuevoEstado;
  const meta = normalizarMeta(crudo, entrada.ruta);
  if (!meta) return { error: "no_encontrado" }; // defensivo: sin id no direccionable

  try {
    const tmp = `${entrada.ruta}.tmp`;
    await fs.writeFile(tmp, serializarFrontmatter(crudo) + cuerpo, "utf8");
    await fs.rename(tmp, entrada.ruta);
  } catch (e) {
    if (esErrnoReadOnly(e)) return { error: "readonly" };
    throw e;
  }
  return { meta };
}

/** Versión de la aplicación (package.json de la raíz portable). */
let versionCache: string | null = null;
export async function versionApp(): Promise<string> {
  if (versionCache !== null) return versionCache;
  // Local intermedio: el narrowing de una variable de módulo no sobrevive al
  // await para el compilador, y la firma promete string ("" si no se lee).
  let version = "";
  try {
    const pkg = JSON.parse(await fs.readFile(path.join(projectRoot(), "package.json"), "utf8")) as { version?: unknown };
    if (typeof pkg?.version === "string" && pkg.version) version = pkg.version;
  } catch {
    // package.json ilegible → "" (el panel admin lo trata como desconocida)
  }
  versionCache = version;
  return version;
}

/** Comparación semántica por puntos: -1 si a<b, 0 si iguales, 1 si a>b. */
export function compararVersiones(a: string, b: string): number {
  const pa = a.split(".").map((n) => parseInt(n, 10) || 0);
  const pb = b.split(".").map((n) => parseInt(n, 10) || 0);
  const n = Math.max(pa.length, pb.length);
  for (let i = 0; i < n; i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return Math.sign(d);
  }
  return 0;
}
