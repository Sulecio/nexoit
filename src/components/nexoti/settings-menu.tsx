"use client";

/**
 * Nexo TI — Menú de configuración (v2.2)
 * Dropdown con acceso a la Bitácora de auditoría (solo admin), "Mi cuenta"
 * (cambio de contraseña propia) y "Acerca de".
 * La bitácora se consulta vía GET /api/audit con filtros (búsqueda, acción,
 * paginación de 25) y ofrece acciones peligrosas protegidas por clave maestra:
 * descarga JSON y vaciado (con doble confirmación). Desde el propio panel se
 * puede rotar la clave maestra (POST /api/audit/change-master-key) y desde
 * "Mi cuenta" cambiar la contraseña (POST /api/auth/change-password).
 */
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import {
  Download,
  Eye,
  EyeOff,
  Info,
  KeyRound,
  Loader2,
  ScrollText,
  Settings2,
  ShieldAlert,
  Trash2,
  UserRound,
} from "lucide-react";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import PasswordInput from "@/components/nexoti/password-input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
// (v3.0, RF-64) diálogo "Acerca de" corporativo compartido con el portal
import { AboutDialog } from "@/components/nexoti/about-dialog";

const PAGE_SIZE = 25;

const ACTION_OPTIONS = [
  "login",
  "login_fallido",
  "logout",
  "crear",
  "actualizar",
  "eliminar",
  "exportar",
  "vaciar",
  "restablecer",
] as const;

interface AuditEntry {
  id: string;
  at: string;
  user: string;
  role: string;
  action: string;
  entity: string;
  entityId?: string | null;
  details?: string | null;
}

interface AuditResponse {
  entries: AuditEntry[];
  total: number;
  stats: { total: number; lastAt: string | null };
}

/** Color semántico por acción: verdes=acceso/creación, rojos=fallo/eliminación, ámbar=peligro. */
function actionBadgeClass(action: string): string {
  switch (action) {
    case "login":
    case "crear":
      return "border-green-200 bg-green-50 text-green-700";
    case "login_fallido":
    case "eliminar":
      return "border-red-200 bg-red-50 text-red-700";
    case "exportar":
    case "vaciar":
      return "border-amber-200 bg-amber-50 text-amber-700";
    default:
      return "border-slate-200 bg-slate-100 text-slate-700";
  }
}

function formatWhen(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("es-GT", { dateStyle: "short", timeStyle: "medium" });
}

export function SettingsMenu({
  session,
}: {
  session: { name: string; role: string } | null | undefined;
}) {
  const isAdmin = session?.role === "admin";

  // ---- Diálogos ----
  const [auditOpen, setAuditOpen] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [keyDialog, setKeyDialog] = useState<null | "download" | "clear">(null);
  const [confirmClear, setConfirmClear] = useState(false);

  // ---- Mi cuenta (cambio de contraseña propia) ----
  const [accountOpen, setAccountOpen] = useState(false);
  // v3.0 (RF-61): username de la sesión, solo lectura — lo expone /api/auth/me
  // como campo opcional (la sesión del shell solo trae nombre y rol)
  const [meUsername, setMeUsername] = useState<string | null>(null);
  useEffect(() => {
    if (!accountOpen) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/auth/me", { cache: "no-store" });
        if (!res.ok) return;
        const data = (await res.json()) as { user?: { username?: string | null } };
        if (!cancelled) setMeUsername(data.user?.username ?? null);
      } catch {
        // sin username disponible: la línea simplemente no se muestra
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [accountOpen]);
  const [pwOpen, setPwOpen] = useState(false);
  const [pwCurrent, setPwCurrent] = useState("");
  const [pwNew, setPwNew] = useState("");
  const [pwConfirm, setPwConfirm] = useState("");
  const [pwError, setPwError] = useState<string | null>(null);
  const [pwBusy, setPwBusy] = useState(false);

  // ---- Rotación de la clave maestra de auditoría ----
  const [mkOpen, setMkOpen] = useState(false);
  const [mkCurrent, setMkCurrent] = useState("");
  const [mkNew, setMkNew] = useState("");
  const [mkConfirm, setMkConfirm] = useState("");
  const [mkError, setMkError] = useState<string | null>(null);
  const [mkBusy, setMkBusy] = useState(false);

  // ---- Filtros y datos de la bitácora ----
  const [q, setQ] = useState("");
  const [debouncedQ, setDebouncedQ] = useState("");
  const [action, setAction] = useState<string>("todas");
  const [page, setPage] = useState(1);
  const [reloadToken, setReloadToken] = useState(0);
  const [data, setData] = useState<AuditResponse | null>(null);
  const [loading, setLoading] = useState(false);

  // ---- Clave maestra ----
  const [key, setKey] = useState("");
  const [showKey, setShowKey] = useState(false);
  const [keyError, setKeyError] = useState<string | null>(null);
  const [keyBusy, setKeyBusy] = useState(false);

  // Debounce de la búsqueda (300 ms)
  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedQ(q);
      setPage(1);
    }, 300);
    return () => clearTimeout(t);
  }, [q]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({
        limit: String(PAGE_SIZE),
        offset: String((page - 1) * PAGE_SIZE),
      });
      if (debouncedQ.trim()) params.set("q", debouncedQ.trim());
      if (action && action !== "todas") params.set("action", action);
      const res = await fetch(`/api/audit?${params.toString()}`, {
        cache: "no-store",
      });
      if (!res.ok) {
        if (res.status === 401) {
          toast.error("Tu sesión expiró. Vuelve a iniciar sesión.");
        } else {
          toast.error("No se pudo cargar la bitácora de auditoría.");
        }
        return;
      }
      setData((await res.json()) as AuditResponse);
    } catch {
      toast.error("No se pudo cargar la bitácora de auditoría.");
    } finally {
      setLoading(false);
    }
  }, [page, debouncedQ, action, reloadToken]);

  useEffect(() => {
    if (auditOpen) void load();
  }, [auditOpen, load]);

  const totalPages = Math.max(1, Math.ceil((data?.total ?? 0) / PAGE_SIZE));
  const entries = data?.entries ?? [];

  const openKeyDialog = (mode: "download" | "clear") => {
    setKey("");
    setShowKey(false);
    setKeyError(null);
    setKeyDialog(mode);
  };

  /** Verifica la clave contra /api/audit/verify y ejecuta la acción solicitada. */
  const confirmKeyAction = async () => {
    if (!key.trim()) {
      setKeyError("Introduce la clave maestra");
      return;
    }
    setKeyBusy(true);
    setKeyError(null);
    try {
      const verifyRes = await fetch("/api/audit/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key }),
      });
      if (!verifyRes.ok) {
        toast.error(
          verifyRes.status === 403
            ? "Solo los administradores pueden realizar esta acción."
            : "No se pudo verificar la clave maestra."
        );
        return;
      }
      const verified = (await verifyRes.json()) as { ok: boolean };
      if (!verified.ok) {
        setKeyError("Clave incorrecta");
        return;
      }
      if (keyDialog === "download") {
        await doDownload();
      } else if (keyDialog === "clear") {
        setConfirmClear(true);
      }
    } catch {
      toast.error("Error de red al verificar la clave maestra.");
    } finally {
      setKeyBusy(false);
    }
  };

  const doDownload = async () => {
    const res = await fetch("/api/audit/download", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ key }),
    });
    if (!res.ok) {
      setKeyError("Clave incorrecta");
      return;
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "nexoti-auditoria.json";
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    toast.success("Bitácora descargada (nexoti-auditoria.json).");
    setKeyDialog(null);
    setReloadToken((t) => t + 1); // refrescar: la descarga queda registrada como "exportar"
  };

  const doClear = async () => {
    setKeyBusy(true);
    try {
      const res = await fetch("/api/audit/clear", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key }),
      });
      if (!res.ok) {
        setKeyError("Clave incorrecta");
        setConfirmClear(false);
        return;
      }
      const body = (await res.json()) as { ok: boolean; removed: number };
      toast.success(`Bitácora vaciada (${body.removed} registros eliminados).`);
      setConfirmClear(false);
      setKeyDialog(null);
      setKey("");
      setPage(1);
      setReloadToken((t) => t + 1);
    } catch {
      toast.error("No se pudo vaciar la bitácora.");
    } finally {
      setKeyBusy(false);
    }
  };

  const openPasswordDialog = () => {
    setPwCurrent("");
    setPwNew("");
    setPwConfirm("");
    setPwError(null);
    setPwOpen(true);
  };

  /** Cambia la contraseña de la cuenta propia vía POST /api/auth/change-password. */
  const submitPasswordChange = async () => {
    if (!pwCurrent) {
      setPwError("Introduce tu contraseña actual.");
      return;
    }
    if (pwNew.length < 8) {
      setPwError("La nueva contraseña debe tener al menos 8 caracteres.");
      return;
    }
    if (pwNew !== pwConfirm) {
      setPwError("Las contraseñas no coinciden.");
      return;
    }
    setPwBusy(true);
    setPwError(null);
    try {
      const res = await fetch("/api/auth/change-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ currentPassword: pwCurrent, newPassword: pwNew }),
      });
      const body = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (res.status === 403) {
        setPwError(body.error ?? "La contraseña actual no es correcta");
        return;
      }
      if (!res.ok) {
        setPwError(body.error ?? `Error ${res.status}`);
        return;
      }
      toast.success("Contraseña actualizada");
      setPwOpen(false);
    } catch {
      toast.error("Error de red al cambiar la contraseña.");
    } finally {
      setPwBusy(false);
    }
  };

  const openMasterKeyDialog = () => {
    setMkCurrent("");
    setMkNew("");
    setMkConfirm("");
    setMkError(null);
    setMkOpen(true);
  };

  /** Rota la clave maestra de auditoría vía POST /api/audit/change-master-key. */
  const submitMasterKeyChange = async () => {
    if (!mkCurrent) {
      setMkError("Introduce la clave actual.");
      return;
    }
    if (mkNew.length < 8) {
      setMkError("La nueva clave debe tener al menos 8 caracteres.");
      return;
    }
    if (mkNew === mkCurrent) {
      setMkError("La nueva clave debe ser distinta de la actual.");
      return;
    }
    if (mkNew !== mkConfirm) {
      setMkError("Las claves no coinciden.");
      return;
    }
    setMkBusy(true);
    setMkError(null);
    try {
      const res = await fetch("/api/audit/change-master-key", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ currentKey: mkCurrent, newKey: mkNew }),
      });
      const body = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (res.status === 403) {
        setMkError(body.error ?? "La clave actual no es correcta");
        return;
      }
      if (!res.ok) {
        setMkError(body.error ?? `Error ${res.status}`);
        return;
      }
      toast.success("Clave maestra actualizada");
      setMkOpen(false);
    } catch {
      toast.error("Error de red al cambiar la clave maestra.");
    } finally {
      setMkBusy(false);
    }
  };

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" aria-label="Menú de configuración">
            <Settings2 className="h-5 w-5" aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-56">
          <DropdownMenuLabel>Configuración</DropdownMenuLabel>
          <DropdownMenuSeparator />
          {isAdmin ? (
            <DropdownMenuItem onSelect={() => setAuditOpen(true)}>
              <ScrollText className="mr-2 h-4 w-4" aria-hidden="true" />
              Bitácora de auditoría
            </DropdownMenuItem>
          ) : null}
          {session ? (
            <DropdownMenuItem onSelect={() => setAccountOpen(true)}>
              <UserRound className="mr-2 h-4 w-4" aria-hidden="true" />
              Mi cuenta
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuItem onSelect={() => setAboutOpen(true)}>
            <Info className="mr-2 h-4 w-4" aria-hidden="true" />
            Acerca de Nexo TI
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      {/* ---- Acerca de (v3.0, RF-64): diálogo corporativo con info del sistema ---- */}
      <AboutDialog open={aboutOpen} onOpenChange={setAboutOpen} />

      {/* ---- Mi cuenta ---- */}
      <Dialog open={accountOpen} onOpenChange={setAccountOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Mi cuenta</DialogTitle>
            <DialogDescription>
              Datos de tu sesión activa y seguridad de acceso.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-3 text-sm">
              <div className="flex items-center justify-between gap-4">
                <span className="text-muted-foreground">Nombre</span>
                <span className="font-medium">{session?.name ?? "—"}</span>
              </div>
              <div className="flex items-center justify-between gap-4">
                <span className="text-muted-foreground">Usuario</span>
                {meUsername ? (
                  <span className="font-mono font-medium" title="Identificador de inicio de sesión">
                    @{meUsername}
                  </span>
                ) : (
                  <span className="text-muted-foreground">—</span>
                )}
              </div>
              <div className="flex items-center justify-between gap-4">
                <span className="text-muted-foreground">Rol</span>
                <Badge variant="secondary">{session?.role ?? "—"}</Badge>
              </div>
            </div>
            <Separator />
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-sm text-muted-foreground">
                Se recomienda rotar tu contraseña de acceso periódicamente
                (mínimo 8 caracteres).
              </p>
              <Button
                variant="outline"
                className="shrink-0"
                onClick={openPasswordDialog}
              >
                <KeyRound className="mr-2 h-4 w-4" aria-hidden="true" />
                Cambiar mi contraseña
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* ---- Bitácora de auditoría ---- */}
      <Dialog open={auditOpen} onOpenChange={setAuditOpen}>
        <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle className="flex flex-wrap items-center gap-2">
              Bitácora de auditoría
              <Badge variant="secondary">
                {data?.stats.total ?? 0} registros
              </Badge>
              <span className="text-xs font-normal text-muted-foreground">
                Última actividad: {formatWhen(data?.stats.lastAt)}
              </span>
            </DialogTitle>
            <DialogDescription>
              Registro de accesos y operaciones del sistema (quién, qué, cuándo).
            </DialogDescription>
          </DialogHeader>

          {/* Filtros + acciones peligrosas */}
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <Input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Buscar usuario, entidad o detalle…"
              className="sm:max-w-xs"
              aria-label="Buscar en la bitácora"
            />
            <Select
              value={action}
              onValueChange={(v) => {
                setAction(v);
                setPage(1);
              }}
            >
              <SelectTrigger className="w-full sm:w-44" aria-label="Filtrar por acción">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="todas">Todas las acciones</SelectItem>
                {ACTION_OPTIONS.map((a) => (
                  <SelectItem key={a} value={a}>
                    {a}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <div className="flex flex-1 justify-end gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => openKeyDialog("download")}
              >
                <Download className="mr-2 h-4 w-4" aria-hidden="true" />
                Descargar JSON
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="border-destructive/50 text-destructive hover:bg-destructive/10 hover:text-destructive"
                onClick={() => openKeyDialog("clear")}
              >
                <Trash2 className="mr-2 h-4 w-4" aria-hidden="true" />
                Vaciar bitácora
              </Button>
            </div>
          </div>

          {/* Tabla */}
          <div className="max-h-[55vh] overflow-y-auto rounded-md border [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-slate-300 dark:[&::-webkit-scrollbar-thumb]:bg-slate-600">
            <Table>
              <TableHeader>
                <TableRow className="bg-muted/60 hover:bg-muted/60">
                  <TableHead className="sticky top-0 z-10 bg-muted/60">Hora</TableHead>
                  <TableHead className="sticky top-0 z-10 bg-muted/60">Usuario</TableHead>
                  <TableHead className="sticky top-0 z-10 bg-muted/60">Rol</TableHead>
                  <TableHead className="sticky top-0 z-10 bg-muted/60">Acción</TableHead>
                  <TableHead className="sticky top-0 z-10 bg-muted/60">Entidad</TableHead>
                  <TableHead className="sticky top-0 z-10 bg-muted/60">Detalles</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {loading ? (
                  Array.from({ length: 8 }).map((_, i) => (
                    <TableRow key={`sk-${i}`}>
                      {Array.from({ length: 6 }).map((__, j) => (
                        <TableCell key={`sk-${i}-${j}`}>
                          <Skeleton className="h-4 w-full max-w-28" />
                        </TableCell>
                      ))}
                    </TableRow>
                  ))
                ) : entries.length === 0 ? (
                  <TableRow>
                    <TableCell
                      colSpan={6}
                      className="h-24 text-center text-muted-foreground"
                    >
                      Sin registros aún
                    </TableCell>
                  </TableRow>
                ) : (
                  entries.map((e) => (
                    <TableRow key={e.id}>
                      <TableCell className="text-muted-foreground">
                        {formatWhen(e.at)}
                      </TableCell>
                      <TableCell className="font-medium">{e.user}</TableCell>
                      <TableCell className="text-muted-foreground">{e.role}</TableCell>
                      <TableCell>
                        <Badge
                          variant="outline"
                          className={actionBadgeClass(e.action)}
                        >
                          {e.action}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <span
                          className="block max-w-40 truncate"
                          title={e.entityId ? `${e.entity} · ${e.entityId}` : e.entity}
                        >
                          {e.entity}
                          {e.entityId ? ` · ${e.entityId}` : ""}
                        </span>
                      </TableCell>
                      <TableCell>
                        <span
                          className="block max-w-56 truncate text-muted-foreground"
                          title={e.details ?? ""}
                        >
                          {e.details ?? "—"}
                        </span>
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>

          {/* Paginación */}
          <div className="flex items-center justify-between">
            <span className="text-sm text-muted-foreground">
              Página {page} de {totalPages}
            </span>
            <div className="flex gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={page <= 1 || loading}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                Anterior
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={page >= totalPages || loading}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              >
                Siguiente
              </Button>
            </div>
          </div>

          {/* Clave maestra: rotación */}
          <Separator />
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-1">
              <p className="text-sm font-medium leading-none">Clave maestra</p>
              <p className="text-sm text-muted-foreground">
                La clave maestra protege la descarga/vaciado de la bitácora y las
                operaciones destructivas de datos. Puedes rotarla cuando lo
                necesites (mínimo 8 caracteres).
              </p>
            </div>
            <Button
              variant="outline"
              size="sm"
              className="shrink-0"
              onClick={openMasterKeyDialog}
            >
              <KeyRound className="mr-2 h-4 w-4" aria-hidden="true" />
              Cambiar clave maestra
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* ---- Clave maestra (descarga / vaciado) ---- */}
      <Dialog
        open={keyDialog !== null}
        onOpenChange={(open) => {
          if (!open) setKeyDialog(null);
        }}
      >
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>
              {keyDialog === "clear" ? "Vaciar bitácora" : "Descargar bitácora"}
            </DialogTitle>
            <DialogDescription>
              Introduce la clave maestra de auditoría para continuar.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1">
            <div className="relative">
              <Input
                type={showKey ? "text" : "password"}
                value={key}
                onChange={(e) => {
                  setKey(e.target.value);
                  setKeyError(null);
                }}
                placeholder="Clave maestra"
                autoComplete="off"
                aria-label="Clave maestra de auditoría"
                className="pr-10"
              />
              <button
                type="button"
                onClick={() => setShowKey((s) => !s)}
                aria-label={showKey ? "Ocultar clave" : "Mostrar clave"}
                className="absolute inset-y-0 right-0 flex items-center px-3 text-muted-foreground hover:text-foreground"
              >
                {showKey ? (
                  <EyeOff className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Eye className="h-4 w-4" aria-hidden="true" />
                )}
              </button>
            </div>
            {keyError ? (
              <p className="text-sm font-medium text-destructive">{keyError}</p>
            ) : null}
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setKeyDialog(null)}
              disabled={keyBusy}
            >
              Cancelar
            </Button>
            <Button onClick={() => void confirmKeyAction()} disabled={keyBusy}>
              {keyBusy ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
              ) : null}
              Confirmar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ---- Cambiar clave maestra ---- */}
      <Dialog
        open={mkOpen}
        onOpenChange={(open) => {
          if (!open && !mkBusy) setMkOpen(false);
        }}
      >
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Cambiar clave maestra</DialogTitle>
            <DialogDescription>
              La clave maestra protege la descarga/vaciado de la bitácora y las
              operaciones destructivas de datos.
            </DialogDescription>
          </DialogHeader>
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (!mkBusy) void submitMasterKeyChange();
            }}
          >
            <div className="grid gap-2">
              <Label htmlFor="mk-current">Clave actual</Label>
              <PasswordInput
                id="mk-current"
                value={mkCurrent}
                onChange={(e) => {
                  setMkCurrent(e.target.value);
                  setMkError(null);
                }}
                autoComplete="current-password"
                disabled={mkBusy}
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="mk-new">Nueva clave (mínimo 8 caracteres)</Label>
              <PasswordInput
                id="mk-new"
                value={mkNew}
                onChange={(e) => {
                  setMkNew(e.target.value);
                  setMkError(null);
                }}
                autoComplete="new-password"
                disabled={mkBusy}
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="mk-confirm">Confirmar nueva clave</Label>
              <PasswordInput
                id="mk-confirm"
                value={mkConfirm}
                onChange={(e) => {
                  setMkConfirm(e.target.value);
                  setMkError(null);
                }}
                autoComplete="new-password"
                disabled={mkBusy}
              />
            </div>
            {mkError ? (
              <Alert variant="destructive">
                <ShieldAlert className="h-4 w-4" aria-hidden="true" />
                <AlertDescription>{mkError}</AlertDescription>
              </Alert>
            ) : null}
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setMkOpen(false)}
                disabled={mkBusy}
              >
                Cancelar
              </Button>
              <Button type="submit" disabled={mkBusy}>
                {mkBusy ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <KeyRound className="mr-2 h-4 w-4" aria-hidden="true" />
                )}
                Guardar nueva clave
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* ---- Cambiar mi contraseña ---- */}
      <Dialog
        open={pwOpen}
        onOpenChange={(open) => {
          if (!open && !pwBusy) setPwOpen(false);
        }}
      >
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Cambiar mi contraseña</DialogTitle>
            <DialogDescription>
              Usa al menos 8 caracteres. Tu sesión actual no se ve afectada.
            </DialogDescription>
          </DialogHeader>
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (!pwBusy) void submitPasswordChange();
            }}
          >
            <div className="grid gap-2">
              <Label htmlFor="pw-current">Contraseña actual</Label>
              <PasswordInput
                id="pw-current"
                value={pwCurrent}
                onChange={(e) => {
                  setPwCurrent(e.target.value);
                  setPwError(null);
                }}
                autoComplete="current-password"
                disabled={pwBusy}
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="pw-new">Nueva contraseña (mínimo 8 caracteres)</Label>
              <PasswordInput
                id="pw-new"
                value={pwNew}
                onChange={(e) => {
                  setPwNew(e.target.value);
                  setPwError(null);
                }}
                autoComplete="new-password"
                disabled={pwBusy}
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="pw-confirm">Confirmar</Label>
              <PasswordInput
                id="pw-confirm"
                value={pwConfirm}
                onChange={(e) => {
                  setPwConfirm(e.target.value);
                  setPwError(null);
                }}
                autoComplete="new-password"
                disabled={pwBusy}
              />
            </div>
            {pwError ? (
              <Alert variant="destructive">
                <ShieldAlert className="h-4 w-4" aria-hidden="true" />
                <AlertDescription>{pwError}</AlertDescription>
              </Alert>
            ) : null}
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setPwOpen(false)}
                disabled={pwBusy}
              >
                Cancelar
              </Button>
              <Button type="submit" disabled={pwBusy}>
                {pwBusy ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <KeyRound className="mr-2 h-4 w-4" aria-hidden="true" />
                )}
                Guardar contraseña
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* ---- Confirmación adicional para vaciar ---- */}
      <AlertDialog open={confirmClear} onOpenChange={setConfirmClear}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>¿Eliminar TODOS los registros?</AlertDialogTitle>
            <AlertDialogDescription>
              Esta acción no se puede deshacer. Se eliminará permanentemente
              todo el historial de auditoría y quedará solo el registro del
              vaciado.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={keyBusy}>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-white hover:bg-destructive/90"
              onClick={(e) => {
                e.preventDefault(); // mantener el diálogo abierto hasta terminar
                void doClear();
              }}
              disabled={keyBusy}
            >
              {keyBusy ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
              ) : null}
              Sí, eliminar todo
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
