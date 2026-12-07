"use client";
// Nexo TI — Portal del cliente · hero de bienvenida (v4.4.2, RF-100/T208; v4.4.6 RF-114/115)
// Portada principal para visitantes: degradado navy de marca (accent_color con
// sombreados), titular/subtítulo configurables (/api/settings), CTAs primarios
// (Abrir un ticket / Consultar estado), chips de confianza, resumen en vivo
// del estado del sistema (clic → página de estado) y —novedad v4.4.6— panel
// lateral con una tarjeta de ticket ilustrativa que enseña el flujo (código +
// enlace privado + progreso). Lavado de cara corporativo: jerarquía tipográfica
// más clara, dos columnas en escritorio y una sola en móvil.
import { motion } from "framer-motion";
import {
  Activity, Clock, Headset, Inbox, Link2, ShieldCheck, Ticket as TicketIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { BRANDING_DEFAULTS, shadeHex, type BrandingSettings } from "@/lib/nexoti/branding";
import type { PortalAccessMode } from "@/lib/nexoti/portal-access";
import { cn } from "@/lib/utils";

interface PortalHeroProps {
  settings: BrandingSettings;
  /** v4.4.6 (RF-115.3): en "solo autenticados" el CTA principal abre el acceso. */
  accessMode?: PortalAccessMode;
  onNewTicket: () => void;
  onCheckStatus: () => void;
  onSeeStatus: () => void;
  /** Incidentes activos (GET /api/issues) — null mientras carga. */
  activeIssueCount: number | null;
}

const TRUST_CHIPS = [
  { icon: Clock, label: "Primera respuesta rápida (SLA)" },
  { icon: Activity, label: "Seguimiento en vivo de tus solicitudes" },
  { icon: ShieldCheck, label: "Soporte humano y trazable" },
] as const;

export function PortalHero({
  settings, accessMode, onNewTicket, onCheckStatus, onSeeStatus, activeIssueCount,
}: PortalHeroProps) {
  const accent = settings.accent_color || BRANDING_DEFAULTS.accent_color;
  const requiereCuenta = accessMode === "authenticated";

  return (
    <section
      className="relative mb-8 overflow-hidden rounded-3xl p-6 text-white shadow-lg sm:p-10"
      style={{
        background: `linear-gradient(135deg, ${shadeHex(accent, 0.14)} 0%, ${accent} 48%, ${shadeHex(accent, -0.38)} 100%)`,
      }}
    >
      {/* Decoraciones sutiles: brillos radiales y patrón de puntos */}
      <div aria-hidden="true" className="pointer-events-none absolute -right-24 -top-28 h-72 w-72 rounded-full bg-white/10 blur-3xl" />
      <div aria-hidden="true" className="pointer-events-none absolute -bottom-32 -left-20 h-80 w-80 rounded-full bg-white/10 blur-3xl" />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 opacity-[0.07]"
        style={{
          backgroundImage: "radial-gradient(circle, #ffffff 1px, transparent 1px)",
          backgroundSize: "22px 22px",
        }}
      />

      <motion.div
        className="relative grid items-center gap-8 lg:grid-cols-[1.2fr_0.8fr]"
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.35, ease: "easeOut" }}
      >
        <div>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-white/25 bg-white/10 px-3 py-1 text-xs font-medium backdrop-blur">
            <Headset className="h-3.5 w-3.5" aria-hidden="true" />
            Mesa de servicio · {settings.company_name}
          </span>

          <h1 className="mt-4 max-w-2xl text-2xl font-bold leading-tight tracking-tight sm:text-4xl">
            {settings.hero_title}
          </h1>
          <p className="mt-3 max-w-2xl text-sm leading-relaxed text-white/85 sm:text-base">
            {settings.hero_subtitle}
          </p>

          <div className="mt-6 flex flex-wrap gap-3">
            <Button
              size="lg"
              onClick={onNewTicket}
              className="bg-white text-slate-900 shadow-md hover:bg-white/90"
            >
              <TicketIcon className="h-4 w-4" aria-hidden="true" />
              {requiereCuenta ? "Abrir un ticket (con cuenta)" : "Abrir un ticket"}
            </Button>
            <Button
              size="lg"
              variant="outline"
              onClick={onCheckStatus}
              className="h-11 border-white/40 bg-white/10 text-white backdrop-blur hover:bg-white/20 hover:text-white"
            >
              <Inbox className="h-4 w-4" aria-hidden="true" />
              Consultar estado
            </Button>
          </div>

          {/* Chips de confianza */}
          <ul className="mt-6 flex flex-wrap gap-2" aria-label="Ventajas del portal">
            {TRUST_CHIPS.map((chip) => (
              <li
                key={chip.label}
                className="inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-white/10 px-3 py-1.5 text-xs font-medium text-white/90 backdrop-blur"
              >
                <chip.icon className="h-3.5 w-3.5" aria-hidden="true" />
                {chip.label}
              </li>
            ))}
          </ul>
        </div>

        {/* Tarjeta ilustrativa del flujo (solo escritorio): cómo se ve un ticket */}
        <div
          aria-hidden="true"
          className="hidden rounded-2xl border border-white/20 bg-white/10 p-4 backdrop-blur lg:block"
        >
          <p className="text-[11px] font-semibold uppercase tracking-wider text-white/70">
            Así de simple
          </p>
          <div className="mt-3 space-y-2.5 text-sm">
            <div className="flex items-center justify-between gap-2 rounded-xl bg-white/90 px-3 py-2.5 text-slate-900 shadow-sm">
              <span className="flex items-center gap-2 font-mono text-xs font-bold">
                <TicketIcon className="h-4 w-4 text-slate-500" />
                TKT-0046
              </span>
              <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
                En curso
              </span>
            </div>
            <div className="flex items-center gap-2 rounded-xl border border-dashed border-white/35 px-3 py-2.5 text-xs text-white/90">
              <Link2 className="h-4 w-4 shrink-0" />
              Tu enlace privado llega por correo — sin contraseñas
            </div>
            <div className="flex items-center gap-2 rounded-xl border border-white/20 px-3 py-2.5 text-xs text-white/80">
              <Clock className="h-4 w-4 shrink-0" />
              SLA visible: sabes cuándo esperan respuesta
            </div>
          </div>
        </div>
      </motion.div>

      {/* Resumen del estado del sistema (barra inferior del hero) */}
      <button
        type="button"
        onClick={onSeeStatus}
        className="relative mt-6 inline-flex min-h-11 items-center gap-2 rounded-lg px-2 -ml-2 text-xs text-white/80 transition-colors hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60 border-t border-white/15 pt-4"
      >
        <span
          aria-hidden="true"
          className={cn(
            "h-2 w-2 rounded-full",
            activeIssueCount === null ? "bg-white/50" : activeIssueCount === 0 ? "bg-emerald-300" : "bg-amber-300"
          )}
        />
        {activeIssueCount === null ? (
          "Consultando el estado de los sistemas…"
        ) : activeIssueCount === 0 ? (
          "Todos los sistemas operativos"
        ) : (
          <>
            {activeIssueCount} {activeIssueCount === 1 ? "incidente en curso" : "incidentes en curso"} — ver detalle
          </>
        )}
      </button>
    </section>
  );
}
