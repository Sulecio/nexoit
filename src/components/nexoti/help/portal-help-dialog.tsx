"use client";
// Nexo TI — Diálogo de ayuda del portal del cliente (v4.5.1, RF-128/RF-129).
// El portal no monta la vista "help" de la consola (el cliente no navega la
// consola), pero SÍ puede pedir «ver documentación completa» desde la ayuda
// contextual del topbar o un término del glosario. Este diálogo observa el
// store compartido (docPendiente / terminoPendiente) y presenta el documento
// con el MISMO visor del Centro de ayuda (DocViewer) o la lista de glosario,
// dentro de un Dialog responsive. Sin sesión no se muestra (las APIs de ayuda
// la exigen; el portal anónimo mantiene su sección «Ayuda» de la KB).
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { BookOpen } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Skeleton } from "@/components/ui/skeleton";
import { DocViewer } from "@/components/nexoti/help/doc-viewer";
import { apiGet } from "@/lib/nexoti/api";
import { useHelpStore } from "@/lib/nexoti/help-store";
import type { GlossaryTerm } from "@/lib/nexoti/help/types";

interface PortalHelpDialogProps {
  /** Sesión del portal (si es null el diálogo nunca se abre). */
  tieneSesion: boolean;
}

export function PortalHelpDialog({ tieneSesion }: PortalHelpDialogProps) {
  const docPendiente = useHelpStore((s) => s.docPendiente);
  const terminoPendiente = useHelpStore((s) => s.terminoPendiente);
  const consumirDoc = useHelpStore((s) => s.consumirDoc);
  const consumirTermino = useHelpStore((s) => s.consumirTermino);

  const [abierto, setAbierto] = useState(false);
  const [docId, setDocId] = useState<string | null>(null);
  const [modo, setModo] = useState<"doc" | "glosario">("doc");
  const [terminoFoco, setTerminoFoco] = useState<string | null>(null);

  // Reacción al store: la ayuda contextual pide abrir un doc (nivel 2) o un
  // término (nivel 3). Diferido un tick para no encadenar renders en el mismo
  // ciclo (misma disciplina que el deep-link de la consola).
  useEffect(() => {
    if (!tieneSesion) return;
    const t = setTimeout(() => {
      if (docPendiente !== null) {
        setDocId(docPendiente || "guia.primeros-pasos");
        setModo("doc");
        setAbierto(true);
        consumirDoc();
      } else if (terminoPendiente !== null) {
        setTerminoFoco(terminoPendiente);
        setModo("glosario");
        setAbierto(true);
        consumirTermino();
      }
    }, 0);
    return () => clearTimeout(t);
  }, [docPendiente, terminoPendiente, tieneSesion, consumirDoc, consumirTermino]);

  const glosarioQ = useQuery({
    queryKey: ["help", "glosario", ""],
    queryFn: () => apiGet<{ terminos: GlossaryTerm[] }>("/api/help/glosario"),
    enabled: abierto && modo === "glosario",
    staleTime: 5 * 60_000,
  });

  const esAdmin = false; // el portal es territorio del cliente: sin docs de administración

  return (
    <Dialog open={abierto} onOpenChange={setAbierto}>
      <DialogContent className="max-h-[92dvh] gap-0 overflow-hidden p-0 sm:max-w-3xl">
        <DialogHeader className="border-b px-4 py-3 sm:px-6">
          <DialogTitle className="flex items-center gap-2 text-base">
            <BookOpen className="h-4 w-4" aria-hidden="true" />
            {modo === "doc" ? "Documentación de Nexo TI" : "Glosario de Nexo TI"}
          </DialogTitle>
          <DialogDescription className="sr-only">
            Documentación integrada del sistema abierta desde el portal del cliente.
          </DialogDescription>
        </DialogHeader>

        {modo === "doc" && docId ? (
          <ScrollArea className="max-h-[78dvh]">
            <div className="px-4 py-4 sm:px-6">
              <DocViewer
                docId={docId}
                esAdmin={esAdmin}
                onBack={() => setAbierto(false)}
                onOpenDoc={(id) => setDocId(id)}
                onOpenGlosario={(slug) => {
                  setTerminoFoco(typeof slug === "string" ? slug : null);
                  setModo("glosario");
                }}
              />
            </div>
          </ScrollArea>
        ) : modo === "glosario" ? (
          <ScrollArea className="max-h-[78dvh]">
            <ul className="divide-y px-4 py-2 sm:px-6">
              {glosarioQ.isLoading
                ? Array.from({ length: 6 }).map((_, i) => (
                    <li key={i} className="py-3">
                      <Skeleton className="h-4 w-40" />
                      <Skeleton className="mt-2 h-3 w-full" />
                    </li>
                  ))
                : (glosarioQ.data?.terminos ?? []).map((t) => (
                    <li
                      key={t.slug}
                      id={`glosario-${t.slug}`}
                      className="py-3"
                    >
                      <p className="text-sm font-semibold">{t.termino}</p>
                      <p className="mt-0.5 text-sm text-muted-foreground">{t.definicion}</p>
                    </li>
                  ))}
              {!glosarioQ.isLoading && (glosarioQ.data?.terminos ?? []).length === 0 && (
                <li className="py-6 text-center text-sm text-muted-foreground">
                  El glosario todavía no tiene términos publicados.
                </li>
              )}
            </ul>
          </ScrollArea>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
