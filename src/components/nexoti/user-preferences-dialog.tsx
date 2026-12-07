"use client";
// Nexo TI — Diálogo de preferencias del usuario (v4.7)
// Autónomo: se monta desde el menú de usuario del app-shell. Al abrir carga
// GET /api/users/me/preferences; al guardar hace PUT, toasta y cierra. Cerrar
// sin guardar descarta los cambios (es preferencia, no dato crítico).
// v4.7: sección «Seguridad y privacidad» — gestión del doble factor (RF-153),
// descarga RGPD de datos personales y eliminación de la cuenta.
import { useEffect, useState } from "react";
import type { JSX } from "react";
import { toast } from "sonner";
import {
  BellRing, Clock, Download, Languages, Loader2, PenLine, RotateCcw, ShieldCheck, Trash2,
} from "lucide-react";
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter,
  AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
// (v4.5.1, RF-130) término de glosario con ayuda inmediata (nivel 3)
import { HelpTerm } from "@/components/nexoti/help/help-term";
import { PasswordInput } from "@/components/nexoti/password-input";
// (v4.7, RF-153) gestor completo del doble factor TOTP
import { TwoFactorDialog } from "@/components/nexoti/two-factor-dialog";
import { setAuthToken } from "@/lib/nexoti/auth-client";
import { apiGet, apiPost, apiPut } from "@/lib/nexoti/api";
import type { UserPreferences } from "@/lib/nexoti/types";

const SIGNATURE_MAX = 500;

interface NotifyPrefsState {
  asignacion: boolean;
  comentarios: boolean;
  escala: boolean;
  resumen: boolean;
  usarFirma: boolean;
}

/** notifyPrefs llega null cuando el perfil nunca lo fijó: todo en true. */
const ALL_ON: NotifyPrefsState = {
  asignacion: true, comentarios: true, escala: true, resumen: true, usarFirma: true,
};

const NOTIFY_ITEMS: Array<{
  key: keyof Omit<NotifyPrefsState, "usarFirma">;
  label: string;
  description: string;
}> = [
  { key: "asignacion", label: "Asignación", description: "Cuando te asignen un ticket." },
  { key: "comentarios", label: "Comentarios", description: "Nueva actividad en tickets que sigues." },
  { key: "escala", label: "Escalamientos", description: "Cuando un SLA escale." },
  { key: "resumen", label: "Resumen diario", description: "Resumen del día por correo." },
];

export function UserPreferencesDialog(props: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  /** (v4.8, RF-159) Política 2FA organizacional ("opcional" | "recomendado"
   *  | "obligatorio"). Si no llega, el diálogo la consulta a /api/auth/me al
   *  abrirse (silencioso) — suficiente para el aviso de política obligatoria. */
  politica2fa?: string;
}): JSX.Element {
  const { open, onOpenChange, politica2fa: politica2faProp } = props;
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [reload, setReload] = useState(0);

  const [signature, setSignature] = useState("");
  const [notify, setNotify] = useState<NotifyPrefsState>(ALL_ON);
  const [emailLanguage, setEmailLanguage] = useState<"es" | "en">("es");
  const [timezone, setTimezone] = useState("America/Guatemala");

  // v4.7 (RF-153/RGPD): estado de la sección «Seguridad y privacidad»
  const [twoFactorOpen, setTwoFactorOpen] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deletePassword, setDeletePassword] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  // v4.8 (RF-159): política 2FA vigente (prop o /api/auth/me) para el aviso
  // de política obligatoria en la sección de seguridad.
  const [politica2fa, setPolitica2fa] = useState<string | undefined>(politica2faProp);

  useEffect(() => {
    if (!open) return;
    // La prop manda; si no llega se consulta /me en silencio (best-effort:
    // sin política conocida simplemente no se pinta el aviso).
    if (politica2faProp) {
      setPolitica2fa(politica2faProp);
      return;
    }
    let alive = true;
    fetch("/api/auth/me", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { politica2fa?: string } | null) => {
        if (alive && d && typeof d.politica2fa === "string") setPolitica2fa(d.politica2fa);
      })
      .catch(() => {
        // sin política → no hay aviso que mostrar
      });
    return () => {
      alive = false;
    };
  }, [open, politica2faProp]);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    setLoading(true);
    setError(null);
    apiGet<UserPreferences>("/api/users/me/preferences")
      .then((p) => {
        if (!alive) return;
        setSignature(p.signature ?? "");
        const np = p.notifyPrefs;
        setNotify({
          asignacion: np?.asignacion ?? true,
          comentarios: np?.comentarios ?? true,
          escala: np?.escala ?? true,
          resumen: np?.resumen ?? true,
          usarFirma: np?.usarFirma ?? true,
        });
        setEmailLanguage(p.emailLanguage === "en" ? "en" : "es");
        setTimezone(p.timezone ?? "America/Guatemala");
      })
      .catch((e) => {
        if (alive) setError(e instanceof Error ? e.message : "No se pudieron cargar las preferencias");
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => { alive = false; };
  }, [open, reload]);

  const setNotifyFlag = (key: keyof NotifyPrefsState, v: boolean) =>
    setNotify((prev) => ({ ...prev, [key]: v }));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    try {
      await apiPut("/api/users/me/preferences", {
        signature: signature.trim() || null,
        notifyPrefs: notify,
        emailLanguage,
      });
      toast.success("Preferencias guardadas");
      onOpenChange(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "No se pudieron guardar las preferencias");
    } finally {
      setSaving(false);
    }
  }

  // ---- v4.7 (RGPD): descarga del export JSON de datos personales ----
  async function handleExport() {
    if (exporting) return;
    setExporting(true);
    try {
      const res = await fetch("/api/users/me/export", { cache: "no-store" });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(data.error || "No se pudo preparar la descarga");
      }
      const blob = await res.blob();
      // Nombre sugerido por el servidor (content-disposition) con respaldo.
      const disposition = res.headers.get("content-disposition") ?? "";
      const filename = /filename="?([^";]+)"?/i.exec(disposition)?.[1] ?? "nexoti-datos.json";
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast.success("Descarga iniciada");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "No se pudo iniciar la descarga");
    } finally {
      setExporting(false);
    }
  }

  // ---- v4.7 (RGPD): eliminación/anonimización de la cuenta ----
  async function confirmDelete() {
    if (deleting) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await apiPost<{ ok: boolean }>("/api/users/me/delete", { password: deletePassword });
      toast.success("Cuenta eliminada");
      setDeleteOpen(false);
      onOpenChange(false);
      // Cierre de sesión forzoso: el hook useAuth de page.tsx es otra
      // instancia (estado aislado), así que se limpia el token local y se
      // recarga para que el gate de sesión reevalúe desde cero.
      await fetch("/api/auth/logout", { method: "POST" }).catch(() => {});
      setAuthToken(null);
      window.location.reload();
    } catch (err) {
      // 403 root u contraseña incorrecta: el mensaje del servidor se muestra
      // dentro del propio AlertDialog para no perder el contexto.
      setDeleteError(err instanceof Error ? err.message : "No se pudo eliminar la cuenta");
    } finally {
      setDeleting(false);
    }
  }

  return (
    <>
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Mis preferencias</DialogTitle>
          <DialogDescription>
            Firma insertable en tus respuestas, notificaciones e idioma de los correos.
          </DialogDescription>
        </DialogHeader>

        {loading ? (
          <div className="space-y-4" aria-busy="true">
            <div className="space-y-2">
              <Skeleton className="h-4 w-16" />
              <Skeleton className="h-20 w-full" />
            </div>
            <div className="space-y-2">
              <Skeleton className="h-4 w-28" />
              <Skeleton className="h-32 w-full" />
            </div>
            <div className="space-y-2">
              <Skeleton className="h-4 w-36" />
              <Skeleton className="h-9 w-full" />
            </div>
          </div>
        ) : error ? (
          <div className="space-y-3" role="alert">
            <p className="text-sm text-destructive">{error}</p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="w-fit"
              onClick={() => setReload((n) => n + 1)}
            >
              <RotateCcw className="h-4 w-4" aria-hidden="true" /> Reintentar
            </Button>
          </div>
        ) : (
          <form onSubmit={(e) => void submit(e)} className="space-y-6">
            {/* ---- Firma ---- */}
            <section aria-labelledby="pref-firma-h" className="space-y-3">
              <div className="flex items-center gap-2">
                <PenLine className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                <h3 id="pref-firma-h" className="text-sm font-semibold"><HelpTerm slug="firma-usuario">Firma</HelpTerm></h3>
              </div>
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <Label htmlFor="pref-signature">Texto de la firma</Label>
                  {signature.length > 0 && (
                    <span className="text-xs tabular-nums text-muted-foreground" aria-hidden="true">
                      {signature.length} / {SIGNATURE_MAX}
                    </span>
                  )}
                </div>
                <Textarea
                  id="pref-signature"
                  value={signature}
                  onChange={(e) => setSignature(e.target.value)}
                  rows={3}
                  maxLength={SIGNATURE_MAX}
                  placeholder={"-- Tu nombre\nSoporte Nivel 1"}
                  disabled={saving}
                />
              </div>
              {signature.trim().length > 0 && (
                <div className="rounded-md bg-muted px-3 py-2">
                  <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                    Vista previa
                  </p>
                  <p className="whitespace-pre-wrap text-sm">{signature}</p>
                </div>
              )}
              <div className="flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <Label htmlFor="pref-usar-firma" className="text-sm">Insertar firma en mis respuestas</Label>
                  <p className="text-xs text-muted-foreground">Se añade al final de cada respuesta que escribas.</p>
                </div>
                <Switch
                  id="pref-usar-firma"
                  checked={notify.usarFirma}
                  onCheckedChange={(v) => setNotifyFlag("usarFirma", v)}
                  disabled={saving}
                />
              </div>
            </section>

            {/* ---- Notificaciones ---- */}
            <section aria-labelledby="pref-notify-h" className="space-y-3">
              <div className="flex items-center gap-2">
                <BellRing className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                <h3 id="pref-notify-h" className="text-sm font-semibold">Notificaciones</h3>
              </div>
              <div className="divide-y rounded-lg border">
                {NOTIFY_ITEMS.map((item) => (
                  <div key={item.key} className="flex items-center justify-between gap-4 p-3">
                    <div className="min-w-0">
                      <Label htmlFor={`pref-${item.key}`} className="text-sm">{item.label}</Label>
                      <p className="text-xs text-muted-foreground">{item.description}</p>
                    </div>
                    <Switch
                      id={`pref-${item.key}`}
                      checked={notify[item.key]}
                      onCheckedChange={(v) => setNotifyFlag(item.key, v)}
                      disabled={saving}
                    />
                  </div>
                ))}
              </div>
              <p className="text-xs text-muted-foreground">
                Las notificaciones críticas del sistema siempre se envían.
              </p>
            </section>

            {/* ---- Idioma de los correos ---- */}
            <section aria-labelledby="pref-lang-h" className="space-y-3">
              <div className="flex items-center gap-2">
                <Languages className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                <h3 id="pref-lang-h" className="text-sm font-semibold">Idioma de los correos</h3>
              </div>
              <div className="space-y-2">
                <Label htmlFor="pref-email-lang">Idioma preferido</Label>
                <Select
                  value={emailLanguage}
                  onValueChange={(v) => setEmailLanguage(v === "en" ? "en" : "es")}
                  disabled={saving}
                >
                  <SelectTrigger id="pref-email-lang" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="es">Español</SelectItem>
                    <SelectItem value="en">English</SelectItem>
                  </SelectContent>
                </Select>
                <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  Zona horaria: {timezone}
                </p>
              </div>
            </section>

            {/* ---- Seguridad y privacidad (v4.7, RF-153/RGPD) ---- */}
            <section aria-labelledby="pref-security-h" className="space-y-3">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                <h3 id="pref-security-h" className="text-sm font-semibold">Seguridad y privacidad</h3>
              </div>
              {/* v4.8 (RF-159): aviso cuando la organización exige el doble factor */}
              {politica2fa === "obligatorio" && (
                <Alert>
                  <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                  <AlertDescription>
                    Política obligatoria: la verificación en dos pasos es requerida por tu organización.
                  </AlertDescription>
                </Alert>
              )}
              <div className="divide-y rounded-lg border">
                {/* Doble factor (RF-153) */}
                <div className="flex items-center justify-between gap-4 p-3">
                  <div className="min-w-0">
                    <p className="text-sm font-medium">Verificación en dos pasos (2FA)</p>
                    <p className="text-xs text-muted-foreground">
                      Protege tu cuenta con un código de tu app de autenticación
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="shrink-0"
                    onClick={() => setTwoFactorOpen(true)}
                  >
                    Gestionar
                  </Button>
                </div>
                {/* Descarga RGPD */}
                <div className="flex items-center justify-between gap-4 p-3">
                  <div className="min-w-0">
                    <p className="text-sm font-medium">Descargar mis datos</p>
                    <p className="text-xs text-muted-foreground">
                      Exportación JSON con tus datos personales (RGPD)
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="shrink-0"
                    onClick={() => void handleExport()}
                    disabled={exporting}
                    aria-busy={exporting}
                  >
                    {exporting ? (
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <Download className="h-4 w-4" aria-hidden="true" />
                    )}
                    Descargar
                  </Button>
                </div>
                {/* Eliminación de cuenta */}
                <div className="flex items-center justify-between gap-4 p-3">
                  <div className="min-w-0">
                    <p className="text-sm font-medium">Eliminar mi cuenta</p>
                    <p className="text-xs text-muted-foreground">
                      Anonimiza tu cuenta y borra tus datos personales. Los tickets se conservan.
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="shrink-0 border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive dark:border-destructive/50"
                    onClick={() => {
                      setDeletePassword("");
                      setDeleteError(null);
                      setDeleteOpen(true);
                    }}
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                    Eliminar…
                  </Button>
                </div>
              </div>
            </section>

            <DialogFooter className="gap-2">
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
                Cancelar
              </Button>
              <Button type="submit" disabled={saving}>
                {saving && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                {saving ? "Guardando…" : "Guardar preferencias"}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>

    {/* (v4.7, RF-153) gestor de doble factor — el propio diálogo muestra el
        estado real (activar o desactivar) al abrirse, así que tras
        onStateChanged no hace falta refrescar nada aquí. */}
    <TwoFactorDialog open={twoFactorOpen} onOpenChange={setTwoFactorOpen} />

    {/* (v4.7, RGPD) confirmación de eliminación de cuenta con contraseña */}
    <AlertDialog
      open={deleteOpen}
      onOpenChange={(o) => {
        setDeleteOpen(o);
        if (!o) {
          setDeletePassword("");
          setDeleteError(null);
        }
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>¿Eliminar tu cuenta?</AlertDialogTitle>
          <AlertDialogDescription>
            Tu cuenta se anonimizará y se borrarán tus datos personales: perfil, contactos,
            credenciales y preferencias. Los tickets que creaste se conservan para la
            trazabilidad del historial. Esta acción no se puede deshacer.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div className="space-y-2">
          <Label htmlFor="pref-delete-password">Confirma tu contraseña</Label>
          <PasswordInput
            id="pref-delete-password"
            autoComplete="current-password"
            placeholder="••••••••"
            value={deletePassword}
            onChange={(e) => setDeletePassword(e.target.value)}
            disabled={deleting}
            required
            aria-invalid={deleteError !== null || undefined}
            aria-describedby={deleteError ? "pref-delete-error" : undefined}
          />
          {deleteError && (
            <Alert variant="destructive" id="pref-delete-error">
              <Trash2 className="h-4 w-4" aria-hidden="true" />
              <AlertTitle>{deleteError}</AlertTitle>
            </Alert>
          )}
        </div>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={deleting}>Cancelar</AlertDialogCancel>
          <Button
            type="button"
            variant="destructive"
            onClick={() => void confirmDelete()}
            disabled={deleting || !deletePassword}
            aria-busy={deleting}
          >
            {deleting && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
            {deleting ? "Eliminando…" : "Eliminar definitivamente"}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
    </>
  );
}
