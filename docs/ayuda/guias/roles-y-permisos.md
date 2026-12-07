---
id: guia.roles-y-permisos
titulo: Roles y permisos
categoria: Guías
tipo: usuario
modulosRelacionados: [admin, reports, portal, acceso]
roles: [admin, agente, solicitante]
versionIntroducida: "4.5.1"
versionAplicable: "4.6"
ultimaActualizacion: 2026-11-18
estado: publicado
resumen: Qué ve y qué puede hacer cada rol en la consola y el portal de Nexo TI
palabrasClave: [roles, permisos, admin, agente, solicitante, portal, VIEW_ROLES]
---

# Roles y permisos

## Los cuatro roles

Nexo TI maneja cuatro roles de usuario:

- **Administrador (`admin`)** — personal TI con poder total: ve los 14 módulos de la consola, incluidos [Reportes](nexoti:modulo.reports) (gerencia) y [Administración](nexoti:modulo.admin) (catálogos y ajustes de la plataforma).
- **Agente (`agente`)** — personal TI de primera línea: opera tickets, chat, inventario, proyectos y demás módulos operativos, pero **no** ve Reportes ni Administración.
- **Solicitante (`solicitante`)** — el cliente final que necesita el servicio. **Su hogar es el [portal del cliente](nexoti:modulo.portal)**, no la consola.
- **Portal (`portal`)** — el visitante del portal: puede ser anónimo o tener cuenta de cliente; su experiencia completa vive en el portal.

## Qué vistas ve cada rol en la consola

La navegación se filtra con la **matriz VIEW_ROLES**. Esta es la matriz real:

| Vista | admin | agente | solicitante |
| --- | --- | --- | --- |
| [Panel](nexoti:modulo.dashboard) | ✓ | ✓ | — |
| [Mesa de servicio](nexoti:modulo.tickets) | ✓ | ✓ | ✓* |
| [Chat](nexoti:modulo.chat) | ✓ | ✓ | — |
| [Incidencias](nexoti:modulo.issues) | ✓ | ✓ | ✓* |
| [Proyectos y tareas](nexoti:modulo.projects) | ✓ | ✓ | — |
| [Inventario](nexoti:modulo.assets) | ✓ | ✓ | — |
| [Infraestructura](nexoti:modulo.infrastructure) | ✓ | ✓ | — |
| [Diagnósticos](nexoti:modulo.diagnostics) | ✓ | ✓ | — |
| [Accesos](nexoti:modulo.access) | ✓ | ✓ | — |
| [Proveedores](nexoti:modulo.suppliers) | ✓ | ✓ | — |
| [Base de conocimiento](nexoti:modulo.kb) | ✓ | ✓ | ✓* |
| [Organizaciones](nexoti:modulo.orgs) | ✓ | ✓ | — |
| [Reportes](nexoti:modulo.reports) | ✓ | — | — |
| [Administración](nexoti:modulo.admin) | ✓ | — | — |

\* El solicitante **no usa la consola en la práctica**: al iniciar sesión se le redirige al portal (ver abajo). La matriz incluye mesa/incidencias/KB para su rol como **defensa en profundidad** — las APIs además filtran: `/api/tickets` solo devuelve *sus* tickets, e `issues`/`kb` son públicas.

## Qué puede y qué no puede hacer cada rol

**Administrador — puede:**

- Todo lo del agente, más reportes gerenciales ([TMR](nexoti:glosario.tmr), costos TI, operación por sede) y la [bitácora de auditoría](nexoti:glosario.bitacora-auditoria).
- Gestionar [Administración](nexoti:modulo.admin): usuarios y roles, catálogos, temas de ayuda y [campos dinámicos](nexoti:glosario.campos-dinamicos), [planes SLA](nexoti:glosario.sla), filtros de tickets, [plantillas de correo](nexoti:glosario.variables-plantilla), SMTP, [baneo](nexoti:modulo.admin), marca, datos demo y diagnóstico de [base de datos dual](nexoti:glosario.bd-dual).
- Gestionar la automatización completa (ver [Automatización](nexoti:guia.automatizacion)): [reglas](nexoti:glosario.regla-automatizacion) con su prueba e historial, [auto-cierre](nexoti:glosario.auto-cierre), [round-robin](nexoti:glosario.round-robin) y [recurrencias](nexoti:glosario.ticket-recurrente).
- Conectar el exterior: [webhooks](nexoti:glosario.webhook) salientes, [macros](nexoti:glosario.macro) y [reportes programados](nexoti:glosario.reporte-programado); y ver los [tokens de API](nexoti:glosario.token-api) de toda la organización.
- Editar la documentación integrada con el editor asistido (validación del contrato en vivo, vista previa y guardado auditado) y vigilar su cobertura por funcionalidad.
- Cambiar estados de la documentación y auditar el sistema de ayuda (ver [El sistema de ayuda](nexoti:guia.sistema-de-ayuda)).

**Administrador — no puede (por diseño):**

- Migrar la base de datos desde la interfaz (el diagnóstico dual es de solo lectura; la migración es por CLI).
- Operar como cliente en el portal: la entrada al portal y el regreso están reservados al root (ver abajo).

**Agente — puede:**

- Atender la [mesa de servicio](nexoti:modulo.tickets) completa: colas, vistas guardadas, respuestas, [notas internas](nexoti:glosario.notas-internas), [fusión](nexoti:glosario.fusion-tickets), [CSAT](nexoti:glosario.csat)…
- Procesar la cola de golpe: **acciones en lote** sobre hasta 50 tickets (estado, prioridad, asignación, nota interna) y aplicación de **[macros](nexoti:glosario.macro)** desde la barra flotante.
- Crear sus propios **[tokens de API](nexoti:glosario.token-api)** con los [alcances](nexoti:glosario.alcance) que necesiten (ve y revoca solo los suyos, nunca los de sus compañeros).
- Chatear (interno y [flotante](nexoti:modulo.chat-flotante)), gestionar inventario, infraestructura, accesos, proveedores, KB, organizaciones, proyectos, incidencias y diagnósticos.
- Consultar artículos de administración de la ayuda que no requieran permisos de admin para *ejecutar* (la documentación marcada como de administración muestra candado para no-admin).

**Agente — no puede:**

- Ver [Reportes](nexoti:modulo.reports) ni [Administración](nexoti:modulo.admin): la matriz se los oculta.
- Dar de alta usuarios, editar catálogos ni tocar ajustes de plataforma: los endpoints lo rechazan con 403.
- Entrar al portal como cliente (solo el root).

**Solicitante — puede:**

- Todo desde el [portal](nexoti:modulo.portal): abrir tickets (con adjuntos), seguirlos en «Mis tickets», responder, consultar por código o con su [enlace privado](nexoti:glosario.enlace-privado), leer la KB pública, ver la [página de estado](nexoti:glosario.pagina-estado), chatear con soporte y calificar con [CSAT](nexoti:glosario.csat).
- Gestionar sus [preferencias](nexoti:modulo.preferencias) y su contraseña.

**Solicitante — no puede:**

- Ver la consola: al iniciar sesión aterriza directo en el portal, sin botón de regreso.
- Ver tickets de otros clientes: las APIs filtran por dueño (las vistas «✓*» de la matriz son solo respaldo).
- Ver KPIs internos, catálogos o cualquier dato del departamento de TI.

## El caso del solicitante

**El hogar del cliente es el portal**:

- El login de un solicitante renderiza directamente el [PortalView](nexoti:modulo.portal), sin acceso a la consola.
- La matriz VIEW_ROLES lo incluye en mesa/incidencias/KB únicamente como **defensa en profundidad** (si el código cambiara, la API seguiría filtrando sus datos).
- Su experiencia completa — tickets, estado, KB, chat, encuestas — vive en el portal, y la modalidad exacta (anónimo, cuentas o ambas) la define el admin en [Administración](nexoti:modulo.admin) → Mesa de servicio → Portal.

## El root

El **root** es el administrador raíz de la instancia (`isRoot`). Además de todos los poderes del admin, es el único que puede:

- **Entrar al portal del cliente** desde la consola (botón «Portal del cliente») para previsualizar la experiencia del cliente, y **regresar** a la consola.
- Operaciones reservadas de la plataforma (p. ej. purga de usuarios no admin en Datos demo).

Agentes y administradores «normales» escalan soportes por canales internos y operan desde la consola: el portal es territorio de los clientes finales.

## Preguntas rápidas

- **¿Por qué no veo Reportes?** — Porque eres agente; los reportes gerenciales son exclusivos de admin.
- **¿Puedo cambiar mi rol?** — No: los roles los asigna un administrador en [Administración → Usuarios](nexoti:modulo.admin).
- **¿Un cliente puede ver la consola?** — No; su sesión abre el portal directamente.
- **¿Dónde se configura quién ve qué?** — La matriz VIEW_ROLES es parte de la plataforma (defensa en profundidad); la experiencia de cada rol se apoya además en guards de API por rol.
