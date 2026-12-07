"use client";
// Nexo TI — hook de borradores de respuesta · v4.5.0 (RF-121)
// Autosave personal con debounce de 1200 ms sobre el compositor del ticket +
// borradores compartidos de equipo. Control fino del timing (sin React Query):
// el autosave NUNCA molesta al usuario (errores silenciosos por consola) y las
// operaciones explícitas (compartir con el equipo) sí notifican con toast.
import { useCallback, useEffect, useRef, useState } from "react";
import { apiDelete, apiGet, apiPut } from "@/lib/nexoti/api";
import { useToast } from "@/hooks/use-toast";
import type { TicketDraft, TicketDraftsResponse } from "@/lib/nexoti/types";

/** Debounce del autosave personal (ms). */
const AUTOSAVE_DEBOUNCE_MS = 1200;

/**
 * El GET de /api/tickets/[id]/drafts responde `{ personal, equipo }` (ok() del
 * server NO envuelve en .data). Se tolera también `{ data: {...} }` por si el
 * contrato del endpoint cambia a la convención de listados.
 */
type DraftsEnvelope = Partial<TicketDraftsResponse> & {
  data?: Partial<TicketDraftsResponse>;
};

/** Respuesta del PUT del borrador (ok(draft) del server). */
interface DraftPutResponse {
  updatedAt?: string;
}

function normalizeDrafts(res: DraftsEnvelope | null | undefined): TicketDraftsResponse {
  const src =
    res && typeof res === "object" && res.personal !== undefined ? res : res?.data;
  return {
    personal: src?.personal ?? null,
    equipo: Array.isArray(src?.equipo) ? src.equipo : [],
  };
}

/** URL del recurso de borradores del ticket (ids son cuid/uuid, pero por si acaso). */
function draftsUrl(ticketId: string): string {
  return `/api/tickets/${encodeURIComponent(ticketId)}/drafts`;
}

export function useTicketDraft(opts: {
  ticketId: string | null | undefined;
  onRestored?: (body: string) => void;
}): {
  /** Último autosave confirmado por el server (para el badge «guardado HH:MM»). */
  savedAt: Date | null;
  /** true si al montar se restauró un borrador personal del servidor. */
  restored: boolean;
  /** Autosave con debounce; body vacío = DELETE silencioso. */
  autosave: (body: string) => void;
  /** Al ENVIAR la respuesta: cancela el timer pendiente y borra el borrador personal. */
  flushAndClear: () => Promise<void>;
  /** Borradores compartidos del equipo para este ticket. */
  sharedDrafts: TicketDraft[];
  /** Recarga los borradores de equipo (sin tocar el estado de restauración). */
  refreshShared: () => void;
  /** PUT scope=equipo + refresh; notifica con toast y devuelve éxito. */
  saveShared: (body: string, teamId: string) => Promise<boolean>;
  /** true mientras vuela el PUT de borrador compartido. */
  savingShared: boolean;
} {
  const { toast } = useToast();
  const ticketId = opts.ticketId ?? null;

  const [savedAt, setSavedAt] = useState<Date | null>(null);
  const [restored, setRestored] = useState(false);
  const [sharedDrafts, setSharedDrafts] = useState<TicketDraft[]>([]);
  const [savingShared, setSavingShared] = useState(false);

  // ---- Refs: identidad estable + últimos valores sin re-disparar efectos ----
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(true);
  const ticketIdRef = useRef<string | null>(ticketId);
  const onRestoredRef = useRef(opts.onRestored);

  useEffect(() => {
    onRestoredRef.current = opts.onRestored;
  }, [opts.onRestored]);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  // Montaje/desmontaje: el timer pendiente nunca debe dispararse tras unmount.
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, []);

  // ---- Carga inicial / cambio de ticket ----
  // Restaura el borrador personal (si trae cuerpo) y carga los de equipo.
  // Al cambiar de ticket se descarta el autosave pendiente del anterior.
  useEffect(() => {
    ticketIdRef.current = ticketId;
    clearTimer();
    setSavedAt(null);
    setRestored(false);
    setSharedDrafts([]);
    if (!ticketId) return;

    let cancelled = false;
    void (async () => {
      try {
        const res = await apiGet<DraftsEnvelope>(draftsUrl(ticketId));
        if (cancelled || !mountedRef.current || ticketIdRef.current !== ticketId) return;
        const drafts = normalizeDrafts(res);
        setSharedDrafts(drafts.equipo);
        if (drafts.personal && drafts.personal.body.trim()) {
          onRestoredRef.current?.(drafts.personal.body);
          setRestored(true);
          // El borrador existente ES el último guardado confirmado.
          if (drafts.personal.updatedAt) {
            setSavedAt(new Date(drafts.personal.updatedAt));
          }
        }
      } catch (e) {
        // Best-effort: sin borradores cargados la respuesta sigue siendo usable.
        console.debug("[drafts] no se pudieron cargar los borradores", e);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [ticketId, clearTimer]);

  // ---- Autosave personal (debounced) ----
  const autosave = useCallback(
    (body: string) => {
      clearTimer();
      const id = ticketIdRef.current;
      if (!id) return;
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        // El ticket cambió mientras esperábamos el debounce: no guardar.
        if (!mountedRef.current || ticketIdRef.current !== id) return;
        void (async () => {
          try {
            if (body.trim() === "") {
              // Cuerpo vacío: descartar el borrador de forma silenciosa.
              await apiDelete(`${draftsUrl(id)}?scope=personal`);
              if (mountedRef.current && ticketIdRef.current === id) setSavedAt(null);
            } else {
              const resp = await apiPut<DraftPutResponse>(draftsUrl(id), {
                scope: "personal",
                body,
              });
              if (mountedRef.current && ticketIdRef.current === id) {
                setSavedAt(resp?.updatedAt ? new Date(resp.updatedAt) : new Date());
              }
            }
          } catch (e) {
            // El autosave jamás interrumpe al agente; reintenta con la próxima edición.
            console.debug("[drafts] autosave personal falló (silencioso)", e);
          }
        })();
      }, AUTOSAVE_DEBOUNCE_MS);
    },
    [clearTimer]
  );

  // ---- Al enviar la respuesta ----
  const flushAndClear = useCallback(async () => {
    clearTimer();
    const id = ticketIdRef.current;
    if (!id) return;
    try {
      await apiDelete(`${draftsUrl(id)}?scope=personal`);
    } catch (e) {
      // Tolerar el fallo: el envío ya se hizo, el borrador huérfano se
      // sobreescribirá en la próxima visita al ticket.
      console.debug("[drafts] no se pudo eliminar el borrador personal", e);
    } finally {
      if (mountedRef.current && ticketIdRef.current === id) setSavedAt(null);
    }
  }, [clearTimer]);

  // ---- Borradores compartidos ----
  const refreshShared = useCallback(() => {
    const id = ticketIdRef.current;
    if (!id) return;
    void (async () => {
      try {
        const res = await apiGet<DraftsEnvelope>(draftsUrl(id));
        if (!mountedRef.current || ticketIdRef.current !== id) return;
        setSharedDrafts(normalizeDrafts(res).equipo);
      } catch (e) {
        console.debug("[drafts] no se pudieron recargar los borradores de equipo", e);
      }
    })();
  }, []);

  const saveShared = useCallback(
    async (body: string, teamId: string): Promise<boolean> => {
      const id = ticketIdRef.current;
      if (!id || !teamId.trim()) {
        toast({
          title: "No se pudo guardar el borrador compartido",
          description: "Falta el ticket o el equipo de destino.",
        });
        return false;
      }
      setSavingShared(true);
      try {
        await apiPut<DraftPutResponse>(draftsUrl(id), { scope: "equipo", teamId, body });
        if (mountedRef.current) {
          toast({
            title: "Borrador compartido guardado",
            description: "Tu equipo puede insertarlo desde el compositor de este ticket.",
          });
        }
        refreshShared();
        return true;
      } catch (e) {
        if (mountedRef.current) {
          toast({
            title: "No se pudo guardar el borrador compartido",
            description: e instanceof Error ? e.message : undefined,
          });
        }
        return false;
      } finally {
        if (mountedRef.current) setSavingShared(false);
      }
    },
    [refreshShared]
  );

  return {
    savedAt,
    restored,
    autosave,
    flushAndClear,
    sharedDrafts,
    refreshShared,
    saveShared,
    savingShared,
  };
}
