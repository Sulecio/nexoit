/**
 * Nexo TI — Paridad de esquemas Prisma (v3.0, RF-62)
 *
 * Compara `prisma/schema.prisma` (SQLite, fuente de verdad) contra
 * `prisma/schema.mariadb.prisma` (generado) bloque a bloque: los bloques
 * `model`/`enum` deben ser IDÉNTICOS salvo el bloque `datasource`, que es lo
 * único que el sync sustituye.
 *
 * Módulo 100 % puro sobre cadenas (sin `fs`, sin Next, sin Prisma) para poder
 * importarse desde dos runtimes distintos:
 *  - La API `/api/admin/database` (Next.js, alias `@/lib/nexoti/schema-parity`).
 *  - El CLI `scripts/db-manager.ts` (Bun, import relativo `../src/lib/…`).
 */

export interface SchemaBlocks {
  /** nombre del modelo → cuerpo normalizado del bloque */
  models: Map<string, string>;
  /** nombre del enum → cuerpo normalizado del bloque */
  enums: Map<string, string>;
}

export interface ParityResult {
  ok: boolean;
  /** nº de modelos comparados (unión de ambos esquemas). */
  modelsCompared: number;
  /** diferencias legibles; vacío = en paridad. */
  diffs: string[];
}

/**
 * Normaliza el cuerpo de un bloque para la comparación:
 * recorta indentación, colapsa espacios internos y elimina líneas vacías.
 * Los comentarios SÍ forman parte de la comparación (editaste a mano = drift).
 */
function normalizeBody(lines: string[]): string {
  return lines
    .map((l) => l.trim().replace(/[ \t]+/g, " "))
    .filter((l) => l.length > 0)
    .join("\n");
}

/**
 * Extrae todos los bloques `model X { … }` y `enum X { … }` de un esquema
 * Prisma. El escaneo es por líneas contando llaves del CÓDIGO (ignora las
 * llaves que aparecen dentro de comentarios `// JSON: {…}`) porque los cuerpos
 * Prisma no anidan llaves.
 */
export function parseSchemaBlocks(schema: string): SchemaBlocks {
  const models = new Map<string, string>();
  const enums = new Map<string, string>();
  const lines = schema.split(/\r?\n/);
  const blockStart = /^(model|enum)\s+([A-Za-z_][A-Za-z0-9_]*)\s*\{/;

  let i = 0;
  while (i < lines.length) {
    const start = blockStart.exec(lines[i]!.trim());
    if (!start) {
      i++;
      continue;
    }
    const [, kind, name] = start;
    const body: string[] = [];
    let depth = 1;
    i++;
    while (i < lines.length) {
      const raw = lines[i]!;
      // solo las llaves fuera de comentarios cuentan para la profundidad
      const code = raw.replace(/\/\/.*$/, "");
      if (depth === 1 && /^\s*\}\s*$/.test(code)) {
        i++;
        break;
      }
      body.push(raw);
      depth += (code.match(/\{/g) ?? []).length - (code.match(/\}/g) ?? []).length;
      i++;
    }
    (kind === "model" ? models : enums).set(name, normalizeBody(body));
  }
  return { models, enums };
}

/**
 * Primera diferencia legible entre dos cuerpos normalizados (línea a línea):
 * `-` = línea solo en el origen · `+` = línea solo en el destino.
 */
function describeBodyDiff(bodyA: string, bodyB: string): string {
  const la = bodyA.split("\n");
  const lb = bodyB.split("\n");
  const setA = new Set(la);
  const setB = new Set(lb);
  const removed = la.filter((l) => !setB.has(l));
  const added = lb.filter((l) => !setA.has(l));
  const parts: string[] = [];
  for (const r of removed.slice(0, 3)) parts.push(`- ${r}`);
  for (const a of added.slice(0, 3)) parts.push(`+ ${a}`);
  const shown = Math.min(3, removed.length) + Math.min(3, added.length);
  const extra = removed.length + added.length - shown;
  if (extra > 0) parts.push(`… y ${extra} línea(s) más`);
  return parts.join(" · ") || "diferencia de formato";
}

/**
 * Regla de paridad (RF-62): los bloques `model`/`enum` de ambos esquemas deben
 * ser idénticos; la única diferencia permitida es el bloque `datasource`, que
 * esta función ni siquiera mira (los datasource viven fuera de los bloques).
 */
export function compareSchemaBodies(source: string, target: string): ParityResult {
  const a = parseSchemaBlocks(source);
  const b = parseSchemaBlocks(target);
  const diffs: string[] = [];

  const names = [...new Set([...a.models.keys(), ...b.models.keys()])].sort();
  for (const name of names) {
    const inA = a.models.has(name);
    const inB = b.models.has(name);
    if (inA && !inB) {
      diffs.push(`El modelo '${name}' solo existe en el esquema origen (schema.prisma)`);
    } else if (!inA && inB) {
      diffs.push(`El modelo '${name}' solo existe en el esquema MariaDB (schema.mariadb.prisma)`);
    } else if (a.models.get(name) !== b.models.get(name)) {
      diffs.push(`El modelo '${name}' difiere: ${describeBodyDiff(a.models.get(name)!, b.models.get(name)!)}`);
    }
  }

  const enumNames = [...new Set([...a.enums.keys(), ...b.enums.keys()])].sort();
  for (const name of enumNames) {
    const inA = a.enums.has(name);
    const inB = b.enums.has(name);
    if (inA && !inB) {
      diffs.push(`El enum '${name}' solo existe en el esquema origen (schema.prisma)`);
    } else if (!inA && inB) {
      diffs.push(`El enum '${name}' solo existe en el esquema MariaDB (schema.mariadb.prisma)`);
    } else if (a.enums.get(name) !== b.enums.get(name)) {
      diffs.push(`El enum '${name}' difiere: ${describeBodyDiff(a.enums.get(name)!, b.enums.get(name)!)}`);
    }
  }

  return { ok: diffs.length === 0, modelsCompared: names.length, diffs };
}
