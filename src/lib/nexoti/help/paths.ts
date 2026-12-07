// Nexo TI — Rutas del sistema de ayuda en disco (v4.5.1, RF-127)
// SOLO servidor: resuelve contra la raíz portable (NEXOTI_ROOT en Docker,
// cwd en dev) para que el registro en caliente de docs/ayuda funcione igual
// en ambos despliegues. Jamás usa process.cwd() directamente.
import path from "node:path";
import { projectRoot } from "@/lib/nexoti/paths";

/** Raíz de la documentación de ayuda: <raíz>/docs/ayuda. */
export const HELP_DOCS_DIR = path.join(projectRoot(), "docs", "ayuda");

/** Documentos por módulo: <raíz>/docs/ayuda/modulos/*.md. */
export const HELP_MODULOS_DIR = path.join(HELP_DOCS_DIR, "modulos");

/** Guías transversales: <raíz>/docs/ayuda/guias/*.md. */
export const HELP_GUIAS_DIR = path.join(HELP_DOCS_DIR, "guias");

/** Datos estructurados: <raíz>/docs/ayuda/_data (glosario + mapa). */
export const HELP_DATA_DIR = path.join(HELP_DOCS_DIR, "_data");

/** Glosario de términos: <raíz>/docs/ayuda/_data/glosario.json. */
export const HELP_GLOSARIO_FILE = path.join(HELP_DATA_DIR, "glosario.json");

/** Mapa funcional: <raíz>/docs/ayuda/_data/mapa-funcional.json (T701). */
export const HELP_MAPA_FILE = path.join(HELP_DATA_DIR, "mapa-funcional.json");
