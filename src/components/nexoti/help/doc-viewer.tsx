"use client";
// (v4.5.1, RF-128) Nexo TI — Visor de documentos del Centro de ayuda (nivel 1).
// Renderiza un documento markdown del registro /api/help/docs/[id] con:
//   · Cabecera con todos los metadatos del frontmatter (badges de categoría,
//     tipo, roles, versiones, estado y última actualización) + botón «Volver».
//   · Cuerpo con react-markdown + remark-gfm (mismo patrón que kb-view).
//   · Enlaces internos nexoti:<docId> (modulo.*, guia.*, …) navegan a ese doc
//     dentro del visor y nexoti:glosario.<slug> abre un Popover con el término
//     + salto a la sección glosario.
//   · Tabla de contenidos (TOC) extraída de los headings ##/### con anclas
//     slugificadas; tercera columna sticky en pantallas xl.
//   · Documentos restringidos (administración vistos por no-admin): panel con
//     candado y el resumen visible, sin cuerpo.
// Es DEFENSIVO por contrato: 404 → EmptyState, cuerpo null/restringido →
// candado, markdown vacío → aviso. Este módulo también exporta los badges
// compartidos (categoría/tipo/estado) que usa help-view para las listas.

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { toast } from "sonner";
import {
  ArrowLeft, BookOpen, ChevronDown, Clock, FileText, Loader2, Lock,
  MessageSquareHeart, MessageSquarePlus, Sparkles, Tag, ThumbsDown, ThumbsUp,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Textarea } from "@/components/ui/textarea";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/nexoti/page-parts";
import { apiGet, apiPost, fmtDate } from "@/lib/nexoti/api";
import type {
  GlossaryTerm, HelpDocEstado, HelpDocMeta, HelpDocTipo,
} from "@/lib/nexoti/help/types";
import { cn } from "@/lib/utils";

// ==================== Contratos locales ====================

/** Payload de GET /api/help/docs/[id] (404 aparte). */
export interface DocAyudaPayload {
  meta: HelpDocMeta;
  cuerpo: string | null;
  restringido?: boolean;
}

/** Error tipado para distinguir el 404 (sin reintentos, con EmptyState). */
class DocNoEncontradoError extends Error {
  constructor() {
    super("Documento de ayuda no encontrado");
    this.name = "DocNoEncontradoError";
  }
}

const STALE_DOCS = 5 * 60_000; // la documentación cambia poco: cache generosa

// ==================== Utilidades compartidas ====================

/** Etiquetas legibles de los roles del frontmatter. */
export const ETIQUETA_ROL: Record<string, string> = {
  admin: "Administrador",
  agente: "Agente TI",
  solicitante: "Solicitante",
  portal: "Portal",
};

/** Tono (clases tailwind con tokens de la app) por categoría/grupo del mapa. */
const TONO_GRUPO: Record<string, string> = {
  "Operación": "border-primary/25 bg-primary/5 text-primary",
  "Recursos": "border-nx-success/30 bg-nx-success/10 text-nx-success",
  "Gestión": "border-nx-warning/30 bg-nx-warning/10 text-nx-warning",
  "Sistema": "border-nx-danger/25 bg-nx-danger/10 text-nx-danger",
  "Acceso": "border-nx-accent/30 bg-nx-accent/10 text-nx-accent",
  "Portal": "border-primary/25 bg-primary/5 text-primary",
  "Productividad": "border-nx-warning/30 bg-nx-warning/10 text-nx-warning",
  "Guías": "border-nx-success/30 bg-nx-success/10 text-nx-success",
};

/** Tono del grupo (neutro si la categoría es desconocida). */
export function tonoGrupo(grupo: string): string {
  return TONO_GRUPO[grupo] ?? "border-border bg-muted text-muted-foreground";
}

const TONO_ESTADO: Record<HelpDocEstado, string> = {
  publicado: "border-nx-success/30 bg-nx-success/10 text-nx-success",
  borrador: "border-nx-warning/30 bg-nx-warning/10 text-nx-warning",
  desactualizado: "border-nx-danger/30 bg-nx-danger/10 text-nx-danger",
};

const ETIQUETA_ESTADO: Record<HelpDocEstado, string> = {
  publicado: "Publicado",
  borrador: "Borrador",
  desactualizado: "Desactualizado",
};

/** Badge de estado editorial (verde publicado · ámbar borrador · rojo desactualizado). */
export function EstadoDocBadge({ estado, className }: { estado: HelpDocEstado; className?: string }) {
  return (
    <Badge variant="outline" className={cn(TONO_ESTADO[estado], className)}>
      {ETIQUETA_ESTADO[estado]}
    </Badge>
  );
}

/** Badge de audiencia: «Administración» lleva candado cuando NO eres admin. */
export function TipoDocBadge({ tipo, esAdmin, className }: {
  tipo: HelpDocTipo;
  esAdmin: boolean;
  className?: string;
}) {
  if (tipo === "administracion") {
    return (
      <Badge variant="outline" className={cn("border-foreground/20 bg-muted text-foreground", className)}>
        {esAdmin ? null : <Lock className="mr-0.5 h-3 w-3" aria-hidden="true" />}
        Administración
      </Badge>
    );
  }
  return (
    <Badge variant="outline" className={cn("border-border bg-muted/60 text-muted-foreground", className)}>
      <FileText className="mr-0.5 h-3 w-3" aria-hidden="true" />
      Usuario
    </Badge>
  );
}

/** Badge de categoría con el color de su grupo funcional. */
export function CategoriaBadge({ categoria, className }: { categoria: string; className?: string }) {
  return (
    <Badge variant="outline" className={cn(tonoGrupo(categoria), className)}>
      <Tag className="mr-0.5 h-3 w-3" aria-hidden="true" />
      {categoria || "Sin categoría"}
    </Badge>
  );
}

/** Slug simple para anclas: NFD, sin diacríticos, minúsculas, guiones. */
export function slugificar(texto: string): string {
  return (
    texto
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9\s-]/g, "")
      .replace(/[\s-]+/g, "-")
      .replace(/^-+|-+$/g, "") || "seccion"
  );
}

/** Extrae el texto plano de los hijos de un nodo React (headings). */
function textoDeHijos(nodos: ReactNode): string {
  if (nodos == null || typeof nodos === "boolean") return "";
  if (typeof nodos === "string" || typeof nodos === "number") return String(nodos);
  if (Array.isArray(nodos)) return nodos.map((n) => textoDeHijos(n)).join("");
  if (typeof nodos === "object" && "props" in nodos) {
    const el = nodos as { props?: { children?: ReactNode } };
    return textoDeHijos(el.props?.children);
  }
  return "";
}

// ==================== Tabla de contenidos ====================

interface TocEntrada {
  id: string;
  texto: string;
  nivel: 2 | 3;
}

/**
 * TOC desde el markdown: líneas `^## ` y `^### ` (fuera de bloques de código).
 * El id usa la MISMA slugificación que el componente h2/h3 del render, así los
 * enlaces del TOC siempre encuentran su ancla.
 */
function extraerToc(markdown: string): TocEntrada[] {
  const entradas: TocEntrada[] = [];
  let enCodigo = false;
  for (const linea of markdown.split("\n")) {
    if (/^\s*(```|~~~)/.test(linea)) {
      enCodigo = !enCodigo;
      continue;
    }
    if (enCodigo) continue;
    const m = /^(#{2,3})\s+(.+?)\s*#*\s*$/.exec(linea);
    if (!m) continue;
    const texto = m[2]
      .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1") // [texto](url) → texto
      .replace(/[*_`]/g, "")
      .trim();
    if (!texto) continue;
    entradas.push({ id: slugificar(texto), texto, nivel: m[1].length === 2 ? 2 : 3 });
  }
  return entradas;
}

// ==================== Enlaces internos nexoti: ====================

/** Enlace a término de glosario: Popover con la definición + salto al glosario. */
function EnlaceGlosario({ slug, onAbrir, children }: {
  slug: string;
  onAbrir: (slug: string) => void;
  children: ReactNode;
}) {
  // Misma cache key que help-view: si el glosario ya se cargó, no hay red.
  const glosQ = useQuery({
    queryKey: ["help", "glosario"],
    queryFn: () => apiGet<{ terminos: GlossaryTerm[] }>("/api/help/glosario"),
    staleTime: STALE_DOCS,
  });
  const termino = glosQ.data?.terminos.find((t) => t.slug === slug) ?? null;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="font-medium text-primary underline decoration-dotted decoration-primary/50 underline-offset-4 hover:decoration-primary"
        >
          {children}
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-80" align="start">
        {termino ? (
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <p className="text-sm font-semibold leading-none">{termino.termino}</p>
              {termino.versionIntroducida ? (
                <Badge variant="outline" className="text-[10px]">v{termino.versionIntroducida}</Badge>
              ) : null}
            </div>
            <p className="text-sm text-muted-foreground">{termino.definicion}</p>
            <Button variant="outline" size="sm" onClick={() => onAbrir(slug)}>
              <Tag className="h-3.5 w-3.5" aria-hidden="true" /> Ver en el glosario
            </Button>
          </div>
        ) : (
          <div className="space-y-2">
            <p className="text-sm font-semibold">Término del glosario</p>
            <p className="text-sm text-muted-foreground">
              «{slug}» aún no está definido en el glosario.
            </p>
            <Button variant="outline" size="sm" onClick={() => onAbrir(slug)}>
              Abrir el glosario
            </Button>
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}

/**
 * Componentes markdown personalizados: headings con id slugificado (anclas del
 * TOC), enlaces nexoti:* internos y tablas con scroll horizontal + estilos de
 * la app. Los enlaces externos abren en pestaña nueva con rel seguro.
 */
function crearComponentes(
  onOpenDoc: (id: string) => void,
  onOpenGlosario: (slug: string) => void,
): Components {
  return {
    h2: ({ children, ...rest }) => (
      <h2 {...rest} id={slugificar(textoDeHijos(children))} className="scroll-mt-24">
        {children}
      </h2>
    ),
    h3: ({ children, ...rest }) => (
      <h3 {...rest} id={slugificar(textoDeHijos(children))} className="scroll-mt-24">
        {children}
      </h3>
    ),
    a: ({ href, children }) => {
      const destino = typeof href === "string" ? href : undefined;
      if (destino?.startsWith("nexoti:")) {
        const ref = destino.slice("nexoti:".length).trim();
        if (ref.startsWith("glosario.")) {
          const slug = ref.slice("glosario.".length).trim();
          return (
            <EnlaceGlosario slug={slug} onAbrir={onOpenGlosario}>
              {children}
            </EnlaceGlosario>
          );
        }
        // Cualquier otro destino nexoti:<docId> (modulo.*, guia.*, …) navega
        // a ese documento dentro del propio visor.
        if (ref) {
          return (
            <button
              type="button"
              onClick={(e) => {
                e.preventDefault();
                onOpenDoc(ref);
              }}
              className="font-medium text-primary underline decoration-primary/40 underline-offset-2 transition-colors hover:decoration-primary"
            >
              {children}
            </button>
          );
        }
        // Destino nexoti: vacío: se muestra como texto enfatizado.
        return <span className="font-medium text-primary/80">{children}</span>;
      }
      if (!destino) return <span className="font-medium">{children}</span>;
      // Enlaces externos (http/https/mailto) abren en pestaña nueva; los
      // internos del propio markdown (anclas #…) navegan normal.
      const esExterno = /^(https?:)?\/\//.test(destino) || destino.startsWith("mailto:");
      return (
        <a
          href={destino}
          {...(esExterno ? { target: "_blank", rel: "noopener noreferrer" } : {})}
          className="font-medium text-primary underline underline-offset-2"
        >
          {children}
        </a>
      );
    },
    table: ({ children }) => (
      <div className="my-4 w-full overflow-x-auto rounded-lg border bg-card">
        <table className="w-full caption-bottom text-sm">{children}</table>
      </div>
    ),
    thead: ({ children }) => <thead className="bg-muted/50 [&_tr]:border-b">{children}</thead>,
    th: ({ children, ...rest }) => (
      <th {...rest} className="h-10 px-3 text-left align-middle font-medium">
        {children}
      </th>
    ),
    td: ({ children, ...rest }) => (
      <td {...rest} className="px-3 py-2 align-top">
        {children}
      </td>
    ),
  };
}

// ==================== Widget «¿Te sirvió?» (v4.8, RF-161) ====================

/** Comentario público de un documento (sin email: privacidad interna). */
interface FeedbackComentario {
  nombre: string;
  util: boolean;
  comentario: string;
  createdAt: string;
}

/** Payload de GET /api/help/feedback?docId=. */
interface FeedbackResumen {
  utiles: number;
  noUtiles: number;
  propio: { util: boolean; comentario: string | null } | null;
  comentarios: FeedbackComentario[];
}

/**
 * Widget de valoración al final de cada documento (RF-161). Solo se renderiza
 * en el artículo del caso NO restringido (el visor retorna antes en el caso
 * candado). Visitante sin sesión (portal público/anónimo) o con 2FA pendiente:
 * el GET responde 401/403 y el widget se oculta por completo (return null).
 * El voto es un upsert (docId, userId): se puede cambiar; el comentario
 * (opcional, ≤1000) viaja en la misma pasada y se conserva al re-votar.
 */
function WidgetValoracion({ docId }: { docId: string }) {
  const [miVoto, setMiVoto] = useState<boolean | null>(null);
  const [texto, setTexto] = useState("");
  const [comentarioAbierto, setComentarioAbierto] = useState(false);
  const [enviando, setEnviando] = useState(false);

  const fbQ = useQuery({
    queryKey: ["help", "feedback", docId],
    queryFn: async (): Promise<FeedbackResumen | null> => {
      const res = await fetch(`/api/help/feedback?docId=${encodeURIComponent(docId)}`);
      // Sin sesión (o segundo factor pendiente): nada que pintar, sin error.
      if (res.status === 401 || res.status === 403) return null;
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error ?? `Error ${res.status}`);
      }
      return (await res.json()) as FeedbackResumen;
    },
    staleTime: 60_000,
    retry: 1,
  });

  // El voto propio manda: sincroniza tras cada carga/refetch (upsert mudable).
  useEffect(() => {
    if (fbQ.data) setMiVoto(fbQ.data.propio?.util ?? null);
  }, [fbQ.data]);

  // Al navegar a otro documento dentro del visor se limpia el borrador.
  useEffect(() => {
    setTexto("");
    setComentarioAbierto(false);
  }, [docId]);

  async function votar(util: boolean) {
    if (enviando) return;
    setEnviando(true);
    setMiVoto(util); // optimista
    try {
      // Sin texto nuevo se conserva el comentario ya publicado (upsert completo).
      await apiPost("/api/help/feedback", {
        docId,
        util,
        comentario: texto.trim() || fbQ.data?.propio?.comentario || undefined,
      });
      toast.success("¡Gracias por tu valoración!");
      await fbQ.refetch();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "No se pudo registrar la valoración");
      await fbQ.refetch(); // revierte el optimismo con la verdad del servidor
    } finally {
      setEnviando(false);
    }
  }

  async function enviarComentario() {
    const textoFinal = texto.trim();
    if (!textoFinal || miVoto === null || enviando) return;
    setEnviando(true);
    try {
      await apiPost("/api/help/feedback", { docId, util: miVoto, comentario: textoFinal });
      toast.success("¡Gracias por tu comentario!");
      setTexto("");
      setComentarioAbierto(false);
      await fbQ.refetch();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "No se pudo enviar el comentario");
    } finally {
      setEnviando(false);
    }
  }

  // ---- Sin sesión: widget oculto ----
  if (fbQ.isSuccess && fbQ.data === null) return null;

  // ---- Carga ----
  if (fbQ.isLoading) {
    return (
      <Card className="mt-8 border-border/70 bg-muted/30 shadow-none" aria-busy="true" role="status">
        <CardContent className="space-y-3 p-4">
          <span className="sr-only">Cargando las valoraciones…</span>
          <Skeleton className="h-5 w-52" />
          <div className="flex gap-2">
            <Skeleton className="h-8 w-32" />
            <Skeleton className="h-8 w-20" />
          </div>
        </CardContent>
      </Card>
    );
  }

  // ---- Error (reintentable, discreto) ----
  if (fbQ.isError) {
    return (
      <Card className="mt-8 border-border/70 bg-muted/30 shadow-none">
        <CardContent className="flex flex-wrap items-center justify-between gap-2 p-4 text-sm text-muted-foreground">
          <span>No se pudieron cargar las valoraciones de este documento.</span>
          <Button variant="outline" size="sm" onClick={() => void fbQ.refetch()}>
            Reintentar
          </Button>
        </CardContent>
      </Card>
    );
  }

  const resumen = fbQ.data;
  const total = (resumen?.utiles ?? 0) + (resumen?.noUtiles ?? 0);

  return (
    <Card className="mt-8 border-border/70 bg-muted/30 shadow-none">
      <CardContent className="space-y-3 p-4">
        <div className="flex flex-col gap-1.5 sm:flex-row sm:items-center sm:justify-between">
          <h3 className="flex items-center gap-2 text-sm font-semibold">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <MessageSquareHeart className="h-4 w-4" aria-hidden="true" />
            </span>
            ¿Te sirvió este documento?
          </h3>
          {total > 0 ? (
            <p className="text-xs text-muted-foreground">
              {resumen?.utiles} de {total} encontraron útil este documento
            </p>
          ) : null}
        </div>

        <div className="flex flex-col gap-2 sm:flex-row">
          <Button
            type="button"
            size="sm"
            disabled={enviando}
            onClick={() => void votar(true)}
            aria-pressed={miVoto === true}
            className={cn(
              "gap-1.5 border-nx-success/40 bg-nx-success/10 text-nx-success hover:bg-nx-success/20 hover:text-nx-success",
              miVoto === true &&
                "border-nx-success bg-nx-success text-white hover:bg-nx-success/90 hover:text-white",
            )}
          >
            {enviando && miVoto === true ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <ThumbsUp className="h-4 w-4" aria-hidden="true" />
            )}
            Sí, me sirvió
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={enviando}
            onClick={() => void votar(false)}
            aria-pressed={miVoto === false}
            className={cn(
              "gap-1.5 text-muted-foreground",
              miVoto === false &&
                "border-nx-danger/50 bg-nx-danger/10 text-nx-danger hover:bg-nx-danger/20 hover:text-nx-danger",
            )}
          >
            {enviando && miVoto === false ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <ThumbsDown className="h-4 w-4" aria-hidden="true" />
            )}
            No
          </Button>
        </div>

        {/* Comentario opcional (colapsable) */}
        <Collapsible open={comentarioAbierto} onOpenChange={setComentarioAbierto}>
          <CollapsibleTrigger asChild>
            <button
              type="button"
              className="flex items-center gap-1 rounded text-xs font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <MessageSquarePlus className="h-3.5 w-3.5" aria-hidden="true" />
              Deja un comentario (opcional)
              <ChevronDown
                className={cn("h-3.5 w-3.5 transition-transform", comentarioAbierto && "rotate-180")}
                aria-hidden="true"
              />
            </button>
          </CollapsibleTrigger>
          <CollapsibleContent className="mt-2 space-y-2">
            <Textarea
              value={texto}
              onChange={(e) => setTexto(e.target.value)}
              maxLength={1000}
              rows={3}
              placeholder="¿Qué te resultó útil o qué falta en este documento?"
              aria-label="Comentario sobre el documento"
              className="bg-card text-sm"
              disabled={enviando}
            />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-[11px] text-muted-foreground" aria-live="polite">
                {miVoto === null
                  ? "Primero valora el documento para poder comentar."
                  : `${texto.length}/1000`}
              </p>
              <Button
                type="button"
                size="sm"
                onClick={() => void enviarComentario()}
                disabled={enviando || miVoto === null || texto.trim().length === 0}
              >
                {enviando ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : null}
                Enviar comentario
              </Button>
            </div>
          </CollapsibleContent>
        </Collapsible>

        {/* Comentarios públicos del documento */}
        {resumen && resumen.comentarios.length > 0 ? (
          <div className="space-y-2">
            <p className="text-xs font-medium text-muted-foreground">
              Comentarios ({resumen.comentarios.length})
            </p>
            <div className="max-h-48 space-y-2 overflow-y-auto pr-1">
              {resumen.comentarios.map((c, i) => (
                <div key={`${c.createdAt}-${i}`} className="rounded-lg border bg-card p-2.5 text-sm">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-semibold">{c.nombre}</span>
                    <Badge
                      variant="outline"
                      className={cn(
                        "px-1.5 text-[10px]",
                        c.util
                          ? "border-nx-success/30 bg-nx-success/10 text-nx-success"
                          : "border-nx-danger/30 bg-nx-danger/10 text-nx-danger",
                      )}
                    >
                      {c.util ? "Útil" : "No útil"}
                    </Badge>
                    <span className="ml-auto text-[11px] text-muted-foreground">
                      {fmtDate(c.createdAt)}
                    </span>
                  </div>
                  <p className="mt-1 break-words leading-relaxed text-muted-foreground">{c.comentario}</p>
                </div>
              ))}
            </div>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}

// ==================== Visor ====================

export interface DocViewerProps {
  docId: string;
  /** Rol de la sesión: decide si el candado aparece en el badge de tipo. */
  esAdmin: boolean;
  onBack: () => void;
  /** Enlace interno nexoti:modulo.<id> → abre otro doc en el mismo visor. */
  onOpenDoc: (id: string) => void;
  /** Enlace interno nexoti:glosario.<slug> → salta a la sección glosario. */
  onOpenGlosario: (slug?: string) => void;
}

export function DocViewer({ docId, esAdmin, onBack, onOpenDoc, onOpenGlosario }: DocViewerProps) {
  const docQ = useQuery({
    queryKey: ["help", "doc", docId],
    queryFn: async (): Promise<DocAyudaPayload> => {
      const res = await fetch(`/api/help/docs/${encodeURIComponent(docId)}`);
      if (res.status === 404) throw new DocNoEncontradoError();
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error ?? `Error ${res.status}`);
      }
      return (await res.json()) as DocAyudaPayload;
    },
    staleTime: STALE_DOCS,
    // El 404 no se reintenta (no se va a recuperar solo).
    retry: (intentos, error) => !(error instanceof DocNoEncontradoError) && intentos < 1,
  });

  const meta = docQ.data?.meta ?? null;
  const cuerpo = docQ.data?.cuerpo ?? null;
  const restringido = docQ.data?.restringido === true || (docQ.isSuccess && cuerpo === null);

  const toc = useMemo(
    () => (cuerpo && !restringido ? extraerToc(cuerpo) : []),
    [cuerpo, restringido],
  );
  const componentes = useMemo(
    () => crearComponentes(onOpenDoc, (slug) => onOpenGlosario(slug)),
    [onOpenDoc, onOpenGlosario],
  );

  const botonVolver = (
    <Button variant="ghost" size="sm" onClick={onBack} className="-ml-2 text-muted-foreground hover:text-foreground">
      <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Volver
    </Button>
  );

  // ---- Carga ----
  if (docQ.isLoading) {
    return (
      <div className="space-y-4" aria-busy="true" role="status">
        <span className="sr-only">Cargando el documento…</span>
        <Skeleton className="h-8 w-28" />
        <div className="space-y-2">
          <Skeleton className="h-7 w-2/3 max-w-md" />
          <Skeleton className="h-4 w-1/2 max-w-sm" />
        </div>
        <div className="flex flex-wrap gap-1.5">
          <Skeleton className="h-5 w-24" />
          <Skeleton className="h-5 w-20" />
          <Skeleton className="h-5 w-28" />
          <Skeleton className="h-5 w-16" />
        </div>
        <div className="space-y-2 rounded-xl border bg-card p-4 sm:p-6">
          {Array.from({ length: 7 }).map((_, i) => (
            <Skeleton key={i} className={cn("h-4", i % 3 === 2 ? "w-4/5" : "w-full")} />
          ))}
        </div>
      </div>
    );
  }

  // ---- 404 ----
  if (docQ.isError && docQ.error instanceof DocNoEncontradoError) {
    return (
      <div className="space-y-4">
        {botonVolver}
        <EmptyState
          icon={<FileText aria-hidden="true" />}
          title="Documento no encontrado"
          description="El documento que buscas no existe o fue retirado del centro de ayuda."
          action={
            <Button variant="outline" size="sm" onClick={onBack}>
              <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Volver al centro de ayuda
            </Button>
          }
        />
      </div>
    );
  }

  // ---- Error (reintentable) ----
  if (docQ.isError || !meta) {
    return (
      <div className="space-y-4">
        {botonVolver}
        <EmptyState
          icon={<BookOpen aria-hidden="true" />}
          title="No se pudo cargar el documento"
          description={docQ.error instanceof Error ? docQ.error.message : "Error desconocido"}
          action={
            <Button variant="outline" size="sm" onClick={() => void docQ.refetch()}>
              Reintentar
            </Button>
          }
        />
      </div>
    );
  }

  // ---- Cabecera con metadatos ----
  const cabecera = (
    <header className="space-y-3">
      {botonVolver}
      <div className="min-w-0">
        <h2 className="text-xl font-semibold tracking-tight sm:text-2xl">{meta.titulo || meta.id}</h2>
        {meta.resumen ? <p className="mt-1 max-w-3xl text-sm text-muted-foreground">{meta.resumen}</p> : null}
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <CategoriaBadge categoria={meta.categoria} />
        <TipoDocBadge tipo={meta.tipo} esAdmin={esAdmin} />
        {meta.roles.map((rol) => (
          <Badge key={rol} variant="secondary" className="font-normal">
            {ETIQUETA_ROL[rol] ?? rol}
          </Badge>
        ))}
        {meta.versionIntroducida ? (
          <Badge variant="outline" className="border-primary/25 bg-primary/5 text-primary">
            <Sparkles className="mr-0.5 h-3 w-3" aria-hidden="true" /> Desde v{meta.versionIntroducida}
          </Badge>
        ) : null}
        {meta.versionAplicable ? (
          <Badge variant="outline" className="border-border bg-muted/60 text-muted-foreground">
            Aplica a v{meta.versionAplicable}
          </Badge>
        ) : null}
        <EstadoDocBadge estado={meta.estado} />
        <span className="flex items-center gap-1 text-xs text-muted-foreground">
          <Clock className="h-3.5 w-3.5" aria-hidden="true" />
          Actualizado: {fmtDate(meta.ultimaActualizacion)}
        </span>
      </div>
      <Separator />
    </header>
  );

  // ---- Documento restringido (administración sin rol) ----
  if (restringido) {
    return (
      <div className="space-y-4">
        {cabecera}
        <Card className="border-dashed">
          <CardContent className="flex flex-col items-center gap-3 p-6 text-center sm:p-10">
            <div className="flex h-12 w-12 items-center justify-center rounded-full bg-nx-warning/10 text-nx-warning ring-1 ring-nx-warning/25">
              <Lock className="h-5 w-5" aria-hidden="true" />
            </div>
            <p className="font-medium">Documentación de administración</p>
            <p className="max-w-sm text-sm text-muted-foreground">
              Requiere rol de administrador para consultar el contenido completo de este documento.
            </p>
            {meta.resumen ? (
              <p className="max-w-md rounded-lg bg-muted/50 p-3 text-sm italic text-muted-foreground">
                «{meta.resumen}»
              </p>
            ) : null}
          </CardContent>
        </Card>
      </div>
    );
  }

  // ---- Documento completo: cuerpo + TOC (tercera columna en xl) ----
  // (Aquí cuerpo NO es null: el caso restringido ya retornó arriba.)
  const cuerpoTexto = cuerpo ?? "";
  return (
    <div className="space-y-4">
      {cabecera}
      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_200px]">
        <article className="min-w-0 rounded-xl border bg-card p-4 shadow-sm sm:p-6" aria-label={`Contenido de ${meta.titulo}`}>
          {cuerpoTexto.trim() === "" ? (
            <p className="text-sm text-muted-foreground">Este documento aún no tiene contenido publicado.</p>
          ) : (
            <div className="prose prose-sm dark:prose-invert max-w-none">
              <ReactMarkdown remarkPlugins={[remarkGfm]} components={componentes}>
                {cuerpoTexto}
              </ReactMarkdown>
            </div>
          )}
          {/* (RF-161) Widget «¿Te sirvió?» — solo en el caso no restringido. */}
          <WidgetValoracion docId={docId} />
        </article>

        {toc.length > 0 ? (
          <nav aria-label="Tabla de contenidos" className="hidden xl:block">
            <div className="sticky top-20 rounded-xl border bg-card p-3">
              <p className="mb-2 flex items-center gap-1.5 px-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                <BookOpen className="h-3.5 w-3.5" aria-hidden="true" /> Contenido
              </p>
              <ScrollArea className="max-h-96">
                <ul className="space-y-0.5 pr-2 text-sm">
                  {toc.map((entrada, i) => (
                    <li key={`${entrada.id}-${i}`}>
                      <a
                        href={`#${entrada.id}`}
                        className={cn(
                          "block rounded-md px-2 py-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                          entrada.nivel === 3 && "pl-5 text-[13px]",
                        )}
                      >
                        {entrada.texto}
                      </a>
                    </li>
                  ))}
                </ul>
              </ScrollArea>
            </div>
          </nav>
        ) : null}
      </div>
    </div>
  );
}
