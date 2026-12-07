"use client";
/**
 * Nexo TI — Vista de Chat de la consola (v3.0, RF-63)
 *
 * Layout de dos columnas (móvil: lista → hilo):
 * - Izquierda: lista de canales (icono por tipo, preview del último mensaje,
 *   tiempo relativo y badge de no leídos; orden por lastMessageAt desc).
 * - Derecha: hilo del canal seleccionado (motor compartido chat/chat-thread).
 * - Diálogo "Nuevo chat": directo (directorio /api/chat/users) o canal de
 *   equipo (nombre + multi-select de miembros).
 * - La lista se refresca en vivo con message:new (badge/preview/orden) y la
 *   campana de notificaciones no se toca (use-chat emite nexoti:chat-notify).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  ArrowLeft, Hash, Loader2, MessagesSquare, Search, Ticket as TicketIcon, Users as UsersIcon,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { EmptyState, PageHeader } from "@/components/nexoti/page-parts";
// (v4.5.1, RF-129) ayuda contextual del módulo
import { ContextualHelp } from "@/components/nexoti/help/contextual-help";
import { apiGet, apiPost, initials } from "@/lib/nexoti/api";
import { useChat } from "@/lib/nexoti/use-chat";
import { cn } from "@/lib/utils";
import { ChatThread } from "@/components/nexoti/chat/chat-thread";
import { timeAgo, type ChatChannel, type ChatMessage, type ChatUser } from "@/components/nexoti/chat/types";

// ==================== Utilidades locales ====================

/** Icono según el tipo de canal: directo → Users, soporte → Ticket, equipo → Hash. */
function canalIcon(c: ChatChannel) {
  if (c.kind === "directo") return UsersIcon;
  if (c.directKey?.startsWith("support:")) return TicketIcon;
  return Hash;
}

/** Preview de una línea para la lista de canales. */
function previewCanal(c: ChatChannel): string {
  const lm = c.lastMessage;
  if (!lm) return "Sin mensajes todavía";
  if (lm.deleted) return "Mensaje eliminado";
  if (!lm.body) return "Adjunto";
  return lm.body;
}

/** Chip de avatar con punto de presencia (verde = en línea). */
function MemberAvatar({
  name, online, className,
}: { name: string; online: boolean; className?: string }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          className={cn(
            "relative flex h-7 w-7 shrink-0 select-none items-center justify-center rounded-full bg-muted text-[10px] font-bold text-muted-foreground ring-1 ring-border",
            className
          )}
          tabIndex={0}
        >
          {initials(name)}
          <span
            aria-hidden="true"
            className={cn(
              "absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-card",
              online ? "bg-emerald-500" : "bg-slate-400 dark:bg-slate-500"
            )}
          />
        </span>
      </TooltipTrigger>
      <TooltipContent>
        <span className="font-medium">{name}</span>
        <span className="ml-1 opacity-80">· {online ? "En línea" : "Desconectado"}</span>
      </TooltipContent>
    </Tooltip>
  );
}

// ==================== Vista principal ====================

export function ChatView() {
  const { session, socket, connected, error, onlineUsers, reconnect } = useChat();
  const qc = useQueryClient();

  const [selectedId, setSelectedId] = useState<string | null>(null);
  // Móvil: una sola columna visible (lista ⇄ hilo).
  const [pane, setPane] = useState<"list" | "thread">("list");
  const [newChatOpen, setNewChatOpen] = useState(false);

  const channelsQ = useQuery({
    queryKey: ["chat-channels"],
    queryFn: () => apiGet<{ data: ChatChannel[] }>("/api/chat/channels"),
  });
  const channels = useMemo(() => channelsQ.data?.data ?? [], [channelsQ.data]);

  // Canal efectivo: el elegido o, por defecto, el más reciente de la lista
  // (derivado en el render — sin efectos ni setState en cascada).
  const selected = useMemo(
    () => channels.find((c) => c.id === selectedId) ?? channels[0] ?? null,
    [channels, selectedId]
  );
  const selectedIdEfectivo = selected?.id ?? null;

  // Ref del canal abierto (para el listener global de message:new).
  const selectedIdRef = useRef(selectedIdEfectivo);
  useEffect(() => {
    selectedIdRef.current = selectedIdEfectivo;
  }, [selectedIdEfectivo]);

  // ---- Refresco en vivo de la lista (preview/badge/orden) con message:new ----
  useEffect(() => {
    if (!socket) return;
    const onNew = (m: ChatMessage) => {
      if (!m) return;
      const prev = qc.getQueryData<{ data: ChatChannel[] }>(["chat-channels"]);
      const idx = prev?.data.findIndex((c) => c.id === m.channelId) ?? -1;
      if (!prev || idx === -1) {
        // Canal que aún no tengo en la lista (me agregaron) → recargar.
        void qc.invalidateQueries({ queryKey: ["chat-channels"] });
        return;
      }
      const canal = prev.data[idx]!;
      const esAbierto = m.channelId === selectedIdRef.current;
      const esMio = m.author?.id === session?.id;
      const actualizado: ChatChannel = {
        ...canal,
        lastMessageAt: m.createdAt,
        unreadCount: esAbierto || esMio ? canal.unreadCount : canal.unreadCount + 1,
        lastMessage: {
          body: m.deleted ? "" : m.body,
          authorName: m.author?.name ?? "(usuario eliminado)",
          createdAt: m.createdAt,
          deleted: m.deleted,
        },
      };
      const data = [...prev.data];
      data.splice(idx, 1);
      data.unshift(actualizado); // el más reciente queda arriba
      qc.setQueryData(["chat-channels"], { ...prev, data });
    };
    socket.on("message:new", onNew);
    return () => {
      socket.off("message:new", onNew);
    };
  }, [socket, qc, session?.id]);

  /** Al marcar leído un canal se limpia su badge (lo llama el hilo). */
  const handleRead = useCallback(
    (channelId: string) => {
      qc.setQueryData<{ data: ChatChannel[] }>(["chat-channels"], (prev) =>
        prev
          ? { ...prev, data: prev.data.map((c) => (c.id === channelId ? { ...c, unreadCount: 0 } : c)) }
          : prev
      );
    },
    [qc]
  );

  /** Preview/orden de la lista cuando el hilo confirma envíos propios. */
  const handleThreadMessage = useCallback(
    (m: ChatMessage) => {
      if (!m || m.author?.id !== session?.id) return;
      qc.setQueryData<{ data: ChatChannel[] }>(["chat-channels"], (prev) => {
        if (!prev) return prev;
        const idx = prev.data.findIndex((c) => c.id === m.channelId);
        if (idx === -1) return prev;
        const canal = prev.data[idx]!;
        const actualizado: ChatChannel = {
          ...canal,
          lastMessageAt: m.createdAt,
          lastMessage: {
            body: m.deleted ? "" : m.body,
            authorName: m.author?.name ?? "(usuario eliminado)",
            createdAt: m.createdAt,
            deleted: m.deleted,
          },
        };
        const data = [...prev.data];
        data.splice(idx, 1);
        data.unshift(actualizado);
        return { ...prev, data };
      });
    },
    [qc, session?.id]
  );

  const abrirCanal = (id: string) => {
    setSelectedId(id);
    setPane("thread");
  };

  const totalNoLeidos = channels.reduce((acc, c) => acc + (c.unreadCount ?? 0), 0);

  // El chat interno de la consola es del personal de TI (los solicitantes usan
  // el widget de soporte del portal; el ítem de navegación ya está oculto).
  if (session?.role === "solicitante") {
    return (
      <>
        <PageHeader title="Chat" description="Mensajería interna del departamento de TI" />
        <EmptyState
          icon={<MessagesSquare />}
          title="Chat interno no disponible"
          description="El chat de la consola es para el personal de TI. Como solicitante puedes escribir al equipo desde el widget de soporte del Portal del cliente."
        />
      </>
    );
  }

  return (
    <>
      <PageHeader
        title="Chat"
        description="Mensajería interna en tiempo real del equipo de TI"
        actions={
          <>
            {totalNoLeidos > 0 && (
              <Badge variant="secondary" className="rounded-full px-2.5">
                {totalNoLeidos} sin leer
              </Badge>
            )}
            <span
              className={cn(
                "hidden items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium sm:inline-flex",
                connected
                  ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                  : "border-muted bg-muted/40 text-muted-foreground"
              )}
              role="status"
            >
              <span
                aria-hidden="true"
                className={cn("h-1.5 w-1.5 rounded-full", connected ? "bg-emerald-500" : "bg-muted-foreground")}
              />
              {connected ? "En vivo" : "Sin conexión"}
            </span>
            <Button onClick={() => setNewChatOpen(true)}>
              <MessagesSquare className="h-4 w-4" aria-hidden="true" />
              Nuevo chat
            </Button>
          <ContextualHelp modulo="chat" />
          </>
        }
      />

      <div
        className="grid h-[calc(100dvh-14rem)] min-h-[440px] overflow-hidden rounded-xl border bg-card shadow-sm md:grid-cols-[300px_1fr] lg:grid-cols-[320px_1fr]"
        role="region"
        aria-label="Chat interno"
      >
        {/* ---------- Columna izquierda: lista de canales ---------- */}
        <div
          className={cn(
            "flex h-full min-h-0 flex-col",
            pane === "thread" ? "hidden md:flex" : "flex"
          )}
          aria-label="Canales"
        >
          <div className="flex items-center gap-2 border-b px-3 py-2.5">
            <Search className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            <span className="text-xs font-medium text-muted-foreground">
              {channels.length} {channels.length === 1 ? "conversación" : "conversaciones"}
            </span>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto" aria-label="Lista de canales">
            {channelsQ.isLoading ? (
              <div className="space-y-2 p-3" aria-busy="true">
                {Array.from({ length: 4 }).map((_, i) => (
                  <Skeleton key={i} className="h-14 w-full rounded-lg" />
                ))}
              </div>
            ) : channelsQ.isError ? (
              <div className="p-4">
                <EmptyState
                  title="No se pudieron cargar los canales"
                  description={channelsQ.error instanceof Error ? channelsQ.error.message : undefined}
                  action={
                    <Button variant="outline" size="sm" onClick={() => void channelsQ.refetch()}>
                      Reintentar
                    </Button>
                  }
                />
              </div>
            ) : channels.length === 0 ? (
              <div className="p-4">
                <EmptyState
                  icon={<MessagesSquare />}
                  title="Sin conversaciones"
                  description="Inicia un chat directo o crea un canal de equipo con el botón «Nuevo chat»."
                />
              </div>
            ) : (
              channels.map((c) => {
                const Icon = canalIcon(c);
                const activo = c.id === selectedIdEfectivo;
                const online = c.kind === "directo" && c.members.some((m) => m.id !== session?.id && onlineUsers.has(m.id));
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => abrirCanal(c.id)}
                    aria-current={activo ? "true" : undefined}
                    className={cn(
                      "flex w-full items-start gap-2.5 border-b px-3 py-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                      activo ? "bg-accent" : "hover:bg-accent/60"
                    )}
                  >
                    <span className="relative mt-0.5 shrink-0">
                      <Icon
                        className={cn("h-4.5 w-4.5", activo ? "text-foreground" : "text-muted-foreground")}
                        aria-hidden="true"
                      />
                      {online && (
                        <span
                          aria-hidden="true"
                          className="absolute -bottom-0.5 -right-0.5 h-2 w-2 rounded-full bg-emerald-500"
                        />
                      )}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center justify-between gap-2">
                        <span className="truncate text-sm font-semibold">{c.name}</span>
                        <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">
                          {timeAgo(c.lastMessageAt ?? c.createdAt)}
                        </span>
                      </span>
                      <span className="mt-0.5 flex items-center justify-between gap-2">
                        <span className="min-w-0 truncate text-xs text-muted-foreground">{previewCanal(c)}</span>
                        {c.unreadCount > 0 && (
                          <span
                            aria-label={`${c.unreadCount} mensajes sin leer`}
                            className="flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-primary px-1.5 text-[11px] font-bold leading-none text-primary-foreground"
                          >
                            {c.unreadCount > 99 ? "99+" : c.unreadCount}
                          </span>
                        )}
                      </span>
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* ---------- Columna derecha: hilo ---------- */}
        <div className={cn("h-full min-h-0", pane === "list" ? "hidden md:block" : "block")}>
          {selected ? (
            <ChatThread
              key={selected.id}
              channel={selected}
              socket={socket}
              connected={connected}
              currentUserId={session?.id ?? ""}
              currentUserName={session?.name ?? ""}
              connectionError={error}
              onReconnect={reconnect}
              onRead={handleRead}
              onMessage={handleThreadMessage}
              header={
                <header className="flex items-center gap-2 border-b bg-card/70 px-2 py-2 sm:px-4">
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-9 shrink-0 md:hidden"
                    onClick={() => setPane("list")}
                    aria-label="Volver a la lista de canales"
                  >
                    <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                  </Button>
                  {(() => {
                    const Icon = canalIcon(selected);
                    return <Icon className="h-4.5 w-4.5 shrink-0 text-muted-foreground" aria-hidden="true" />;
                  })()}
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold">{selected.name}</p>
                    <p className="truncate text-[11px] text-muted-foreground">
                      {selected.kind === "directo"
                        ? selected.members.find((m) => m.id !== session?.id)?.name ?? "Directo"
                        : `${selected.members.length} miembros`}
                    </p>
                  </div>
                  {/* Miembros con presencia (escritorio) */}
                  <div className="hidden items-center pr-1 sm:flex" aria-label="Miembros del canal">
                    {selected.members.slice(0, 5).map((m) => (
                      <MemberAvatar
                        key={m.id}
                        name={m.name}
                        online={onlineUsers.has(m.id)}
                        className="-ml-1.5 first:ml-0"
                      />
                    ))}
                    {selected.members.length > 5 && (
                      <span className="-ml-1.5 flex h-7 w-7 items-center justify-center rounded-full bg-muted text-[10px] font-bold text-muted-foreground ring-1 ring-border first:ml-0">
                        +{selected.members.length - 5}
                      </span>
                    )}
                  </div>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-9 shrink-0"
                    onClick={() => setNewChatOpen(true)}
                    aria-label="Nuevo chat"
                    title="Nuevo chat"
                  >
                    <MessagesSquare className="h-4 w-4" aria-hidden="true" />
                  </Button>
                </header>
              }
            />
          ) : (
            <div className="flex h-full items-center justify-center p-6">
              <EmptyState
                icon={<MessagesSquare />}
                title="Selecciona una conversación"
                description="Elige un canal de la lista o inicia un nuevo chat con tu equipo."
              />
            </div>
          )}
        </div>
      </div>

      <NewChatDialog
        open={newChatOpen}
        onOpenChange={setNewChatOpen}
        onlineUsers={onlineUsers}
        currentUserId={session?.id ?? null}
        onCreated={(canal) => {
          void qc.invalidateQueries({ queryKey: ["chat-channels"] });
          abrirCanal(canal.id);
        }}
      />
    </>
  );
}

// ==================== Diálogo "Nuevo chat" ====================

function NewChatDialog({
  open, onOpenChange, onlineUsers, currentUserId, onCreated,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onlineUsers: ReadonlyMap<string, string>;
  currentUserId: string | null;
  onCreated: (canal: ChatChannel) => void;
}) {
  const [q, setQ] = useState("");
  const [tab, setTab] = useState<"directo" | "equipo">("directo");
  const [teamName, setTeamName] = useState("");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [creando, setCreando] = useState<string | null>(null);

  // Directorio de usuarios (agentes/admins ven todos; refetch al abrir).
  const usersQ = useQuery({
    queryKey: ["chat-users"],
    queryFn: () => apiGet<{ data: ChatUser[] }>("/api/chat/users"),
    enabled: open,
    staleTime: 60_000,
  });
  const usuarios = usersQ.data?.data ?? [];

  const filtrados = usuarios.filter((u) => {
    if (u.id === currentUserId) return false;
    const s = q.trim().toLowerCase();
    if (!s) return true;
    return (
      u.name.toLowerCase().includes(s) ||
      (u.username ?? "").toLowerCase().includes(s) ||
      u.email.toLowerCase().includes(s)
    );
  });

  const crear = async (kind: "directo" | "equipo", memberIds: string[], name?: string) => {
    if (creando) return;
    setCreando(kind);
    try {
      const res = await apiPost<{ data: ChatChannel; created: boolean }>("/api/chat/channels", {
        kind,
        memberIds,
        ...(kind === "equipo" && name ? { name } : {}),
      });
      toast.success(res.created ? (kind === "directo" ? "Conversación abierta" : "Canal creado") : "Conversación existente abierta");
      onCreated(res.data);
      onOpenChange(false);
      setQ("");
      setTeamName("");
      setSelectedIds([]);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "No se pudo crear la conversación");
    } finally {
      setCreando(null);
    }
  };

  const toggleMiembro = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Nuevo chat</DialogTitle>
          <DialogDescription>
            Escribe con una persona (directo) o crea un canal de equipo.
          </DialogDescription>
        </DialogHeader>

        <Tabs value={tab} onValueChange={(v) => setTab(v as "directo" | "equipo")}>
          <TabsList className="grid w-full grid-cols-2">
            <TabsTrigger value="directo">
              <UsersIcon className="mr-1.5 h-4 w-4" aria-hidden="true" /> Directo
            </TabsTrigger>
            <TabsTrigger value="equipo">
              <Hash className="mr-1.5 h-4 w-4" aria-hidden="true" /> Canal de equipo
            </TabsTrigger>
          </TabsList>

          <TabsContent value="directo" className="mt-4 space-y-3">
            <div className="relative">
              <Search className="absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
              <Input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Buscar persona por nombre, usuario o correo…"
                className="pl-8"
                aria-label="Buscar persona"
              />
            </div>
            <div className="max-h-72 overflow-y-auto rounded-lg border" aria-label="Directorio de personas">
              {usersQ.isLoading ? (
                <div className="space-y-2 p-3" aria-busy="true">
                  {Array.from({ length: 4 }).map((_, i) => (
                    <Skeleton key={i} className="h-10 w-full" />
                  ))}
                </div>
              ) : filtrados.length === 0 ? (
                <p className="p-4 text-center text-sm text-muted-foreground">
                  {q ? "Sin resultados para tu búsqueda." : "No hay personas disponibles."}
                </p>
              ) : (
                filtrados.map((u) => (
                  <button
                    key={u.id}
                    type="button"
                    disabled={creando !== null}
                    onClick={() => void crear("directo", [u.id])}
                    className="flex w-full items-center gap-2.5 border-b px-3 py-2 text-left transition-colors last:border-b-0 hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:opacity-50"
                  >
                    <span className="relative shrink-0">
                      <span
                        className={cn(
                          "flex h-8 w-8 items-center justify-center rounded-full text-xs font-bold ring-1",
                          u.isBot
                            ? "bg-emerald-100 text-emerald-700 ring-emerald-300 dark:bg-emerald-950 dark:text-emerald-300 dark:ring-emerald-800"
                            : "bg-muted text-muted-foreground ring-border"
                        )}
                      >
                        {u.isBot ? "AI" : initials(u.name)}
                      </span>
                      <span
                        aria-hidden="true"
                        className={cn(
                          "absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-card",
                          onlineUsers.has(u.id) ? "bg-emerald-500" : "bg-slate-400 dark:bg-slate-500"
                        )}
                      />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">
                        {u.name}
                        {u.isBot ? (
                          <span className="ml-1.5 inline-flex items-center gap-1 rounded-full bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">
                            asistente IA
                          </span>
                        ) : null}
                      </span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {u.username ? `@${u.username}` : u.email} · {u.isBot ? "responde al instante" : u.role}
                      </span>
                    </span>
                    {creando === "directo" && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-hidden="true" />}
                  </button>
                ))
              )}
            </div>
          </TabsContent>

          <TabsContent value="equipo" className="mt-4 space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="chat-team-name">Nombre del canal</Label>
              <Input
                id="chat-team-name"
                value={teamName}
                onChange={(e) => setTeamName(e.target.value)}
                placeholder="p. ej. Mesa de servicio — turno noche"
                maxLength={120}
              />
            </div>
            <div className="relative">
              <Search className="absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
              <Input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Buscar personas para invitar…"
                className="pl-8"
                aria-label="Buscar personas para invitar"
              />
            </div>
            <div className="max-h-56 overflow-y-auto rounded-lg border" aria-label="Personas disponibles">
              {filtrados.length === 0 ? (
                <p className="p-4 text-center text-sm text-muted-foreground">Sin resultados.</p>
              ) : (
                filtrados.map((u) => {
                  const marcado = selectedIds.includes(u.id);
                  return (
                    <button
                      key={u.id}
                      type="button"
                      aria-pressed={marcado}
                      onClick={() => toggleMiembro(u.id)}
                      className={cn(
                        "flex w-full items-center gap-2.5 border-b px-3 py-2 text-left transition-colors last:border-b-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                        marcado ? "bg-accent" : "hover:bg-accent/60"
                      )}
                    >
                      <span className="relative shrink-0">
                        <span className="flex h-8 w-8 items-center justify-center rounded-full bg-muted text-xs font-bold text-muted-foreground ring-1 ring-border">
                          {initials(u.name)}
                        </span>
                        <span
                          aria-hidden="true"
                          className={cn(
                            "absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-card",
                            onlineUsers.has(u.id) ? "bg-emerald-500" : "bg-slate-400 dark:bg-slate-500"
                          )}
                        />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium">{u.name}</span>
                        <span className="block truncate text-xs text-muted-foreground">
                          {u.username ? `@${u.username}` : u.email} · {u.role}
                        </span>
                      </span>
                      {marcado && (
                        <Badge variant="secondary" className="shrink-0 rounded-full px-2 text-[10px]">
                          Invitado
                        </Badge>
                      )}
                    </button>
                  );
                })
              )}
            </div>
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs text-muted-foreground">
                {selectedIds.length} {selectedIds.length === 1 ? "invitado" : "invitados"}
              </p>
              <Button
                onClick={() => void crear("equipo", selectedIds, teamName.trim())}
                disabled={!teamName.trim() || selectedIds.length === 0 || creando !== null}
              >
                {creando === "equipo" ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Hash className="h-4 w-4" aria-hidden="true" />
                )}
                Crear canal
              </Button>
            </div>
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}
