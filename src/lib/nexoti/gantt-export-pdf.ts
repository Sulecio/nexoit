// Nexo TI — PDF del cronograma de proyecto (v4.3 F8, RF-86) · server-side
// Genera el documento con pdf-lib (única dependencia nueva permitida): A4
// horizontal (842×595pt), márgenes 36pt, tipografía Helvetica/Helvetica-Bold.
//
// REPRODUCIBILIDAD (gate G7): mismo input → mismos bytes.
//  - OJO: PDFDocument.create() por defecto llama updateInfoDict(), que
//    inyecta /CreationDate + /ModDate = ahora y /Producer = pdf-lib (la
//    comprobación "a ojo" engaña: el Info dict viaja comprimido en un object
//    stream). Se pasa { updateMetadata: false } para NO escribir esas fechas
//    y preservar la reproducibilidad byte a byte.
//  - setTitle/setSubject/setAuthor solo tocan Info dict (sin fechas) y son
//    seguros; jamás llamar a setCreationDate/setModificationDate aquí.
//  - La fecha de generación se escribe como TEXTO ISO del día (estable durante
//    toda la jornada) y los números se formatean con toFixed (sin locale).
//
// ACCESIBILIDAD (gate G7 "accesible"): pdf-lib NO soporta PDF etiquetado
// (tagged PDF / estructura lectores de pantalla). La accesibilidad se acerca
// con lo que el formato permite desde metadatos + diseño:
//  - doc.setTitle/setSubject/setAuthor (metadatos del documento),
//  - contraste tipográfico alto (#0f172a sobre blanco, zebra #f1f5f9),
//  - estructura tabular limpia: cabecera repetida por página, paginación
//    "página N" y orden estable (mismo criterio que el CSV: ES + WBS).
import {
  PDFDocument,
  StandardFonts,
  rgb,
  type PDFFont,
  type PDFPage,
} from "pdf-lib";
import { parseWorkingDays } from "@/lib/nexoti/gantt-server";
import { workingDayIndexToDate } from "@/lib/nexoti/cpm";
import { pertDaysAtConfidence } from "@/lib/nexoti/pert";
import type { GanttData, GanttTask } from "@/lib/nexoti/gantt-types";
import type { IndicatorsData } from "@/lib/nexoti/indicators-types";

// ---------- geometría A4 horizontal ----------

const PAGE_W = 842;
const PAGE_H = 595;
const MARGIN = 36;
const TABLE_W = PAGE_W - MARGIN * 2; // 770pt útiles
const ROW_H = 14; // altura de fila
const CELL_FONT = 8;

/** Columnas de la tabla del cronograma (suman exactamente TABLE_W). */
const COLS: Array<{ label: string; w: number }> = [
  { label: "WBS", w: 42 },
  { label: "Tarea", w: 208 },
  { label: "Inicio", w: 56 },
  { label: "Fin", w: 56 },
  { label: "Dur", w: 30 },
  { label: "Holgura", w: 46 },
  { label: "Crítica", w: 40 },
  { label: "Avance", w: 46 },
  { label: "Responsable", w: 246 },
];

// ---------- paleta (sin indigo/azul: escala slate + semáforo) ----------

const INK = rgb(0.059, 0.09, 0.165); // #0f172a
const MUTED = rgb(0.278, 0.335, 0.412); // #475569
const ZEBRA = rgb(0.945, 0.961, 0.976); // #f1f5f9
const HEAD_BG = rgb(0.886, 0.91, 0.941); // #e2e8f0
const RED = rgb(0.863, 0.149, 0.149); // #dc2626
const GREEN = rgb(0.086, 0.639, 0.29); // #16a34a
const AMBER = rgb(0.851, 0.467, 0.024); // #d97706
const GRAY = rgb(0.392, 0.459, 0.545); // #64748b

const HEALTH_TEXT: Record<string, string> = {
  verde: "Verde",
  ambar: "Ámbar",
  rojo: "Rojo",
  sin_datos: "Sin datos",
};

const TONE_COLORS: Record<string, ReturnType<typeof rgb>> = {
  verde: GREEN,
  ambar: AMBER,
  rojo: RED,
  sin_datos: GRAY,
};

// ---------- utilidades tipográficas ----------

/** Number → "1234.56" (sin locale: determinista entre entornos). */
const n2 = (v: number | null | undefined): string =>
  v == null || !Number.isFinite(v) ? "—" : v.toFixed(2);

/** Trunca un texto con "..." para caber en maxPt puntos con la fuente dada. */
function trunc(text: string, maxPt: number, f: PDFFont, size = CELL_FONT): string {
  if (f.widthOfTextAtSize(text, size) <= maxPt) return text;
  let out = text;
  while (out.length > 1 && f.widthOfTextAtSize(`${out}...`, size) > maxPt) {
    out = out.slice(0, -1);
  }
  return `${out}...`;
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

// ---------- construcción del documento ----------

/**
 * Genera el PDF del cronograma. Orden de las filas: (esDays, wbsCode, título),
 * el mismo criterio que el CSV para que ambos formatos sean comparables.
 */
export async function buildGanttPdf(
  gantt: GanttData,
  indicators: IndicatorsData | null,
): Promise<Uint8Array> {
  // { updateMetadata: false }: sin /CreationDate ni /Producer automáticos —
  // condición necesaria para el PDF reproducible del gate G7 (ver cabecera)
  const doc = await PDFDocument.create({ updateMetadata: false });
  // metadatos PDF (la parte "accesible" alcanzable desde pdf-lib — ver cabecera)
  doc.setTitle(`${gantt.project.code} — Cronograma de proyecto`);
  doc.setSubject("Cronograma Gantt con análisis CPM, PERT y EVM");
  doc.setAuthor("Nexo TI");

  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);

  const { project, summary } = gantt;
  const todayIso = new Date().toISOString().slice(0, 10);
  const tasks = [...gantt.tasks].sort(
    (a, b) =>
      a.esDays - b.esDays || compareWbs(a.wbsCode, b.wbsCode) || a.title.localeCompare(b.title),
  );

  let page = doc.addPage([PAGE_W, PAGE_H]);
  let pageNo = 1;

  /** cabecera compacta de continuación: título + "página N". */
  const drawContinuationHeader = (p: PDFPage): number => {
    const y = PAGE_H - MARGIN - 10;
    p.drawText("Nexo TI — Cronograma de proyecto", { x: MARGIN, y, size: 10, font: bold, color: INK });
    const pg = `página ${pageNo}`;
    p.drawText(pg, {
      x: PAGE_W - MARGIN - font.widthOfTextAtSize(pg, 9),
      y,
      size: 9,
      font,
      color: MUTED,
    });
    return y - 18;
  };

  /** banda de cabecera de la tabla; devuelve la línea base de la primera fila. */
  const drawTableHeader = (p: PDFPage, baseline: number): number => {
    p.drawRectangle({ x: MARGIN, y: baseline - 4.5, width: TABLE_W, height: 15, color: HEAD_BG });
    let x = MARGIN + 4;
    for (const c of COLS) {
      p.drawText(c.label, { x, y: baseline, size: CELL_FONT, font: bold, color: INK });
      x += c.w;
    }
    return baseline - ROW_H;
  };

  /** fila de tarea: zebra, críticas en negrita, "Sí" crítica en rojo. */
  const drawRow = (p: PDFPage, baseline: number, t: GanttTask, idx: number): void => {
    if (idx % 2 === 1) {
      p.drawRectangle({ x: MARGIN, y: baseline - 4, width: TABLE_W, height: ROW_H, color: ZEBRA });
    }
    const f = t.critical ? bold : font;
    const cells: string[] = [
      t.wbsCode || "—",
      trunc(t.title, COLS[1]!.w - 8, f),
      t.startDate ?? "—",
      t.endDate ?? "—",
      String(t.durationDays),
      String(t.totalFloat),
      t.critical ? "Sí" : "No",
      `${t.progressPct}%`,
      trunc(t.assigneeName ?? "—", COLS[8]!.w - 8, f),
    ];
    let x = MARGIN + 4;
    cells.forEach((cell, i) => {
      const color = i === 6 && t.critical ? RED : i === 0 ? MUTED : INK;
      p.drawText(cell, { x, y: baseline, size: CELL_FONT, font: f, color });
      x += COLS[i]!.w;
    });
  };

  // ---- página 1: cabecera completa ----
  let y = PAGE_H - MARGIN - 14;
  page.drawText("Nexo TI — Cronograma de proyecto", {
    x: MARGIN,
    y,
    size: 14,
    font: bold,
    color: INK,
  });
  const pg1 = `página ${pageNo}`;
  page.drawText(pg1, {
    x: PAGE_W - MARGIN - font.widthOfTextAtSize(pg1, 9),
    y,
    size: 9,
    font,
    color: MUTED,
  });
  y -= 16;
  page.drawText(`${project.code} — ${project.name}`, {
    x: MARGIN,
    y,
    size: 10,
    font,
    color: INK,
  });
  y -= 13;
  // línea de metadatos con semáforo de salud (punto de color + texto)
  const tone = TONE_COLORS[summary.health] ?? GRAY;
  const healthTxt = HEALTH_TEXT[summary.health] ?? summary.health;
  let mx = MARGIN;
  const seg1 = `Generado: ${todayIso}`;
  page.drawText(seg1, { x: mx, y, size: 9, font, color: MUTED });
  mx += font.widthOfTextAtSize(seg1, 9) + 16;
  page.drawText("Salud:", { x: mx, y, size: 9, font, color: MUTED });
  mx += font.widthOfTextAtSize("Salud:", 9) + 5;
  page.drawCircle({ x: mx + 3, y: y + 2.5, size: 3, color: tone });
  mx += 11;
  page.drawText(healthTxt, { x: mx, y, size: 9, font: bold, color: tone });
  mx += bold.widthOfTextAtSize(healthTxt, 9) + 16;
  page.drawText(
    `Duración: ${summary.durationDays} días laborables · Fin calculado: ${summary.projectFinish ?? "—"}`,
    { x: mx, y, size: 9, font, color: MUTED },
  );

  y -= 20;
  y = drawTableHeader(page, y);

  // ---- filas (continúa en páginas siguientes con cabecera repetida) ----
  tasks.forEach((t, i) => {
    if (y - 4 < MARGIN) {
      page = doc.addPage([PAGE_W, PAGE_H]);
      pageNo += 1;
      y = drawContinuationHeader(page);
      y = drawTableHeader(page, y);
    }
    drawRow(page, y, t, i);
    y -= ROW_H;
  });

  // ---- página final: resumen de indicadores (EVM + PERT si hay datos) ----
  page = doc.addPage([PAGE_W, PAGE_H]);
  pageNo += 1;
  let iy = drawContinuationHeader(page);
  page.drawText("Resumen de indicadores", { x: MARGIN, y: iy, size: 12, font: bold, color: INK });

  const evm = indicators?.evm;
  const pert = indicators?.pert;
  iy -= 24;

  if (evm?.available) {
    page.drawText("Valor ganado (EVM)", { x: MARGIN, y: iy, size: 11, font: bold, color: INK });
    iy -= 16;
    const rowsLeft: Array<[string, string]> = [
      ["BAC (presupuesto total)", n2(evm.bac)],
      ["PV (valor planificado)", n2(evm.pv)],
      ["EV (valor ganado)", n2(evm.ev)],
      ["AC (costo real)", n2(evm.ac)],
    ];
    const rowsRight: Array<[string, string, ReturnType<typeof rgb> | null]> = [
      ["SPI (desempeño cronograma)", n2(evm.spi), evm.spiTone ? TONE_COLORS[evm.spiTone] ?? null : null],
      ["CPI (desempeño costo)", n2(evm.cpi), evm.cpiTone ? TONE_COLORS[evm.cpiTone] ?? null : null],
      ["EAC (estimado al cierre)", n2(evm.eac), null],
      ["VAC (variación al cierre)", n2(evm.vac), null],
    ];
    for (let i = 0; i < rowsLeft.length; i++) {
      const [lk, lv] = rowsLeft[i]!;
      page.drawText(lk, { x: MARGIN, y: iy, size: 9, font, color: MUTED });
      page.drawText(lv, { x: MARGIN + 210, y: iy, size: 9, font: bold, color: INK });
      const [rk, rv, rc] = rowsRight[i]!;
      page.drawText(rk, { x: MARGIN + 390, y: iy, size: 9, font, color: MUTED });
      page.drawText(rv, { x: MARGIN + 600, y: iy, size: 9, font: bold, color: rc ?? INK });
      iy -= 14;
    }
    // semáforo del proyecto (doc §7.3)
    iy -= 6;
    const h = indicators?.health;
    if (h) {
      const hc = TONE_COLORS[h.tone] ?? GRAY;
      page.drawText("Salud del proyecto:", { x: MARGIN, y: iy, size: 9, font, color: MUTED });
      const labelX = MARGIN + font.widthOfTextAtSize("Salud del proyecto:", 9) + 6;
      page.drawCircle({ x: labelX + 3, y: iy + 2.5, size: 3, color: hc });
      page.drawText(`${HEALTH_TEXT[h.tone] ?? h.tone} (${h.score}/100)`, {
        x: labelX + 11,
        y: iy,
        size: 9,
        font: bold,
        color: hc,
      });
      iy -= 18;
    }
  }

  if (pert?.available) {
    if (evm?.available) iy -= 4;
    page.drawText("PERT — ruta crítica", { x: MARGIN, y: iy, size: 11, font: bold, color: INK });
    iy -= 16;
    // fecha con 90% de confianza: T90 = te + z(0.90)·σ (bisección de pert.ts)
    const cal = {
      workingDays: parseWorkingDays(project.workingDays),
      holidays: project.holidays,
    };
    const t90 = pertDaysAtConfidence(0.9, pert.pathTe, pert.pathSigma);
    const finishIdx = Math.max(0, Math.round(t90) - 1); // [0, T90): último día ocupado
    const date90 = workingDayIndexToDate(
      summary.projectStart ?? todayIso,
      finishIdx,
      cal,
    );
    const lines: Array<[string, string]> = [
      ["Te de la ruta (suma ponderada)", `${n2(pert.pathTe)} días laborables`],
      ["Sigma de la ruta", `${n2(pert.pathSigma)} días`],
      ["Duración determinista (CPM)", `${pert.deterministicDays} días laborables`],
      ["Fecha con 90% de confianza", date90],
    ];
    for (const [k, v] of lines) {
      page.drawText(k, { x: MARGIN, y: iy, size: 9, font, color: MUTED });
      page.drawText(v, { x: MARGIN + 210, y: iy, size: 9, font: bold, color: INK });
      iy -= 14;
    }
    iy -= 4;
    page.drawText(
      "Nota: PERT aproxima una sola ruta dominante; para rutas casi críticas paralelas, trate la fecha como cota optimista.",
      { x: MARGIN, y: iy, size: 8, font, color: GRAY },
    );
    iy -= 14;
  }

  if (!evm?.available && !pert?.available) {
    page.drawText("Sin datos de costos/PERT para este proyecto.", {
      x: MARGIN,
      y: iy,
      size: 10,
      font,
      color: MUTED,
    });
  } else if (evm?.available && !pert?.available) {
    page.drawText("Sin estimación PERT: las tareas críticas no tienen o/m/p completos.", {
      x: MARGIN,
      y: iy,
      size: 9,
      font,
      color: GRAY,
    });
  }

  return doc.save();
}
