// Nexo TI — API de diagnósticos de red (v4.1.1, RF-77) · POST /api/diagnostics
// Dispatch único con union discriminada zod por herramienta.
//   - Personal TI (admin/agente): ping, traceroute, dns, port, arp, ndp,
//     netstat, whois, ssl-cert, http-check, interfaces.
//   - Solo admin: scan (escáner de red) y capture (captura de paquetes).
// Seguridad: execFile sin shell (ver lib), hosts validados por regex, timeouts
// acotados y auditoría de cada ejecución en la bitácora.
import { NextRequest } from "next/server";
import { z } from "zod";
import { ok, bad, forbidden, serverError } from "@/lib/nexoti/server";
import { logAudit } from "@/lib/nexoti/audit";
import { getSessionFromRequest, isAdmin, unauthorized } from "@/lib/nexoti/auth";
import { runDiagnosticTool } from "@/lib/nexoti/diagnostics";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Host/IP: solo caracteres seguros (defensa en profundidad: execFile no usa
 *  shell). (v5.0.1, RS-24) DEBE empezar por alfanumérico: un «-» inicial se
 *  interpretaría como flag del binario (argument-injection en tcpdump et al.). */
const hostSchema = z
  .string()
  .trim()
  .min(1, "Indica un host o IP")
  .max(253)
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/, "Host no válido: usa un dominio o una IP (sin espacios ni símbolos, sin guion inicial)");

const toolSchema = z.discriminatedUnion("tool", [
  z.object({
    tool: z.literal("ping"),
    host: hostSchema,
    count: z.coerce.number().int().min(1).max(10).default(4),
  }),
  z.object({
    tool: z.literal("traceroute"),
    host: hostSchema,
    maxHops: z.coerce.number().int().min(1).max(30).default(20),
  }),
  z.object({
    tool: z.literal("dns"),
    name: hostSchema,
    type: z.enum(["A", "AAAA", "CNAME", "MX", "NS", "TXT", "SOA", "PTR"]).default("A"),
  }),
  z.object({
    tool: z.literal("port"),
    host: hostSchema,
    ports: z.array(z.coerce.number().int().min(1).max(65535)).max(24).default([22, 80, 443, 3389]),
  }),
  z.object({ tool: z.literal("arp") }),
  z.object({ tool: z.literal("ndp") }),
  z.object({ tool: z.literal("netstat") }),
  z.object({
    tool: z.literal("capture"),
    count: z.coerce.number().int().min(1).max(200).default(50),
    // (v5.0.1, RS-24) la expresión se pasa como ÚLTIMO argumento de tcpdump:
    // sin guion inicial ("-w pwn" escribiría archivos en el cwd del proceso).
    expression: z.string().max(120).regex(/^[a-zA-Z0-9][a-zA-Z0-9 .:\-]*$/, "Expresión de filtro no permitida").optional(),
  }),
  z.object({ tool: z.literal("whois"), domain: hostSchema }),
  z.object({
    tool: z.literal("ssl-cert"),
    host: hostSchema,
    port: z.coerce.number().int().min(1).max(65535).default(443),
  }),
  z.object({
    tool: z.literal("http-check"),
    url: z.string().trim().url("URL no válida").max(300)
      .refine((u) => u.startsWith("http://") || u.startsWith("https://"), "La URL debe iniciar con http:// o https://"),
  }),
  z.object({ tool: z.literal("interfaces") }),
  z.object({
    tool: z.literal("scan"),
    cidr: z.string().trim().min(7).max(50)
      .regex(/^[0-9.\/\-]+$/, "Red no válida: usa CIDR (192.168.1.0/24) o rango (192.168.1.1-192.168.1.254)"),
    offset: z.number().int().min(0).default(0),
    count: z.number().int().min(1).max(64),
    ping: z.boolean().default(true),
    ports: z.boolean().default(true),
  }),
]);

export async function POST(req: NextRequest) {
  try {
    const session = getSessionFromRequest(req);
    if (!session) return unauthorized();
    if (session.role === "solicitante") {
      return forbidden("Las herramientas de diagnóstico son exclusivas del personal de TI");
    }
    const parsed = toolSchema.safeParse(await req.json());
    if (!parsed.success) {
      return bad(parsed.error.issues[0]?.message ?? "Datos inválidos");
    }
    const body = parsed.data;
    // Herramientas sensibles (escaneo de red y captura de paquetes): solo admin
    if ((body.tool === "scan" || body.tool === "capture") && !isAdmin(session)) {
      return forbidden("El escáner de red y la captura de paquetes requieren rol de administrador");
    }
    const result = await runDiagnosticTool(body);
    const target =
      "host" in body ? body.host
      : "name" in body ? body.name
      : "domain" in body ? body.domain
      : "url" in body ? body.url
      : "cidr" in body ? `${body.cidr} (+${body.offset})`
      : "";
    logAudit({
      user: session.name,
      role: session.role,
      action: "diagnóstico",
      entity: `herramienta:${body.tool}`,
      entityId: target || "—",
      details: target ? `Destino: ${target}` : "Consulta local del servidor",
    });
    return ok({ tool: body.tool, result });
  } catch (e) {
    return serverError(e);
  }
}
