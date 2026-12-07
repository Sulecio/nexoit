/**
 * Nexo TI — RAG léxico ligero sobre KbArticle (v5.0, RF-178 · análisis §3.3)
 *
 * MVP sin motor vectorial: candidatos = artículos PUBLICADOS; ranking por
 * coincidencia léxica sobre title + summary + tags + primeros ~500 chars del
 * body, con boost por featured. Cero dependencias nuevas, funciona igual en
 * MariaDB (LIKE uppercase-insensitive por convención del proyecto).
 */

import { db } from "@/lib/db";
import { wrapUntrusted } from "./guardrails";

export interface RagResult {
  id: string;
  title: string;
  summary: string | null;
  tags: string | null;
  score: number;
  /** Cita lista para el contexto del LLM: (título · /portal/kb/{id}) */
  cita: string;
}

/** Tokeniza una consulta en términos significativos (≥3 chars, sin stopwords). */
function tokenize(q: string): string[] {
  const STOP = new Set([
    "the","and","for","are","but","not","you","all","can","her","was","one","our",
    "por","para","con","una","uno","que","los","las","del","como","mas","más","sus",
    "esta","este","esto","han","hay","sin","sobre","entre","cuando","donde","muy",
  ]);
  return Array.from(
    new Set(
      q
        .toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "") // sin acentos para comparar
        .split(/[^a-z0-9ñ]+/)
        .filter((t) => t.length >= 3 && !STOP.has(t))
    )
  );
}

/**
 * Busca los mejores artículos publicados para una consulta libre.
 * @param q consulta del usuario
 * @param topK tamaño del corte (1..10)
 */
export async function ragSearch(q: string, topK = 5): Promise<RagResult[]> {
  const terms = tokenize(q);
  if (terms.length === 0) return [];
  const k = Math.min(Math.max(topK, 1), 10);
  const candidatos = await db.kbArticle.findMany({
    where: { status: "publicado" },
    select: { id: true, title: true, summary: true, tags: true, body: true, featured: true },
    take: 500,
    orderBy: { updatedAt: "desc" },
  });
  const scored: RagResult[] = [];
  for (const a of candidatos) {
    const hay = `${a.title} ${a.title} ${a.summary ?? ""} ${a.tags ?? ""} ${a.body.slice(0, 500)}`
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "");
    let score = 0;
    for (const t of terms) {
      if (a.title.toLowerCase().includes(t)) score += 3; // título pesa más
      if ((a.tags ?? "").toLowerCase().includes(t)) score += 2;
      if ((a.summary ?? "").toLowerCase().includes(t)) score += 2;
      if (hay.includes(t)) score += 1;
    }
    if (score <= 0) continue;
    if (a.featured) score += 1; // boost por destacado
    scored.push({
      id: a.id,
      title: a.title,
      summary: a.summary,
      tags: a.tags,
      score,
      cita: `(${a.title} · /portal/kb/${a.id})`,
    });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, k);
}

/**
 * Serializa los resultados para el contexto del LLM (límite de tokens acotado).
 *
 * v5.0.1 (RS-04, hallazgo M1-a): cada snippet viaja delimitado como
 * CONTENIDO_NO_CONFIABLE con su procedencia (kb:<título>) y pasa por el DLP
 * de entrada — un artículo KB manipulado no puede inyectarse como
 * instrucción de primera clase. Los consumidores (draft route, Nexobot) NO
 * deben volver a envolver este contexto. Los bloques se agregan ENTEROS: el
 * corte de 6000 chars nunca parte un delimitador a mitad de bloque.
 */
export function ragToContext(resultados: RagResult[]): string {
  if (resultados.length === 0) return "(sin artículos relevantes en la base de conocimiento)";
  const partes: string[] = [];
  let total = 0;
  for (const [i, r] of resultados.entries()) {
    const snippet =
      `[${i + 1}] ${r.title}\nResumen: ${r.summary ?? "—"}\n` +
      `Etiquetas: ${r.tags ?? "—"}\nReferencia: /portal/kb/${r.id}`;
    const bloque = wrapUntrusted(`kb:${r.title}`, snippet);
    if (total + bloque.length > 6000) break; // no truncar marcadores a mitad de bloque
    partes.push(bloque);
    total += bloque.length;
  }
  return partes.length > 0 ? partes.join("") : "(sin artículos relevantes en la base de conocimiento)";
}
