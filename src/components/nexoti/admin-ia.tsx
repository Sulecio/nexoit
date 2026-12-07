"use client";

/**
 * Nexo TI — Panel «Asistente IA» de Administración (v5.0, RF-181)
 * SPEC: download/NEXOTI-SPEC-v5.0.md
 *
 * Tres bloques:
 *  1. Interruptores y personalidad (ai.enabled, nexobot.enabled, tono, idioma,
 *     autonomía, cuota diaria, palabras clave de escalado) vía PUT /api/settings
 *     (claves ai. y nexobot. — aplican en caliente, sin reiniciar servicios).
 *  2. Uso de la IA (14 días: llamadas/errores/latencia media) sobre AiUsageLog.
 *  3. Actividad reciente del bot: últimos turnos (BotTurn) y acciones con
 *     efecto (BotActionLog) — la vista operativa «¿qué hizo Nexobot?».
 */
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Bot, Sparkles, Activity, Zap, AlertTriangle, Clock, MessageSquare, Wrench } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";

interface IaOverview {
  config: {
    aiEnabled: boolean;
    provider: string;
    quotaDaily: number;
    nexobotEnabled: boolean;
    nexobotTone: string;
    nexobotLanguage: string;
    nexobotAutonomy: number;
    nexobotEscalateKeywords: string[];
  };
  bot: { id: string; name: string; username: string; active: boolean } | null;
  uso: {
    porDia: { dia: string; llamadas: number; errores: number }[];
    total14d: number;
    errores14d: number;
    latenciaMediaMs: number | null;
  };
  acciones: {
    id: string;
    tool: string;
    targetType: string | null;
    result: string;
    createdAt: string;
    botUser: { name: string } | null;
    approver: { name: string } | null;
  }[];
  conversaciones: number;
  turnosRecientes: {
    id: string;
    role: string;
    content: string;
    latencyMs: number | null;
    createdAt: string;
    mode: string | null;
    status: string | null;
    usuario: string | null;
    canal: string | null;
  }[];
}

const AUTONOMIAS: { valor: number; titulo: string; desc: string }[] = [
  { valor: 0, titulo: "Solo sugerir", desc: "Nexobot no escribe mensajes; la IA solo asiste en borradores de tickets." },
  { valor: 1, titulo: "Responder L1", desc: "Responde de primer nivel con citas de la base de conocimiento y escala con prudencia." },
  { valor: 2, titulo: "Responder y clasificar", desc: "Además de responder, clasifica prioridad y categoría de los casos (requiere métricas limpias)." },
];

export default function AdminIa() {
  const qc = useQueryClient();
  const { data, isLoading } = useQuery<IaOverview>({
    queryKey: ["admin-ia"],
    queryFn: async () => {
      const r = await fetch("/api/admin/ia");
      if (!r.ok) throw new Error("No se pudo cargar");
      return r.json();
    },
  });

  const [aiEnabled, setAiEnabled] = useState(false);
  const [botEnabled, setBotEnabled] = useState(false);
  const [tone, setTone] = useState("formal");
  const [language, setLanguage] = useState("es");
  const [autonomy, setAutonomy] = useState(1);
  const [quota, setQuota] = useState(50);
  const [keywords, setKeywords] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!data) return;
    setAiEnabled(data.config.aiEnabled);
    setBotEnabled(data.config.nexobotEnabled);
    setTone(data.config.nexobotTone);
    setLanguage(data.config.nexobotLanguage);
    setAutonomy(data.config.nexobotAutonomy);
    setQuota(data.config.quotaDaily);
    setKeywords(data.config.nexobotEscalateKeywords.join(", "));
  }, [data]);

  async function guardar() {
    setSaving(true);
    try {
      const r = await fetch("/api/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ai_enabled: aiEnabled,
          nexobot_enabled: botEnabled,
          nexobot_tone: tone,
          nexobot_language: language,
          nexobot_autonomy: autonomy,
          ai_quota_daily: quota,
          nexobot_escalate_keywords: keywords,
        }),
      });
      if (!r.ok) {
        const j = (await r.json().catch(() => null)) as { error?: string } | null;
        throw new Error(j?.error ?? "No se pudo guardar");
      }
      toast.success("Configuración del asistente IA guardada", {
        description: "Los cambios aplican en caliente: el bot los adopta en su siguiente turno.",
      });
      void qc.invalidateQueries({ queryKey: ["admin-ia"] });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Error al guardar");
    } finally {
      setSaving(false);
    }
  }

  if (isLoading || !data) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-40 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  const maxDia = Math.max(1, ...data.uso.porDia.map((d) => d.llamadas));

  return (
    <div className="space-y-4">
      {/* Estado general */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Sparkles className="h-5 w-5 text-emerald-600" aria-hidden="true" />
            Asistente IA — Nexobot
          </CardTitle>
          <CardDescription>
            Capa de inteligencia artificial sobre la mesa de servicio: borradores para agentes,
            respuestas de primer nivel con citas de la base de conocimiento y atención del chat
            del portal. Proveedor: <Badge variant="secondary">{data.config.provider}</Badge>
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="flex items-start justify-between rounded-lg border p-4">
              <div className="space-y-0.5">
                <Label htmlFor="ai-enabled" className="text-sm font-medium">
                  Capa de IA
                </Label>
                <p className="text-xs text-muted-foreground">
                  Habilita el proveedor: borradores, resúmenes y el cerebro de Nexobot.
                  Desactivada, la aplicación funciona exactamente como sin IA.
                </p>
              </div>
              <Switch id="ai-enabled" checked={aiEnabled} onCheckedChange={setAiEnabled} />
            </div>
            <div className="flex items-start justify-between rounded-lg border p-4">
              <div className="space-y-0.5">
                <Label htmlFor="bot-enabled" className="text-sm font-medium">
                  Nexobot en el chat
                </Label>
                <p className="text-xs text-muted-foreground">
                  El asistente atiende los canales donde es miembro: conversaciones internas y el
                  chat de soporte del portal.
                </p>
              </div>
              <Switch id="bot-enabled" checked={botEnabled} onCheckedChange={setBotEnabled} />
            </div>
          </div>

          <Separator />

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="space-y-2">
              <Label htmlFor="tone">Tono</Label>
              <Select value={tone} onValueChange={setTone}>
                <SelectTrigger id="tone">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="formal">Formal</SelectItem>
                  <SelectItem value="cercano">Cercano</SelectItem>
                  <SelectItem value="tecnico">Técnico</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="lang">Idioma</Label>
              <Select value={language} onValueChange={setLanguage}>
                <SelectTrigger id="lang">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="es">Español</SelectItem>
                  <SelectItem value="en">Inglés</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="quota">Cuota diaria por usuario</Label>
              <Input
                id="quota"
                type="number"
                min={1}
                max={10000}
                value={quota}
                onChange={(e) => setQuota(Number.parseInt(e.target.value, 10) || 1)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="keywords">Palabras de escalado (coma)</Label>
              <Input
                id="keywords"
                value={keywords}
                placeholder="seguridad, pago, legal…"
                onChange={(e) => setKeywords(e.target.value)}
              />
            </div>
          </div>

          <div className="space-y-2">
            <Label>Autonomía de Nexobot</Label>
            <div className="grid gap-2 sm:grid-cols-3">
              {AUTONOMIAS.map((a) => (
                <button
                  key={a.valor}
                  type="button"
                  onClick={() => setAutonomy(a.valor)}
                  className={`rounded-lg border p-3 text-left transition-colors ${
                    autonomy === a.valor ? "border-emerald-500 bg-emerald-50 dark:bg-emerald-950/40" : "hover:bg-muted/50"
                  }`}
                >
                  <span className="block text-sm font-medium">{a.titulo}</span>
                  <span className="mt-0.5 block text-xs text-muted-foreground">{a.desc}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-muted-foreground">
              {data.bot ? (
                <>
                  Usuario sintético: <Badge variant="outline">{data.bot.username}</Badge> ·{" "}
                  {data.bot.active ? "activo" : "inactivo"} · {data.conversaciones} conversación(es) registradas
                </>
              ) : (
                "El usuario del bot se crea al guardar con Nexobot activado."
              )}
            </p>
            <Button onClick={guardar} disabled={saving}>
              {saving ? "Guardando…" : "Guardar configuración"}
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Uso de la IA */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Activity className="h-5 w-5 text-emerald-600" aria-hidden="true" />
            Uso de la IA (últimos 14 días)
          </CardTitle>
          <CardDescription>
            Cada llamada al proveedor queda en AiUsageLog: {data.uso.total14d} llamadas ·{" "}
            {data.uso.errores14d} errores · latencia media{" "}
            {data.uso.latenciaMediaMs != null ? `${data.uso.latenciaMediaMs} ms` : "—"}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="flex h-28 items-end gap-1" aria-hidden="true">
            {data.uso.porDia.map((d) => (
              <div key={d.dia} className="group relative flex-1">
                <div
                  className={`w-full rounded-t ${d.errores > 0 ? "bg-amber-400" : "bg-emerald-500/70"}`}
                  style={{ height: `${Math.max(4, (d.llamadas / maxDia) * 96)}px` }}
                  title={`${d.dia}: ${d.llamadas} llamadas, ${d.errores} errores`}
                />
              </div>
            ))}
          </div>
          <div className="mt-1 flex justify-between text-[10px] text-muted-foreground">
            <span>{data.uso.porDia[0]?.dia.slice(5)}</span>
            <span>hoy</span>
          </div>
        </CardContent>
      </Card>

      {/* Actividad del bot */}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <MessageSquare className="h-5 w-5 text-emerald-600" aria-hidden="true" />
              Turnos recientes
            </CardTitle>
            <CardDescription>Últimas intervenciones del asistente (BotTurn).</CardDescription>
          </CardHeader>
          <CardContent>
            {data.turnosRecientes.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                Sin turnos aún. Cuando alguien escriba en un canal con Nexobot, la conversación aparecerá aquí.
              </p>
            ) : (
              <ul className="max-h-96 space-y-3 overflow-y-auto pr-1">
                {data.turnosRecientes.map((t) => (
                  <li key={t.id} className="rounded-lg border p-3 text-sm">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                      <Badge variant={t.role === "bot" ? "default" : "secondary"}>{t.role}</Badge>
                      {t.mode === "l1" ? <Badge variant="outline">portal L1</Badge> : null}
                      {t.status === "escalada" ? (
                        <Badge variant="destructive" className="gap-1">
                          <AlertTriangle className="h-3 w-3" aria-hidden="true" /> escalada
                        </Badge>
                      ) : null}
                      <span>{t.usuario ?? "—"}</span>
                      {t.latencyMs != null ? (
                        <span className="inline-flex items-center gap-1">
                          <Clock className="h-3 w-3" aria-hidden="true" /> {t.latencyMs} ms
                        </span>
                      ) : null}
                      <span className="ml-auto">{new Date(t.createdAt).toLocaleString("es")}</span>
                    </div>
                    <p className="mt-1.5 line-clamp-3 whitespace-pre-wrap text-foreground/90">{t.content}</p>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Wrench className="h-5 w-5 text-emerald-600" aria-hidden="true" />
              Acciones con efecto (BotActionLog)
            </CardTitle>
            <CardDescription>
              Escrituras ejecutadas por el bot a través de herramientas (auditoría reforzada).
            </CardDescription>
          </CardHeader>
          <CardContent>
            {data.acciones.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                Sin acciones aún. Con autonomía «Responder L1» el bot solo conversa; las escrituras
                aparecen al subir la autonomía o cuando actúa vía MCP.
              </p>
            ) : (
              <ul className="max-h-96 space-y-2 overflow-y-auto pr-1">
                {data.acciones.map((a) => (
                  <li key={a.id} className="flex items-center justify-between gap-2 rounded-lg border p-2.5 text-sm">
                    <div className="min-w-0">
                      <span className="block truncate font-mono text-xs">{a.tool}</span>
                      <span className="text-xs text-muted-foreground">
                        {a.approver ? `aprobada por ${a.approver.name}` : "autónoma"} ·{" "}
                        {new Date(a.createdAt).toLocaleString("es")}
                      </span>
                    </div>
                    <Badge variant={a.result === "ok" ? "default" : "destructive"}>{a.result}</Badge>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>

      <p className="flex items-start gap-2 text-xs text-muted-foreground">
        <Bot className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        Degradación elegante: con la capa desactivada, la aplicación funciona exactamente igual que
        sin IA (RFC de la SPEC v5.0) y Nexobot pasa a modo ausente. Toda respuesta del bot lleva la
        firma «— Nexobot (asistente IA)» y el badge «IA».
      </p>
    </div>
  );
}
