"use client";
// Nexo TI — Portal del cliente · inicio (v4.4.2, RF-100/T208)
// Dos experiencias según la sesión:
//  · Anónimo: hero de marca + tarjetas de acceso rápido (abrir ticket,
//    consultar con código, crear cuenta) + resumen del estado del sistema +
//    artículos destacados de la KB (con lector).
//  · Con sesión: saludo personalizado (banner navy compacto), resumen de sus
//    tickets (abiertos / en curso / resueltos), actividad reciente compacta y
//    accesos a estado del sistema y centro de ayuda.
// Queries con las MISMAS keys que topbar/estado ("portal-issues"), la sección
// de tickets ("portal-my-tickets") y la KB ("portal-kb-articles…") para que
// react-query dedupe las peticiones entre secciones.
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { motion } from "framer-motion";
import {
  Activity, ArrowRight, BookOpen, CheckCircle2, Clock, Inbox, Link2,
  MessageSquare, PencilLine, Search, Ticket as TicketIcon, UserPlus,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/nexoti/page-parts";
import { StatusBadge } from "@/components/nexoti/status-badge";
import { apiGet } from "@/lib/nexoti/api";
import { TICKET_STATUS, ticketStatusBadge } from "@/lib/nexoti/constants";
import type { AuthUser } from "@/lib/nexoti/use-auth";
import type { BrandingSettings } from "@/lib/nexoti/branding";
import type { PortalAccessMode } from "@/lib/nexoti/portal-access";
import type { Issue, KbArticle, ListResponse } from "@/lib/nexoti/types";
import { cn } from "@/lib/utils";
import { PortalHero } from "./portal-hero";
import { ArticleReaderDialog } from "./portal-kb";
import {
  KB_CAT_ALL, countByGroup, firstName, timeAgo,
  type MyTicketSummary, type PortalSection,
} from "./portal-shared";

interface PortalHomeProps {
  settings: BrandingSettings;
  session: AuthUser | null;
  /** v4.4.6 (RF-114.2/115.3): modalidad de acceso — reordena el home. */
  accessMode?: PortalAccessMode;
  onNavigate: (s: PortalSection) => void;
  onLogin: () => void;
  onRegister: () => void;
  /** Anónimos no lo usan: abre el detalle de un ticket reciente (logueados). */
  onOpenTicket: (code: string) => void;
}

export function PortalHome({
  settings, session, accessMode, onNavigate, onLogin, onRegister, onOpenTicket,
}: PortalHomeProps) {
  const readerId = useReaderState();

  // Estado del sistema (misma queryKey que topbar y página de estado).
  const issuesQ = useQuery({
    queryKey: ["portal-issues"],
    queryFn: () => apiGet<ListResponse<Issue>>("/api/issues"),
    refetchInterval: 60_000,
  });
  const activeIssues = (issuesQ.data?.data ?? []).filter((i) => i.status !== "resuelto");

  // Tickets del cliente autenticado (misma queryKey que "Mis tickets").
  const myQ = useQuery({
    queryKey: ["portal-my-tickets"],
    queryFn: () => apiGet<ListResponse<MyTicketSummary>>("/api/portal/my/tickets"),
    enabled: !!session,
  });
  const myTickets = myQ.data?.data ?? [];
  const counts = countByGroup(myTickets);
  const recent = myTickets.slice(0, 5);

  // Artículos destacados de la KB (misma queryKey que el centro de ayuda).
  const kbQ = useQuery({
    queryKey: ["portal-kb-articles", "", KB_CAT_ALL],
    queryFn: () =>
      apiGet<ListResponse<KbArticle>>(
        `/api/kb/articles?status=publicado&q=${encodeURIComponent("")}`
      ),
  });
  const featured = (kbQ.data?.data ?? []).filter((a) => a.featured).slice(0, 3);

  // ==================== Anónimos ====================
  if (!session) {
    const requiereCuenta = accessMode === "authenticated";
    return (
      <div>
        <PortalHero
          settings={settings}
          accessMode={accessMode}
          onNewTicket={() => onNavigate("nuevo")}
          onCheckStatus={() => onNavigate("tickets")}
          onSeeStatus={() => onNavigate("estado")}
          activeIssueCount={issuesQ.isLoading ? null : activeIssues.length}
        />

        {/* Cómo funciona (RF-114.2): explica la modalidad en 3 pasos */}
        {!requiereCuenta && (
          <section aria-labelledby="como-funciona" className="mb-8">
            <h2 id="como-funciona" className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
              Cómo funciona
            </h2>
            <ol className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-3">
              <HowStep
                paso="1"
                icon={<PencilLine className="h-5 w-5" aria-hidden="true" />}
                titulo="Describe tu incidencia"
                texto="Cuéntanos qué pasó y adjunta una captura si ayuda. No necesitas cuenta."
              />
              <HowStep
                paso="2"
                icon={<Link2 className="h-5 w-5" aria-hidden="true" />}
                titulo="Recibe tu enlace privado"
                texto="Te llega por correo un acceso directo a tu ticket, válido 180 días y sin contraseñas."
              />
              <HowStep
                paso="3"
                icon={<CheckCircle2 className="h-5 w-5" aria-hidden="true" />}
                titulo="Sigue la resolución"
                texto="Consulta el avance, responde al equipo y califica la atención al finalizar."
              />
            </ol>
          </section>
        )}

        {/* Accesos rápidos (orden según modalidad, RF-115.3) */}
        <nav aria-label="Accesos rápidos" className="mb-8 grid grid-cols-1 gap-4 sm:grid-cols-3">
          <QuickCard
            icon={<TicketIcon className="h-5 w-5" aria-hidden="true" />}
            title={requiereCuenta ? "Abrir un ticket" : "Reportar sin cuenta"}
            description={
              requiereCuenta
                ? "Con tu cuenta de cliente: identificación rápida y trazabilidad completa."
                : "Reporta un problema o solicitud y recibe tu código con enlace privado."
            }
            onClick={() => onNavigate("nuevo")}
            highlight={accessMode === "public"}
          />
          <QuickCard
            icon={<Search className="h-5 w-5" aria-hidden="true" />}
            title="Consultar con código"
            description="Revisa el avance de un ticket con tu código, tu correo o tu enlace privado."
            onClick={() => onNavigate("tickets")}
          />
          <QuickCard
            icon={<UserPlus className="h-5 w-5" aria-hidden="true" />}
            title="Regístrate"
            description="Sigue todos tus tickets en un solo lugar, con historial y sin códigos."
            onClick={onRegister}
            highlight={accessMode !== "public"}
          />
        </nav>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {/* Resumen del estado del sistema */}
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-base">
                <Activity className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                Estado de los servicios
              </CardTitle>
              <CardDescription>
                {issuesQ.isLoading
                  ? "Consultando incidentes…"
                  : `Actualizado ${timeAgo(new Date(issuesQ.dataUpdatedAt).toISOString())}`}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {issuesQ.isLoading ? (
                <div className="space-y-2" aria-busy="true">
                  <Skeleton className="h-5 w-3/4" />
                  <Skeleton className="h-5 w-1/2" />
                </div>
              ) : activeIssues.length === 0 ? (
                <p className="flex items-center gap-2 text-sm text-nx-success">
                  <CheckCircle2 className="h-5 w-5 shrink-0" aria-hidden="true" />
                  Todos los sistemas operativos. Sin incidentes activos.
                </p>
              ) : (
                <ul className="space-y-2">
                  {activeIssues.slice(0, 2).map((i) => (
                    <li key={i.id} className="flex items-center justify-between gap-2 text-sm">
                      <span className="min-w-0 truncate font-medium">{i.title}</span>
                      <Badge variant="outline" className="shrink-0 border-nx-warning/30 bg-nx-warning/10 text-nx-warning">
                        En curso
                      </Badge>
                    </li>
                  ))}
                  {activeIssues.length > 2 && (
                    <li className="text-xs text-muted-foreground">
                      y {activeIssues.length - 2} más en la página de estado
                    </li>
                  )}
                </ul>
              )}
              <Button variant="outline" size="sm" onClick={() => onNavigate("estado")} className="w-full">
                Ver página de estado
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Button>
            </CardContent>
          </Card>

          {/* Artículos destacados de la KB */}
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-base">
                <BookOpen className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                Ayuda rápida
              </CardTitle>
              <CardDescription>Guías destacadas para resolver por tu cuenta.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {kbQ.isLoading ? (
                <div className="space-y-2" aria-busy="true">
                  <Skeleton className="h-5 w-2/3" />
                  <Skeleton className="h-5 w-1/2" />
                </div>
              ) : featured.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  Aún no hay guías destacadas. Explora el centro de ayuda completo.
                </p>
              ) : (
                <ul className="space-y-1">
                  {featured.map((a) => (
                    <li key={a.id}>
                      <button
                        type="button"
                        onClick={() => readerId.open(a.id)}
                        className="flex min-h-11 w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm font-medium transition-colors hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <BookOpen className="h-4 w-4 shrink-0 text-[var(--brand)] dark:text-[var(--brand-bright)]" aria-hidden="true" />
                        <span className="min-w-0 flex-1 truncate">{a.title}</span>
                        <ArrowRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <Button variant="outline" size="sm" onClick={() => onNavigate("ayuda")} className="w-full">
                Explorar centro de ayuda
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Button>
            </CardContent>
          </Card>
        </div>

        <p className="mt-6 text-center text-sm text-muted-foreground">
          ¿Ya tienes cuenta?{" "}
          <button
            type="button"
            onClick={onLogin}
            className="font-medium text-foreground underline underline-offset-2 transition-colors hover:text-[var(--brand)] dark:hover:text-[var(--brand-bright)]"
          >
            Inicia sesión
          </button>
        </p>

        <ArticleReaderDialog articleId={readerId.value} onClose={readerId.close} />
      </div>
    );
  }

  // ==================== Con sesión ====================
  return (
    <div className="space-y-6">
      {/* Saludo personalizado (banner navy compacto) */}
      <section
        className="relative overflow-hidden rounded-2xl p-6 text-white shadow-md sm:p-8"
        style={{
          background: "linear-gradient(120deg, var(--brand) 0%, color-mix(in srgb, var(--brand) 78%, #000) 100%)",
        }}
      >
        <div aria-hidden="true" className="pointer-events-none absolute -right-16 -top-20 h-56 w-56 rounded-full bg-white/10 blur-3xl" />
        <motion.div
          className="relative flex flex-wrap items-center justify-between gap-4"
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.3, ease: "easeOut" }}
        >
          <div>
            <p className="text-xs font-medium uppercase tracking-wide text-white/70">
              {greeting()}
            </p>
            <h1 className="mt-1 text-2xl font-bold tracking-tight sm:text-3xl">
              Hola, {firstName(session.name) || session.name}
            </h1>
            <p className="mt-1 text-sm text-white/80">
              Este es el estado de tus solicitudes de soporte.
            </p>
          </div>
          <Button
            onClick={() => onNavigate("nuevo")}
            className="bg-white text-slate-900 shadow-md hover:bg-white/90"
          >
            <TicketIcon className="h-4 w-4" aria-hidden="true" />
            Abrir un ticket
          </Button>
        </motion.div>
      </section>

      {/* Resumen por estado */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <SummaryCard
          icon={<Inbox className="h-5 w-5" aria-hidden="true" />}
          label="Abiertos"
          value={myQ.isLoading ? null : counts.abiertos}
          hint="En cola o esperando tu respuesta"
          onClick={() => onNavigate("tickets")}
        />
        <SummaryCard
          icon={<Clock className="h-5 w-5" aria-hidden="true" />}
          label="En curso"
          value={myQ.isLoading ? null : counts.curso}
          hint="Un agente está trabajando"
          onClick={() => onNavigate("tickets")}
        />
        <SummaryCard
          icon={<CheckCircle2 className="h-5 w-5" aria-hidden="true" />}
          label="Resueltos"
          value={myQ.isLoading ? null : counts.resueltos}
          hint="Listos o cerrados"
          onClick={() => onNavigate("tickets")}
        />
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {/* Actividad reciente */}
        <Card className="lg:col-span-2">
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between gap-2">
              <CardTitle className="text-base">Actividad reciente</CardTitle>
              <Button variant="ghost" size="sm" onClick={() => onNavigate("tickets")}>
                Ver todos
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Button>
            </div>
            <CardDescription>Tus tickets más recientes y su última actualización.</CardDescription>
          </CardHeader>
          <CardContent>
            {myQ.isLoading ? (
              <div className="space-y-3" aria-busy="true">
                {[0, 1, 2].map((i) => (
                  <Skeleton key={i} className="h-14 w-full rounded-lg" />
                ))}
              </div>
            ) : myQ.isError ? (
              <EmptyState
                icon={<Activity className="h-8 w-8" aria-hidden="true" />}
                title="No se pudieron cargar tus tickets"
                description={myQ.error instanceof Error ? myQ.error.message : "Error desconocido"}
              />
            ) : recent.length === 0 ? (
              <EmptyState
                icon={<Inbox className="h-8 w-8" aria-hidden="true" />}
                title="Aún no tienes tickets"
                description="Cuando abras tu primera solicitud aparecerá aquí para que sigas su avance."
                action={
                  <Button size="sm" onClick={() => onNavigate("nuevo")}>
                    <TicketIcon className="h-4 w-4" aria-hidden="true" />
                    Abrir mi primer ticket
                  </Button>
                }
              />
            ) : (
              <ul className="divide-y">
                {recent.map((t) => (
                  <li key={t.id}>
                    <button
                      type="button"
                      onClick={() => onOpenTicket(t.code)}
                      className="flex min-h-14 w-full items-center gap-3 rounded-lg px-1 py-2.5 text-left transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <span className="shrink-0 font-mono text-xs font-bold text-muted-foreground">
                        {t.code}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium">{t.title}</span>
                        <span className="mt-0.5 flex items-center gap-2 text-xs text-muted-foreground">
                          {t.assignee?.name ? `Atiende ${t.assignee.name}` : "En cola"}
                          {(t._count?.comments ?? 0) > 0 && (
                            <span className="inline-flex items-center gap-1">
                              <MessageSquare className="h-3 w-3" aria-hidden="true" />
                              {t._count?.comments}
                            </span>
                          )}
                        </span>
                      </span>
                      <span className="flex shrink-0 flex-col items-end gap-1">
                        <StatusBadge dict={TICKET_STATUS} value={t.status} colorMap={ticketStatusBadge} />
                        <span className="text-[11px] text-muted-foreground">{timeAgo(t.updatedAt)}</span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        {/* Accesos laterales */}
        <div className="space-y-4">
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-base">
                <Activity className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                Estado de los servicios
              </CardTitle>
            </CardHeader>
            <CardContent>
              {issuesQ.isLoading ? (
                <Skeleton className="h-5 w-3/4" />
              ) : activeIssues.length === 0 ? (
                <p className="flex items-center gap-2 text-sm text-nx-success">
                  <CheckCircle2 className="h-5 w-5 shrink-0" aria-hidden="true" />
                  Todos los sistemas operativos
                </p>
              ) : (
                <p className="flex items-center gap-2 text-sm text-nx-warning">
                  <Activity className="h-5 w-5 shrink-0" aria-hidden="true" />
                  {activeIssues.length} {activeIssues.length === 1 ? "incidente activo" : "incidentes activos"}
                </p>
              )}
              <Button variant="outline" size="sm" onClick={() => onNavigate("estado")} className="mt-3 w-full">
                Ver detalle
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Button>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-base">
                <BookOpen className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                Centro de ayuda
              </CardTitle>
              <CardDescription>Respuestas y guías de autoayuda.</CardDescription>
            </CardHeader>
            <CardContent>
              <Button variant="outline" size="sm" onClick={() => onNavigate("ayuda")} className="w-full">
                Explorar artículos
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Button>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}

// ==================== Piezas internas ====================

/** v4.4.6 (RF-114.2): paso del «Cómo funciona» — número, icono y texto. */
function HowStep({
  paso, icon, titulo, texto,
}: {
  paso: string;
  icon: React.ReactNode;
  titulo: string;
  texto: string;
}) {
  return (
    <li className="relative flex gap-3 rounded-xl border bg-card p-4 shadow-sm">
      <span
        aria-hidden="true"
        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--brand)]/10 text-sm font-bold text-[var(--brand)] dark:bg-[var(--brand-bright)]/15 dark:text-[var(--brand-bright)]"
      >
        {paso}
      </span>
      <span className="min-w-0">
        <span className="flex items-center gap-1.5 text-sm font-semibold">
          <span className="text-muted-foreground" aria-hidden="true">{icon}</span>
          {titulo}
        </span>
        <span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">{texto}</span>
      </span>
    </li>
  );
}

function QuickCard({
  icon, title, description, onClick, highlight,
}: {
  icon: React.ReactNode;
  title: string;
  description: string;
  onClick: () => void;
  highlight?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "group flex flex-col items-start gap-3 rounded-xl border p-5 text-left shadow-sm transition-all duration-200 hover:-translate-y-0.5 hover:shadow-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        highlight
          ? "border-[var(--brand)]/25 bg-[var(--brand)]/5 dark:border-[var(--brand-bright)]/30 dark:bg-[var(--brand-bright)]/10"
          : "bg-card"
      )}
    >
      <span
        className={cn(
          "flex h-10 w-10 items-center justify-center rounded-lg transition-transform duration-200 group-hover:scale-105",
          highlight
            ? "bg-[var(--brand)] text-white dark:bg-[var(--brand-bright)] dark:text-[#042556]"
            : "bg-[var(--brand)]/10 text-[var(--brand)] dark:bg-[var(--brand-bright)]/15 dark:text-[var(--brand-bright)]"
        )}
      >
        {icon}
      </span>
      <span>
        <span className="block text-sm font-semibold">{title}</span>
        <span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">{description}</span>
      </span>
    </button>
  );
}

function SummaryCard({
  icon, label, value, hint, onClick,
}: {
  icon: React.ReactNode;
  label: string;
  value: number | null;
  hint: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex items-center gap-4 rounded-xl border bg-card p-4 text-left shadow-sm transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:p-6"
    >
      <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-[var(--brand)]/10 text-[var(--brand)] dark:bg-[var(--brand-bright)]/15 dark:text-[var(--brand-bright)]">
        {icon}
      </span>
      <span className="min-w-0">
        <span className="flex items-baseline gap-1.5">
          {value === null ? (
            <Skeleton className="h-8 w-10" />
          ) : (
            <span className="text-2xl font-bold tabular-nums leading-none">{value}</span>
          )}
          <span className="text-sm font-medium">{label}</span>
        </span>
        <span className="mt-1 block truncate text-xs text-muted-foreground">{hint}</span>
      </span>
    </button>
  );
}

/** Saludo según la hora local del cliente. */
function greeting(): string {
  const h = new Date().getHours();
  if (h < 12) return "Buenos días";
  if (h < 19) return "Buenas tardes";
  return "Buenas noches";
}

/** Estado mínimo para el lector de artículos embebido. */
function useReaderState() {
  const [value, setValue] = useState<string | null>(null);
  return { value, open: setValue, close: () => setValue(null) };
}
