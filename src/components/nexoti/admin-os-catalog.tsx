"use client";
// Nexo TI — Administración del catálogo de sistemas operativos (v4.0, RF-68)
//
// El catálogo de SO de la organización: familias (Windows, Linux, Android…)
// con sus versiones. Desde aquí se crean, renombran, reordenan, activan/
// desactivan y eliminan. Los activos guardan un SNAPSHOT (Asset.osInstalls),
// por lo que editar o eliminar el catálogo NO rompe el historial de activos.
//
// Se alimenta de /api/os-catalog?all=1 (incluye inactivas para administración).
import { useState } from "react";
import { toast } from "sonner";
import {
  AlertTriangle, ArrowDown, ArrowUp, BadgeCheck, Loader2, Monitor, Pencil, Plus, RefreshCw, Trash2,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { EmptyState, TableSkeleton } from "@/components/nexoti/page-parts";
import { useList } from "@/lib/nexoti/hooks";
import { apiPatch, apiPost, apiDelete } from "@/lib/nexoti/api";
import { cn } from "@/lib/utils";
import type { ListResponse, OsFamily } from "@/lib/nexoti/types";

const activeBadgeClass =
  "bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-950 dark:text-emerald-300 dark:border-emerald-900";
const inactiveBadgeClass =
  "bg-zinc-100 text-zinc-500 border-zinc-200 dark:bg-zinc-800 dark:text-zinc-400 dark:border-zinc-700";

/** Target de confirmación de borrado (familia o versión). */
interface DeleteTarget {
  kind: "family" | "version";
  id: string;
  label: string;
  detail: string;
}

export function OsCatalogAdmin() {
  const catalogQ = useList<ListResponse<OsFamily>>(["os-catalog"], "/api/os-catalog", { all: 1 });
  const [busy, setBusy] = useState(false);
  const [addFamilyOpen, setAddFamilyOpen] = useState(false);
  const [rename, setRename] = useState<{ kind: "family" | "version"; id: string; current: string } | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<DeleteTarget | null>(null);
  const [newVersionFor, setNewVersionFor] = useState<OsFamily | null>(null);

  const families = catalogQ.data?.data ?? [];
  const refresh = () => catalogQ.refetch();

  /** PATCH genérico con feedback. */
  const act = async (kind: "family" | "version", id: string, body: Record<string, unknown>, okMsg: string) => {
    setBusy(true);
    try {
      await apiPatch(`/api/os-catalog/${id}`, { kind, ...body });
      toast.success(okMsg);
      await refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Error");
    } finally {
      setBusy(false);
    }
  };

  const doDelete = async () => {
    if (!deleteTarget) return;
    setBusy(true);
    try {
      await apiDelete(`/api/os-catalog/${deleteTarget.id}`);
      toast.success(`«${deleteTarget.label}» eliminado`);
      setDeleteTarget(null);
      await refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Error");
    } finally {
      setBusy(false);
    }
  };

  const saveRename = async () => {
    if (!rename) return;
    const name = renameValue.trim();
    if (!name) {
      toast.error("El nombre no puede quedar vacío");
      return;
    }
    await act(rename.kind, rename.id, { name }, `Renombrado a «${name}»`);
    setRename(null);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h3 className="text-base font-semibold">Catálogo de sistemas operativos</h3>
          <p className="text-sm text-muted-foreground">
            {families.length} familia(s) · Personaliza qué SOs ofrece el formulario de inventario.
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={() => refresh()}>
            <RefreshCw className="h-4 w-4" aria-hidden="true" /> Actualizar
          </Button>
          <Button size="sm" onClick={() => setAddFamilyOpen(true)}>
            <Plus className="h-4 w-4" aria-hidden="true" /> Agregar familia
          </Button>
        </div>
      </div>

      <p className="rounded-lg border border-dashed bg-muted/30 p-3 text-xs text-muted-foreground">
        <Monitor className="mr-1 inline h-3.5 w-3.5" aria-hidden="true" />
        Las familias y versiones que definas aquí alimentan el selector de sistemas operativos del
        formulario de activos (con selección múltiple y versiones en cascada). Los activos ya
        registrados conservan el SO capturado aunque edits o elimines entradas del catálogo.
      </p>

      {catalogQ.isError ? (
        <EmptyState
          icon={<AlertTriangle className="h-8 w-8" aria-hidden="true" />}
          title="No se pudo cargar el catálogo"
          description={catalogQ.error instanceof Error ? catalogQ.error.message : "Error desconocido"}
          action={<Button variant="outline" size="sm" onClick={() => refresh()}>Reintentar</Button>}
        />
      ) : catalogQ.isLoading ? (
        <TableSkeleton rows={4} cols={3} />
      ) : families.length === 0 ? (
        <EmptyState
          icon={<Monitor className="h-8 w-8" aria-hidden="true" />}
          title="Catálogo vacío"
          description="Agrega la primera familia de sistemas operativos (p. ej. Windows)."
        />
      ) : (
        <ul className="space-y-3">
          {families.map((fam) => (
            <li
              key={fam.id}
              className={cn(
                "rounded-lg border bg-card p-3 sm:p-4",
                !fam.active && "opacity-60"
              )}
            >
              {/* ---- Cabecera de la familia ---- */}
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 text-sm font-semibold">
                  <Monitor className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                  {fam.name}
                </span>
                <Badge variant="outline" className={fam.active ? activeBadgeClass : inactiveBadgeClass}>
                  {fam.active ? "Activa" : "Inactiva"}
                </Badge>
                <span className="text-xs text-muted-foreground">
                  {(fam.versions ?? []).length} versión(es)
                </span>
                <div className="ml-auto flex flex-wrap gap-1">
                  <Button
                    variant="ghost" size="icon" className="h-8 w-8"
                    title="Subir en el orden del formulario" disabled={busy}
                    onClick={() => act("family", fam.id, { dir: "up" }, `${fam.name} subió de posición`)}
                  >
                    <ArrowUp className="h-4 w-4" aria-hidden="true" />
                    <span className="sr-only">Subir {fam.name}</span>
                  </Button>
                  <Button
                    variant="ghost" size="icon" className="h-8 w-8"
                    title="Bajar en el orden del formulario" disabled={busy}
                    onClick={() => act("family", fam.id, { dir: "down" }, `${fam.name} bajó de posición`)}
                  >
                    <ArrowDown className="h-4 w-4" aria-hidden="true" />
                    <span className="sr-only">Bajar {fam.name}</span>
                  </Button>
                  <Button
                    variant="ghost" size="icon" className="h-8 w-8"
                    title="Renombrar familia" disabled={busy}
                    onClick={() => {
                      setRename({ kind: "family", id: fam.id, current: fam.name });
                      setRenameValue(fam.name);
                    }}
                  >
                    <Pencil className="h-4 w-4" aria-hidden="true" />
                    <span className="sr-only">Renombrar {fam.name}</span>
                  </Button>
                  <Button
                    variant="ghost" size="icon" className="h-8 w-8"
                    title={fam.active ? "Ocultar de los formularios (desactivar)" : "Reactivar"} disabled={busy}
                    onClick={() =>
                      act("family", fam.id, { active: !fam.active },
                        fam.active ? `${fam.name} desactivada` : `${fam.name} reactivada`)
                    }
                  >
                    <BadgeCheck className="h-4 w-4" aria-hidden="true" />
                    <span className="sr-only">{fam.active ? "Desactivar" : "Activar"} {fam.name}</span>
                  </Button>
                  <Button
                    variant="ghost" size="icon" className="h-8 w-8 text-muted-foreground hover:text-destructive"
                    title="Eliminar familia y sus versiones" disabled={busy}
                    onClick={() =>
                      setDeleteTarget({
                        kind: "family", id: fam.id, label: fam.name,
                        detail: `Se eliminarán también sus ${(fam.versions ?? []).length} versión(es). Los activos registrados conservan su SO capturado.`,
                      })
                    }
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                    <span className="sr-only">Eliminar {fam.name}</span>
                  </Button>
                </div>
              </div>

              {/* ---- Versiones como chips ---- */}
              <div className="mt-3 flex flex-wrap items-center gap-2">
                {(fam.versions ?? []).length === 0 ? (
                  <span className="text-xs text-muted-foreground">
                    Sin versiones específicas (la familia se ofrece sin versión).
                  </span>
                ) : (
                  (fam.versions ?? []).map((v) => (
                    <span
                      key={v.id}
                      className={cn(
                        "inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs",
                        v.active
                          ? "bg-secondary text-secondary-foreground"
                          : "bg-muted text-muted-foreground line-through"
                      )}
                    >
                      {v.name}
                      <span className="inline-flex">
                        <button
                          type="button" className="rounded p-1.5 hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          title="Renombrar versión" disabled={busy}
                          aria-label={`Renombrar versión ${v.name}`}
                          onClick={() => {
                            setRename({ kind: "version", id: v.id, current: v.name });
                            setRenameValue(v.name);
                          }}
                        >
                          <Pencil className="h-3 w-3" aria-hidden="true" />
                        </button>
                        <button
                          type="button" className="rounded p-1.5 hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          title={v.active ? "Desactivar versión" : "Reactivar versión"} disabled={busy}
                          aria-label={`${v.active ? "Desactivar" : "Activar"} versión ${v.name}`}
                          onClick={() =>
                            act("version", v.id, { active: !v.active },
                              v.active ? `«${v.name}» desactivada` : `«${v.name}» reactivada`)
                          }
                        >
                          <BadgeCheck className="h-3 w-3" aria-hidden="true" />
                        </button>
                        <button
                          type="button" className="rounded p-1.5 text-muted-foreground hover:text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          title="Eliminar versión" disabled={busy}
                          aria-label={`Eliminar versión ${v.name}`}
                          onClick={() =>
                            setDeleteTarget({
                              kind: "version", id: v.id, label: v.name,
                              detail: "Los activos que la tenían registrada conservan su captura.",
                            })
                          }
                        >
                          <Trash2 className="h-3 w-3" aria-hidden="true" />
                        </button>
                      </span>
                    </span>
                  ))
                )}
                <Button
                  variant="outline" size="sm" className="h-7 gap-1 rounded-full px-2.5 text-xs"
                  disabled={busy}
                  onClick={() => setNewVersionFor(fam)}
                >
                  <Plus className="h-3 w-3" aria-hidden="true" /> Versión
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}

      {/* ---- Diálogo: agregar familia ---- */}
      <AddFamilyDialog
        open={addFamilyOpen}
        onOpenChange={setAddFamilyOpen}
        existingNames={new Set(families.map((f) => f.name.toLowerCase()))}
        onAdded={refresh}
      />

      {/* ---- Diálogo: agregar versión a una familia ---- */}
      <AddVersionDialog
        family={newVersionFor}
        onOpenChange={(o) => !o && setNewVersionFor(null)}
        onAdded={refresh}
      />

      {/* ---- Diálogo: renombrar familia o versión ---- */}
      <Dialog open={!!rename} onOpenChange={(o) => !o && setRename(null)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>
              Renombrar {rename?.kind === "family" ? "familia" : "versión"}
            </DialogTitle>
            <DialogDescription>
              Cambia el nombre mostrado en los formularios de inventario.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-2">
            <Label htmlFor="os-rename">Nombre</Label>
            <Input
              id="os-rename"
              value={renameValue}
              maxLength={80}
              onChange={(e) => setRenameValue(e.target.value)}
              autoFocus
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRename(null)} disabled={busy}>Cancelar</Button>
            <Button onClick={saveRename} disabled={busy}>
              {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Pencil className="h-4 w-4" aria-hidden="true" />}
              Guardar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ---- Confirmación de borrado ---- */}
      <Dialog open={!!deleteTarget} onOpenChange={(o) => !o && setDeleteTarget(null)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>¿Eliminar «{deleteTarget?.label}»?</DialogTitle>
            <DialogDescription>{deleteTarget?.detail}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteTarget(null)} disabled={busy}>Cancelar</Button>
            <Button variant="destructive" onClick={doDelete} disabled={busy}>
              {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Trash2 className="h-4 w-4" aria-hidden="true" />}
              Eliminar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function AddFamilyDialog({
  open, onOpenChange, existingNames, onAdded,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  existingNames: Set<string>;
  onAdded: () => void;
}) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    const clean = name.trim();
    if (!clean) {
      toast.error("Escribe el nombre de la familia");
      return;
    }
    if (existingNames.has(clean.toLowerCase())) {
      toast.error("Ya existe una familia con ese nombre");
      return;
    }
    setBusy(true);
    try {
      await apiPost("/api/os-catalog", { kind: "family", name: clean });
      toast.success(`Familia «${clean}» agregada`);
      setName("");
      onAdded();
      onOpenChange(false);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Agregar familia de SO</DialogTitle>
          <DialogDescription>
            P. ej. «Windows», «Linux», «Android». Luego podrás añadirle versiones.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-2">
          <Label htmlFor="os-family-name">Nombre de la familia</Label>
          <Input
            id="os-family-name"
            value={name}
            maxLength={60}
            onChange={(e) => setName(e.target.value)}
            placeholder="p. ej. Fedora Linux"
            autoFocus
          />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Cancelar</Button>
          <Button onClick={submit} disabled={busy}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Plus className="h-4 w-4" aria-hidden="true" />}
            Agregar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function AddVersionDialog({
  family, onOpenChange, onAdded,
}: {
  family: OsFamily | null;
  onOpenChange: (o: boolean) => void;
  onAdded: () => void;
}) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (!family) return;
    const clean = name.trim();
    if (!clean) {
      toast.error("Escribe el nombre de la versión");
      return;
    }
    setBusy(true);
    try {
      await apiPost("/api/os-catalog", { kind: "version", familyId: family.id, name: clean });
      toast.success(`Versión «${clean}» agregada a ${family.name}`);
      setName("");
      onAdded();
      onOpenChange(false);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={!!family} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Agregar versión · {family?.name}</DialogTitle>
          <DialogDescription>
            P. ej. «11 Pro», «Ubuntu 24.04 LTS», «Server 2022».
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-2">
          <Label htmlFor="os-version-name">Nombre de la versión</Label>
          <Input
            id="os-version-name"
            value={name}
            maxLength={80}
            onChange={(e) => setName(e.target.value)}
            placeholder="p. ej. 23H2"
            autoFocus
          />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Cancelar</Button>
          <Button onClick={submit} disabled={busy || !family}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Plus className="h-4 w-4" aria-hidden="true" />}
            Agregar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
