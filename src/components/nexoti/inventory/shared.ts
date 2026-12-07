// Nexo TI — tipos y utilidades compartidas de la vista Inventario (v5.1, RF-194..199)
// Módulo neutro (sin JSX) que consumen las piezas de src/components/nexoti/inventory/:
// contratos de las APIs de fusión/agentes tal como las serializa el backend,
// etiquetas legibles de las reglas de fusión y metadatos de plataformas.
import { Command, HelpCircle, Monitor, Terminal, type LucideIcon } from "lucide-react";
import type { AgentRegistry, InventoryDashboard } from "@/lib/nexoti/types";

// ---- Contratos de las APIs (fuente de verdad: src/app/api/inventory/*, /api/agents) ----

/** Activo implicado en una fusión (select de identidad de /api/inventory/merges). */
export interface MergeAsset {
  id: string; code: string; type: string;
  brand?: string | null; model?: string | null;
  serialNumber?: string | null; uuid?: string | null; assetTag?: string | null;
  status?: string | null; lifecycleStage?: string | null;
  inventorySource?: string | null; lastInventoryAt?: string | null;
}

/** Regla de coincidencia que aportó al score (JSON del MergeLog, ya parseado). */
export interface MergeRule {
  clave: string;
  peso: number;
}

/** MergeLog tal como lo entrega la cola de revisión (pending/history). */
export interface MergeItem {
  id: string;
  survivor: MergeAsset;
  absorbed: MergeAsset;
  score: number;
  rules: MergeRule[];
  mode: string; // auto | manual
  state: string; // sugerido | aplicado | rechazado | revertido
  reviewedById?: string | null;
  reviewedBy?: string | null;
  revertedAt?: string | null;
  createdAt: string;
}

/** GET /api/inventory/merges → { pending, history } */
export interface MergesResponse {
  pending: MergeItem[];
  history: MergeItem[];
}

/** GET /api/inventory/dashboard → InventoryDashboard (types.ts) */
export type DashboardData = InventoryDashboard;

/** GET /api/agents → { data, total } */
export interface AgentsResponse {
  data: AgentRegistry[];
  total: number;
}

/** POST /api/agents → token plano UNA sola vez (RF-194). */
export interface CreateAgentResponse {
  id: string;
  name: string;
  tokenPrefix: string;
  token: string;
  advertencia: string;
}

// ---- Etiquetas legibles ----

/** (RF-197) Claves de las reglas de coincidencia → nombre corto para los chips. */
export const MERGE_RULE_LABELS: Record<string, string> = {
  uuid: "UUID SMBIOS",
  serialBrand: "Serie + fabricante",
  assetTag: "Etiqueta de activo",
  mac: "MAC",
  hostname: "Nombre de equipo",
  ip: "IP",
  netbios: "NetBIOS",
};

/** Etiqueta de una regla (clave desconocida → tal cual). */
export const mergeRuleLabel = (clave: string): string =>
  MERGE_RULE_LABELS[clave] ?? clave;

/** Estados del MergeLog → etiqueta y tono suave (paleta semántica del repo). */
export const MERGE_STATE_META: Record<string, { label: string; badge: string }> = {
  sugerido: { label: "Sugerido", badge: "border-nx-warning/30 bg-nx-warning/10 text-nx-warning" },
  aplicado: { label: "Aplicado", badge: "border-nx-success/25 bg-nx-success/10 text-nx-success" },
  rechazado: { label: "Rechazado", badge: "border-nx-danger/25 bg-nx-danger/10 text-nx-danger" },
  revertido: { label: "Revertido", badge: "border-border bg-muted text-muted-foreground" },
};

/** (RF-197) Banda del score según umbrales del motor (auto ≥0,90 · revisión ≥0,50). */
export function scoreTone(score: number): string {
  if (score >= 0.9) return "bg-nx-success";
  if (score >= 0.5) return "bg-nx-warning";
  return "bg-muted-foreground/40";
}

/** UUID truncado con elipsis (el title del elemento lleva el valor completo). */
export function shortUuid(uuid?: string | null): string {
  if (!uuid) return "—";
  return uuid.length > 18 ? `${uuid.slice(0, 15)}…` : uuid;
}

// ---- Plataformas del agente (RF-194/196) ----

export const AGENT_PLATFORMS: Record<string, { label: string; icon: LucideIcon }> = {
  windows: { label: "Windows", icon: Monitor },
  linux: { label: "Linux", icon: Terminal },
  macos: { label: "macOS", icon: Command },
};

export function platformIcon(platform?: string | null): LucideIcon {
  if (platform && AGENT_PLATFORMS[platform]) return AGENT_PLATFORMS[platform].icon;
  return HelpCircle;
}

export function platformLabel(platform?: string | null): string {
  return (platform && AGENT_PLATFORMS[platform]?.label) || "Sin plataforma";
}

/** Scripts del agente descargables (servidos desde public/agents). */
export const AGENT_SCRIPTS = {
  ps1: "/agents/nexoti-agent.ps1",
  sh: "/agents/nexoti-agent.sh",
  plist: "/agents/com.elianai.nexoti.agent.plist",
} as const;
