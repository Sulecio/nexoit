"use client";
// (v4.6, RF-141) Nexo TI — Editor de documentación asistido
// Dialog de edición del .md COMPLETO (frontmatter + cuerpo markdown) con:
//   · Carga del documento desde /api/help/docs/[id] (el admin ve todo, incluso
//     los restringidos) reconstruyendo el archivo con serializarFrontmatter,
//     o plantilla precargada cuando docId es null (documento nuevo).
//   · Validación EN VIVO (debounce 400 ms) del contrato v451-frontmatter con
//     la MISMA lógica que scripts/help-gate.ts y que las rutas de guardado:
//     parseFrontmatter + los 12 campos. Sin contrato válido no se puede guardar.
//   · Título editable en la barra: reescribe la línea `titulo:` del frontmatter.
//   · Vista previa renderizada del cuerpo (react-markdown + remark-gfm).
//   · Guardado: docId null → POST /api/help/admin/docs/nuevo; si no →
//     PUT /api/help/admin/docs/[id]/contenido. Toasts de resultado.
// La documentación vive versionada junto al código: el aviso del toolbar lo
// recuerda en cada guardado.
//
// NOTA DE USO: el estado se inicializa en el MONTAJE (plantilla o carga). El
// consumidor debe remontar por sesión de apertura pasando una `key` que cambie
// con cada apertura (patrón React de "reset state with a key"); así se evita
// que un cierre y reapertura muestre contenido obsoleto un instante.
import { useEffect, useMemo, useState, type JSX } from "react";
import { useMutation } from "@tanstack/react-query";
import { toast } from "sonner";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  AlertTriangle, CheckCircle2, Eye, FilePenLine, Loader2, Pencil, RefreshCw, Save, X,
} from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { apiGet, apiPost, apiPut } from "@/lib/nexoti/api";
import { parseFrontmatter, serializarFrontmatter } from "@/lib/nexoti/help/frontmatter";
import type { HelpDocMeta } from "@/lib/nexoti/help/types";
import { cn } from "@/lib/utils";

// ==================== Contrato v451-frontmatter (espejo del gate y de las rutas admin) ====================

/** Tope del body de guardado (64 KB, igual que el zod de las rutas). */
const LIMITE_CONTENIDO = 65536;

const CAMPOS_REQUERIDOS = [
  "id", "titulo", "categoria", "tipo", "roles", "versionIntroducida",
  "versionAplicable", "ultimaActualizacion", "estado", "resumen", "palabrasClave",
];
const CAMPOS_CONTRATO = new Set<string>([...CAMPOS_REQUERIDOS, "modulosRelacionados"]);
const ROLES_VALIDOS = new Set(["admin", "agente", "solicitante", "portal"]);
const CATEGORIAS_VALIDAS = new Set([
  "Operación", "Recursos", "Gestión", "Sistema", "Acceso", "Portal", "Guías", "Productividad",
]);
// El editor solo escribe en docs/ayuda/modulos y docs/ayuda/guias: el id debe
// llevar uno de esos dos prefijos (las rutas de guardado lo exigen igual).
const RE_ID_DOC = /^(modulo|guia)\.[a-z0-9-]+$/;
const RE_VERSION = /^\d+\.\d+(\.\d+)?$/;
const RE_FECHA = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Valida el frontmatter parseado contra el contrato de los 12 campos — la
 * misma lógica que scripts/help-gate.ts y que las rutas admin de contenido.
 * Devuelve la lista de errores legibles en español (vacía = contrato válido).
 */
function validarMeta(meta: Record<string, unknown>): string[] {
  const errores: string[] = [];
  const faltan = CAMPOS_REQUERIDOS.filter((c) => !(c in meta));
  if (faltan.length > 0) errores.push(`Faltan campos obligatorios: ${faltan.join(", ")}.`);
  const extras = Object.keys(meta).filter((c) => !CAMPOS_CONTRATO.has(c));
  if (extras.length > 0) errores.push(`Claves fuera del contrato: ${extras.join(", ")}.`);

  if ("id" in meta && !RE_ID_DOC.test(String(meta.id ?? ""))) {
    errores.push('El id debe seguir el patrón "modulo.nombre" o "guia.nombre" (minúsculas y guiones).');
  }
  if ("titulo" in meta && String(meta.titulo ?? "").trim().length < 3) {
    errores.push("El título debe tener al menos 3 caracteres.");
  }
  if ("categoria" in meta && !CATEGORIAS_VALIDAS.has(String(meta.categoria ?? ""))) {
    errores.push(`La categoría debe ser una de: ${[...CATEGORIAS_VALIDAS].join(", ")}.`);
  }
  if ("tipo" in meta && meta.tipo !== "usuario" && meta.tipo !== "administracion") {
    errores.push('El tipo debe ser "usuario" o "administracion".');
  }
  if ("modulosRelacionados" in meta && meta.modulosRelacionados !== undefined && !Array.isArray(meta.modulosRelacionados)) {
    errores.push("modulosRelacionados debe ser una lista de ids de módulo.");
  }
  if ("roles" in meta) {
    const roles = meta.roles;
    if (!Array.isArray(roles) || roles.length < 1 || !roles.every((r) => ROLES_VALIDOS.has(String(r)))) {
      errores.push("Los roles deben ser una lista con al menos uno de: admin, agente, solicitante, portal.");
    }
  }
  if ("versionIntroducida" in meta && !RE_VERSION.test(String(meta.versionIntroducida ?? ""))) {
    errores.push("versionIntroducida debe tener el formato X.Y o X.Y.Z (p. ej. 4.6).");
  }
  if ("versionAplicable" in meta && !RE_VERSION.test(String(meta.versionAplicable ?? ""))) {
    errores.push("versionAplicable debe tener el formato X.Y o X.Y.Z (p. ej. 4.6).");
  }
  if ("ultimaActualizacion" in meta && !RE_FECHA.test(String(meta.ultimaActualizacion ?? ""))) {
    errores.push("ultimaActualizacion debe ser una fecha YYYY-MM-DD.");
  }
  if ("estado" in meta && !["borrador", "publicado", "desactualizado"].includes(String(meta.estado))) {
    errores.push('El estado debe ser "borrador", "publicado" o "desactualizado".');
  }
  if ("resumen" in meta && String(meta.resumen ?? "").trim().length < 10) {
    errores.push("El resumen debe tener al menos 10 caracteres.");
  }
  if ("palabrasClave" in meta && !Array.isArray(meta.palabrasClave)) {
    errores.push("palabrasClave debe ser una lista.");
  }
  return errores;
}

// ==================== Utilidades ====================

/** GET /api/help/docs/[id] — meta + cuerpo markdown (null si restringido). */
interface DocDetalleResponse {
  meta: HelpDocMeta;
  cuerpo: string | null;
  restringido?: boolean;
}

/** Respuesta de POST …/nuevo y PUT …/contenido. */
interface GuardarResponse {
  meta: HelpDocMeta;
}

/** HelpDocMeta (interfaz) → registro plano para serializarFrontmatter. */
function metaComoRegistro(meta: HelpDocMeta): Record<string, unknown> {
  return {
    id: meta.id,
    titulo: meta.titulo,
    categoria: meta.categoria,
    tipo: meta.tipo,
    modulosRelacionados: meta.modulosRelacionados,
    roles: meta.roles,
    versionIntroducida: meta.versionIntroducida,
    versionAplicable: meta.versionAplicable,
    ultimaActualizacion: meta.ultimaActualizacion,
    estado: meta.estado,
    resumen: meta.resumen,
    palabrasClave: meta.palabrasClave,
  };
}

/** Plantilla de documento nuevo (frontmatter completo + cuerpo inicial). */
function plantillaNuevoDoc(): string {
  const hoy = new Date().toISOString().slice(0, 10);
  return [
    "---",
    "id: modulo.nuevo-doc",
    "titulo: Nuevo documento",
    "categoria: Operación",
    "tipo: usuario",
    "modulosRelacionados: []",
    "roles: [admin]",
    'versionIntroducida: "4.6"',
    'versionAplicable: "4.6"',
    `ultimaActualizacion: ${hoy}`,
    "estado: borrador",
    "resumen: Describe en una o dos frases qué cubre este documento.",
    "palabrasClave: []",
    "---",
    "",
    "# Título",
    "",
    "Contenido…",
    "",
  ].join("\n");
}

/** Línea YAML `titulo: …` serializada con el mismo escapado del lib oficial. */
function lineaTituloYaml(titulo: string): string {
  return serializarFrontmatter({ titulo }).split("\n")[1] ?? 'titulo: ""';
}

/**
 * Reescribe (o inserta) la línea `titulo:` del bloque frontmatter del
 * contenido. Es la única vía de edición del título desde la barra superior;
 * el textarea siempre manda. Si el frontmatter no es parseable, no toca nada.
 */
function fijarTitulo(contenido: string, titulo: string): string {
  if (titulo.includes("\n")) return contenido; // nunca multilínea desde el input
  const linea = lineaTituloYaml(titulo);
  const m = contenido.match(/^---[ \t]*\r?\n[\s\S]*?\r?\n---/);
  if (!m) return contenido;
  const bloque = m[0];
  const conTitulo = /^titulo:.*$/m.test(bloque)
    ? bloque.replace(/^titulo:.*$/m, () => linea)
    : bloque.replace(/^---[ \t]*\r?\n/, (apertura) => `${apertura}${linea}\n`);
  return contenido.replace(bloque, () => conTitulo);
}

// ==================== Componente ====================

export interface AdminDocEditorProps {
  docId: string | null; // null = nuevo documento
  abierto: boolean;
  onCerrado: () => void;
  /** Guardado correcto: invalida queries ["help"] (como el cambio de estado). */
  onGuardado: (id: string) => void;
}

export function AdminDocEditor({
  docId,
  abierto,
  onCerrado,
  onGuardado,
}: AdminDocEditorProps): JSX.Element | null {
  // ---- Estado (inicial en el montaje: la key del consumidor cambia por sesión) ----
  const [contenido, setContenido] = useState<string>(() =>
    docId === null ? plantillaNuevoDoc() : ""
  );
  const [contenidoEval, setContenidoEval] = useState(""); // copia con debounce para validar
  const [cargando, setCargando] = useState(docId !== null);
  const [errorCarga, setErrorCarga] = useState<string | null>(null);
  const [restringido, setRestringido] = useState(false);
  const [intento, setIntento] = useState(0); // reintento manual de carga
  const [pestana, setPestana] = useState("editar");

  // ---- Carga del documento existente (docId null = plantilla ya inicial) ----
  useEffect(() => {
    if (docId === null) return;
    let cancelado = false;
    apiGet<DocDetalleResponse>(`/api/help/docs/${encodeURIComponent(docId)}`)
      .then((res) => {
        if (cancelado) return;
        setRestringido(res.cuerpo === null || res.restringido === true);
        // Reconstruye el .md completo: frontmatter serializado (orden del
        // contrato) + cuerpo tal cual vive en el repositorio.
        setContenido(serializarFrontmatter(metaComoRegistro(res.meta)) + (res.cuerpo ?? ""));
      })
      .catch((e: unknown) => {
        if (cancelado) return;
        setErrorCarga(e instanceof Error ? e.message : "No se pudo cargar el documento.");
      })
      .finally(() => {
        if (!cancelado) setCargando(false);
      });
    return () => {
      cancelado = true;
    };
    // intento: se incrementa desde «Reintentar» para relanzar la carga
  }, [docId, intento]);

  /** Reintentar la carga (handler de evento: el reseteo de estado es seguro). */
  const reintentar = () => {
    setCargando(true);
    setErrorCarga(null);
    setContenido("");
    setIntento((i) => i + 1);
  };

  // ---- Validación en vivo con debounce de 400 ms ----
  useEffect(() => {
    const t = setTimeout(() => setContenidoEval(contenido), 400);
    return () => clearTimeout(t);
  }, [contenido]);

  const validacion = useMemo(() => {
    try {
      const { meta, cuerpo } = parseFrontmatter(contenidoEval);
      return { meta, cuerpo, errores: validarMeta(meta) };
    } catch (e) {
      return {
        meta: null as Record<string, unknown> | null,
        cuerpo: "",
        errores: [e instanceof Error ? e.message : "frontmatter inválido"],
      };
    }
  }, [contenidoEval]);

  /** true mientras el debounce no ha alcanzado la última edición. */
  const validando = cargando || contenidoEval !== contenido;

  // ---- Título editable (fuente única: la línea `titulo:` del frontmatter) ----
  const tituloActual = useMemo(() => {
    try {
      const t = parseFrontmatter(contenido).meta.titulo;
      return typeof t === "string" ? t : "";
    } catch {
      return null; // frontmatter no parseable: el input queda deshabilitado
    }
  }, [contenido]);

  // ---- Guardado (POST nuevo / PUT contenido) ----
  const guardarMut = useMutation({
    mutationFn: (v: { contenido: string }): Promise<GuardarResponse> =>
      docId === null
        ? apiPost<GuardarResponse>("/api/help/admin/docs/nuevo", { contenido: v.contenido })
        : apiPut<GuardarResponse>(
            `/api/help/admin/docs/${encodeURIComponent(docId)}/contenido`,
            { contenido: v.contenido },
          ),
    onSuccess: (res) => {
      toast.success(`Documento guardado: «${res.meta.titulo || res.meta.id}».`);
      onGuardado(res.meta.id);
      onCerrado();
    },
    onError: (e: Error) => {
      // El 409 de FS readonly llega literal desde la ruta: tradúcelo.
      toast.error(
        e.message === "readonly"
          ? "El sistema de archivos es de solo lectura: no se pudo guardar el documento."
          : e.message || "No se pudo guardar el documento."
      );
    },
  });

  const fueraDeLimite = contenido.length < 30 || contenido.length > LIMITE_CONTENIDO;
  const puedeGuardar =
    !cargando &&
    !errorCarga &&
    !restringido &&
    !guardarMut.isPending &&
    validacion.meta !== null &&
    validacion.errores.length === 0 &&
    !fueraDeLimite;

  const guardar = () => {
    if (!puedeGuardar) return;
    guardarMut.mutate({ contenido });
  };

  // ---- Render ----
  if (!abierto) return null;

  return (
    <Dialog open={abierto} onOpenChange={(o) => !o && !guardarMut.isPending && onCerrado()}>
      <DialogContent
        showCloseButton={false}
        className="flex h-[85vh] w-full flex-col gap-0 overflow-hidden p-0 sm:max-w-5xl"
      >
        <Tabs
          value={pestana}
          onValueChange={setPestana}
          className="flex min-h-0 flex-1 flex-col gap-0"
        >
          {/* ---- Toolbar ---- */}
          <DialogHeader className="flex-none space-y-0 border-b px-4 py-3 text-left">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <FilePenLine className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                <DialogTitle className="truncate text-base leading-none">
                  Editor de documentación
                </DialogTitle>
                <Badge variant="secondary" className="max-w-56 truncate font-mono text-[11px]">
                  {docId ?? "documento nuevo"}
                </Badge>
              </div>
              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={onCerrado}
                  disabled={guardarMut.isPending}
                >
                  <X className="h-4 w-4" aria-hidden="true" /> Cerrar
                </Button>
                <Button size="sm" onClick={guardar} disabled={!puedeGuardar}>
                  {guardarMut.isPending ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <Save className="h-4 w-4" aria-hidden="true" />
                  )}
                  {guardarMut.isPending ? "Guardando…" : "Guardar"}
                </Button>
              </div>
            </div>

            <div className="flex flex-wrap items-end justify-between gap-3 pt-3">
              <div className="min-w-48 flex-1 space-y-1">
                <Label htmlFor="doc-editor-titulo" className="text-xs text-muted-foreground">
                  Título del documento
                </Label>
                <Input
                  id="doc-editor-titulo"
                  value={tituloActual ?? ""}
                  placeholder={
                    tituloActual === null ? "Frontmatter no parseable" : "Título del documento"
                  }
                  disabled={tituloActual === null || cargando || guardarMut.isPending}
                  onChange={(e) => setContenido(fijarTitulo(contenido, e.target.value))}
                />
              </div>
              <TabsList>
                <TabsTrigger value="editar">
                  <Pencil aria-hidden="true" /> Editar
                </TabsTrigger>
                <TabsTrigger value="vista">
                  <Eye aria-hidden="true" /> Vista previa
                </TabsTrigger>
              </TabsList>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-3">
              <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-500" aria-hidden="true" />
                La documentación vive versionada junto al código: guarda con cuidado
              </p>
              <p
                className={cn(
                  "tabular-nums text-xs",
                  contenido.length > LIMITE_CONTENIDO
                    ? "font-medium text-red-600 dark:text-red-400"
                    : "text-muted-foreground"
                )}
              >
                {contenido.length} / {LIMITE_CONTENIDO} caracteres (64 KB)
              </p>
            </div>
          </DialogHeader>

          {/* ---- Panel de estado del contrato ---- */}
          <div className="flex-none border-b px-4 py-2" aria-live="polite">
            {validando ? (
              <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> Validando el
                frontmatter…
              </p>
            ) : validacion.meta !== null && validacion.errores.length === 0 ? (
              <p className="flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400">
                <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" /> Contrato válido —
                id: <code className="font-mono">{String(validacion.meta.id)}</code>
              </p>
            ) : (
              <div className="space-y-1 text-xs text-red-700 dark:text-red-400">
                <p className="flex items-center gap-1.5 font-medium">
                  <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" /> El frontmatter
                  no cumple el contrato:
                </p>
                <ul className="ml-5 list-disc space-y-0.5">
                  {validacion.errores.map((error, i) => (
                    <li key={i}>{error}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>

          {/* ---- Contenido ---- */}
          {cargando ? (
            <div className="flex-1 space-y-2 p-4" aria-busy="true">
              <span className="sr-only">Cargando el documento…</span>
              <Skeleton className="h-4 w-2/3" />
              <Skeleton className="h-4 w-full" />
              <Skeleton className="h-4 w-5/6" />
              <Skeleton className="h-4 w-3/4" />
              <Skeleton className="h-4 w-full" />
            </div>
          ) : errorCarga ? (
            <div className="flex-1 p-4">
              <Alert variant="destructive">
                <AlertTriangle aria-hidden="true" />
                <AlertTitle>No se pudo cargar el documento</AlertTitle>
                <AlertDescription className="space-y-2">
                  <p>{errorCarga}</p>
                  <Button variant="outline" size="sm" onClick={reintentar}>
                    <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" /> Reintentar
                  </Button>
                </AlertDescription>
              </Alert>
            </div>
          ) : (
            <>
              <TabsContent value="editar" className="mt-0 min-h-0 flex-1 p-4">
                <Textarea
                  value={contenido}
                  onChange={(e) => setContenido(e.target.value)}
                  disabled={guardarMut.isPending}
                  maxLength={LIMITE_CONTENIDO}
                  spellCheck={false}
                  aria-label="Contenido del documento (frontmatter y cuerpo markdown)"
                  className="h-full min-h-[50vh] w-full resize-none overflow-auto font-mono text-xs leading-relaxed"
                />
              </TabsContent>
              <TabsContent
                value="vista"
                className="mt-0 min-h-0 flex-1 overflow-y-auto p-4 [scrollbar-width:thin]"
              >
                {restringido ? (
                  <Alert>
                    <AlertTriangle aria-hidden="true" />
                    <AlertTitle>Documento restringido</AlertTitle>
                    <AlertDescription>
                      El cuerpo de este documento es de uso interno del sistema y no está disponible
                      para tu sesión; no se puede editar ni guardar desde aquí.
                    </AlertDescription>
                  </Alert>
                ) : validacion.meta === null ? (
                  <p className="text-sm text-muted-foreground">
                    Corrige el frontmatter en la pestaña «Editar» para ver la vista previa.
                  </p>
                ) : validacion.cuerpo.trim() === "" ? (
                  <p className="text-sm text-muted-foreground">
                    El cuerpo del documento está vacío.
                  </p>
                ) : (
                  <div className="prose prose-sm dark:prose-invert max-w-none">
                    <ReactMarkdown remarkPlugins={[remarkGfm]}>{validacion.cuerpo}</ReactMarkdown>
                  </div>
                )}
              </TabsContent>
            </>
          )}
        </Tabs>
        <DialogDescription className="sr-only">
          Edita el archivo markdown completo del documento; el contrato del frontmatter se valida
          mientras escribes y el guardado escribe en docs/ayuda.
        </DialogDescription>
      </DialogContent>
    </Dialog>
  );
}
