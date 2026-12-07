/**
 * Nexo TI — chat-service · Presencia y "escribiendo…" (v3.0)
 *
 * Estado VOLÁTIL en memoria (plan §2.2): presencia, typing y rate-limiters se
 * reconstruyen solos con las reconexiones de los clientes tras un reinicio.
 * La identidad SIEMPRE es el userId de BD (nunca el socketId), de modo que
 * varias pestañas del mismo usuario cuentan como una sola presencia.
 */

interface PresenceEntry {
  name: string;
  sockets: Set<string>;
}

/** userId → entrada de presencia. */
const onlineByUser = new Map<string, PresenceEntry>();
/** socketId → userId (para limpiar al desconectar). */
const socketIndex = new Map<string, string>();

/** Registra un socket. Devuelve true si el usuario pasó de offline a online. */
export function addSocket(userId: string, name: string, socketId: string): boolean {
  const entry = onlineByUser.get(userId) ?? { name, sockets: new Set<string>() };
  const becameOnline = entry.sockets.size === 0;
  entry.name = name; // refresca el nombre por si cambió en BD
  entry.sockets.add(socketId);
  onlineByUser.set(userId, entry);
  socketIndex.set(socketId, userId);
  return becameOnline;
}

/**
 * Elimina un socket. Devuelve los datos del usuario SOLO si era su último
 * socket (pasó a offline); si conserva otras pestañas devuelve null.
 */
export function removeSocket(socketId: string): { userId: string; name: string } | null {
  const userId = socketIndex.get(socketId);
  if (!userId) return null;
  socketIndex.delete(socketId);
  const entry = onlineByUser.get(userId);
  if (!entry) return null;
  entry.sockets.delete(socketId);
  if (entry.sockets.size === 0) {
    onlineByUser.delete(userId);
    stopTypingAll(userId); // cortesía: nadie "escribe" estando desconectado
    return { userId, name: entry.name };
  }
  return null;
}

/** Cantidad de sockets vivos de un usuario (límite de pestañas, plan §8.8). */
export function socketsCount(userId: string): number {
  return onlineByUser.get(userId)?.sockets.size ?? 0;
}

export function isOnline(userId: string): boolean {
  const entry = onlineByUser.get(userId);
  return !!entry && entry.sockets.size > 0;
}

/** Lista de usuarios conectados (para presence:list). */
export function onlineList(): { userId: string; name: string }[] {
  return [...onlineByUser.entries()].map(([userId, entry]) => ({ userId, name: entry.name }));
}

// ---------- "escribiendo…" por canal (auto-stop 8 s) ----------

const TYPING_TIMEOUT_MS = 8_000;

const typingByChannel = new Map<string, Map<string, { name: string; timer: ReturnType<typeof setTimeout> }>>();
const typingChannelsByUser = new Map<string, Set<string>>();

/**
 * Marca al usuario como escribiendo en el canal. Devuelve true si es una señal
 * NUEVA (hay que difundirla); si ya estaba escribiendo solo refresca el
 * temporizador de auto-stop (anti-rebote) y devuelve false.
 */
export function startTyping(channelId: string, userId: string, name: string, onTimeout: () => void): boolean {
  let byUser = typingByChannel.get(channelId);
  if (!byUser) {
    byUser = new Map();
    typingByChannel.set(channelId, byUser);
  }
  const existing = byUser.get(userId);
  if (existing) {
    clearTimeout(existing.timer);
    existing.timer = setTimeout(onTimeout, TYPING_TIMEOUT_MS);
    return false;
  }
  byUser.set(userId, { name, timer: setTimeout(onTimeout, TYPING_TIMEOUT_MS) });
  let channels = typingChannelsByUser.get(userId);
  if (!channels) {
    channels = new Set();
    typingChannelsByUser.set(userId, channels);
  }
  channels.add(channelId);
  return true;
}

/** Deja de escribir. Devuelve el nombre si había estado activo (para difundir el stop). */
export function stopTyping(channelId: string, userId: string): { name: string } | null {
  const byUser = typingByChannel.get(channelId);
  const entry = byUser?.get(userId);
  if (!byUser || !entry) return null;
  clearTimeout(entry.timer);
  byUser.delete(userId);
  if (byUser.size === 0) typingByChannel.delete(channelId);
  const channels = typingChannelsByUser.get(userId);
  if (channels) {
    channels.delete(channelId);
    if (channels.size === 0) typingChannelsByUser.delete(userId);
  }
  return { name: entry.name };
}

/** Canales donde el usuario figura como escribiendo (limpieza al desconectar). */
export function typingChannels(userId: string): string[] {
  return [...(typingChannelsByUser.get(userId) ?? [])];
}

function stopTypingAll(userId: string): void {
  for (const channelId of typingChannels(userId)) {
    stopTyping(channelId, userId);
  }
}
