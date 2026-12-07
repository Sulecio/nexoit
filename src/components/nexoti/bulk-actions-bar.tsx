"use client";
// Nexo TI — Barra de acciones en lote (v4.6.0 · RF-135)
// Flotante inferior que aparece cuando la cola de tickets tiene selección
// activa: cambia estado/prioridad, asigna agente o equipo, agrega nota interna
// o aplica una macro guardada, sobre todos los tickets seleccionados a la vez.
// El componente NO conoce la tabla: MAIN lo integra (T808) pasando la selección
// y limpiándola cuando onTerminado invalida las queries.
import { useState, type JSX } from "react";
import { ListChecks, Loader2, X } from "lucide-react";
import { toast } from "sonner";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { apiPost } from "@/lib/nexoti/api";
import { useList } from "@/lib/nexoti/hooks";
import { PRIORITIES, TICKET_STATUS } from "@/lib/nexoti/constants";
import type { ListResponse } from "@/lib/nexoti/types";

export interface SeleccionTicket {
  id: string;
  code: string;
  title: string;
}

export interface BulkResult {
  aplicados: number;
  fallidos: number;
  errores: string[];
}

interface UsuarioItem {
  id: string;
  name: string;
  role: string;
  active: boolean;
}

interface EquipoItem {
  id: string;
  name: string;
  active: boolean;
}

interface MacroItem {
  id: string;
  name: string;
  description: string | null;
}

interface PayloadLote {
  ids: string[];
  acciones?: { tipo: string; valor: string }[];
  macroId?: string;
}

type TipoAccion = "estado" | "prioridad" | "asignar" | "equipo" | "nota_interna" | "macro";

const ACCIONES: { value: TipoAccion; label: string }[] = [
  { value: "estado", label: "Cambiar estado" },
  { value: "prioridad", label: "Cambiar prioridad" },
  { value: "asignar", label: "Asignar agente" },
  { value: "equipo", label: "Asignar equipo" },
  { value: "nota_interna", label: "Nota interna" },
  { value: "macro", label: "Aplicar macro" },
];

export function BulkActionsBar({
  seleccionados,
  onLimpiar,
  onTerminado,
}: {
  seleccionados: SeleccionTicket[];
  onLimpiar: () => void;
  onTerminado: (resultado: BulkResult) => void;
}): JSX.Element | null {
  const [accion, setAccion] = useState<TipoAccion | "">("");
  const [valor, setValor] = useState("");
  const [macroId, setMacroId] = useState("");
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [enviando, setEnviando] = useState(false);

  // Catálogos: solo se consultan mientras la barra está visible (render
  // condicional en el retorno). /api/users admite filtro role; se refuerza
  // client-side por si el listado cambia de contrato.
  const qUsuarios = useList<ListResponse<UsuarioItem>>(["users"], "/api/users", {
    role: "agente",
  });
  const qEquipos = useList<ListResponse<EquipoItem>>(["teams"], "/api/teams");
  const qMacros = useList<ListResponse<MacroItem>>(["macros"], "/api/macros");

  const usuarios = (qUsuarios.data?.data ?? []).filter(
    (u) => u.active && u.role !== "solicitante"
  );
  const equipos = (qEquipos.data?.data ?? []).filter((t) => t.active);
  const macros = qMacros.data?.data ?? [];

  // Sin selección no hay barra (hooks ya montados más arriba).
  if (seleccionados.length === 0) return null;

  const ids = seleccionados.map((t) => t.id);
  const n = seleccionados.length;

  const accionLabel = ACCIONES.find((a) => a.value === accion)?.label ?? "";
  const valorListo = accion === "macro" ? macroId !== "" : valor.trim() !== "";

  const valorLegible = (): string => {
    switch (accion) {
      case "estado":
        return TICKET_STATUS[valor as keyof typeof TICKET_STATUS] ?? valor;
      case "prioridad":
        return PRIORITIES[valor as keyof typeof PRIORITIES] ?? valor;
      case "asignar":
        return usuarios.find((u) => u.id === valor)?.name ?? valor;
      case "equipo":
        return equipos.find((t) => t.id === valor)?.name ?? valor;
      case "macro":
        return macros.find((m) => m.id === macroId)?.name ?? macroId;
      case "nota_interna": {
        const texto = valor.trim();
        return `«${texto.slice(0, 80)}${texto.length > 80 ? "…" : ""}»`;
      }
      default:
        return valor;
    }
  };

  const construirPayload = (): PayloadLote | null => {
    if (accion === "macro") {
      return macroId ? { ids, macroId } : null;
    }
    const v = valor.trim();
    return v && accion ? { ids, acciones: [{ tipo: accion, valor: v }] } : null;
  };

  const reset = () => {
    setAccion("");
    setValor("");
    setMacroId("");
  };

  const aplicar = async () => {
    const body = construirPayload();
    if (!body) return;
    setEnviando(true);
    try {
      const resultado = await apiPost<BulkResult>("/api/tickets/bulk", body);
      toast.success(`Lote aplicado: ${resultado.aplicados} tickets`);
      if (resultado.fallidos > 0) {
        toast.warning(
          `No se aplicó en ${resultado.fallidos} tickets: ${
            resultado.errores[0] ?? "error desconocido"
          }`
        );
      }
      setConfirmOpen(false);
      reset();
      onTerminado(resultado);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Error al aplicar el lote");
    } finally {
      setEnviando(false);
    }
  };

  return (
    <>
      <div
        className="fixed bottom-4 left-1/2 z-40 -translate-x-1/2"
        role="toolbar"
        aria-label="Acciones en lote sobre tickets seleccionados"
      >
        <div className="flex max-w-[92vw] flex-wrap items-center gap-2 rounded-xl border bg-background px-4 py-3 shadow-lg sm:max-w-2xl">
          <Badge variant="secondary" className="gap-1.5">
            <ListChecks className="h-3.5 w-3.5" aria-hidden="true" />
            {n} seleccionado{n === 1 ? "" : "s"}
          </Badge>
          <Button
            variant="ghost"
            size="sm"
            className="h-8 px-2 text-muted-foreground hover:text-foreground"
            onClick={onLimpiar}
            disabled={enviando}
            aria-label="Limpiar la selección de tickets"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </Button>
          <Separator orientation="vertical" className="h-6" />
          <Select
            value={accion}
            onValueChange={(v) => {
              setAccion(v as TipoAccion);
              setValor("");
              setMacroId("");
            }}
          >
            <SelectTrigger className="h-9 w-full bg-card sm:w-44" aria-label="Acción en lote">
              <SelectValue placeholder="Acción" />
            </SelectTrigger>
            <SelectContent>
              {ACCIONES.map((a) => (
                <SelectItem key={a.value} value={a.value}>
                  {a.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          {accion === "estado" && (
            <Select value={valor} onValueChange={setValor}>
              <SelectTrigger className="h-9 w-full bg-card sm:w-44" aria-label="Nuevo estado">
                <SelectValue placeholder="Estado" />
              </SelectTrigger>
              <SelectContent>
                {Object.entries(TICKET_STATUS).map(([value, label]) => (
                  <SelectItem key={value} value={value}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}

          {accion === "prioridad" && (
            <Select value={valor} onValueChange={setValor}>
              <SelectTrigger className="h-9 w-full bg-card sm:w-40" aria-label="Nueva prioridad">
                <SelectValue placeholder="Prioridad" />
              </SelectTrigger>
              <SelectContent>
                {Object.entries(PRIORITIES).map(([value, label]) => (
                  <SelectItem key={value} value={value}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}

          {accion === "asignar" && (
            <Select value={valor} onValueChange={setValor}>
              <SelectTrigger className="h-9 w-full bg-card sm:w-48" aria-label="Agente a asignar">
                <SelectValue placeholder="Agente" />
              </SelectTrigger>
              <SelectContent>
                {qUsuarios.isLoading ? (
                  <SelectItem value="cargando_agentes" disabled>
                    Cargando agentes…
                  </SelectItem>
                ) : usuarios.length === 0 ? (
                  <SelectItem value="sin_agentes" disabled>
                    Sin agentes disponibles
                  </SelectItem>
                ) : (
                  usuarios.map((u) => (
                    <SelectItem key={u.id} value={u.id}>
                      {u.name}
                    </SelectItem>
                  ))
                )}
              </SelectContent>
            </Select>
          )}

          {accion === "equipo" && (
            <Select value={valor} onValueChange={setValor}>
              <SelectTrigger className="h-9 w-full bg-card sm:w-48" aria-label="Equipo a asignar">
                <SelectValue placeholder="Equipo" />
              </SelectTrigger>
              <SelectContent>
                {qEquipos.isLoading ? (
                  <SelectItem value="cargando_equipos" disabled>
                    Cargando equipos…
                  </SelectItem>
                ) : equipos.length === 0 ? (
                  <SelectItem value="sin_equipos" disabled>
                    Sin equipos disponibles
                  </SelectItem>
                ) : (
                  equipos.map((t) => (
                    <SelectItem key={t.id} value={t.id}>
                      {t.name}
                    </SelectItem>
                  ))
                )}
              </SelectContent>
            </Select>
          )}

          {accion === "nota_interna" && (
            <Input
              value={valor}
              onChange={(e) => setValor(e.target.value)}
              placeholder="Texto de la nota interna…"
              maxLength={1000}
              className="h-9 w-full bg-card sm:w-72"
              aria-label="Texto de la nota interna"
              disabled={enviando}
            />
          )}

          {accion === "macro" && (
            <Select value={macroId} onValueChange={setMacroId}>
              <SelectTrigger className="h-9 w-full bg-card sm:w-56" aria-label="Macro a aplicar">
                <SelectValue placeholder="Macro" />
              </SelectTrigger>
              <SelectContent>
                {qMacros.isLoading ? (
                  <SelectItem value="cargando_macros" disabled>
                    Cargando macros…
                  </SelectItem>
                ) : macros.length === 0 ? (
                  <SelectItem value="sin_macros" disabled>
                    Sin macros configuradas
                  </SelectItem>
                ) : (
                  macros.map((m) => (
                    <SelectItem key={m.id} value={m.id}>
                      {m.description
                        ? `${m.name} — ${m.description.slice(0, 60)}${
                            m.description.length > 60 ? "…" : ""
                          }`
                        : m.name}
                    </SelectItem>
                  ))
                )}
              </SelectContent>
            </Select>
          )}

          <Button
            onClick={() => setConfirmOpen(true)}
            disabled={!valorListo || enviando}
            className="h-9"
          >
            {enviando && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" aria-hidden="true" />}
            Aplicar a {n} ticket{n === 1 ? "" : "s"}
          </Button>
        </div>
      </div>

      <AlertDialog open={confirmOpen} onOpenChange={(o) => !enviando && setConfirmOpen(o)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Aplicar acción en lote</AlertDialogTitle>
            <AlertDialogDescription>
              Se aplicará «{accionLabel}: {valorLegible()}» a {n} ticket{n === 1 ? "" : "s"}.
              Se registrará en el historial de cada ticket.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={enviando}>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              disabled={enviando}
              onClick={(e) => {
                // preventDefault mantiene el diálogo abierto durante el envío;
                // se cierra explícitamente al terminar.
                e.preventDefault();
                void aplicar();
              }}
            >
              {enviando && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" aria-hidden="true" />}
              Aplicar
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
