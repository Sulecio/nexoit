---
id: guia.automatizacion
titulo: Automatización, integraciones y mantenimiento
categoria: Guías
tipo: usuario
modulosRelacionados: [admin, tickets]
roles: [admin, agente]
versionIntroducida: "4.6"
versionAplicable: "4.9"
ultimaActualizacion: 2026-11-19
estado: publicado
resumen: Reglas, macros, acciones en lote, webhooks, tokens de API, mantenimiento automático y pausas de SLA por regla
palabrasClave: [automatización, reglas, macros, webhooks, tokens, API, round-robin, auto-cierre, recurrentes, reportes programados, plantillas, pausar SLA, reanudar SLA]
---

# Automatización, integraciones y mantenimiento

Nexo TI pone buena parte del trabajo repetitivo en manos del sistema: reglas que reaccionan solas a los tickets, macros y lotes para procesar la cola de golpe, webhooks y una API para conectar Nexo TI con el resto de tus sistemas, y un mantenimiento automático que cierra, reparte y recuerda lo que nadie debería hacer a mano. Esta guía recorre todo.

## La mentalidad: disparador → condiciones → acciones

Toda la automatización de Nexo TI responde a la misma pregunta: **cuando pase esto, si se cumplen estas condiciones, haz esto**.

- **Disparador** — el momento: al crear un ticket, al actualizarlo, al comentarlo o al vencer su [SLA](nexoti:glosario.sla).
- **Condiciones** — el filtro: la regla solo actúa si el ticket coincide, y todas las condiciones deben cumplirse a la vez.
- **Acciones** — la consecuencia: cambiar prioridad o estado, asignar, escalar, anotar o notificar.

Vista así, todas las herramientas de automatización son variaciones del mismo patrón: las **reglas** lo ejecutan solas en el servidor, las **macros** lo ejecutas tú con un clic, el **mantenimiento automático** lo ejecuta el sistema con el paso del tiempo y los **webhooks** se lo cuentan a otros sistemas.

## Reglas de automatización

Una [regla de automatización](nexoti:glosario.regla-automatizacion) se define en **Administración → Automatización** y corre en el servidor: no importa quién ni desde dónde toque el ticket, la regla se evalúa igual. Cada regla tiene:

- **Nombre** — único, para reconocerla en la lista.
- **Disparador** — cuándo se evalúa: *Al crear ticket*, *Al actualizar*, *Al comentar* o *SLA vencido*.
- **Condiciones** — hasta 10, y **todas deben cumplirse** (se combinan con «y»). Cada una es *campo + operador + valor*: el campo puede ser estado, prioridad, tipo, categoría, canal, tema, departamento, sede, equipo u organización; el operador es *es*, *no es* o *contiene*. Con *es* y *no es* el valor se elige de un **desplegable con los valores que ya existen en el sistema** (los temas, sedes, departamentos, equipos y organizaciones creados, y los catálogos de estado, prioridad, tipo, categoría y canal); solo *contiene* acepta texto libre.
- **Acciones** — hasta 10, ejecutadas **en orden**: establecer prioridad, cambiar estado, asignar agente, asignar equipo, asignar round-robin, escalar, nota interna, notificar a roles, **[pausar el SLA](nexoti:glosario.pausa-sla) (con motivo)** o **reanudar el SLA** (v4.9).
- **Orden y activo** — el número de orden define el turno de ejecución entre reglas, y cada regla se puede desactivar sin borrarla.

Cada disparador tiene su momento natural:

| Disparador | Se evalúa cuando… | Buen uso |
| --- | --- | --- |
| Al crear ticket | entra un ticket nuevo a la mesa | Enrutamiento inicial: equipo, prioridad, notificación |
| Al actualizar | alguien modifica el ticket | Reaccionar a cambios del ciclo de vida |
| Al comentar | se publica una respuesta en el hilo | Seguimiento y contexto de la conversación |
| SLA vencido | el barrido detecta el vencimiento | Escalar y rescatar antes de que sea tarde |

### Ejemplo real: un crítico nunca queda sin dueño

El caso clásico: los tickets críticos llegan a la cola general y nadie los toma hasta que suena la alarma. Con una regla:

1. En **Administración → Automatización**, crea una regla llamada «Crítico → Soporte Nivel 2».
2. Elige el disparador **Al crear ticket**.
3. Añade la condición **Prioridad es Crítica** (puedes afinar más: *y* Tipo es Incidente, *y* Sede es Oficina central…).
4. Añade la acción **Asignar equipo** → «Soporte Nivel 2».
5. Añade la acción **Notificar a roles** → agentes, con un mensaje breve para que alguien tome el ticket.
6. Guarda la regla y déjala activa.

Desde ese momento, todo ticket que nazca crítico aterriza en el equipo correcto y avisa a la mesa, sin tocar la cola manualmente.

### Probar sin cambios y revisar el historial

Antes de activar una regla —o al dudar de una que ya corre— puedes **probarla sin cambios** (dry-run): eliges cualquier ticket y la regla se evalúa sobre él mostrando qué haría, sin modificar nada. Y cada ejecución real queda en el **historial de automatización** con su resultado y su duración, para confirmar que dispara cuando debe y que no tarda de más.

### Pausar y reanudar el SLA desde una regla (v4.9)

Dos acciones nuevas cuidan el reloj sin que nadie abra el ticket, con la misma lógica de negocio que la [pausa manual](nexoti:glosario.pausa-sla) de la pestaña Avanzado:

- **«Pausar SLA»** congela el vencimiento del ticket. Su **valor es el motivo** de la pausa: obligatorio y de hasta 200 caracteres (p. ej. «Esperando al proveedor») — el mismo motivo que luego se lee en el historial de pausas del ticket.
- **«Reanudar SLA»** no lleva valor: levanta la pausa activa y **extiende la fecha de vencimiento por los minutos pausados**, igual que el botón manual de la pestaña Avanzado.

Las acciones son prudentes por diseño: **se omiten sin error** (y el historial de ejecución lo anota como «Omitida») cuando no aplican — si el ticket está **resuelto, cerrado o cancelado**, si **ya tiene el SLA en pausa** o si **no tiene SLA**. Así una misma regla puede correr sobre toda la cola sin romperse por los tickets que no aplican.

El uso estrella es el espera-y-respira: el SLA de un ticket no debería correr mientras el solicitante piensa. Para eso no hace falta ni armar la regla: la plantilla **«Pausar SLA con el usuario»** (disparador *Al actualizar*, condición *Estado es Pendiente usuario*) la deja lista en un clic.

### Empezar desde una plantilla

Si no quieres armar la regla de cero, el diálogo de **nueva regla** abre con el desplegable **«Empezar desde una plantilla…»**: 7 [recetas](nexoti:glosario.plantilla-regla) listas que rellenan nombre, disparador, condiciones y acciones como punto de partida.

| Plantilla | Qué hace | Disparador |
| --- | --- | --- |
| Autoasignar por tema | Asigna cada ticket nuevo de un tema al agente que definas | Al crear ticket |
| Escalar tickets urgentes | Escala los que llegan con prioridad crítica | Al crear ticket |
| Round-robin por equipo | Reparte los nuevos de un departamento entre el personal | Al crear ticket |
| Nota de bienvenida interna | Deja una nota interna de acuse de recibo en cada ticket creado | Al crear ticket |
| Avisar a administración en SLA vencido | Notifica a los administradores cuando vence el SLA | SLA vencido |
| Notificar cierre al solicitante | Avisa a agentes y administradores cuando un ticket pasa a resuelto | Al actualizar |
| Pausar SLA con el usuario | Pausa el SLA cuando el ticket pasa a pendiente del usuario (esperando respuesta) | Al actualizar |

Al elegir una, el formulario se rellena con la receta y **todo sigue siendo editable**: los valores de catálogo (agente, tema, departamento) vienen vacíos a propósito, así que eliges los tuyos antes de guardar — una plantilla nunca guarda «a ciegas». El desplegable solo aparece al **crear**; al editar una regla existente la receta ya no aplica.

Y si en medio del armado te arrepientes: **cancelar el diálogo descarta el borrador**. La próxima vez que abras «Nueva regla» empiezas en blanco, sin heredar condiciones ni acciones de la sesión anterior.

## Macros: acciones reutilizables

Una [macro](nexoti:glosario.macro) empaqueta hasta **5 acciones** (las mismas del lote: estado, prioridad, asignación de agente o equipo, nota interna) bajo un nombre, para aplicarlas de golpe. Las gestiona el administrador en **Administración → Macros**; los agentes las aplican desde la barra de lote de la mesa de servicio.

### Macros y módulos de texto no son lo mismo

Las dos suenan a «plantilla», pero trabajan en mundos distintos:

| | [Módulos de texto](nexoti:glosario.text-modules) «::» | [Macro](nexoti:glosario.macro) |
| --- | --- | --- |
| Qué hace | **Inserta texto** en el compositor de la respuesta | **Ejecuta acciones** sobre tickets |
| Dónde se usa | Compositor del ticket, tecleando `::` | Barra de acciones en lote de la cola |
| Quién la configura | Admin (Mesa de servicio → Módulos) | Admin (pestaña Macros) |
| Quién la usa | Agentes, al redactar | Agentes, al procesar la cola |
| Límite | Fragmentos filtrables por tema de ayuda | Hasta 5 acciones por macro |

Regla práctica: si quieres ahorrar **escritura**, es un módulo de texto; si quieres ahorrar **clics y pasos**, es una macro.

## Acciones en lote desde la cola

Cuando la cola acumula trabajo del mismo tipo —todo lo afectado por una incidencia mayor, todo lo que entró por el mismo tema— no hace falta tocar ticket por ticket:

1. En la **[Mesa de servicio](nexoti:modulo.tickets)**, marca varios tickets con los checkboxes de la lista: los mismos que usa la [fusión](nexoti:glosario.fusion-tickets).
2. Aparece la **barra flotante de acciones en lote**.
3. Elige qué hacer: **cambiar estado, cambiar prioridad, asignar agente, asignar equipo, añadir nota interna o aplicar una macro**.
4. Confirma: el lote admite **hasta 50 tickets** y siempre pide confirmación antes de aplicar.
5. Cada cambio queda en el historial de cada ticket como evento **«lote»**, con la misma trazabilidad que si lo hicieras uno a uno.

El lote lo usan administradores y agentes, y es el complemento natural del [modo focus](nexoti:glosario.modo-focus): el focus digiere la cola conversación por conversación; el lote, los cambios masivos de un mismo golpe.

## Webhooks: avisar a sistemas externos

Un [webhook](nexoti:glosario.webhook) es la forma de Nexo TI de **avisar a otros sistemas** —un chat de operaciones, un tablero NOC, una herramienta propia— cuando algo pasa en los tickets. Se configura en **Administración → Webhooks** (solo admin): defines la **URL de destino**, el **secreto** y a qué **eventos** se suscribe: ticket creado, actualizado, comentado o escalado. Cuando ocurre el evento, Nexo TI envía un POST a esa URL con la información del ticket.

### La firma HMAC: cómo sabe el receptor que eres tú

Cada envío viaja firmado: la cabecera **`X-Nexoti-Signature: sha256=…`** contiene la [firma HMAC](nexoti:glosario.firma-hmac) —el HMAC-SHA256 del cuerpo de la petición— calculada con el **secreto del webhook**. La verificación en el receptor es conceptualmente simple:

1. Tomar el **cuerpo del POST tal cual llegó** y calcular su HMAC-SHA256 con el **secreto compartido** (el mismo que se configuró en Nexo TI).
2. Comparar el resultado con lo que viene tras `sha256=` en la cabecera. Si coinciden, la notificación es auténtica y no llegó modificada; si no, se descarta.

Como el secreto solo lo conocen las dos partes, nadie más puede falsificar una notificación de Nexo TI.

### Reintentos, Ping y registro de entregas

- Si el destino no responde, Nexo TI **reintenta automáticamente** el envío **hasta 5 veces con espera creciente** (1, 2, 4, 8 y 16 minutos).
- La prueba **Ping** envía una entrega de prueba para validar la URL y la firma antes de conectar el sistema real.
- El **registro de entregas** muestra cada envío con su estado —**pendiente, entregado o fallido**— y la respuesta que dio el receptor.

## Tokens y la API REST

La API REST v1 permite trabajar con Nexo TI desde fuera: scripts, integraciones, paneles propios. La puerta de entrada es un [token de API](nexoti:glosario.token-api) personal, de la forma `nexoti_…`, que se envía en cada llamada (`Authorization: Bearer nexoti_…`). Los tokens los crea el personal de TI desde **Administración → API y tokens**: cada quien ve los suyos, el administrador además ve los de toda la organización, y los solicitantes no pueden crearlos.

### Las cuatro reglas de seguridad

1. **El token actúa como su dueño.** Hereda el rol de quien lo creó: un token de agente jamás ve tickets ajenos, igual que el agente en persona.
2. **El [alcance](nexoti:glosario.alcance) limita lo que puede hacer.** Al crearlo eliges entre 8 alcances, y puedes combinarlos:

   | Alcance | Permite |
   | --- | --- |
   | Leer tickets | Consultar tickets (siempre dentro de lo que el rol del dueño ya ve) |
   | Crear y modificar tickets | Alta y edición de tickets |
   | Comentar | Publicar comentarios en el hilo |
   | Leer base de conocimiento | Consultar la KB |
   | Leer inventario | Consultar los activos |
   | Leer reportes | Consultar los reportes de desempeño |
   | Leer panel | Consultar los indicadores del panel |
   | Ejecutar trabajos | Lanzar los trabajos programados |

   Pídele a cada token solo lo que necesita: el alcance nunca amplía lo que el rol permite, solo lo reduce.
3. **Se muestra una sola vez.** Al crearlo verás el valor completo por única vez: guárdalo entonces, porque después solo se identifica por su prefijo.
4. **Es revocable y vigilado.** Puedes revocarlo cuando quieras; admite hasta **120 peticiones por minuto** y cada llamada queda registrada en la auditoría.

### Qué ofrece /api/v1

Los endpoints disponibles son: identidad (`me`), tickets (listar, crear, ver y modificar), comentarios, base de conocimiento, inventario (assets), reportes de agentes y panel de indicadores. Los tickets creados por API quedan marcados con origen **«api»**, así nunca pierdes la trazabilidad de qué entró por integración. La referencia completa —formatos, parámetros y ejemplos— está en la guía **«API»** incluida en la propia aplicación (documento NEXOTI-API-v1).

## Mantenimiento automático

La pestaña **Automatización** también concentra el mantenimiento que trabaja solo:

### Auto-cierre de tickets resueltos

Los tickets resueltos que nadie reclama tienden a quedarse abiertos para siempre. El [auto-cierre](nexoti:glosario.auto-cierre) se encarga: se configura con **activado, días y aviso previo**, y cuando un ticket resuelto lleva N días sin actividad, el solicitante recibe el aviso previo y el ticket se cierra solo con una **nota de sistema** en el hilo.

### Round-robin

La asignación [round-robin](nexoti:glosario.round-robin) reparte los tickets **en ciclo entre el personal activo**, uno por turno, para balancear la carga. Está disponible como **acción de una regla** (asignar round-robin, sobre un equipo o sobre todo el personal) y como mecanismo **global** configurado en la misma pestaña.

### Tickets recurrentes

Un [ticket recurrente](nexoti:glosario.ticket-recurrente) es una plantilla con **título, tipo, prioridad, solicitante y frecuencia** (semanal, quincenal, mensual, trimestral o anual) que crea el ticket automáticamente en la fecha que le toca, con origen **«sistema»**. Ideal para lo rutinario: respaldos, revisiones de licencias, mantenimiento preventivo.

## Reportes programados

Los [reportes programados](nexoti:glosario.reporte-programado) llevan la información a quien la necesita sin que nadie los pida. Se configuran en **Administración → Reportes programados**:

- **Cuatro informes**: resumen del día, rendimiento de agentes, SLA (vencidos y por vencer) y backlog.
- **Frecuencia y hora**: envío diario, semanal o mensual a la hora que elijas.
- **Destinatarios**: entre 1 y 10 por reporte.
- **«Enviar ahora»** para probarlo o adelantarlo al momento.

Si no hay SMTP configurado, los envíos no se pierden: quedan en la **bandeja de demostración** de [Administración → Correo](nexoti:modulo.admin), así puedes validar el contenido antes de conectar el correo real.

## Trabajos programados

Todo lo anterior que depende del tiempo —el barrido de SLA, el auto-cierre, las recurrencias, los reportes programados y los reintentos de webhooks— lo ejecuta el [trabajo programado](nexoti:glosario.trabajo-programado) del sistema: una rutina que corre **cada minuto** con autenticación de servicio interna. Si el administrador no quiere esperar al siguiente minuto, puede lanzar todo al momento con **«Ejecutar trabajos ahora»**.

## Dónde vive cada cosa

| Funcionalidad | Dónde | Quién |
| --- | --- | --- |
| Reglas, plantillas, prueba e historial | Administración → Automatización | Admin |
| Auto-cierre, round-robin y recurrencias | Administración → Automatización | Admin |
| Macros | Administración → Macros | Admin configura; agentes aplican |
| Acciones en lote | Mesa de servicio (selección múltiple) | Admin y agente |
| Webhooks | Administración → Webhooks | Admin |
| Tokens de API | Administración → API y tokens | Personal; admin ve todos |
| Reportes programados | Administración → Reportes programados | Admin |
| Trabajos («Ejecutar ahora») | Administración | Admin |

Para el detalle de cada módulo, ver [Administración](nexoti:modulo.admin) y [Mesa de servicio](nexoti:modulo.tickets); para el reparto exacto de permisos, [Roles y permisos](nexoti:guia.roles-y-permisos).

## Preguntas rápidas

- **¿Regla o macro?** — La regla corre sola cuando ocurre su disparador; la macro la aplicas tú, cuando decides y sobre los tickets que eliges. Muchos equipos empiezan con macros y, cuando el patrón se repite, lo suben a regla.
- **¿Las plantillas de regla son obligatorias?** — No: el desplegable «Empezar desde una plantilla» es un atajo opcional; puedes cerrarlo y armar la regla a mano como siempre.
- **¿Un token puede ver lo que su dueño no ve?** — No: hereda el rol del dueño (un token de agente jamás ve tickets ajenos) y además el alcance lo limita aún más.
- **¿Qué pasa si desactivo una regla?** — Deja de ejecutarse pero se conserva completa: puedes reactivarla en cualquier momento sin rearmarla.
- **¿Los webhooks sirven para traer datos a Nexo TI?** — No: son salientes, avisan a sistemas externos. Para trabajar con los datos de Nexo TI desde fuera está la API REST con tokens.
- **¿Dónde está la referencia completa de la API?** — En la guía «API» incluida en la propia aplicación (documento NEXOTI-API-v1), con formatos, parámetros y ejemplos.
