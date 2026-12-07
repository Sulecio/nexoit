"use client";

/**
 * Nexo TI — Diálogo "Acerca de" corporativo (v3.0 RF-64 · v4.1.1 RF-75)
 * Ventana modal con la identidad completa del producto:
 *  - Cabecera de marca (logo configurable vía branding + versión + tagline)
 *  - Autoría (Elianai Systems, web, copyright y soporte)
 *  - Stack tecnológico (grid de chips con iconos)
 *  - Información del sistema en vivo (GET /api/about, con skeletons)
 * (v4.1.1, RF-75) El diálogo muestra el producto, no el proceso de
 * construcción: sin metodología, sin historial de versiones.
 * Se usa desde el menú de configuración de la consola y desde el pie del
 * portal público; sin sesión, la sección "Información del sistema" se
 * degrada con una nota en lugar de romper (la API responde 401).
 */
import { useEffect, useRef, useState } from "react";
import {
  Atom,
  BarChart3,
  Bell,
  BookOpen,
  Calendar,
  Clock,
  Component,
  Database,
  ExternalLink,
  Feather,
  FileCode2,
  Hexagon,
  Layers,
  Mail,
  MessageSquare,
  MonitorSmartphone,
  Radio,
  RefreshCw,
  Server,
  ShieldCheck,
  Sparkles,
  Ticket as TicketIcon,
  Users,
  Wind,
  CircleHelp,
} from "lucide-react";
// (v4.5.1, RF-128) acceso al Centro de ayuda desde «Acerca de»
import { useHelpStore } from "@/lib/nexoti/help-store";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { BRANDING_DEFAULTS } from "@/lib/nexoti/branding";
import {
  APP_AUTHOR,
  APP_NAME,
  APP_SUPPORT_EMAIL,
  APP_TAGLINE,
  APP_VERSION_LABEL,
  APP_WEBSITE,
  copyrightLine,
} from "@/lib/nexoti/version";

/** Respuesta de GET /api/about (v3.0, RF-64). */
interface AboutInfo {
  version: string;
  name: string;
  tagline: string;
  author: string;
  website: string;
  dbProvider: "sqlite" | "mariadb";
  environment: string;
  counts: {
    usuarios: number;
    tickets: number;
    activos: number;
    articulosKB: number;
    canalesChat: number;
  };
  uptimeSeconds: number;
  nodeVersion: string;
}

/** Stack tecnológico mostrado como chips (icono lucide + etiqueta). */
const STACK: Array<{ icon: typeof Layers; label: string; detail?: string }> = [
  { icon: Layers, label: "Next.js 16", detail: "App Router" },
  { icon: Atom, label: "React 19" },
  { icon: FileCode2, label: "TypeScript 5", detail: "estricto" },
  { icon: Wind, label: "Tailwind CSS 4" },
  { icon: Component, label: "shadcn/ui + Radix" },
  { icon: Database, label: "Prisma 6", detail: "SQLite · MariaDB" },
  { icon: Radio, label: "socket.io", detail: "tiempo real" },
  { icon: BarChart3, label: "recharts" },
  { icon: Feather, label: "lucide-react" },
  { icon: ShieldCheck, label: "zod" },
  { icon: Bell, label: "sonner" },
  { icon: Calendar, label: "date-fns" },
];

/** Métricas del sistema: clave del JSON + icono + etiqueta visible. */
const COUNT_ITEMS: Array<{ key: keyof AboutInfo["counts"]; icon: typeof Users; label: string }> = [
  { key: "usuarios", icon: Users, label: "Usuarios" },
  { key: "tickets", icon: TicketIcon, label: "Tickets" },
  { key: "activos", icon: MonitorSmartphone, label: "Activos" },
  { key: "articulosKB", icon: BookOpen, label: "Artículos KB" },
  { key: "canalesChat", icon: MessageSquare, label: "Canales de chat" },
];

/** "Xh Ym" (con días por delante si el proceso supera las 24 h). */
function formatUptime(seconds: number): string {
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const hm = `${h}h ${m}m`;
  return d > 0 ? `${d}d ${hm}` : hm;
}

/** Entorno de ejecución legible + clases de acento (semánticas en dark). */
function environmentStyle(env: string): { label: string; className: string } {
  if (env === "production") {
    return {
      label: "Producción",
      className:
        "border-emerald-300/60 bg-emerald-500/10 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300",
    };
  }
  return {
    label: "Desarrollo",
    className:
      "border-amber-300/60 bg-amber-500/10 text-amber-700 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-300",
  };
}

export function AboutDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  // (v4.5.1) abrir el Centro de ayuda desde el pie: usa el store compartido
  // (page.tsx observa el estado y cambia a la vista "help").
  const abrirDoc = useHelpStore((s) => s.abrirDoc);
  // ---- Información del sistema (GET /api/about, se pide al abrir) ----
  const [info, setInfo] = useState<AboutInfo | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<null | "sesion" | "red">(null);
  const [reloadToken, setReloadToken] = useState(0);

  // ---- Logo de marca (Setting público /api/settings → logo_dataurl) ----
  // Por defecto se usa el logo de la instalación (asset público); al abrir el
  // diálogo se consulta el branding una única vez por si la empresa subió un
  // logo personalizado.
  const [logoUrl, setLogoUrl] = useState<string | null>(BRANDING_DEFAULTS.logo_dataurl);
  const [logoFailed, setLogoFailed] = useState(false);
  const brandingFetched = useRef(false);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    (async () => {
      try {
        const res = await fetch("/api/about", { cache: "no-store" });
        if (!res.ok) {
          // 401: portal público sin sesión — el resto del diálogo sigue útil
          setError(res.status === 401 ? "sesion" : "red");
          return;
        }
        const json = (await res.json()) as AboutInfo;
        if (!cancelled) setInfo(json);
      } catch {
        if (!cancelled) setError("red");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, reloadToken]);

  // Branding del logo solo la primera vez que se abre el diálogo
  useEffect(() => {
    if (!open || brandingFetched.current) return;
    brandingFetched.current = true;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/settings", { cache: "no-store" });
        if (!res.ok) return;
        const json = (await res.json()) as { settings?: { logo_dataurl?: string } };
        const url = json.settings?.logo_dataurl;
        if (!cancelled && typeof url === "string" && url.trim()) setLogoUrl(url.trim());
      } catch {
        // sin branding disponible: se conserva el logo por defecto
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open]);

  const env = info ? environmentStyle(info.environment) : null;
  const showLogo = logoUrl !== null && !logoFailed;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[85vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl">
        {/* ================= Cabecera de marca (navy, estilo login) ================= */}
        <div className="relative shrink-0 overflow-hidden bg-primary px-6 pb-5 pt-6 text-primary-foreground">
          {/* Brillo radial y patrón de puntos (mismo lenguaje visual que el login) */}
          <div
            aria-hidden
            className="pointer-events-none absolute inset-0"
            style={{
              background:
                "radial-gradient(70% 55% at 12% 0%, color-mix(in srgb, var(--nx-accent) 42%, transparent), transparent 70%)",
            }}
          />
          <div
            aria-hidden
            className="pointer-events-none absolute inset-0 opacity-15"
            style={{
              backgroundImage: "radial-gradient(rgba(255,255,255,0.9) 1px, transparent 1px)",
              backgroundSize: "20px 20px",
              maskImage: "radial-gradient(80% 90% at 25% 10%, black, transparent)",
              WebkitMaskImage: "radial-gradient(80% 90% at 25% 10%, black, transparent)",
            }}
          />
          <div className="relative flex items-start gap-4">
            {/* Logo: Setting de branding; fallback = hexágono navy (v3.0) */}
            <span
              className="flex size-14 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-white/95 shadow-lg ring-1 ring-white/40"
              aria-hidden="true"
            >
              {showLogo ? (
                <img
                  src={logoUrl ?? undefined}
                  alt=""
                  onError={() => setLogoFailed(true)}
                  className="size-full object-contain p-1"
                />
              ) : (
                <Hexagon className="size-7 text-primary" strokeWidth={2.2} />
              )}
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                <DialogTitle className="text-xl font-bold tracking-tight">
                  {APP_NAME}
                </DialogTitle>
                <Badge
                  variant="secondary"
                  className="border-white/20 bg-white/10 text-primary-foreground hover:bg-white/10"
                >
                  Versión {APP_VERSION_LABEL}
                </Badge>
              </div>
              <DialogDescription className="mt-1 text-sm text-primary-foreground/75">
                {APP_TAGLINE}
              </DialogDescription>
            </div>
          </div>
        </div>

        {/* ================= Cuerpo scrollable ================= */}
        <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-6 py-5">
          {/* ---- Autoría ---- */}
          <section aria-labelledby="about-autoria">
            <h3 id="about-autoria" className="text-sm font-semibold text-foreground">
              Autoría
            </h3>
            <div className="mt-2 space-y-2 rounded-xl border bg-card p-4 text-sm">
              <p className="text-muted-foreground">
                Desarrollado por{" "}
                <span className="font-semibold text-foreground">{APP_AUTHOR}</span>
                <a
                  href={APP_WEBSITE}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="ml-1.5 inline-flex items-center gap-1 font-medium text-primary underline-offset-4 transition-colors hover:underline dark:text-[var(--nx-accent)]"
                >
                  elianai.com
                  <ExternalLink className="size-3" aria-hidden="true" />
                </a>
              </p>
              <p className="text-muted-foreground">{copyrightLine()}</p>
              <p className="flex flex-wrap items-center gap-1.5 text-muted-foreground">
                <Mail className="size-3.5 shrink-0" aria-hidden="true" />
                Soporte:{" "}
                <a
                  href={`mailto:${APP_SUPPORT_EMAIL}`}
                  className="font-medium text-foreground underline-offset-4 transition-colors hover:text-primary hover:underline"
                >
                  {APP_SUPPORT_EMAIL}
                </a>
              </p>
            </div>
          </section>

          {/* ---- Stack tecnológico ---- */}
          <section aria-labelledby="about-stack">
            <h3 id="about-stack" className="text-sm font-semibold text-foreground">
              Stack tecnológico
            </h3>
            <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
              {STACK.map((t) => (
                <div
                  key={t.label}
                  className="flex items-center gap-2.5 rounded-lg border bg-card px-3 py-2"
                >
                  <span
                    className="flex size-7 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary dark:bg-[var(--nx-accent)]/15 dark:text-[var(--nx-accent)]"
                    aria-hidden="true"
                  >
                    <t.icon className="size-3.5" />
                  </span>
                  <p className="min-w-0 text-xs leading-snug">
                    <span className="font-medium text-foreground">{t.label}</span>
                    {t.detail && (
                      <span className="text-muted-foreground"> · {t.detail}</span>
                    )}
                  </p>
                </div>
              ))}
            </div>
          </section>

          {/* ---- Información del sistema (en vivo) ---- */}
          <section aria-labelledby="about-sistema">
            <div className="flex items-center justify-between gap-2">
              <h3 id="about-sistema" className="text-sm font-semibold text-foreground">
                Información del sistema
              </h3>
              <button
                type="button"
                onClick={() => setReloadToken((t) => t + 1)}
                disabled={loading}
                aria-label="Actualizar información del sistema"
                title="Actualizar"
                className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
              >
                <RefreshCw className={cn("size-3.5", loading && "animate-spin")} aria-hidden="true" />
                Actualizar
              </button>
            </div>

            {loading && !info ? (
              /* Skeletons con la misma forma del contenido cargado */
              <div className="mt-2 space-y-3 rounded-xl border bg-muted/40 p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <Skeleton className="h-6 w-28 rounded-md" />
                  <Skeleton className="h-6 w-24 rounded-md" />
                  <Skeleton className="h-4 w-32" />
                </div>
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-5">
                  {COUNT_ITEMS.map((c) => (
                    <Skeleton key={c.key} className="h-16 rounded-lg" />
                  ))}
                </div>
              </div>
            ) : error ? (
              /* 401 en el portal público o fallo de red: degradación elegante */
              <div className="mt-2 rounded-xl border bg-muted/40 p-4">
                <p className="flex items-center gap-2 text-sm text-muted-foreground">
                  <Server className="size-4 shrink-0" aria-hidden="true" />
                  {error === "sesion"
                    ? "Las métricas del sistema están disponibles al iniciar sesión en la consola."
                    : "No se pudo cargar la información del sistema. Inténtalo de nuevo."}
                </p>
              </div>
            ) : info ? (
              <div className="mt-2 space-y-3 rounded-xl border bg-muted/40 p-4">
                {/* Proveedor, entorno, Node y uptime */}
                <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                  <Badge variant="outline" className="gap-1.5">
                    <Database className="size-3" aria-hidden="true" />
                    {info.dbProvider === "mariadb" ? "MariaDB" : "SQLite"}
                  </Badge>
                  <Badge variant="outline" className={cn("gap-1.5", env?.className)}>
                    <Server className="size-3" aria-hidden="true" />
                    {env?.label}
                  </Badge>
                  <span className="text-xs text-muted-foreground">
                    Node.js{" "}
                    <span className="font-mono font-medium text-foreground">
                      {info.nodeVersion}
                    </span>
                  </span>
                  <span className="ml-auto flex items-center gap-1.5 text-xs text-muted-foreground">
                    <Clock className="size-3.5" aria-hidden="true" />
                    Tiempo activo{" "}
                    <span className="font-medium text-foreground">
                      {formatUptime(info.uptimeSeconds)}
                    </span>
                  </span>
                </div>
                {/* Conteos del sistema */}
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-5">
                  {COUNT_ITEMS.map((c) => (
                    <div
                      key={c.key}
                      className="rounded-lg border bg-background px-2 py-2.5 text-center"
                    >
                      <p className="flex items-center justify-center gap-1 text-[11px] text-muted-foreground">
                        <c.icon className="size-3 shrink-0" aria-hidden="true" />
                        {c.label}
                      </p>
                      <p className="mt-1 text-lg font-bold tabular-nums text-foreground">
                        {info.counts[c.key].toLocaleString("es-GT")}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
          </section>
        </div>

        {/* ================= Pie ================= */}
        <div className="flex shrink-0 flex-col gap-3 border-t bg-background px-6 py-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0 text-xs text-muted-foreground">
            <p>{copyrightLine()}</p>
            <p className="mt-0.5 flex items-center gap-1.5">
              <Sparkles className="size-3 shrink-0" aria-hidden="true" />
              {APP_TAGLINE}
            </p>
          </div>
          <div className="flex shrink-0 flex-wrap gap-2">
            {/* (v4.5.1, RF-128) atajo al manual integrado desde Acerca de */}
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                onOpenChange(false);
                abrirDoc("guia.primeros-pasos");
              }}
            >
              <CircleHelp className="size-3.5" aria-hidden="true" />
              Centro de ayuda
            </Button>
            <Button variant="outline" size="sm" asChild>
              <a
                href={APP_WEBSITE}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={`Visitar ${APP_WEBSITE} (se abre en una pestaña nueva)`}
              >
                Visitar elianai.com
                <ExternalLink className="size-3.5" aria-hidden="true" />
              </a>
            </Button>
            <Button size="sm" variant="ghost" onClick={() => onOpenChange(false)}>
              Cerrar
            </Button>
          </div>
        </div>

      </DialogContent>
    </Dialog>
  );
}
