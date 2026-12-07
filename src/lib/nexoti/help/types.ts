// Nexo TI — Tipos del sistema de ayuda integrada · compartidos cliente/servidor
// (v4.5.1, RF-127 · v4.7, RF-152) Este archivo NO importa nada de node: es seguro importarlo
// desde componentes React del lado cliente ("import type" recomendado).
// Los documentos viven en disco (docs/ayuda/**/*.md con frontmatter); estos
// tipos describen su metadato, el glosario, el mapa funcional y los payloads
// que las 8 rutas /api/help/** devuelven a la UI.

/** Estado editorial de un documento de ayuda. */
export type HelpDocEstado = "borrador" | "publicado" | "desactualizado";

/** Audiencia del documento: "usuario" (público autenticado) o
 *  "administracion" (cuerpo restringido a administradores). */
export type HelpDocTipo = "usuario" | "administracion";

/** Metadato del frontmatter de un documento (contrato v451-frontmatter). */
export interface HelpDocMeta {
  id: string; // p. ej. "modulo.tickets" | "guia.primer-ticket"
  titulo: string;
  categoria: string; // Operación | Recursos | Gestión | Sistema | Acceso | Portal | Guías
  tipo: HelpDocTipo;
  modulosRelacionados: string[]; // ids del mapa funcional
  roles: string[]; // admin | agente | solicitante | portal
  versionIntroducida: string; // "4.5.0"
  versionAplicable: string; // versión hasta la que el contenido es válido
  ultimaActualizacion: string; // YYYY-MM-DD
  estado: HelpDocEstado;
  resumen: string;
  palabrasClave: string[];
  // v4.7 (RF-152): ranking ponderado — campos opcionales, retrocompatible
  score?: number; // puntos de relevancia (solo en /api/help/docs con `q`)
  fragmento?: string; // extracto del cuerpo alrededor del primer match
}

/** Documento completo: metadato + cuerpo markdown. */
export interface HelpDoc {
  meta: HelpDocMeta;
  cuerpo: string;
}

/** Término del glosario (docs/ayuda/_data/glosario.json). */
export interface GlossaryTerm {
  slug: string;
  termino: string;
  definicion: string;
  modulos: string[]; // ids del mapa donde aplica el concepto
  versionIntroducida: string;
  tipo: string; // p. ej. "concepto" | "rol" | "proceso"
  verMas?: string; // enlace opcional a un doc (id) o URL externa
}

/** Funcionalidad de un módulo (contrato v451-mapafuncional). */
export interface MapaFuncionalidad {
  id: string; // "modulo.funcionalidad" en minúsculas con guiones
  nombre: string;
  descripcion: string;
  roles: string[];
  versionIntroducida: string;
  requiereContexto: boolean;
  documentadoEn?: string | null; // id del doc que la documenta
  fuente?: string; // archivo(s) del código donde vive
}

/** Módulo funcional del producto (contrato v451-mapafuncional). */
export interface MapaModulo {
  id: string; // "tickets", "inventario", …
  nombre: string;
  grupo: string;
  roles: string[];
  versionIntroducida: string;
  resumen: string;
  funcionalidades: MapaFuncionalidad[];
  conceptosClave: string[];
  relacionados: string[]; // ids de otros módulos
}

/** Mapa funcional completo (docs/ayuda/_data/mapa-funcional.json). */
export interface MapaFuncional {
  version: string;
  generado: string; // YYYY-MM-DD
  modulos: MapaModulo[];
}

/** Payload de ayuda contextual por módulo (GET /api/help/context/[modulo]). */
export interface ContextualHelpPayload {
  modulo: {
    id: string;
    nombre: string;
    grupo: string;
    resumen: string;
    roles: string[];
    versionIntroducida: string;
  };
  quePuedesHacer: { texto: string; roles: string[] }[];
  conceptos: GlossaryTerm[];
  docId: string | null; // doc publicado "modulo.<id>" (null si no hay)
  estadoDoc: string | null; // estado de ese doc (null si no hay)
  relacionados: string[]; // ids de módulos relacionados
}

/** Panel de administración (GET /api/help/admin/overview). */
export interface HelpOverview {
  versionApp: string;
  totalModulos: number; // módulos del mapa (0 si el mapa aún no existe)
  documentados: number; // módulos con doc publicado "modulo.<id>"
  sinDoc: string[]; // ids de módulos sin doc "modulo.<id>"
  porEstado: { publicado: number; borrador: number; desactualizado: number };
  porTipo: { usuario: number; administracion: number };
  docs: (HelpDocMeta & { desactualizado: boolean })[];
  funcionalidades: { total: number; documentadas: number };
}
