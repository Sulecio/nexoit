"use client";
// Nexo TI — Administración de personalización de marca (branding)
// Pestaña autónoma del área de administración: identidad visual (logo),
// textos del portal, color de acento y vista previa en vivo del hero y login.
import { useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
  AlertTriangle, Check, Eye, Image as ImageIcon, Loader2, Mail, Palette,
  RotateCcw, Save, Type, Upload, X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card, CardContent, CardDescription, CardHeader, CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { useBranding } from "@/lib/nexoti/use-branding";
import {
  BRANDING_ACCENT_SWATCHES, BRANDING_DEFAULTS, shadeHex, type BrandingSettings,
} from "@/lib/nexoti/branding";
import { cn } from "@/lib/utils";

const LOGO_MAX_BYTES = 300 * 1024; // 300 KB

const TEXT_FIELDS: {
  key: keyof BrandingSettings;
  label: string;
  placeholder: string;
  hint?: string;
}[] = [
  { key: "company_name", label: "Nombre de la organización", placeholder: "Nexo TI" },
  {
    key: "hero_title", label: "Título del hero del portal",
    placeholder: "Centro de soporte tecnológico",
    hint: "Es el encabezado grande que ven los clientes al entrar al portal.",
  },
  {
    key: "hero_subtitle", label: "Subtítulo del hero del portal",
    placeholder: "Abre un ticket, consulta el estado de tus solicitudes…",
  },
  { key: "login_message", label: "Mensaje de bienvenida del login", placeholder: "Bienvenido" },
  { key: "support_email", label: "Correo de soporte", placeholder: "soporte@nexoti.gt" },
  { key: "footer_text", label: "Texto del pie de portal", placeholder: "Departamento de Informática" },
];

export function AdminBranding() {
  const { settings, loading, save, forbidden } = useBranding();
  const [override, setOverride] = useState<Partial<BrandingSettings>>({});
  const [saving, setSaving] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  // Borrador en vivo: lo cargado del servidor + las ediciones locales sin guardar.
  const draft = useMemo<BrandingSettings>(() => ({ ...settings, ...override }), [settings, override]);

  const set = (key: keyof BrandingSettings, value: string) =>
    setOverride((o) => ({ ...o, [key]: value }));

  const onLogoFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = ""; // permite volver a seleccionar el mismo archivo
    if (!file) return;
    if (file.size > LOGO_MAX_BYTES) {
      toast.error("El logo supera 300 KB. Reduce su tamaño antes de subirlo.");
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => toast.error("No se pudo leer el archivo del logo");
    reader.onload = () => {
      if (typeof reader.result === "string") set("logo_dataurl", reader.result);
    };
    reader.readAsDataURL(file);
  };

  const onSave = async () => {
    if (saving) return;
    setSaving(true);
    await save(draft);
    setSaving(false);
  };

  const onReset = async () => {
    const confirmed = window.confirm(
      "¿Restablecer todos los valores de personalización a los predeterminados? Los cambios no guardados se perderán."
    );
    if (!confirmed) return;
    setOverride({});
    setSaving(true);
    await save(BRANDING_DEFAULTS);
    setSaving(false);
  };

  if (loading) {
    return (
      <div className="space-y-4" aria-busy="true">
        <Skeleton className="h-10 w-64" />
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_380px]">
          <div className="space-y-4">
            <Skeleton className="h-64 w-full rounded-xl" />
            <Skeleton className="h-80 w-full rounded-xl" />
            <Skeleton className="h-32 w-full rounded-xl" />
          </div>
          <Skeleton className="h-96 w-full rounded-xl" />
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 className="text-lg font-semibold tracking-tight">Personalización de marca</h2>
          <p className="text-sm text-muted-foreground">
            Ajusta la identidad del portal del cliente y de la pantalla de acceso.
          </p>
        </div>
        <Badge variant="outline" className="gap-1.5 text-xs text-muted-foreground">
          <Eye className="h-3 w-3" aria-hidden="true" /> Vista previa en vivo
        </Badge>
      </div>

      {forbidden && (
        <p
          role="alert"
          className="flex items-center gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
        >
          <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
          Requiere sesión de administrador
        </p>
      )}

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_380px]">
        {/* Columna de edición */}
        <div className="space-y-4">
          {/* Identidad visual */}
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <ImageIcon className="h-4 w-4 text-primary" aria-hidden="true" />
                Identidad visual
              </CardTitle>
              <CardDescription>
                Logo y nombre que se muestran en el portal y el login (PNG, JPG, SVG o WebP, máx. 300 KB).
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid gap-1.5">
                <Label htmlFor="br-company">Nombre de la organización</Label>
                <Input
                  id="br-company"
                  value={draft.company_name}
                  onChange={(e) => set("company_name", e.target.value)}
                  placeholder={BRANDING_DEFAULTS.company_name}
                  maxLength={120}
                />
              </div>

              <div className="grid gap-1.5">
                <Label>Logo</Label>
                <div className="flex flex-wrap items-start gap-4">
                  <div className="flex h-24 w-24 items-center justify-center overflow-hidden rounded-xl border-2 border-dashed bg-muted/40 p-2">
                    {draft.logo_dataurl ? (
                      <img
                        src={draft.logo_dataurl}
                        alt="Vista previa del logo"
                        className="max-h-full max-w-full object-contain"
                      />
                    ) : (
                      <span className="flex h-12 w-12 items-center justify-center rounded-lg bg-primary text-lg font-black tracking-tight text-primary-foreground">
                        NX
                      </span>
                    )}
                  </div>
                  <div className="flex flex-col gap-2">
                    <input
                      ref={fileRef}
                      type="file"
                      accept="image/png,image/jpeg,image/svg+xml,image/webp"
                      className="hidden"
                      onChange={onLogoFile}
                      aria-hidden="true"
                      tabIndex={-1}
                    />
                    <Button
                      type="button" variant="outline" size="sm"
                      onClick={() => fileRef.current?.click()}
                    >
                      <Upload className="h-4 w-4" aria-hidden="true" /> Subir logo
                    </Button>
                    {draft.logo_dataurl && (
                      <Button
                        type="button" variant="ghost" size="sm"
                        className="text-destructive hover:text-destructive"
                        onClick={() => set("logo_dataurl", "")}
                      >
                        <X className="h-4 w-4" aria-hidden="true" /> Quitar logo
                      </Button>
                    )}
                    <p className="max-w-52 text-xs text-muted-foreground">
                      Sin logo se muestra el monograma con el color de acento.
                    </p>
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Textos del portal */}
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <Type className="h-4 w-4 text-primary" aria-hidden="true" />
                Textos del portal
              </CardTitle>
              <CardDescription>
                Mensajes visibles para los clientes en el portal y en la pantalla de acceso.
              </CardDescription>
            </CardHeader>
            <CardContent className="grid gap-4 sm:grid-cols-2">
              {TEXT_FIELDS.map((f) => (
                <div
                  key={f.key}
                  className={cn(
                    "grid gap-1.5",
                    (f.key === "hero_title" || f.key === "hero_subtitle") && "sm:col-span-2"
                  )}
                >
                  <Label htmlFor={`br-${f.key}`}>{f.label}</Label>
                  <Input
                    id={`br-${f.key}`}
                    value={draft[f.key]}
                    onChange={(e) => set(f.key, e.target.value)}
                    placeholder={f.placeholder}
                    maxLength={280}
                  />
                  {f.hint && <p className="text-xs text-muted-foreground">{f.hint}</p>}
                </div>
              ))}
            </CardContent>
          </Card>

          {/* Color de acento */}
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <Palette className="h-4 w-4 text-primary" aria-hidden="true" />
                Color de acento
              </CardTitle>
              <CardDescription>
                Define el degradado del hero y los toques de color del portal.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="flex flex-wrap items-center gap-3">
                {BRANDING_ACCENT_SWATCHES.map((c) => {
                  const active = draft.accent_color.toLowerCase() === c.toLowerCase();
                  return (
                    <button
                      key={c}
                      type="button"
                      onClick={() => set("accent_color", c)}
                      aria-label={`Usar acento ${c}`}
                      aria-pressed={active}
                      className={cn(
                        "flex h-9 w-9 items-center justify-center rounded-full border-2 shadow-inner transition-transform hover:scale-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                        active ? "border-foreground" : "border-transparent"
                      )}
                      style={{ backgroundColor: c }}
                    >
                      {active && <Check className="h-4 w-4 text-white" aria-hidden="true" />}
                    </button>
                  );
                })}
                <span className="mx-1 hidden h-6 w-px bg-border sm:block" aria-hidden="true" />
                <label className="flex items-center gap-2">
                  <span className="text-sm text-muted-foreground">Personalizado</span>
                  <Input
                    type="color"
                    value={/^#[0-9a-fA-F]{6}$/.test(draft.accent_color) ? draft.accent_color : "#042556"}
                    onChange={(e) => set("accent_color", e.target.value)}
                    className="h-9 w-14 cursor-pointer p-1"
                    aria-label="Color de acento personalizado"
                  />
                  <span className="font-mono text-xs text-muted-foreground">{draft.accent_color}</span>
                </label>
              </div>
            </CardContent>
          </Card>

          <div className="flex flex-wrap gap-2">
            <Button onClick={onSave} disabled={saving}>
              {saving
                ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                : <Save className="h-4 w-4" aria-hidden="true" />}
              Guardar cambios
            </Button>
            <Button variant="ghost" onClick={onReset} disabled={saving}>
              <RotateCcw className="h-4 w-4" aria-hidden="true" />
              Restablecer valores por defecto
            </Button>
          </div>
        </div>

        {/* Columna de vista previa (sticky) */}
        <div className="space-y-4 lg:sticky lg:top-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Vista previa</CardTitle>
              <CardDescription>Así verán los clientes tu marca.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <BrandPreviewHero settings={draft} />
              <BrandPreviewLogin settings={draft} />
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}

// ==================== Vista previa del hero del portal ====================

function BrandPreviewHero({ settings }: { settings: BrandingSettings }) {
  const accent = settings.accent_color || BRANDING_DEFAULTS.accent_color;
  return (
    <div
      className="relative overflow-hidden rounded-xl p-4 text-white shadow-sm"
      style={{
        background: `linear-gradient(135deg, ${shadeHex(accent, 0.1)} 0%, ${accent} 48%, ${shadeHex(accent, -0.32)} 100%)`,
      }}
      aria-hidden="true"
    >
      <div className="pointer-events-none absolute -right-10 -top-12 h-32 w-32 rounded-full bg-white/10 blur-2xl" />
      <div
        className="pointer-events-none absolute inset-0 opacity-10"
        style={{
          backgroundImage: "radial-gradient(circle, #fff 1px, transparent 1px)",
          backgroundSize: "16px 16px",
        }}
      />
      <div className="relative space-y-2">
        <div className="flex items-center gap-2">
          {settings.logo_dataurl ? (
            <img
              src={settings.logo_dataurl}
              alt=""
              className="h-7 w-7 rounded-md bg-white/90 object-contain p-0.5"
            />
          ) : (
            <span className="flex h-7 w-7 items-center justify-center rounded-md bg-white/15 text-[11px] font-black">
              NX
            </span>
          )}
          <span className="text-xs font-semibold">{settings.company_name || "Nexo TI"}</span>
        </div>
        <p className="text-sm font-bold leading-snug">{settings.hero_title || "Centro de soporte"}</p>
        <p className="line-clamp-2 text-[11px] leading-relaxed text-white/80">
          {settings.hero_subtitle || "Abre un ticket y consulta el estado de tus solicitudes."}
        </p>
        <div className="flex gap-2 pt-1">
          <span className="rounded-md bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-900">
            Nuevo ticket
          </span>
          <span className="rounded-md border border-white/40 bg-white/10 px-2.5 py-1 text-[11px] font-semibold">
            Centro de ayuda
          </span>
        </div>
      </div>
    </div>
  );
}

// ==================== Vista previa del login ====================

function BrandPreviewLogin({ settings }: { settings: BrandingSettings }) {
  const accent = settings.accent_color || BRANDING_DEFAULTS.accent_color;
  return (
    <div className="rounded-xl border bg-card p-4 shadow-sm" aria-hidden="true">
      <div className="flex flex-col items-center gap-2 text-center">
        {settings.logo_dataurl ? (
          <img
            src={settings.logo_dataurl}
            alt=""
            className="h-10 w-10 rounded-lg object-contain"
          />
        ) : (
          <span
            className="flex h-10 w-10 items-center justify-center rounded-lg text-sm font-black text-white"
            style={{ backgroundColor: accent }}
          >
            NX
          </span>
        )}
        <p className="text-sm font-bold">{settings.login_message || "Bienvenido"}</p>
        <p className="text-[11px] text-muted-foreground">
          Accede a la consola de {settings.company_name || "Nexo TI"}
        </p>
      </div>
      <div className="mt-3 space-y-2">
        <div className="h-7 rounded-md border bg-muted/50" />
        <div className="h-7 rounded-md border bg-muted/50" />
        <div
          className="flex h-8 items-center justify-center rounded-md text-[11px] font-semibold text-white"
          style={{ backgroundColor: accent }}
        >
          Iniciar sesión
        </div>
      </div>
      <p className="mt-3 flex items-center justify-center gap-1 text-[10px] text-muted-foreground">
        <Mail className="h-3 w-3" /> {settings.support_email || "soporte@nexoti.gt"}
      </p>
    </div>
  );
}
