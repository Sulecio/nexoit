"use client";
// Nexo TI — Importación masiva de activos por CSV (v5.1, RF-193 · UI de T5115)
// Dialog con: selección de archivo .csv, plantilla de ejemplo generada EN EL
// CLIENTE (Blob con las cabeceras en español que acepta /api/assets/import),
// POST del contenido y resumen {creados, actualizados, errores por fila}.
// Solo administradores (la API es requireAdmin; el botón también se gatea).
import { useRef, useState } from "react";
import { CircleCheckBig, Download, FileSpreadsheet, Loader2, TriangleAlert, Upload } from "lucide-react";
import { toast } from "sonner";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { apiPost } from "@/lib/nexoti/api";

/** Resumen de POST /api/assets/import (fuente de verdad: la ruta). */
interface ImportarResult {
  created: number;
  updated: number;
  errors: Array<{ fila: number; motivo: string }>;
  filas: number;
  erroresOmitidos: number;
  duracionMs?: number;
}

/** Cabeceras EXACTAS (en español) que reconoce el parser de /api/assets/import. */
const CABECERAS_PLANTILLA = [
  "código", "tipo", "marca", "modelo", "serie", "uuid", "etiqueta", "estado", "fase",
  "proveedor", "factura", "costo", "moneda", "fecha_compra", "garantia",
  "herramienta_remota", "id_remoto", "ubicacion", "notas",
].join(",");

const FILAS_EJEMPLO = [
  ["AST-9001", "laptop", "Dell", "Latitude 5440", "SN-DEMO-001", "", "GT-0001", "en_uso", "desplegado",
    "Dell Guatemala", "FAC-2025-001", "12500", "GTQ", "2025-01-15", "2028-01-15",
    "rustdesk", "123456789", "Oficina central - piso 2", "Laptop de dirección"].join(","),
  ["", "impresora", "HP", "LaserJet M404", "SN-DEMO-002", "", "", "stock", "recibido",
    "", "", "", "", "", "",
    "", "", "Bodega de resguardo", ""].join(","),
].join("\n");

/** Descarga la plantilla de ejemplo (se genera en el cliente con Blob). */
function descargarPlantilla() {
  const csv = `${CABECERAS_PLANTILLA}\n${FILAS_EJEMPLO}\n`;
  const blob = new Blob([`\uFEFF${csv}`], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "plantilla-activos-nexoti.csv";
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  toast.info("Plantilla descargada", {
    description: "Las cabeceras son opcionales y aceptan coma o punto y coma como separador.",
  });
}

interface AssetImportDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Se llama tras una importación con filas procesadas (refresca la lista). */
  onImported: () => void;
}

export function AssetImportDialog({ open, onOpenChange, onImported }: AssetImportDialogProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [nombreArchivo, setNombreArchivo] = useState("");
  const [contenido, setContenido] = useState("");
  const [pendiente, setPendiente] = useState(false);
  const [resultado, setResultado] = useState<ImportarResult | null>(null);

  const limpiar = () => {
    setNombreArchivo("");
    setContenido("");
    setResultado(null);
    if (inputRef.current) inputRef.current.value = "";
  };

  const cerrar = (abierto: boolean) => {
    if (!abierto) limpiar();
    onOpenChange(abierto);
  };

  const elegirArchivo = async (file: File | null) => {
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      toast.error("El archivo supera el límite de 5 MB");
      return;
    }
    const texto = await file.text();
    setNombreArchivo(file.name);
    setContenido(texto);
    setResultado(null);
  };

  const importar = async () => {
    if (!contenido.trim()) {
      toast.error("Selecciona primero un archivo CSV");
      return;
    }
    setPendiente(true);
    try {
      const res = await apiPost<ImportarResult>("/api/assets/import", { csv: contenido });
      setResultado(res);
      const conCambios = res.created > 0 || res.updated > 0;
      if (conCambios) {
        toast.success(`Importación lista: ${res.created} creados, ${res.updated} actualizados`, {
          description: res.errors.length > 0 ? `${res.errors.length} filas con error — revisa el detalle.` : undefined,
        });
        onImported();
      } else if (res.errors.length > 0) {
        toast.warning("La importación no procesó ninguna fila", {
          description: "Revisa los errores por fila en el detalle.",
        });
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "No se pudo importar el CSV");
    } finally {
      setPendiente(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={cerrar}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Importar activos desde CSV</DialogTitle>
          <DialogDescription>
            Crea o actualiza activos en lote. La identidad se resuelve por
            <span className="font-medium"> código</span> o
            <span className="font-medium"> serie + marca</span>; las celdas vacías no
            modifican el valor existente.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {/* ---- Selección de archivo + plantilla ---- */}
          <div className="space-y-2">
            <div className="flex flex-col gap-2 sm:flex-row">
              <Input
                ref={inputRef}
                type="file"
                accept=".csv,text/csv"
                aria-label="Archivo CSV de activos"
                className="flex-1"
                onChange={(e) => void elegirArchivo(e.target.files?.[0] ?? null)}
                disabled={pendiente}
              />
              <Button
                type="button"
                variant="outline"
                onClick={descargarPlantilla}
                disabled={pendiente}
                className="shrink-0"
              >
                <Download className="mr-2 h-4 w-4" aria-hidden="true" /> Plantilla
              </Button>
            </div>
            {nombreArchivo && (
              <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <FileSpreadsheet className="h-3.5 w-3.5" aria-hidden="true" />
                {nombreArchivo} ({(new Blob([contenido]).size / 1024).toFixed(1)} KB)
              </p>
            )}
          </div>

          <Alert>
            <Upload className="h-4 w-4" aria-hidden="true" />
            <AlertTitle>Cabeceras reconocidas (opcionales, orden libre)</AlertTitle>
            <AlertDescription className="text-xs leading-relaxed">
              código, tipo, marca, modelo, serie, uuid, etiqueta, estado, fase, proveedor,
              factura, costo, moneda, fecha_compra, garantia, herramienta_remota, id_remoto,
              ubicacion, notas. Fechas ISO (2025-01-31) o latinas (31/01/2025); separador
              coma o punto y coma.
            </AlertDescription>
          </Alert>

          {/* ---- Resumen del resultado ---- */}
          {resultado && (
            <div className="space-y-3 rounded-lg border p-3">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="secondary" className="gap-1">
                  <CircleCheckBig className="h-3 w-3" aria-hidden="true" />
                  {resultado.created} creados
                </Badge>
                <Badge variant="secondary" className="gap-1">
                  <CircleCheckBig className="h-3 w-3" aria-hidden="true" />
                  {resultado.updated} actualizados
                </Badge>
                <Badge variant={resultado.errors.length > 0 ? "destructive" : "outline"} className="gap-1">
                  <TriangleAlert className="h-3 w-3" aria-hidden="true" />
                  {resultado.errors.length + resultado.erroresOmitidos} con error
                </Badge>
                <span className="ml-auto text-xs text-muted-foreground">
                  {resultado.filas} filas de datos
                </span>
              </div>

              {resultado.errors.length > 0 && (
                <div>
                  <p className="mb-1.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">
                    Errores por fila
                  </p>
                  <ul className="max-h-48 space-y-1.5 overflow-y-auto pr-1 text-xs">
                    {resultado.errors.map((err) => (
                      <li
                        key={`${err.fila}-${err.motivo}`}
                        className="flex gap-2 rounded-md border bg-muted/40 px-2 py-1.5"
                      >
                        <span className="shrink-0 font-mono font-semibold text-destructive">
                          Fila {err.fila}
                        </span>
                        <span className="min-w-0 text-muted-foreground">{err.motivo}</span>
                      </li>
                    ))}
                    {resultado.erroresOmitidos > 0 && (
                      <li className="px-2 text-muted-foreground">
                        … y {resultado.erroresOmitidos} errores más (listado acotado).
                      </li>
                    )}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>

        <DialogFooter className="gap-2 sm:gap-0">
          <Button type="button" variant="outline" onClick={() => cerrar(false)} disabled={pendiente}>
            Cerrar
          </Button>
          <Button type="button" onClick={() => void importar()} disabled={pendiente || !contenido.trim()}>
            {pendiente && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
            Importar CSV
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
