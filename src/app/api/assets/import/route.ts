// Nexo TI — Importación masiva de activos por CSV · POST /api/assets/import
// (v5.1, RF-193) SOLO admin/root. Acepta multipart/form-data (campo «file»)
// o JSON { csv: string }. Parser CSV PROPIO (sin dependencias nuevas): soporta
// comillas dobles con escape "" y separador coma o punto y coma auto-detectado.
//
// Cabeceras (EN ESPAÑOL, opcional cada una, orden libre; se ignora acentuación):
//   código, tipo, marca, modelo, serie, uuid, etiqueta, estado, fase,
//   proveedor, factura, costo, moneda, fecha_compra, garantia,
//   herramienta_remota, id_remoto, ubicacion, notas
//
// Reglas por fila (fila 1 = cabecera):
//   - Identidad: si existe un activo con ese CÓDIGO → actualizar. Si no, se
//     busca por SERIE+MARCA (comparación exacta, case-insensitive) → actualizar.
//     Si no hay coincidencia → crear (código AST-XXXX autogenerado si viene
//     vacío, mismo correlativo que POST /api/assets).
//   - Celda vacía = NO se modifica el campo (para updates). Valores inválidos
//     (tipo/estado/fase/herramienta desconocidos, costo no numérico, moneda
//     inactiva, fechas ilegibles) → la fila queda en `errors`, el resto sigue.
//   - `fase` respeta la FSM de ciclo de vida: en actualizaciones solo se
//     aceptan transiciones válidas (LIFECYCLE_TRANSITIONS) y se registra el
//     LifecycleEvent kind "stage"; `estado` registra kind "status". Ambos con
//     motivo "Importación CSV (fila N)".
//   - `proveedor` se resuelve por NOMBRE contra el catálogo; si no existe se
//     CREA (type hardware) para no trabar la importación.
//   - Fechas: ISO (2025-01-31) o formato latino (31/01/2025, 31-01-2025).
//   - Costos: acepta 1234.50, 1234,50, 1,234.50 y 1.234,50.
//
// Transacción razonable: cada fila es su propia unidad atómica (update +
// eventos en $transaction) — una fila rota NO revierte las demás y el resumen
// es honesto. Límite 5 MB. No se toca lastInventoryAt/inventorySource (la
// importación NO es un snapshot de inventario: los datos pueden ser previos;
// la cobertura la mide RF-199 con snapshots de agente).
import { NextRequest } from "next/server";
import type { Prisma } from "@prisma/client";
import { requireAdmin } from "@/lib/nexoti/auth";
import { db, ok, bad, serverError, logActivity, nextCode } from "@/lib/nexoti/server";
import { ASSET_TYPES, ASSET_STATUS, LIFECYCLE_STAGES, REMOTE_TOOLS } from "@/lib/nexoti/constants";
import { validarTransicion } from "@/lib/nexoti/lifecycle";

const MAX_BYTES = 5 * 1024 * 1024; // 5 MB
const TOPE_ERRORES = 200; // el listado de errores se capa para no inflar la respuesta

/** Cabeceras reconocidas tras normalizar (minúsculas, sin acentos, sin espacios). */
const CABECERAS_CONOCIDAS = new Set([
  "codigo", "tipo", "marca", "modelo", "serie", "uuid", "etiqueta", "estado", "fase",
  "proveedor", "factura", "costo", "moneda", "fecha_compra", "garantia",
  "herramienta_remota", "id_remoto", "ubicacion", "notas",
]);

/** Normaliza una cabecera: trim, minúsculas, sin acentos, sin espacios laterales. */
function normalizarCabecera(raw: string): string {
  return raw
    .replace(/^"|"$/g, "")
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

/** Detecta el separador de la primera línea (cuenta , y ; fuera de comillas). */
function detectarSeparador(texto: string): string {
  const primera = texto.split(/\r?\n/, 1)[0] ?? "";
  let comas = 0;
  let puntoComa = 0;
  let enComillas = false;
  for (const ch of primera) {
    if (ch === '"') enComillas = !enComillas;
    else if (!enComillas && ch === ",") comas += 1;
    else if (!enComillas && ch === ";") puntoComa += 1;
  }
  return puntoComa > comas ? ";" : ",";
}

/** Parser CSV propio: comillas dobles con escape "" y separador configurable. */
function parsearCsv(texto: string): string[][] {
  const sep = detectarSeparador(texto);
  const src = texto.replace(/^\uFEFF/, ""); // BOM de Excel
  const filas: string[][] = [];
  let fila: string[] = [];
  let campo = "";
  let enComillas = false;

  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (enComillas) {
      if (c === '"') {
        if (src[i + 1] === '"') {
          campo += '"';
          i += 1;
        } else {
          enComillas = false;
        }
      } else {
        campo += c;
      }
    } else if (c === '"') {
      enComillas = true;
    } else if (c === sep) {
      fila.push(campo);
      campo = "";
    } else if (c === "\n") {
      fila.push(campo);
      filas.push(fila);
      fila = [];
      campo = "";
    } else if (c === "\r") {
      // separador CRLF: el \n siguiente cierra la fila
    } else {
      campo += c;
    }
  }
  if (campo !== "" || fila.length > 0) {
    fila.push(campo);
    filas.push(fila);
  }
  // Descarta filas totalmente vacías (líneas en blanco al final)
  return filas.filter((f) => f.some((c) => c.trim() !== ""));
}

/** Celda por nombre de cabecera normalizado; "" o ausente → undefined. */
function celda(fila: string[], indice: Map<string, number>, nombre: string): string | undefined {
  const i = indice.get(nombre);
  if (i === undefined) return undefined;
  const v = (fila[i] ?? "").trim();
  return v === "" ? undefined : v;
}

/** Fecha ISO (2025-01-31[THH:mm]) o latina (31/01/2025 · 31-01-2025). */
function parsearFecha(raw: string): Date | null {
  const v = raw.trim();
  if (!v) return null;
  const iso = new Date(v);
  if (!isNaN(iso.getTime()) && /^\d{4}-\d{2}-\d{2}/.test(v)) return iso;
  const m = v.match(/^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{4})$/);
  if (m) {
    const d = new Date(Number(m[3]), Number(m[2]) - 1, Number(m[1]));
    return isNaN(d.getTime()) ? null : d;
  }
  return isNaN(iso.getTime()) ? null : iso;
}

/** Monto tolerante: 1234.5 · 1234,5 · 1,234.50 · 1.234,50 · Q 1,234.50 */
function parsearMonto(raw: string): number | null {
  let s = raw.trim().replace(/\s/g, "").replace(/^Q/i, "").replace(/^\$/, "");
  const tienePunto = s.includes(".");
  const tieneComa = s.includes(",");
  if (tienePunto && tieneComa) {
    // el separador que aparece ÚLTIMO es el decimal
    if (s.lastIndexOf(",") > s.lastIndexOf(".")) s = s.replace(/\./g, "").replace(",", ".");
    else s = s.replace(/,/g, "");
  } else if (tieneComa) {
    const partes = s.split(",");
    // coma con ≤2 dígitos después → decimal; si no, miles
    s = partes.length === 2 && partes[1]!.length <= 2 ? partes.join(".") : s.replace(/,/g, "");
  }
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

interface ResumenImport {
  created: number;
  updated: number;
  errors: Array<{ fila: number; motivo: string }>;
  filas: number;
  erroresOmitidos: number;
}

export async function POST(req: NextRequest) {
  try {
    const guard = requireAdmin(req);
    if (guard instanceof Response) return guard;
    const inicio = Date.now();

    // ---- Lectura del cuerpo: multipart (file) o JSON { csv } ----
    let csv = "";
    const contentType = req.headers.get("content-type") ?? "";
    if (contentType.includes("multipart/form-data")) {
      const form = await req.formData();
      const file = form.get("file");
      if (!(file instanceof File)) return bad("Adjunta el archivo CSV en el campo «file»");
      if (file.size > MAX_BYTES) return bad("El archivo supera el límite de 5 MB");
      csv = await file.text();
    } else {
      const body = await req.json().catch(() => null);
      const texto = typeof body?.csv === "string" ? body.csv : null;
      if (!texto) return bad("Envía multipart/form-data con campo «file» o JSON { csv: string }");
      csv = texto;
    }
    if (Buffer.byteLength(csv, "utf8") > MAX_BYTES) return bad("El contenido supera el límite de 5 MB");
    if (!csv.trim()) return bad("El archivo CSV está vacío");

    // ---- Parseo + cabeceras ----
    const filas = parsearCsv(csv);
    if (filas.length < 2) return bad("El CSV no contiene filas de datos (solo cabecera o vacío)");

    const cabeceras = filas[0]!.map(normalizarCabecera);
    const indice = new Map<string, number>();
    cabeceras.forEach((h, i) => {
      if (CABECERAS_CONOCIDAS.has(h) && !indice.has(h)) indice.set(h, i);
    });
    if (indice.size === 0) {
      return bad(
        "El CSV no tiene ninguna cabecera reconocida. Cabeceras soportadas: " +
        "código, tipo, marca, modelo, serie, uuid, etiqueta, estado, fase, proveedor, factura, " +
        "costo, moneda, fecha_compra, garantia, herramienta_remota, id_remoto, ubicacion, notas",
      );
    }
    if (!indice.has("codigo") && !indice.has("serie")) {
      return bad("El CSV necesita al menos una columna de identificación: «código» o «serie» (+ marca)");
    }

    // ---- Catálogos en memoria (una consulta por importación) ----
    const [monedas, proveedores] = await Promise.all([
      db.currency.findMany({ select: { code: true, active: true } }),
      db.supplier.findMany({ select: { id: true, name: true } }),
    ]);
    const monedasActivas = new Set(monedas.filter((m) => m.active).map((m) => m.code));
    const proveedorPorNombre = new Map<string, { id: string; name: string }>();
    for (const p of proveedores) proveedorPorNombre.set(p.name.trim().toLowerCase(), p);

    // Índice de identidad: código (lower) y serie|marca (lower) → activo.
    const todos = await db.asset.findMany({
      select: { id: true, code: true, serialNumber: true, brand: true, status: true, lifecycleStage: true },
    });
    const porCodigo = new Map<string, (typeof todos)[number]>();
    const porSerieMarca = new Map<string, (typeof todos)[number]>();
    for (const a of todos) {
      porCodigo.set(a.code.trim().toLowerCase(), a);
      if (a.serialNumber?.trim() && a.brand?.trim()) {
        porSerieMarca.set(`${a.serialNumber.trim().toLowerCase()}|${a.brand.trim().toLowerCase()}`, a);
      }
    }

    const resumen: ResumenImport = { created: 0, updated: 0, errors: [], filas: filas.length - 1, erroresOmitidos: 0 };
    const registrarError = (fila: number, motivo: string) => {
      if (resumen.errors.length < TOPE_ERRORES) resumen.errors.push({ fila, motivo });
      else resumen.erroresOmitidos += 1;
    };

    // ---- Procesamiento fila a fila ----
    for (let r = 1; r < filas.length; r++) {
      const fila = filas[r]!;
      const numeroFila = r + 1; // fila 1 = cabecera → datos desde la 2
      const motivoFila = `Importación CSV (fila ${numeroFila})`;

      try {
        const codigo = celda(fila, indice, "codigo");
        const tipo = celda(fila, indice, "tipo");
        const marca = celda(fila, indice, "marca");
        const modelo = celda(fila, indice, "modelo");
        const serie = celda(fila, indice, "serie");
        const uuid = celda(fila, indice, "uuid");
        const etiqueta = celda(fila, indice, "etiqueta");
        const estado = celda(fila, indice, "estado");
        const fase = celda(fila, indice, "fase");
        const proveedor = celda(fila, indice, "proveedor");
        const factura = celda(fila, indice, "factura");
        const costo = celda(fila, indice, "costo");
        const moneda = celda(fila, indice, "moneda");
        const fechaCompra = celda(fila, indice, "fecha_compra");
        const garantia = celda(fila, indice, "garantia");
        const herramienta = celda(fila, indice, "herramienta_remota");
        const idRemoto = celda(fila, indice, "id_remoto");
        const ubicacion = celda(fila, indice, "ubicacion");
        const notas = celda(fila, indice, "notas");

        // ---- Validaciones de catálogo ----
        if (tipo && !(tipo in ASSET_TYPES)) {
          registrarError(numeroFila, `tipo «${tipo}» no válido (usa: ${Object.keys(ASSET_TYPES).join(", ")})`);
          continue;
        }
        if (estado && !(estado in ASSET_STATUS)) {
          registrarError(numeroFila, `estado «${estado}» no válido (usa: ${Object.keys(ASSET_STATUS).join(", ")})`);
          continue;
        }
        if (fase && !(fase in LIFECYCLE_STAGES)) {
          registrarError(numeroFila, `fase «${fase}» no válida (usa: ${Object.keys(LIFECYCLE_STAGES).join(", ")})`);
          continue;
        }
        if (herramienta && !(herramienta in REMOTE_TOOLS)) {
          registrarError(numeroFila, `herramienta_remota «${herramienta}» no válida (usa: ${Object.keys(REMOTE_TOOLS).join(", ")})`);
          continue;
        }
        if (moneda && monedasActivas.size > 0 && !monedasActivas.has(moneda.toUpperCase())) {
          registrarError(numeroFila, `moneda «${moneda}» no está activa en el catálogo (activas: ${[...monedasActivas].join(", ")})`);
          continue;
        }
        const costoNum = costo != null ? parsearMonto(costo) : undefined;
        if (costo != null && costoNum == null) {
          registrarError(numeroFila, `costo «${costo}» no es un monto numérico válido`);
          continue;
        }
        const fechaCompraDate = fechaCompra != null ? parsearFecha(fechaCompra) : undefined;
        if (fechaCompra != null && !fechaCompraDate) {
          registrarError(numeroFila, `fecha_compra «${fechaCompra}» ilegible (usa ISO 2025-01-31 o 31/01/2025)`);
          continue;
        }
        const garantiaDate = garantia != null ? parsearFecha(garantia) : undefined;
        if (garantia != null && !garantiaDate) {
          registrarError(numeroFila, `garantia «${garantia}» ilegible (usa ISO 2025-01-31 o 31/01/2025)`);
          continue;
        }

        // ---- Proveedor por nombre (auto-crear si no existe) ----
        let supplierId: string | null | undefined;
        if (proveedor) {
          const clave = proveedor.toLowerCase();
          const existente = proveedorPorNombre.get(clave);
          if (existente) {
            supplierId = existente.id;
          } else {
            const nuevo = await db.supplier.create({ data: { name: proveedor, type: "hardware" } });
            proveedorPorNombre.set(clave, { id: nuevo.id, name: nuevo.name });
            supplierId = nuevo.id;
          }
        }

        // ---- Identidad: código → serie+marca ----
        const existente =
          (codigo ? porCodigo.get(codigo.toLowerCase()) : undefined) ??
          (serie && marca ? porSerieMarca.get(`${serie.toLowerCase()}|${marca.toLowerCase()}`) : undefined);

        if (existente) {
          // ================= ACTUALIZACIÓN =================
          const data: Prisma.AssetUncheckedUpdateInput = {};

          // FSM de fase: validar ANTES de tocar nada (transiciones inválidas
          // se rechazan completas — el admin corrige la fila o usa la API
          // de lifecycle, que es la vía normal).
          if (fase && fase !== existente.lifecycleStage) {
            if (!validarTransicion(existente.lifecycleStage, fase)) {
              registrarError(
                numeroFila,
                `fase «${fase}» rompe la FSM desde «${existente.lifecycleStage}» del activo ${existente.code} ` +
                  "(usa POST /api/assets/[id]/lifecycle para transiciones controladas)",
              );
              continue;
            }
          }
          if (uuid && uuid !== (todos.find((a) => a.id === existente.id)?.serialNumber ? undefined : undefined)) {
            // (verificación real de unicidad abajo — query puntual solo si cambia)
          }
          if (uuid) {
            const dup = await db.asset.findFirst({
              where: { uuid, id: { not: existente.id } },
              select: { code: true },
            });
            if (dup) {
              registrarError(numeroFila, `uuid «${uuid}» ya pertenece al activo ${dup.code}`);
              continue;
            }
            data.uuid = uuid;
          }

          if (tipo) data.type = tipo;
          if (marca) data.brand = marca;
          if (modelo) data.model = modelo;
          if (serie) data.serialNumber = serie;
          if (etiqueta) data.assetTag = etiqueta;
          if (estado) data.status = estado;
          if (fase) data.lifecycleStage = fase;
          if (supplierId !== undefined) data.supplierId = supplierId;
          if (factura) data.invoiceRef = factura;
          if (costoNum !== undefined) data.purchaseCost = costoNum;
          if (moneda) data.currency = moneda.toUpperCase();
          if (fechaCompraDate) data.purchaseDate = fechaCompraDate;
          if (garantiaDate) data.warrantyUntil = garantiaDate;
          if (herramienta) data.remoteTool = herramienta;
          if (idRemoto) data.remoteId = idRemoto;
          if (ubicacion) data.location = ubicacion;
          if (notas) data.notes = notas;

          // Eventos de historial (mismo $transaction que el update): fase y
          // estado solo si CAMBIAN — el timeline refleja la verdad.
          const eventos: Prisma.LifecycleEventUncheckedCreateInput[] = [];
          if (fase && fase !== existente.lifecycleStage) {
            eventos.push({
              assetId: existente.id,
              kind: "stage",
              fromValue: existente.lifecycleStage,
              toValue: fase,
              reason: motivoFila,
              actorId: guard.id,
            });
          }
          if (estado && estado !== existente.status) {
            eventos.push({
              assetId: existente.id,
              kind: "status",
              fromValue: existente.status,
              toValue: estado,
              reason: motivoFila,
              actorId: guard.id,
            });
          }

          const ops: Prisma.PrismaPromise<unknown>[] = [db.asset.update({ where: { id: existente.id }, data })];
          for (const ev of eventos) ops.push(db.lifecycleEvent.create({ data: ev }));
          await db.$transaction(ops);
          resumen.updated += 1;
        } else {
          // ================= CREACIÓN =================
          let code = codigo?.trim() ?? "";
          let creado: { id: string; code: string; serialNumber: string | null; brand: string | null; status: string; lifecycleStage: string } | null = null;
          for (let intento = 0; intento < 3; intento++) {
            try {
              const data: Prisma.AssetUncheckedCreateInput = {
                code: code || (await nextCode("AST", "asset")),
                type: tipo ?? "otro",
                brand: marca ?? null,
                model: modelo ?? null,
                serialNumber: serie ?? null,
                uuid: uuid ?? null,
                assetTag: etiqueta ?? null,
                status: estado ?? "en_uso",
                lifecycleStage: fase ?? "desplegado",
                supplierId: supplierId ?? null,
                invoiceRef: factura ?? null,
                purchaseCost: costoNum ?? null,
                currency: (moneda ?? "GTQ").toUpperCase(),
                purchaseDate: fechaCompraDate ?? null,
                warrantyUntil: garantiaDate ?? null,
                remoteTool: herramienta ?? null,
                remoteId: idRemoto ?? null,
                location: ubicacion ?? null,
                notes: notas ?? null,
              };
              if (uuid) {
                const dup = await db.asset.findFirst({ where: { uuid }, select: { code: true } });
                if (dup) {
                  registrarError(numeroFila, `uuid «${uuid}» ya pertenece al activo ${dup.code}`);
                  creado = null;
                  break;
                }
              }
              code = data.code ?? code;
              creado = await db.asset.create({ data, select: { id: true, code: true, serialNumber: true, brand: true, status: true, lifecycleStage: true } });
              break;
            } catch (e) {
              // Colisión de código único (AST-XXXX ya tomado por correlativo
              // desincronizado): regenerar y reintentar hasta 3 veces.
              const msg = e instanceof Error ? e.message : String(e);
              if (!msg.includes("Unique constraint")) throw e;
              code = ""; // fuerza nextCode en el siguiente intento
            }
          }
          if (creado) {
            porCodigo.set(creado.code.toLowerCase(), creado);
            if (creado.serialNumber?.trim() && creado.brand?.trim()) {
              porSerieMarca.set(
                `${creado.serialNumber.trim().toLowerCase()}|${creado.brand.trim().toLowerCase()}`,
                creado,
              );
            }
            resumen.created += 1;
          } else if (resumen.errors.length < TOPE_ERRORES && resumen.errors.every((x) => x.fila !== numeroFila)) {
            // creado=null sin error registrado (colisión persistente de código)
            registrarError(numeroFila, "No se pudo generar un código único AST-XXXX para la fila");
          }
        }
      } catch (e) {
        registrarError(numeroFila, e instanceof Error ? e.message : String(e));
      }
    }

    await logActivity({
      entity: "asset",
      entityId: "importacion",
      entityLabel: "Importación CSV",
      action: "importacion_csv",
      details: {
        creados: resumen.created, actualizados: resumen.updated,
        errores: resumen.errors.length + resumen.erroresOmitidos, filas: resumen.filas,
      },
    });

    return ok({ ...resumen, duracionMs: Date.now() - inicio });
  } catch (e) {
    return serverError(e);
  }
}
