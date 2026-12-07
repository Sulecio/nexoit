"use client";
/**
 * Nexo TI — Diagnósticos: prueba Estación ↔ Servidor (v4.2.0 T205 · v4.4.3 T214)
 * Medidor autohospedado (patrón LibreSpeed) contra la propia plataforma. Es la
 * medición SECUNDARIA del panel Velocidad (arriba está la salida a Internet
 * del servidor): mide la ruta navegador↔servidor de Nexo TI por la red
 * interna (LAN/Wi-Fi del sitio) — NO el enlace a Internet del cliente.
 *   - Latencia: ráfaga de GETs mínimos → mejor RTT + jitter (variación).
 *   - Bajada: bloques 2/4/8 MB × 3 FLUJOS PARALELOS por bloque → capacidad
 *     sostenida real de la ruta (promedio de los bloques 2..3; el primero
 *     solo calienta la conexión y se descarta).
 *   - Subida: bloques crecientes al sumidero POST, secuencial (el servidor
 *     los descarta).
 */
import { useCallback, useRef, useState } from "react";
import { toast } from "sonner";
import { ArrowDownToLine, ArrowUpFromLine, Gauge, Info, Square, Timer } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { ToolPanel } from "./tool-frame";

/** Fases de la prueba, en orden. */
type Phase = "idle" | "ping" | "download" | "upload" | "done";

/** Modo de medición de bajada: 3 descargas concurrentes por bloque. */
const DOWN_STREAMS = 3;
const DOWN_MODE = `${DOWN_STREAMS} flujos paralelos`;

interface SpeedResult {
  at: string; // hora ISO corta para el historial
  pingMs?: number;
  jitterMs?: number;
  downMbps?: number;
  upMbps?: number;
}

/**
 * Descarga un bloque con N flujos PARALELOS y devuelve los Mbps agregados:
 * bytes de TODOS los flujos entre el tiempo total del grupo. Un solo flujo
 * tarda en acelerar (slow start de TCP) y subestima la capacidad de la ruta;
 * con varios flujos simultáneos se satura de forma sostenida.
 */
async function downloadBlock(bytes: number, streams: number, signal: AbortSignal): Promise<number> {
  const t0 = performance.now();
  const sizes = await Promise.all(
    Array.from({ length: streams }, () =>
      (async () => {
        const res = await fetch(`/api/diagnostics/speed?bytes=${bytes}&r=${Math.random()}`, {
          signal,
          cache: "no-store",
        });
        if (!res.ok) throw new Error(`Bajada: HTTP ${res.status}`);
        const buf = await res.arrayBuffer(); // leer TODO el cuerpo = medición real
        return buf.byteLength;
      })(),
    ),
  );
  const secs = (performance.now() - t0) / 1000;
  const total = sizes.reduce((a, b) => a + b, 0);
  return (total * 8) / (secs * 1e6);
}

/** Sube un bloque aleatorio al sumidero y devuelve los Mbps medidos. */
async function uploadBlock(bytes: number, signal: AbortSignal): Promise<number> {
  // Datos no comprimibles en el cliente: relleno pseudo-aleatorio de un bloque base.
  const base = new Uint8Array(64 * 1024);
  crypto.getRandomValues(base);
  const body = new Uint8Array(bytes);
  for (let i = 0; i < bytes; i += base.length) body.set(base.subarray(0, Math.min(base.length, bytes - i)), i);
  const t0 = performance.now();
  const res = await fetch("/api/diagnostics/speed", {
    method: "POST",
    headers: { "Content-Type": "application/octet-stream" },
    body: body as unknown as BodyInit,
    signal,
  });
  if (!res.ok) throw new Error(`Subida: HTTP ${res.status}`);
  await res.json();
  const secs = (performance.now() - t0) / 1000;
  return (bytes * 8) / (secs * 1e6);
}

const MB = 1024 * 1024;

export function SpeedTestPanel() {
  const [phase, setPhase] = useState<Phase>("idle");
  const [partial, setPartial] = useState<SpeedResult>({ at: "" });
  const [history, setHistory] = useState<SpeedResult[]>([]);
  const abortRef = useRef<AbortController | null>(null);

  const running = phase === "ping" || phase === "download" || phase === "upload";

  const stop = useCallback(() => {
    abortRef.current?.abort();
  }, []);

  const run = useCallback(async () => {
    const ac = new AbortController();
    abortRef.current = ac;
    const result: SpeedResult = { at: new Date().toLocaleTimeString("es", { hour: "2-digit", minute: "2-digit" }) };
    setPartial(result);
    try {
      // ---- 1) Latencia y jitter: 10 peticiones mínimas ----
      setPhase("ping");
      const rtts: number[] = [];
      for (let i = 0; i < 10 && !ac.signal.aborted; i++) {
        const t0 = performance.now();
        const res = await fetch(`/api/diagnostics/speed?bytes=1024&r=${Math.random()}`, { signal: ac.signal, cache: "no-store" });
        await res.arrayBuffer();
        rtts.push(performance.now() - t0);
      }
      if (ac.signal.aborted) throw new DOMException("cancelado", "AbortError");
      const ping = Math.min(...rtts);
      let jitterSum = 0;
      for (let i = 1; i < rtts.length; i++) jitterSum += Math.abs(rtts[i] - rtts[i - 1]);
      result.pingMs = ping;
      result.jitterMs = jitterSum / Math.max(rtts.length - 1, 1);
      setPartial({ ...result });

      // ---- 2) Bajada: bloques 2/4/8 MB con 3 flujos paralelos (el 1.º calienta) ----
      setPhase("download");
      const downBlocks = [2 * MB, 4 * MB, 8 * MB];
      const speeds: number[] = [];
      for (const b of downBlocks) {
        if (ac.signal.aborted) throw new DOMException("cancelado", "AbortError");
        speeds.push(await downloadBlock(b, DOWN_STREAMS, ac.signal));
        // Progreso parcial en vivo: velocidad del último grupo de bloques
        result.downMbps = speeds[speeds.length - 1];
        setPartial({ ...result });
      }
      // Velocidad sostenida: promedio de los bloques 2..3 (sin el calentamiento)
      const sustained = speeds.slice(1);
      result.downMbps = sustained.reduce((a, b) => a + b, 0) / sustained.length;
      setPartial({ ...result });

      // ---- 3) Subida: bloques crecientes al sumidero (secuencial) ----
      setPhase("upload");
      const upBlocks = [512 * 1024, 1 * MB, 2 * MB, 4 * MB];
      const upSpeeds: number[] = [];
      for (const b of upBlocks) {
        if (ac.signal.aborted) throw new DOMException("cancelado", "AbortError");
        upSpeeds.push(await uploadBlock(b, ac.signal));
        result.upMbps = upSpeeds[upSpeeds.length - 1];
        setPartial({ ...result });
      }
      const upSustained = upSpeeds.slice(1);
      result.upMbps = upSustained.reduce((a, b) => a + b, 0) / upSustained.length;
      setPartial({ ...result });

      setPhase("done");
      setHistory((h) => [result, ...h].slice(0, 5));
      toast.success("Prueba de ruta completada", {
        description: `Bajada ${fmt(result.downMbps)} (${DOWN_MODE}) · Subida ${fmt(result.upMbps)} · Ping ${result.pingMs?.toFixed(0)} ms`,
      });
    } catch (e) {
      if ((e as Error).name === "AbortError") {
        toast.info("Prueba detenida");
        setPhase("done");
      } else {
        toast.error((e as Error).message || "La prueba de velocidad falló", { duration: 7000 });
        setPhase("idle");
      }
    } finally {
      abortRef.current = null;
    }
  }, []);

  const phaseLabel: Record<Phase, string> = {
    idle: "Listo para medir",
    ping: "Midiendo latencia…",
    download: `Midiendo bajada (${DOWN_MODE})…`,
    upload: "Midiendo velocidad de subida…",
    done: "Resultado",
  };

  return (
    <ToolPanel
      title="Estación ↔ Servidor Nexo TI"
      description="Velocidad entre tu equipo y el servidor por la red interna (LAN/Wi-Fi del sitio): la conexión real con la que accedes a la plataforma. No mide tu enlace a Internet."
      icon={<Gauge className="size-5" aria-hidden="true" />}
      onRun={running ? () => {} : run}
      pending={false}
      runLabel={running ? "Midiendo…" : "Iniciar prueba"}
      canRun={!running}
    >
      {/* Qué mide (y qué NO mide) esta prueba */}
      <p className="flex gap-2 rounded-lg border bg-muted/40 p-3 text-xs leading-relaxed text-muted-foreground">
        <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
        <span>
          Mide la ruta <span className="font-medium text-foreground">navegador ↔ servidor de Nexo TI</span> (red
          interna/LAN): la velocidad real con la que los usuarios acceden a la plataforma.{" "}
          <span className="font-medium text-foreground">No mide tu enlace a Internet</span> — para eso usa la prueba
          «Salida a Internet» de arriba (enlace del servidor) o fast.com en tu navegador (enlace de tu equipo).
        </span>
      </p>

      {/* Estado + botones */}
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant={running ? "default" : "outline"} className="gap-1.5">
          {running && <Timer className="size-3 animate-pulse" aria-hidden="true" />}
          {phaseLabel[phase]}
        </Badge>
        {(phase === "download" || phase === "done") && (
          <Badge variant="outline" className="gap-1.5 font-normal text-muted-foreground">
            Modo: {DOWN_MODE}
          </Badge>
        )}
        {running && (
          <Button variant="outline" size="sm" onClick={stop} className="gap-1.5">
            <Square className="size-3.5" aria-hidden="true" /> Detener
          </Button>
        )}
        {phase === "done" && (
          <Button size="sm" onClick={run} className="gap-1.5">
            <Gauge className="size-3.5" aria-hidden="true" /> Repetir
          </Button>
        )}
      </div>

      {/* Medidores grandes */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <SpeedMetric
          icon={<ArrowDownToLine className="size-4" aria-hidden="true" />}
          label="Bajada"
          value={partial.downMbps !== undefined ? fmt(partial.downMbps) : "—"}
          unit="Mbps"
          active={phase === "download"}
          tone="down"
          hint={DOWN_MODE}
        />
        <SpeedMetric
          icon={<ArrowUpFromLine className="size-4" aria-hidden="true" />}
          label="Subida"
          value={partial.upMbps !== undefined ? fmt(partial.upMbps) : "—"}
          unit="Mbps"
          active={phase === "upload"}
          tone="up"
          hint="secuencial"
        />
        <SpeedMetric
          icon={<Timer className="size-4" aria-hidden="true" />}
          label="Latencia"
          value={partial.pingMs !== undefined ? `${partial.pingMs.toFixed(0)}` : "—"}
          unit="ms"
          active={phase === "ping"}
        />
        <SpeedMetric
          icon={<Gauge className="size-4" aria-hidden="true" />}
          label="Jitter"
          value={partial.jitterMs !== undefined ? `${partial.jitterMs.toFixed(1)}` : "—"}
          unit="ms"
          active={phase === "ping"}
        />
      </div>

      {/* Método de cálculo (transparencia de la medición) */}
      <p className="text-[11px] leading-relaxed text-muted-foreground">
        Método — Bajada: bloques de 2/4/8 MB con {DOWN_MODE}; el primero calienta la conexión y se descarta (se
        promedian los bloques de 4 y 8 MB). Subida: secuencial (0.5/1/2/4 MB, promedio de los tres últimos). Latencia:
        mejor de 10 sondas de 1 KB.
      </p>

      {/* Historial de la sesión */}
      {history.length > 0 && (
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full min-w-[420px] text-xs">
            <caption className="sr-only">Historial de pruebas de esta sesión</caption>
            <thead className="bg-muted/95 text-left text-muted-foreground">
              <tr>
                <th scope="col" className="px-3 py-2 font-medium">Hora</th>
                <th scope="col" className="px-3 py-2 font-medium">Bajada</th>
                <th scope="col" className="px-3 py-2 font-medium">Subida</th>
                <th scope="col" className="px-3 py-2 font-medium">Ping</th>
                <th scope="col" className="px-3 py-2 font-medium">Jitter</th>
              </tr>
            </thead>
            <tbody>
              {history.map((h) => (
                <tr key={h.at} className="border-t">
                  <td className="whitespace-nowrap px-3 py-1.5 font-mono">{h.at}</td>
                  <td className="px-3 py-1.5 font-mono tabular-nums">{fmt(h.downMbps)}</td>
                  <td className="px-3 py-1.5 font-mono tabular-nums">{fmt(h.upMbps)}</td>
                  <td className="px-3 py-1.5 font-mono tabular-nums">{h.pingMs !== undefined ? `${h.pingMs.toFixed(0)} ms` : "—"}</td>
                  <td className="px-3 py-1.5 font-mono tabular-nums">{h.jitterMs !== undefined ? `${h.jitterMs.toFixed(1)} ms` : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </ToolPanel>
  );
}

/** Tarjeta-métrica grande con realce mientras se mide (compartida con internet-test). */
export function SpeedMetric({ icon, label, value, unit, active, tone, hint }: {
  icon: React.ReactNode; label: string; value: string; unit: string; active?: boolean; tone?: "down" | "up"; hint?: string;
}) {
  return (
    <div
      className={cn(
        "rounded-xl border p-4 transition-all",
        active && "border-[var(--nx-accent)]/60 bg-[var(--nx-accent)]/5 ring-1 ring-[var(--nx-accent)]/30",
      )}
      aria-live={active ? "polite" : undefined}
    >
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <span
          className={cn(
            "flex size-7 items-center justify-center rounded-md",
            tone === "down" && "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400",
            tone === "up" && "bg-amber-500/10 text-amber-600 dark:text-amber-400",
            !tone && "bg-primary/10 text-primary",
          )}
          aria-hidden="true"
        >
          {icon}
        </span>
        {label}
      </div>
      <p className="mt-2 flex items-baseline gap-1">
        <span className={cn("text-2xl font-bold tabular-nums", active && "animate-pulse")}>{value}</span>
        <span className="text-[11px] text-muted-foreground">{unit}</span>
      </p>
      {hint && <p className="mt-1 text-[10px] text-muted-foreground">{hint}</p>}
    </div>
  );
}

/** Mbps con 1 decimal (o "—" si no hay medición). */
function fmt(mbps?: number): string {
  if (mbps === undefined) return "—";
  return mbps.toFixed(1);
}
