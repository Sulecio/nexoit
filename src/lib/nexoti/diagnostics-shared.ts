/**
 * Nexo TI — Diagnósticos de red: tipos y datos compartidos (v4.1.1, RF-77)
 *
 * Módulo SIN dependencias de Node (importable desde componentes cliente y
 * desde el motor servidor): formas de resultado de cada herramienta, mapa de
 * puertos→servicio y mini-DB de fabricantes por prefijo OUI para el escáner.
 * El motor que ejecuta las herramientas vive en `diagnostics.ts` (solo server).
 */

// ==================== Formas de resultado (JSON-serializables) ====================

export interface PingResult {
  host: string; resolvedIp?: string;
  transmitted: number; received: number; loss: number; // %
  times: number[]; // RTT por respuesta (ms)
  min?: number; avg?: number; max?: number; mdev?: number;
  raw: string; error?: string;
}

export interface TracerouteHop {
  hop: number; host?: string; ip?: string;
  times: Array<number | null>; // ms por sonda
}
export interface TracerouteResult { host: string; hops: TracerouteHop[]; raw: string; error?: string }

export interface DnsRecord { type: string; value: string; ttl?: number; priority?: number }
export interface DnsResult { name: string; records: DnsRecord[]; raw: string; error?: string }

export interface PortProbeItem { port: number; state: "open" | "closed" | "filtered"; service: string; latencyMs?: number }
export interface PortProbeResult { host: string; items: PortProbeItem[]; raw: string }

export interface ArpEntry { ip: string; mac: string; iface: string; state?: string }
export interface ArpResult { entries: ArpEntry[]; raw: string; source: string; hint?: string }
export interface NdpResult { entries: ArpEntry[]; raw: string; available: boolean; hint?: string }

export interface NetstatEntry { netid: string; state: string; recvq: string; sendq: string; local: string; peer: string; process?: string }
export interface NetstatResult { entries: NetstatEntry[]; raw: string; available: boolean; hint?: string }

export interface CapturePacket { ts: string; src: string; dst: string; proto: string; info: string }
export interface CaptureResult { available: boolean; hint?: string; packets: CapturePacket[]; raw: string }

export interface WhoisResult {
  domain: string; registrar?: string; created?: string; expires?: string; updated?: string;
  statuses: string[]; nameservers: string[]; raw: string; error?: string;
}

export interface SslCertResult {
  host: string; port: number;
  subject?: string; issuer?: string;
  validFrom?: string; validTo?: string; daysLeft?: number;
  serial?: string; fingerprint?: string;
  error?: string;
}

export interface HttpRedirect { url: string; status: number }
export interface HttpCheckResult {
  url: string; finalUrl: string; redirects: HttpRedirect[];
  status: number; statusText: string; ok: boolean; totalMs: number;
  headers: Record<string, string>; error?: string;
}

export interface InterfaceInfo {
  name: string; address: string; family: string;
  netmask?: string; mac?: string; internal: boolean; scopeid?: number;
}
export interface InterfacesResult { hostname: string; gateway?: string; interfaces: InterfaceInfo[] }

export interface ScanPort { port: number; service: string }
export interface ScanHostResult {
  ip: string; alive: boolean; hostname?: string; mac?: string; vendor?: string;
  latencyMs?: number; source: "ping" | "tcp" | "none"; ports?: ScanPort[];
}
export interface ScanChunkResult {
  total: number; offset: number; count: number; elapsedMs: number;
  hosts: ScanHostResult[];
}

// ==================== Puertos → servicio ====================

export const SERVICE_PORTS: Record<number, string> = {
  20: "FTP datos", 21: "FTP", 22: "SSH", 23: "Telnet", 25: "SMTP", 53: "DNS",
  67: "DHCP", 69: "TFTP", 80: "HTTP", 110: "POP3", 123: "NTP", 135: "MSRPC",
  137: "NetBIOS", 139: "NetBIOS-SSN", 143: "IMAP", 161: "SNMP", 389: "LDAP",
  443: "HTTPS", 445: "SMB", 465: "SMTPS", 514: "Syslog", 587: "SMTP envío",
  631: "IPP impresión", 636: "LDAPS", 993: "IMAPS", 995: "POP3S", 1080: "SOCKS",
  1433: "SQL Server", 1521: "Oracle DB", 1723: "PPTP VPN", 2049: "NFS",
  3000: "Node/Dev", 3306: "MySQL/MariaDB", 3389: "RDP", 5432: "PostgreSQL",
  5900: "VNC", 5985: "WinRM", 6379: "Redis", 8080: "HTTP alterno",
  8443: "HTTPS alterno", 9200: "Elasticsearch", 11211: "Memcached", 27017: "MongoDB",
};

/** Puertos que el escáner revisa en cada host vivo. */
export const SCAN_PORTS: number[] = [
  21, 22, 23, 25, 53, 80, 110, 139, 143, 443, 445, 587, 993, 995,
  1433, 3000, 3306, 3389, 5432, 5900, 6379, 8080, 8443, 9200, 27017,
];

/** Puertos usados como sonda de vida cuando el ping está bloqueado. */
export const LIVENESS_PORTS: number[] = [80, 443, 22, 3389, 445, 8080];

// ==================== Mini-DB de fabricantes OUI ====================
// Prefijo (3 primeros octetos) → fabricante. Cubre los equipos más comunes en
// redes corporativas; lo no listado se reporta como desconocido.

export const OUI_VENDORS: Record<string, string> = {
  "00:00:0C": "Cisco", "00:1B:0D": "Cisco", "58:97:1E": "Cisco", "70:6D:15": "Cisco",
  "00:50:56": "VMware", "00:0C:29": "VMware", "00:05:69": "VMware", "00:1C:14": "VMware",
  "08:00:27": "Oracle VirtualBox", "52:54:00": "KVM/QEMU", "00:15:5D": "Microsoft Hyper-V",
  "B8:27:EB": "Raspberry Pi", "DC:A6:32": "Raspberry Pi", "E4:5F:01": "Raspberry Pi",
  "00:14:22": "Dell", "F8:DB:88": "Dell", "3C:D9:2B": "HPE", "00:1F:29": "HP",
  "00:E0:4C": "Realtek", "00:02:B3": "Intel", "00:1B:21": "Intel", "A0:36:9F": "Intel",
  "00:1B:63": "Apple", "AC:DE:48": "Apple (privado)", "F0:18:98": "Apple", "3C:07:54": "Apple",
  "00:16:32": "Samsung", "8C:77:12": "Samsung Electronics",
  "50:C7:BF": "TP-Link", "14:CC:20": "TP-Link", "04:18:D6": "Ubiquiti", "24:A4:3C": "Ubiquiti",
  "48:8F:5A": "MikroTik", "D4:CA:6D": "MikroTik", "00:1B:A9": "Brother", "00:1B:25": "Epson",
  "00:1E:8F": "Canon", "54:EE:75": "Lenovo", "00:1B:FC": "ASUS",
  "00:18:82": "Huawei", "28:6C:07": "Xiaomi", "00:1A:A1": "QNOAP/servers",
};

/** Nombre de servicio para un puerto (o "puerto N"). */
export function serviceOf(port: number): string {
  return SERVICE_PORTS[port] ?? `puerto ${port}`;
}

/** Fabricante a partir de una MAC (prefijo OUI). */
export function vendorOf(mac?: string | null): string | undefined {
  if (!mac) return undefined;
  const clean = mac.toUpperCase();
  if (clean.startsWith("02:") || /^[0-9A-F]:[26AE]/.test(clean)) return "Asignada localmente";
  return OUI_VENDORS[clean.slice(0, 8)];
}
