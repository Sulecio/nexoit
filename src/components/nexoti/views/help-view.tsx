"use client";
// (v4.5.1, RF-128) Nexo TI — Centro de ayuda (nivel 1 del sistema de ayuda).
// Vista completa: buscador prominente con debounce, navegación por módulos del
// mapa funcional (sidebar con estado documental de cada módulo), filtros por
// tipo/estado, glosario buscable con anclas por término, novedades agrupadas
// por versión y visor de documentos (DocViewer). Al montarse consume el store
// compartido (docPendiente/terminoPendiente) que la ayuda contextual de otras
// vistas deja pendiente. La vista NO recibe props: page.tsx la renderiza como
// <Current />. Defensiva por contrato: mapa null, docs [], glosario [] y docs
// 404/restringidos se muestran con estados informativos, nunca revientan.

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import {
  ArrowLeft, BookOpen, CircleHelp, Clock, FileText, Layers, Lock, Search,
  Sparkles, Tag, X, type LucideIcon,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import {
  Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { EmptyState, PageHeader } from "@/components/nexoti/page-parts";
import {
  CategoriaBadge, DocViewer, EstadoDocBadge, ETIQUETA_ROL, TipoDocBadge, tonoGrupo,
} from "@/components/nexoti/help/doc-viewer";
import { apiGet, fmtDate } from "@/lib/nexoti/api";
import { useAuth } from "@/lib/nexoti/use-auth";
import { useHelpStore } from "@/lib/nexoti/help-store";
import type {
  GlossaryTerm, HelpDocEstado, HelpDocMeta, HelpDocTipo, MapaFuncional, MapaModulo,
} from "@/lib/nexoti/help/types";
import { cn } from "@/lib/utils";

// ==================== Constantes y utilidades locales ====================

/** Novedades: documentos introducidos en esta versión o superior. */
const NOVEDADES_DESDE = "4.4";
const STALE_AYUDA = 5 * 60_000; // los docs cambian poco: cache generosa
const STALE_MAPA = 10 * 60_000;

type Seccion = "inicio" | "modulo" | "categoria" | "glosario" | "novedades";
type FiltroTipo = "todos" | HelpDocTipo;
type FiltroEstado = "todos" | HelpDocEstado;

/** Comparación semántica por puntos (copia cliente de registry, server-only). */
function compararVersiones(a: string, b: string): number {
  const pa = (a || "0").split(".").map((n) => parseInt(n, 10) || 0);
  const pb = (b || "0").split(".").map((n) => parseInt(n, 10) || 0);
  const n = Math.max(pa.length, pb.length);
  for (let i = 0; i < n; i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return Math.sign(d);
  }
  return 0;
}

/** Normaliza texto para búsqueda: NFD, sin diacríticos, minúsculas. */
function normalizar(s: string): string {
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
}

/** Términos de búsqueda de `q`: split por whitespace, normalizados, ≥2 chars,
 *  sin duplicados, máx 8 — mismas reglas que el registry (copia cliente). */
function terminosDeBusqueda(q: string | undefined): string[] {
  const vistos = new Set<string>();
  const terminos: string[] = [];
  for (const termino of normalizar(q ?? "").split(/\s+/)) {
    if (termino.length < 2 || vistos.has(termino)) continue;
    vistos.add(termino);
    terminos.push(termino);
    if (terminos.length === 8) break;
  }
  return terminos;
}

/** Resalta con <mark> todas las ocurrencias de los términos de `q` en `texto`
 *  (v4.7, RF-152). Match insensible a mayúsculas/diacríticos: localiza índices
 *  en el texto ORIGINAL comparando ventanas por caracteres normalizados (sin
 *  regex con diacríticos). Sin `q` (o sin términos válidos) → texto plano. */
function resaltar(texto: string, q?: string): ReactNode {
  const terminos = terminosDeBusqueda(q);
  if (terminos.length === 0 || texto === "") return texto;

  // Texto normalizado carácter a carácter + mapa índice normalizado → original.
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

  // Rangos [ini, fin) en el original de cada ocurrencia de cada término,
  // ordenados y fusionados para no anidar <mark> solapadas.
  const rangos: [number, number][] = [];
  for (const termino of terminos) {
    let idx = norm.indexOf(termino);
    while (idx !== -1) {
      const ini = origen[idx] ?? 0;
      const fin = (origen[idx + termino.length - 1] ?? ini) + 1;
      if (ini < fin) rangos.push([ini, fin]);
      idx = norm.indexOf(termino, idx + termino.length);
    }
  }
  if (rangos.length === 0) return texto;
  rangos.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const tramos: [number, number][] = [];
  for (const rango of rangos) {
    const ultimo = tramos[tramos.length - 1];
    if (ultimo && rango[0] <= ultimo[1]) ultimo[1] = Math.max(ultimo[1], rango[1]);
    else tramos.push([rango[0], rango[1]]);
  }

  const partes: ReactNode[] = [];
  let cursor = 0;
  tramos.forEach(([ini, fin], i) => {
    if (cursor < ini) partes.push(texto.slice(cursor, ini));
    partes.push(
      <mark key={`resaltado-${i}`} className="rounded bg-amber-200/70 px-0.5 dark:bg-amber-400/30">
        {texto.slice(ini, fin)}
      </mark>,
    );
    cursor = fin;
  });
  if (cursor < texto.length) partes.push(texto.slice(cursor));
  return partes;
}

/** GET con querystring (params vacíos se omiten). */
function conQuery(base: string, params: Record<string, string>): string {
  const qs = new URLSearchParams(
    Object.entries(params).filter(([, v]) => v !== ""),
  ).toString();
  return qs ? `${base}?${qs}` : base;
}

function mayusculaInicial(s: string): string {
  return s.length === 0 ? s : s.charAt(0).toUpperCase() + s.slice(1);
}

// ==================== Vista principal ====================

export function HelpView() {
  const { session } = useAuth();
  const esAdmin = session?.role === "admin";
  const { docPendiente, consumirDoc, terminoPendiente, consumirTermino } = useHelpStore();

  const [qInput, setQInput] = useState("");
  const [q, setQ] = useState("");
  const [tipoFiltro, setTipoFiltro] = useState<FiltroTipo>("todos");
  const [estadoFiltro, setEstadoFiltro] = useState<FiltroEstado>("todos");
  const [seccion, setSeccion] = useState<Seccion>("inicio");
  const [moduloId, setModuloId] = useState<string | null>(null);
  const [categoriaActiva, setCategoriaActiva] = useState<string | null>(null);
  const [docId, setDocId] = useState<string | null>(null);
  const [navAbierta, setNavAbierta] = useState(false);
  const [terminoResaltado, setTerminoResaltado] = useState<string | null>(null);

  // Debounce del buscador (250 ms). Al escribir se abandona el doc abierto para
  // mostrar los resultados en vivo.
  useEffect(() => {
    const t = setTimeout(() => {
      setQ(qInput);
      if (qInput.trim() !== "") setDocId(null);
    }, 250);
    return () => clearTimeout(t);
  }, [qInput]);

  // Ayuda contextual de otras vistas: doc pendiente → abrir el visor. También
  // reactivo si otra vista lo pide con la ayuda ya montada (T706 enruta aquí).
  // El consumo se hace en un temporizador (patrón deep-link de tickets-view)
  // para no provocar renders en cascada síncronos.
  useEffect(() => {
    if (!docPendiente) return;
    const t = setTimeout(() => {
      setDocId(docPendiente);
      consumirDoc();
    }, 0);
    return () => clearTimeout(t);
  }, [docPendiente, consumirDoc]);

  // Término pendiente → sección glosario con resaltado + scroll al ancla.
  useEffect(() => {
    if (!terminoPendiente) return;
    const t = setTimeout(() => {
      setSeccion("glosario");
      setDocId(null);
      setTerminoResaltado(terminoPendiente);
      consumirTermino();
    }, 0);
    return () => clearTimeout(t);
  }, [terminoPendiente, consumirTermino]);

  // ---- Queries (cache keys ["help", …]) ----

  const mapaQ = useQuery({
    queryKey: ["help", "mapa"],
    queryFn: () => apiGet<{ mapa: MapaFuncional | null }>("/api/help/mapa"),
    staleTime: STALE_MAPA,
  });
  const navDocsQ = useQuery({
    queryKey: ["help", "docs", "nav"],
    queryFn: () => apiGet<{ docs: HelpDocMeta[] }>("/api/help/docs"),
    staleTime: STALE_AYUDA,
  });
  const glosarioQ = useQuery({
    queryKey: ["help", "glosario"],
    queryFn: () => apiGet<{ terminos: GlossaryTerm[] }>("/api/help/glosario"),
    staleTime: STALE_AYUDA,
  });

  const docsNav = useMemo(() => navDocsQ.data?.docs ?? [], [navDocsQ.data]);
  const terminos = useMemo(() => glosarioQ.data?.terminos ?? [], [glosarioQ.data]);
  const mapa = mapaQ.data?.mapa ?? null;

  /** Lista visible: búsqueda global, módulo o categoría (API con filtros). */
  const enBusqueda = q.trim() !== "" && seccion !== "glosario";
  const paramsLista = useMemo(() => {
    const p: Record<string, string> = {};
    if (q.trim()) p.q = q.trim();
    if (tipoFiltro !== "todos") p.tipo = tipoFiltro;
    if (estadoFiltro !== "todos") p.estado = estadoFiltro;
    if (!q.trim()) {
      if (seccion === "modulo" && moduloId) p.modulo = moduloId;
      if (seccion === "categoria" && categoriaActiva) p.categoria = categoriaActiva;
    }
    return p;
  }, [q, tipoFiltro, estadoFiltro, seccion, moduloId, categoriaActiva]);

  const listaQ = useQuery({
    queryKey: ["help", "docs", "lista", paramsLista],
    queryFn: () => apiGet<{ docs: HelpDocMeta[] }>(conQuery("/api/help/docs", paramsLista)),
    staleTime: STALE_AYUDA,
    enabled: docId === null && seccion !== "glosario" && (seccion === "modulo" || seccion === "categoria" || q.trim() !== ""),
  });

  const moduloActivo = useMemo(
    () => mapa?.modulos.find((m) => m.id === moduloId) ?? null,
    [mapa, moduloId],
  );
  const novedades = useMemo(
    () => docsNav.filter((d) => compararVersiones(d.versionIntroducida, NOVEDADES_DESDE) >= 0),
    [docsNav],
  );

  // ---- Navegación ----

  const irA = (destino: Seccion) => {
    setSeccion(destino);
    setDocId(null);
    setQInput("");
    setQ("");
    setNavAbierta(false);
  };
  const irAModulo = (id: string) => {
    setModuloId(id);
    irA("modulo");
  };
  const irACategoria = (categoria: string) => {
    setCategoriaActiva(categoria);
    irA("categoria");
  };
  const abrirDoc = (id: string) => setDocId(id);
  const abrirTermino = (slug: string) => {
    irA("glosario");
    setTerminoResaltado(slug);
  };
  const limpiarBusqueda = () => {
    setQInput("");
    setQ("");
    setTipoFiltro("todos");
    setEstadoFiltro("todos");
  };

  // Scroll + resaltado del término de glosario (pendiente o desde un enlace).
  useEffect(() => {
    if (!terminoResaltado || glosarioQ.isLoading) return;
    const t1 = window.setTimeout(() => {
      document
        .getElementById(`glosario-${terminoResaltado}`)
        ?.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 200);
    const t2 = window.setTimeout(() => setTerminoResaltado(null), 7000);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [terminoResaltado, glosarioQ.isLoading]);

  // ---- Contenido según estado ----

  let contenido: ReactNode;
  if (docId) {
    contenido = (
      <DocViewer
        docId={docId}
        esAdmin={esAdmin}
        onBack={() => setDocId(null)}
        onOpenDoc={abrirDoc}
        onOpenGlosario={(slug) => {
          if (slug) abrirTermino(slug);
          else irA("glosario");
        }}
      />
    );
  } else if (seccion === "glosario") {
    contenido = (
      <SeccionGlosario
        terminos={terminos}
        qInput={qInput}
        onQInput={setQInput}
        cargando={glosarioQ.isLoading}
        error={glosarioQ.isError ? (glosarioQ.error instanceof Error ? glosarioQ.error.message : null) : null}
        onReintentar={() => void glosarioQ.refetch()}
        resaltado={terminoResaltado}
        mapa={mapa}
        onModulo={irAModulo}
        onAbrirDoc={abrirDoc}
      />
    );
  } else if (enBusqueda) {
    contenido = (
      <ResultadosBusqueda
        listaQ={listaQ}
        q={q}
        tipoFiltro={tipoFiltro}
        estadoFiltro={estadoFiltro}
        onTipo={setTipoFiltro}
        onEstado={setEstadoFiltro}
        esAdmin={esAdmin}
        onAbrirDoc={abrirDoc}
        onLimpiar={limpiarBusqueda}
        onReintentar={() => void listaQ.refetch()}
      />
    );
  } else if (seccion === "modulo") {
    contenido = (
      <SeccionModulo
        modulo={moduloActivo}
        mapaCargando={mapaQ.isLoading}
        listaQ={listaQ}
        tipoFiltro={tipoFiltro}
        estadoFiltro={estadoFiltro}
        onTipo={setTipoFiltro}
        onEstado={setEstadoFiltro}
        esAdmin={esAdmin}
        onAbrirDoc={abrirDoc}
        onTermino={abrirTermino}
        terminos={terminos}
      />
    );
  } else if (seccion === "categoria") {
    contenido = (
      <SeccionCategoria
        categoria={categoriaActiva ?? ""}
        listaQ={listaQ}
        tipoFiltro={tipoFiltro}
        estadoFiltro={estadoFiltro}
        onTipo={setTipoFiltro}
        onEstado={setEstadoFiltro}
        esAdmin={esAdmin}
        onAbrirDoc={abrirDoc}
        onVolverInicio={() => irA("inicio")}
      />
    );
  } else if (seccion === "novedades") {
    contenido = (
      <SeccionNovedades docs={novedades} esAdmin={esAdmin} onAbrirDoc={abrirDoc} />
    );
  } else {
    contenido = (
      <SeccionInicio
        docs={docsNav}
        cargando={navDocsQ.isLoading}
        error={navDocsQ.isError ? (navDocsQ.error instanceof Error ? navDocsQ.error.message : null) : null}
        onReintentar={() => void navDocsQ.refetch()}
        mapa={mapa}
        terminos={terminos}
        novedades={novedades}
        esAdmin={esAdmin}
        onAbrirDoc={abrirDoc}
        onGlosario={() => irA("glosario")}
        onNovedades={() => irA("novedades")}
        onModulo={irAModulo}
        onCategoria={irACategoria}
      />
    );
  }

  const propsNav = {
    mapa,
    docsNav,
    totalTerminos: terminos.length,
    totalNovedades: novedades.length,
    seccion,
    docId,
    enCarga: mapaQ.isLoading || navDocsQ.isLoading,
    onInicio: () => irA("inicio"),
    onModulo: irAModulo,
    onGlosario: () => irA("glosario"),
    onNovedades: () => irA("novedades"),
  };

  return (
    <>
      <PageHeader
        title="Centro de ayuda"
        description="Manual completo de Nexo TI: documentación por módulo, glosario de conceptos y novedades de cada versión."
      />

      {/* Buscador prominente (debounce 250 ms) + acceso a la navegación en móvil */}
      <div className="flex items-center gap-2">
        <div className="relative max-w-xl flex-1">
          <Search
            className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            value={qInput}
            onChange={(e) => setQInput(e.target.value)}
            placeholder="Buscar en la documentación…"
            className="h-10 pl-9 pr-9"
            aria-label="Buscar en la documentación"
          />
          {qInput !== "" ? (
            <button
              type="button"
              onClick={() => {
                setQInput("");
                setQ("");
              }}
              aria-label="Limpiar la búsqueda"
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          ) : null}
        </div>
        <Button
          variant="outline"
          className="shrink-0 lg:hidden"
          onClick={() => setNavAbierta(true)}
          aria-label="Abrir la navegación del centro de ayuda"
        >
          <Layers className="h-4 w-4" aria-hidden="true" />
          <span className="hidden sm:inline">Explorar</span>
        </Button>
      </div>

      {/* Layout de dos columnas (sidebar + contenido) desde lg */}
      <div className="grid items-start gap-6 lg:grid-cols-[260px_minmax(0,1fr)]">
        <aside className="hidden lg:sticky lg:top-20 lg:block" aria-label="Navegación del centro de ayuda">
          <div className="rounded-xl border bg-card p-3">
            <NavAyuda {...propsNav} />
          </div>
        </aside>

        <section className="min-w-0 space-y-4" aria-label="Contenido del centro de ayuda">
          {contenido}
        </section>
      </div>

      {/* Navegación móvil: Sheet lateral con el mismo árbol */}
      <Sheet open={navAbierta} onOpenChange={setNavAbierta}>
        <SheetContent side="left" className="w-80 gap-0 overflow-y-auto p-0">
          <SheetHeader className="border-b p-4 text-left">
            <SheetTitle className="text-base">Centro de ayuda</SheetTitle>
            <SheetDescription>Navega por módulos, glosario y novedades.</SheetDescription>
          </SheetHeader>
          <div className="p-3">
            <NavAyuda {...propsNav} />
          </div>
        </SheetContent>
      </Sheet>
    </>
  );
}

// ==================== Navegación (sidebar desktop + Sheet móvil) ====================

function BotonNav({ icono: Icono, etiqueta, contador, activo, onClick }: {
  icono: LucideIcon;
  etiqueta: string;
  contador?: number;
  activo: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={activo ? "page" : undefined}
      className={cn(
        "flex min-h-9 w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        activo ? "bg-primary/10 font-medium text-primary" : "hover:bg-muted",
      )}
    >
      <Icono className="h-4 w-4 shrink-0 opacity-80" aria-hidden="true" />
      <span className="min-w-0 flex-1 truncate">{etiqueta}</span>
      {typeof contador === "number" && contador > 0 ? (
        <Badge variant="secondary" className="h-5 shrink-0 px-1.5 text-[11px] tabular-nums font-normal">
          {contador}
        </Badge>
      ) : null}
    </button>
  );
}

/** Mini badge del estado documental de un módulo (cruce mapa × docs). */
function EstadoModuloBadge({ estado }: { estado: HelpDocEstado | null }) {
  const conf =
    estado === "publicado"
      ? { clases: "border-nx-success/30 bg-nx-success/10 text-nx-success", etiqueta: "Publicado" }
      : estado === "borrador"
        ? { clases: "border-nx-warning/30 bg-nx-warning/10 text-nx-warning", etiqueta: "Borrador" }
        : estado === "desactualizado"
          ? { clases: "border-nx-danger/30 bg-nx-danger/10 text-nx-danger", etiqueta: "Desact." }
          : { clases: "border-border bg-muted text-muted-foreground", etiqueta: "Sin doc" };
  return (
    <Badge
      variant="outline"
      className={cn("h-5 shrink-0 px-1.5 text-[10px] font-normal leading-none", conf.clases)}
    >
      {conf.etiqueta}
    </Badge>
  );
}

function NavAyuda({
  mapa, docsNav, totalTerminos, totalNovedades, seccion, docId, enCarga,
  onInicio, onModulo, onGlosario, onNovedades,
}: {
  mapa: MapaFuncional | null;
  docsNav: HelpDocMeta[];
  totalTerminos: number;
  totalNovedades: number;
  seccion: Seccion;
  docId: string | null;
  enCarga: boolean;
  onInicio: () => void;
  onModulo: (id: string) => void;
  onGlosario: () => void;
  onNovedades: () => void;
}) {
  /** Grupos del mapa en orden de aparición, módulos dentro de cada grupo. */
  const grupos = useMemo(() => {
    if (!mapa) return [] as [string, MapaModulo[]][];
    const orden: string[] = [];
    const porGrupo = new Map<string, MapaModulo[]>();
    for (const mod of mapa.modulos) {
      const g = mod.grupo || "Otros";
      if (!porGrupo.has(g)) {
        porGrupo.set(g, []);
        orden.push(g);
      }
      porGrupo.get(g)!.push(mod);
    }
    return orden.map((g) => [g, porGrupo.get(g)!] as [string, MapaModulo[]]);
  }, [mapa]);

  /** Doc principal por módulo: id «modulo.<id>» (cruce con el listado). */
  const docPorModulo = useMemo(() => {
    const m = new Map<string, HelpDocMeta>();
    for (const d of docsNav) {
      if (d.id.startsWith("modulo.")) {
        const mid = d.id.slice("modulo.".length);
        if (!m.has(mid)) m.set(mid, d);
      }
    }
    return m;
  }, [docsNav]);

  return (
    <nav aria-label="Secciones y módulos" className="flex flex-col">
      <BotonNav icono={BookOpen} etiqueta="Inicio" activo={seccion === "inicio" && !docId} onClick={onInicio} />
      <Separator className="my-2" />
      <p className="mb-1 flex items-center gap-1.5 px-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        <Layers className="h-3.5 w-3.5" aria-hidden="true" /> Módulos
      </p>
      {enCarga ? (
        <div className="space-y-1.5 p-1" aria-busy="true">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="h-8 w-full" />
          ))}
        </div>
      ) : grupos.length === 0 ? (
        <p className="px-2 py-2 text-xs text-muted-foreground">
          El mapa funcional aún no está publicado.
        </p>
      ) : (
        // (v5.0.2) scroll nativo (.nx-scroll): el Viewport al 100 % del
        // ScrollArea de Radix pierde el recorte dentro del aside sticky y la
        // lista de módulos se montaba sobre Glosario y Novedades.
        <div className="nx-scroll max-h-96 overflow-y-auto pr-1.5">
          <div className="flex flex-col pr-2">
            {grupos.map(([grupo, mods]) => (
              <div key={grupo}>
                <p className="px-2 pb-1 pt-1.5 text-[11px] font-medium uppercase tracking-wide text-muted-foreground/80">
                  {grupo}
                </p>
                {mods.map((mod) => (
                  <button
                    key={mod.id}
                    type="button"
                    onClick={() => onModulo(mod.id)}
                    aria-current={seccion === "modulo" && !docId ? "page" : undefined}
                    title={`${mod.nombre} — ${mod.resumen}`}
                    className={cn(
                      "flex min-h-9 w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      seccion === "modulo" && !docId ? "bg-primary/10 font-medium text-primary" : "hover:bg-muted",
                    )}
                  >
                    <span className="min-w-0 flex-1 truncate">{mod.nombre}</span>
                    <EstadoModuloBadge estado={docPorModulo.get(mod.id)?.estado ?? null} />
                  </button>
                ))}
              </div>
            ))}
          </div>
        </div>
      )}
      <Separator className="my-2" />
      <BotonNav icono={Tag} etiqueta="Glosario" contador={totalTerminos} activo={seccion === "glosario" && !docId} onClick={onGlosario} />
      <BotonNav icono={Sparkles} etiqueta="Novedades" contador={totalNovedades} activo={seccion === "novedades" && !docId} onClick={onNovedades} />
    </nav>
  );
}

// ==================== Piezas compartidas de las listas ====================

/** Tarjeta de documento para listados (toda la tarjeta es clicable). Con `q`
 *  (búsqueda) resalta título y resumen y muestra el fragmento del cuerpo. */
function DocCard({ meta, esAdmin, onAbrir, q }: {
  meta: HelpDocMeta;
  esAdmin: boolean;
  onAbrir: () => void;
  q?: string;
}) {
  return (
    <article className="relative flex flex-col rounded-xl border bg-card p-4 shadow-sm transition-shadow hover:shadow-md">
      <div className="flex flex-wrap items-center gap-1.5">
        <CategoriaBadge categoria={meta.categoria} />
        <TipoDocBadge tipo={meta.tipo} esAdmin={esAdmin} />
        <EstadoDocBadge estado={meta.estado} />
        {meta.versionIntroducida ? (
          <Badge variant="outline" className="border-primary/25 bg-primary/5 text-primary">
            <Sparkles className="mr-0.5 h-3 w-3" aria-hidden="true" /> v{meta.versionIntroducida}
          </Badge>
        ) : null}
      </div>
      <h3 className="mt-2 font-semibold leading-snug">{resaltar(meta.titulo || meta.id, q)}</h3>
      {meta.resumen ? (
        <p className="mt-1 line-clamp-2 text-sm text-muted-foreground">{resaltar(meta.resumen, q)}</p>
      ) : null}
      {q && meta.fragmento ? (
        <p className="line-clamp-2 text-xs text-muted-foreground">{resaltar(meta.fragmento, q)}</p>
      ) : null}
      <p className="mt-auto flex items-center gap-1 pt-3 text-xs text-muted-foreground">
        <Clock className="h-3.5 w-3.5" aria-hidden="true" />
        Actualizado: {fmtDate(meta.ultimaActualizacion)}
      </p>
      <button
        type="button"
        onClick={onAbrir}
        aria-label={`Abrir el documento ${meta.titulo || meta.id}`}
        className="absolute inset-0 z-10 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
      >
        <span className="sr-only">Abrir el documento {meta.titulo || meta.id}</span>
      </button>
    </article>
  );
}

/** Chips de filtro por tipo (ToggleGroup) y estado (Select). */
function FiltrosDocsBar({ tipo, estado, onTipo, onEstado }: {
  tipo: FiltroTipo;
  estado: FiltroEstado;
  onTipo: (t: FiltroTipo) => void;
  onEstado: (e: FiltroEstado) => void;
}) {
  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
      <ToggleGroup
        type="single"
        variant="outline"
        size="sm"
        value={tipo}
        onValueChange={(v) => {
          if (v) onTipo(v as FiltroTipo);
        }}
        aria-label="Filtrar por tipo de documento"
      >
        <ToggleGroupItem value="todos">Todos</ToggleGroupItem>
        <ToggleGroupItem value="usuario">Usuario</ToggleGroupItem>
        <ToggleGroupItem value="administracion">Administración</ToggleGroupItem>
      </ToggleGroup>
      <Select value={estado} onValueChange={(v) => onEstado(v as FiltroEstado)}>
        <SelectTrigger size="sm" className="sm:w-52" aria-label="Filtrar por estado">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="todos">Todos los estados</SelectItem>
          <SelectItem value="publicado">Publicado</SelectItem>
          <SelectItem value="borrador">Borrador</SelectItem>
          <SelectItem value="desactualizado">Desactualizado</SelectItem>
        </SelectContent>
      </Select>
    </div>
  );
}

/** Query de listado de docs (búsqueda/módulo/categoría) reutilizada por secciones. */
type ListaDocsQuery = UseQueryResult<{ docs: HelpDocMeta[] }, Error>;

/** Grid de tarjetas según el estado de la query de listado. `q` (opcional,
 *  solo búsqueda) activa el resaltado; sin `q` el render es idéntico al de
 *  siempre (módulo/categoría/novedades no la pasan). */
function GridDocs({ listaQ, esAdmin, onAbrirDoc, vacio, onReintentar, q }: {
  listaQ: ListaDocsQuery;
  esAdmin: boolean;
  onAbrirDoc: (id: string) => void;
  vacio: { titulo: string; descripcion: string; accion?: ReactNode };
  onReintentar: () => void;
  q?: string;
}) {
  const docs = listaQ.data?.docs ?? [];
  if (listaQ.isLoading) {
    return (
      <div className="grid gap-3 sm:grid-cols-2" aria-busy="true">
        {Array.from({ length: 4 }).map((_, i) => (
          <Skeleton key={i} className="h-40 w-full rounded-xl" />
        ))}
      </div>
    );
  }
  if (listaQ.isError) {
    return (
      <EmptyState
        icon={<FileText aria-hidden="true" />}
        title="No se pudo cargar la documentación"
        description={listaQ.error instanceof Error ? listaQ.error.message : "Error desconocido"}
        action={
          <Button variant="outline" size="sm" onClick={onReintentar}>
            Reintentar
          </Button>
        }
      />
    );
  }
  if (docs.length === 0) {
    return <EmptyState icon={<FileText aria-hidden="true" />} title={vacio.titulo} description={vacio.descripcion} action={vacio.accion} />;
  }
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {docs.map((meta) => (
        <DocCard key={meta.id} meta={meta} esAdmin={esAdmin} onAbrir={() => onAbrirDoc(meta.id)} q={q} />
      ))}
    </div>
  );
}

// ==================== Resultados de búsqueda ====================

function ResultadosBusqueda({ listaQ, q, tipoFiltro, estadoFiltro, onTipo, onEstado, esAdmin, onAbrirDoc, onLimpiar, onReintentar }: {
  listaQ: ListaDocsQuery;
  q: string;
  tipoFiltro: FiltroTipo;
  estadoFiltro: FiltroEstado;
  onTipo: (t: FiltroTipo) => void;
  onEstado: (e: FiltroEstado) => void;
  esAdmin: boolean;
  onAbrirDoc: (id: string) => void;
  onLimpiar: () => void;
  onReintentar: () => void;
}) {
  const total = listaQ.data?.docs.length ?? 0;
  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <h2 className="text-lg font-semibold tracking-tight">Resultados de búsqueda</h2>
          <p className="mt-0.5 text-sm text-muted-foreground">
            {listaQ.isLoading
              ? "Buscando en la documentación…"
              : `${total} ${total === 1 ? "documento coincide" : "documentos coinciden"} con «${q.trim()}»`}
          </p>
        </div>
        <FiltrosDocsBar tipo={tipoFiltro} estado={estadoFiltro} onTipo={onTipo} onEstado={onEstado} />
      </div>
      <GridDocs
        listaQ={listaQ}
        esAdmin={esAdmin}
        onAbrirDoc={onAbrirDoc}
        onReintentar={onReintentar}
        q={q}
        vacio={{
          titulo: "Sin resultados",
          descripcion:
            tipoFiltro !== "todos" || estadoFiltro !== "todos"
              ? "Ningún documento coincide con la búsqueda y los filtros activos. Prueba a limpiarlos."
              : "Ningún documento coincide con tu búsqueda. Prueba con otras palabras clave.",
          accion: (
            <Button variant="outline" size="sm" onClick={onLimpiar}>
              <X className="h-4 w-4" aria-hidden="true" /> Limpiar búsqueda y filtros
            </Button>
          ),
        }}
      />
    </div>
  );
}

// ==================== Sección: módulo del mapa ====================

function SeccionModulo({ modulo, mapaCargando, listaQ, tipoFiltro, estadoFiltro, onTipo, onEstado, esAdmin, onAbrirDoc, onTermino, terminos }: {
  modulo: MapaModulo | null;
  mapaCargando: boolean;
  listaQ: ListaDocsQuery;
  tipoFiltro: FiltroTipo;
  estadoFiltro: FiltroEstado;
  onTipo: (t: FiltroTipo) => void;
  onEstado: (e: FiltroEstado) => void;
  esAdmin: boolean;
  onAbrirDoc: (id: string) => void;
  onTermino: (slug: string) => void;
  terminos: GlossaryTerm[];
}) {
  if (mapaCargando) {
    return (
      <div className="space-y-4" aria-busy="true">
        <Skeleton className="h-28 w-full rounded-xl" />
        <Skeleton className="h-10 w-full" />
        <div className="grid gap-3 sm:grid-cols-2">
          {Array.from({ length: 2 }).map((_, i) => (
            <Skeleton key={i} className="h-40 w-full rounded-xl" />
          ))}
        </div>
      </div>
    );
  }
  if (!modulo) {
    return (
      <EmptyState
        icon={<Layers aria-hidden="true" />}
        title="Módulo no disponible"
        description="El mapa funcional aún no está publicado o este módulo no existe. Vuelve a intentarlo más tarde."
      />
    );
  }

  const conceptos = terminos.filter((t) => Array.isArray(t.modulos) && t.modulos.includes(modulo.id));

  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="p-4 sm:p-6">
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge variant="outline" className={tonoGrupo(modulo.grupo)}>{modulo.grupo || "Módulo"}</Badge>
            {modulo.versionIntroducida ? (
              <Badge variant="outline" className="border-border bg-muted/60 text-muted-foreground">
                Desde v{modulo.versionIntroducida}
              </Badge>
            ) : null}
            {modulo.roles.map((rol) => (
              <Badge key={rol} variant="secondary" className="font-normal">
                {ETIQUETA_ROL[rol] ?? rol}
              </Badge>
            ))}
          </div>
          <h2 className="mt-2 text-xl font-semibold tracking-tight">{modulo.nombre}</h2>
          {modulo.resumen ? (
            <p className="mt-1 max-w-3xl text-sm text-muted-foreground">{modulo.resumen}</p>
          ) : null}
        </CardContent>
      </Card>

      {conceptos.length > 0 ? (
        <section aria-label="Conceptos clave del módulo" className="rounded-xl border bg-card p-4">
          <h3 className="flex items-center gap-1.5 text-sm font-semibold">
            <Tag className="h-4 w-4 text-muted-foreground" aria-hidden="true" /> Conceptos clave
          </h3>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {conceptos.map((t) => (
              <button
                key={t.slug}
                type="button"
                onClick={() => onTermino(t.slug)}
                aria-label={`Ver el término ${t.termino} en el glosario`}
                className="rounded-full border bg-background px-2.5 py-1 text-xs font-medium text-foreground/90 transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {t.termino}
              </button>
            ))}
          </div>
        </section>
      ) : null}

      <FiltrosDocsBar tipo={tipoFiltro} estado={estadoFiltro} onTipo={onTipo} onEstado={onEstado} />

      <GridDocs
        listaQ={listaQ}
        esAdmin={esAdmin}
        onAbrirDoc={onAbrirDoc}
        onReintentar={() => void listaQ.refetch()}
        vacio={{
          titulo: "Sin documentos para este módulo",
          descripcion:
            "La documentación de este módulo está en preparación. Prueba a quitar los filtros o consulta el módulo más adelante.",
          accion:
            tipoFiltro !== "todos" || estadoFiltro !== "todos" ? (
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  onTipo("todos");
                  onEstado("todos");
                }}
              >
                <X className="h-4 w-4" aria-hidden="true" /> Quitar filtros
              </Button>
            ) : undefined,
        }}
      />
    </div>
  );
}

// ==================== Sección: categoría (desde las tarjetas de Inicio) ====================

function SeccionCategoria({ categoria, listaQ, tipoFiltro, estadoFiltro, onTipo, onEstado, esAdmin, onAbrirDoc, onVolverInicio }: {
  categoria: string;
  listaQ: ListaDocsQuery;
  tipoFiltro: FiltroTipo;
  estadoFiltro: FiltroEstado;
  onTipo: (t: FiltroTipo) => void;
  onEstado: (e: FiltroEstado) => void;
  esAdmin: boolean;
  onAbrirDoc: (id: string) => void;
  onVolverInicio: () => void;
}) {
  return (
    <div className="space-y-4">
      <Button variant="ghost" size="sm" onClick={onVolverInicio} className="-ml-2 text-muted-foreground hover:text-foreground">
        <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Inicio
      </Button>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <h2 className="text-lg font-semibold tracking-tight">Categoría</h2>
          <div className="mt-1 flex items-center gap-2">
            <CategoriaBadge categoria={categoria} />
            <span className="text-sm text-muted-foreground">
              {listaQ.isLoading ? "Cargando…" : `${listaQ.data?.docs.length ?? 0} ${listaQ.data?.docs.length === 1 ? "documento" : "documentos"}`}
            </span>
          </div>
        </div>
        <FiltrosDocsBar tipo={tipoFiltro} estado={estadoFiltro} onTipo={onTipo} onEstado={onEstado} />
      </div>
      <GridDocs
        listaQ={listaQ}
        esAdmin={esAdmin}
        onAbrirDoc={onAbrirDoc}
        onReintentar={() => void listaQ.refetch()}
        vacio={{
          titulo: "Sin documentos en esta categoría",
          descripcion: "Ningún documento de esta categoría pasa los filtros activos.",
          accion:
            tipoFiltro !== "todos" || estadoFiltro !== "todos" ? (
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  onTipo("todos");
                  onEstado("todos");
                }}
              >
                <X className="h-4 w-4" aria-hidden="true" /> Quitar filtros
              </Button>
            ) : undefined,
        }}
      />
    </div>
  );
}

// ==================== Sección: glosario ====================

function SeccionGlosario({ terminos, qInput, onQInput, cargando, error, onReintentar, resaltado, mapa, onModulo, onAbrirDoc }: {
  terminos: GlossaryTerm[];
  qInput: string;
  onQInput: (v: string) => void;
  cargando: boolean;
  error: string | null;
  onReintentar: () => void;
  resaltado: string | null;
  mapa: MapaFuncional | null;
  onModulo: (id: string) => void;
  onAbrirDoc: (id: string) => void;
}) {
  const q = normalizar(qInput);
  const filtrados = useMemo(() => {
    const base = q
      ? terminos.filter((t) =>
          normalizar(`${t.termino} ${t.definicion} ${t.slug} ${t.modulos.join(" ")}`).includes(q),
        )
      : terminos;
    return [...base].sort((a, b) => a.termino.localeCompare(b.termino, "es"));
  }, [terminos, q]);

  const infoModulo = (id: string): { nombre: string; grupo: string } => {
    const m = mapa?.modulos.find((x) => x.id === id);
    return { nombre: m?.nombre ?? id, grupo: m?.grupo ?? "" };
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <h2 className="text-lg font-semibold tracking-tight">Glosario</h2>
          <p className="mt-0.5 text-sm text-muted-foreground">
            {cargando
              ? "Cargando términos…"
              : `${filtrados.length} ${filtrados.length === 1 ? "término" : "términos"}${q ? ` para «${qInput.trim()}»` : ""}`}
          </p>
        </div>
        <div className="relative sm:w-72">
          <Search className="absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input
            value={qInput}
            onChange={(e) => onQInput(e.target.value)}
            placeholder="Buscar término o definición…"
            className="pl-8 pr-8"
            aria-label="Buscar en el glosario"
          />
          {qInput !== "" ? (
            <button
              type="button"
              onClick={() => onQInput("")}
              aria-label="Limpiar el filtro del glosario"
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          ) : null}
        </div>
      </div>

      {cargando ? (
        <div className="grid gap-3 md:grid-cols-2" aria-busy="true">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-32 w-full rounded-xl" />
          ))}
        </div>
      ) : error ? (
        <EmptyState
          icon={<Tag aria-hidden="true" />}
          title="No se pudo cargar el glosario"
          description={error}
          action={
            <Button variant="outline" size="sm" onClick={onReintentar}>
              Reintentar
            </Button>
          }
        />
      ) : filtrados.length === 0 ? (
        terminos.length === 0 ? (
          <EmptyState
            icon={<Tag aria-hidden="true" />}
            title="El glosario está siendo preparado"
            description="Los términos y conceptos del sistema se publicarán aquí muy pronto."
          />
        ) : (
          <EmptyState
            icon={<Tag aria-hidden="true" />}
            title="Ningún término coincide"
            description="Prueba con otra palabra o limpia el filtro del glosario."
            action={
              <Button variant="outline" size="sm" onClick={() => onQInput("")}>
                <X className="h-4 w-4" aria-hidden="true" /> Limpiar filtro
              </Button>
            }
          />
        )
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {filtrados.map((t) => {
            const activo = resaltado === t.slug;
            return (
              <article
                key={t.slug}
                id={`glosario-${t.slug}`}
                aria-current={activo ? "true" : undefined}
                className={cn(
                  "flex flex-col rounded-xl border bg-card p-4 shadow-sm transition-colors",
                  activo && "border-primary bg-primary/5 ring-2 ring-primary/30",
                )}
              >
                <div className="flex items-start justify-between gap-2">
                  <h3 className="font-semibold leading-snug">{t.termino}</h3>
                  {t.versionIntroducida ? (
                    <Badge variant="outline" className="border-primary/25 bg-primary/5 text-primary">
                      v{t.versionIntroducida}
                    </Badge>
                  ) : null}
                </div>
                <p className="mt-1.5 text-sm text-muted-foreground">{t.definicion}</p>
                <div className="mt-auto flex flex-wrap items-center gap-1.5 pt-3">
                  {t.tipo ? (
                    <Badge variant="secondary" className="font-normal">{mayusculaInicial(t.tipo)}</Badge>
                  ) : null}
                  {t.modulos.map((mid) => {
                    const info = infoModulo(mid);
                    return (
                      <button
                        key={mid}
                        type="button"
                        onClick={() => onModulo(mid)}
                        aria-label={`Ver la documentación del módulo ${info.nombre}`}
                        className={cn(
                          "rounded-md border px-2 py-0.5 text-xs font-medium transition-opacity hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                          tonoGrupo(info.grupo),
                        )}
                      >
                        {info.nombre}
                      </button>
                    );
                  })}
                  {t.verMas ? (
                    t.verMas.startsWith("http") ? (
                      <a
                        href={t.verMas}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="ml-auto text-xs font-medium text-primary underline underline-offset-2"
                      >
                        Ver más
                      </a>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          if (t.verMas) onAbrirDoc(t.verMas);
                        }}
                        className="ml-auto rounded-md px-1 text-xs font-medium text-primary underline underline-offset-2 transition-colors hover:text-primary/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        Ver documento
                      </button>
                    )
                  ) : null}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ==================== Sección: novedades ====================

function SeccionNovedades({ docs, esAdmin, onAbrirDoc }: {
  docs: HelpDocMeta[];
  esAdmin: boolean;
  onAbrirDoc: (id: string) => void;
}) {
  /** Agrupa por versionIntroducida (desc) preservando el orden interno. */
  const grupos = useMemo(() => {
    const m = new Map<string, HelpDocMeta[]>();
    for (const d of docs) {
      const v = d.versionIntroducida || "?";
      if (!m.has(v)) m.set(v, []);
      m.get(v)!.push(d);
    }
    return [...m.entries()].sort((a, b) => compararVersiones(b[0], a[0]));
  }, [docs]);

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold tracking-tight">Novedades</h2>
        <p className="mt-0.5 text-sm text-muted-foreground">
          Funcionalidades y cambios introducidos desde la versión {NOVEDADES_DESDE}.
        </p>
      </div>
      {docs.length === 0 ? (
        <EmptyState
          icon={<Sparkles aria-hidden="true" />}
          title="Sin novedades registradas"
          description={`Aún no hay documentación marcada con versión ${NOVEDADES_DESDE} o superior. Las novedades aparecerán aquí cuando se publiquen.`}
        />
      ) : (
        grupos.map(([version, docsVersion]) => (
          <section key={version} aria-label={`Novedades de la versión ${version}`} className="space-y-3">
            <div className="flex items-center gap-2">
              <Badge variant="outline" className="border-primary/25 bg-primary/10 text-primary">
                <Sparkles className="mr-0.5 h-3 w-3" aria-hidden="true" /> Nuevo en {version}
              </Badge>
              <span className="text-xs text-muted-foreground">
                {docsVersion.length} {docsVersion.length === 1 ? "documento" : "documentos"}
              </span>
              <Separator className="flex-1" />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              {docsVersion.map((meta) => (
                <DocCard key={meta.id} meta={meta} esAdmin={esAdmin} onAbrir={() => onAbrirDoc(meta.id)} />
              ))}
            </div>
          </section>
        ))
      )}
    </div>
  );
}

// ==================== Sección: inicio ====================

/** Heurística de destacados: primeros pasos · roles · novedades. */
function puntuarDestacado(d: HelpDocMeta): number {
  const blob = normalizar(`${d.id} ${d.titulo} ${d.palabrasClave.join(" ")}`);
  let p = 0;
  if (/(^|[^a-z])primer/.test(blob) || blob.includes("empezar") || blob.includes("comenzar") || blob.includes("introduccion")) p += 3;
  if (/(^|[^a-z])rol(es)?([^a-z]|$)/.test(blob)) p += 2;
  if (blob.includes("novedad")) p += 1;
  if (d.estado === "publicado") p += 1;
  return p;
}

function TarjetaRapida({ icono: Icono, titulo, descripcion, onClick, deshabilitada }: {
  icono: LucideIcon;
  titulo: string;
  descripcion: string;
  onClick?: () => void;
  deshabilitada?: boolean;
}) {
  const clases =
    "group flex flex-col items-start gap-2 rounded-xl border bg-card p-4 text-left shadow-sm transition-shadow focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
  if (!onClick || deshabilitada) {
    return (
      <div className={clases}>
        <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-muted text-muted-foreground">
          <Icono className="h-4.5 w-4.5" aria-hidden="true" />
        </div>
        <div>
          <p className="text-sm font-semibold">{titulo}</p>
          <p className="mt-0.5 text-xs text-muted-foreground">{descripcion}</p>
        </div>
      </div>
    );
  }
  return (
    <button type="button" onClick={onClick} className={cn(clases, "hover:shadow-md")}>
      <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary/10 text-primary ring-1 ring-primary/15">
        <Icono className="h-4.5 w-4.5" aria-hidden="true" />
      </div>
      <div>
        <p className="text-sm font-semibold">{titulo}</p>
        <p className="mt-0.5 text-xs text-muted-foreground">{descripcion}</p>
      </div>
    </button>
  );
}

function SeccionInicio({ docs, cargando, error, onReintentar, mapa, terminos, novedades, esAdmin, onAbrirDoc, onGlosario, onNovedades, onModulo, onCategoria }: {
  docs: HelpDocMeta[];
  cargando: boolean;
  error: string | null;
  onReintentar: () => void;
  mapa: MapaFuncional | null;
  terminos: GlossaryTerm[];
  novedades: HelpDocMeta[];
  esAdmin: boolean;
  onAbrirDoc: (id: string) => void;
  onGlosario: () => void;
  onNovedades: () => void;
  onModulo: (id: string) => void;
  onCategoria: (categoria: string) => void;
}) {
  /** Documentos por categoría, en orden fijo + desconocidas al final. */
  const porCategoria = useMemo(() => {
    const m = new Map<string, HelpDocMeta[]>();
    for (const d of docs) {
      const k = d.categoria || "Sin categoría";
      if (!m.has(k)) m.set(k, []);
      m.get(k)!.push(d);
    }
    const conocidas = ["Operación", "Recursos", "Gestión", "Sistema", "Acceso", "Portal", "Productividad", "Guías"]
      .filter((c) => m.has(c))
      .map((c) => [c, m.get(c)!] as [string, HelpDocMeta[]]);
    const extra = [...m.entries()]
      .filter(([c]) => !conocidas.some(([k]) => k === c))
      .map(([c, lista]) => [c, lista] as [string, HelpDocMeta[]]);
    return [...conocidas, ...extra];
  }, [docs]);

  // Destacados (primeros pasos · roles · novedades). Sin useMemo manual: el
  // React Compiler memoiza automáticamente este cálculo puro.
  const conPuntaje = docs
    .map((d) => ({ d, p: puntuarDestacado(d) }))
    .filter((x) => x.p >= 2)
    .sort((a, b) => b.p - a.p || a.d.id.localeCompare(b.d.id, "es"));
  const destacados =
    conPuntaje.length > 0
      ? conPuntaje.slice(0, 6).map((x) => x.d)
      : [...docs]
          .filter((d) => d.estado === "publicado")
          .sort((a, b) => b.ultimaActualizacion.localeCompare(a.ultimaActualizacion))
          .slice(0, 3);

  if (cargando) {
    return (
      <div className="space-y-4" aria-busy="true">
        <Skeleton className="h-24 w-full rounded-xl" />
        <div className="grid gap-3 sm:grid-cols-3">
          {Array.from({ length: 3 }).map((_, i) => (
            <Skeleton key={i} className="h-24 w-full rounded-xl" />
          ))}
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-40 w-full rounded-xl" />
          ))}
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <EmptyState
        icon={<BookOpen aria-hidden="true" />}
        title="No se pudo cargar la documentación"
        description={error}
        action={
          <Button variant="outline" size="sm" onClick={onReintentar}>
            Reintentar
          </Button>
        }
      />
    );
  }

  return (
    <div className="space-y-6">
      {/* Bienvenida */}
      <Card>
        <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:p-6">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary ring-1 ring-primary/20">
            <CircleHelp className="h-5 w-5" aria-hidden="true" />
          </div>
          <div className="min-w-0 flex-1">
            <h2 className="text-lg font-semibold tracking-tight">Bienvenido al Centro de ayuda</h2>
            <p className="mt-0.5 text-sm text-muted-foreground">
              {mapa
                ? `Manual de Nexo TI: ${docs.length} ${docs.length === 1 ? "documento" : "documentos"}, ${terminos.length} ${terminos.length === 1 ? "término" : "términos"} y ${mapa.modulos.length} módulos del mapa funcional.`
                : "Busca en la documentación, navega por módulos o consulta el glosario de conceptos."}
            </p>
          </div>
        </CardContent>
      </Card>

      {docs.length === 0 ? (
        <EmptyState
          icon={<BookOpen aria-hidden="true" />}
          title="La documentación está siendo publicada"
          description="Estamos redactando el manual de cada módulo. Mientras tanto puedes explorar el mapa de módulos desde el panel lateral."
          action={
            mapa && mapa.modulos.length > 0 ? (
              <Button variant="outline" size="sm" onClick={() => onModulo(mapa.modulos[0]!.id)}>
                <Layers className="h-4 w-4" aria-hidden="true" /> Explorar los módulos
              </Button>
            ) : undefined
          }
        />
      ) : (
        <>
          {/* Accesos rápidos */}
          <div className="grid gap-3 sm:grid-cols-3">
            <TarjetaRapida
              icono={Tag}
              titulo="Glosario"
              descripcion={`${terminos.length} ${terminos.length === 1 ? "término definido" : "términos definidos"}`}
              onClick={onGlosario}
            />
            <TarjetaRapida
              icono={Sparkles}
              titulo="Novedades"
              descripcion={`${novedades.length} ${novedades.length === 1 ? "cambio" : "cambios"} desde v${NOVEDADES_DESDE}`}
              onClick={onNovedades}
            />
            <TarjetaRapida
              icono={Layers}
              titulo="Módulos"
              descripcion={mapa ? `${mapa.modulos.length} módulos del mapa funcional` : "Mapa en preparación"}
              onClick={mapa && mapa.modulos.length > 0 ? () => onModulo(mapa.modulos[0]!.id) : undefined}
              deshabilitada={!mapa || mapa.modulos.length === 0}
            />
          </div>

          {/* Destacados: primeros pasos, roles, novedades */}
          {destacados.length > 0 ? (
            <section aria-label="Documentos destacados" className="space-y-3">
              <div className="flex items-center gap-2">
                <h2 className="text-base font-semibold tracking-tight">Empieza aquí</h2>
                <Separator className="flex-1" />
              </div>
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {destacados.map((meta) => (
                  <DocCard key={meta.id} meta={meta} esAdmin={esAdmin} onAbrir={() => onAbrirDoc(meta.id)} />
                ))}
              </div>
            </section>
          ) : null}

          {/* Documentación por categoría */}
          {porCategoria.length > 0 ? (
            <section aria-label="Documentación por categoría" className="space-y-3">
              <div className="flex items-center gap-2">
                <h2 className="text-base font-semibold tracking-tight">Explora por categoría</h2>
                <Separator className="flex-1" />
              </div>
              <div className="grid gap-3 md:grid-cols-2">
                {porCategoria.map(([categoria, docsCat]) => (
                  <Card key={categoria}>
                    <CardContent className="p-4">
                      <div className="flex items-center justify-between gap-2">
                        <CategoriaBadge categoria={categoria} />
                        <Badge variant="secondary" className="tabular-nums font-normal">
                          {docsCat.length}
                        </Badge>
                      </div>
                      <ul className="mt-3 space-y-0.5">
                        {docsCat.slice(0, 6).map((d) => (
                          <li key={d.id}>
                            <button
                              type="button"
                              onClick={() => onAbrirDoc(d.id)}
                              className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                            >
                              <FileText className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                              <span className="min-w-0 flex-1 truncate">{d.titulo || d.id}</span>
                              {d.tipo === "administracion" && !esAdmin ? (
                                <Lock className="h-3 w-3 shrink-0 text-muted-foreground" aria-label="Requiere rol de administrador" />
                              ) : null}
                            </button>
                          </li>
                        ))}
                        {docsCat.length > 6 ? (
                          <li>
                            <button
                              type="button"
                              onClick={() => onCategoria(categoria)}
                              className="w-full rounded-md px-2 py-1.5 text-left text-sm font-medium text-primary transition-colors hover:bg-primary/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                            >
                              Ver los {docsCat.length} documentos de {categoria}
                            </button>
                          </li>
                        ) : null}
                      </ul>
                    </CardContent>
                  </Card>
                ))}
              </div>
            </section>
          ) : null}
        </>
      )}
    </div>
  );
}
