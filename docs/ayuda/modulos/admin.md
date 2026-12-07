---
id: modulo.admin
titulo: Administración
categoria: Sistema
tipo: administracion
modulosRelacionados: [tickets, portal, assets, acceso, reports]
roles: [admin]
versionIntroducida: "2.0"
versionAplicable: "4.9"
ultimaActualizacion: 2026-11-19
estado: publicado
resumen: Catálogos maestros, automatización, seguridad, integraciones y ajustes de la plataforma en 20 pestañas
palabrasClave: [administración, catálogos, usuarios, SMTP, plantillas, baneo, marca, datos, automatización, webhooks, tokens, macros, reportes programados, seguridad, SSO, cuota, facturación, valoraciones, mapeo de roles, presupuesto, CSV, endpoints]
---

# Administración

## Qué es este módulo

Administración concentra los **catálogos maestros, la automatización, la seguridad, las integraciones y los ajustes de la plataforma** en 20 pestañas: Sedes, Departamentos, Usuarios, Monedas, Sistemas operativos, Mesa de servicio, Correo, Plantillas, SMTP, Baneo, Marca, Datos, Base de datos, Automatización, Webhooks, API y tokens, Macros, Reportes programados, Seguridad y Documentación. Como módulo de la consola lo ven solo los administradores (matriz de roles), pero el resto del personal participa donde le toca: los agentes crean sus propios tokens de API y aplican las macros desde la mesa de servicio.

La pestaña **Mesa de servicio** es la más densa: temas de ayuda con [campos dinámicos](nexoti:glosario.campos-dinamicos), planes [SLA](nexoti:glosario.sla), equipos, respuestas guardadas, filtros de tickets, [módulos de texto](nexoti:glosario.text-modules), la [matriz de prioridad](nexoti:glosario.matriz-prioridades), las modalidades de acceso del [portal](nexoti:glosario.portal-cliente) y — desde v4.8 — las [valoraciones](nexoti:glosario.valoracion-documento) de la documentación.

## Qué puedes hacer aquí

### Para administradores

**Estructura y usuarios**

- Administrar **Sedes**: CRUD de las sedes de la organización con tipo y datos principales; base de la estructura multi-sede.
- Administrar **Departamentos**: CRUD ligado a sede, usado por el enrutamiento de tickets y los perfiles de usuario.
- Administrar **Usuarios**: CRUD con roles, username y perfil laboral; el diálogo se organiza en 3 secciones (identidad, perfil, contactos 4FN), con cambio de contraseña y forzado de cambio.
- Administrar **Monedas**: catálogo multimoneda (GTQ/USD/EUR activas por defecto más catálogo mundial); los campos de moneda de toda la plataforma se actualizan al cambiarlo.

**Mesa de servicio (pestaña homónima)**

- Definir **temas de ayuda y campos dinámicos**: temas que enrutan los tickets (prioridad, departamento, SLA) con formularios de campos personalizados dinámicos — tipos extendidos y visibilidad condicional.
- Crear **planes SLA**: horas de gracia asociables a temas de ayuda que definen el vencimiento de los tickets.
- Crear **equipos** de agentes con miembros y conteo de tickets asignados; base de la asignación por equipo y los borradores compartidos.
- Mantener el catálogo de **respuestas guardadas** (canned): título, cuerpo Markdown y estado activo para insertarlas en las respuestas.
- Definir **filtros de tickets**: reglas que se aplican a cada ticket entrante (correo o portal); si coinciden, ejecutan acciones como asignar, priorizar o rechazar.
- Gestionar los **[módulos de texto](nexoti:glosario.text-modules)**: fragmentos reutilizables que los agentes insertan con «::», filtrables por tema de ayuda y con activación individual.
- Editar la **[matriz de prioridad](nexoti:glosario.matriz-prioridades)** urgencia × impacto → prioridad que alimenta la sugerencia automática del formulario de tickets.
- Configurar las **modalidades de acceso del portal** con radio-cards: solo autenticados, autenticados y públicos, o público total.
- Consultar las **[valoraciones de la ayuda](nexoti:glosario.valoracion-documento)** (v4.8) en la pestaña **Valoraciones**: estadísticas globales (total de valoraciones, % útil, comentarios), tabla por documento con su barra de % útil y diálogo con los comentarios de cada uno — qué documentos de la [ayuda integrada](nexoti:guia.sistema-de-ayuda) sirven y cuáles hay que reescribir.

**Correo y comunicaciones**

- Configurar **Correo (entrante)**: bandejas configurables, simulador de correo entrante para probar el pipeline completo y bitácoras de correos recibidos y notificaciones salientes.
- Editar las **plantillas de correo** por tipo de notificación con [variables](nexoti:glosario.variables-plantilla) `{{ticket.code}}`…, vista previa y catálogo de variables agrupadas.
- Configurar el **SMTP saliente** con prueba de envío; los toggles operativos del login (credenciales demo, avisos) viven en Personalización.
- Definir **reglas de baneo**: banlist de correos, dominios y asuntos que se rechazan al ingresar, con salto directo a la bitácora de correo para revisar el efecto.

**Seguridad (pestaña homónima)**

- Configurar el **[inicio de sesión único (SSO · OIDC)](nexoti:glosario.sso)**: interruptor de activación (exige [emisor](nexoti:glosario.emisor) y Client ID), nombre visible del botón del login («Continuar con…»), URL del emisor con descubrimiento automático de endpoints, Client ID/Secret, **aprovisionamiento de usuarios nuevos** al primer inicio con rol (Solicitante o Agente), URL de redirección copiable para registrar en el proveedor y **«Probar conexión»** que valida el emisor. Sin proveedor activo, el login local funciona igual. Desde v4.8: el intercambio usa **[PKCE](nexoti:glosario.pkce) S256** automáticamente y el **«Claim de grupos/roles»** (vacío usa `groups`) junto al **«Mapeo de grupos a roles»** en JSON (`{ "grupo": "rol" }` con roles solicitante/agente/administrador, hasta 30 grupos) sincroniza el rol de quien entra con su grupo del proveedor — la cuenta raíz nunca se degrada, sin coincidencia aplica el rol por defecto y cada cambio queda auditado.
- Definir la **política de doble factor**: **Opcional**, **Recomendado** u **Obligatorio** (v4.8) con **periodo de gracia en días (0-90)** — al activar Obligatorio se sella la fecha de inicio de la gracia (visible en la tarjeta); los usuarios gestionan su [2FA](nexoti:glosario.doble-factor) en Preferencias → Seguridad y privacidad, y quien entre sin 2FA (salvo la cuenta raíz, exenta) queda en la pantalla bloqueante «Verificación en dos pasos requerida» hasta configurarlo.
- **Restablecer el 2FA de un usuario** (v4.8): el [rescate](nexoti:glosario.rescate-2fa) administrativo — buscar un usuario activo, confirmar con la **contraseña del administrador** y limpiar su TOTP; el usuario recibe la notificación y un **periodo de gracia individual** (aunque la gracia global haya vencido), con la operación reforzada en la bitácora de auditoría. Los pasos exactos, en la guía de [Seguridad avanzada](nexoti:guia.seguridad-avanzada).

**Automatización, integraciones y mantenimiento**

- Definir **[reglas de automatización](nexoti:glosario.regla-automatizacion)**: disparador (al crear, al actualizar, al comentar o SLA vencido), hasta 10 condiciones que deben cumplirse todas y hasta 10 acciones en orden (prioridad, estado, asignaciones, round-robin, escalar, nota interna, notificar a roles, **pausar SLA con motivo o reanudar SLA** — v4.9), con **[plantillas](nexoti:glosario.plantilla-regla)** listas en el diálogo de nueva regla (7 recetas, incluida «Pausar SLA con el usuario»). Antes de activarlas puedes **probarlas sin cambios** (dry-run) sobre cualquier ticket, y cada ejecución queda en el historial con resultado y duración.
- Ajustar el **mantenimiento automático** en la misma pestaña: [auto-cierre](nexoti:glosario.auto-cierre) de tickets resueltos inactivos (activado, días y aviso previo, con nota de sistema), [round-robin](nexoti:glosario.round-robin) global y plantillas de [tickets recurrentes](nexoti:glosario.ticket-recurrente) con frecuencias de semanal a anual.
- Gestionar las **[macros](nexoti:glosario.macro)**: nombre + hasta 5 acciones reutilizables que los agentes aplican desde la barra de lote de la mesa de servicio (el [módulo de texto](nexoti:glosario.text-modules) «::» inserta texto; la macro ejecuta acciones).
- Registrar **[webhooks salientes](nexoti:glosario.webhook)** que avisan a sistemas externos de los eventos de tickets (creado/actualizado/comentado/escalado) con POST firmado ([HMAC](nexoti:glosario.firma-hmac) en `X-Nexoti-Signature`), reintentos automáticos, prueba Ping y registro de entregas.
- Administrar los **[tokens de API](nexoti:glosario.token-api)**: el personal los crea con sus [alcances](nexoti:glosario.alcance) (8 disponibles), se muestran una sola vez, son revocables y audita cada llamada; el admin ve los de toda la organización y cada agente solo los suyos. Cada token admite **[límite por minuto](nexoti:glosario.limite-minuto)** (1–600; vacío = global 120/min) y **[cuota mensual](nexoti:glosario.cuota-api)** (vacío = sin cuota) editables al crearlo o después, y la columna **«Uso»** muestra el consumo del período (`usados/cuota`); superarlos responde 429 con mensaje claro.
- Controlar los **costos con la [facturación informativa](nexoti:glosario.facturacion-api) de la API** (v4.8): la card **«Facturación de la API»** activa el cálculo (facturación on/off, costo por llamada y moneda) y las **alertas al 80 % y 100 %** de la cuota mensual, que llegan como notificaciones in-app. El contador de uso se persiste **en base de datos en cada llamada**, en tiempo real — la columna «Uso» siempre refleja el consumo real del período.
- Generar el **«Informe de uso»** de la API (v4.8; ampliado en v4.9): el botón abre un diálogo con el **mes a elegir**, el total de llamadas, el **costo estimado** y la **tabla por token** (llamadas y costo, con los revocados incluidos y marcados como tales); desde v4.9 suma la tabla **«Endpoints más usados»** (ruta normalizada y método, con llamadas y errores — los rechazos de rate, cuota y rol cuentan como errores) y la tabla **«Por organización»** (consumo del mes por cuenta contra su presupuesto). El mismo dato, en `GET /api/admin/api-usage/informe`.
- **Exportar el informe a CSV** (v4.9): el botón **«Exportar CSV»** del diálogo descarga el mes consultado en un archivo con **tres secciones** — `## Tokens`, `## Endpoints` (top 20) y `## Organizaciones` — y **BOM UTF-8** para que Excel lo abra con los acentos intactos (`GET /api/admin/api-usage/informe.csv`).
- Fijar el **[presupuesto mensual por organización](nexoti:glosario.presupuesto-organizacion)** (v4.9): el campo opcional **«Presupuesto API (mensual)»** del formulario de la organización (en la [moneda de facturación](nexoti:glosario.facturacion-api)) marca el límite de consumo del mes; el informe lo despliega con el **% consumido** y el chip **«Excedido»**, y los **administradores de la organización** reciben **alertas in-app al 80 % y al 100 %** del presupuesto (deduplicadas por organización, mes y umbral).
- Programar **[reportes por correo](nexoti:glosario.reporte-programado)**: resumen del día, rendimiento de agentes, SLA (vencidos y por vencer) y backlog, en envío diario/semanal/mensual a entre 1 y 10 destinatarios, con «Enviar ahora» y bandeja de demostración si no hay SMTP.
- Vigilar los **[trabajos programados](nexoti:glosario.trabajo-programado)**: el sistema ejecuta cada minuto el barrido SLA, el auto-cierre, las recurrencias, los reportes y los reintentos de webhooks; el admin puede lanzarlos al momento con «Ejecutar trabajos ahora».

**Marca, datos y plataforma**

- Personalizar la **marca**: logo (300 KB máx), nombre de la organización, textos del hero del portal, color de acento y vista previa en vivo; más toggles operativos del login.
- Ejecutar **operaciones de datos demo** irreversibles (restablecer demo, vaciar todo, dejar solo categorías KB, purgar usuarios no admin) que exigen escribir CONFIRMAR y la [clave maestra](nexoti:glosario.clave-maestra).
- Consultar la **[base de datos dual](nexoti:glosario.bd-dual)**: diagnóstico de solo lectura con proveedor activo (SQLite/MariaDB), paridad de esquemas, tamaño del archivo y comandos CLI copiables para migrar — nunca se migra desde la UI.
- Administrar el **catálogo de sistemas operativos** con familias y versiones: crear, renombrar, reordenar, activar/desactivar y eliminar; los activos guardan [snapshot](nexoti:glosario.snapshot-so).
- Editar la **documentación integrada** desde la pestaña Documentación: editor asistido para modificar el contenido de cada documento o crear nuevos, con validación del contrato de metadatos en vivo y vista previa (guardado con auditoría; la documentación sigue versionada junto al código), y panel de **cobertura por funcionalidad** con porcentaje global y barras por módulo.

## Cómo usarlo

**Puesta en marcha (instalación nueva):**

1. Entra a **Administración** (solo admin) y monta la estructura: **Sedes** → **Departamentos** → **Usuarios** con sus roles y perfiles laborales.
2. Define la **moneda** de operación: los campos de costo de toda la plataforma la siguen.
3. Carga el **catálogo de sistemas operativos** con las familias y versiones de tu parque.

**Configurar la mesa de servicio:**

1. En **Mesa de servicio** define los **temas de ayuda** con sus campos dinámicos (prioridad, departamento y SLA por tema).
2. Crea los **planes SLA**, los **equipos** y las **respuestas guardadas** de uso frecuente.
3. Ajusta los **filtros de tickets** (reglas para lo entrante), los **módulos de texto** y la **matriz de prioridad** a tu política.
4. Decide cómo entra el cliente: en **Mesa de servicio → Portal** elige la modalidad de acceso.

**Automatizar y conectar:**

1. Empieza por **Automatización**: crea la regla, pruébala sin cambios (dry-run) con un ticket real, actívala y revisa su historial las primeras veces.
2. Sube el mantenimiento a piloto automático en la misma pestaña: auto-cierre de resueltos, round-robin y plantillas de tickets recurrentes.
3. Conecta el exterior: **Webhooks** para avisar a otros sistemas de los eventos de tickets y **API y tokens** para que tus herramientas lean y escriban en Nexo TI (la referencia completa está en la guía «API», documento NEXOTI-API-v1).
4. Prepara las **macros** que repitan los equipos en su trabajo de cola y los **reportes programados** que deben llegar solos al correo.
5. Mantén la ayuda al día en **Documentación**: cobertura por funcionalidad y editor con validación del contrato en vivo.

**Comunicaciones, marca y plataforma:**

1. Habilita el correo: crea **bandejas** en Correo (usa el simulador para probar el pipeline completo), edita las **plantillas** con sus variables y configura **SMTP** con prueba de envío; protege la entrada con **reglas de baneo** (con salto a la bitácora para ver el efecto).
2. Dale identidad con **Marca**: logo (300 KB máx), nombre, textos del hero del portal y color de acento, con vista previa en vivo.
3. Vigila la plataforma en **Base de datos** (proveedor activo, paridad de esquemas, tamaño) y usa los comandos CLI copiables si planeas migrar.
4. Usa **Datos demo** solo en entornos de prueba: las operaciones son irreversibles y exigen escribir CONFIRMAR y la clave maestra.

**Endurecer la seguridad y gobernar la API (v4.8):**

1. En **Seguridad**, decide la política de doble factor; si la pones **Obligatoria**, avisa al equipo antes de activarla — al hacerlo se sella la fecha de inicio de la gracia y quienes no configuren su 2FA quedarán fuera al vencer (la cuenta raíz está exenta).
2. Ten a mano el **rescate**: «Restablecer 2FA de un usuario» (busca al usuario activo, confirma con tu contraseña) reabre la puerta a quien perdió el segundo factor, con gracia individual y bitácora.
3. Si usas SSO, configura el **claim de grupos** y el **mapeo de grupos a roles** para que el proveedor decida el rol al entrar (la cuenta raíz nunca se degrada) y revisa la bitácora los primeros días.
4. En **API y tokens**, activa la **facturación informativa** con tu costo por llamada y moneda, y revisa el **Informe de uso** cada mes: llamadas por token (revocados incluidos), **endpoints más usados** y **consumo por organización**, con **Exportar CSV** para llevarlo a Excel y alertas in-app al 80 % y 100 %.
5. Pon **presupuesto mensual** a las organizaciones que deban controlarse (campo del formulario de la cuenta): sus administradores recibirán las alertas al 80 % y 100 % y el informe marcará «Excedido» cuando se pase.

## Opciones y herramientas

| Opción | Qué hace | Dónde |
| --- | --- | --- |
| Sedes | CRUD de sedes con tipo y datos | Pestaña Sedes |
| Departamentos | CRUD ligado a sede para enrutamiento | Pestaña Departamentos |
| Usuarios | CRUD con roles y perfil en 3 secciones | Pestaña Usuarios |
| Monedas | Catálogo multimoneda global | Pestaña Monedas |
| Sistemas operativos | Catálogo con familias y versiones | Pestaña SO |
| Temas de ayuda | Enrutamiento + campos dinámicos | Mesa de servicio → Temas |
| Planes SLA | Horas de gracia por tema | Mesa de servicio → SLA |
| Equipos | Miembros y tickets asignados | Mesa de servicio → Equipos |
| Respuestas guardadas | Canned responses en Markdown | Mesa de servicio → Respuestas |
| Filtros de tickets | Reglas sobre tickets entrantes | Mesa de servicio → Filtros |
| Módulos de texto | Fragmentos «::» por tema | Mesa de servicio → Módulos |
| Matriz de prioridad | Editor urgencia × impacto | Mesa de servicio → Prioridades |
| Portal | Modalidades de acceso del portal | Mesa de servicio → Portal |
| Correo | Bandejas, simulador y bitácoras | Pestaña Correo |
| Plantillas | Editor con variables y vista previa | Pestaña Plantillas |
| SMTP | Configuración saliente con prueba | Pestaña SMTP |
| Baneo | Banlist con salto a la bitácora | Pestaña Baneo |
| Marca | Logo, nombre, hero, acento y toggles | Pestaña Marca |
| Datos demo | Operaciones irreversibles con CONFIRMAR | Pestaña Datos |
| Base de datos dual | Diagnóstico SQLite/MariaDB y CLI | Pestaña Base de datos |
| Reglas de automatización | Disparador + condiciones + acciones, con plantillas, dry-run e historial | Pestaña Automatización |
| Mantenimiento automático | Auto-cierre, round-robin y tickets recurrentes | Pestaña Automatización |
| Macros | Hasta 5 acciones reutilizables para el lote | Pestaña Macros |
| Webhooks | POST firmados a sistemas externos con reintentos y entregas | Pestaña Webhooks |
| Tokens de API | Tokens personales con alcances, límite por minuto y cuota mensual, columna «Uso» | Pestaña API y tokens |
| Facturación de la API | Facturación informativa on/off, costo por llamada, moneda y alertas 80 %/100 % | API y tokens → Facturación de la API |
| Informe de uso | Diálogo mensual: total de llamadas, costo estimado, tabla por token (revocados marcados), «Endpoints más usados» y «Por organización» | API y tokens → botón «Informe de uso» |
| Exportar CSV del informe | Descarga el mes en CSV con 3 secciones (tokens, endpoints, organizaciones) y BOM para Excel | Informe de uso → botón «Exportar CSV» |
| Presupuesto de organización | Campo mensual en la cuenta con % consumido, chip «Excedido» y alertas 80 %/100 % a los admins de la org | Formulario de organización + Informe de uso |
| Valoraciones de la ayuda | Stats (total, % útil, comentarios), tabla por documento y diálogo de comentarios | Mesa de servicio → Valoraciones |
| Seguridad | SSO OIDC (emisor, credenciales, aprovisionamiento, PKCE, mapeo de grupos a roles) y política de doble factor (opcional/recomendado/obligatorio con gracia) | Pestaña Seguridad |
| Restablecer 2FA | Rescate de un usuario sin segundo factor, con contraseña de admin y gracia individual | Pestaña Seguridad |
| Reportes programados | 4 informes periódicos por correo a 1-10 destinatarios | Pestaña Reportes programados |
| Documentación | Editor asistido y cobertura por funcionalidad | Pestaña Documentación |

## Conceptos clave

- **[Variables de plantilla](nexoti:glosario.variables-plantilla)** — tokens `{{…}}` que rellenan las plantillas de correo con datos reales.
- **[Matriz de prioridades](nexoti:glosario.matriz-prioridades)** — editable aquí, sugiere la prioridad en el formulario de tickets.
- **[Módulos de texto](nexoti:glosario.text-modules)** — catálogo de fragmentos insertables con «::».
- **[Tema de ayuda](nexoti:glosario.tema-ayuda)** — enruta prioridad, departamento, SLA y campos dinámicos.
- **[SLA](nexoti:glosario.sla)** — planes de horas de gracia asociables a temas.
- **[Clave maestra](nexoti:glosario.clave-maestra)** — secreto que autoriza operaciones destructivas y la auditoría.
- **[Base de datos dual](nexoti:glosario.bd-dual)** — SQLite/MariaDB con diagnóstico de paridad y migración por CLI.
- **[Snapshot de SO](nexoti:glosario.snapshot-so)** — los activos congelan la versión del catálogo al momento del registro.
- **[Portal del cliente](nexoti:glosario.portal-cliente)** — sus modalidades de acceso se configuran aquí.
- **[Regla de automatización](nexoti:glosario.regla-automatizacion)** — disparador + condiciones + acciones que corren en el servidor.
- **[Macro](nexoti:glosario.macro)** — hasta 5 acciones reutilizables que los agentes aplican en lote.
- **[Webhook](nexoti:glosario.webhook)** — aviso POST firmado a sistemas externos con registro de entregas.
- **[Token de API](nexoti:glosario.token-api)** — credencial personal con alcances para la API REST v1.
- **[Auto-cierre](nexoti:glosario.auto-cierre)** — cierre automático de resueltos inactivos con aviso previo.
- **[Reporte programado](nexoti:glosario.reporte-programado)** — los 4 informes periódicos por correo.
- **[SSO](nexoti:glosario.sso)** — acceso con proveedor de identidad corporativo; se activa y configura aquí.
- **[OIDC](nexoti:glosario.oidc)** — el protocolo del SSO, con descubrimiento automático desde el emisor.
- **[Emisor (issuer)](nexoti:glosario.emisor)** — URL base del proveedor de identidad, dato principal del SSO.
- **[Cuota de API](nexoti:glosario.cuota-api)** — tope mensual de llamadas asignable a cada token.
- **[Límite por minuto](nexoti:glosario.limite-minuto)** — ritmo máximo de peticiones por token (global 120/min).
- **[Facturación informativa (API)](nexoti:glosario.facturacion-api)** — costo estimado por llamada con alertas de cuota; no es una factura real.
- **[Presupuesto de organización](nexoti:glosario.presupuesto-organizacion)** — límite mensual de consumo de API por cuenta, con % e informe y alertas al 80 %/100 %.
- **[Valoración de documento](nexoti:glosario.valoracion-documento)** — el «¿Te sirvió?» del final de cada documento de la ayuda.
- **[PKCE (SSO)](nexoti:glosario.pkce)** — verificación criptográfica del intercambio de código del SSO, sin estado en servidor.
- **[Periodo de gracia (2FA)](nexoti:glosario.periodo-gracia-2fa)** — días que corren desde que se activa la política Obligatorio (o un rescate) antes de denegar el acceso.
- **[Rescate de 2FA](nexoti:glosario.rescate-2fa)** — restablecimiento administrativo del doble factor de otro usuario, con contraseña de admin.

## Relación con otros módulos

- [Mesa de servicio](nexoti:modulo.tickets) — consume temas, SLA, equipos, canned, filtros, módulos y matriz configurados aquí.
- [Portal del cliente](nexoti:modulo.portal) — la marca, el hero y las modalidades de acceso se controlan desde Administración.
- [Inventario](nexoti:modulo.assets) — el catálogo de SO alimenta los snapshots de los activos.
- [Accesos](nexoti:modulo.access) — usuarios y departamentos definidos aquí sostienen las solicitudes de acceso.
- [Reportes](nexoti:modulo.reports) — la bitácora de auditoría y la clave maestra acompañan la visión gerencial.
- Guía de [Automatización](nexoti:guia.automatizacion) — el recorrido completo de reglas, macros, lote, webhooks, tokens y mantenimiento automático.
- Guía de [Seguridad avanzada](nexoti:guia.seguridad-avanzada) — doble factor, SSO y privacidad, con los pasos exactos de cada flujo.
