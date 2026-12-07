"use client";
// Nexo TI — ContextualHelp: botón «Ayuda» para el header de cada vista
// (nivel 2 del sistema de ayuda integrada). Abre un Sheet (derecha en
// escritorio, hoja inferior en móvil) que explica DÓNDE está el usuario
// (módulo, grupo, desde qué versión), QUÉ puede hacer según su rol (viñetas
// del mapa funcional filtradas), los conceptos clave del módulo y el estado
// de su documentación. MAIN (T706) lo monta en las vistas:
//   <ContextualHelp modulo="tickets" />
// (v4.5.1, RF-129)

import { useMemo, useState } from "react";
import { BookOpen, Check, CircleHelp } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { useIsMobile } from "@/hooks/use-mobile";
import { HelpApiError, useContextoAyuda } from "@/hooks/use-help";
import { useHelpStore } from "@/lib/nexoti/help-store";
import type { ContextualHelpPayload } from "@/lib/nexoti/help/types";
import { useAuth } from "@/lib/nexoti/use-auth";
import { cn } from "@/lib/utils";
import { HelpTerm } from "./help-term";

/**
 * Fallback cuando el módulo no tiene doc publicado: el store compartido solo
 * expone abrirDoc(docId), así que se abre la guía "primeros pasos" (existirá
 * tras T703) como puerta de entrada al Centro de ayuda. Pendiente de que
 * MAIN (T706) decida otro destino — decisión documentada a propósito.
 */
const FALLBACK_CENTRO = "guia.primeros-pasos";

/** "chat-flotante" → "Chat flotante": el payload de relacionados solo trae
 *  ids del mapa; se humanizan para los chips. */
function humanizarId(id: string): string {
  const limpio = id.trim();
  if (!limpio) return "";
  return limpio
    .split(/[-_.]+/)
    .filter(Boolean)
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
    .join(" ");
}

interface ContextualHelpProps {
  /** id del módulo en el mapa funcional (ej. "tickets"). */
  modulo: string;
  className?: string;
}

export function ContextualHelp({ modulo, className }: ContextualHelpProps) {
  const [open, setOpen] = useState(false);
  const isMobile = useIsMobile();
  const { session } = useAuth();
  const abrirDoc = useHelpStore((s) => s.abrirDoc);
  const consulta = useContextoAyuda(modulo);

  // Rol actual (admin | agente | solicitante). El admin ve TODO; el resto,
  // solo las viñetas cuyo array roles lo incluye. Sin rol conocido (sesión
  // aún resolviendo) se muestran todas: la API ya exige sesión, es un estado
  // transitorio sin efecto práctico.
  const rol = session?.role.toLowerCase() ?? "";
  const esAdmin = rol === "admin";

  const acciones = useMemo(() => {
    const todas = consulta.data?.quePuedesHacer ?? [];
    if (esAdmin || !rol) return todas;
    return todas.filter((a) => a.roles.includes(rol));
  }, [consulta.data, esAdmin, rol]);

  // Nombre para title/aria-label del botón: del payload si ya cargó; si no,
  // el id humanizado — nunca queda vacío ni en "undefined".
  const nombreModulo =
    consulta.data?.modulo.nombre?.trim() || humanizarId(modulo) || modulo;

  // 404 = módulo fuera del mapa (o mapa aún sin escribir): mensaje honesto,
  // no un error de red con reintento.
  const es404 = consulta.error instanceof HelpApiError && consulta.error.status === 404;

  if (!modulo) {
    return null; // defensivo: sin módulo no hay nada que ayudar
  }

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      {/* Botón compacto y discreto (outline, como el resto de acciones de los
          headers de las vistas — ver PageHeader en page-parts.tsx). En ≤sm
          queda solo el icono; el aria-label mantiene el nombre accesible.
          Es un botón normal focusable: no interfiere con los atajos global. */}
      <SheetTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className={className}
          title={`Ayuda de ${nombreModulo}`}
          aria-label={`Ayuda de ${nombreModulo}`}
        >
          <CircleHelp className="h-4 w-4" aria-hidden="true" />
          <span className="hidden sm:inline">Ayuda</span>
        </Button>
      </SheetTrigger>

      {/* Derecha en escritorio, hoja inferior en móvil (patrón useIsMobile de
          la app): el contenido del Sheet solo se pinta al abrir, cuando el
          breakpoint ya está resuelto. */}
      <SheetContent
        side={isMobile ? "bottom" : "right"}
        className={cn(
          "flex flex-col gap-0 overflow-hidden p-0",
          isMobile ? "h-[85vh] rounded-t-xl" : "w-full sm:max-w-md",
        )}
      >
        {isMobile && (
          <div
            className="mx-auto mt-2 h-1 w-10 shrink-0 rounded-full bg-border"
            aria-hidden="true"
          />
        )}

        {consulta.isPending ? (
          <AyudaSkeleton />
        ) : consulta.isError ? (
          <AyudaError
            es404={es404}
            mensaje={consulta.error instanceof Error ? consulta.error.message : ""}
            modulo={modulo}
            onRetry={() => void consulta.refetch()}
          />
        ) : consulta.data ? (
          <AyudaCuerpo
            data={consulta.data}
            acciones={acciones}
            hayRol={!!rol}
            onAbrirDoc={(docId) => {
              abrirDoc(docId);
              setOpen(false); // cierra el sheet; MAIN navega al Centro de ayuda
            }}
          />
        ) : null}
      </SheetContent>
    </Sheet>
  );
}

// ---------- Estados del Sheet ----------

/** Carga: esqueleto con la silueta del panel (cabecera, viñetas, botón). */
function AyudaSkeleton() {
  return (
    <div className="flex-1 space-y-6 overflow-y-auto p-5 [scrollbar-width:thin]" aria-busy="true">
      <SheetTitle className="sr-only">Cargando ayuda</SheetTitle>
      <SheetDescription className="sr-only">
        Cargando la ayuda contextual del módulo
      </SheetDescription>
      <div className="space-y-3">
        <Skeleton className="h-6 w-3/4" />
        <div className="flex gap-2">
          <Skeleton className="h-5 w-20" />
          <Skeleton className="h-5 w-24" />
        </div>
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-11/12" />
      </div>
      <div className="space-y-3">
        <Skeleton className="h-4 w-44" />
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-10/12" />
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-9/12" />
      </div>
      <Skeleton className="h-10 w-full" />
    </div>
  );
}

/** Error (404 honesto o fallo de red/servidor con reintento). */
function AyudaError({
  es404,
  mensaje,
  modulo,
  onRetry,
}: {
  es404: boolean;
  mensaje: string;
  modulo: string;
  onRetry: () => void;
}) {
  return (
    <div className="flex-1 overflow-y-auto p-5">
      <SheetTitle className="sr-only">Ayuda no disponible</SheetTitle>
      <SheetDescription className="sr-only">
        No se pudo mostrar la ayuda contextual
      </SheetDescription>
      {es404 ? (
        <div className="flex flex-col items-center gap-3 rounded-lg border border-dashed p-8 text-center">
          <CircleHelp className="h-8 w-8 text-muted-foreground" aria-hidden="true" />
          <p className="text-sm font-medium">No hay ayuda contextual para este módulo</p>
          <p className="text-xs text-muted-foreground">
            «{modulo}» no aparece en el mapa funcional.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          <Alert variant="destructive">
            <CircleHelp aria-hidden="true" />
            <AlertTitle>No se pudo cargar la ayuda</AlertTitle>
            <AlertDescription>
              {mensaje || "Error de red o del servidor. Revisa tu conexión e inténtalo de nuevo."}
            </AlertDescription>
          </Alert>
          <Button type="button" variant="outline" size="sm" onClick={onRetry}>
            Reintentar
          </Button>
        </div>
      )}
    </div>
  );
}

// ---------- Contenido cargado ----------

function AyudaCuerpo({
  data,
  acciones,
  hayRol,
  onAbrirDoc,
}: {
  data: ContextualHelpPayload;
  /** quePuedesHacer ya filtrada por rol (el admin recibe todo). */
  acciones: { texto: string; roles: string[] }[];
  hayRol: boolean;
  onAbrirDoc: (docId: string) => void;
}) {
  // Normalización defensiva ante payloads degradados: los arrays del
  // contrato pueden llegar ausentes y el componente no debe romper.
  const conceptos = Array.isArray(data.conceptos) ? data.conceptos : [];
  const relacionados = Array.isArray(data.relacionados) ? data.relacionados.filter(Boolean) : [];
  // const local: el narrowing de docId a string sobrevive al closure.
  const docId = data.docId ?? null;

  return (
    <>
      <SheetHeader className="shrink-0 gap-3 border-b p-5">
        <SheetTitle className="text-left text-lg leading-snug">
          Estás en: {data.modulo.nombre}
        </SheetTitle>
        <div className="flex flex-wrap items-center gap-1.5">
          {data.modulo.grupo ? <Badge variant="secondary">{data.modulo.grupo}</Badge> : null}
          {data.modulo.versionIntroducida ? (
            <Badge variant="outline">Desde v{data.modulo.versionIntroducida}</Badge>
          ) : null}
        </div>
        {data.modulo.resumen ? (
          <SheetDescription className="text-left text-sm leading-relaxed">
            {data.modulo.resumen}
          </SheetDescription>
        ) : (
          <SheetDescription className="sr-only">
            Resumen del módulo y acciones disponibles según tu rol
          </SheetDescription>
        )}
      </SheetHeader>

      <div className="flex-1 overflow-y-auto [scrollbar-width:thin]">
        {/* Qué puedes hacer aquí — viñetas del mapa filtradas por rol */}
        <section className="p-5" aria-labelledby="ctxhelp-que-puedes">
          <h3 id="ctxhelp-que-puedes" className="text-sm font-semibold">
            Qué puedes hacer aquí
          </h3>
          {acciones.length > 0 ? (
            <ul className="mt-3 space-y-2.5">
              {acciones.map((a) => (
                <li key={a.texto} className="flex items-start gap-2 text-sm">
                  <Check className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                  <span className="leading-relaxed">{a.texto}</span>
                </li>
              ))}
            </ul>
          ) : (
            // Honestidad ante todo: el rol existe pero el mapa no le asigna
            // ninguna funcionalidad en este módulo.
            <p className="mt-3 rounded-lg border border-dashed p-3 text-sm text-muted-foreground">
              {hayRol
                ? "Tu rol no tiene acciones en este módulo."
                : "No hay acciones registradas para este módulo."}
            </p>
          )}
        </section>

        {/* Conceptos clave — HelpTerm reutilizado como mini-ayuda inline:
            término en negrita, definición al tocar/clic (popover). */}
        {conceptos.length > 0 && (
          <section className="border-t p-5" aria-labelledby="ctxhelp-conceptos">
            <h3 id="ctxhelp-conceptos" className="text-sm font-semibold">
              Conceptos clave
            </h3>
            <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-2">
              {conceptos.map((c) => (
                <li key={c.slug} className="text-sm">
                  <HelpTerm slug={c.slug}>
                    <span className="font-semibold">{c.termino}</span>
                  </HelpTerm>
                </li>
              ))}
            </ul>
          </section>
        )}

        {/* Módulos relacionados — el payload solo trae ids; se humanizan */}
        {relacionados.length > 0 && (
          <section className="border-t p-5" aria-labelledby="ctxhelp-relacionados">
            <h3 id="ctxhelp-relacionados" className="text-sm font-semibold">
              Módulos relacionados
            </h3>
            <div className="mt-3 flex flex-wrap gap-1.5">
              {relacionados.map((id) => (
                <Badge
                  key={id}
                  variant="outline"
                  className="font-normal text-muted-foreground"
                >
                  {humanizarId(id) || id}
                </Badge>
              ))}
            </div>
          </section>
        )}
      </div>

      {/* Estado documental: doc publicado → botón primario; si no → nota
          amarilla honesta + entrada al Centro de ayuda (fallback). */}
      <SheetFooter className="shrink-0 gap-3 border-t p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
        {docId ? (
          <Button type="button" onClick={() => onAbrirDoc(docId)}>
            <BookOpen className="h-4 w-4" aria-hidden="true" />
            Ver documentación completa
          </Button>
        ) : (
          <>
            <Alert className="border-amber-500/40 bg-amber-500/10 text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-200">
              <BookOpen aria-hidden="true" />
              <AlertTitle>Sin documentación publicada</AlertTitle>
              <AlertDescription className="text-amber-900/80 dark:text-amber-200/80">
                Este módulo aún no tiene documentación publicada en el Centro de ayuda.
              </AlertDescription>
            </Alert>
            <Button type="button" variant="outline" onClick={() => onAbrirDoc(FALLBACK_CENTRO)}>
              <CircleHelp className="h-4 w-4" aria-hidden="true" />
              Abrir Centro de ayuda
            </Button>
          </>
        )}
      </SheetFooter>
    </>
  );
}
