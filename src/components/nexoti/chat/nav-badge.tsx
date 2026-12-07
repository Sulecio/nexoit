"use client";
/**
 * Nexo TI — Chat interno · badge de no leídos para la navegación (v3.0, RF-63)
 *
 * Consulta GET /api/chat/channels (misma clave de caché que la vista de Chat,
 * así el badge y la lista comparten datos y se actualizan juntos) y suma los
 * unreadCount. Solo se renderiza cuando hay pendientes. Sondeo cada 30 s
 * (mismo ritmo que la campana de notificaciones).
 */
import { useQuery } from "@tanstack/react-query";
import { apiGet } from "@/lib/nexoti/api";
import type { ChatChannel } from "./types";

export function ChatNavBadge() {
  const channelsQ = useQuery({
    queryKey: ["chat-channels"],
    queryFn: () => apiGet<{ data: ChatChannel[] }>("/api/chat/channels"),
    refetchInterval: 30_000,
    staleTime: 15_000,
  });

  const unread =
    channelsQ.data?.data?.reduce((acc, c) => acc + (c.unreadCount ?? 0), 0) ?? 0;
  if (unread <= 0) return null;

  return (
    <span
      aria-label={`${unread} mensajes de chat sin leer`}
      className="ml-auto flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-white px-1.5 text-[10px] font-bold leading-none text-sidebar-primary"
    >
      {unread > 99 ? "99+" : unread}
    </span>
  );
}
