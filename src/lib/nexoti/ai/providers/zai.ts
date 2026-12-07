/**
 * Nexo TI — ZAiProvider · implementación sobre z-ai-web-dev-sdk (v5.0, RF-178)
 *
 * - z-ai-web-dev-sdk ya está en package.json; uso EXCLUSIVAMENTE backend
 *   (rutas /api/ai/* y el runtime del bot lo consumen desde servidor).
 * - Instancia ZAI cacheada (create() es asíncrono y costoso).
 * - Timeout por carrera Promise.race (30 s default): si vence, rechaza con
 *   error tipado para que el llamador degrade con elegancia.
 * - El system prompt viaja como mensaje "assistant" inicial — convención del
 *   SDK documentada en la skill LLM del proyecto.
 */
import ZAI from "z-ai-web-dev-sdk";
import type { AiProvider, ChatRequest, ChatResponse } from "../provider";

let zaiInstance: Awaited<ReturnType<typeof ZAI.create>> | null = null;

async function getZai() {
  if (!zaiInstance) zaiInstance = await ZAI.create();
  return zaiInstance;
}

/** Error de timeout del proveedor (degradable por el llamador). */
export class ProviderTimeoutError extends Error {
  constructor(ms: number) {
    super(`El proveedor IA no respondió en ${ms}ms`);
    this.name = "ProviderTimeoutError";
  }
}

export class ZAiProvider implements AiProvider {
  readonly name = "zai";

  async chat(req: ChatRequest): Promise<ChatResponse> {
    const timeoutMs = Math.min(Math.max(req.timeoutMs ?? 30_000, 5_000), 60_000);
    const started = Date.now();
    const zai = await getZai();
    const completion = await Promise.race([
      zai.chat.completions.create({
        // Convención del SDK: el prompt de sistema viaja como primer mensaje
        // con rol "assistant" (documentado en skills/LLM/SKILL.md).
        messages: req.messages.map((m) => ({
          role: m.role === "system" ? ("assistant" as const) : m.role,
          content: m.content,
        })),
        thinking: { type: "disabled" },
      }),
      new Promise<never>((_, reject) => setTimeout(() => reject(new ProviderTimeoutError(timeoutMs)), timeoutMs)),
    ]);
    const text = completion.choices[0]?.message?.content?.trim() ?? "";
    if (!text) throw new Error("El proveedor IA devolvió una respuesta vacía");
    return { text, provider: this.name, latencyMs: Date.now() - started };
  }
}

/** Proveedor activo (D7: z-ai; el adaptador permite sumar otros sin tocar consumidores). */
export function activeProvider(): AiProvider {
  return new ZAiProvider();
}
