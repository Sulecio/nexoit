/**
 * Nexo TI — Motor de diagnósticos de red (v4.1.1, RF-77) · SOLO SERVIDOR
 *
 * Ejecuta las herramientas al estilo OPNsense desde el servidor donde corre
 * Nexo TI. Seguridad por diseño:
 *  - `execFile` con ARRAY de argumentos (nunca shell) → sin inyección posible.
 *  - Hosts/entrada validados por zod en la API (regex IP/hostname) antes de llegar aquí.
 *  - Timeouts y maxBuffer acotados en cada comando externo.
 *  - Degradación elegante: si un binario no existe (tcpdump/whois/mtr…), la
 *    herramienta responde `available:false` + sugerencia en lugar de romper.
 */
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { promises as dnsPromises } from "node:dns";
import net from "node:net";
import tls from "node:tls";
import fs from "node:fs/promises";
import { existsSync } from "node:fs";
import os from "node:os";
import type {
  ArpResult, CapturePacket, CaptureResult, DnsResult, HttpCheckResult, InterfacesResult,
  NetstatResult, NdpResult, PingResult, PortProbeResult, ScanChunkResult,
  ScanHostResult, SslCertResult, TracerouteResult, WhoisResult,
} from "./diagnostics-shared";
import { LIVENESS_PORTS, SCAN_PORTS, serviceOf, vendorOf } from "./diagnostics-shared";

const exec = promisify(execFile);

/** Ejecuta un binario con argumentos (sin shell) y límites duros. */
async function run(
  bin: string,
  args: string[],
  timeoutMs = 15_000,
): Promise<{ stdout: string; stderr: string; failed: boolean; code?: string }> {
  try {
    const { stdout, stderr } = await exec(bin, args, {
      timeout: timeoutMs,
      maxBuffer: 512 * 1024,
      windowsHide: true,
    });
    return { stdout: stdout.toString(), stderr: stderr.toString(), failed: false };
  } catch (e) {
    const err = e as { killed?: boolean; code?: string | number; stdout?: string; stderr?: string; message: string };
    return {
      stdout: (err.stdout ?? "").toString(),
      stderr: (err.stderr ?? err.message).toString(),
      failed: true,
      code: err.code !== undefined ? String(err.code) : err.killed ? "ETIMEDOUT" : undefined,
    };
  }
}

/** Pool de concurrencia simple para el escáner. */
async function pool<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = [];
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const idx = next++;
      results[idx] = await fn(items[idx]!);
    }
  });
  await Promise.all(workers);
  return results;
}

function withTimeout<T>(p: Promise<T>, ms: number, fallback: T): Promise<T> {
  return Promise.race([p, new Promise<T>((resolve) => setTimeout(() => resolve(fallback), ms))]);
}

// ==================== PING ====================

export async function toolPing(host: string, count = 4): Promise<PingResult> {
  const r = await run("ping", ["-c", String(count), "-W", "2", host], count * 3_000 + 6_000);
  const raw = (r.stdout + (r.stderr ? `\n${r.stderr}` : "")).trim();
  const result: PingResult = {
    host, transmitted: count, received: 0, loss: 100, times: [], raw,
  };
  const resolved = raw.match(/from ([\d.]+)[ :]/);
  if (resolved) result.resolvedIp = resolved[1];
  const times = [...raw.matchAll(/time=([\d.]+)\s*ms/g)].map((m) => Number(m[1]));
  result.times = times;
  result.received = times.length;
  result.loss = count > 0 ? Math.round(((count - times.length) / count) * 1000) / 10 : 100;
  const stats = raw.match(/(\d+) packets transmitted, (\d+) received/);
  if (stats) {
    result.transmitted = Number(stats[1]);
    result.received = Number(stats[2]);
    const lost = result.transmitted - result.received;
    result.loss = result.transmitted > 0
      ? Math.round((lost / result.transmitted) * 1000) / 10
      : 100;
  }
  const rtt = raw.match(/= ([\d.]+)\/([\d.]+)\/([\d.]+)\/([\d.]+)/);
  if (rtt) {
    result.min = Number(rtt[1]);
    result.avg = Number(rtt[2]);
    result.max = Number(rtt[3]);
    result.mdev = Number(rtt[4]);
  }
  if (r.failed && !stats && times.length === 0) {
    result.error = r.code === "ENOENT"
      ? "El comando ping no está disponible en este servidor."
      : /not permitted|operation not permitted/i.test(r.stderr)
        ? "El servidor no tiene permiso para enviar pings (ICMP). El escáner de red usa sondas TCP como alternativa."
        : `No se pudo hacer ping a ${host}.`;
  }
  return result;
}

// ==================== TRACEROUTE ====================

export async function toolTraceroute(host: string, maxHops = 20): Promise<TracerouteResult> {
  const r = await run("traceroute", ["-m", String(maxHops), "-w", "2", "-q", "1", host], maxHops * 3_000 + 10_000);
  const raw = (r.stdout + (r.stderr ? `\n${r.stderr}` : "")).trim();
  const result: TracerouteResult = { host, hops: [], raw };
  for (const line of r.stdout.split("\n")) {
    const m = line.trim().match(/^(\d+)\s+(?:(\S+)\s+\(([^)]+)\)|\*)\s*(.*)$/);
    if (!m) continue;
    const hop: TracerouteResult["hops"][number] = {
      hop: Number(m[1]),
      host: m[2] === undefined ? undefined : m[2],
      ip: m[3],
      times: m[4] ? [...m[4].matchAll(/([\d.]+)\s*ms/g)].map((x) => Number(x[1])) : [null],
    };
    result.hops.push(hop);
  }
  if (result.hops.length === 0) {
    result.error = r.code === "ENOENT"
      ? "traceroute no está instalado en este servidor (apt install traceroute)."
      : `No se pudo trazar la ruta a ${host}.`;
  }
  return result;
}

// ==================== DNS LOOKUP ====================

export async function toolDns(name: string, type: string): Promise<DnsResult> {
  const resolver = new dnsPromises.Resolver({ timeout: 4_000 });
  const records: DnsResult["records"] = [];
  const rawLines: string[] = [`Consulta ${type} para ${name}`];
  try {
    switch (type) {
      case "A": {
        const r = await resolver.resolve4(name);
        r.forEach((v) => records.push({ type, value: v }));
        break;
      }
      case "AAAA": {
        const r = await resolver.resolve6(name);
        r.forEach((v) => records.push({ type, value: v }));
        break;
      }
      case "CNAME": {
        const r = await resolver.resolveCname(name);
        r.forEach((v) => records.push({ type, value: v }));
        break;
      }
      case "MX": {
        const r = await resolver.resolveMx(name);
        r.sort((a, b) => a.priority - b.priority)
          .forEach((v) => records.push({ type, value: v.exchange, priority: v.priority }));
        break;
      }
      case "NS": {
        const r = await resolver.resolveNs(name);
        r.forEach((v) => records.push({ type, value: v }));
        break;
      }
      case "TXT": {
        const r = await resolver.resolveTxt(name);
        r.forEach((chunks) => records.push({ type, value: chunks.join("") }));
        break;
      }
      case "SOA": {
        const s = await resolver.resolveSoa(name);
        records.push({
          type, value: `${s.nsname} ${s.hostmaster} serial:${s.serial} refresh:${s.refresh} retry:${s.retry} expire:${s.expire} min:${s.minttl}`,
        });
        break;
      }
      case "PTR": {
        const r = await dnsPromises.reverse(name);
        r.forEach((v) => records.push({ type, value: v }));
        break;
      }
    }
    if (type === "A") {
      const cname = await withTimeout(resolver.resolveCname(name).catch(() => [] as string[]), 2_000, [] as string[]);
      cname.forEach((v) => records.push({ type: "CNAME", value: v }));
    }
  } catch (e) {
    const err = e as { code?: string; message?: string };
    const msg = err.code === "ENOTFOUND" || err.code === "ENODATA"
      ? `No hay registros ${type} para ${name}.`
      : err.code === "ETIMEOUT"
        ? "El servidor DNS no respondió a tiempo."
        : `Consulta fallida: ${err.code ?? err.message ?? "error"}`;
    return { name, records, raw: msg, error: msg };
  }
  records.forEach((r) => rawLines.push(`${r.type}\t${r.priority !== undefined ? `${r.priority} ` : ""}${r.value}`));
  if (records.length === 0) rawLines.push("(sin resultados)");
  return { name, records, raw: rawLines.join("\n") };
}

// ==================== PORT PROBE ====================

function probeTcp(host: string, port: number, timeoutMs = 1_200): Promise<{ state: "open" | "closed" | "filtered"; latencyMs?: number }> {
  return new Promise((resolve) => {
    const started = performance.now();
    const socket = new net.Socket();
    const done = (state: "open" | "closed" | "filtered") => {
      socket.destroy();
      resolve({ state, latencyMs: state === "open" ? Math.round(performance.now() - started) : undefined });
    };
    socket.setTimeout(timeoutMs, () => done("filtered"));
    socket.once("connect", () => done("open"));
    socket.once("error", (err: NodeJS.ErrnoException) => {
      done(err.code === "ECONNREFUSED" ? "closed" : "filtered");
    });
    socket.connect(port, host);
  });
}

export async function toolPortProbe(host: string, ports: number[]): Promise<PortProbeResult> {
  const items = await pool(ports, 12, async (port) => {
    const r = await probeTcp(host, port);
    return { port, ...r, service: serviceOf(port) };
  });
  return {
    host, items: items.sort((a, b) => a.port - b.port),
    raw: items.map((i) => `${host}\t${i.port}/tcp\t${i.state === "open" ? "abierta" : i.state === "closed" ? "cerrada" : "filtrada"}\t${i.service}${i.latencyMs !== undefined ? `\t${i.latencyMs} ms` : ""}`).join("\n"),
  };
}

// ==================== ARP TABLE ====================

function parseIpNeigh(out: string): ArpResult["entries"] {
  const entries: ArpResult["entries"] = [];
  for (const line of out.split("\n")) {
    const m = line.trim().match(/^([\d.]+|[:0-9a-fA-F]+) dev (\S+).*?lladdr ([0-9a-fA-F:]{17}).*?(REACHABLE|STALE|DELAY|PROBE|FAILED|INCOMPLETE|PERMANENT)?/);
    if (m && m[3] !== "00:00:00:00:00:00") {
      entries.push({ ip: m[1]!, mac: m[3]!, iface: m[2]!, state: m[4] });
    }
  }
  return entries;
}

export async function toolArp(): Promise<ArpResult> {
  // Fuente primaria en Linux: /proc/net/arp (IPv4, sin dependencias)
  try {
    const raw = await fs.readFile("/proc/net/arp", "utf8");
    const entries: ArpResult["entries"] = [];
    const lines = raw.trim().split("\n").slice(1);
    for (const line of lines) {
      const parts = line.trim().split(/\s+/);
      const [ip, , flags, mac, , iface] = parts;
      if (ip && mac && mac !== "00:00:00:00:00:00" && flags !== "0x0") {
        entries.push({ ip, mac, iface: iface ?? "—", state: flags === "0x2" ? "REACHABLE" : undefined });
      }
    }
    return { entries, raw, source: "/proc/net/arp", hint: withDockerHint(undefined) };
  } catch {
    // Respaldo: `ip neigh`
  }
  const r = await run("ip", ["neigh", "show"]);
  const entries = parseIpNeigh(r.stdout);
  return {
    entries, raw: r.stdout.trim(),
    source: "ip neigh",
    hint: withDockerHint(undefined),
  };
}

// ==================== Contexto de contenedor (v4.4.2, RF-96) ====================

/**
 * Sufijo de contexto cuando el diagnóstico corre DENTRO de un contenedor
 * Docker (marcador /.dockerenv). El contenedor tiene su PROPIO namespace de
 * red: la tabla ARP/NDP, los sockets y las capturas reflejan la red del
 * bridge de Docker (p. ej. eth0 172.x), NO la LAN real del servidor. Con la
 * variante de red host (docker-compose.host-net.yml) o ejecutando las
 * herramientas en el anfitrión se ve la red física.
 */
function dockerNetworkHint(): string | null {
  try {
    if (!existsSync("/.dockerenv")) return null;
  } catch {
    return null;
  }
  return (
    "Estás viendo la red INTERNA del contenedor Docker (su propio namespace: puente " +
    "172.x, loopback…), no la LAN física del servidor. Para ver la red real: usa la " +
    "variante de red host (docker-compose.host-net.yml) o ejecuta estas herramientas " +
    "directamente en el servidor anfitrión."
  );
}

/** Anexa el hint de contenedor a un hint existente (o crea uno). */
function withDockerHint(hint?: string): string | undefined {
  const docker = dockerNetworkHint();
  if (!docker) return hint;
  return hint ? `${hint} · ${docker}` : docker;
}

// ==================== NDP TABLE (vecinos IPv6) ====================

export async function toolNdp(): Promise<NdpResult> {
  const r = await run("ip", ["-6", "neigh", "show"]);
  if (r.code === "ENOENT") {
    return {
      entries: [], raw: "", available: false,
      hint: "El comando ip (iproute2) no está disponible en este servidor.",
    };
  }
  const entries = parseIpNeigh(r.stdout);
  return {
    entries, raw: r.stdout.trim(), available: true,
    ...(entries.length === 0 && r.stdout.trim() === ""
      ? { hint: withDockerHint("Sin vecinos IPv6 conocidos todavía (la tabla NDP se llena con tráfico reciente).") }
      : { hint: withDockerHint(undefined) }),
  };
}

// ==================== NETSTAT (ss) ====================

export async function toolNetstat(): Promise<NetstatResult> {
  let r = await run("ss", ["-tulpen"]);
  if (r.code === "ENOENT") {
    return {
      entries: [], raw: "", available: false,
      hint: "El comando ss (iproute2) no está disponible en este servidor.",
    };
  }
  let header = "ss -tulpen";
  if (r.failed) {
    // Sin privilegios los procesos no se ven: reintento sin -e/-p
    r = await run("ss", ["-tulpn"]);
    header = "ss -tulpn (sin detalles de proceso: requiere privilegios)";
  }
  const entries: NetstatResult["entries"] = [];
  const lines = r.stdout.trim().split("\n");
  for (const line of lines.slice(1)) {
    const m = line.trim().match(/^(\S+)\s+(\S+)\s+(\S+)\s+(\S+)\s+(\S+)\s+(\S+)\s*(.*)$/);
    if (m) {
      entries.push({ netid: m[1]!, state: m[2]!, recvq: m[3]!, sendq: m[4]!, local: m[5]!, peer: m[6]!, process: m[7] || undefined });
    }
  }
  return { entries, raw: `${header}\n${r.stdout.trim()}`, available: true, hint: withDockerHint(undefined) };
}

// ==================== PACKET CAPTURE (tcpdump) ====================

export async function toolCapture(count = 50, expression?: string): Promise<CaptureResult> {
  // (v5.0.1, RS-24) Defensa en profundidad contra argument-injection: la
  // expresión se pasa como ÚLTIMO argumento de tcpdump, así que un valor que
  // empiece con "-" se interpretaría como flag (-w escribiría archivos, -r
  // leería un pcap…). La ruta ya lo rechaza por zod; aquí se vuelve a exigir
  // por si algún caller futuro se salta la validación de la API.
  if (expression && expression.trim().startsWith("-")) {
    throw new Error("Expresión de captura no válida: no puede iniciar con «-»");
  }
  const args = ["-i", "any", "-nn", "-tttt", "-q", "-c", String(count)];
  if (expression?.trim()) args.push(expression.trim());
  const r = await run("tcpdump", args, Math.min(count * 2_000 + 15_000, 60_000));
  if (r.code === "ENOENT") {
    return {
      available: false, packets: [], raw: "",
      hint: "tcpdump no está instalado en este servidor (Debian/Ubuntu: apt install tcpdump · contenedor Docker: incluido desde v4.4.2).",
    };
  }
  if (r.failed && r.stdout.trim() === "") {
    return {
      available: false, packets: [], raw: r.stderr.trim(),
      hint: "tcpdump falló (normalmente por permisos: capturar paquetes requiere privilegios de administrador).",
    };
  }
  const packets: CapturePacket[] = [];
  for (const line of r.stdout.split("\n")) {
    const m = line.trim().match(/^([\d-]+ [\d:.]+)\s+(?:IP6?|ARP)\s+(\S+?)\s?>\s+(\S+?):?\s*(.*)$/);
    if (m) {
      packets.push({ ts: m[1]!, src: m[2]!, dst: m[3]!, proto: line.includes("IP6") ? "IPv6" : "IPv4", info: m[4] ?? "" });
    } else if (line.trim()) {
      packets.push({ ts: "", src: "", dst: "", proto: "", info: line.trim() });
    }
  }
  return { available: true, packets: packets.slice(0, count), raw: r.stdout.trim(), hint: withDockerHint(undefined) };
}

// ==================== WHOIS (RDAP sobre HTTPS) ====================

export async function toolWhois(domain: string): Promise<WhoisResult> {
  const result: WhoisResult = { domain, statuses: [], nameservers: [], raw: "" };
  // rdap.org redirige al servidor RDAP del TLD; respaldo directo para .com/.net
  const endpoints = [`https://rdap.org/domain/${encodeURIComponent(domain)}`];
  const tld = domain.split(".").pop()?.toLowerCase();
  if (tld === "com" || tld === "net") {
    endpoints.push(`https://rdap.verisign.com/${tld}/v1/domain/${encodeURIComponent(domain)}`);
  }
  let lastError = "";
  for (const endpoint of endpoints) {
  try {
    const res = await fetch(endpoint, {
      headers: { Accept: "application/rdap+json", "User-Agent": "NexoTI-Diagnostics/4.1" },
      signal: AbortSignal.timeout(9_000),
    });
    if (res.status === 404) {
      result.error = `El dominio ${domain} no se encontró en RDAP (¿existe? ¿es un TLD con soporte?).`;
      return result;
    }
    if (!res.ok) {
      lastError = `RDAP respondió ${res.status} ${res.statusText}.`;
      continue;
    }
    const j = (await res.json()) as {
      status?: string[]; events?: { eventAction: string; eventDate: string }[];
      entities?: { roles?: string[]; vcardArray?: unknown[] }[]; nameservers?: { ldhName: string }[];
    };
    result.statuses = j.status ?? [];
    for (const ev of j.events ?? []) {
      if (ev.eventAction === "registration") result.created = ev.eventDate.slice(0, 10);
      if (ev.eventAction === "expiration") result.expires = ev.eventDate.slice(0, 10);
      if (ev.eventAction === "last changed") result.updated = ev.eventDate.slice(0, 10);
    }
    result.nameservers = (j.nameservers ?? []).map((n) => n.ldhName.toLowerCase());
    const reg = (j.entities ?? []).find((e) => e.roles?.includes("registrar"));
    const fn = (reg?.vcardArray?.[1] as Array<[string, unknown, string, string]> | undefined)?.find(([k]) => k === "fn");
    if (fn) result.registrar = fn[3];
    const rawLines = [
      `Dominio:    ${domain}`,
      result.registrar ? `Registrador: ${result.registrar}` : "",
      result.created ? `Creado:     ${result.created}` : "",
      result.updated ? `Actualizado:${result.updated}` : "",
      result.expires ? `Expira:     ${result.expires}` : "",
      `Estado:     ${result.statuses.join(", ") || "—"}`,
      `NS:         ${result.nameservers.join(", ") || "—"}`,
      "Fuente: RDAP (RFC 7480)",
    ];
    result.raw = rawLines.filter(Boolean).join("\n");
    return result;
  } catch (e) {
    const err = e as Error;
    lastError = `No se pudo consultar RDAP (¿hay salida a internet desde el servidor?): ${err.name}`;
  }
  }
  result.error = lastError || "No se pudo consultar RDAP.";
  result.raw = "";
  return result;
}

// ==================== SSL CERT ====================

export async function toolSslCert(host: string, port = 443): Promise<SslCertResult> {
  return new Promise((resolve) => {
    const result: SslCertResult = { host, port };
    const socket = tls.connect(
      { host, port, servername: host, rejectUnauthorized: false, timeout: 6_000 },
      () => {
        try {
          const cert = socket.getPeerCertificate();
          if (cert && cert.subject) {
            result.subject = Object.entries(cert.subject as unknown as Record<string, string>)
              .map(([k, v]) => `${k}=${v}`).join(", ");
            result.issuer = Object.entries(cert.issuer as unknown as Record<string, string>)
              .map(([k, v]) => `${k}=${v}`).join(", ");
            result.validFrom = cert.valid_from;
            result.validTo = cert.valid_to;
            result.serial = cert.serialNumber;
            result.fingerprint = cert.fingerprint256 ?? cert.fingerprint;
            const to = new Date(cert.valid_to ?? "").getTime();
            if (!Number.isNaN(to)) {
              result.daysLeft = Math.round((to - Date.now()) / 86_400_000);
            }
          }
        } catch {
          result.error = "No se pudo leer el certificado del servidor.";
        }
        socket.destroy();
        resolve(result);
      },
    );
    socket.once("timeout", () => {
      socket.destroy();
      result.error = `Tiempo de espera agotado conectando a ${host}:${port}.`;
      resolve(result);
    });
    socket.once("error", (err: NodeJS.ErrnoException) => {
      result.error = err.code === "ECONNREFUSED"
        ? `Conexión rechazada en ${host}:${port}.`
        : `No se pudo conectar: ${err.message}`;
      resolve(result);
    });
  });
}

// ==================== HTTP CHECK ====================

export async function toolHttpCheck(url: string): Promise<HttpCheckResult> {
  const started = performance.now();
  const result: HttpCheckResult = {
    url, finalUrl: url, redirects: [], status: 0, statusText: "", ok: false,
    totalMs: 0, headers: {},
  };
  let current = url;
  try {
    for (let hop = 0; hop < 7; hop++) {
      const res = await fetch(current, {
        redirect: "manual",
        signal: AbortSignal.timeout(10_000),
        headers: { "User-Agent": "NexoTI-Diagnostics/4.1" },
      });
      if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
        const next = new URL(res.headers.get("location")!, current).toString();
        result.redirects.push({ url: current, status: res.status });
        current = next;
        continue;
      }
      result.status = res.status;
      result.statusText = res.statusText;
      result.ok = res.ok;
      result.finalUrl = current;
      const interesting = ["content-type", "content-length", "server", "cache-control", "x-powered-by", "last-modified", "location", "strict-transport-security", "content-encoding"];
      for (const h of interesting) {
        const v = res.headers.get(h);
        if (v) result.headers[h] = v;
      }
      break;
    }
  } catch (e) {
    const err = e as Error;
    result.error = err.name === "TimeoutError" || err.name === "AbortError"
      ? "Tiempo de espera agotado (10 s)."
      : `No se pudo consultar la URL: ${err.message}`;
  }
  result.totalMs = Math.round(performance.now() - started);
  return result;
}

// ==================== INTERFACES ====================

export async function toolInterfaces(): Promise<InterfacesResult> {
  const raw = os.networkInterfaces();
  const interfaces: InterfacesResult["interfaces"] = [];
  for (const [name, addrs] of Object.entries(raw)) {
    for (const a of addrs ?? []) {
      interfaces.push({
        name, address: a.address, family: a.family,
        netmask: a.netmask, mac: a.mac, internal: a.internal,
        ...(a.scopeid !== undefined ? { scopeid: a.scopeid } : {}),
      });
    }
  }
  let gateway: string | undefined;
  const r = await run("ip", ["route", "show", "default"]);
  const gm = r.stdout.match(/default via ([\d.]+)/);
  if (gm) gateway = gm[1];
  return { hostname: os.hostname(), gateway, interfaces };
}

// ==================== IP SCANNER (por lotes) ====================

function ipToLong(ip: string): number {
  const parts = ip.split(".").map(Number);
  if (parts.length !== 4 || parts.some((p) => Number.isNaN(p) || p < 0 || p > 255)) {
    throw new Error(`IPv4 no válida: ${ip}`);
  }
  return ((parts[0]! << 24) | (parts[1]! << 16) | (parts[2]! << 8) | parts[3]!) >>> 0;
}
function longToIp(n: number): string {
  return `${(n >>> 24) & 255}.${(n >>> 16) & 255}.${(n >>> 8) & 255}.${n & 255}`;
}

/** Parsea CIDR (192.168.1.0/24), rango (a-b) o IP única → lista de hosts (≤512). */
export function parseScanTargets(input: string): string[] {
  const s = input.trim();
  if (s.includes("/")) {
    const [ip, bitsStr] = s.split("/");
    const bits = Number(bitsStr);
    if (!Number.isInteger(bits) || bits < 0 || bits > 32) throw new Error("Máscara de red no válida (0-32).");
    const base = ipToLong(ip!);
    const size = 2 ** (32 - bits);
    if (size > 514) throw new Error("La red excede el límite de 512 hosts por escaneo.");
    const start = bits >= 31 ? base : base + 1;
    const end = bits >= 31 ? base + size - 1 : base + size - 2;
    const hosts: string[] = [];
    for (let n = start; n <= end && hosts.length < 512; n++) hosts.push(longToIp(n));
    if (hosts.length === 0) throw new Error("La red no contiene hosts utilizables.");
    return hosts;
  }
  if (s.includes("-")) {
    const [a, b] = s.split("-");
    const start = ipToLong(a!.trim());
    const end = ipToLong(b!.trim());
    if (end < start) throw new Error("El rango es inverso (inicio > fin).");
    if (end - start + 1 > 512) throw new Error("El rango excede el límite de 512 hosts por escaneo.");
    const hosts: string[] = [];
    for (let n = start; n <= end; n++) hosts.push(longToIp(n));
    return hosts;
  }
  return [longToIp(ipToLong(s))]; // valida formato
}

/** Descubre un solo host: ping rápido → sonda TCP → nada. */
async function discoverHost(ip: string, usePing: boolean): Promise<ScanHostResult> {
  const base: ScanHostResult = { ip, alive: false, source: "none" };
  if (usePing) {
    const r = await run("ping", ["-c", "1", "-W", "1", ip], 2_500);
    const t = r.stdout.match(/time=([\d.]+)\s*ms/);
    if (t) {
      return { ...base, alive: true, source: "ping", latencyMs: Number(t[1]) };
    }
  }
  // Sonda TCP: si cualquier puerto común responde (aunque sea rechazando activamente),
  // hay un host detrás de la IP.
  const probe = await Promise.any(
    LIVENESS_PORTS.map(async (p) => {
      const r = await probeTcp(ip, p, 700);
      if (r.state !== "filtered") return r;
      throw new Error("filtered");
    }),
  ).catch(() => null);
  if (probe) {
    return { ...base, alive: true, source: "tcp", latencyMs: probe.latencyMs };
  }
  return base;
}

export async function toolScanChunk(
  cidr: string,
  offset: number,
  count: number,
  opts: { ping: boolean; ports: boolean },
): Promise<ScanChunkResult> {
  const started = performance.now();
  const all = parseScanTargets(cidr);
  const slice = all.slice(offset, offset + count);
  let hosts = await pool(slice, 24, (ip) => discoverHost(ip, opts.ping));

  // Enriquecimiento solo para hosts vivos: DNS inverso + puertos
  const alive = hosts.filter((h) => h.alive);
  if (alive.length > 0) {
    await pool(alive, 16, async (h) => {
      h.hostname = await withTimeout(
        dnsPromises.reverse(h.ip).then((names) => names[0]).catch(() => undefined),
        1_200, undefined,
      );
      if (opts.ports) {
        const open: number[] = [];
        await pool(SCAN_PORTS, 10, async (port) => {
          const r = await probeTcp(h.ip, port, 600);
          if (r.state === "open") open.push(port);
        });
        h.ports = open.sort((a, b) => a - b).map((port) => ({ port, service: serviceOf(port) }));
      }
    });
    // MAC + fabricante desde la tabla ARP (se puebla con los pings/sondas)
    const arp = await toolArp();
    const macByIp = new Map(arp.entries.map((e) => [e.ip, e.mac]));
    for (const h of hosts) {
      h.mac = macByIp.get(h.ip);
      h.vendor = vendorOf(h.mac);
    }
  }
  hosts = hosts.sort((a, b) => ipToLong(a.ip) - ipToLong(b.ip));
  return {
    total: all.length, offset, count: slice.length,
    elapsedMs: Math.round(performance.now() - started),
    hosts,
  };
}

// ==================== DISPATCH ====================

export type DiagnosticRequest =
  | { tool: "ping"; host: string; count?: number }
  | { tool: "traceroute"; host: string; maxHops?: number }
  | { tool: "dns"; name: string; type?: string }
  | { tool: "port"; host: string; ports?: number[] }
  | { tool: "arp" }
  | { tool: "ndp" }
  | { tool: "netstat" }
  | { tool: "capture"; count?: number; expression?: string }
  | { tool: "whois"; domain: string }
  | { tool: "ssl-cert"; host: string; port?: number }
  | { tool: "http-check"; url: string }
  | { tool: "interfaces" }
  | { tool: "scan"; cidr: string; offset?: number; count: number; ping?: boolean; ports?: boolean };

/** Ejecuta la herramienta pedida (la API ya validó y autorizó la entrada). */
export async function runDiagnosticTool(req: DiagnosticRequest): Promise<unknown> {
  switch (req.tool) {
    case "ping": return toolPing(req.host, req.count);
    case "traceroute": return toolTraceroute(req.host, req.maxHops);
    case "dns": return toolDns(req.name, req.type ?? "A");
    case "port": return toolPortProbe(req.host, req.ports ?? [22, 80, 443, 3389]);
    case "arp": return toolArp();
    case "ndp": return toolNdp();
    case "netstat": return toolNetstat();
    case "capture": return toolCapture(req.count, req.expression);
    case "whois": return toolWhois(req.domain);
    case "ssl-cert": return toolSslCert(req.host, req.port);
    case "http-check": return toolHttpCheck(req.url);
    case "interfaces": return toolInterfaces();
    case "scan": return toolScanChunk(req.cidr, req.offset ?? 0, req.count, { ping: req.ping ?? true, ports: req.ports ?? true });
  }
}
