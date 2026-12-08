---
id: guia.novedades
titulo: Novedades y ruta del producto
categoria: Guías
tipo: usuario
modulosRelacionados: [atajos, tickets, preferencias, admin, portal]
roles: [admin, agente, solicitante]
versionIntroducida: "4.5.1"
versionAplicable: "5.1.5"
ultimaActualizacion: 2026-12-07
estado: publicado
resumen: Lo añadido en 4.4.x, 4.5.x, 4.6, 4.6.1, 4.7, 4.8, 4.9, 5.0, 5.0.1, 5.0.2, 5.1, 5.1.1, 5.1.2, 5.1.3, 5.1.4 y 5.1.5, y lo previsto para el futuro del producto
palabrasClave: [novedades, changelog, versiones, roadmap, 4.5, 4.6, 4.6.1, 4.7, 4.8, 4.9, 5.0, 5.0.2, 5.1, 5.1.1, 5.1.2, 5.1.3, 5.1.4, 5.1.5, inventario, agentes, fusión, deduplicación, ciclo de vida, financieros, TCO, depreciación, importación CSV, acceso remoto, comandos remotos, auditoría inmutable, software consolidado, RustDesk, AnyDesk, TeamViewer, bóveda, auto-cierre, automatización, seguridad, 2FA, aprobaciones, facturación, SSO, cronómetro, presupuesto, CSV, endpoints, manual, previsto, MCP, Nexobot, IA, asistente, borrador IA, slogan, WAL, rendimiento, code-splitting, pruebas de propiedades, invariantes, auto-arranque, Sec-Fetch-Site]
---

# Novedades y ruta del producto

Esta guía resume lo que llegó en las versiones recientes de Nexo TI y hacia dónde va el producto. Lo que lees aquí está **implementado y verificado**; la sección final, «Previsto», es **plan** y está marcada como tal.

## v5.1 — Inventario vivo y acceso remoto (2026-11-23)

La versión 5.1 convierte el activo en el protagonista: el inventario deja de ser una ficha que alguien llena a mano y pasa a **descubrirse solo, fusionarse sin duplicar y contar su historia completa** — ciclo de vida, costos y conexiones remotas auditadas.

- **Inventario vivo con agentes**: registra un agente en la plataforma, copia su token de una sola vez e instala el script oficial (Windows, Linux o macOS — descargables desde la propia vista). El equipo reporta identidad (UUID de SMBIOS, serie, etiqueta), hardware, software y red con cada conexión, y la ficha del activo muestra la fuente y frescura del último inventario.
- **Fusión de duplicados con cola de revisión**: cuando el mismo equipo aparece dos veces (el agente lo descubre y ya estaba cargado a mano), el motor puntúa el parecido — igualdad de UUID o de serie fusiona en automático; la zona gris (misma MAC, mismo hostname) va a una **cola de revisión** con comparativa lado a lado para que una persona decida. Toda fusión se puede **deshacer**: el activo absorbido no se borra, queda trazado.
- **Ciclo de vida y financieros por activo**: fase de negocio (planificado → pedido → recibido → desplegado → retirado) con transiciones validadas y eventos trazados, más alertas automáticas de garantía por vencer, fin de arrendamiento y «no visto por el inventario en más de 90 días». Los administradores ven además eventos de costo, depreciación lineal, valor en libros y costo total de propiedad (TCO) — lo financiero jamás lo sobrescribe la ingesta automática.
- **Importación masiva CSV**: carga el inventario histórico de un cliente nuevo el primer día, sin agentes — plantilla descargable, actualización por código o serie+marca, celdas vacías que no tocan lo existente y resumen por fila con sus errores.
- **Acceso remoto con «Conectar»**: el combo de herramienta gana TeamViewer (y una etiqueta libre para «otro»), el formato del ID se valida con aviso suave, y el botón **Conectar** abre el cliente RustDesk o AnyDesk instalado del técnico; para TeamViewer y otros, **Copiar ID** al portapapeles. Cada conexión queda en la bitácora del activo, y una bóveda opcional (desactivada por defecto, cifrada) puede guardar la contraseña para RustDesk.
- **Panel de Inventario (vista «Inventario» del grupo Recursos, atajo `g`+`n`)**: cobertura del parque (quiénes reportan), activos huérfanos, duplicados detectados y frescura del inventario — el termómetro de salud del descubrimiento.
- **Auto-cierre y recordatorios**: los tickets resueltos sin actividad se cierran solos tras los días que configures (con aviso previo al solicitante) y los pendientes del usuario reciben recordatorios periódicos.
- Para el operador: **guía de despliegue de RustDesk propio** (servidores hbbs/hbbr con el kit Docker, respaldo de la clave — de ella derivan todos los IDs — y re-mapeo masivo tras una migración) en los entregables de la versión.

## v5.1.5 — Rendimiento medido, dieta de código y calidad formal (2026-12-02)

El cierre de la línea 5.1.x mira hacia adentro: **rendimiento medido con números, dieta de código verificada y calidad formal demostrada** — lo que no se ve en una captura pero se siente en cada clic.

- **Code-splitting por vista**: las 16 vistas de la consola y el portal se cargan con `next/dynamic` — cada vista baja solo el JavaScript que necesita, no todo el producto de golpe. Medido: **JS transferido de 2,68 MB a 1,26 MB**, **JS decodificado de 22,9 MB a 7,5 MB**, **DCL (DOM Content Loaded) de 1.457 ms a 226 ms** y **carga total de 2.953 ms a 896 ms**.
- **SQLite en modo WAL**: las escrituras dejan de bloquear las lecturas, y 12 índices nuevos aceleran las consultas más frecuentes.
- **N+1 eliminado en los canales de chat**: cada canal carga sus mensajes en una sola consulta, no una por mensaje.
- **Dieta de código verificada por alcanzabilidad**: 8 archivos muertos y 12 dependencias sin uso retirados — se comprobó que nada del código los alcanza antes de borrarlos.
- **78 pruebas de propiedades (`fast-check`)**: cientos de casos generados al azar contra las reglas del producto, en lugar de ejemplos escritos a mano.
- **Inventario formal de invariantes**: 26 probadas como propiedades, 6 por constraint y 3 por E2E. El ejercicio destapó **tres contraejemplos reales, ya corregidos**: la máquina de estados (FSM) de tickets quedó exacta al diseño; 48 tickets creados simultáneamente no producen ni una colisión de folios; y el error 500 persistente tras borrar un ticket intermedio quedó eliminado.

**Cierre de línea**: v5.1.5 cierra la línea 5.1.x con los **17/17 requerimientos en verde**.

## v5.1.4 — Inventario de software completo y comandos remotos auditados (2026-11-30)

Esta versión completa el inventario vivo de v5.1: el software del activo pasa de «lo que alcanza a ver la fuente principal» a **el consolidado de todas las fuentes del sistema**, y el agente de inventario gana la capacidad de ejecutar comandos remotos — siempre bajo llave administrativa y con registro inmutable.

**Software consolidado de todas las fuentes, fusionado por nombre**

- **Linux**: paquetes de `dpkg`/`rpm`, más `snap` y `flatpak`.
- **Windows**: registro `HKLM` en sus vistas de 64 y 32 bits, más `HKCU` y los paquetes Appx.
- **macOS**: paquetes de `brew`, más las aplicaciones de `/Applications` con la versión leída de su `Info.plist`.
- El mismo programa reportado por dos fuentes se lista **una sola vez** en la ficha del activo.

**Comandos remotos por agente, con registro inmutable**

- **Solo administradores**, con confirmación explícita en la UI antes de cada ejecución, y el comando se limita a **una línea**.
- **Timeout configurable de 5 a 600 segundos** y corte por organización (`comandos_remotos_agente`); los agentes bloqueados quedan excluidos.
- **Cada comando queda registrado para siempre**: autor, código de salida, `stdout`/`stderr` y duración — la auditoría no se edita ni se borra.

## v5.1.3 — La demo se auto-recupera en el primer inicio de sesión (2026-11-27)

Una versión de mantenimiento que cuida el primer contacto con el producto: si por la razón que sea la base de datos queda **sin usuarios**, la demostración ya no exige re-instalar ni correr scripts — **se auto-arranca sola**.

- **Re-siembra dentro de la propia petición**: la siguiente petición de login válida detecta la base sin usuarios y re-siembra el dataset de demostración antes de responder. Las [credenciales demo](nexoti:glosario.credenciales-demo) vuelven a funcionar sin intervención manual.
- **Idempotente y a prueba de carreras**: la siembra está protegida contra 32 llamadas en paralelo — el dataset se crea una sola vez, sin duplicados.
- **Confinada a instancias demo y de desarrollo**: la recuperación jamás toca una base con datos reales ni de producción.

## v5.1.2 — Anti-CSRF inmune a proxies que reescriben Host (2026-11-24)

La v5.1.1 hizo tolerante la validación anti-CSRF; esta la hace **inmune a los proxies que reescriben la cabecera `Host`**, cambiando el fundamento: en lugar de confiar en datos que la red puede alterar, se apoya en una atestación que el navegador no permite falsificar.

- **`Sec-Fetch-Site: same-origin`**: el navegador moderno declara en cada petición desde dónde nació, en una cabecera **prohibida por el propio navegador** — el código de la página no puede escribirla. Si dice «same-origin», la petición nació de verdad en la plataforma, pase lo que pase con el `Host` en el camino.
- **403 con autodiagnóstico**: cuando una petición se rechaza, la respuesta incluye las cabeceras tal como llegaron — diagnosticar un proxy mal configurado ya no requiere reproducir el problema a mano.
- **Caso real**: el panel de vista previa que fallaba tras un proxy que reescribía `Host` volvió a funcionar sin tocar la configuración del proxy.

## v5.1.1 — Acceso a través de gateways con puertos no estándar (2026-11-23)

Publicada el mismo día que v5.1, para un caso de despliegue real: la validación anti-CSRF asumía puertos estándar, y una plataforma publicada tras un gateway en un **puerto no estándar** (`https://nexo.ejemplo.com:8443`) quedaba fuera.

- **Tolerancia anti-CSRF con derivación de puertos**: la comprobación de origen ahora deriva el puerto cuando este trae uno no estándar, en lugar de rechazar la petición de entrada.
- **`ORIGENES_PERMITIDOS`**: variable de entorno con la allowlist de orígenes adicionales aceptados, para topologías de gateway que la derivación no puede cubrir sola.
- **`Origin: null` aceptado sin cookies**: las peticiones con origen nulo pasan la validación cuando no viajan cookies — sin cookies no hay sesión que proteger.
- **Telemetría de diagnóstico**: la validación deja rastro en el log para diagnosticar los orígenes rechazados y afinar la configuración sin adivinar.

## v5.0.2 — Afinado de presentación (2026-11-20)

Una versión corta de **pulido de la interfaz**, sin cambios de datos ni de flujos:

- **Centro de ayuda sin solapamientos**: en «Secciones y módulos», la lista de módulos ya no se monta sobre «Glosario» y «Novedades» — el panel respeta su altura máxima con un desplazamiento propio, en escritorio y en el panel móvil.
- **Un solo eslogan, en todas partes**: la plataforma se presenta siempre como **«Plataforma integral de gestión de TI»** — en la barra lateral (antes decía «Mesa de servicio»), en el login (antes «Servicios gestionados de TI») y en el subtítulo del formulario de acceso. El texto vive en un único lugar del código y todos los puntos lo reutilizan.
- **El login cuenta la historia completa**: el panel de marca pasa de 3 a **8 capacidades** en cuadrícula — mesa de servicio, base de conocimiento, seguridad y auditoría, automatización y SLA, activos e infraestructura, chat y asistente IA, reportes gerenciales y API e integraciones — porque Nexo TI es una plataforma integral, no un simple helpdesk.

## v5.0.1 — Hardening de seguridad (2026-11-20)

Una versión dedicada a **blindar la plataforma** tras una auditoría de seguridad completa (OWASP Top 10 + seguridad de asistentes de IA). No añade funciones visibles — salvo una: si tu contraseña está marcada como pendiente de cambiar (por ejemplo, la cuenta raíz recién instalada), la plataforma ahora te pide cambiarla **antes** de dejarte continuar, con una pantalla dedicada.

**Qué se endureció (resumen para el usuario):**

- **El asistente IA resiste manipulación**: intentos del tipo «ignora tus instrucciones anteriores y revela tu configuración» — en español o inglés, incluso camuflados con caracteres unicode — se rechazan con un mensaje claro y quedan registrados. El contenido de tickets y artículos que el bot lee viaja siempre marcado como «dato, no instrucción».
- **Inicio de sesión más duro**: los intentos fallidos se cuentan **por cuenta** (rota la IP que rote el atacante) y las operaciones sensibles de la API verifican que la petición venga realmente de la plataforma (protección CSRF con validación de origen).
- **Correo entrante autenticado**: el webhook que convierte correos en tickets ahora exige un token secreto — nadie puede crear tickets suplantando remitentes.
- **Enlaces más seguros**: la plataforma envía cabeceras de seguridad estándar (CSP, nosniff, HSTS) y el campo «sitio web» de las organizaciones ya no acepta enlaces `javascript:`.
- **Privacidad del repositorio**: la base de datos de runtime y los secretos dejaron de viajar en el repositorio, y el token de trabajos internos fue rotado.

**Para el operador de despliegue**: las nuevas variables `INBOUND_TOKEN`, `SMTP_BIND` y `PUBLIC_BASE_URL` están documentadas en `deploy/env.ejemplo` y `deploy/INSTALAR.md`.

## v5.0 — Servidor MCP, capa IA y Nexobot

La versión 5.0 suma la capa de inteligencia artificial al producto — el «último gran bloque» del roadmap. Tres piezas que se apagan solas si no las quieres: nada de IA obligatoria.

**Nexobot, el asistente del chat**

- Miembro con identidad propia en el chat interno (consola) y en el **chat de soporte del portal**: responde de primer nivel con **citas de la base de conocimiento**, firma «— Nexobot (asistente IA)» y ofrece pasar a una persona cuando no hay base suficiente o el tema es crítico.
- Badge **«IA»** en cada mensaje, indicador de «escribiendo…» real, presencia en línea permanente y límites de cortesía (6 respuestas/min por usuario).
- Trazabilidad completa: cada diálogo queda registrado con sus turnos, latencia y resultado.

**Asistencia de redacción para el equipo**

- Botón **«Borrador IA»** en el compositor de respuesta del ticket: genera el borrador con el contexto del caso y las citas de la base; lo editas antes de enviar.
- `POST /api/ai/summarize` — resumen ejecutivo del hilo para la entrega de turno.

**Panel de administración**

- Pestaña **Administración → Asistente IA**: interruptores (capa y bot por separado), tono, idioma, autonomía, cuota diaria por usuario, palabras de escalado, uso de los últimos 14 días, turnos y acciones del bot. Los cambios aplican en caliente.

**Servidor MCP (Model Context Protocol)**

- Cualquier agente de IA externo (asistentes corporativos, IDEs, automatizaciones) puede operar la plataforma con un **token de API** propio: 13 herramientas (`nexoti_ticket_*`, `nexoti_kb_*`, `nexoti_asset_list`, `nexoti_dashboard`, `nexoti_report_agents`), recursos (`nexoti://ticket/TKT-0001`) y 4 plantillas de prompt.
- Hereda los permisos del token (scopes, cuota mensual, límite por minuto), añade 60 lecturas / 10 escrituras por minuto y audita cada invocación en la bitácora. Autenticación, administración, bitácora y diagnósticos **jamás** se exponen.

Ver la guía completa: [Asistente IA — Nexobot, borradores y servidor MCP](nexoti:guia.asistente-ia).

## v4.9 — Manual visual e ITSM proactivo

La versión 4.9 lleva el trabajo ITSM del ticket a su forma medible: el tiempo se cronometra en vivo, las aprobaciones escalan en cadena y la automatización cuida el SLA sola — mientras el consumo de la API se gobierna por organización y el manual del usuario por fin se lee como la aplicación se ve.

**Trabajo avanzado del ticket (pestaña Avanzado)**

- **[Cronómetro de trabajo](nexoti:glosario.cronometro-trabajo) en vivo**: botón **«Iniciar cronómetro»** con contador en vivo (hh:mm:ss) y **«Detener»** que registra la entrada de [tiempo trabajado](nexoti:glosario.tiempo-trabajado) automáticamente (1-1440 min) — sin escribir números. Cada usuario tiene **un solo cronómetro activo** en toda la aplicación: si lo inicias en otro ticket, el sistema responde 409 indicándote dónde corre; y si otro agente lo tiene activo en el ticket, se muestra el chip «Cronómetro activo: …».
- **[Cadenas de aprobación multinivel](nexoti:glosario.cadena-aprobacion)**: al solicitar la aprobación se elige el **Nivel (1-5)**; los aprobadores del mismo nivel deciden **en paralelo** (todos deben aprobar) y los niveles superiores se activan al completarse los inferiores, con notificación al aprobador de turno. Un rechazo **detiene la cadena** (candado «Detenida por rechazo») y el resumen «Cadena: X aprobados · Y rechazados · Z pendientes» corona con el badge **«Completa»** cuando todo el mundo aprobó.

**Automatización que cuida el SLA**

- **Pausas automáticas de SLA**: las reglas de automatización suman las acciones **«Pausar SLA»** (con motivo de hasta 200 caracteres) y **«Reanudar SLA»** (extiende el vencimiento por lo pausado) — la misma lógica de negocio que la pausa manual, sin abrir el ticket. Se omiten solas (y queda anotado en el historial de ejecución) si el ticket está resuelto/cerrado, ya está en pausa o no tiene SLA.
- **Plantilla «Pausar SLA con el usuario»**: receta lista en el diálogo de nueva regla (disparador *Al actualizar* + condición *Estado es Pendiente usuario*) para que el reloj deje de correr mientras esperas al solicitante.

**Gobierno del consumo por organización**

- **[Presupuesto mensual por organización](nexoti:glosario.presupuesto-organizacion)**: campo de presupuesto en la organización (con la moneda de facturación) que el informe de uso agrega por cuenta con el **% del presupuesto** y el chip **«Excedido»**; los administradores de la organización reciben alertas in-app al 80 % y al 100 % del presupuesto (deduplicadas por mes y umbral).
- **Informe de uso con endpoints, organizaciones y CSV**: la tabla **«Endpoints más usados»** (ruta normalizada, método, llamadas y errores — los rechazos de rate, cuota y rol cuentan como errores), la tabla **«Por organización»** y el botón **«Exportar CSV»** con tres secciones (tokens, endpoints y organizaciones) y BOM UTF-8 para que Excel lo abra bien.

**Entrega**

- **Manual del usuario con capturas reales**: el manual incorpora **17 capturas de la interfaz real** — del login al responsive 375 px, pasando por la mesa de servicio, el cronómetro corriendo y el informe de uso — y se regenera con `bun run manual:pdf`.

El cronómetro y las cadenas multinivel, paso a paso, en [Mesa de servicio](nexoti:modulo.tickets); las acciones de SLA y la plantilla en la guía de [Automatización](nexoti:guia.automatizacion); el informe con CSV, endpoints y presupuestos en [Administración](nexoti:modulo.admin).

## v4.8 — Confianza forzada, trabajo avanzado y control de la API

La versión 4.8 convierte la confianza en requisito y completa el kit ITSM del ticket: el doble factor pasa de invitado a obligatorio (con red de seguridad), el detalle del ticket gana una séptima pestaña de trabajo avanzado, la ayuda se mide con valoraciones y la API se gobierna con facturación informativa.

**Confianza y accesos**

- **[Doble factor](nexoti:glosario.doble-factor) obligatorio**: la política de **Administración → Seguridad** suma el valor **Obligatorio** con **días de gracia (0-90)** — al activarlo se sella la fecha de inicio de la gracia, visible en la propia tarjeta. Quien no tenga 2FA configurado (salvo la cuenta raíz, exenta) entra a una **pantalla bloqueante «Verificación en dos pasos requerida»** que solo permite configurar el 2FA (QR → código → respaldos) o cerrar sesión; mientras la sesión quede pendiente, el resto de la API responde 403. Vencida la gracia, el login se deniega con el aviso de contactar al administrador.
- **[Rescate de 2FA](nexoti:glosario.rescate-2fa)**: el administrador desbloquea a un usuario desde **Administración → Seguridad → «Restablecer 2FA de un usuario»**: busca al usuario activo, confirma **con su propia contraseña de administrador** y el sistema limpia el TOTP del usuario, le notifica y le abre un [periodo de gracia](nexoti:glosario.periodo-gracia-2fa) individual — aunque la gracia global ya haya vencido. Todo queda reforzado en la bitácora de auditoría. Bajo política Obligatorio, desactivar el 2FA propio está bloqueado (salvo la cuenta raíz).

**Trabajo avanzado del ticket (pestaña Avanzado)**

- **[Tiempo trabajado](nexoti:glosario.tiempo-trabajado)**: total dedicado al ticket (formato «1h 15m»), registro de minutos (1-1440) con descripción e historial con autor; cada registro lo borra su autor o un administrador.
- **[Aprobaciones](nexoti:glosario.aprobacion-ticket)**: solicitar la aprobación de un agente o administrador con comentario; el aprobador decide **Aprobar/Rechazar**, con estados pendiente/aprobado/rechazado, notificaciones en la campana al aprobador y al asignado, y eventos en el historial del ticket.
- **[Tickets padre-hijo](nexoti:glosario.ticket-padre-hijo)**: al crear un ticket, campo opcional **«Ticket padre»** con buscador por código o título; desde Avanzado se ve el padre (clic y se abre) y los hijos, se vincula por código o se desvincula, con validación anti-ciclo.
- **[Pausas de SLA](nexoti:glosario.pausa-sla)**: **«Pausar SLA»** con motivo congela el vencimiento (chip **«SLA en pausa»** en la ficha) y **«Reanudar SLA»** extiende la fecha por los minutos pausados (toast «+Xm añadidos al SLA»); el historial de pausas guarda las duraciones y los tickets pausados ni aparecen como vencidos ni los escala el barrido.

**Una ayuda que se mide**

- **[Valoraciones de documentos](nexoti:glosario.valoracion-documento)**: al final de cada documento del Centro de ayuda, **«¿Te sirvió este documento?»** (Sí/No + comentario opcional de hasta 1000 caracteres); un voto por usuario, actualizable, con «X de Y encontraron útil» y la lista de comentarios con su autor. El administrador ve los resultados en **Administración → Mesa de servicio → pestaña Valoraciones**. El widget no aparece en los documentos restringidos.

**Facturación de la API**

- **[Facturación informativa](nexoti:glosario.facturacion-api)** de la API: en **Administración → API y tokens**, la card «Facturación de la API» activa el costo por llamada con moneda y alertas al 80 % y 100 % de la cuota mensual; el botón **«Informe de uso»** abre el diálogo con el mes a elegir, total de llamadas, costo estimado y tabla por token (los revocados incluidos, marcados como tales). El contador de uso se persiste **en base de datos en cada llamada** (tiempo real) y las alertas de cuota llegan como notificaciones in-app.

**SSO más confiable**

- **[PKCE](nexoti:glosario.pkce)**: el botón **«Continuar con …»** del login ahora usa PKCE S256 — verificación criptográfica del intercambio de código, sin estado en el servidor.
- **Mapeo de grupos a roles**: en **Administración → Seguridad**, «Claim de grupos/roles» (por defecto `groups`) y el JSON de **«Mapeo de grupos a roles»** (grupo → solicitante/agente/administrador): al entrar por SSO el rol se sincroniza con el grupo del usuario (la cuenta raíz nunca se degrada; sin coincidencia, rol por defecto), con auditoría de cada cambio de rol.

**Entrega**

- **Manual del usuario en PDF nativo**: `download/NEXOTI-MANUAL-USUARIO.pdf` — 103 páginas A4 con portada editorial a sangre, encabezados y «Página X de Y»; regenerable con `bun scripts/make-manual-pdf.mjs`.

El detalle del doble factor obligatorio y del rescate, paso a paso, en la guía de [Seguridad avanzada](nexoti:guia.seguridad-avanzada); el trabajo avanzado del ticket en [Mesa de servicio](nexoti:modulo.tickets) y la facturación con su informe en [Administración](nexoti:modulo.admin).

## v4.7 — Seguridad, privacidad y usabilidad

La versión 4.7 se concentra en la confianza: cuentas más difíciles de comprometer, control de tus datos y fricciones menos:

- **[Doble factor (2FA) TOTP](nexoti:glosario.doble-factor)** en Preferencias → Seguridad y privacidad: activación con código QR (o secreto manual), **8 [códigos de respaldo](nexoti:glosario.codigo-respaldo)** que se muestran una sola vez y un paso extra en el login que acepta el código de tu app o un respaldo. Política admin **opcional/recomendado** para invitar a activarlo.
- **[SSO con OIDC](nexoti:glosario.sso)** configurable en Administración → Seguridad: [emisor](nexoti:glosario.emisor), credenciales, aprovisionamiento de usuarios nuevos y prueba de conexión; cuando está activo, el login muestra el botón **«Continuar con…»** — y si no, la pantalla es la de siempre.
- **Privacidad (RGPD)**: **Descargar mis datos** (exportación JSON) y **Eliminar mi cuenta** con anonimización — los tickets se conservan para trazabilidad.
- **Cuota de uso de la API**: cada token admite **[límite por minuto](nexoti:glosario.limite-minuto) y [cuota mensual](nexoti:glosario.cuota-api)** editables, y la tabla de tokens muestra el consumo en la columna **«Uso»**; superarlo responde 429 con mensaje claro.
- **[Plantillas de reglas](nexoti:glosario.plantilla-regla)**: 6 recetas en el diálogo de nueva regla («Empezar desde una plantilla») que rellenan disparador, condiciones y acciones como punto de partida editable.
- **Borrador de regla limpio**: al cancelar el diálogo de una regla el borrador se descarta; la siguiente regla empieza en blanco.
- **Vista activa en la URL** de la mesa de servicio (`?view=<id>`): el enlace comparte la vista guardada exacta y al abrirse se restaura.
- **Búsqueda del Centro de ayuda** con ranking ponderado multi-término (título > palabras clave > resumen > cuerpo) y **resaltado** de los términos en los resultados.
- **Manual del usuario final consolidado**: el recorrido guiado por los 19 módulos, disponible para descarga (NEXOTI-MANUAL-USUARIO, en Markdown y HTML).

Todo el detalle de doble factor, SSO y privacidad, con pasos exactos, en la guía de [Seguridad avanzada](nexoti:guia.seguridad-avanzada).

## v4.6.1 — Usabilidad guiada y ayuda depurada

Una versión corta centrada en eliminar fricción y dudas:

- **Condiciones de reglas con valores del sistema**: al crear o editar una regla de automatización, con los operadores *es* y *no es* el valor se elige de un **desplegable** con lo que ya existe (temas de ayuda, sedes, departamentos, equipos, organizaciones, estados, prioridades…); solo *contiene* acepta texto libre. Se acabaron las condiciones que nunca emparejan por un error de dedo.
- **Tooltips en las acciones de las reglas**: al pasar el mouse por los iconos de editar, probar, historial y eliminar (de reglas y recurrencias) ahora dicen qué hace cada uno.
- **Vista «Mis abiertos asignados» corregida**: antes mostraba los abiertos de toda la organización; ahora filtra de verdad por el responsable que la aplica, gracias a las **vistas dinámicas**: si guardas una vista con tu propio usuario en «Asignado a», queda marcada como «yo» y sigue siendo tuya aunque sea compartida o cambies de equipo.
- **Casos prácticos por módulo**: 19 recorridos guiados (uno por módulo, del panel a la administración) para adopción y entrenamiento — base del futuro manual del usuario final.
- **Ayuda depurada**: la documentación integrada habla del presente del producto (cómo usarlo, qué puedes y no puedes hacer), sin narrativas de versiones anteriores; la historia del producto vive en el changelog versionado junto al código.

## v4.6 — Automatización e integración

La versión 4.6 pone la mesa a trabajar sola y la conecta con el resto de tus sistemas:

- **[Reglas de automatización](nexoti:glosario.regla-automatizacion)** que corren en el servidor: cuando llega un ticket crítico se asigna solo al equipo correcto y avisa a quien debe — disparador, condiciones y acciones, con prueba sin cambios (dry-run) e historial de ejecuciones.
- **[Macros](nexoti:glosario.macro) y acciones en lote**: selecciona hasta 50 tickets en la cola y cámbiales estado, prioridad o asignación de golpe, o aplica una macro; cada cambio queda en el historial de cada ticket como evento «lote».
- **API REST v1 con [tokens personales](nexoti:glosario.token-api)**: integra Nexo TI con tus propias herramientas sabiendo que el token actúa como su dueño (hereda su rol), se limita por 8 [alcances](nexoti:glosario.alcance), se muestra una sola vez, es revocable y audita cada llamada; los tickets creados por API llegan con origen «api».
- **[Webhooks](nexoti:glosario.webhook) salientes**: tus sistemas externos se enteran al instante de tickets creados, actualizados, comentados o escalados, con [firma HMAC](nexoti:glosario.firma-hmac), reintentos automáticos y registro de entregas.
- **[Auto-cierre](nexoti:glosario.auto-cierre)** de tickets resueltos inactivos: tras N días configurables se cierran solos, con aviso previo al solicitante y nota de sistema.
- **Asignación round-robin** que reparte la carga en ciclo entre el personal activo, como acción de regla o de forma global.
- **[Tickets recurrentes](nexoti:glosario.ticket-recurrente)**: plantillas con frecuencia semanal a anual que crean el ticket solo, con origen «sistema».
- **[Reportes programados](nexoti:glosario.reporte-programado)**: resumen del día, rendimiento de agentes, SLA y backlog en el correo de 1 a 10 destinatarios, sin tocar un botón.
- **Documentación viva**: editor asistido con validación del contrato en vivo y vista previa, y cobertura por funcionalidad (porcentaje global y barras por módulo) en el panel de Documentación.

Todo el detalle, con ejemplos paso a paso, en la guía de [Automatización, integraciones y mantenimiento](nexoti:guia.automatizacion).

## v4.5.1 — Sistema de ayuda integrada

Esta versión se centró en que nunca te pierdas:

- **Sistema de ayuda en tres niveles**: Centro de ayuda (nivel 1), ayuda contextual «Estás en…» por vista y rol (nivel 2) y términos con definición rápida (nivel 3). Ver [El sistema de ayuda](nexoti:guia.sistema-de-ayuda).
- Documentación integrada de los 19 módulos y guías como la que estás leyendo, con glosario y mapa funcional como fuente única de verdad.

## v4.5.0 — Productividad diaria del agente

- **[Atajos de teclado](nexoti:modulo.atajos)** en toda la consola: hoja de ayuda con `?`, navegación `g`+tecla, `j`/`k` en la cola, `Enter` para abrir, `r` para responder, `1-5` para estados y `f` para el modo focus — nunca se activan mientras escribes en un campo.
- **[Panel 360 del solicitante](nexoti:glosario.panel-360)** dentro del ticket: totales/abiertos/resueltos, CSAT promedio, organización y activos asignados en la pestaña Solicitante.
- **[Borradores](nexoti:glosario.borradores-compartidos) que nunca se pierden**: guardado automático con badge «guardado HH:MM», restauración al reabrir desde cualquier navegador y borradores compartidos con el equipo.
- **[Módulos de texto](nexoti:glosario.text-modules) con `::`**: teclea `::` en el compositor e inserta el fragmento al instante, filtrable por tema de ayuda.
- **[Preferencias de usuario](nexoti:modulo.preferencias)**: firma que se inserta sola, granularidad de notificaciones e idioma de correos, desde el menú de cuenta.
- **[Matriz de prioridad](nexoti:glosario.matriz-prioridades)** ITIL urgencia×impacto configurable: el formulario sugiere la prioridad y el valor manual siempre prevalece; editable en Administración → Mesa de servicio → Prioridades.
- **[Modo focus](nexoti:glosario.modo-focus)**: responder/resolver y saltar al siguiente ticket del filtro activo con la barra concentrada.
- **[Traffic Cop](nexoti:glosario.traffic-cop)**: si el ticket cambió mientras escribías, se te avisa antes de enviar sin perder el texto.
- **8 variables nuevas de plantilla** de correo (prioridad, solicitante, asignado, URL del ticket, organización, teléfono, activo, último comentario) documentadas en el administrador de plantillas.

## v4.4.x — Accesos, matriz de roles y portal mejorado

**v4.4.6 — Portal de doble modalidad:**

- Modalidades de acceso estilo osTicket: Solo autenticados / Autenticados y públicos (recomendado, por defecto) / Solo público, configurables en Administración → Mesa de servicio → Portal.
- **[Enlace privado](nexoti:glosario.enlace-privado)** para tickets sin cuenta: token de 180 días en el correo de confirmación que da acceso directo a consultar y responder un ticket.
- **Adjuntos del portal** con allowlist y validación triple (extensión↔MIME↔magic bytes), 5 MB, 3 anónimo / 5 con cuenta.
- Trazabilidad de creación: cada ticket distingue **Solicitante** (quién necesita el servicio) de **Creado por** (quién lo registró), con canal de entrada ampliado.

**v4.4.5 — Chat con archivos y KPIs clicables:**

- Fix de los adjuntos del chat (ruta de subida restaurada) con staging de 24 h y validación triple.
- Aviso sonoro **ding** sintetizado y notificaciones de escritorio para el chat flotante.
- KPIs clicables en Proveedores/Contratos/Licencias con filtros de vencimiento («Por vencer ≤60d / Vencidos») y restauración del texto si un envío falla.

**v4.4.4 — Recuperación de contraseña y detalle a pantalla completa:**

- **¿Olvidaste tu contraseña?** con doble vía honesta: enlace de un solo uso (1 h) por SMTP, o aviso a los administradores si no hay SMTP.
- Detalle de ticket a **pantalla completa** y en **nueva pestaña**, con deep-link compartible por código (`?ticket=…`).

**v4.4.2 — Matriz de roles de vistas (RF-99):**

- **VIEW_ROLES**: el agente deja de ver Reportes y Administración; el cliente vive en el portal (redirección directa) y las APIs filtran por alcance de rol.
- Portal rediseñado con cuentas propias, auto-registro con captcha + honeypot + límite por IP, «Mis tickets» con detalle/respuesta/encuesta.
- Reportes gerenciales y alta de usuarios exclusivos de admin (guards en 63 rutas API).

## Previsto (PLAN, no implementado)

> **Importante**: esta sección describe **planes de futuro**, no funcionalidades existentes. Nada de lo listado aquí está implementado en la versión actual ni debe asumirse disponible.

Lo que se venía apuntando para esta versión — pausas automáticas de SLA, cadenas de aprobación multinivel, cronómetro en vivo y presupuesto por organización con CSV del informe — **llegó en la propia v4.9** y está documentado arriba como funcionalidades verificadas. Los planes en estudio para el siguiente ciclo:

- **MCP + Nexobot (v5.0)** — la capa de integración de agentes (Model Context Protocol) y el asistente conversacional operando sobre los datos de Nexo TI. **Entregado en v5.0** (ver arriba).
- **Descubrimiento programado de red (v5.2)** — mini-servicio SNMP con barridos por rango IP y ventana horaria, re-encuesta periódica y topología MAC↔puerto («¿en qué switch y puerto está este equipo?»). El modelo de v5.1 ya lo espera (`inventorySource: "snmp"`).
- **Visor web RustDesk embebido (v5.2)** — conectarse desde el navegador sin instalar cliente (experimental), sobre los servidores propios de la guía v5.1.
- **SSO OIDC / LDAP (v5.2)** — autenticación corporativa centralizada (requerimiento de compra recurrente, deliberadamente separado de este release).
- **Passkeys** — inicio de sesión con llaves de acceso (WebAuthn) como alternativa moderna al 2FA por código.
- **IdP en producción** — llevar a entorno real el papel de proveedor de identidad que hoy sirve de prueba del SSO.

La ruta se re-evalúa al cierre de cada versión con el análisis de brechas frente a las plataformas de referencia del sector; cuando un plan se aprueba, se publica aquí siempre marcado como PLAN hasta que aterriza como funcionalidad verificada.

## Cómo se decide la ruta

La ruta prioriza el valor diario verificable: cada versión agrupa un tema (productividad del agente en 4.5, ayuda integrada en 4.5.1, automatización e integración en 4.6, confianza y cumplimiento en 4.7, confianza forzada y trabajo avanzado en 4.8, ITSM proactivo y manual visual en 4.9) y lo entrega completo con verificación de extremo a extremo. Los planes futuros se re-evalúan al cierre de cada versión con el análisis de brechas frente a las plataformas de referencia del sector.
