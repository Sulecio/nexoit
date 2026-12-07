// Nexo TI — Exportaciones del cronograma · GET /api/projects/[id]/export (v4.3 F8, RF-86)
//   ?format=csv → CSV ampliado server-side: columnas CPM/PERT/EVM por tarea
//                 (mismo contrato que el Gantt + o/m/p y costos de las tasks crudas).
//   ?format=pdf → PDF reproducible server-side (pdf-lib, A4 horizontal —
//                 src/lib/nexoti/gantt-export-pdf.ts).
// El PNG NO se sirve aquí: se rastrea en el cliente con un canvas dedicado
// (src/lib/nexoti/gantt-export-png.ts) — ver la justificación en ese archivo.
// Personal TI (admin|agente); solicitante → 403; sin sesión → 401.
// Formato inválido → 400 · proyecto inexistente → 404.
import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { bad, notFound, serverError } from "@/lib/nexoti/server";
import { buildGanttData, requireStaff } from "@/lib/nexoti/gantt-server";
import { buildIndicatorsData } from "@/lib/nexoti/indicators-server";
import { pertSigma, pertTe } from "@/lib/nexoti/pert";
import {
  CONSTRAINT_TYPE_LABELS,
  PRIORITIES,
  TASK_STATUS,
  durationToDays,
} from "@/lib/nexoti/constants";
import type { GanttTask } from "@/lib/nexoti/gantt-types";
import type { IndicatorsData, PertTaskRow } from "@/lib/nexoti/indicators-types";

type Params = { params: Promise<{ id: string }> };

// ---------- CSV: columnas ampliadas CPM/PERT/EVM (v4.3 F8) ----------

const CSV_HEADERS: readonly string[] = [
  "WBS", "Tarea", "Tipo", "Estado", "Prioridad", "Responsable",
  "Duración", "Unidad", "Inicio plan", "Fin plan", "Inicio base", "Fin base",
  "Restricción", "Fecha restricción",
  "ES (días)", "EF (días)", "LS (días)", "LF (días)", "Holgura total", "Holgura libre",
  "Crítica", "Avance %",
  "PERT o", "PERT m", "PERT p", "PERT te", "PERT σ",
  "Presupuesto", "Costo real", "Horas",
  "Dependencias predecesoras",
];

/**
 * (v5.0.1, RS-21) Mitigación estándar CSV-injection (Excel/LibreOffice):
 * si el valor stringificado empieza con =, +, -, @, tab o CR se le antepone
 * un apóstrofo para que la hoja de cálculo lo trate como texto y no como
 * fórmula. Aquí llegan títulos de tareas, responsables y cadenas de
 * predecesoras — todos editables por usuarios de la organización.
 */
function csvSafe(v: unknown): string {
  const s = v === null || v === undefined ? "" : String(v);
  return /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
}

/** Escape CSV estándar: comillas dobles si hay coma, comilla, salto o «;».
 *  Aplica primero csvSafe (anti formula-injection) y luego el quoting. */
function csvEscape(v: string | number | null | undefined): string {
  const s = csvSafe(v);
  return /[",\n\r;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Comparator WBS numérico por tuplas ("1.2.10" > "1.2.9"; sin código → al final). */
function compareWbs(a: string, b: string): number {
  const pa = a ? a.split(".").map(Number) : [Number.POSITIVE_INFINITY];
  const pb = b ? b.split(".").map(Number) : [Number.POSITIVE_INFINITY];
  const n = Math.max(pa.length, pb.length);
  for (let i = 0; i < n; i++) {
    const d = (pa[i] ?? -1) - (pb[i] ?? -1);
    if (d !== 0) return d;
  }
  return 0;
}

/** Campos crudos de PERT/EVM que NO viajan en GanttData: select mínimo por id. */
interface RawCostRow {
  id: string;
  durationUnit: string | null;
  optimistic: number | null;
  mostLikely: number | null;
  pessimistic: number | null;
  budgetCost: number | null;
  actualCost: number | null;
  hoursSpent: number | null;
}

/** Redondeo a 2 decimales (misma convención que el payload de indicadores). */
const round2 = (x: number): number => Math.round(x * 100) / 100;

/** PERT por tarea en días laborables; prefiere los valores del indicador (ruta
 * crítica) y completa el resto calculando te/σ con el motor puro pert.ts. */
function pertCells(
  raw: RawCostRow | undefined,
  pertById: Map<string, PertTaskRow>,
): { o: string; m: string; p: string; te: string; sigma: string } {
  if (!raw || raw.optimistic == null || raw.mostLikely == null || raw.pessimistic == null) {
    return { o: "", m: "", p: "", te: "", sigma: "" };
  }
  const known = pertById.get(raw.id);
  if (known) {
    return {
      o: String(known.o),
      m: String(known.m),
      p: String(known.p),
      te: String(known.te),
      sigma: String(known.sigma),
    };
  }
  const unit = raw.durationUnit ?? "dias";
  const o = durationToDays(raw.optimistic, unit);
  const m = durationToDays(raw.mostLikely, unit);
  const p = durationToDays(raw.pessimistic, unit);
  return {
    o: String(round2(o)),
    m: String(round2(m)),
    p: String(round2(p)),
    te: String(round2(pertTe(o, m, p))),
    sigma: String(round2(pertSigma(o, p))),
  };
}

/**
 * Construye el CSV completo (cabecera + una fila por tarea, orden ES + WBS).
 * Los bloques PERT/EVM son tolerantes: si los indicadores fallan solo se
 * pierde el redondeo "oficial" de te/σ de la ruta crítica (se calcula igual).
 */
function buildCsv(
  gantt: NonNullable<Awaited<ReturnType<typeof buildGanttData>>>,
  indicators: IndicatorsData | null,
  rawById: Map<string, RawCostRow>,
): string {
  const titleById = new Map(gantt.tasks.map((t) => [t.id, t.title]));
  const pertById = new Map((indicators?.pert.tasks ?? []).map((p) => [p.id, p]));
  const tasks = [...gantt.tasks].sort(
    (a: GanttTask, b: GanttTask) =>
      a.esDays - b.esDays || compareWbs(a.wbsCode, b.wbsCode) || a.title.localeCompare(b.title),
  );

  const rows = tasks.map((t) => {
    const raw = rawById.get(t.id);
    const pert = pertCells(raw, pertById);
    const preds = gantt.dependencies
      .filter((d) => d.to === t.id)
      .map((d) => {
        const lag = d.lagDays !== 0 ? ` ${d.lagDays > 0 ? "+" : ""}${d.lagDays}d` : "";
        return `${titleById.get(d.from) ?? d.from} (${d.type}${lag})`;
      })
      .join("; ");
    return [
      t.wbsCode,
      t.title,
      t.isMilestone ? "Hito" : "Tarea",
      TASK_STATUS[t.status as keyof typeof TASK_STATUS] ?? t.status,
      PRIORITIES[t.priority as keyof typeof PRIORITIES] ?? t.priority,
      t.assigneeName ?? "",
      t.durationValue ?? "",
      t.durationUnit ?? "",
      t.startDate ?? "",
      t.endDate ?? "",
      t.baselineStart ?? "",
      t.baselineFinish ?? "",
      t.constraintType
        ? CONSTRAINT_TYPE_LABELS[t.constraintType as keyof typeof CONSTRAINT_TYPE_LABELS] ??
          t.constraintType
        : "",
      t.constraintDate ?? "",
      t.esDays,
      t.efDays,
      t.lsDays,
      t.lfDays,
      t.totalFloat,
      t.freeFloat,
      t.critical ? "sí" : "no",
      t.progressPct,
      pert.o,
      pert.m,
      pert.p,
      pert.te,
      pert.sigma,
      raw?.budgetCost ?? "",
      raw?.actualCost ?? "",
      raw?.hoursSpent ?? "",
      preds,
    ];
  });

  const lines = [CSV_HEADERS.join(","), ...rows.map((r) => r.map(csvEscape).join(","))];
  return `${lines.join("\n")}\n`;
}

// ---------- Content-Disposition attachment (filename* UTF-8, plan §3.4) ----------

function contentDisposition(filename: string): string {
  const ascii = filename.replace(/[^\x20-\x7E]/g, "_").replace(/"/g, "'");
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}`;
}

// ---------- GET /api/projects/[id]/export?format=csv|pdf ----------

export async function GET(req: NextRequest, { params }: Params) {
  try {
    const guard = requireStaff(req);
    if ("response" in guard) return guard.response;

    const format = req.nextUrl.searchParams.get("format");
    if (format !== "csv" && format !== "pdf") {
      return bad("Parámetro «format» inválido: usa csv o pdf");
    }

    const { id } = await params;
    const gantt = await buildGanttData(id);
    if (!gantt) return notFound("Proyecto no encontrado");

    // indicadores tolerantes: si fallan, los bloques PERT/EVM del CSV/PDF
    // salen vacíos (o se calculan de las tasks crudas) sin romper la descarga
    let indicators: IndicatorsData | null = null;
    try {
      indicators = await buildIndicatorsData(id);
    } catch (e) {
      console.error("[export] indicadores no disponibles:", e instanceof Error ? e.message : e);
      indicators = null;
    }

    const code = gantt.project.code;
    const ymd = new Date().toISOString().slice(0, 10).replace(/-/g, "");

    if (format === "csv") {
      // o/m/p + costos NO viajan en GanttData ni en IndicatorsData: select crudo
      const rawTasks = await db.task.findMany({
        where: { projectId: id },
        select: {
          id: true,
          durationUnit: true,
          optimistic: true,
          mostLikely: true,
          pessimistic: true,
          budgetCost: true,
          actualCost: true,
          hoursSpent: true,
        },
      });
      const rawById = new Map(rawTasks.map((r) => [r.id, r]));
      const csv = buildCsv(gantt, indicators, rawById);
      // BOM UTF-8 para que Excel respete acentos/σ al abrir el archivo
      return new Response(`\uFEFF${csv}`, {
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": contentDisposition(`${code}-cronograma-${ymd}.csv`),
          "Cache-Control": "no-store",
        },
      });
    }

    // ---- format=pdf: import dinámico para que un entorno sin pdf-lib
    // (instalación sin red) NO rompa el CSV — fallback 501 documentado ----
    let pdf: typeof import("@/lib/nexoti/gantt-export-pdf");
    try {
      pdf = await import("@/lib/nexoti/gantt-export-pdf");
    } catch {
      return Response.json(
        { error: "PDF no disponible en este entorno; usa CSV o PNG" },
        { status: 501 },
      );
    }
    const bytes = await pdf.buildGanttPdf(gantt, indicators);
    return new Response(new Uint8Array(bytes), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": contentDisposition(`${code}-cronograma-${ymd}.pdf`),
        "Cache-Control": "no-store",
      },
    });
  } catch (e) {
    return serverError(e);
  }
}
