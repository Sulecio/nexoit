"use client";
/**
 * Nexo TI — Diagnósticos: salida a Internet del servidor (v4.4.3, T214 · RF-102)
 *
 * Panel PRINCIPAL de la pestaña Velocidad: mide el enlace a Internet del
 * propio servidor (la velocidad contratada del proveedor del sitio) contra
 * varios servidores de prueba con respaldo automático:
 *
 *   Cloudflare → Ookla (speedtest.net) → OVH → Hetzner
 *
 * La prueba avanza por FASES (cada una es una petición corta a
 * POST /api/diagnostics/internet, lo que da progreso real y evita timeouts
 * largos de proxies intermedios):
 *   1. Servidor — elige el primer servidor de prueba que responda
 *   2. Latencia — RTT mínimo y jitter (6 sondas)
 *   3. Bajada   — 2 intentos lecturados, se reporta el mejor
 *   4. Subida   — POST de 8 MB (con reintento ligero en enlaces lentos)
 *
 * Debajo de este panel vive la medición complementaria «Estación ↔ Servidor»
 * (ruta navegador→Nexo TI por la red interna). Ninguna de las dos mide el
 * enlace a Internet del navegador: para eso está fast.com.
 */
import { useCallback, useState } from "react";
import { toast } from "sonner";
import {
  AlertTriangle, ArrowDownToLine, ArrowUpFromLine, CheckCircle2, CircleDashed,
  Globe, Loader2, Timer, WifiOff,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { apiPost, fmtDateTime } from "@/lib/nexoti/api";
import { KeyValue } from "./tool-frame";
import { SpeedMetric } from "./speed-test";

const URL_API = "/api/diagnostics/internet";

// ---------- Contratos con el API (por fase) ----------
interface ProviderInfo {
  key: string;
  label: string;
  host: string;
}

type ProbeResult =
  | { ok: true; provider: ProviderInfo; rttMs: number | null; failed: Array<{ key: string; reason: string }> }
  | { ok: false; error: string; hint?: string; failed?: Array<{ key: string; reason: string }> };

type LatencyResult =
  | { ok: true; rttMs: number; jitterMs: number; samples: number }
  | { ok: false; error: string; hint?: string };

type DownResult =
  | { ok: true; mbps: number; bytes: number; ms: number; provider: string }
  | { ok: false; error: string; hint?: string };

type UpResult =
  | { ok: true; mbps: number; bytes: number; ms: number; target: string; shortBlock?: boolean }
  | { ok: false; error: string; hint?: string };

/** Fases de la prueba, en orden. */
type Phase = "idle" | "probe" | "latency" | "download" | "upload" | "done";

const PHASE_STEPS: Array<{ id: Exclude<Phase, "idle" | "done">; label: string }> = [
  { id: "probe", label: "Servidor" },
  { id: "latency", label: "Latencia" },
  { id: "download", label: "Bajada" },
  { id: "upload", label: "Subida" },
];

/** Mbps con 1 decimal (o "—" si no hay medición). */
function fmt(mbps?: number | null): string {
  if (mbps === null || mbps === undefined) return "—";
  return mbps.toLocaleString("es-MX", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
}

export function InternetTestPanel() {
  const [phase, setPhase] = useState<Phase>("idle");
  const [provider, setProvider] = useState<ProviderInfo | null>(null);
  const [discarded, setDiscarded] = useState<Array<{ key: string; reason: string }>>([]);
  const [rttMs, setRttMs] = useState<number | null>(null);
  const [jitterMs, setJitterMs] = useState<number | null>(null);
  const [downMbps, setDownMbps] = useState<number | null>(null);
  const [downBytes, setDownBytes] = useState(0);
  const [upMbps, setUpMbps] = useState<number | null>(null);
  const [upBytes, setUpBytes] = useState(0);
  const [upTarget, setUpTarget] = useState<string | null>(null);
  const [notes, setNotes] = useState<string[]>([]);
  const [fatal, setFatal] = useState<{ error: string; hint?: string } | null>(null);
  const [medidoEn, setMedidoEn] = useState<string | null>(null);

  const running = phase !== "idle" && phase !== "done";

  const run = useCallback(async () => {
    const reset = () => {
      setProvider(null);
      setDiscarded([]);
      setRttMs(null);
      setJitterMs(null);
      setDownMbps(null);
      setDownBytes(0);
      setUpMbps(null);
      setUpBytes(0);
      setUpTarget(null);
      setNotes([]);
      setFatal(null);
      setMedidoEn(null);
    };
    reset();
    setPhase("probe");
    const warn = (msg: string) => setNotes((n) => [...n, msg]);
    // Resultados locales para el resumen final (el estado es solo para pintar)
    let downV: number | null = null;
    let upV: number | null = null;
    let pingV: number | null = null;

    try {
      // ---- Fase 1: elegir servidor de prueba (con respaldo automático) ----
      const p = await apiPost<ProbeResult>(URL_API, { phase: "probe" });
      if (!p.ok) {
        setFatal({ error: p.error, hint: p.hint });
        setDiscarded(p.failed ?? []);
        setPhase("done");
        return;
      }
      setProvider(p.provider);
      setDiscarded(p.failed ?? []);

      // ---- Fase 2: latencia y jitter ----
      setPhase("latency");
      try {
        const l = await apiPost<LatencyResult>(URL_API, { phase: "latency", provider: p.provider.key });
        if (l.ok) {
          setRttMs(l.rttMs);
          setJitterMs(l.jitterMs);
          pingV = l.rttMs;
        } else {
          warn(`Latencia no medida: ${l.hint ?? l.error}.`);
        }
      } catch (e) {
        warn(`Latencia no medida: ${(e as Error).message}.`);
      }

      // ---- Fase 3: bajada ----
      setPhase("download");
      try {
        const d = await apiPost<DownResult>(URL_API, { phase: "download", provider: p.provider.key });
        if (d.ok) {
          setDownMbps(d.mbps);
          setDownBytes(d.bytes);
          downV = d.mbps;
        } else {
          warn(`Bajada no medida: ${d.hint ?? d.error}.`);
        }
      } catch (e) {
        warn(`Bajada no medida: ${(e as Error).message}.`);
      }

      // ---- Fase 4: subida ----
      setPhase("upload");
      try {
        const u = await apiPost<UpResult>(URL_API, { phase: "upload" });
        if (u.ok) {
          setUpMbps(u.mbps);
          setUpBytes(u.bytes);
          setUpTarget(u.target + (u.shortBlock ? " · bloque corto" : ""));
          upV = u.mbps;
        } else {
          warn(`Subida no medida: ${u.hint ?? u.error}.`);
        }
      } catch (e) {
        warn(`Subida no medida: ${(e as Error).message}.`);
      }

      setPhase("done");
      setMedidoEn(new Date().toISOString());
      if (downV === null && upV === null && pingV === null) {
        toast.warning("Prueba de Internet incompleta", {
          description: "Ninguna métrica pudo medirse; revisa las notas del panel.",
        });
      } else {
        toast.success("Salida a Internet medida", {
          description: `Bajada ${fmt(downV)} · Subida ${fmt(upV)} · Ping ${pingV !== null ? `${pingV} ms` : "—"} vía ${p.provider.label}`,
        });
      }
    } catch (e) {
      toast.error((e as Error).message || "La prueba de Internet falló", { duration: 7000 });
      setPhase("done");
    }
  }, []);

  return (
    <Card className="gap-4 py-4">
      <CardHeader className="px-4">
        <CardTitle className="flex items-center gap-2 text-sm">
          <span
            className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary dark:bg-[var(--nx-accent)]/15 dark:text-[var(--nx-accent)]"
            aria-hidden="true"
          >
            <Globe className="size-4" />
          </span>
          Salida a Internet del servidor
        </CardTitle>
        <CardDescription className="text-xs">
          Velocidad del enlace contratado del proveedor, medida desde el propio servidor hacia Internet
          (Cloudflare con respaldo en Ookla/speedtest, OVH o Hetzner).
        </CardDescription>
        <CardAction>
          <Button size="sm" onClick={() => run()} disabled={running}>
            {running ? (
              <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Globe className="size-3.5" aria-hidden="true" />
            )}
            {running ? "Midiendo…" : "Probar salida a Internet"}
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent className="space-y-4 px-4">
        <p className="text-xs leading-relaxed text-muted-foreground">
          Esta es la medición <span className="font-medium text-foreground">principal</span>: la velocidad con la que el
          servidor alcanza Internet — la que comparten el correo saliente, las descargas y las actualizaciones de la
          plataforma. Complétala con la prueba <span className="font-medium text-foreground">Estación ↔ Servidor</span>{" "}
          (abajo) y con fast.com en tu navegador para el enlace de tu propio equipo.
        </p>

        {/* Progreso por fases */}
        <ol className="flex flex-wrap items-center gap-x-4 gap-y-2" aria-label="Progreso de la prueba">
          {PHASE_STEPS.map((step, i) => {
            // Índice de la fase en curso (-1 en idle/done): los pasos previos están hechos
            const currentIdx = PHASE_STEPS.findIndex((s) => s.id === phase);
            const done = phase === "done" || currentIdx > i;
            const active = phase === step.id;
            return (
              <li key={step.id} className="flex items-center gap-1.5 text-xs" aria-current={active ? "step" : undefined}>
                {done ? (
                  <CheckCircle2 className="size-3.5 text-nx-success" aria-hidden="true" />
                ) : active ? (
                  <Loader2 className="size-3.5 animate-spin text-primary" aria-hidden="true" />
                ) : (
                  <CircleDashed className="size-3.5 text-muted-foreground/60" aria-hidden="true" />
                )}
                <span className={done || active ? "font-medium text-foreground" : "text-muted-foreground"}>
                  {step.id === "probe" && provider ? provider.label : step.label}
                </span>
                {i < PHASE_STEPS.length - 1 && <span className="text-muted-foreground/50" aria-hidden="true">→</span>}
              </li>
            );
          })}
          {phase === "idle" && <li className="text-xs text-muted-foreground">Listo para medir</li>}
        </ol>

        {/* Medidores grandes */}
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <SpeedMetric
            icon={<ArrowDownToLine className="size-4" aria-hidden="true" />}
            label="Bajada"
            value={fmt(downMbps)}
            unit="Mbps"
            active={phase === "download"}
            tone="down"
            hint={provider ? `vía ${provider.label}` : undefined}
          />
          <SpeedMetric
            icon={<ArrowUpFromLine className="size-4" aria-hidden="true" />}
            label="Subida"
            value={fmt(upMbps)}
            unit="Mbps"
            active={phase === "upload"}
            tone="up"
            hint={upTarget ?? undefined}
          />
          <SpeedMetric
            icon={<Timer className="size-4" aria-hidden="true" />}
            label="Ping"
            value={rttMs !== null ? `${rttMs}` : "—"}
            unit="ms"
            active={phase === "latency"}
          />
          <SpeedMetric
            icon={<Globe className="size-4" aria-hidden="true" />}
            label="Jitter"
            value={jitterMs !== null ? jitterMs.toFixed(1) : "—"}
            unit="ms"
            active={phase === "latency"}
          />
        </div>

        {/* Detalle de la medición */}
        {(provider || medidoEn) && (
          <KeyValue
            items={[
              { k: "Servidor de prueba", v: provider ? `${provider.label} (${provider.host})` : null, mono: true },
              { k: "Descargado", v: downBytes > 0 ? `${(downBytes / 1e6).toFixed(1)} MB` : null, mono: true },
              { k: "Subido", v: upBytes > 0 ? `${(upBytes / 1e6).toFixed(0)} MB` : null, mono: true },
              {
                k: "Rutas descartadas",
                v:
                  discarded.length > 0
                    ? discarded.map((f) => `${f.key} (${f.reason})`).join(" · ")
                    : "ninguna (primera ruta)",
              },
              { k: "Medido el", v: medidoEn ? fmtDateTime(medidoEn) : null },
            ]}
          />
        )}

        {/* Avisos no bloqueantes (métricas que no pudieron medirse) */}
        {notes.length > 0 && (
          <div
            role="status"
            className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-300"
          >
            <p className="flex items-center gap-1.5 font-semibold">
              <AlertTriangle className="size-3.5 shrink-0" aria-hidden="true" />
              Prueba parcial ({notes.length} {notes.length === 1 ? "aviso" : "avisos"})
            </p>
            <ul className="mt-1 list-disc space-y-0.5 pl-4 leading-relaxed">
              {notes.map((n, i) => (
                <li key={i}>{n}</li>
              ))}
            </ul>
          </div>
        )}

        {/* Condición de salida (sin salida / bloqueada — hint accionable) */}
        {fatal && (fatal.error === "sin_salida" || fatal.error === "bloqueado") && (
          <div
            role="status"
            className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-300"
          >
            <p className="flex items-center gap-1.5 font-semibold">
              <WifiOff className="size-3.5 shrink-0" aria-hidden="true" />
              {fatal.error === "bloqueado" ? "Salida bloqueada o filtrada" : "Sin salida a Internet"}
            </p>
            <p className="mt-1 leading-relaxed">
              {fatal.hint ?? "El servidor no pudo alcanzar ningún servidor de prueba."}
            </p>
          </div>
        )}

        {/* Error de medición no tipificado */}
        {fatal && fatal.error !== "sin_salida" && fatal.error !== "bloqueado" && (
          <div
            role="alert"
            className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive"
          >
            <p className="flex items-center gap-1.5 font-semibold">
              <AlertTriangle className="size-3.5 shrink-0" aria-hidden="true" /> La prueba no pudo completarse
            </p>
            <p className="mt-1 leading-relaxed">{fatal.hint ?? `Error: ${fatal.error}`}</p>
          </div>
        )}

        {/* Método (transparencia de la medición) */}
        <p className="text-[11px] leading-relaxed text-muted-foreground">
          Método — Servidor de prueba: primero Cloudflare; si falla o está filtrado, se intenta Ookla (speedtest.net),
          OVH y Hetzner en ese orden. Bajada: 2 intentos lecturados de hasta 25 MB (8 s por intento), se
          reporta el mejor. Subida: POST de 8 MB (reintento de 2 MB en enlaces lentos). Ping: mínimo de 6 sondas;
          jitter: variación media entre sondas consecutivas.
        </p>
      </CardContent>
    </Card>
  );
}
