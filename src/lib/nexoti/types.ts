// Nexo TI — tipos de la API (alineados con Prisma, serializados a JSON)
// Prisma genera DateTime; en la API viajan como string ISO.

export interface Site {
  id: string; code: string; name: string; type: string; address?: string | null;
  city?: string | null; active: boolean; createdAt: string; updatedAt: string;
  _count?: { departments: number; users: number; assets: number; tickets: number };
}
export interface Department {
  id: string; name: string; siteId?: string | null; site?: Site | null;
  manager?: string | null; active: boolean; createdAt: string; updatedAt: string;
  _count?: { users: number; assets: number };
}
export interface User {
  id: string; name: string; email: string; role: string; position?: string | null;
  phone?: string | null; departmentId?: string | null; department?: Department | null;
  siteId?: string | null; site?: Site | null; active: boolean;
  organizationId?: string | null; organization?: Organization | null;
  createdAt: string; updatedAt: string;
  _count?: { assignedAssets: number; ticketsAssigned: number; tasksAssigned: number };
}
export interface Asset {
  id: string; code: string; type: string; brand?: string | null; model?: string | null;
  serialNumber?: string | null; specifications?: string | null; status: string;
  remoteTool?: string | null; remoteId?: string | null; osInstalls?: string | null; // (v4.0, RF-67/68)
  images?: string | null; // (v4.1, RF-72) JSON: [/api/files/<id>, …] hasta 5 fotos del activo
  purchaseDate?: string | null; purchaseCost?: number | null; currency: string;
  warrantyUntil?: string | null; notes?: string | null;
  assignedToId?: string | null; assignedTo?: User | null;
  departmentId?: string | null; department?: Department | null;
  siteId?: string | null; site?: Site | null; location?: string | null;
  // v5.1 (RF-189) — inventario vivo
  uuid?: string | null; assetTag?: string | null;
  supplierId?: string | null; supplier?: { id: string; name: string } | null;
  invoiceRef?: string | null; leaseEnd?: string | null;
  depreciationYears?: number | null; residualValue?: number | null;
  lifecycleStage: string; lastInventoryAt?: string | null; inventorySource?: string | null;
  // v5.1 (RF-200/203) — acceso remoto ampliado
  remoteToolNote?: string | null; remotePasswordEnc?: string | null; // enc nunca se expone al cliente: solo flag hasRemotePassword en APIs
  createdAt: string; updatedAt: string;
  _count?: { tickets: number; tasks: number };
}

// ---- v5.1 — Inventario vivo con agentes (RF-190..198, 202) ----

/** (v5.1, RF-190) Componente de hardware estructurado del activo. */
export interface AssetComponent {
  id: string; assetId: string; kind: string; name: string;
  detail?: string | null; serial?: string | null;
  createdAt: string; updatedAt: string;
}

/** (v5.1, RF-190) Software instalado (o histórico: uninstalledAt no nulo). */
export interface SoftwareInstallation {
  id: string; assetId: string; name: string; version?: string | null; publisher?: string | null;
  firstSeenAt: string; lastSeenAt: string; uninstalledAt?: string | null;
}

/** (v5.1, RF-190) Interfaz de red del activo (alimenta la fusión por MAC). */
export interface NetworkInterface {
  id: string; assetId: string; mac: string; name?: string | null;
  ips?: string | null; hostname?: string | null; lastSeenAt: string;
}

/** (v5.1, RF-194) Agente de inventario registrado. El token plano NO viaja: solo una vez al crear. */
export interface AgentRegistry {
  id: string; name: string; tokenPrefix: string; platform?: string | null; version?: string | null;
  assetId?: string | null; asset?: { id: string; code: string; type: string } | null;
  lastSeenAt?: string | null; lastReportAt?: string | null;
  blocked: boolean; blockedReason?: string | null;
  createdAt: string; updatedAt: string;
  _count?: { snapshots: number };
}

/** (v5.1, RF-195) Snapshot de inventario procesado. */
export interface InventorySnapshot {
  id: string; agentId?: string | null; assetId?: string | null;
  source: string; outcome: string; outcomeDetail?: string | null;
  createdAt: string;
}

/** (v5.1, RF-197) Fusión de activos trazada y reversible. */
export interface MergeLog {
  id: string; survivorId: string; absorbedId: string;
  survivor?: { id: string; code: string } | null;
  absorbed?: { id: string; code: string; type: string; brand?: string | null; model?: string | null } | null;
  score: number; rules?: string | null; mode: string; reviewedById?: string | null;
  state: string; revertedAt?: string | null; createdAt: string;
}

/** (v5.1, RF-191) Evento del historial de ciclo de vida del activo. */
export interface LifecycleEvent {
  id: string; assetId: string; kind: string; fromValue?: string | null; toValue?: string | null;
  reason?: string | null; actorId?: string | null;
  actor?: { id: string; name: string } | null;
  ticketId?: string | null; ticket?: { id: string; code: string; title: string } | null;
  cost?: number | null; createdAt: string;
}

/** (v5.1, RF-192) Evento de costo por activo. */
export interface CostEvent {
  id: string; assetId: string; kind: string; amount: number; currency: string; date: string;
  supplierId?: string | null; supplier?: { id: string; name: string } | null;
  reference?: string | null; notes?: string | null;
  createdById?: string | null; createdBy?: { id: string; name: string } | null;
  createdAt: string;
}

/** (v5.1, RF-192) Resumen financiero CALCULADO del activo (no se almacena). */
export interface AssetFinancials {
  purchaseCost?: number | null; currency: string;
  totalCostEvents: number; tco: number; // compra + Σ eventos de costo
  depreciationMonthly?: number | null; // (costo − residual) / (vida útil × 12)
  bookValue?: number | null; // costo − depreciación acumulada a fecha
  accumulatedDepreciation?: number | null;
  depreciationYears?: number | null; residualValue?: number | null;
  hasFullDepreciationData: boolean;
}

/** (v5.1, RF-202) Conexión remota auditada. */
export interface RemoteConnectionLog {
  id: string; assetId: string; userId?: string | null;
  user?: { id: string; name: string } | null;
  tool: string; origin: string; result: string; createdAt: string;
}

/** (v5.1, RF-199) KPIs del dashboard de inventario. */
export interface InventoryDashboard {
  total: number; withSnapshot30d: number; coveragePct: number;
  orphans: number; // descubiertos sin asignar (inventorySource no manual y sin assignedTo)
  pendingMerges: number; // pares en cola de revisión
  stale90d: number; // activos con lastInventoryAt > 90 días
  bySource: Array<{ source: string; count: number }>;
  recentChanges: Array<{ assetId: string; code: string; change: string; at: string }>;
}

// ---- Imágenes subidas (v4.1, RF-72/73) ----

/** Respuesta de POST /api/uploads (metadatos de la imagen guardada). */
export interface UploadedImage {
  id: string;
  url: string;      // /api/files/<id> — imagen optimizada (máx 1600px)
  thumbUrl: string; // /api/files/<id>?variant=thumb — miniatura 320px webp
  filename: string;
  size: number;
  width: number | null;
  height: number | null;
  deduped?: boolean; // true si el contenido ya existía (dedupe sha256)
}

/** URL de miniatura para una imagen almacenada (URLs externas intactas). */
export function thumbUrlFor(url: string): string {
  return url.startsWith("/api/files/") ? `${url}?variant=thumb` : url;
}

/** Parsea el JSON de Asset.images de forma segura: array de URLs válidas, máx 5. */
export function parseAssetImages(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((u): u is string => typeof u === "string" && /^\/api\/files\/[A-Za-z0-9]+$/.test(u.trim()))
      .map((u) => u.trim())
      .slice(0, 5);
  } catch {
    return [];
  }
}

// ---- Catálogo de sistemas operativos (v4.0, RF-68) ----

/** Familia de SO del catálogo administrable (p. ej. "Windows", "Linux"). */
export interface OsVersion {
  id: string; familyId: string; name: string; sortOrder: number; active: boolean;
}
export interface OsFamily {
  id: string; name: string; sortOrder: number; active: boolean;
  versions?: OsVersion[];
}

/** Entrada del snapshot que guarda cada activo en Asset.osInstalls (JSON). */
export interface OsInstall {
  familyId: string;
  family: string;
  versionId: string | null;
  version: string | null;
}

/** Parsea el JSON de osInstalls de forma segura; null si está vacío/corrupto. */
export function parseOsInstalls(raw: string | null | undefined): OsInstall[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter(
          (x): x is OsInstall =>
            !!x && typeof x.familyId === "string" && typeof x.family === "string"
          )
      : [];
  } catch {
    return [];
  }
}
export interface TicketComment {
  id: string; ticketId: string; authorId?: string | null; author?: User | null;
  body: string; isInternal: boolean; isSystem?: boolean; createdAt: string;
  // v4.4.6 (RF-117): adjuntos de esta respuesta
  attachments?: TicketAttachmentLink[];
}
/** v4.4.6 (RF-117): adjunto de ticket — enlace al archivo subido */
export interface TicketAttachmentLink {
  id: string; ticketId: string; commentId?: string | null; createdAt: string;
  upload: { id: string; filename: string; size: number; mime: string; storage: string };
}
export interface TicketTask {
  id: string; ticketId: string; title: string; done: boolean;
  doneAt?: string | null; dueAt?: string | null; sortOrder: number; createdAt: string;
}
// ---- Mesa de servicio (osTicket) ----
export interface HelpTopic {
  id: string; name: string; description?: string | null; active: boolean; isPublic: boolean;
  departmentId?: string | null; priority: string; slaPlanId?: string | null;
  slaPlan?: { id: string; name: string; graceHours: number } | null;
  autoRespond: boolean; sortOrder: number; formFields?: string | null;
  _count?: { tickets: number };
}
export interface SlaPlan {
  id: string; name: string; description?: string | null; graceHours: number;
  escalate: boolean; active: boolean; sortOrder: number;
  schedule?: string | null; // JSON SlaSchedule
  _count?: { helpTopics: number };
}
export interface Team {
  id: string; name: string; notes?: string | null; active: boolean;
  createdAt: string; updatedAt: string;
  members?: { id: string; user: { id: string; name: string; email: string; role: string; position?: string | null } }[];
  _count?: { tickets: number };
}
export interface CannedResponse {
  id: string; title: string; body: string; active: boolean; sortOrder: number;
  createdAt: string; updatedAt: string;
}
// v4.5.0 (RF-121): borrador de respuesta — personal (autosave) o compartido de equipo
export interface TicketDraft {
  id: string; ticketId: string;
  ownerKind: "usuario" | "equipo"; ownerId: string;
  body: string; updatedByName?: string | null;
  createdAt: string; updatedAt: string;
}
export interface TicketDraftsResponse {
  personal: TicketDraft | null;
  equipo: TicketDraft[];
}
// v4.5.0 (RF-123): módulo de texto "::" con visibilidad por depto/tema
export interface TextModule {
  id: string; keyword: string; title: string; body: string;
  departmentId?: string | null; department?: { id: string; name: string } | null;
  helpTopicId?: string | null; helpTopic?: { id: string; name: string } | null;
  active: boolean; createdById?: string | null;
  createdAt: string; updatedAt: string;
}
// v4.5.0 (RF-122): preferencias del usuario autenticado
export interface UserPreferences {
  signature?: string | null;
  notifyPrefs?: {
    asignacion?: boolean; comentarios?: boolean; escala?: boolean;
    resumen?: boolean; usarFirma?: boolean;
  } | null;
  emailLanguage?: string | null;
  language?: string | null; timezone?: string | null;
}
// v4.5.0 (RF-120): contrato del panel de contexto 360 del solicitante
export interface RequesterContext {
  requester: {
    id?: string; name: string; email?: string | null; position?: string | null;
    phone?: string | null; hasAccount: boolean;
  };
  organization?: { id: string; name: string; type?: string | null; active?: boolean } | null;
  stats: { total: number; abiertos: number; resueltos: number; csatPromedio: number | null };
  tickets: Array<{
    id: string; code: string; title: string; status: string; priority: string;
    slaDueAt?: string | null; csat?: number | null; createdAt: string;
  }>;
  assets: Array<{
    id: string; code: string; name: string; category?: string | null;
    estado?: string | null; siteName?: string | null;
  }>;
  totalAssets: number;
  pendientes: Array<{ id: string; code: string; title: string; status: string }>;
}
export interface TicketFilterRule {
  field: "fromEmail" | "subject" | "body";
  op: "contiene" | "igual" | "comienza" | "termina" | "regex" | "no_contiene";
  value: string;
}
export interface TicketFilterActions {
  priority?: string; departmentId?: string | null; teamId?: string | null;
  assigneeId?: string | null; helpTopicId?: string | null; reject?: boolean;
}
export interface TicketFilter {
  id: string; name: string; active: boolean; sortOrder: number;
  rules: string; actions: string; createdAt: string; updatedAt: string;
}
export interface EmailInbox {
  id: string; name: string; email: string; protocol: string;
  server?: string | null; port?: number | null; username?: string | null;
  pollMinutes: number; helpTopicId?: string | null;
  helpTopic?: { id: string; name: string } | null;
  active: boolean; lastFetchAt?: string | null; notes?: string | null;
  createdAt: string; updatedAt: string; configured?: boolean;
}
export interface EmailLog {
  id: string; messageId?: string | null; fromEmail: string; fromName?: string | null;
  toEmail?: string | null; subject: string; bodyPreview?: string | null;
  status: string; ticketId?: string | null; error?: string | null; createdAt: string;
}
export interface NotificationLog {
  id: string; type: string; toEmail: string; subject: string; body: string;
  ticketId?: string | null; createdAt: string;
}
// ---- Multimoneda ----
export interface Currency {
  id: string; code: string; name: string; symbol: string; rate: number;
  decimals: number; isDefault: boolean; active: boolean; sortOrder: number;
  createdAt: string; updatedAt: string; usage?: number;
}
export interface CurrenciesResponse {
  data: Currency[]; total: number; defaultCode: string;
}
export interface TicketEvent {
  id: string; ticketId: string; type: string; fromValue?: string | null;
  toValue?: string | null; byUser?: User | null; createdAt: string;
}
export interface Ticket {
  id: string; code: string; type: string; category?: string | null; title: string;
  description?: string | null; priority: string; status: string;
  // v4.5.0 (RF-124a): ejes ITIL — cuando ambos existen la prioridad se sugiere
  // desde la matriz configurada (Setting.priority_matrix)
  urgency?: string | null; impact?: string | null;
  requesterId?: string | null; requester?: User | null;
  // v4.4.6 (RF-118): solicitante libre + creador separado del solicitante
  requesterName?: string | null; requesterEmail?: string | null;
  createdById?: string | null; createdBy?: { id: string; name: string } | null;
  creationType?: string; // usuario | agente | administrador | sistema
  // (accessToken deliberadamente AUSENTE: el enlace privado nunca viaja al cliente)
  assigneeId?: string | null; assignee?: User | null;
  assetId?: string | null; asset?: Asset | null;
  siteId?: string | null; site?: Site | null;
  departmentId?: string | null; department?: Department | null;
  slaDueAt?: string | null; firstResponseAt?: string | null;
  resolvedAt?: string | null; closedAt?: string | null;
  createdAt: string; updatedAt: string;
  // ---- Extensión osTicket ----
  helpTopicId?: string | null; helpTopic?: HelpTopic | null;
  teamId?: string | null; team?: Team | null;
  source: string; sourceMeta?: string | null;
  customFields?: string | null;
  lastMessageAt?: string | null;
  escalated?: boolean; escalatedAt?: string | null;
  satisfactionRating?: number | null; satisfactionComment?: string | null; satisfactionAt?: string | null;
  // ---- Extensión osTicket 2.0 ----
  organizationId?: string | null; organization?: Organization | null;
  issueId?: string | null; issue?: Issue | null;
  mergedIntoId?: string | null; mergedInto?: { id: string; code: string } | null;
  mergedChildren?: { id: string; code: string }[];
  collaborators?: TicketCollaborator[];
  comments?: TicketComment[]; events?: TicketEvent[]; tasks?: TicketTask[];
  // v4.4.6 (RF-117): adjuntos de la descripción (commentId null) y respuestas
  attachments?: TicketAttachmentLink[];
  /** v4.4.6: solo en respuestas del portal (/api/portal/status) — adjuntos de la descripción */
  descriptionAttachments?: { id: string; filename: string; size: number; mime: string }[];
  _count?: { comments: number; tasks: number; collaborators: number };
  // ---- v4.8 bloque ITSM avanzado (RF-162/163/164/165) ----
  // RF-164: jerarquía padre-hijo (independiente de la fusión destructiva)
  parentId?: string | null;
  parent?: { id: string; code: string; title: string; status: string } | null;
  children?: { id: string; code: string; title: string; status: string }[];
  // RF-162: total registrado (suma de TicketTimeEntry, denormalizado)
  timeSpentMinutes?: number;
  // RF-165: minutos acumulados de SLA en pausa (solo pausas cerradas)
  slaPausedMinutes?: number;
  /** true si existe una SlaPause sin endedAt (el SLA está congelado) */
  pausaActiva?: boolean;
}
// ---- v4.8 bloque ITSM avanzado (RF-162/163/165) ----
/** (RF-162) Registro de tiempo trabajado en un ticket (1..1440 min) */
export interface TicketTimeEntry {
  id: string; ticketId: string;
  userId?: string | null; userName?: string | null;
  minutes: number; trabajo?: string | null;
  fecha: string; createdAt: string;
}
/** (RF-173) Solicitud de aprobación: pendiente | aprobado | rechazado.
 * `orden` (1..5) define el nivel de la cadena multinivel: mismo nivel =
 * aprobadores paralelos; los niveles superiores esperan a los inferiores. */
export interface TicketApproval {
  id: string; ticketId: string;
  approverId: string; approverName: string; approverEmail: string;
  estado: string; comentario?: string | null;
  orden?: number;
  decidedAt?: string | null; createdAt: string;
}
/** (RF-174) Estado del cronómetro del ticket (GET /api/tickets/[id]/timer):
 * `activo` describe quién lo corre y desde cuándo; `mio` si es del usuario. */
export interface TicketTimerState {
  activo: { userId: string; userName: string; startedAt: string } | null;
  mio: boolean;
}
/** (RF-173) Resumen de la cadena de aprobaciones (GET /api/tickets/[id]/approvals) */
export interface ApprovalsResumen {
  niveles: number;
  aprobados: number;
  rechazados: number;
  pendientes: number;
  completa: boolean;
}
/** (RF-165) Pausa del SLA — activa mientras endedAt sea null */
export interface SlaPause {
  id: string; ticketId: string; motivo: string;
  startedAt: string; endedAt?: string | null;
}
export interface InfraItem {
  id: string; name: string; kind: string; environment: string; criticality: string;
  status: string; host?: string | null; ipAddress?: string | null; provider?: string | null;
  version?: string | null; responsibleUserId?: string | null; responsibleUser?: User | null;
  supplierId?: string | null; supplier?: Supplier | null;
  siteId?: string | null; site?: Site | null;
  parentId?: string | null; parent?: InfraItem | null; children?: InfraItem[];
  certificateExpiresAt?: string | null; lastBackupAt?: string | null;
  recoveryProcedure?: string | null; notes?: string | null; config?: string | null;
  createdAt: string; updatedAt: string;
  _count?: { children: number; tasks: number };
}
export interface Project {
  id: string; code: string; name: string; description?: string | null; status: string;
  priority: string; managerId?: string | null; manager?: User | null;
  startDate?: string | null; endDate?: string | null; progress: number;
  siteId?: string | null; site?: Site | null;
  createdAt: string; updatedAt: string;
  // ---- v4.2 Planificación (Gantt/CPM) ----
  workingDays?: string; holidays?: string | null; budgetBAC?: number | null; hourlyRate?: number | null;
  baselineLockedAt?: string | null;
  tasks?: Task[]; dependencies?: TaskDependency[];
  _count?: { tasks: number; dependencies: number };
}
export interface Task {
  id: string; title: string; description?: string | null; type: string; status: string;
  priority: string; assigneeId?: string | null; assignee?: User | null;
  dueDate?: string | null; completedAt?: string | null; hoursSpent?: number | null;
  recurrence: string; notes?: string | null; projectId?: string | null; project?: Project | null;
  assetId?: string | null; asset?: Asset | null;
  infraItemId?: string | null; infraItem?: InfraItem | null;
  siteId?: string | null; createdAt: string; updatedAt: string;
  // ---- v4.2 Planificación (Gantt/CPM) ----
  durationValue?: number | null; durationUnit?: string | null;
  actualStart?: string | null; progressPct?: number; isMilestone?: boolean;
  parentId?: string | null; parent?: Task | null; children?: Task[];
  baselineStart?: string | null; baselineFinish?: string | null;
  constraintType?: string | null; constraintDate?: string | null;
  // ---- v4.3 PERT/EVM ----
  optimistic?: number | null; mostLikely?: number | null; pessimistic?: number | null;
  budgetCost?: number | null; actualCost?: number | null;
  predecessors?: TaskDependency[]; successors?: TaskDependency[];
}

// ---- v4.2 Planificación (Gantt/CPM) ----
/** Arista tipada del grafo de tareas de un mismo proyecto (RF-79). */
export interface TaskDependency {
  id: string; predecessorId: string; successorId: string;
  type: string; lagDays: number; projectId: string;
}
export interface AccessRequest {
  id: string; type: string; systemName: string; justification?: string | null;
  status: string; requesterId?: string | null; requester?: User | null;
  approvedById?: string | null; approvedBy?: User | null;
  implementedAt?: string | null; createdAt: string; updatedAt: string;
}
export interface Supplier {
  id: string; name: string; type: string; contactName?: string | null; email?: string | null;
  phone?: string | null; notes?: string | null; active: boolean;
  createdAt: string; updatedAt: string;
  _count?: { contracts: number; licenses: number };
}
export interface Contract {
  id: string; supplierId?: string | null; supplier?: Supplier | null; name: string;
  type: string; contractNumber?: string | null; startDate?: string | null; endDate?: string | null;
  cost?: number | null; currency: string; billingCycle: string; autoRenew: boolean;
  status: string; nextRenewalAt?: string | null; notes?: string | null;
  createdAt: string; updatedAt: string;
  _count?: { licenses: number };
}
export interface License {
  id: string; softwareName: string; type: string; totalSeats: number; usedSeats: number;
  purchaseDate?: string | null; expiresAt?: string | null; cost?: number | null;
  currency: string; supplierId?: string | null; supplier?: Supplier | null;
  contractId?: string | null; contract?: Contract | null; notes?: string | null;
  createdAt: string; updatedAt: string;
}
export interface ActivityLog {
  id: string; entity: string; entityId: string; entityLabel?: string | null;
  action: string; details?: string | null; byUser?: User | null; createdAt: string;
}

// ---- Organizaciones (estilo osTicket orgs) ----
// (v4.1.1, RF-76) Dirección de la organización: hecho multivaluado en tabla
// propia (4FN) — matriz, fiscal, sucursales, almacenes…
export interface OrgAddress {
  id: string; orgId: string;
  label: string; line1: string; line2?: string | null;
  city?: string | null; state?: string | null; postalCode?: string | null; country?: string | null;
  isDefault: boolean; createdAt: string; updatedAt: string;
}

export interface Organization {
  id: string; name: string; account?: string | null; notes?: string | null;
  taxId?: string | null; country?: string | null;
  phone?: string | null; email?: string | null; website?: string | null;
  // v4.9 (RF-176): tope mensual de consumo de API (null = sin presupuesto)
  presupuestoMensual?: number | null;
  active: boolean; createdAt: string; updatedAt: string;
  addresses?: OrgAddress[];
  users?: { id: string; name: string; email: string; role: string; position?: string | null }[];
  tickets?: Ticket[];
  _count?: { users: number; tickets: number };
}

// ---- Base de conocimiento (estilo osTicket FAQ/KB) ----
export interface KbCategory {
  id: string; name: string; description?: string | null; icon?: string | null;
  isPublic: boolean; sortOrder: number; createdAt: string; updatedAt: string;
  _count?: { articles: number };
}
export interface KbArticle {
  id: string; title: string; summary?: string | null; body: string;
  categoryId?: string | null; category?: { id: string; name: string } | null;
  status: string; featured: boolean; views: number;
  tags?: string | null; createdAt: string; updatedAt: string;
}

// ---- Issues / página de estado (osTicket 2.0 Status Page) ----
export interface IssueUpdate {
  id: string; issueId: string; status: string; message: string; createdAt: string;
}
export interface Issue {
  id: string; code: string; title: string; description?: string | null;
  status: string; severity: string; impact?: string | null;
  services?: string | null; // JSON: [{name, status}]
  startedAt: string; resolvedAt?: string | null; createdAt: string; updatedAt: string;
  updates?: IssueUpdate[];
  tickets?: Ticket[];
  _count?: { updates: number; tickets: number };
}
export interface IssueService { name: string; status: string }

// ---- Vistas guardadas (osTicket 2.0 View Builder) ----
export interface SavedViewFilters {
  q?: string; status?: string; priority?: string; siteId?: string;
  departmentId?: string; assigneeId?: string; source?: string; overdue?: number;
}
export interface SavedView {
  id: string; name: string; entity: string;
  filters: string; // JSON SavedViewFilters
  columns: string; // JSON string[] (subset de TICKET_COLUMNS)
  sortBy: string; sortDir: string; isShared: boolean;
  userId?: string | null; createdAt: string; updatedAt: string;
}

// ---- Plantillas de correo editables (estilo osTicket) ----
export interface EmailTemplate {
  id: string; type: string; name: string; subject: string; body: string;
  active: boolean; updatedAt: string;
}

// ---- Reglas de baneo (estilo osTicket banlist) ----
export interface BanRule {
  id: string; type: string; pattern: string; reason?: string | null;
  active: boolean; createdAt: string;
}

// ---- Colaboradores CC (estilo osTicket thread collaborators) ----
export interface TicketCollaborator {
  id: string; ticketId: string; name: string; email: string; createdAt: string;
}

// ---- Horario laboral SLA ----
export interface SlaSchedule {
  timezone: string;
  days: number[]; // 0=domingo .. 6=sábado
  start: string; // "08:00"
  end: string; // "17:00"
  holidays: string[]; // "YYYY-MM-DD"
}

// Dashboard
export interface DashboardData {
  tickets: {
    total: number; abiertos: number; enProgreso: number; pendientesUsuario: number;
    resueltos: number; cerrados: number; vencidos: number; criticosAbiertos: number;
    porEstado: { name: string; value: number }[];
    porPrioridad: { name: string; value: number }[];
    porSede: { name: string; value: number }[];
    porCategoria: { name: string; value: number }[];
    porFuente: { name: string; value: number }[];
    cargaAgentes: { name: string; abiertos: number; resueltos: number }[];
    tiempoMedioRespuestaHrs: number | null;
    tiempoMedioResolucionHrs: number | null;
    creadosPorMes: { name: string; value: number }[];
    satisfaccionPromedio: number | null;
    satisfaccionTotal: number;
    slaCumplimiento: number | null;
    escalados: number;
    sinAsignar: number;
  };
  emails: { recibidos: number; procesados: number; rechazados: number; duplicados: number; errores: number; hoy: number };
  assets: {
    total: number; enUso: number; stock: number; mantenimiento: number;
    porTipo: { name: string; value: number }[];
    porSede: { name: string; value: number }[];
    porRenovar: number; // antigüedad >= 4 años
  };
  infra: { total: number; caidos: number; degradados: number; certificadosPorVencer: number; criticos: number };
  tareas: { pendientes: number; vencidas: number; recurrentesPendientes: number; completadasMes: number };
  proyectos: { activos: number; completados: number; enRiesgo: number; promedioProgreso: number };
  accesos: { pendientes: number };
  costos: {
    mensualContratos: number; anualContratos: number; anualLicencias: number;
    porSede: { name: string; value: number }[];
  };
  vencimientos: {
    contratos: { id: string; name: string; endDate: string; daysLeft: number; status: string }[];
    licencias: { id: string; softwareName: string; expiresAt: string; daysLeft: number }[];
    certificados: { id: string; name: string; certificateExpiresAt: string; daysLeft: number }[];
  };
  actividad: ActivityLog[];
  mantenimientosCumplimiento: number; // % tareas recurrentes de mantenimiento hechas a tiempo
}

// Listado genérico con metadatos
export interface ListResponse<T> { data: T[]; total: number }
