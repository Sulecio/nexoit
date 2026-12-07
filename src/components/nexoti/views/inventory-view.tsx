"use client";
// Nexo TI — vista Inventario (v5.1, T5117+T5118 · RF-194/196/198/199):
// inventario vivo con tres pestañas — Panel (cobertura y actividad, todo el
// personal TI), Cola de fusión (revisión de duplicados, acciones de admin) y
// Agentes (administración y guía de instalación, admin). Sigue el patrón de
// pestañas controladas de admin-view/suppliers-view para permitir saltos
// internos (el KPI de duplicados del panel abre la cola).
import { useState } from "react";
import { Bot, Gauge, GitMerge } from "lucide-react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { PageHeader } from "@/components/nexoti/page-parts";
import { useAuth } from "@/lib/nexoti/use-auth";
import { InventoryDashboardTab } from "@/components/nexoti/inventory/inventory-dashboard";
import { FusionQueueTab } from "@/components/nexoti/inventory/fusion-queue";
import { AgentsAdminTab } from "@/components/nexoti/inventory/agents-admin";

export function InventoryView() {
  // Tab controlado: el KPI «Duplicados pendientes» del panel salta a la cola.
  const [tab, setTab] = useState("panel");
  const { session } = useAuth();
  // La gestión de fusiones y agentes exige administrador (la API lo valida;
  // esto solo ajusta la UI para explicarlo en lugar de mostrar errores).
  const isAdmin = session?.role === "admin" || session?.isRoot === true;

  return (
    <>
      <PageHeader
        title="Inventario"
        description="Descubrimiento con agentes, revisión de duplicados y cobertura del inventario tecnológico."
      />
      <Tabs value={tab} onValueChange={setTab} className="space-y-4">
        <TabsList className="h-auto w-full flex-wrap gap-1 sm:w-auto">
          <TabsTrigger value="panel" className="gap-1.5">
            <Gauge className="h-4 w-4" aria-hidden="true" /> Panel
          </TabsTrigger>
          <TabsTrigger value="cola" className="gap-1.5">
            <GitMerge className="h-4 w-4" aria-hidden="true" /> Cola de fusión
          </TabsTrigger>
          <TabsTrigger value="agentes" className="gap-1.5">
            <Bot className="h-4 w-4" aria-hidden="true" /> Agentes
          </TabsTrigger>
        </TabsList>

        <TabsContent value="panel" className="mt-4">
          <InventoryDashboardTab onIrACola={() => setTab("cola")} colaActiva={tab === "cola"} />
        </TabsContent>
        <TabsContent value="cola" className="mt-4">
          <FusionQueueTab isAdmin={isAdmin} />
        </TabsContent>
        <TabsContent value="agentes" className="mt-4">
          <AgentsAdminTab isAdmin={isAdmin} />
        </TabsContent>
      </Tabs>
    </>
  );
}
