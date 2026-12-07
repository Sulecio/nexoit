/**
 * Nexo TI — Identidad de producto y versionado (v3.0→v4.0, RF-64)
 *
 * Fuente ÚNICA de verdad para cualquier texto de versión/autoría que muestre la
 * interfaz. Nadie hardcodea "vX.Y" en componentes: siempre importar de aquí.
 * Mantener sincronizado con package.json (campo version) y el changelog.
 */

export const APP_NAME = "Nexo TI";
export const APP_VERSION = "5.1.5";
export const APP_VERSION_LABEL = `v${APP_VERSION}`;
export const APP_TAGLINE = "Plataforma integral de gestión de TI";
export const APP_AUTHOR = "Elianai Systems";
export const APP_WEBSITE = "https://elianai.com";
export const APP_SUPPORT_EMAIL = "soporte@elianai.com";

/** Año dinámico para el copyright (no queda obsoleto). */
export function copyrightYear(): number {
  return new Date().getFullYear();
}

export function copyrightLine(): string {
  return `© ${copyrightYear()} ${APP_AUTHOR}. Todos los derechos reservados.`;
}

/**
 * Historial de versiones (documentación de mantenedor).
 * (v4.1.1, RF-75) Ya NO se muestra en el diálogo "Acerca de": el producto
 * presenta el producto, no su proceso de construcción. Se conserva aquí como
 * registro interno para entregables y notas de versión.
 */
export const APP_CHANGELOG: Array<{ version: string; date: string; items: string[] }> = [
  {
    version: "5.1.5",
    date: "2026-12-02",
    items: [
      "Rendimiento medido (RF-211): las 17 vistas de la consola y el portal se cargan bajo demanda (code-splitting) — la pantalla de inicio ya no evalúa toda la consola: JS transferido 2.680→1.262 KB, decodificado 22,9→7,5 MB, DOMContentLoaded 1.457→226 ms y carga completa 2.953→896 ms (medido en navegador, antes/después con git stash); secreto de sesión y token de jobs memoizados (antes lectura de disco por cada petición); la bitácora de auditoría ya no relee el JSON completo por cada evento; SQLite en modo WAL; 12 índices nuevos en tickets/activos y sus relaciones; el listado de canales de chat elimina su N+1 (de 2N+1 a 4 consultas exactas); medidor reproducible de latencias por endpoint",
      "Dieta de código (RF-212): 8 archivos muertos (747 líneas) y 12 dependencias sin uso eliminados, verificado por análisis de alcanzabilidad — 448 archivos analizados, 433 alcanzados; los 15 restantes son el kit shadcn (se conserva completo por política)",
      "Pruebas de propiedades (RF-213): 78 pruebas con fast-check sobre los errores corregidos y las invariantes del dominio (política anti-CSRF de RF-206/207, auto-cura de RF-208, núcleo criptográfico, SLA, EVM/CPM/Pert, FSM, fusión, bóveda, TOTP, folios); se ejecutan con bun run props",
      "Invariantes y contraejemplos (RF-214): inventario formal en download/NEXOTI-INVARIANTES-v5.1.5.md — 26 invariantes probadas, 6 por constraint/estática y 3 por E2E documentado; se encontraron y corrigieron TRES contraejemplos reales: la FSM del ciclo de vida aceptaba 5 transiciones fuera del diseño aprobado, la generación de folios tenía una carrera real bajo concurrencia (3 de 8 creaciones simultáneas fallaban con 500) y era frágil ante borrados (500 persistente tras borrar un ticket intermedio) — los folios ahora usan máximo+1 con reintento (estrés verificado: 48/48 creaciones concurrentes)"
    ]
  },
  {
    version: "5.1.4",
    date: "2026-11-30",
    items: [
      "Los agentes de inventario ahora capturan el software de TODAS las fuentes disponibles en cada equipo y lo fusionan por nombre — en Linux, dpkg/rpm más snap y flatpak (Firefox y Thunderbird son paquetes snap en Ubuntu 22.04+ y antes quedaban invisibles); en Windows, el registro de desinstalación de máquina (64 y 32 bits), el del usuario (HKCU, donde suelen instalarse Firefox y Chrome) y las apps de la tienda; en macOS, Homebrew más las aplicaciones de /Applications con su versión real leída del paquete",
      "Comandos remotos por agente con registro completo: la administración puede enviar un comando (de una sola línea, con techo de tiempo configurable de 5 a 600 s) que el agente recoge en su siguiente ejecución y reporta el resultado — salida, código de salida y duración quedan registrados para siempre con quién envió el comando y cuándo, visibles en el panel de agentes y en la bitácora de auditoría",
      "La vía de comandos remotos es exclusiva de administradores, exige confirmación explícita en la interfaz, queda deshabilitada si la organización fija el ajuste «comandos_remotos_agente» en «deshabilitado», y los agentes bloqueados no reciben nada — una puerta con llave, no un agujero",
    ],
  },
  {
    version: "5.1.3",
    date: "2026-11-27",
    items: [
      "Parche de continuidad de la demo: el sandbox que aloja el panel de vista previa hiberna entre sesiones y al despertar restaura la base de datos desde una instantánea con el esquema vacío — las credenciales demo correctas devolvían «Usuario/correo o contraseña incorrectos» porque las cuentas ya no existían (verificado con evidencia: el archivo vuelve a un estado anterior con sus marcas de tiempo intactas, una reversión a nivel de almacenamiento que deshace cualquier re-siembra manual)",
      "El inicio de sesión ahora auto-cura la base de datos de la demo: si llega una petición de login y no existe ningún usuario, el dataset demo completo se re-siembra dentro de la propia petición (~1–2 s) antes de validar las credenciales — la demo se recupera sola en el primer intento, sin importar cuántas veces la plataforma recicle la base de datos",
      "La auto-cura está confinada a desarrollo/demo: solo actúa cuando la tabla de usuarios está totalmente vacía (jamás toca una base de datos con datos) y queda deshabilitada en producción, donde una base vacía es un problema de despliegue que debe resolverse con el flujo real y no con cuentas de demostración",
    ],
  },
  {
    version: "5.1.2",
    date: "2026-11-24",
    items: [
      "Parche de acceso en el visor: el panel de vista previa de la plataforma sigue la política de un proxy superior que REESCRIBE la cabecera Host con su hostname interno — el origen público que ve el navegador nunca coincide con el Host que llega a la app y el login devolvía «Origen no permitido» (5 reintentos reales capturados en el log de diagnóstico de v5.1.1)",
      "La validación anti-CSRF gana una capa moderna de atestación del navegador: una mutación con `Sec-Fetch-Site: same-origin` se acepta — el navegador garantiza que la petición nace del propio origen de la app y ningún JavaScript puede falsificar la cabecera (es prohibida), lo que la hace inmune a cualquier reescritura de Host por proxies; un atacante cross-site recibe `cross-site` del propio navegador y sigue bloqueado, `same-site` (subdominios hermanos) deliberadamente NO se acepta, y los clientes no-navegador no la envían y conservan el comportamiento anterior",
      "El rechazo 403 ahora se autodiagnostica en el propio formulario: el cuerpo de la respuesta incluye las cabeceras de origen recibidas (solo datos que el propio solicitante envió — sin cookies ni tokens), y los despliegues tras proxies que reescriben Host pueden fijar el dominio público en la variable ORIGENES_PERMITIDOS (documentado en el triaje del parche)"
    ],
  },
  {
    version: "5.1.1",
    date: "2026-11-23",
    items: [
      "Parche de acceso a la demo: el login (y cualquier mutación) dejaba de funcionar tras el panel de vista previa del sandbox con el error «Origen no permitido» — la validación anti-CSRF exigía coincidencia exacta de host:puerto entre Origin y Host, y la cadena de proxy del panel (TLS externo ⇄ gateway interno) puede desalinear ambos",
      "La validación de Origin ahora tolera los despliegues legítimos sin abrir la protección anti-CSRF: coincidencia de hostname ignorando la deriva de puertos del gateway (443 implícito ⇄ :81 interno), orígenes adicionales configurables por operaciones mediante la variable ORIGENES_PERMITIDOS, y aceptación del Origin «null» de los iframes sandboxeados del panel únicamente cuando la petición no lleva cookies (sin credenciales ambientales no existe el vector CSRF, y las cookies de sesión son siempre SameSite=Lax, retiradas por el navegador en subpeticiones cross-site)",
      "Todo rechazo de origen queda ahora registrado en el log del servidor con sus cabeceras de origen (sin cookies ni tokens) para diagnosticar cualquier despliegue futuro en una sola línea"
    ],
  },
  {
    version: "5.1.0",
    date: "2026-11-23",
    items: [
      "Inventario vivo: el activo gana identidad física y de negocio — UUID de SMBIOS, etiqueta, proveedor con factura, fin de arrendamiento, depreciación (vida útil y valor residual), fase del ciclo de vida y la fuente y frescura del último inventario (agente, SNMP, escáner, importación o manual)",
      "Hardware, software y red estructurados por activo: componentes (CPU, RAM, discos, tarjetas de red…), instalaciones de software con primera y última vista, e interfaces de red con su MAC — reemplazo gradual del JSON de especificaciones",
      "Ciclo de vida formal con máquina de estados (planificado → pedido → recibido → desplegado → retirado), eventos trazados con actor, motivo, ticket y costo, y alertas automáticas de garantía por vencer, arrendamiento y activos no vistos por el inventario en más de 90 días",
      "Financieros por activo: eventos de costo (compra, reparación, mejora, contrato, mano de obra, licencia), depreciación lineal, valor en libros y costo total de propiedad (TCO) — visibles únicamente para administradores, y jamás sobrescritos por la ingesta automática",
      "Importación masiva CSV de activos con plantilla descargable: actualización por código o serie+marca, celda vacía sin tocar el campo, resumen por fila con errores acotados",
      "Agentes de inventario: registro con token de una sola vez, API de ingesta idempotente con límite de tasa y scripts oficiales para Windows (PowerShell), Linux (bash) y macOS (launchd) descargables desde la plataforma",
      "Motor de fusión y deduplicación con pesos por señal (UUID, serie, etiqueta, MAC, hostname, IP) y umbrales: fusión automática con puntuación ≥ 0.90, cola de revisión humana entre 0.50 y 0.89, y fusión reversible con deshacer — el activo absorbido no se borra, queda trazado",
      "Panel de Inventario (vista «Radar» en el grupo Recursos, atajo `g`+`n`) con cobertura del parque, activos huérfanos, duplicados detectados y frescura del inventario, además de la cola de fusión y la administración de agentes",
      "Acceso remoto ampliado: TeamViewer se suma al combo con validación suave del formato del ID, el botón «Conectar» abre el deep link de RustDesk o AnyDesk con el cliente instalado, «Copiar ID» como respaldo universal, bitácora de conexiones por activo y bóveda opcional de contraseñas cifrada con AES-256-GCM — desactivada por defecto",
      "Guía operativa de RustDesk autoalojado (hbbs/hbbr): despliegue con el kit Docker existente, respaldo de la clave del servidor — de la que derivan todos los IDs — y procedimiento de re-mapeo masivo tras una migración",
      "Auto-cierre de tickets resueltos tras N días configurables con aviso previo al solicitante, y recordatorios periódicos de los tickets pendientes del usuario sin actividad",
    ],
  },
  {
    version: "5.0.2",
    date: "2026-11-20",
    items: [
      "Solapamiento corregido en el centro de ayuda: la lista de módulos de «Secciones y módulos» dejaba de respetar su altura máxima y se montaba sobre Glosario y Novedades — el contenedor pasa a scroll nativo con recorte determinista y barra sobria acorde al tema, tanto en el aside de escritorio como en el panel móvil",
      "Slogan unificado en toda la plataforma: el identificador de la barra lateral («Mesa de servicio») y el del login («Servicios gestionados de TI») pasan a ser «Plataforma integral de gestión de TI», tomado de la fuente única de verdad APP_TAGLINE — también en la marca compacta del login móvil, el subtítulo del formulario y el respaldo cuando la API de personalización no responde",
      "El panel de marca del login cuenta la historia completa: de 3 tarjetas a 8 en cuadrícula de dos columnas — se suman automatización y SLA, activos e infraestructura, chat y asistente IA (Nexobot), reportes gerenciales y API e integraciones (tokens, endpoints, servidor MCP) — para no presentar una plataforma integral de TI como un simple helpdesk",
    ],
  },
  {
    version: "5.0.1",
    date: "2026-11-20",
    items: [
      "Hardening de seguridad tras auditoría OWASP Top 10 + seguridad de agentes IA (4 frentes, 45+ archivos): guardarraíles técnicos contra prompt injection en toda la capa IA — 17 patrones ES/EN con normalización unicode (bypass por full-width/zero-width bloqueado), delimitación de contenido no confiable en tickets/KB/hilo del bot, DLP de entrada y salida (enmascara claves API, tokens, hash de contraseñas) y rechazo 422 auditable de instrucciones manipuladas",
      "Autenticación endurecida: rate-limit de login por cuenta (inmune a rotación de IP/X-Forwarded-For), validación de cabecera Origin anti-CSRF en toda la API de mutación (middleware), cookie de sesión siempre SameSite=Lax, contador 2FA por usuario (no resectable renovando el desafío) y confinamiento server-side de cuentas con contraseña pendiente de cambiar (incluida la root de fábrica) hasta completar el cambio",
      "Superficie blindada: cabeceras de seguridad (CSP, nosniff, HSTS, Referrer-Policy, Permissions-Policy) sin romper el embebido en iframe del panel de vista previa, webhook de correo entrante con secreto compartido y rate-limit (el SMTP del gateway ahora escucha solo en 127.0.0.1), anti-SSRF en webhooks (bloqueo de IPs privadas/metadata y redirects), guarda anti formula-injection en CSV, XSS neutralizado en el sitio web de organizaciones, authorId de comentarios ya no suplantable por el cliente y adjuntos de BD/secretos retirados del repositorio con rotación del token de jobs",
      "Autorización corregida: filtros de tickets (pipeline de correo) solo editables por administración, vistas personales solo por su dueño o administración, borradores de la base de conocimiento invisibles fuera del personal TI (antes visibles a anónimos), lote JSON-RPC del servidor MCP limitado a 10 ítems y cuota diaria de IA aplicada también al canal del bot",
      "Informe de auditoría público (NEXOTI-AUDITORIA-SEGURIDAD-v5.0.1.md) con metodología, hallazgos por severidad con evidencia, correcciones trazadas requisito por requisito y diferidos explícitos con justificación"
    ],
  },
  {
    version: "5.0.0",
    date: "2026-11-19",
    items: [
      "Servidor MCP (Model Context Protocol): las capacidades de la plataforma se exponen como herramientas estándar para agentes de IA externos (asistentes corporativos, IDEs, automatizaciones) — 13 herramientas (tickets, base de conocimiento, inventario, indicadores, reportes), recursos consultables y 4 plantillas de prompt, autenticadas con tokens de API que heredan alcances, cuotas y auditoría; 60 lecturas y 10 escrituras por minuto como límite adicional",
      "Nexobot, el asistente de IA del chat: un miembro con identidad propia (distintivo «asistente IA», presencia en línea) que responde el chat interno del equipo y el chat de soporte del portal con pasos citados de la base de conocimiento, firma «— Nexobot (asistente IA)», badge «IA» en sus mensajes y política de escalado (palabras críticas, sin base suficiente) — con indicador de «escribiendo…» real y límites de cortesía",
      "Borrador IA en tickets: el botón «Borrador IA» del compositor redacta una sugerencia de respuesta con el contexto del caso y los artículos relevantes; cae en el editor para revisarlo antes de enviar, con aviso de las citas usadas",
      "Panel «Asistente IA» en Administración: interruptores independientes para la capa de IA y para el bot, tono (formal/cercano/técnico), idioma, autonomía, cuota diaria por usuario y palabras de escalado; gráfica de uso de 14 días, turnos recientes y registro de acciones del bot — los cambios aplican en caliente",
      "Capa de IA con degradación elegante: patrón adaptador de proveedor (z-ai activo), RAG léxico sobre la base de conocimiento publicada, cuota diaria por usuario con aviso amable, guardarraíles anti-inyección de prompts (delimitación de contenido no confiable, DLP básico, reglas no anulables) y trazabilidad completa de diálogos y uso",
      "Documentación v5.0: guía «Asistente IA — Nexobot, borradores y servidor MCP», novedades actualizadas, mapa funcional con 225 funcionalidades y glosario de 82 términos; comparativa pública contra soluciones del mercado con verificación del roadmap (download/NEXOTI-COMPARATIVA-v5.0.md)",
    ],
  },
  {
    version: "4.9.0",
    date: "2026-11-19",
    items: [
      "Manual del usuario con capturas reales: las tres ediciones (Markdown, HTML y PDF) incorporan 17 capturas de pantalla de la interfaz real (acceso, panel, mesa de servicio, ticket con pestaña Avanzado, centro de ayuda con búsqueda resaltada, automatización, seguridad, tokens, informe de uso, valoraciones, chat, organizaciones, portal, preferencias, modo oscuro y móvil) — el PDF pasa a 123 páginas y se regenera con el comando «bun run manual:pdf»",
      "Cronómetro de trabajo en vivo: en la pestaña Avanzado del ticket, inicia el cronómetro y deténlo cuando termines — el contador corre en tiempo visible y al detenerse registra la entrada de tiempo automáticamente; cada persona tiene un solo cronómetro activo y se ve quién lo está usando",
      "Cadenas de aprobación multinivel: al solicitar una aprobación eliges el nivel (1 a 5); los niveles superiores se activan al aprobarse los inferiores, los aprobadores del mismo nivel deciden en paralelo y un rechazo detiene la cadena (los niveles bloqueados muestran candado) — con resumen «Cadena: X aprobados · Y rechazados · Z pendientes» e insignia «Completa»",
      "Pausas automáticas del SLA: las reglas de automatización ganan las acciones «Pausar SLA» (con motivo) y «Reanudar SLA» (extiende el vencimiento por lo pausado), con la plantilla lista «Pausar SLA con el usuario» que congela el SLA al pasar el ticket a pendiente del usuario",
      "Presupuesto mensual por organización: define en cada organización un presupuesto de consumo de API (en la moneda de facturación); el informe de uso agrega por organización con porcentaje consumido y chip «Excedido», y los administradores reciben alertas al 80 % y 100 %",
      "Informe de uso con exportación CSV y analítica por endpoint: botón «Exportar CSV» (secciones de tokens, endpoints y organizaciones, compatible con Excel) y nuevas tablas «Endpoints más usados» (ruta, método, llamadas y errores de autenticación) y «Por organización»",
      "Documentación ampliada: novedades v4.9, guías de automatización y módulos actualizados; mapa funcional 219 funcionalidades y glosario de 79 términos",
    ],
  },
  {
    version: "4.8.0",
    date: "2026-11-18",
    items: [
      "Verificación en dos pasos OBLIGATORIA con periodo de gracia: en Administración → Seguridad la política pasa de opcional/recomendada a obligatoria con días de gracia configurables; quien no la tenga configurada entra a una pantalla bloqueante que solo permite activarla (o cerrar sesión) y, vencida la gracia, el acceso se deniega hasta que un administrador lo restablezca — la cuenta raíz siempre está exenta para no dejar la instancia sin rescate",
      "Rescate administrativo del doble factor: un administrador puede restablecer el segundo factor de cualquier usuario (buscador + confirmación con SU propia contraseña) para quien perdió el teléfono; el afectado recibe una notificación, todo queda en la bitácora y se le abre una gracia individual aunque la global haya vencido",
      "Registro de tiempo trabajado por ticket: en la nueva pestaña Avanzado del detalle se registran minutos (1-1440) con descripción, total acumulado visible (p. ej. «1h 15m»), historial con autor y borrado de entradas propias",
      "Aprobaciones de ticket: solicita la aprobación de un agente o administrador con comentario; el aprobador decide aprobar o rechazar desde el mismo panel, con notificaciones al aprobador y al asignado y evento en el historial",
      "Tickets padre-hijo: al crear un ticket puedes vincularlo a un ticket padre (buscador por código o título) y desde la pestaña Avanzado se navega al padre y a los hijos, se vincula por código o se desvincula — con protección contra ciclos",
      "Pausas del SLA: pausa el vencimiento con un motivo (espera de proveedor, aprobación pendiente…) y reanúdalo cuando quieras; la fecha de vencimiento se extiende exactamente por el tiempo pausado, el ticket pausado deja de contar como vencido y todo queda en el historial",
      "Valoraciones de la ayuda: al final de cada documento del Centro de ayuda responde «¿Te sirvió?» (sí/no + comentario opcional); un voto por persona actualizable, agregado visible y pestaña Valoraciones en la administración de la mesa con estadísticas y comentarios",
      "Facturación informativa de la API: activa el costo por llamada y la moneda en Administración → API y tokens, recibe alertas al 80% y 100% de la cuota mensual y consulta el Informe de uso mensual por token con costo estimado; el contador de consumo ahora se persiste en base de datos en cada llamada (tiempo real, sin esperas)",
      "SSO con PKCE y mapeo de roles: la autorización OpenID ahora usa PKCE S256 (verificación criptográfica del intercambio de código) y puede mapear los grupos del proveedor de identidad a roles de Nexo TI (solicitante/agente/administrador) sincronizándolos en cada inicio de sesión — la cuenta raíz nunca se degrada",
      "Manual del usuario en PDF nativo: edición editorial con portada a sangre, encabezados y numeración «Página X de Y» (download/NEXOTI-MANUAL-USUARIO.pdf, 103 páginas A4) además de la versión web imprimible",
    ],
  },
  {
    version: "4.7.0",
    date: "2026-11-18",
    items: [
      "Verificación en dos pasos (2FA TOTP): activa un segundo factor desde Preferencias → Seguridad y privacidad escaneando un código QR con tu app de autenticación (Google Authenticator, Authy, 1Password…); el login pide un código de 6 dígitos y recibes 8 códigos de respaldo de un solo uso para no quedarte fuera si pierdes el teléfono",
      "Inicio de sesión único (SSO · OIDC): el administrador conecta un proveedor de identidad corporativo en Administración → Seguridad (emisor, client ID/secret, creación automática de usuarios y rol por defecto) con prueba de conexión incluida; el botón «Continuar con…» aparece en el login solo cuando está activo",
      "Privacidad RGPD: cada usuario puede descargar todos sus datos personales en JSON o eliminar su cuenta (se anonimiza y se borran perfil y contactos; los tickets se conservan) desde Preferencias → Seguridad y privacidad",
      "Cuota y uso de la API: cada token define su propio límite de peticiones por minuto y una cuota mensual de llamadas, editables en cualquier momento; la tabla de tokens muestra el consumo real («Uso») con aviso claro al excederlo",
      "Plantillas de reglas: al crear una regla nueva elige entre 6 recetas listas (autoasignar por tema, escalar urgentes, round-robin por equipo, nota de bienvenida, avisar en SLA vencido, notificar cierre) que prellenan disparador, condiciones y acciones; todo sigue editable. Además, cancelar el diálogo ya no conserva un borrador fantasma",
      "Vista activa compartible por enlace: la vista guardada de tickets que aplicas queda en la URL (?view=…); al abrir ese enlace — incluso tras recargar — aterriza directo en Mesa de servicio con la vista puesta",
      "Búsqueda del Centro de ayuda con ranking y resaltado: los términos se puntúan por dónde aparecen (título, palabras clave, resumen, contenido) con soporte multi-término insensible a acentos, fragmento de contexto y coincidencias resaltadas",
      "Manual del usuario final consolidado: los 19 casos prácticos reunidos en un manual único con portada, índice, introducción por roles y 8 partes con transiciones (download/NEXOTI-MANUAL-USUARIO, edición web imprimible A4)",
      "Calidad interna: eliminada la deuda de tipos heredada de v4.6.1 (31 errores) y corregidas rutas del catálogo de SO que consultaban tablas inexistentes — ahora los conteos «en uso» salen del snapshot real de activos",
    ],
  },
  {
    version: "4.6.1",
    date: "2026-11-18",
    items: [
      "Condiciones de reglas con valores del sistema: con los operadores «es» y «no es» el valor se elige de un desplegable con lo que ya existe en el sistema (temas de ayuda, sedes, departamentos, equipos, organizaciones y los catálogos de estado, prioridad, tipo, categoría y canal); solo «contiene» acepta texto libre — se eliminan las condiciones que nunca emparejan por errores de digitación",
      "Tooltips en los iconos de acción de la tabla de reglas y de recurrencias: editar, probar (dry-run), historial de ejecuciones y eliminar explican qué hacen al pasar el mouse",
      "Corrección de la vista guardada «Mis abiertos asignados»: antes listaba los abiertos de toda la organización; ahora filtra por el responsable que la aplica. Las vistas guardadas con el propio usuario en «Asignado a» son dinámicas («yo»): se resuelven al usuario de la sesión en cada aplicación, aunque sean compartidas o el usuario cambie de rol. Incluye migración automática de bases existentes",
      "19 casos prácticos de usuario final (uno por módulo, de acceso a administración) en download/casos-practicos/ — base del futuro manual del usuario final",
      "Ayuda integrada depurada: la documentación habla del presente del producto (cómo usarlo, qué se puede y no se puede hacer) sin narrativas de versiones anteriores; la historia vive en el changelog versionado junto al código",
    ],
  },
  {
    version: "4.6.0",
    date: "2026-11-18",
    items: [
      "Motor de automatización con reglas visibles: elige un disparador (al crear, actualizar o comentar un ticket, o al vencer su SLA), condiciones (estado, prioridad, tema…) y acciones (asignar, escalar, notificar, nota interna, round-robin…); pruébalas sin cambios con cualquier ticket y consulta el historial de cada ejecución — Administración → Automatización",
      "Acciones en lote en la mesa de servicio: marca varios tickets con los mismos checkboxes de siempre y una barra flotante ofrece cambiar estado, prioridad, asignar agente o equipo, dejar nota interna o aplicar una macro — hasta 50 tickets por lote, todo queda en el historial de cada uno",
      "Macros reutilizables (estado + prioridad + asignación + nota en un clic) administrables por el equipo — distintas de los módulos de texto “::” que insertan texto, las macros ejecutan acciones",
      "API REST pública con tokens personales: cada integración externa actúa como su dueño (hereda su rol y el alcance solo lo limita), el token se muestra una sola vez, es revocable y respeta 8 alcances (tickets, comentarios, KB, inventario, reportes, panel, trabajos); referencia completa incluida y cada llamada queda auditada",
      "Webhooks salientes firmados: notifica a sistemas externos de tickets creados/actualizados/comentados/escalados con firma HMAC-SHA256 verificable, reintentos automáticos con espera creciente, prueba “Ping” y registro de entregas",
      "Mantenimiento automático: auto-cierre de tickets resueltos sin actividad (días y aviso configurable), asignación round-robin que reparte en ciclo entre el personal activo y tickets recurrentes que se crean solos (semanal a anual)",
      "Reportes programados por correo: resumen diario, rendimiento de agentes, SLA y backlog, con destinatarios y hora configurables y botón “Enviar ahora” (sin SMTP quedan en la bandeja de demostración)",
      "Trabajos programados con autenticación de servicio: corrige de raíz el barrido SLA que el gateway de correo llamaba sin credenciales (401 silencioso desde el origen) — ahora todo el mantenimiento corre autenticado cada minuto y el administrador puede ejecutarlo al momento",
      "Administración de la documentación madurada: cobertura por funcionalidad (no solo por módulo) con barras de progreso, y editor asistido que valida el contrato de metadatos en vivo con vista previa — seguirá versionada junto al código",
    ],
  },
  {
    version: "4.5.1",
    date: "2026-11-18",
    items: [
      "Sistema de Ayuda y Documentación Integrada en tres niveles complementarios: Centro de ayuda (manual completo con búsqueda, filtros por categoría/tipo, visor con tabla de contenidos y glosario), ayuda contextual en cada módulo («Estás en…» con qué puedes hacer según tu rol) y términos con definición inmediata junto a opciones poco evidentes (SLA, CSAT, modo focus, línea base, matriz de prioridades…)",
      "Documentación versionada junto al código fuente con contrato de metadatos por documento (identificador, categoría, tipo usuario/administración, roles, versión introducida y aplicable, última actualización y estado borrador/publicado/desactualizado): al agregar un módulo se agrega su documento siguiendo el mismo contrato, sin reconstruir el manual",
      "23 documentos (19 módulos + portal + acceso + preferencias + 4 guías) y glosario de 47 términos redactados con regla de contraste: la documentación nunca describe funcionalidades que el sistema no implementa — todo se levantó desde el código real (Mapa Funcional de 170 funcionalidades)",
      "Administración de la documentación (pestaña en Administración): cobertura por módulo (19/19), documentos sin doc, pendientes de actualización por versión, cambio de estado con confirmación y auditoría (historial de cambios), diferenciación usuario/administración y nota de gobierno del proceso",
      "Centro de ayuda transversal a los tres roles con atajo g+h, acceso desde «Acerca de» y visor de documentación también en el portal del cliente (diálogo abierto desde su barra de navegación)",
    ],
  },
  {
    version: "4.5.0",
    date: "2026-11-17",
    items: [
      "Atajos de teclado en toda la consola con hoja de ayuda (?): navegación con g+tecla entre vistas, j/k para recorrer la cola de tickets, Enter para abrir, r para responder, 1-5 para cambiar estado y f para el modo focus — nunca se activan mientras escribes en un campo y siempre existe la vía con ratón",
      "Panel de contexto 360 del solicitante dentro del ticket: tickets totales/abiertos/resueltos, CSAT promedio, organización y activos asignados (ventaja nativa: ningún comparado integra el inventario en el contexto) — la pestaña Solicitante ahora lo muestra todo sin salir del ticket",
      "Borradores de respuesta que nunca se pierden: guardado automático mientras escribes (badge “guardado HH:MM”) y restauración al reabrir el ticket desde cualquier navegador; además puedes compartir borradores con el equipo para revisión previa (patrón Zammad)",
      "Módulos de texto con “::” en el compositor del ticket: teclea ::saludo y inserta el fragmento al instante con navegación por teclado; administrables en Centro de ayuda con visibilidad por departamento o tema",
      "Preferencias de usuario: firma del agente que se inserta sola en tus respuestas, granularidad de notificaciones (asignaciones, comentarios, escalados, resumen) e idioma de correos — desde el menú de cuenta",
      "Prioridad ITIL con matriz urgencia×impacto configurable (estilo GLPI): el formulario sugiere la prioridad al elegir ambos ejes y el valor manual siempre prevalece; matriz editable en Centro de ayuda → Prioridades",
      "Modo focus para la cola: responder/resolver y saltar al siguiente ticket del filtro activo con una barra de acciones concentrada y posición en la cola",
      "Traffic Cop: si el ticket cambió mientras escribías tu respuesta, se te avisa antes de enviar con la opción de ver los cambios sin perder tu texto",
      "Plantillas de correo con 8 variables nuevas (ticket.priority/requester/assignee/url, organization.name, requester.phone, ticket.asset, ticket.lastComment) documentadas en el administrador de plantillas",
    ],
  },
  {
    version: "4.4.6",
    date: "2026-11-17",
    items: [
      "Portal de doble modalidad estilo osTicket: los clientes crean tickets con cuenta (historial completo) o sin cuenta (formulario público con verificación por correo), configurable en Administración → Centro de ayuda → Portal entre Solo autenticados / Autenticados y públicos (recomendado, por defecto) / Solo público",
      "Enlace privado para tickets sin cuenta: token de 180 días que viaja en el correo de confirmación y da acceso directo a consultar y responder UN ticket (sin historial); usarlo verifica el correo del solicitante y renueva la vigencia — sin SMTP el enlace se muestra en pantalla al crear",
      "Adjuntos del portal con restricciones: imágenes (png/jpg/webp/gif, pipeline de optimización) y documentos (pdf/txt/log/csv/doc/docx/xls/xlsx) con validación triple extensión↔MIME↔magic bytes, 5 MB por archivo, 3 adjuntos anónimo / 5 con cuenta, y rate-limit por IP; visibles en el portal y en la consola del agente",
      "Trazabilidad de creación: cada ticket distingue Solicitante (quién necesita el servicio) de Creado por (quién lo registró) con tipo de creación derivado del rol — Carlos puede registrar por teléfono la incidencia de Karla sin perder la identidad de ella",
      "Formulario del agente renovado: solicitante con búsqueda por nombre/correo/puesto, opción «otra persona (sin cuenta)», canal de entrada ampliado (portal/teléfono/presencial/WhatsApp/correo/sistema) y detalle con badges de creación y adjuntos descargables",
      "Lavado de cara del inicio del portal: hero corporativo a dos columnas con tarjeta ilustrativa del flujo, sección «Cómo funciona» en 3 pasos y CTA «Regístrate» en lugar de «Créala gratis»",
      "Auto-respuestas que ahora se envían de verdad por SMTP cuando está configurado (antes solo se registraban) con el enlace privado incluido, y hotfix de la ruta de subida del chat borrada por accidente en el commit de evidencia de v4.4.5",
    ],
  },
  {
    version: "4.4.5",
    date: "2026-11-16",
    items: [
      "Fix de los adjuntos del chat (el chat conectaba y permitía escribir pero ningún archivo se podía adjuntar): faltaba la ruta POST /api/chat/upload que el composer invocaba — ahora sube a staging con validación triple extensión↔MIME↔magic bytes, límite de 10 MB y rate-limit por usuario; el chat-service materializa el archivo al enviar (verificado E2E: subida → mensaje → descarga con checksum idéntico)",
      "El chat ahora avisa con sonido: ding discreto sintetizado en el propio navegador (sin archivos de audio) al llegar mensajes ajenos, con botón de silencio persistente; y si concedes el permiso desde la campana del chat, notificaciones del escritorio cuando la pestaña del sistema esté en segundo plano",
      "La burbuja del chat ya no se pierde: esmeralda con icono de mensaje y etiqueta “Chat” siempre visible, distinguible del resto de la aplicación",
      "Texto confuso del contexto resuelto: el aviso ahora dice exactamente qué se enviará (“El mensaje se enviará con la referencia [Contexto: …]”) con explicación de para qué sirve",
      "KPIs clicables en Proveedores/Contratos/Licencias: toca “Por vencer ≤60d” o “Vencidos” y la tabla se filtra sola (con resalte del filtro activo, selector de vencimiento en la barra y alertas con botón “Ver …”); nuevo KPI “Vencidas” en licencias y los KPIs de portafolio navegan entre pestañas",
      "Si un envío del chat falla (desconexión o error), el texto y los adjuntos listos se restauran solos — el staging sigue válido 24 h y reintentar no exige volver a subir",
    ],
  },
  {
    version: "4.4.4",
    date: "2026-11-16",
    items: [
      "Fix definitivo del chat en Docker (causa raíz de tres sesiones): el servidor standalone de Next cambia su directorio de trabajo a /app/app y los enlaces simbólicos de la imagen podían quedar anidados en silencio — la app firmaba sesiones con un secreto de la capa efímera y el chat verificaba contra el volumen. Ahora toda la app resuelve su estado (secreto de sesiones, bitácora, clave maestra, adjuntos del chat, cliente MariaDB) por NEXOTI_ROOT como el chat-service, el Dockerfile blinda los enlaces (el build revienta si el layout queda mal) y el chat diagnostica cada rechazo con motivo exacto (sin token / firma inválida / secreto no disponible / expirado)",
      "Recuperación de contraseña “olvidé mi clave”: con SMTP configurado llega un correo con enlace de un solo uso (1 hora) para poner la clave nueva; sin SMTP no se deja al usuario varado — se notifica a los administradores para el cambio manual, y si el correo falla también se avisa a los administradores como respaldo. Con límite anti-abuso por IP y sin revelar si la cuenta existe",
      "El portal del cliente es territorio exclusivo de los clientes finales: el botón de entrada y el regreso desde el portal solo los ve el root (los agentes escalan por canales internos y los administradores operan desde la consola)",
      "Detalle de ticket a pantalla completa y en nueva pestaña para el agente, con editor enriquecido en la respuesta (negrita, listas, tablas, enlaces e imágenes adjuntas con la misma barra de herramientas de los artículos) y el hilo renderizado con formato",
      "Botón “abrir en nueva pestaña” con enlace directo y compartible por código (?ticket=TKT-…): la pestaña nueva aterriza con el ticket ya abierto",
    ],
  },
  {
    version: "4.4.3",
    date: "2026-11-16",
    items: [
      "Build de Docker inmune al DNS caído del anfitrión: se eliminó la directiva # syntax=docker/dockerfile:1 (obligaba a descargar un frontend de docker.io antes de construir y mataba el build con “lookup auth.docker.io … server misbehaving”); nueva utilidad fix-docker-dns.sh en el kit que reinicia systemd-resolved y fija DNS públicos para los contenedores",
      "Test de velocidad rediseñado con prioridad en la salida a Internet: panel principal que mide bajada, subida, ping y jitter DESDE el servidor contra varios proveedores con respaldo automático (Cloudflare → Ookla/speedtest.net → OVH → Hetzner) por si Cloudflare falla o está filtrado; la ruta estación↔servidor (LAN interna) pasa a ser la medición secundaria de abajo",
      "Progreso real por fases en la prueba de Internet (servidor → latencia → bajada → subida): cada fase es una petición corta, con aviso de rutas descartadas y método de medición a la vista",
    ],
  },
  {
    version: "4.4.2",
    date: "2026-11-15",
    items: [
      "Fix del chat en Docker: cliente con fallback real a polling (tryAllTransports) y reconexión infinita; el contenedor ya no se detiene si solo cae el chat y el healthcheck vigila también el servicio de chat",
      "RBAC crítico: 63 rutas API con guards (alta de usuarios solo admin, reportes gerenciales solo admin, catálogos solo personal TI, tickets con alcance por rol); el agente ya no ve Reportes ni Administración y el cliente vive en el portal",
      "Portal del cliente rediseñado: experiencia profesional con cuentas propias, auto-registro con captcha firmado + honeypot + límite por IP, “Mis tickets” con detalle/respuesta/encuesta y verificación de correo cuando hay SMTP",
      "Contraseñas siempre visibles a elección: botón ojo en los 10 campos que carecían de él (cambio de clave, clave maestra, SMTP, buzones)",
      "Test de velocidad honesto: distingue la ruta interna (LAN) de la salida a Internet del servidor (nueva prueba contra speed.cloudflare.com) y la bajada usa 3 flujos paralelos",
      "Diagnóstico de red en Docker: iproute2 y tcpdump incluidos en la imagen, avisos de namespace de contenedor y variante de red host para ver la red física",
      "Fix del cambio de contraseña forzado que reaparecía al volver del portal (refresco de sesión en los dos puntos de re-entrada)",
    ],
  },
  {
    version: "4.4.1",
    date: "2026-11-13",
    items: [
      "Kit de despliegue ZIP: solo fuentes, orquestación Docker y guías — sin descargar el workspace completo",
      "Soporte dual SQLite/MySQL en contenedores: DATABASE_URL elige el motor en runtime (app, chat e inicializador)",
      "Vía de despliegue con MariaDB 11 embebido (docker-compose.mysql.yml) con healthcheck y volumen propio",
      "Guías empaquetadas en el kit: LEEME (inicio rápido), INSTALAR, ACTUALIZAR (versiones futuras) y MYSQL (embebido, externo y migración de datos)",
      "Constructor del kit versionado (scripts/make-deploy-kit.ts) para regenerar el paquete en cada versión futura",
    ],
  },
  {
    version: "4.4.0",
    date: "2026-11-13",
    items: [
      "Despliegue reproducible con Docker Compose: imagen todo-en-uno multi-etapa (app + chat + correo + gateway) sin instalar nada en el anfitrión",
      "Servicio de inicialización de base de datos: crea esquema y datos demo listos para usar (o solo root administrador en modo producción)",
      "Datos PERT/EVM incluidos en el seed demo del proyecto de referencia PRJ-0006",
      "Guía de despliegue Docker y análisis de viabilidad v5.0 (servidor MCP, IA y Nexobot) entregados en el panel de archivos",
    ],
  },
  {
    version: "4.3.0",
    date: "2026-11-12",
    items: [
      "Estimación PERT por tarea (optimista / más probable / pesimista) con duración esperada y desviación estándar",
      "Gestión de valor ganado (EVM): PV/EV/AC, SPI/CPI, EAC/VAC y tarifa horaria con presupuesto BAC",
      "Panel de Indicadores: KPIs, salud del proyecto, curva S, burndown y calculadora PERT",
      "Edición por arrastre en el diagrama de Gantt (mover y redimensionar) con deshacer y atajos de teclado",
      "Exportación del diagrama de Gantt a PNG y PDF",
    ],
  },
  {
    version: "4.2.0",
    date: "2026-11-11",
    items: [
      "Diagrama de Gantt interactivo con zoom día/semana/mes y ruta crítica resaltada",
      "Cálculo de ruta crítica (CPM) con holguras totales y libres por tarea",
      "Dependencias entre tareas: fin-inicio, inicio-inicio, fin-fin, inicio-fin con retardo",
      "Hitos, jerarquía de tareas (WBS) colapsable y línea base para medir desvíos",
      "Planificación por tarea: duración, avance, restricciones de calendario",
      "Calendario laboral por proyecto: días laborables y feriados",
      "Semáforo de salud del proyecto y progreso ponderado automático",
    ],
  },
  {
    version: "4.1.1",
    date: "2026-11-11",
    items: [
      "Diagnósticos de red: prueba de velocidad, ping, traceroute, DNS, puertos y más",
      "Advanced IP Scanner: descubre equipos de la red con puertos abiertos y fabricante",
      "Organizaciones con datos normalizados: identificación tributaria, contacto y direcciones",
      "Diálogo «Acerca de» simplificado: solo información del producto",
    ],
  },
  {
    version: "4.1.0",
    date: "2026-11-10",
    items: [
      "Fotos de activos: subida real de hasta 5 imágenes con galería y visor ampliado",
      "Subida de imágenes desde el dispositivo en el editor de la base de conocimiento",
      "Optimización automática de imágenes: reescalado, miniaturas y deduplicación por contenido",
      "Interfaz pulida para verse bien desde un teléfono de gama baja hasta un monitor grande",
    ],
  },
  {
    version: "4.0.0",
    date: "2025-11-09",
    items: [
      "Inventario: identificador de acceso remoto (RustDesk/AnyDesk) por activo",
      "Sistemas operativos de selección múltiple con versiones dependientes",
      "Catálogo administrable de sistemas operativos de la organización",
      "Especificaciones ampliadas: tarjetas gráficas, monitores y más (opcionales)",
      "Chat flotante persistente en la consola: arrastrable, minimizable y consciente del módulo actual",
    ],
  },
  {
    version: "3.0.0",
    date: "2025-11-08",
    items: [
      "Soporte dual de base de datos: SQLite y MariaDB con herramienta de migración integrada",
      "Módulo de chat interno en tiempo real (consola y portal del cliente)",
      "Administración de usuarios normalizada (4FN): perfiles y contactos multivaluados",
      "Inicio de sesión con usuario o correo electrónico",
      "Encuesta de satisfacción disponible en el portal del cliente (sin redundancias)",
      'Diálogo "Acerca de" y versionado centralizado',
    ],
  },
  {
    version: "2.2.0",
    date: "2025-11-08",
    items: [
      "Encuesta de satisfacción exclusiva para el solicitante del ticket",
      "Superadministrador root indeleble con cambio de contraseña forzado",
      "Notificaciones internas con campana y disparadores automáticos",
      "Gestión completa de usuarios, SMTP saliente y bitácora auditable",
      "Portal legible en tema oscuro y responsivo verificado a 375px",
    ],
  },
  {
    version: "2.1.0",
    date: "2025-11-07",
    items: [
      "Editor Markdown visual, KPIs de rendimiento del equipo",
      "Branding personalizable y portal modernizado",
      "Autenticación con rate-limit y bitácora con clave maestra",
    ],
  },
];
