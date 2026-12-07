"use client";
/**
 * Nexo TI — Diagnósticos: paneles de herramientas (v4.1.1, RF-77)
 * Un componente por herramienta con formulario → Ejecutar → resultado
 * estructurado + salida cruda tipo terminal. Consumen POST /api/diagnostics.
 */
import { useState } from "react";
import {
  Activity, ArrowRight, Cpu, FileSearch, Globe, Lock, Radar, Route, ShieldCheck,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import type {
  ArpResult, CaptureResult, DnsResult, HttpCheckResult, InterfacesResult,
  NetstatResult, NdpResult, PingResult, PortProbeResult, SslCertResult,
  TracerouteResult, WhoisResult,
} from "@/lib/nexoti/diagnostics-shared";
import { vendorOf } from "@/lib/nexoti/diagnostics-shared";
import { HostField, KeyValue, TerminalOut, ToolPanel, UnavailableHint, useRunTool } from "./tool-frame";

// ==================== PING ====================

export function PingPanel() {
  const [host, setHost] = useState("8.8.8.8");
  const [count, setCount] = useState("4");
  const run = useRunTool<PingResult>();
  const r = run.data?.result;

  return (
    <ToolPanel
      title="Ping"
      description="Disparos ICMP para medir latencia y pérdida hacia un host."
      icon={<Activity className="size-5" aria-hidden="true" />}
      onRun={() => run.mutate({ tool: "ping", host, count: Number(count) })}
      pending={run.isPending}
      canRun={host.trim().length > 0}
    >
      <div className="grid gap-3 sm:grid-cols-[1fr_140px]">
        <HostField id="ping-host" label="Host o IP" value={host} onChange={setHost} placeholder="8.8.8.8 o servidor.empresa.com" onEnter={() => run.mutate({ tool: "ping", host, count: Number(count) })} />
        <div className="grid gap-1.5">
          <Label htmlFor="ping-count" className="text-xs">Paquetes</Label>
          <Select value={count} onValueChange={setCount}>
            <SelectTrigger id="ping-count" className="w-full" aria-label="Número de paquetes">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {[1, 2, 4, 6, 10].map((n) => <SelectItem key={n} value={String(n)}>{n}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
      </div>

      {run.isPending && <Skeleton className="h-24 w-full" />}
      {r && (
        <>
          {r.error && <UnavailableHint hint={r.error} />}
          <KeyValue
            items={[
              { k: "IP resuelta", v: r.resolvedIp ?? "—", mono: true },
              { k: "Enviados / recibidos", v: `${r.transmitted} / ${r.received}` },
              { k: "Pérdida", v: `${r.loss}%`, tone: r.loss === 0 ? "good" : r.loss < 50 ? "warn" : "bad" },
              ...(r.min !== undefined ? [{ k: "Mín / prom / máx", v: `${r.min} / ${r.avg} / ${r.max} ms`, mono: true }] : []),
              ...(r.mdev !== undefined ? [{ k: "Desviación (mdev)", v: `${r.mdev} ms`, mono: true }] : []),
            ]}
          />
          {r.times.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {r.times.map((t, i) => (
                <Badge key={i} variant="outline" className="font-mono text-[11px] tabular-nums">
                  #{i + 1} {t.toFixed(1)} ms
                </Badge>
              ))}
            </div>
          )}
          <TerminalOut raw={r.raw} label="Salida de ping" />
        </>
      )}
    </ToolPanel>
  );
}

// ==================== TRACEROUTE ====================

export function TraceroutePanel() {
  const [host, setHost] = useState("8.8.8.8");
  const [hops, setHops] = useState("20");
  const run = useRunTool<TracerouteResult>();
  const r = run.data?.result;

  return (
    <ToolPanel
      title="Trace Route"
      description="Ruta de saltos hasta el destino con latencia por salto."
      icon={<Route className="size-5" aria-hidden="true" />}
      onRun={() => run.mutate({ tool: "traceroute", host, maxHops: Number(hops) })}
      pending={run.isPending}
      canRun={host.trim().length > 0}
    >
      <div className="grid gap-3 sm:grid-cols-[1fr_140px]">
        <HostField id="tr-host" label="Host o IP" value={host} onChange={setHost} placeholder="google.com" onEnter={() => run.mutate({ tool: "traceroute", host, maxHops: Number(hops) })} />
        <div className="grid gap-1.5">
          <Label htmlFor="tr-hops" className="text-xs">Máx. saltos</Label>
          <Select value={hops} onValueChange={setHops}>
            <SelectTrigger id="tr-hops" className="w-full" aria-label="Máximo de saltos">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {[10, 15, 20, 30].map((n) => <SelectItem key={n} value={String(n)}>{n}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
      </div>

      {run.isPending && <Skeleton className="h-32 w-full" />}
      {r && (
        <>
          {r.error && <UnavailableHint hint={r.error} />}
          {r.hops.length > 0 && (
            <div className="max-h-80 overflow-y-auto rounded-lg border">
              <table className="w-full text-xs">
                <thead className="sticky top-0 bg-muted/95 backdrop-blur">
                  <tr className="text-left text-muted-foreground">
                    <th className="px-3 py-2 font-medium">#</th>
                    <th className="px-3 py-2 font-medium">Host</th>
                    <th className="px-3 py-2 font-medium">Latencia</th>
                  </tr>
                </thead>
                <tbody>
                  {r.hops.map((h) => (
                    <tr key={h.hop} className="border-t">
                      <td className="px-3 py-1.5 tabular-nums text-muted-foreground">{h.hop}</td>
                      <td className="min-w-0 px-3 py-1.5">
                        <span className="font-mono">{h.host ?? "—"}</span>
                        {h.ip && <span className="ml-1.5 text-muted-foreground">({h.ip})</span>}
                      </td>
                      <td className="px-3 py-1.5 font-mono tabular-nums">
                        {h.times.filter((t) => t !== null).length > 0
                          ? h.times.map((t, i) => t === null ? null : <span key={i} className="mr-2">{t.toFixed(2)} ms</span>)
                          : <span className="text-muted-foreground">* * *</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <TerminalOut raw={r.raw} label="Salida de traceroute" />
        </>
      )}
    </ToolPanel>
  );
}

// ==================== DNS LOOKUP ====================

export function DnsPanel() {
  const [name, setName] = useState("empresa.com");
  const [type, setType] = useState("A");
  const run = useRunTool<DnsResult>();
  const r = run.data?.result;

  return (
    <ToolPanel
      title="DNS Lookup"
      description="Resolución de registros del sistema de nombres de dominio."
      icon={<Globe className="size-5" aria-hidden="true" />}
      onRun={() => run.mutate({ tool: "dns", name, type })}
      pending={run.isPending}
      canRun={name.trim().length > 0}
    >
      <div className="grid gap-3 sm:grid-cols-[1fr_140px]">
        <HostField
          id="dns-name" label="Dominio o IP (para PTR)" value={name} onChange={setName}
          placeholder="empresa.com · 8.8.8.8" hint="Usa el tipo PTR con una IP para el DNS inverso."
          onEnter={() => run.mutate({ tool: "dns", name, type })}
        />
        <div className="grid gap-1.5">
          <Label htmlFor="dns-type" className="text-xs">Tipo</Label>
          <Select value={type} onValueChange={setType}>
            <SelectTrigger id="dns-type" className="w-full" aria-label="Tipo de registro">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {["A", "AAAA", "CNAME", "MX", "NS", "TXT", "SOA", "PTR"].map((t) => (
                <SelectItem key={t} value={t}>{t}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      {run.isPending && <Skeleton className="h-24 w-full" />}
      {r && (
        <>
          {r.error && <UnavailableHint hint={r.error} />}
          {r.records.length > 0 && (
            <ul className="divide-y rounded-lg border">
              {r.records.map((rec, i) => (
                <li key={i} className="flex min-w-0 items-center gap-3 px-3 py-2 text-xs">
                  <Badge variant="outline" className="w-16 shrink-0 justify-center font-mono">{rec.type}</Badge>
                  {rec.priority !== undefined && <span className="shrink-0 text-muted-foreground">pri {rec.priority}</span>}
                  <span className="min-w-0 truncate font-mono">{rec.value}</span>
                </li>
              ))}
            </ul>
          )}
          <TerminalOut raw={r.raw} label="Respuesta" />
        </>
      )}
    </ToolPanel>
  );
}

// ==================== PORT PROBE ====================

export function PortProbePanel() {
  const [host, setHost] = useState("127.0.0.1");
  const [portsText, setPortsText] = useState("22, 80, 443, 3000, 3389");
  const run = useRunTool<PortProbeResult>();
  const r = run.data?.result;

  const parsePorts = () =>
    portsText.split(/[,\s]+/).map((p) => Number(p)).filter((p) => Number.isInteger(p) && p >= 1 && p <= 65535).slice(0, 24);

  return (
    <ToolPanel
      title="Port Probe"
      description="Sondeo TCP para verificar si un puerto está abierto, cerrado o filtrado."
      icon={<Radar className="size-5" aria-hidden="true" />}
      onRun={() => { const ports = parsePorts(); if (ports.length === 0) return; run.mutate({ tool: "port", host, ports }); }}
      pending={run.isPending}
      canRun={host.trim().length > 0 && parsePorts().length > 0}
    >
      <div className="grid gap-3 sm:grid-cols-[1fr_1fr]">
        <HostField id="pp-host" label="Host o IP" value={host} onChange={setHost} placeholder="192.168.1.1" onEnter={() => { const ports = parsePorts(); if (ports.length) run.mutate({ tool: "port", host, ports }); }} />
        <div className="grid gap-1.5">
          <Label htmlFor="pp-ports" className="text-xs">Puertos (máx. 24, separados por coma)</Label>
          <Input id="pp-ports" value={portsText} onChange={(e) => setPortsText(e.target.value)} className="font-mono text-sm" placeholder="22, 80, 443" />
        </div>
      </div>

      {run.isPending && <Skeleton className="h-24 w-full" />}
      {r && (
        <>
          <div className="flex flex-wrap gap-1.5">
            {r.items.map((i) => (
              <Badge
                key={i.port}
                variant="outline"
                className={cn(
                  "gap-1 font-mono text-[11px]",
                  i.state === "open" && "border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-300",
                  i.state === "filtered" && "border-zinc-300 bg-zinc-100 text-zinc-500 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-400",
                )}
              >
                {i.port} · {i.state === "open" ? "abierta" : i.state === "closed" ? "cerrada" : "filtrada"}
                {i.latencyMs !== undefined && <span className="tabular-nums opacity-70">{i.latencyMs}ms</span>}
              </Badge>
            ))}
          </div>
          <TerminalOut raw={r.raw} label="Resultado" />
        </>
      )}
    </ToolPanel>
  );
}

// ==================== ARP / NDP ====================

function ArpLikePanel({ ipv6 }: { ipv6?: boolean }) {
  const run = useRunTool<ArpResult & NdpResult>();
  const r = run.data?.result;
  return (
    <ToolPanel
      title={ipv6 ? "NDP Table" : "ARP Table"}
      description={ipv6
        ? "Vecinos IPv6 conocidos por el servidor (protocolo NDP)."
        : "Tabla de resolución de direcciones IPv4 (IP ↔ MAC) del servidor."}
      icon={<Cpu className="size-5" aria-hidden="true" />}
      onRun={() => run.mutate({ tool: ipv6 ? "ndp" : "arp" })}
      onReset={run.reset}
      pending={run.isPending}
      runLabel="Consultar"
    >
      {run.isPending && <Skeleton className="h-32 w-full" />}
      {r && (
        <>
          {!ipv6 && <p className="text-[11px] text-muted-foreground">Fuente: {r.source} · {r.entries.length} entradas</p>}
          {"available" in r && r.available === false && r.hint && <UnavailableHint hint={r.hint} />}
          {/* v4.4.2: hint informativo también en resultados correctos (p. ej. contexto de red Docker) */}
          {(!("available" in r) || r.available !== false) && r.hint && <p className="text-xs text-muted-foreground">{r.hint}</p>}
          {r.entries.length > 0 && (
            <div className="max-h-96 overflow-y-auto rounded-lg border">
              <table className="w-full text-xs">
                <thead className="sticky top-0 bg-muted/95 backdrop-blur">
                  <tr className="text-left text-muted-foreground">
                    <th className="px-3 py-2 font-medium">IP</th>
                    <th className="px-3 py-2 font-medium">MAC</th>
                    <th className="hidden px-3 py-2 font-medium sm:table-cell">Fabricante</th>
                    <th className="hidden px-3 py-2 font-medium md:table-cell">Interfaz</th>
                    <th className="px-3 py-2 font-medium">Estado</th>
                  </tr>
                </thead>
                <tbody>
                  {r.entries.map((e, i) => (
                    <tr key={i} className="border-t">
                      <td className="px-3 py-1.5 font-mono">{e.ip}</td>
                      <td className="px-3 py-1.5 font-mono">{e.mac}</td>
                      <td className="hidden px-3 py-1.5 text-muted-foreground sm:table-cell">{vendorOf(e.mac) ?? "—"}</td>
                      <td className="hidden px-3 py-1.5 font-mono text-muted-foreground md:table-cell">{e.iface}</td>
                      <td className="px-3 py-1.5 text-muted-foreground">{e.state ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <TerminalOut raw={r.raw} label="Salida del sistema" />
        </>
      )}
    </ToolPanel>
  );
}

export function ArpPanel() { return <ArpLikePanel />; }
export function NdpPanel() { return <ArpLikePanel ipv6 />; }

// ==================== NETSTAT ====================

export function NetstatPanel() {
  const [onlyListen, setOnlyListen] = useState(true);
  const run = useRunTool<NetstatResult>();
  const r = run.data?.result;
  const rows = (r?.entries ?? []).filter((e) => !onlyListen || e.state === "LISTEN" || e.state === "UNCONN");

  return (
    <ToolPanel
      title="Netstat"
      description="Sockets abiertos por el servidor: puertos a la escucha y conexiones activas."
      icon={<Activity className="size-5" aria-hidden="true" />}
      onRun={() => run.mutate({ tool: "netstat" })}
      onReset={run.reset}
      pending={run.isPending}
      runLabel="Consultar"
    >
      <label className="flex w-fit cursor-pointer items-center gap-2 text-xs text-muted-foreground">
        <input
          type="checkbox"
          checked={onlyListen}
          onChange={(e) => setOnlyListen(e.target.checked)}
          className="size-4 accent-[var(--nx-accent)]"
        />
        Solo puertos a la escucha ({r?.entries.filter((e) => e.state === "LISTEN").length ?? 0})
      </label>

      {run.isPending && <Skeleton className="h-32 w-full" />}
      {r && (
        <>
          {r.available === false && r.hint && <UnavailableHint hint={r.hint} />}
          {rows.length > 0 && (
            <div className="max-h-96 overflow-y-auto rounded-lg border">
              <table className="w-full text-xs">
                <thead className="sticky top-0 bg-muted/95 backdrop-blur">
                  <tr className="text-left text-muted-foreground">
                    <th className="px-3 py-2 font-medium">Proto</th>
                    <th className="px-3 py-2 font-medium">Local</th>
                    <th className="hidden px-3 py-2 font-medium sm:table-cell">Remoto</th>
                    <th className="px-3 py-2 font-medium">Estado</th>
                    <th className="hidden px-3 py-2 font-medium lg:table-cell">Proceso</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((e, i) => (
                    <tr key={i} className="border-t">
                      <td className="px-3 py-1.5 font-mono uppercase text-muted-foreground">{e.netid}</td>
                      <td className="px-3 py-1.5 font-mono">{e.local}</td>
                      <td className="hidden px-3 py-1.5 font-mono text-muted-foreground sm:table-cell">{e.peer}</td>
                      <td className="px-3 py-1.5">
                        <span className={cn("rounded px-1.5 py-0.5 text-[11px]", e.state === "LISTEN" ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300" : "bg-muted text-muted-foreground")}>
                          {e.state}
                        </span>
                      </td>
                      <td className="hidden max-w-56 truncate px-3 py-1.5 font-mono text-muted-foreground lg:table-cell">{e.process ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <TerminalOut raw={r.raw} label="Salida de ss" />
        </>
      )}
    </ToolPanel>
  );
}

// ==================== PACKET CAPTURE ====================

export function CapturePanel() {
  const [count, setCount] = useState("30");
  const [expression, setExpression] = useState("");
  const run = useRunTool<CaptureResult>();
  const r = run.data?.result;

  return (
    <ToolPanel
      title="Packet Capture"
      description="Captura de paquetes en vivo con tcpdump (requiere binario y privilegios en el servidor)."
      icon={<FileSearch className="size-5" aria-hidden="true" />}
      onRun={() => run.mutate({ tool: "capture", count: Number(count), ...(expression.trim() ? { expression: expression.trim() } : {}) })}
      pending={run.isPending}
      runLabel="Capturar"
      canRun={Number(count) >= 1}
    >
      <div className="grid gap-3 sm:grid-cols-[120px_1fr]">
        <div className="grid gap-1.5">
          <Label htmlFor="cap-count" className="text-xs">Paquetes</Label>
          <Input id="cap-count" type="number" min={1} max={200} value={count} onChange={(e) => setCount(e.target.value)} className="font-mono text-sm" />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="cap-expr" className="text-xs">Filtro BPF (opcional)</Label>
          <Input id="cap-expr" value={expression} onChange={(e) => setExpression(e.target.value)} className="font-mono text-sm" placeholder="port 443 · host 192.168.1.10 · icmp" />
        </div>
      </div>

      {run.isPending && (
        <p className="flex items-center gap-2 rounded-lg border bg-muted/40 p-3 text-xs text-muted-foreground">
          <Activity className="size-4 animate-pulse" aria-hidden="true" />
          Capturando {count} paquetes… (puede tardar hasta 1 minuto si hay poco tráfico)
        </p>
      )}
      {r && (
        <>
          {r.available === false && r.hint && <UnavailableHint hint={r.hint} />}
          {r.available && (
            <p className="text-[11px] text-muted-foreground">{r.packets.length} paquetes capturados</p>
          )}
          {r.packets.length > 0 && (
            <div className="max-h-96 overflow-y-auto rounded-lg border">
              <table className="w-full text-xs">
                <thead className="sticky top-0 bg-muted/95 backdrop-blur">
                  <tr className="text-left text-muted-foreground">
                    <th className="px-3 py-2 font-medium">Hora</th>
                    <th className="px-3 py-2 font-medium">Origen</th>
                    <th className="px-3 py-2 font-medium">Destino</th>
                    <th className="hidden px-3 py-2 font-medium md:table-cell">Detalle</th>
                  </tr>
                </thead>
                <tbody>
                  {r.packets.map((p, i) => (
                    <tr key={i} className="border-t">
                      <td className="whitespace-nowrap px-3 py-1.5 font-mono text-muted-foreground">{p.ts.split(" ")[1] ?? p.ts}</td>
                      <td className="px-3 py-1.5 font-mono">{p.src || "—"}</td>
                      <td className="px-3 py-1.5 font-mono">{p.dst || "—"}</td>
                      <td className="hidden max-w-64 truncate px-3 py-1.5 text-muted-foreground md:table-cell">{p.info || p.proto}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <TerminalOut raw={r.raw} label="Salida de tcpdump" />
        </>
      )}
    </ToolPanel>
  );
}

// ==================== WHOIS (RDAP) ====================

export function WhoisPanel() {
  const [domain, setDomain] = useState("empresa.com");
  const run = useRunTool<WhoisResult>();
  const r = run.data?.result;

  return (
    <ToolPanel
      title="WHOIS (RDAP)"
      description="Datos de registro de un dominio vía RDAP (RFC 7480): registrador, fechas y estados."
      icon={<FileSearch className="size-5" aria-hidden="true" />}
      onRun={() => run.mutate({ tool: "whois", domain })}
      pending={run.isPending}
      canRun={domain.trim().length > 0}
    >
      <HostField
        id="whois-domain" label="Dominio" value={domain} onChange={setDomain}
        placeholder="google.com" hint="Sin http:// ni www — solo el dominio."
        onEnter={() => run.mutate({ tool: "whois", domain })}
      />

      {run.isPending && <Skeleton className="h-24 w-full" />}
      {r && (
        <>
          {r.error && <UnavailableHint hint={r.error} />}
          <KeyValue
            items={[
              { k: "Registrador", v: r.registrar },
              { k: "Creado", v: r.created, mono: true },
              { k: "Actualizado", v: r.updated, mono: true },
              { k: "Expira", v: r.expires, mono: true },
              { k: "Estado", v: r.statuses.join(", ") },
              { k: "Servidores NS", v: r.nameservers.join(", ") },
            ]}
          />
          <TerminalOut raw={r.raw} label="Resumen RDAP" />
        </>
      )}
    </ToolPanel>
  );
}

// ==================== SSL CERT ====================

export function SslCertPanel() {
  const [host, setHost] = useState("empresa.com");
  const [port, setPort] = useState("443");
  const run = useRunTool<SslCertResult>();
  const r = run.data?.result;

  return (
    <ToolPanel
      title="Certificado SSL/TLS"
      description="Inspección del certificado de un servidor: emisor, vigencia y días restantes."
      icon={<Lock className="size-5" aria-hidden="true" />}
      onRun={() => run.mutate({ tool: "ssl-cert", host, port: Number(port) })}
      pending={run.isPending}
      canRun={host.trim().length > 0}
    >
      <div className="grid gap-3 sm:grid-cols-[1fr_110px]">
        <HostField id="ssl-host" label="Host" value={host} onChange={setHost} placeholder="empresa.com" onEnter={() => run.mutate({ tool: "ssl-cert", host, port: Number(port) })} />
        <div className="grid gap-1.5">
          <Label htmlFor="ssl-port" className="text-xs">Puerto</Label>
          <Input id="ssl-port" type="number" min={1} max={65535} value={port} onChange={(e) => setPort(e.target.value)} className="font-mono text-sm" />
        </div>
      </div>

      {run.isPending && <Skeleton className="h-24 w-full" />}
      {r && (
        <>
          {r.error && <UnavailableHint hint={r.error} />}
          <KeyValue
            items={[
              { k: "Sujeto", v: r.subject, mono: true },
              { k: "Emisor", v: r.issuer, mono: true },
              { k: "Válido desde", v: r.validFrom, mono: true },
              { k: "Válido hasta", v: r.validTo, mono: true },
              {
                k: "Días restantes",
                v: r.daysLeft !== undefined ? `${r.daysLeft} días` : undefined,
                tone: r.daysLeft === undefined ? "default" : r.daysLeft < 0 ? "bad" : r.daysLeft < 30 ? "warn" : "good",
              },
              { k: "Serie", v: r.serial, mono: true },
            ]}
          />
        </>
      )}
    </ToolPanel>
  );
}

// ==================== HTTP CHECK ====================

export function HttpCheckPanel() {
  const [url, setUrl] = useState("http://localhost:3000/");
  const run = useRunTool<HttpCheckResult>();
  const r = run.data?.result;

  return (
    <ToolPanel
      title="HTTP Check"
      description="Disponibilidad de una URL: estado, redirecciones, cabeceras y tiempo total."
      icon={<Globe className="size-5" aria-hidden="true" />}
      onRun={() => run.mutate({ tool: "http-check", url })}
      pending={run.isPending}
      canRun={/^https?:\/\/.+/i.test(url.trim())}
    >
      <HostField
        id="http-url" label="URL" value={url} onChange={setUrl}
        placeholder="https://app.empresa.com" hint="Debe iniciar con http:// o https://"
        onEnter={() => run.mutate({ tool: "http-check", url })}
      />

      {run.isPending && <Skeleton className="h-24 w-full" />}
      {r && (
        <>
          {r.error && <UnavailableHint hint={r.error} />}
          {r.status > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <Badge className={cn("font-mono", r.ok ? "bg-nx-success/15 text-nx-success hover:bg-nx-success/15" : "bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-300")}>
                {r.status} {r.statusText}
              </Badge>
              <Badge variant="outline" className="font-mono tabular-nums">{r.totalMs} ms</Badge>
              {r.redirects.length > 0 && (
                <span className="flex flex-wrap items-center gap-1 text-[11px] text-muted-foreground">
                  {r.redirects.map((red, i) => (
                    <span key={i} className="flex items-center gap-1">
                      <span className="max-w-48 truncate font-mono">{red.url.replace(/^https?:\/\//, "")}</span>
                      <ArrowRight className="size-3" aria-hidden="true" />
                      <Badge variant="secondary" className="font-mono text-[10px]">{red.status}</Badge>
                    </span>
                  ))}
                  <span className="max-w-48 truncate font-mono">{r.finalUrl.replace(/^https?:\/\//, "")}</span>
                </span>
              )}
            </div>
          )}
          <KeyValue
            items={Object.entries(r.headers).map(([k, v]) => ({ k, v, mono: true }))}
          />
        </>
      )}
    </ToolPanel>
  );
}

// ==================== INTERFACES ====================

export function InterfacesPanel() {
  const run = useRunTool<InterfacesResult>();
  const r = run.data?.result;

  return (
    <ToolPanel
      title="Interfaces de red"
      description="Adaptadores, direcciones y puerta de enlace predeterminada del servidor."
      icon={<ShieldCheck className="size-5" aria-hidden="true" />}
      onRun={() => run.mutate({ tool: "interfaces" })}
      onReset={run.reset}
      pending={run.isPending}
      runLabel="Consultar"
    >
      {run.isPending && <Skeleton className="h-32 w-full" />}
      {r && (
        <>
          <KeyValue
            items={[
              { k: "Nombre del servidor", v: r.hostname, mono: true },
              { k: "Puerta de enlace", v: r.gateway, mono: true },
              { k: "Adaptadores", v: `${new Set(r.interfaces.map((i) => i.name)).size}` },
            ]}
          />
          <div className="max-h-96 overflow-y-auto rounded-lg border">
            <table className="w-full text-xs">
              <thead className="sticky top-0 bg-muted/95 backdrop-blur">
                <tr className="text-left text-muted-foreground">
                  <th className="px-3 py-2 font-medium">Interfaz</th>
                  <th className="px-3 py-2 font-medium">Dirección</th>
                  <th className="hidden px-3 py-2 font-medium sm:table-cell">Máscara</th>
                  <th className="hidden px-3 py-2 font-medium md:table-cell">MAC</th>
                  <th className="px-3 py-2 font-medium">Tipo</th>
                </tr>
              </thead>
              <tbody>
                {r.interfaces.map((i, idx) => (
                  <tr key={idx} className="border-t">
                    <td className="px-3 py-1.5 font-mono">{i.name}</td>
                    <td className="px-3 py-1.5 font-mono">{i.address}</td>
                    <td className="hidden px-3 py-1.5 font-mono text-muted-foreground sm:table-cell">{i.netmask ?? "—"}</td>
                    <td className="hidden px-3 py-1.5 font-mono text-muted-foreground md:table-cell">{i.mac && i.mac !== "00:00:00:00:00:00" ? i.mac : "—"}</td>
                    <td className="px-3 py-1.5 text-muted-foreground">
                      {i.internal ? "loopback" : i.family === "IPv4" ? "IPv4 físico" : "IPv6"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </ToolPanel>
  );
}
