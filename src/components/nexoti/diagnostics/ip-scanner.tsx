"use client";
/**
 * Nexo TI — Advanced IP Scanner (v4.1.1, RF-77)
 * Escáner moderno de redes locales: descubrimiento por lotes (chunks de 32
 * hosts por request → progreso en vivo sin timeouts), DNS inverso, MAC y
 * fabricante desde ARP, puertos abiertos con servicio y exportación CSV.
 * Server-side: ping + sonda TCP; límite 512 hosts; solo administradores.
 */
import { useRef, useState } from "react";
import { toast } from "sonner";
import { Download, Radar, Square, Timer } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { apiPost, exportCsv } from "@/lib/nexoti/api";
import type { ScanChunkResult, ScanHostResult } from "@/lib/nexoti/diagnostics-shared";
import { HostField, ToolPanel } from "./tool-frame";

const CHUNK = 32;

export function IpScannerPanel() {
  const [cidr, setCidr] = useState("");
  const [usePing, setUsePing] = useState(true);
  const [scanPorts, setScanPorts] = useState(true);
  const [scanning, setScanning] = useState(false);
  const [total, setTotal] = useState<number | null>(null);
  const [scanned, setScanned] = useState(0);
  const [hosts, setHosts] = useState<ScanHostResult[]>([]);
  const [elapsed, setElapsed] = useState<number | null>(null);
  const abortRef = useRef(false);
  const t0Ref = useRef(0);

  const alive = hosts.filter((h) => h.alive);

  const scan = async () => {
    const net = cidr.trim();
    if (!net) return;
    abortRef.current = false;
    setScanning(true);
    setTotal(null);
    setScanned(0);
    setHosts([]);
    setElapsed(null);
    t0Ref.current = performance.now();
    try {
      let offset = 0;
      let first = true;
      const acc: ScanHostResult[] = [];
      while (!abortRef.current) {
        const chunk: ScanChunkResult = await apiPost("/api/diagnostics", {
          tool: "scan", cidr: net, offset, count: CHUNK, ping: usePing, ports: scanPorts,
        }).then((r) => (r as { result: ScanChunkResult }).result);
        if (first) {
          setTotal(chunk.total);
          first = false;
        }
        acc.push(...chunk.hosts);
        setHosts((prev) => [...prev, ...chunk.hosts]);
        offset += chunk.count;
        setScanned(offset);
        if (offset >= chunk.total) break;
      }
      setElapsed(Math.round(performance.now() - t0Ref.current));
      if (abortRef.current) toast.info("Escaneo detenido", { description: `${offset} hosts revisados hasta ahora (${acc.filter((h) => h.alive).length} vivos).` });
      else toast.success("Escaneo completado", { description: `${acc.filter((h) => h.alive).length} host(s) vivos de ${acc.length} revisados.` });
    } catch (e) {
      toast.error((e as Error).message, { duration: 7000 });
    } finally {
      setScanning(false);
    }
  };

  const stop = () => { abortRef.current = true; };

  const csv = () => {
    if (hosts.length === 0) return;
    exportCsv(
      `nexoti-escaneo-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}.csv`,
      ["ip", "vivo", "hostname", "mac", "fabricante", "latencia_ms", "descubierto_por", "puertos_abiertos"],
      hosts.map((h) => [
        h.ip,
        h.alive ? "sí" : "no",
        h.hostname ?? "",
        h.mac ?? "",
        h.vendor ?? "",
        h.latencyMs?.toFixed(1) ?? "",
        h.source,
        (h.ports ?? []).map((p) => `${p.port}(${p.service})`).join(" "),
      ]),
    );
  };

  const progress = total !== null && total > 0 ? Math.min(scanned / total, 1) : 0;

  return (
    <ToolPanel
      title="Advanced IP Scanner"
      description="Descubre equipos en una red: ping + sonda TCP, DNS inverso, MAC, fabricante y puertos abiertos. Solo administradores."
      icon={<Radar className="size-5" aria-hidden="true" />}
      onRun={scan}
      pending={scanning}
      runLabel="Escanear red"
      canRun={/^[0-9./\-]+$/.test(cidr.trim()) && cidr.trim().length >= 7}
    >
      <div className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
        <HostField
          id="scan-net" label="Red (CIDR o rango)" value={cidr} onChange={setCidr}
          placeholder="192.168.1.0/24 · 10.0.0.1-10.0.0.50"
          hint="Máximo 512 hosts por escaneo. Ejemplos: 192.168.1.0/24, 172.16.0.0/28, 192.168.1.1-192.168.1.254"
        />
        <div className="flex flex-wrap gap-x-4 gap-y-2 pb-1">
          <label className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
            <input type="checkbox" checked={usePing} onChange={(e) => setUsePing(e.target.checked)} className="size-4 accent-[var(--nx-accent)]" />
            ICMP ping
          </label>
          <label className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
            <input type="checkbox" checked={scanPorts} onChange={(e) => setScanPorts(e.target.checked)} className="size-4 accent-[var(--nx-accent)]" />
            Puertos comunes
          </label>
        </div>
      </div>

      {/* Progreso */}
      {scanning && (
        <div className="space-y-2">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span className="flex items-center gap-1.5">
              <Timer className="size-3.5 animate-pulse" aria-hidden="true" />
              Escaneando… {scanned}{total !== null ? ` / ${total}` : ""} hosts
            </span>
            <span>{((performance.now() - t0Ref.current) / 1000).toFixed(0)} s</span>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuenow={Math.round(progress * 100)} aria-valuemin={0} aria-valuemax={100}>
            <div
              className={cn("h-full rounded-full bg-[var(--nx-accent)] transition-[width] duration-500", total === null && "w-1/3 animate-pulse")}
              style={total !== null ? { width: `${progress * 100}%` } : undefined}
            />
          </div>
          <Button variant="outline" size="sm" onClick={stop} className="gap-1.5">
            <Square className="size-3.5" aria-hidden="true" /> Detener
          </Button>
        </div>
      )}

      {/* Resumen */}
      {!scanning && hosts.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="outline">{hosts.length} revisados</Badge>
          <Badge className="border-emerald-300 bg-emerald-50 text-emerald-700 hover:bg-emerald-50 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-300">
            {alive.length} vivos
          </Badge>
          <Badge variant="outline">{alive.filter((h) => (h.ports ?? []).length > 0).length} con puertos abiertos</Badge>
          {elapsed !== null && <Badge variant="outline" className="font-mono tabular-nums">{(elapsed / 1000).toFixed(1)} s</Badge>}
          <Button variant="outline" size="sm" onClick={csv} className="ml-auto gap-1.5">
            <Download className="size-3.5" aria-hidden="true" /> Exportar CSV
          </Button>
        </div>
      )}

      {/* Resultados */}
      {scanning && hosts.length > 0 && <ScannerTable hosts={hosts} live />}
      {!scanning && hosts.length > 0 && (
        <ScannerTable hosts={[...hosts].sort((a, b) => a.ip.localeCompare(b.ip, undefined, { numeric: true }))} />
      )}
      {scanning && hosts.length === 0 && <Skeleton className="h-32 w-full" />}
    </ToolPanel>
  );
}

function ScannerTable({ hosts, live }: { hosts: ScanHostResult[]; live?: boolean }) {
  return (
    <div className={cn("overflow-x-auto rounded-lg border", live && "opacity-80")}>
      <table className="w-full min-w-[560px] text-xs">
        <thead className="bg-muted/95">
          <tr className="text-left text-muted-foreground">
            <th className="px-3 py-2 font-medium">IP</th>
            <th className="px-3 py-2 font-medium">Estado</th>
            <th className="hidden px-3 py-2 font-medium sm:table-cell">Nombre</th>
            <th className="hidden px-3 py-2 font-medium md:table-cell">MAC / fabricante</th>
            <th className="px-3 py-2 font-medium">Puertos</th>
          </tr>
        </thead>
        <tbody>
          {hosts.map((h) => (
            <tr key={h.ip} className={cn("border-t", !h.alive && "opacity-50")}>
              <td className="whitespace-nowrap px-3 py-1.5 font-mono font-medium">{h.ip}</td>
              <td className="whitespace-nowrap px-3 py-1.5">
                {h.alive ? (
                  <span className="flex items-center gap-1.5">
                    <span className={cn("size-1.5 rounded-full", h.source === "ping" ? "bg-emerald-500" : "bg-amber-500")} aria-hidden="true" />
                    <span className="text-[11px] text-muted-foreground">{h.source === "ping" ? "ICMP" : "TCP"}</span>
                    {h.latencyMs !== undefined && <span className="font-mono text-[11px] tabular-nums">{h.latencyMs.toFixed(1)}ms</span>}
                  </span>
                ) : (
                  <span className="text-[11px]">—</span>
                )}
              </td>
              <td className="hidden max-w-40 truncate px-3 py-1.5 font-mono text-muted-foreground sm:table-cell">{h.hostname ?? "—"}</td>
              <td className="hidden px-3 py-1.5 md:table-cell">
                {h.mac ? (
                  <div className="min-w-0">
                    <span className="font-mono">{h.mac}</span>
                    {h.vendor && <p className="truncate text-[11px] text-muted-foreground">{h.vendor}</p>}
                  </div>
                ) : (
                  <span className="text-muted-foreground">—</span>
                )}
              </td>
              <td className="px-3 py-1.5">
                {(h.ports ?? []).length > 0 ? (
                  <div className="flex flex-wrap gap-1">
                    {h.ports!.map((p) => (
                      <Badge key={p.port} variant="outline" className="border-emerald-300 bg-emerald-50 px-1.5 font-mono text-[10px] text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-300">
                        {p.port}
                        <span className="font-sans opacity-70"> {p.service}</span>
                      </Badge>
                    ))}
                  </div>
                ) : (
                  <span className="text-muted-foreground">—</span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
