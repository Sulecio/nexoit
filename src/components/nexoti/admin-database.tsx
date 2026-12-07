"use client";
// Nexo TI — Administración · Base de datos dual SQLite/MariaDB (v3.0, RF-62)
// Pestaña autónoma (sin props) de SOLO LECTURA y diagnóstico:
//  - Proveedor activo, paridad de esquemas, cliente MariaDB y archivo SQLite
//    (todo alimentado por GET /api/admin/database).
//  - Sección "Migración a MariaDB" con los comandos CLI copiables y la guía
//    resumida de 5 pasos. La migración NUNCA se ejecuta desde la UI: exige la
//    base de datos destino accesible y se lanza desde el terminal (CLI).
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  AlertTriangle, CheckCircle2, Copy, Database, FileText, HardDrive, Loader2,
  RefreshCw, Server, ShieldCheck, Terminal, XCircle,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { apiGet } from "@/lib/nexoti/api";
import { cn } from "@/lib/utils";

// ---------- Tipos (espejo de GET /api/admin/database) ----------

interface DatabaseInfo {
  provider: "sqlite" | "mariadb";
  appVersion: string;
  sqlite: { file: string | null; sizeBytes: number | null; wal: boolean };
  mariadb: { configured: boolean; urlMasked: string | null; clientGenerated: boolean };
  parity: { ok: boolean; modelsCompared: number; diffs: string[] };
  counts: { users: number; tickets: number; chatMessages: number };
}

interface CommandDef {
  cmd: string;
  title: string;
  description: string;
  tone: "neutral" | "primary" | "warning";
}

/** Comandos CLI del gestor (scripts/db-manager.ts) en orden de ejecución. */
const COMMANDS: CommandDef[] = [
  {
    cmd: "bun scripts/db-manager.ts sync",
    title: "1 · Sincronizar esquema",
    description: "Genera prisma/schema.mariadb.prisma desde schema.prisma (datasource mysql). Idempotente.",
    tone: "neutral",
  },
  {
    cmd: "bun scripts/db-manager.ts parity",
    title: "2 · Verificar paridad",
    description: "Compara los bloques model/enum de ambos esquemas. Debe terminar en verde antes de continuar.",
    tone: "neutral",
  },
  {
    cmd: "bun scripts/db-manager.ts generate",
    title: "3 · Generar clientes",
    description: "Regenera el cliente SQLite (node_modules) y el de MariaDB (generated/mariadb).",
    tone: "neutral",
  },
  {
    cmd: 'DATABASE_URL="mysql://usuario:clave@host:3306/nexoti" bun scripts/db-manager.ts push',
    title: "4 · Aplicar esquema (push)",
    description: "Crea las tablas en MariaDB. Requiere el servidor MariaDB accesible y las credenciales en la URL.",
    tone: "warning",
  },
  {
    cmd: "bun scripts/db-manager.ts migrate --dry-run",
    title: "5a · Plan de migración",
    description: "Imprime el orden topológico por FK y los conteos reales del origen, sin escribir nada.",
    tone: "primary",
  },
  {
    cmd: 'DATABASE_URL="mysql://usuario:clave@host:3306/nexoti" bun scripts/db-manager.ts migrate',
    title: "5b · Migrar datos",
    description: "Copia SQLite → MariaDB por lotes de 500 filas, conservando IDs y resolviendo autoreferencias en 2 pasadas.",
    tone: "warning",
  },
  {
    cmd: 'DATABASE_URL="mysql://usuario:clave@host:3306/nexoti" bun scripts/db-manager.ts verify',
    title: "5c · Verificar",
    description: "Conteos fila a fila origen vs destino y muestreo de User, Ticket y Setting.",
    tone: "primary",
  },
];

const GUIDE_STEPS = [
  "Sincroniza el esquema MariaDB (sync) y comprueba la paridad (parity) desde la raíz del repositorio.",
  "Genera ambos clientes Prisma (generate): el de la app y el dual de MariaDB.",
  "Levanta MariaDB y aplica el esquema con push, exportando DATABASE_URL con las credenciales reales.",
  "Revisa el plan con migrate --dry-run (orden topológico y conteos) y ejecuta la migración real.",
  "Verifica el resultado (verify) y, en el cutover, apunta DATABASE_URL de la app a mysql:// para activar el motor dual.",
];

function fmtBytes(n: number | null): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "—";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

// ---------- Tarjetas de estado ----------

function StatusCard({
  icon: Icon, title, description, children, tone = "neutral",
}: {
  icon: LucideIcon;
  title: string;
  description: string;
  children: React.ReactNode;
  tone?: "neutral" | "ok" | "bad";
}) {
  return (
    <Card className="gap-4">
      <CardHeader>
        <div
          className={cn(
            "flex size-10 items-center justify-center rounded-lg",
            tone === "ok"
              ? "bg-emerald-600/10 text-emerald-600"
              : tone === "bad"
                ? "bg-destructive/10 text-destructive"
                : "bg-primary/10 text-primary"
          )}
        >
          <Icon className="h-5 w-5" aria-hidden="true" />
        </div>
        <CardTitle className="text-sm">{title}</CardTitle>
        <CardDescription className="leading-relaxed">{description}</CardDescription>
      </CardHeader>
      <CardContent className="mt-auto space-y-1.5 text-sm">{children}</CardContent>
    </Card>
  );
}

function DataRow({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <span className="text-muted-foreground">{label}</span>
      <span className="text-right font-medium break-all">{value}</span>
    </div>
  );
}

// ---------- Fila de comando copiable ----------

function CommandRow({ def }: { def: CommandDef }) {
  const [copied, setCopied] = useState(false);
  const onCopy = async () => {
    try {
      await navigator.clipboard.writeText(def.cmd);
      setCopied(true);
      toast.success(`Comando copiado: ${def.cmd}`);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      toast.error("No se pudo copiar; selecciónalo manualmente");
    }
  };
  return (
    <li className="flex flex-col gap-2 rounded-lg border p-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0 space-y-1">
        <p className="text-sm font-medium">{def.title}</p>
        <code
          className={cn(
            "block overflow-x-auto whitespace-pre rounded bg-muted px-2 py-1 font-mono text-xs",
            def.tone === "warning" && "text-amber-700 dark:text-amber-400"
          )}
        >
          {def.cmd}
        </code>
        <p className="text-xs leading-relaxed text-muted-foreground">{def.description}</p>
      </div>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="shrink-0 gap-1.5"
        onClick={() => void onCopy()}
        aria-label={`Copiar comando: ${def.title}`}
      >
        {copied ? (
          <CheckCircle2 className="h-4 w-4 text-emerald-600" aria-hidden="true" />
        ) : (
          <Copy className="h-4 w-4" aria-hidden="true" />
        )}
        {copied ? "Copiado" : "Copiar"}
      </Button>
    </li>
  );
}

// ---------- Componente principal ----------

export function AdminDatabase() {
  const infoQ = useQuery({
    queryKey: ["admin-database"],
    queryFn: () => apiGet<DatabaseInfo>("/api/admin/database"),
  });

  if (infoQ.isLoading) {
    return (
      <div className="space-y-4" aria-busy="true">
        <Skeleton className="h-8 w-72" />
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-48 w-full rounded-xl" />
          ))}
        </div>
        <Skeleton className="h-96 w-full rounded-xl" />
      </div>
    );
  }

  if (infoQ.isError || !infoQ.data) {
    return (
      <Alert variant="destructive">
        <AlertTriangle className="h-4 w-4" aria-hidden="true" />
        <AlertTitle>Error al cargar el diagnóstico de base de datos</AlertTitle>
        <AlertDescription>
          {infoQ.error instanceof Error ? infoQ.error.message : "Inténtalo de nuevo."}
        </AlertDescription>
      </Alert>
    );
  }

  const info = infoQ.data;
  const isMariaDb = info.provider === "mariadb";

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-base font-semibold">Base de datos dual</h3>
          <p className="text-sm text-muted-foreground">
            Diagnóstico del soporte SQLite/MariaDB y herramienta de migración (RF-62 · v{info.appVersion}).
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={() => infoQ.refetch()}>
          <RefreshCw className="mr-2 h-4 w-4" aria-hidden="true" /> Actualizar
        </Button>
      </div>

      {/* ---- Tarjetas de estado ---- */}
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <StatusCard
          icon={Database}
          title="Proveedor activo"
          description="Motor que atiende la aplicación según DATABASE_URL."
          tone={isMariaDb ? "ok" : "neutral"}
        >
          <DataRow
            label="Motor"
            value={
              <Badge variant={isMariaDb ? "default" : "secondary"}>
                {isMariaDb ? "MariaDB" : "SQLite"}
              </Badge>
            }
          />
          <DataRow label="Versión de la app" value={`v${info.appVersion}`} />
          <DataRow
            label="Conteos"
            value={`${info.counts.users} usuarios · ${info.counts.tickets} tickets · ${info.counts.chatMessages} mensajes`}
          />
        </StatusCard>

        <StatusCard
          icon={info.parity.ok ? CheckCircle2 : XCircle}
          title="Paridad de esquema"
          description="Los bloques model/enum deben ser idénticos salvo el datasource."
          tone={info.parity.ok ? "ok" : "bad"}
        >
          {info.parity.ok ? (
            <p className="font-medium text-emerald-600 dark:text-emerald-400">
              En paridad · {info.parity.modelsCompared} modelos
            </p>
          ) : (
            <div className="space-y-1.5">
              <p className="font-medium text-destructive">
                Fuera de paridad · {info.parity.diffs.length}
                {info.parity.diffs.length >= 20 ? "+" : ""} diferencia(s)
              </p>
              <ul className="max-h-28 space-y-1 overflow-y-auto text-xs text-muted-foreground">
                {info.parity.diffs.map((d, i) => (
                  <li key={i} className="break-words">• {d}</li>
                ))}
              </ul>
            </div>
          )}
        </StatusCard>

        <StatusCard
          icon={Server}
          title="Cliente MariaDB"
          description="Cliente Prisma dual generado en generated/mariadb (RF-62)."
          tone={info.mariadb.clientGenerated ? "ok" : "bad"}
        >
          <DataRow
            label="Cliente"
            value={
              <Badge variant={info.mariadb.clientGenerated ? "default" : "destructive"}>
                {info.mariadb.clientGenerated ? "Generado" : "No generado"}
              </Badge>
            }
          />
          <DataRow
            label="DATABASE_URL"
            value={info.mariadb.configured ? info.mariadb.urlMasked : "No apunta a MariaDB (sqlite activo)"}
          />
          <p className="text-xs leading-relaxed text-muted-foreground">
            {info.mariadb.clientGenerated
              ? "La app cambiará de motor automáticamente cuando DATABASE_URL use mysql:// o mariadb://."
              : "Genera el cliente con: bun scripts/db-manager.ts generate"}
          </p>
        </StatusCard>

        <StatusCard
          icon={HardDrive}
          title="Archivo SQLite"
          description="Base de datos local en modo WAL (desarrollo y demo)."
          tone={info.sqlite.file ? "neutral" : "bad"}
        >
          <DataRow label="Ruta" value={info.sqlite.file ?? "No activo"} />
          <DataRow label="Tamaño" value={fmtBytes(info.sqlite.sizeBytes)} />
          <DataRow
            label="WAL"
            value={
              <Badge variant={info.sqlite.wal ? "secondary" : "outline"}>
                {info.sqlite.wal ? "Activo" : "Inactivo"}
              </Badge>
            }
          />
        </StatusCard>
      </div>

      {/* ---- Migración a MariaDB ---- */}
      <Card className="gap-4">
        <CardHeader>
          <div className="flex size-10 items-center justify-center rounded-lg bg-primary/10 text-primary">
            <Terminal className="h-5 w-5" aria-hidden="true" />
          </div>
          <CardTitle className="text-sm">Migración a MariaDB</CardTitle>
          <CardDescription className="leading-relaxed">
            Copia cada comando al terminal y ejecútalo desde la raíz del repositorio. Los comandos
            marcados en ámbar exigen la base de datos destino accesible.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <Alert>
            <ShieldCheck className="h-4 w-4" aria-hidden="true" />
            <AlertTitle>La migración se ejecuta desde la CLI</AlertTitle>
            <AlertDescription>
              <p>
                Esta pantalla es de diagnóstico y no lanza la migración: el traspaso de datos se
                realiza desde el terminal con la base de datos MariaDB destino accesible y las
                credenciales reales en <code className="rounded bg-muted px-1 font-mono text-xs">DATABASE_URL</code>.
                Cada lote es transaccional y la ejecución es reanudable.
              </p>
            </AlertDescription>
          </Alert>

          <ol className="space-y-2">
            {COMMANDS.map((def) => (
              <CommandRow key={def.cmd} def={def} />
            ))}
          </ol>

          <Separator />

          <div className="grid gap-4 lg:grid-cols-2">
            <div className="space-y-2">
              <h4 className="text-sm font-semibold">Guía rápida (5 pasos)</h4>
              <ol className="list-decimal space-y-1.5 pl-5 text-sm leading-relaxed text-muted-foreground">
                {GUIDE_STEPS.map((step, i) => (
                  <li key={i}>{step}</li>
                ))}
              </ol>
            </div>
            <div className="space-y-2">
              <h4 className="flex items-center gap-1.5 text-sm font-semibold">
                <FileText className="h-4 w-4" aria-hidden="true" /> Documentación de referencia
              </h4>
              <p className="text-sm leading-relaxed text-muted-foreground">
                Guía completa del cambio de motor, ajustes de tipos VARCHAR(191)/TEXT, orden de
                carga por dependencias FK y checklist de Go-Live en{" "}
                <span className="font-mono text-xs">download/NEXOTI-PLAN-MARIADB.md</span>{" "}
                (secciones 3, 11 y 14).
              </p>
              <p className="text-xs leading-relaxed text-muted-foreground">
                Alias npm:{" "}
                <code className="rounded bg-muted px-1 font-mono text-xs">bun run db:sync</code>,{" "}
                <code className="rounded bg-muted px-1 font-mono text-xs">db:parity</code>,{" "}
                <code className="rounded bg-muted px-1 font-mono text-xs">db:mariadb:generate</code>,{" "}
                <code className="rounded bg-muted px-1 font-mono text-xs">db:mariadb:migrate</code>,{" "}
                <code className="rounded bg-muted px-1 font-mono text-xs">db:status</code>.
              </p>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
