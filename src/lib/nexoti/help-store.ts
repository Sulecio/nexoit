"use client";
// Nexo TI — Store compartido del sistema de ayuda (v4.5.1, RF-128/RF-129)
// Permite que la ayuda contextual (nivel 2) y los términos del glosario
// (nivel 3) pidan abrir un documento en el Centro de ayuda (nivel 1) desde
// CUALQUIER vista sin necesidad de props de navegación: page.tsx observa
// docPendiente y cambia a la vista "help"; help-view consume el valor al
// montarse. Contrato congelado en T700 — los squads UI construyen contra él.
import { create } from "zustand";

interface HelpStore {
  /** Doc pendiente de abrir (ej. "modulo.tickets"); lo consume help-view. */
  docPendiente: string | null;
  /** Abre el Centro de ayuda mostrando un documento concreto. */
  abrirDoc: (docId: string) => void;
  /** Marca el doc pendiente como consumido (lo llama help-view al abrirlo). */
  consumirDoc: () => void;
  /** Término de glosario pendiente (abre el centro en la sección Glosario). */
  terminoPendiente: string | null;
  abrirTermino: (slug: string) => void;
  consumirTermino: () => void;
}

export const useHelpStore = create<HelpStore>((set) => ({
  docPendiente: null,
  abrirDoc: (docId) => set({ docPendiente: docId }),
  consumirDoc: () => set({ docPendiente: null }),
  terminoPendiente: null,
  abrirTermino: (slug) => set({ terminoPendiente: slug }),
  consumirTermino: () => set({ terminoPendiente: null }),
}));
