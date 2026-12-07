/**
 * Nexo TI — Capa IA transversal · contrato del proveedor (v5.0, RF-178)
 * SPEC: download/NEXOTI-SPEC-v5.0.md §B · Análisis: NEXOTI-ANALISIS-v5-MCP-NEXOBOT.md §3
 *
 * Patrón adaptador: UNA interfaz (AiProvider) con implementaciones por
 * proveedor. La inicial es ZAiProvider (z-ai-web-dev-sdk, SOLO backend —
 * jamás importado en código de cliente); el contrato deja Ollama local y
 * endpoints OpenAI-compatibles como futuros proveedores sin tocar consumidores.
 *
 * Degradación de capacidad, no de sistema: un proveedor que no implementa
 * algo lanza UnsupportedError y la función base sigue su curso (la app sin
 * IA ≡ v4.9.0).
 *
 * v5.0.1 (SPEC WP1, RS-01..RS-03): junto al contrato, el módulo expone los
 * guardarraíles de prompt (guardrails.ts) para que TODO consumidor de la
 * capa IA — rutas de la app o proveedores nuevos — delimite el contenido no
 * confiable (wrapUntrusted), detecte inyecciones (detectInjection) y filtre
 * la salida del LLM (maskSecretsDeep) con el MISMO catálogo.
 */

export {
  normalizeForDetection,
  INJECTION_PATTERNS,
  detectInjection,
  wrapUntrusted,
  maskSecretsDeep,
} from "./guardrails";

export interface ChatMessageInput {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface ChatRequest {
  messages: ChatMessageInput[];
  /** Temperatura sugerida (0..1); el proveedor puede acotarla. */
  temperature?: number;
  /** Timeout en ms (default 30 000, SPEC §B RF-178). */
  timeoutMs?: number;
}

export interface ChatResponse {
  text: string;
  provider: string;
  latencyMs: number;
}

/** El proveedor no implementa esa capacidad. */
export class UnsupportedError extends Error {
  constructor(capability: string) {
    super(`El proveedor no soporta: ${capability}`);
    this.name = "UnsupportedError";
  }
}

export interface AiProvider {
  readonly name: string;
  /** Chat no stream (la respuesta viaja completa; SSE queda para el runtime del bot). */
  chat(req: ChatRequest): Promise<ChatResponse>;
}
