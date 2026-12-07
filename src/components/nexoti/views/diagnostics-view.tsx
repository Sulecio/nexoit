"use client";
/**
 * Nexo TI — Vista Diagnósticos (v4.2.0 T205 · v4.4.3 T214)
 * Herramientas de red del departamento de TI al estilo OPNsense:
 *   · Velocidad   → SALIDA A INTERNET DEL SERVIDOR (principal: multi-proveedor
 *                   Cloudflare/Ookla/OVH/Hetzner/Leaseweb, bajada+subida+ping)
 *                   y debajo la ruta estación↔Nexo TI (LAN interna)
 *   · Herramientas → ping, traceroute, DNS, puertos, ARP, NDP, netstat,
 *                    whois, certificado SSL, HTTP, interfaces y captura
 *   · Escáner IP  → Advanced IP Scanner por lotes con puertos y fabricante
 * Acceso: solo personal TI (admin/agente). El API lo exige igualmente.
 */
import { Radar, Gauge, Wrench } from "lucide-react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { PageHeader } from "@/components/nexoti/page-parts";
// (v4.5.1, RF-129) ayuda contextual del módulo
import { ContextualHelp } from "@/components/nexoti/help/contextual-help";
import { useAuth } from "@/lib/nexoti/use-auth";
import {
  ArpPanel, CapturePanel, DnsPanel, HttpCheckPanel, InterfacesPanel, NetstatPanel,
  NdpPanel, PingPanel, PortProbePanel, SslCertPanel, TraceroutePanel, WhoisPanel,
} from "@/components/nexoti/diagnostics/basic-tools";
import { IpScannerPanel } from "@/components/nexoti/diagnostics/ip-scanner";
import { InternetTestPanel } from "@/components/nexoti/diagnostics/internet-test";
import { SpeedTestPanel } from "@/components/nexoti/diagnostics/speed-test";

export function DiagnosticsView() {
  const { session } = useAuth();

  // Gate de rol: la vista es del personal TI (el API también lo exige).
  // El solicitante navega por la consola sin este módulo.
  if (session?.role === "solicitante") {
    return (
      <div role="region" aria-label="Diagnósticos sin acceso">
        <PageHeader
          title="Diagnósticos"
          description="Herramientas de red del departamento de TI."
        />
        <p className="rounded-xl border bg-card p-6 text-sm text-muted-foreground">
          Este módulo está reservado al personal de TI. Si necesitas una evaluación
          de red, abre un ticket de soporte y el equipo la realizará por ti.
        </p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Diagnósticos de red"
        description="Mide la salida a Internet del servidor (velocidad del proveedor), la conexión de tu estación a la plataforma y ejecuta pruebas de red y descubrimiento de equipos."
        actions={<ContextualHelp modulo="diagnostics" />}
      />

      <Tabs defaultValue="speed" className="gap-4">
        <TabsList className="h-auto w-full flex-wrap gap-1 sm:w-auto">
          <TabsTrigger value="speed" className="gap-1.5">
            <Gauge className="size-4" aria-hidden="true" />
            Velocidad
          </TabsTrigger>
          <TabsTrigger value="tools" className="gap-1.5">
            <Wrench className="size-4" aria-hidden="true" />
            Herramientas
          </TabsTrigger>
          <TabsTrigger value="scanner" className="gap-1.5">
            <Radar className="size-4" aria-hidden="true" />
            Escáner IP
          </TabsTrigger>
        </TabsList>

        {/* ---------- Prueba de velocidad ---------- */}
        <TabsContent value="speed" className="mt-0 flex flex-col gap-4">
          {/* Principal: salida a Internet del servidor (velocidad del proveedor) */}
          <InternetTestPanel />
          {/* Secundaria: ruta estación ↔ servidor (red interna) */}
          <SpeedTestPanel />
          <p className="text-xs leading-relaxed text-muted-foreground">
            Las dos mediciones, de arriba abajo: la <span className="font-medium text-foreground">salida a Internet del
            servidor</span> es la velocidad del enlace contratado del proveedor del sitio (la usan el correo, las
            descargas y las actualizaciones de la plataforma) y se mide desde el propio servidor contra Cloudflare con
            respaldo en Ookla/speedtest, OVH o Hetzner; la <span className="font-medium text-foreground">ruta
            estación ↔ servidor</span> es la velocidad interna con la que tu equipo alcanza Nexo TI. Ninguna mide el
            enlace a Internet de tu propio equipo: para eso usa fast.com o speedtest.net en tu navegador.
          </p>
        </TabsContent>

        {/* ---------- Herramientas de red ---------- */}
        <TabsContent value="tools" className="mt-0 flex flex-col gap-6">
          <section aria-label="Conectividad">
            <h2 className="mb-3 text-sm font-semibold text-muted-foreground">Conectividad</h2>
            <div className="grid gap-4 xl:grid-cols-2">
              <PingPanel />
              <TraceroutePanel />
              <PortProbePanel />
              <HttpCheckPanel />
            </div>
          </section>

          <section aria-label="Resolución y certificados">
            <h2 className="mb-3 text-sm font-semibold text-muted-foreground">Resolución y certificados</h2>
            <div className="grid gap-4 xl:grid-cols-2">
              <DnsPanel />
              <WhoisPanel />
              <SslCertPanel />
            </div>
          </section>

          <section aria-label="Tablas locales del servidor">
            <h2 className="mb-3 text-sm font-semibold text-muted-foreground">Tablas locales del servidor</h2>
            <div className="grid gap-4 xl:grid-cols-2">
              <ArpPanel />
              <NdpPanel />
              <NetstatPanel />
              <InterfacesPanel />
            </div>
          </section>

          <section aria-label="Captura de paquetes">
            <h2 className="mb-3 text-sm font-semibold text-muted-foreground">Captura de paquetes</h2>
            <div className="grid gap-4 xl:grid-cols-2">
              <CapturePanel />
            </div>
          </section>
        </TabsContent>

        {/* ---------- Advanced IP Scanner ---------- */}
        <TabsContent value="scanner" className="mt-0 flex flex-col gap-4">
          <IpScannerPanel />
          <p className="text-xs text-muted-foreground">
            El escaneo se ejecuta desde el servidor de Nexo TI: descubre equipos en la red donde
            está desplegada la plataforma (la red del departamento de TI), no la del navegador.
            Requiere permisos de administrador; cada ejecución queda registrada en la bitácora
            de auditoría.
          </p>
        </TabsContent>
      </Tabs>
    </div>
  );
}
