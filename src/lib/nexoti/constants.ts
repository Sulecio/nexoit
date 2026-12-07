// Nexo TI — catálogos, etiquetas y colores (fuente única)
// Los valores deben coincidir con prisma/schema.prisma

export type Option = { value: string; label: string };

const opts = (obj: Record<string, string>): Option[] =>
  Object.entries(obj).map(([value, label]) => ({ value, label }));

// ---- Sedes / Departamentos ----
export const SITE_TYPES = {
  oficina_central: "Oficina central",
  planta: "Planta",
  sucursal: "Sucursal",
  showroom: "Showroom",
} as const;

// ---- Usuarios ----
export const USER_ROLES = {
  admin: "Administrador",
  agente: "Agente TI",
  solicitante: "Solicitante",
} as const;

// ---- Activos ----
export const ASSET_TYPES = {
  computadora: "Computadora",
  laptop: "Laptop",
  impresora: "Impresora",
  servidor: "Servidor",
  equipo_red: "Equipo de red",
  telefono: "Teléfono",
  otro: "Otro",
} as const;

export const ASSET_STATUS = {
  en_uso: "En uso",
  stock: "En stock",
  mantenimiento: "En mantenimiento",
  reparacion: "En reparación",
  baja: "Dado de baja",
  perdida: "Extraviado",
} as const;

// (v4.0, RF-67 · v5.1, RF-200) Herramientas de acceso remoto soportadas por activo.
// v5.1: se agrega TeamViewer y etiqueta libre (remoteToolNote) para "otro".
export const REMOTE_TOOLS = {
  rustdesk: "RustDesk",
  anydesk: "AnyDesk",
  teamviewer: "TeamViewer",
  otro: "Otra herramienta",
} as const;

// (v5.1, RF-200) Validación suave de ID por herramienta (aviso, no bloqueo):
// formato esperado del identificador remoto según el proveedor.
export const REMOTE_ID_PATTERNS: Record<string, { pattern: RegExp; hint: string }> = {
  rustdesk: { pattern: /^\d{6,12}$/, hint: "ID numérico de 6 a 12 dígitos" },
  anydesk: { pattern: /^\d{6,10}$/, hint: "ID numérico de 6 a 10 dígitos" },
  teamviewer: { pattern: /^\d{9,11}$/, hint: "ID numérico de 9 a 11 dígitos" },
};

// (v5.1, RF-201) Formato EXACTO de deep links por herramienta. TeamViewer no
// tiene deep link confiable de conexión por ID: el botón cae a "Copiar ID".
export const REMOTE_DEEP_LINKS: Record<string, (id: string) => string> = {
  rustdesk: (id) => `rustdesk://connection/new/${encodeURIComponent(id)}`,
  anydesk: (id) => `anydesk://${encodeURIComponent(id)}`,
};

// ============ v5.1 — Inventario vivo con agentes (RF-189..199) ============

// (v5.1, RF-191) Fase de negocio del activo (el `status` operativo no cambia):
// compra → despliegue → retiro. Las transiciones válidas están en LIFECYCLE_TRANSITIONS.
export const LIFECYCLE_STAGES = {
  planificado: "Planificado",
  pedido: "Pedido",
  recibido: "Recibido",
  desplegado: "Desplegado",
  retirado: "Retirado",
} as const;

// (v5.1, RF-191) FSM: transiciones permitidas entre fases de negocio.
// v5.1.5 (RF-213/RF-214, contraejemplo FSM-4): la tabla tenía 5 transiciones
// FUERA del diseño aprobado (§3.5: planificado→pedido→recibido→desplegado→
// retirado, con desplegado⇄retirado reversible) — saltos (planificado→recibido/
// desplegado, pedido→desplegado), retroceso (pedido→planificado) y
// recibido→retirado sin despliegue previo. Detectado por la prueba de
// propiedades FSM-4 (props/invariantes-dominio.test.ts) contrastando el
// conjunto aceptado contra §3.5; ningún flujo real dependía de las extras
// (la UI deriva las opciones de ESTA tabla y el import valida contra ella),
// así que se ajusta al diseño aprobado exacto.
export const LIFECYCLE_TRANSITIONS: Record<string, string[]> = {
  planificado: ["pedido"],
  pedido: ["recibido"],
  recibido: ["desplegado"],
  desplegado: ["retirado"],
  retirado: ["desplegado"], // rehabilitación con motivo (§3.5)
};

// (v5.1, RF-191) Tipos de evento del historial de ciclo de vida.
export const LIFECYCLE_EVENT_KINDS = {
  stage: "Cambio de fase",
  status: "Cambio de estado",
  asignacion: "Asignación",
  ubicacion: "Ubicación",
  otro: "Otro",
} as const;

// (v5.1, RF-192) Eventos de costo por activo. TCO = Σ eventos.
export const COST_EVENT_TYPES = {
  compra: "Compra",
  reparacion: "Reparación",
  mejora: "Mejora",
  contrato: "Contrato",
  mano_obra: "Mano de obra",
  licencia: "Licencia",
} as const;

// (v5.1, RF-195) Fuentes de datos de inventario (jerarquía de confianza
// descendente para survivorship: agente > snmp > escaner > importacion > manual).
export const INVENTORY_SOURCES = {
  agente: "Agente",
  snmp: "SNMP",
  escaner: "Escáner",
  importacion: "Importación",
  manual: "Manual",
} as const;

// (v5.1, RF-190) Clases de componente de hardware estructurado.
export const COMPONENT_KINDS = {
  cpu: "Procesador",
  ram: "Memoria RAM",
  disk: "Almacenamiento",
  nic: "Tarjeta de red",
  gpu: "Tarjeta gráfica",
  board: "Placa base",
  psu: "Fuente de poder",
  monitor: "Monitor",
  otro: "Otro",
} as const;

// (v5.1, RF-195) Resultado del procesamiento de un snapshot.
export const SNAPSHOT_OUTCOMES = {
  creado: "Activo creado",
  fusionado: "Fusionado",
  actualizado: "Actualizado",
  error: "Error",
} as const;

// (v5.1, RF-197) Pesos de coincidencia para el motor de fusión/deduplicación.
// UUID SMBIOS es identidad de fábrica; IP es débil (DHCP) y solo sugiere.
export const MERGE_RULE_WEIGHTS = {
  uuid: 1.0,
  serialBrand: 0.95,
  assetTag: 0.95,
  mac: 0.7,
  hostname: 0.6,
  ip: 0.3,
  netbios: 0.3,
} as const;

// (v5.1, RF-197) Umbrales de decisión del score de fusión.
export const MERGE_THRESHOLDS = {
  auto: 0.9, // ≥ 0.90 → fusión automática (reversible, con MergeLog)
  review: 0.5, // 0.50–0.89 → cola de revisión humana; < 0.50 → activo nuevo
} as const;

// ---- Tickets ----
export const TICKET_TYPES = {
  incidente: "Incidente",
  solicitud: "Solicitud",
  cambio: "Cambio",
} as const;

export const TICKET_CATEGORIES = {
  hardware: "Hardware",
  software: "Software",
  red: "Red / Conectividad",
  correo: "Correo electrónico",
  sap: "SAP Business One",
  acceso: "Accesos / Permisos",
  impresion: "Impresión",
  otro: "Otro",
} as const;

export const PRIORITIES = {
  critica: "Crítica",
  alta: "Alta",
  media: "Media",
  baja: "Baja",
} as const;

export const TICKET_STATUS = {
  abierto: "Abierto",
  en_progreso: "En progreso",
  pendiente_usuario: "Pendiente usuario",
  resuelto: "Resuelto",
  cerrado: "Cerrado",
  cancelado: "Cancelado",
} as const;

// SLA en horas por prioridad
export const SLA_HOURS: Record<string, number> = {
  critica: 4,
  alta: 8,
  media: 24,
  baja: 72,
};

// v4.5.0 (RF-124a): ejes ITIL de la matriz de prioridad. Mismos 4 niveles que
// la prioridad para que la matriz sea 4x4 sobre vocabulario ya existente.
export const TICKET_URGENCY = {
  baja: "Baja",
  media: "Media",
  alta: "Alta",
  critica: "Crítica",
} as const;

export const TICKET_IMPACT = {
  baja: "Baja",
  media: "Media",
  alta: "Alta",
  critica: "Crítica",
} as const;

/**
 * Matriz de prioridad por defecto (RF-124a, estilo GLPI): urgencia x impacto
 * -> prioridad. Admin editable en Setting.priority_matrix (mismo formato JSON).
 * Convención ITIL: el peor de ambos ejes arrastra la prioridad hacia arriba;
 * combinaciones mixtas se resuelven un nivel por debajo del máximo.
 */
export const DEFAULT_PRIORITY_MATRIX: Record<string, Record<string, string>> = {
  critica: { critica: "critica", alta: "critica", media: "alta", baja: "alta" },
  alta: { critica: "critica", alta: "alta", media: "alta", baja: "media" },
  media: { critica: "alta", alta: "alta", media: "media", baja: "media" },
  baja: { critica: "alta", alta: "media", media: "media", baja: "baja" },
};

/** Lee una matriz desde JSON de Setting con validación y fallback al default. */
export function parsePriorityMatrix(raw: string | null | undefined): Record<string, Record<string, string>> {
  try {
    const parsed = JSON.parse(raw ?? "") as Record<string, Record<string, string>>;
    const levels = ["critica", "alta", "media", "baja"];
    const ok =
      parsed && levels.every((u) => parsed[u] && levels.every((i) => levels.includes(parsed[u][i])));
    return ok ? parsed : DEFAULT_PRIORITY_MATRIX;
  } catch {
    return DEFAULT_PRIORITY_MATRIX;
  }
}

export const TICKET_EVENT_TYPES = {
  creado: "Creación",
  estado: "Cambio de estado",
  asignacion: "Asignación",
  prioridad: "Cambio de prioridad",
  comentario: "Comentario",
  escalamiento: "Escalamiento",
  sla: "SLA",
  tarea: "Tarea",
  encuesta: "Encuesta",
  correo: "Correo",
  filtro: "Filtro aplicado",
  transferencia: "Transferencia",
  equipo: "Equipo",
  fusion: "Fusión",
  incidencia: "Incidencia vinculada",
  // v4.8 (RF-162/163/164/165): bloque ITSM avanzado
  tiempo: "Tiempo registrado",
  aprobacion: "Aprobación",
  pausa_sla: "Pausa de SLA",
  padre: "Ticket padre",
} as const;

// ---- Canal de entrada del ticket (osTicket; v4.4.6 amplía el catálogo) ----
export const TICKET_SOURCES = {
  portal: "Portal cliente",
  telefono: "Teléfono",
  presencial: "Presencial",
  whatsapp: "WhatsApp",
  email: "Correo electrónico",
  sistema: "Sistema / monitoreo",
  agente: "Agente (consola)",
  api: "API",
} as const;

export const sourceBadge: Record<string, string> = {
  agente: "bg-zinc-100 text-zinc-700 border-zinc-200 dark:bg-zinc-800 dark:text-zinc-300 dark:border-zinc-700",
  portal: "bg-nx-success/10 text-nx-success border-nx-success/25",
  email: "bg-nx-accent/10 text-nx-accent border-nx-accent/25",
  api: "bg-fuchsia-100 text-fuchsia-800 border-fuchsia-200 dark:bg-fuchsia-950 dark:text-fuchsia-300 dark:border-fuchsia-900",
  telefono: "bg-amber-100 text-amber-800 border-amber-200 dark:bg-amber-950 dark:text-amber-300 dark:border-amber-900",
  presencial: "bg-orange-100 text-orange-800 border-orange-200 dark:bg-orange-950 dark:text-orange-300 dark:border-orange-900",
  whatsapp: "bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-950 dark:text-emerald-300 dark:border-emerald-900",
  sistema: "bg-sky-100 text-sky-800 border-sky-200 dark:bg-sky-950 dark:text-sky-300 dark:border-sky-900",
};

// ---- Tipo de creación (v4.4.6, RF-118): quién registró el ticket ----
export const TICKET_CREATION_TYPES = {
  usuario: "Usuario",
  agente: "Agente",
  administrador: "Administrador",
  sistema: "Sistema",
} as const;

export const creationTypeBadge: Record<string, string> = {
  usuario: "bg-zinc-100 text-zinc-700 border-zinc-200 dark:bg-zinc-800 dark:text-zinc-300 dark:border-zinc-700",
  agente: "bg-nx-accent/10 text-nx-accent border-nx-accent/25",
  administrador: "bg-violet-100 text-violet-800 border-violet-200 dark:bg-violet-950 dark:text-violet-300 dark:border-violet-900",
  sistema: "bg-sky-100 text-sky-800 border-sky-200 dark:bg-sky-950 dark:text-sky-300 dark:border-sky-900",
};

// ---- Colas de la mesa de servicio ----
export const TICKET_QUEUES = {
  todos: "Todos",
  abiertos: "Abiertos",
  sin_asignar: "Sin asignar",
  vencidos: "Vencidos (SLA)",
  escalados: "Escalados",
  pendientes: "Pendientes usuario",
  resueltos: "Resueltos",
  cerrados: "Cerrados",
} as const;

// ---- Filtros de tickets ----
export const FILTER_FIELDS = {
  fromEmail: "Correo del remitente",
  subject: "Asunto",
  body: "Cuerpo del mensaje",
} as const;

export const FILTER_OPS = {
  contiene: "Contiene",
  no_contiene: "No contiene",
  igual: "Es igual a",
  comienza: "Comienza con",
  termina: "Termina con",
  regex: "Expresión regular",
} as const;

// ---- Correo ----
export const EMAIL_STATUSES = {
  recibido: "Recibido",
  procesado: "Procesado",
  rechazado: "Rechazado",
  duplicado: "Duplicado",
  error: "Error",
} as const;

export const emailStatusBadge: Record<string, string> = {
  recibido: "bg-zinc-100 text-zinc-700 border-zinc-200 dark:bg-zinc-800 dark:text-zinc-300 dark:border-zinc-700",
  procesado: "bg-nx-success/10 text-nx-success border-nx-success/25",
  rechazado: "bg-red-100 text-red-800 border-red-200 dark:bg-red-950 dark:text-red-300 dark:border-red-900",
  duplicado: "bg-amber-100 text-amber-800 border-amber-200 dark:bg-amber-950 dark:text-amber-300 dark:border-amber-900",
  error: "bg-red-100 text-red-800 border-red-200 dark:bg-red-950 dark:text-red-300 dark:border-red-900",
};

export const NOTIFICATION_TYPES = {
  autorespuesta: "Auto-respuesta",
  mensaje: "Respuesta enviada",
  asignacion: "Asignación",
  estado: "Cambio de estado",
  sla_vencido: "SLA vencido",
  escalamiento: "Escalamiento",
  encuesta: "Encuesta",
} as const;

// ---- Organizaciones (estilo osTicket orgs) ----
// Sin catálogo propio: name/account/notes gestionados vía /api/organizations

// ---- Base de conocimiento (estilo osTicket FAQ/KB) ----
export const KB_ARTICLE_STATUSES = {
  borrador: "Borrador",
  publicado: "Publicado",
} as const;

// ---- Issues / página de estado (osTicket 2.0 Status Page) ----
export const ISSUE_STATUSES = {
  investigando: "Investigando",
  identificado: "Identificado",
  monitoreando: "Monitoreando",
  resuelto: "Resuelto",
} as const;

export const ISSUE_SEVERITIES = {
  critica: "Crítica",
  alta: "Alta",
  media: "Media",
  baja: "Baja",
} as const;

// ---- Reglas de baneo (estilo osTicket banlist) ----
export const BAN_RULE_TYPES = {
  email: "Correo específico",
  dominio: "Dominio completo",
  asunto: "Palabra en el asunto",
} as const;

// ---- Plantillas de correo editables (estilo osTicket) ----
export const EMAIL_TEMPLATE_TYPES = {
  autorespuesta: "Auto-respuesta (nuevo ticket)",
  asignacion: "Asignación de agente",
  estado: "Cambio de estado",
  sla_vencido: "SLA vencido",
  encuesta: "Encuesta de satisfacción",
} as const;

// Variables disponibles en plantillas de correo
export const EMAIL_TEMPLATE_VARS = [
  "{{ticket.code}}",
  "{{ticket.title}}",
  "{{ticket.status}}",
  "{{user.name}}",
  "{{sla.dueAt}}",
  "{{portal_url}}",
] as const;

// ---- Columnas permitidas en vistas guardadas (osTicket 2.0 View Builder) ----
export const TICKET_COLUMNS = {
  code: "Código",
  title: "Título",
  status: "Estado",
  priority: "Prioridad",
  requester: "Solicitante",
  assignee: "Responsable",
  site: "Sede",
  department: "Departamento",
  source: "Origen",
  slaDueAt: "Vencimiento SLA",
  createdAt: "Creado",
  lastMessageAt: "Último mensaje",
} as const;

// ---- Horario laboral para SLA (timezone-naive, America/Guatemala) ----
export const SCHEDULE_DAYS: { value: number; label: string }[] = [
  { value: 1, label: "Lunes" },
  { value: 2, label: "Martes" },
  { value: 3, label: "Miércoles" },
  { value: 4, label: "Jueves" },
  { value: 5, label: "Viernes" },
  { value: 6, label: "Sábado" },
  { value: 0, label: "Domingo" },
];

// ---- Catálogo mundial de monedas (ISO 4217) ----
// GTQ, USD y EUR están activas por defecto; el resto se agrega desde Administración
export const WORLD_CURRENCIES: { code: string; name: string; symbol: string }[] = [
  { code: "GTQ", name: "Quetzal guatemalteco", symbol: "Q" },
  { code: "USD", name: "Dólar estadounidense", symbol: "$" },
  { code: "EUR", name: "Euro", symbol: "€" },
  { code: "MXN", name: "Peso mexicano", symbol: "$" },
  { code: "COP", name: "Peso colombiano", symbol: "$" },
  { code: "ARS", name: "Peso argentino", symbol: "$" },
  { code: "CLP", name: "Peso chileno", symbol: "$" },
  { code: "PEN", name: "Sol peruano", symbol: "S/" },
  { code: "BOB", name: "Boliviano", symbol: "Bs" },
  { code: "PYG", name: "Guaraní paraguayo", symbol: "₲" },
  { code: "UYU", name: "Peso uruguayo", symbol: "$U" },
  { code: "VES", name: "Bolívar venezolano", symbol: "Bs" },
  { code: "CRC", name: "Colón costarricense", symbol: "₡" },
  { code: "HNL", name: "Lempira hondureño", symbol: "L" },
  { code: "NIO", name: "Córdoba nicaragüense", symbol: "C$" },
  { code: "PAB", name: "Balboa panameño", symbol: "B/." },
  { code: "DOP", name: "Peso dominicano", symbol: "RD$" },
  { code: "CUP", name: "Peso cubano", symbol: "$" },
  { code: "BRL", name: "Real brasileño", symbol: "R$" },
  { code: "GBP", name: "Libra esterlina", symbol: "£" },
  { code: "CHF", name: "Franco suizo", symbol: "Fr" },
  { code: "CAD", name: "Dólar canadiense", symbol: "C$" },
  { code: "JPY", name: "Yen japonés", symbol: "¥" },
  { code: "CNY", name: "Yuan chino", symbol: "¥" },
  { code: "AUD", name: "Dólar australiano", symbol: "A$" },
  { code: "NZD", name: "Dólar neozelandés", symbol: "NZ$" },
  { code: "INR", name: "Rupia india", symbol: "₹" },
  { code: "KRW", name: "Won surcoreano", symbol: "₩" },
  { code: "SGD", name: "Dólar de Singapur", symbol: "S$" },
  { code: "HKD", name: "Dólar de Hong Kong", symbol: "HK$" },
  { code: "TWD", name: "Nuevo dólar taiwanés", symbol: "NT$" },
  { code: "THB", name: "Baht tailandés", symbol: "฿" },
  { code: "MYR", name: "Ringgit malayo", symbol: "RM" },
  { code: "IDR", name: "Rupia indonesia", symbol: "Rp" },
  { code: "PHP", name: "Peso filipino", symbol: "₱" },
  { code: "VND", name: "Dong vietnamita", symbol: "₫" },
  { code: "SEK", name: "Corona sueca", symbol: "kr" },
  { code: "NOK", name: "Corona noruega", symbol: "kr" },
  { code: "DKK", name: "Corona danesa", symbol: "kr" },
  { code: "ISK", name: "Corona islandesa", symbol: "kr" },
  { code: "PLN", name: "Zloty polaco", symbol: "zł" },
  { code: "CZK", name: "Corona checa", symbol: "Kč" },
  { code: "HUF", name: "Florín húngaro", symbol: "Ft" },
  { code: "RON", name: "Leu rumano", symbol: "lei" },
  { code: "BGN", name: "Lev búlgaro", symbol: "лв" },
  { code: "RUB", name: "Rublo ruso", symbol: "₽" },
  { code: "UAH", name: "Grivna ucraniana", symbol: "₴" },
  { code: "TRY", name: "Lira turca", symbol: "₺" },
  { code: "ILS", name: "Séquel israelí", symbol: "₪" },
  { code: "AED", name: "Dirham de EAU", symbol: "د.إ" },
  { code: "SAR", name: "Riyal saudí", symbol: "﷼" },
  { code: "QAR", name: "Riyal catarí", symbol: "﷼" },
  { code: "KWD", name: "Dinar kuwaití", symbol: "د.ك" },
  { code: "BHD", name: "Dinar bareiní", symbol: ".د.ب" },
  { code: "OMR", name: "Rial omaní", symbol: "﷼" },
  { code: "JOD", name: "Dinar jordano", symbol: "د.ا" },
  { code: "LBP", name: "Libra libanesa", symbol: "ل.ل" },
  { code: "EGP", name: "Libra egipcia", symbol: "E£" },
  { code: "MAD", name: "Dirham marroquí", symbol: "د.م." },
  { code: "ZAR", name: "Rand sudafricano", symbol: "R" },
  { code: "NGN", name: "Naira nigeriana", symbol: "₦" },
  { code: "KES", name: "Chelín keniano", symbol: "KSh" },
  { code: "ETB", name: "Birr etíope", symbol: "Br" },
  { code: "GHS", name: "Cedi ghanés", symbol: "₵" },
];

// ---- Infraestructura ----
export const INFRA_KINDS = {
  servidor: "Servidor físico",
  vm: "Máquina virtual",
  almacenamiento: "Almacenamiento",
  equipo_red: "Equipo de red",
  base_datos: "Base de datos",
  aplicacion: "Aplicación",
  servicio: "Servicio",
  dominio: "Dominio",
  certificado: "Certificado SSL",
  dns: "Registro DNS",
  hosting: "Hosting",
  nube: "Servicio en la nube",
  enlace: "Enlace de comunicación",
} as const;

export const ENVIRONMENTS = {
  produccion: "Producción",
  staging: "Staging",
  desarrollo: "Desarrollo",
} as const;

export const CRITICALITIES = {
  critica: "Crítica",
  alta: "Alta",
  media: "Media",
  baja: "Baja",
} as const;

export const INFRA_STATUS = {
  operativo: "Operativo",
  degradado: "Degradado",
  caido: "Caído",
  mantenimiento: "En mantenimiento",
  retirado: "Retirado",
} as const;

// ---- Proyectos / Tareas ----
export const PROJECT_STATUS = {
  planificacion: "Planificación",
  activo: "Activo",
  en_pausa: "En pausa",
  completado: "Completado",
  cancelado: "Cancelado",
} as const;

export const TASK_TYPES = {
  tarea: "Tarea",
  mantenimiento_preventivo: "Mantenimiento preventivo",
  respaldo: "Respaldo",
  prueba_restauracion: "Prueba de restauración",
  parcheo: "Parcheo / Actualización",
  revision_seguridad: "Revisión de seguridad",
} as const;

export const TASK_STATUS = {
  pendiente: "Pendiente",
  en_progreso: "En progreso",
  hecha: "Hecha",
  bloqueada: "Bloqueada",
  cancelada: "Cancelada",
} as const;

export const RECURRENCES = {
  unica: "Única vez",
  diaria: "Diaria",
  semanal: "Semanal",
  mensual: "Mensual",
  trimestral: "Trimestral",
  semestral: "Semestral",
  anual: "Anual",
} as const;

// ===== v4.2 Planificación de proyectos (Gantt/CPM) =====
export const DEP_TYPES = ["FS", "SS", "FF", "SF"] as const;
export type DepType = (typeof DEP_TYPES)[number];
export const DEP_TYPE_LABELS: Record<DepType, string> = {
  FS: "Fin → Inicio", SS: "Inicio → Inicio", FF: "Fin → Fin", SF: "Inicio → Fin",
};
export const DURATION_UNITS = ["horas", "dias", "semanas"] as const;
export type DurationUnit = (typeof DURATION_UNITS)[number];
export const CONSTRAINT_TYPES = ["asap", "alap", "no_iniciar_antes", "no_terminar_despues"] as const;
export type ConstraintType = (typeof CONSTRAINT_TYPES)[number];
export const CONSTRAINT_TYPE_LABELS: Record<ConstraintType, string> = {
  asap: "Lo antes posible", alap: "Lo más tarde posible",
  no_iniciar_antes: "No iniciar antes de", no_terminar_despues: "No terminar después de",
};
export const DEFAULT_WORKING_DAYS = "1,2,3,4,5";
/** horas→días ÷8 (jornada 8h); semanas→×5; días→×1 */
export function durationToDays(value: number, unit: string): number {
  if (unit === "horas") return value / 8;
  if (unit === "semanas") return value * 5;
  return value;
}

// ---- Accesos ----
export const ACCESS_TYPES = {
  alta: "Alta",
  modificacion: "Modificación",
  baja: "Baja de acceso",
} as const;

export const ACCESS_STATUS = {
  pendiente: "Pendiente",
  aprobada: "Aprobada",
  rechazada: "Rechazada",
  implementada: "Implementada",
} as const;

// ---- Proveedores / Contratos / Licencias ----
export const SUPPLIER_TYPES = {
  hardware: "Hardware",
  software: "Software",
  internet: "Internet",
  servicios: "Servicios",
} as const;

export const CONTRACT_TYPES = {
  licencia: "Licencia",
  soporte: "Soporte",
  garantia: "Garantía",
  servicio: "Servicio",
  internet: "Internet",
} as const;

export const CONTRACT_STATUS = {
  activo: "Activo",
  vencido: "Vencido",
  cancelado: "Cancelado",
} as const;

export const BILLING_CYCLES = {
  unico: "Pago único",
  mensual: "Mensual",
  anual: "Anual",
} as const;

export const LICENSE_TYPES = {
  por_dispositivo: "Por dispositivo",
  por_usuario: "Por usuario",
  volumen: "Volumen",
  open_source: "Open source",
} as const;

// Monedas: ya no es una lista fija — se gestionan dinámicamente desde
// /api/currencies (catálogo mundial en WORLD_CURRENCIES). Ver useCurrencies().

// ---- Listas para selects ----
export const siteTypeOptions = opts(SITE_TYPES);
export const userRoleOptions = opts(USER_ROLES);
export const assetTypeOptions = opts(ASSET_TYPES);
export const assetStatusOptions = opts(ASSET_STATUS);
export const remoteToolOptions = opts(REMOTE_TOOLS); // (v4.0, RF-67 · v5.1, RF-200 con TeamViewer)
// v5.1 — opciones de los nuevos enums del inventario vivo
export const lifecycleStageOptions = opts(LIFECYCLE_STAGES); // (RF-191)
export const lifecycleEventKindOptions = opts(LIFECYCLE_EVENT_KINDS); // (RF-191)
export const costEventTypeOptions = opts(COST_EVENT_TYPES); // (RF-192)
export const inventorySourceOptions = opts(INVENTORY_SOURCES); // (RF-195)
export const componentKindOptions = opts(COMPONENT_KINDS); // (RF-190)
export const ticketTypeOptions = opts(TICKET_TYPES);
export const ticketCategoryOptions = opts(TICKET_CATEGORIES);
export const CREATION_TYPE_OPTIONS = opts(TICKET_CREATION_TYPES);
export const ticketSourceOptions = opts(TICKET_SOURCES);
export const ticketQueueOptions = opts(TICKET_QUEUES);
export const filterFieldOptions = opts(FILTER_FIELDS);
export const filterOpOptions = opts(FILTER_OPS);
export const priorityOptions = opts(PRIORITIES);
export const ticketStatusOptions = opts(TICKET_STATUS);
export const infraKindOptions = opts(INFRA_KINDS);
export const environmentOptions = opts(ENVIRONMENTS);
export const criticalityOptions = opts(CRITICALITIES);
export const infraStatusOptions = opts(INFRA_STATUS);
export const projectStatusOptions = opts(PROJECT_STATUS);
export const taskTypeOptions = opts(TASK_TYPES);
export const taskStatusOptions = opts(TASK_STATUS);
export const recurrenceOptions = opts(RECURRENCES);
export const accessTypeOptions = opts(ACCESS_TYPES);
export const accessStatusOptions = opts(ACCESS_STATUS);
export const supplierTypeOptions = opts(SUPPLIER_TYPES);
export const contractTypeOptions = opts(CONTRACT_TYPES);
export const contractStatusOptions = opts(CONTRACT_STATUS);
export const billingCycleOptions = opts(BILLING_CYCLES);
export const licenseTypeOptions = opts(LICENSE_TYPES);
export const kbArticleStatusOptions = opts(KB_ARTICLE_STATUSES);
export const issueStatusOptions = opts(ISSUE_STATUSES);
export const issueSeverityOptions = opts(ISSUE_SEVERITIES);
export const banRuleTypeOptions = opts(BAN_RULE_TYPES);
export const emailTemplateTypeOptions = opts(EMAIL_TEMPLATE_TYPES);
export const ticketColumnOptions = opts(TICKET_COLUMNS);

export const issueStatusBadge: Record<string, string> = {
  investigando: "bg-amber-100 text-amber-800 border-amber-200 dark:bg-amber-950 dark:text-amber-300 dark:border-amber-900",
  identificado: "bg-orange-100 text-orange-800 border-orange-200 dark:bg-orange-950 dark:text-orange-300 dark:border-orange-900",
  monitoreando: "bg-sky-100 text-sky-800 border-sky-200 dark:bg-sky-950 dark:text-sky-300 dark:border-sky-900",
  resuelto: "bg-nx-success/10 text-nx-success border-nx-success/25",
};

// ---- Utilidades de etiquetas ----
export const label = (
  dict: Record<string, string>,
  value: string | null | undefined
): string => (value && dict[value]) || value || "—";

export const isDict = <T extends object>(dict: T, v: string): v is keyof T & string =>
  Object.prototype.hasOwnProperty.call(dict, v);

// ---- Clases de color por estado/prioridad (badges shadcn) ----
export const priorityBadge: Record<string, string> = {
  critica: "bg-red-100 text-red-800 border-red-200 dark:bg-red-950 dark:text-red-300 dark:border-red-900",
  alta: "bg-orange-100 text-orange-800 border-orange-200 dark:bg-orange-950 dark:text-orange-300 dark:border-orange-900",
  media: "bg-amber-100 text-amber-800 border-amber-200 dark:bg-amber-950 dark:text-amber-300 dark:border-amber-900",
  baja: "bg-zinc-100 text-zinc-700 border-zinc-200 dark:bg-zinc-800 dark:text-zinc-300 dark:border-zinc-700",
};

export const ticketStatusBadge: Record<string, string> = {
  abierto: "bg-sky-100 text-sky-800 border-sky-200 dark:bg-sky-950 dark:text-sky-300 dark:border-sky-900",
  en_progreso: "bg-nx-accent/10 text-nx-accent border-nx-accent/25",
  pendiente_usuario: "bg-amber-100 text-amber-800 border-amber-200 dark:bg-amber-950 dark:text-amber-300 dark:border-amber-900",
  resuelto: "bg-nx-success/10 text-nx-success border-nx-success/25",
  cerrado: "bg-zinc-100 text-zinc-600 border-zinc-200 dark:bg-zinc-800 dark:text-zinc-400 dark:border-zinc-700",
  cancelado: "bg-zinc-100 text-zinc-500 border-zinc-200 dark:bg-zinc-900 dark:text-zinc-500 dark:border-zinc-800 line-through",
};

export const assetStatusBadge: Record<string, string> = {
  en_uso: "bg-nx-success/10 text-nx-success border-nx-success/25",
  stock: "bg-sky-100 text-sky-800 border-sky-200 dark:bg-sky-950 dark:text-sky-300 dark:border-sky-900",
  mantenimiento: "bg-amber-100 text-amber-800 border-amber-200 dark:bg-amber-950 dark:text-amber-300 dark:border-amber-900",
  reparacion: "bg-orange-100 text-orange-800 border-orange-200 dark:bg-orange-950 dark:text-orange-300 dark:border-orange-900",
  baja: "bg-zinc-100 text-zinc-500 border-zinc-200 dark:bg-zinc-800 dark:text-zinc-500 dark:border-zinc-700",
  perdida: "bg-red-100 text-red-800 border-red-200 dark:bg-red-950 dark:text-red-300 dark:border-red-900",
};

export const infraStatusBadge: Record<string, string> = {
  operativo: "bg-nx-success/10 text-nx-success border-nx-success/25",
  degradado: "bg-amber-100 text-amber-800 border-amber-200 dark:bg-amber-950 dark:text-amber-300 dark:border-amber-900",
  caido: "bg-red-100 text-red-800 border-red-200 dark:bg-red-950 dark:text-red-300 dark:border-red-900",
  mantenimiento: "bg-sky-100 text-sky-800 border-sky-200 dark:bg-sky-950 dark:text-sky-300 dark:border-sky-900",
  retirado: "bg-zinc-100 text-zinc-500 border-zinc-200 dark:bg-zinc-800 dark:text-zinc-500 dark:border-zinc-700",
};

export const criticalityBadge: Record<string, string> = {
  critica: "bg-red-100 text-red-800 border-red-200 dark:bg-red-950 dark:text-red-300 dark:border-red-900",
  alta: "bg-orange-100 text-orange-800 border-orange-200 dark:bg-orange-950 dark:text-orange-300 dark:border-orange-900",
  media: "bg-amber-100 text-amber-800 border-amber-200 dark:bg-amber-950 dark:text-amber-300 dark:border-amber-900",
  baja: "bg-zinc-100 text-zinc-700 border-zinc-200 dark:bg-zinc-800 dark:text-zinc-300 dark:border-zinc-700",
};

export const genericStatusBadge: Record<string, string> = {
  pendiente: "bg-amber-100 text-amber-800 border-amber-200 dark:bg-amber-950 dark:text-amber-300 dark:border-amber-900",
  en_progreso: "bg-sky-100 text-sky-800 border-sky-200 dark:bg-sky-950 dark:text-sky-300 dark:border-sky-900",
  aprobada: "bg-nx-success/10 text-nx-success border-nx-success/25",
  rechazada: "bg-red-100 text-red-800 border-red-200 dark:bg-red-950 dark:text-red-300 dark:border-red-900",
  implementada: "bg-nx-success/20 text-nx-success border-nx-success/30",
  hecha: "bg-nx-success/10 text-nx-success border-nx-success/25",
  bloqueada: "bg-red-100 text-red-800 border-red-200 dark:bg-red-950 dark:text-red-300 dark:border-red-900",
  cancelada: "bg-zinc-100 text-zinc-500 border-zinc-200 dark:bg-zinc-800 dark:text-zinc-500 dark:border-zinc-700",
  activo: "bg-nx-success/10 text-nx-success border-nx-success/25",
  planificacion: "bg-sky-100 text-sky-800 border-sky-200 dark:bg-sky-950 dark:text-sky-300 dark:border-sky-900",
  en_pausa: "bg-amber-100 text-amber-800 border-amber-200 dark:bg-amber-950 dark:text-amber-300 dark:border-amber-900",
  completado: "bg-nx-success/10 text-nx-success border-nx-success/25",
  vencido: "bg-red-100 text-red-800 border-red-200 dark:bg-red-950 dark:text-red-300 dark:border-red-900",
  cancelado: "bg-zinc-100 text-zinc-500 border-zinc-200 dark:bg-zinc-800 dark:text-zinc-500 dark:border-zinc-700",
};

// ---- (v4.1.1, RF-76) Organizaciones: países y etiqueta del ID tributario ----
// Cada país nombra distinto al número de identificación tributaria: el DATO es
// uno solo (Organization.taxId) y la UI muestra la etiqueta según el país.
export const ORG_COUNTRIES: Array<{ code: string; name: string }> = [
  { code: "GT", name: "Guatemala" },
  { code: "MX", name: "México" },
  { code: "ES", name: "España" },
  { code: "CO", name: "Colombia" },
  { code: "PE", name: "Perú" },
  { code: "CL", name: "Chile" },
  { code: "AR", name: "Argentina" },
  { code: "EC", name: "Ecuador" },
  { code: "BO", name: "Bolivia" },
  { code: "PY", name: "Paraguay" },
  { code: "UY", name: "Uruguay" },
  { code: "VE", name: "Venezuela" },
  { code: "CR", name: "Costa Rica" },
  { code: "PA", name: "Panamá" },
  { code: "HN", name: "Honduras" },
  { code: "NI", name: "Nicaragua" },
  { code: "SV", name: "El Salvador" },
  { code: "DO", name: "República Dominicana" },
  { code: "US", name: "Estados Unidos" },
  { code: "CA", name: "Canadá" },
  { code: "BR", name: "Brasil" },
];

export const TAX_ID_LABELS: Record<string, string> = {
  GT: "NIT", MX: "RFC", ES: "CIF", CO: "NIT", PE: "RUC", CL: "RUT", AR: "CUIT",
  EC: "RUC", BO: "NIT", PY: "RUC", UY: "RUT", VE: "RIF", CR: "Cédula jurídica",
  PA: "RUC", HN: "RTN", NI: "RUC", SV: "NIT", DO: "RNC", US: "EIN", CA: "BN", BR: "CNPJ",
};

export const TAX_ID_GENERIC_LABEL = "Identificación tributaria";

/** Etiqueta del campo taxId según el país (NIT/CIF/RFC/RUC/CUIT/RUT/EIN…). */
export function taxIdLabel(country?: string | null): string {
  return (country && TAX_ID_LABELS[country.toUpperCase()]) || TAX_ID_GENERIC_LABEL;
}

/** Nombre legible del país a partir del código ISO-2 ("" si desconocido). */
export function countryName(code?: string | null): string {
  if (!code) return "";
  const c = code.toUpperCase();
  return ORG_COUNTRIES.find((x) => x.code === c)?.name ?? c;
}
