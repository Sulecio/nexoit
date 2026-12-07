"use client";
// Nexo TI — Administración · Gestión de datos demo
// Pestaña autónoma (sin props) con operaciones irreversibles sobre la base de
// datos: restablecer el dataset demo, vaciar todo, dejar solo categorías KB y
// purgar usuarios no administradores. Cada acción exige escribir "CONFIRMAR"
// y aportar la clave maestra de auditoría (la misma que protege la bitácora).
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  CheckCircle2, DatabaseBackup, FolderTree, Info, KeyRound, Loader2, ShieldAlert, Trash2, UserMinus,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import PasswordInput from "@/components/nexoti/password-input";
import { cn } from "@/lib/utils";

type DemoAction = "reset_demo" | "wipe_all" | "keep_categories" | "purge_demo_users";

interface ActionDef {
  action: DemoAction;
  icon: LucideIcon;
  title: string;
  description: string;
  /** "default" = primario · "destructive" = sólido · "destructive-outline" = contorno rojo */
  tone: "default" | "destructive" | "destructive-outline";
  dialog: string;
}

const ACTIONS: ActionDef[] = [
  {
    action: "reset_demo",
    icon: DatabaseBackup,
    title: "Restablecer datos demo",
    description:
      "Recrea el dataset demo completo: sedes, departamentos, usuarios con contraseñas, activos, " +
      "infraestructura, proyectos, tickets, proveedores, contratos y solicitudes de acceso. " +
      "La configuración del sistema (personalización, monedas y catálogos) no se modifica.",
    tone: "default",
    dialog:
      "Se sustituirán los datos de negocio actuales por el dataset de demostración completo " +
      "(usuarios con contraseñas demo, tickets, activos, base de conocimiento, incidencias…). " +
      "La configuración del sistema se conserva.",
  },
  {
    action: "wipe_all",
    icon: Trash2,
    title: "Vaciar base de datos",
    description:
      "Elimina TODOS los datos de negocio y los usuarios que no son administradores: tickets, activos, " +
      "infraestructura, proyectos, contratos, base de conocimiento, incidencias, organizaciones… " +
      "Conserva administradores, personalización, monedas y la bitácora de auditoría.",
    tone: "destructive",
    dialog:
      "Se eliminarán permanentemente todos los datos de negocio y los usuarios no administradores. " +
      "Solo se conservan los administradores, la personalización, el catálogo de monedas y la bitácora " +
      "de auditoría.",
  },
  {
    action: "keep_categories",
    icon: FolderTree,
    title: "Dejar solo categorías de ejemplo",
    description:
      "Como vaciar la base de datos, pero conserva las categorías de la base de conocimiento " +
      "(los artículos sí se eliminan). Conserva administradores, personalización, monedas y bitácora.",
    tone: "destructive-outline",
    dialog:
      "Se eliminarán todos los datos de negocio salvo las categorías de la base de conocimiento. " +
      "Los artículos, el resto de datos y los usuarios no administradores se pierden definitivamente.",
  },
  {
    action: "purge_demo_users",
    icon: UserMinus,
    title: "Eliminar usuarios demo",
    description:
      "Elimina todas las cuentas de usuario excepto las de administrador. Los registros asociados " +
      "(tickets, comentarios, tareas…) no se borran: quedan sin usuario asignado.",
    tone: "destructive-outline",
    dialog:
      "Se eliminarán todos los usuarios excepto los administradores. Sus tickets y comentarios " +
      "permanecen en el sistema, pero quedarán sin solicitante, asignado o autor.",
  },
];

interface DataActionResponse {
  ok?: boolean;
  removed?: number;
  summary?: Record<string, number> | { borrados?: Record<string, number> };
  error?: string;
  /** Marca de la API cuando la clave maestra falta o es incorrecta (403). */
  needsMasterKey?: boolean;
}

interface ActionResult {
  title: string;
  counts: Array<[string, number]>;
}

const destructiveOutlineClass =
  "border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive dark:border-destructive/50";

export function AdminData() {
  const qc = useQueryClient();
  const [dialogAction, setDialogAction] = useState<ActionDef | null>(null);
  const [confirmText, setConfirmText] = useState("");
  const [masterKey, setMasterKey] = useState("");
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [running, setRunning] = useState<DemoAction | null>(null);
  const [result, setResult] = useState<ActionResult | null>(null);

  const closeDialog = () => {
    setDialogAction(null);
    setConfirmText("");
    setMasterKey("");
    setDialogError(null);
  };

  const runAction = async (def: ActionDef) => {
    setRunning(def.action);
    setDialogError(null);
    try {
      const res = await fetch("/api/admin/data", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: def.action, confirm: "CONFIRMAR", masterKey }),
      });
      const body = (await res.json().catch(() => ({}))) as DataActionResponse;
      if (!res.ok) {
        // 403 por clave maestra incorrecta: se muestra dentro del diálogo y NO se cierra.
        if (res.status === 403 && (body.needsMasterKey === true || /clave/i.test(body.error ?? ""))) {
          setDialogError(body.error ?? "Clave maestra de auditoría incorrecta");
          return;
        }
        throw new Error(body.error ?? `Error ${res.status}`);
      }

      let counts: Array<[string, number]> = [];
      if (def.action === "reset_demo") {
        const s = (body.summary ?? {}) as Record<string, number>;
        counts = Object.entries(s);
        toast.success(`Base restablecida: ${s.usuarios ?? 0} usuarios, ${s.tickets ?? 0} tickets`);
      } else if (def.action === "purge_demo_users") {
        counts = [["usuarios eliminados", body.removed ?? 0]];
        toast.success(`Usuarios eliminados: ${body.removed ?? 0}`);
      } else {
        const borrados = (body.summary as { borrados?: Record<string, number> } | undefined)?.borrados ?? {};
        counts = Object.entries(borrados).filter(([, v]) => v > 0);
        const total = Object.values(borrados).reduce((acc, v) => acc + v, 0);
        toast.success(
          def.action === "keep_categories"
            ? `Base vaciada: ${total} registros eliminados (categorías KB conservadas)`
            : `Base vaciada: ${total} registros eliminados`
        );
      }
      setResult({ title: def.title, counts });
      closeDialog();
      await qc.invalidateQueries();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Error inesperado");
    } finally {
      setRunning(null);
    }
  };

  return (
    <div className="space-y-4">
      <div>
        <h3 className="text-base font-semibold">Datos de demostración</h3>
        <p className="text-sm text-muted-foreground">
          Restablece o limpia el contenido de la base de datos sin salir de la plataforma.
        </p>
      </div>

      <Alert>
        <Info className="h-4 w-4" aria-hidden="true" />
        <AlertTitle>Operaciones irreversibles</AlertTitle>
        <AlertDescription>
          <p>
            Estas operaciones modifican la base de datos de forma irreversible. Todas las acciones
            quedan registradas en la bitácora de auditoría.
          </p>
        </AlertDescription>
      </Alert>

      <Alert>
        <ShieldAlert className="h-4 w-4" aria-hidden="true" />
        <AlertTitle>Clave maestra de auditoría</AlertTitle>
        <AlertDescription>
          <p>
            Estas operaciones exigen la clave maestra de auditoría (la misma de la bitácora)
            porque destruyen datos masivamente.
          </p>
        </AlertDescription>
      </Alert>

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        {ACTIONS.map((def) => {
          const Icon = def.icon;
          const isRunning = running === def.action;
          return (
            <Card key={def.action} className="gap-4">
              <CardHeader>
                <div
                  className={cn(
                    "flex size-10 items-center justify-center rounded-lg",
                    def.tone === "default"
                      ? "bg-primary/10 text-primary"
                      : "bg-destructive/10 text-destructive"
                  )}
                >
                  <Icon className="h-5 w-5" aria-hidden="true" />
                </div>
                <CardTitle className="text-sm">{def.title}</CardTitle>
                <CardDescription className="leading-relaxed">{def.description}</CardDescription>
              </CardHeader>
              <CardFooter className="mt-auto">
                <Button
                  variant={def.tone === "destructive" ? "destructive" : def.tone === "default" ? "default" : "outline"}
                  className={def.tone === "destructive-outline" ? destructiveOutlineClass : undefined}
                  disabled={running !== null}
                  onClick={() => {
                    setDialogAction(def);
                    setConfirmText("");
                    setMasterKey("");
                    setDialogError(null);
                  }}
                >
                  {isRunning ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <Icon className="h-4 w-4" aria-hidden="true" />
                  )}
                  Ejecutar
                </Button>
              </CardFooter>
            </Card>
          );
        })}
      </div>

      {result && (
        <Alert>
          <CheckCircle2 className="h-4 w-4 text-emerald-600" aria-hidden="true" />
          <AlertTitle>{result.title} · resumen</AlertTitle>
          <AlertDescription>
            <ul className="grid w-full gap-x-6 gap-y-1 sm:grid-cols-2 lg:grid-cols-3">
              {result.counts.map(([key, value]) => (
                <li key={key} className="flex w-full items-baseline justify-between gap-2 tabular-nums">
                  <span>{key}</span>
                  <span className="font-semibold">{value.toLocaleString("es-GT")}</span>
                </li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      )}

      {dialogAction && (
        <ConfirmDialog
          def={dialogAction}
          running={running === dialogAction.action}
          confirmText={confirmText}
          onConfirmTextChange={setConfirmText}
          masterKey={masterKey}
          onMasterKeyChange={setMasterKey}
          error={dialogError}
          onClose={closeDialog}
          onExecute={() => void runAction(dialogAction)}
        />
      )}
    </div>
  );
}

function ConfirmDialog({
  def, running, confirmText, onConfirmTextChange, masterKey, onMasterKeyChange, error, onClose, onExecute,
}: {
  def: ActionDef;
  running: boolean;
  confirmText: string;
  onConfirmTextChange: (v: string) => void;
  masterKey: string;
  onMasterKeyChange: (v: string) => void;
  error: string | null;
  onClose: () => void;
  onExecute: () => void;
}) {
  const Icon = def.icon;
  return (
    <AlertDialog open onOpenChange={(o) => !o && !running && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{def.title}</AlertDialogTitle>
          <AlertDialogDescription>{def.dialog}</AlertDialogDescription>
        </AlertDialogHeader>
        <div className="grid gap-2">
          <Label htmlFor="admin-data-confirm">
            Para continuar, escribe <span className="font-semibold text-foreground">CONFIRMAR</span>
          </Label>
          <Input
            id="admin-data-confirm"
            value={confirmText}
            onChange={(e) => onConfirmTextChange(e.target.value)}
            placeholder="CONFIRMAR"
            autoComplete="off"
            disabled={running}
            className="font-mono"
          />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="admin-data-master-key">
            Clave maestra de auditoría{" "}
            <span className="font-normal text-muted-foreground">(obligatoria)</span>
          </Label>
          <div className="relative">
            <KeyRound
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <PasswordInput
              id="admin-data-master-key"
              value={masterKey}
              onChange={(e) => onMasterKeyChange(e.target.value)}
              placeholder="Clave maestra de auditoría"
              autoComplete="off"
              disabled={running}
              className="pl-9"
            />
          </div>
          <p className="text-xs text-muted-foreground">
            La misma clave que protege la descarga y el vaciado de la bitácora.
          </p>
        </div>
        {error ? (
          <Alert variant="destructive">
            <ShieldAlert className="h-4 w-4" aria-hidden="true" />
            <AlertTitle>No se pudo ejecutar</AlertTitle>
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={running}>Cancelar</AlertDialogCancel>
          <AlertDialogAction
            disabled={confirmText !== "CONFIRMAR" || masterKey.trim().length === 0 || running}
            className={def.tone === "default" ? undefined : cn(buttonVariants({ variant: "destructive" }))}
            onClick={(e) => {
              e.preventDefault(); // el cierre se controla manualmente (esperar resultado / error)
              onExecute();
            }}
          >
            {running ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <Icon className="h-4 w-4" aria-hidden="true" />
            )}
            {running ? "Ejecutando…" : "Ejecutar ahora"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
