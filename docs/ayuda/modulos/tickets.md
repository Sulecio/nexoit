---
id: modulo.tickets
titulo: Mesa de servicio
categoria: Operación
tipo: usuario
modulosRelacionados: [chat, kb, orgs, assets, issues, portal, atajos]
roles: [admin, agente, solicitante]
versionIntroducida: '2.0'
versionAplicable: '4.9'
ultimaActualizacion: 2026-11-19
estado: publicado
resumen: Incidencias, solicitudes y cambios del departamento de TI
palabrasClave: [tickets, incidencias, solicitudes, SLA, escalamiento, hilo, CSAT, avanzado, tiempo trabajado, cronómetro, aprobaciones, cadena de aprobación, multinivel, padre-hijo, pausa de SLA]
---


# Mesa de servicio

## Qué es este módulo

La Mesa de servicio es el núcleo de atención de Nexo TI: aquí se registran, priorizan, asignan y resuelven los **tickets** de todo el departamento (incidencias, solicitudes y cambios). Cada ticket tiene ciclo de vida con estados (Abierto → En progreso → Resuelto → Cerrado, más Pendiente usuario y Cancelado), prioridad con [SLA](nexoti:glosario.sla), hilo conversacional con Markdown, tareas internas y encuesta de satisfacción ([CSAT](nexoti:glosario.csat)).

Es también el módulo con más herramientas de productividad del agente: [vistas guardadas](nexoti:glosario.vistas-guardadas), [notas internas](nexoti:glosario.notas-internas), respuestas guardadas, [módulos de texto con «::»](nexoti:glosario.text-modules), [borradores compartidos](nexoti:glosario.borradores-compartidos), [modo focus](nexoti:glosario.modo-focus) y [Traffic Cop](nexoti:glosario.traffic-cop). Y desde v4.8, la pestaña **Avanzado** del detalle añade el trabajo ITSM formal: [tiempo trabajado](nexoti:glosario.tiempo-trabajado) — con [cronómetro en vivo](nexoti:glosario.cronometro-trabajo) desde v4.9 —, [aprobaciones](nexoti:glosario.aprobacion-ticket) — en [cadenas multinivel](nexoti:glosario.cadena-aprobacion) desde v4.9 —, [jerarquía padre-hijo](nexoti:glosario.ticket-padre-hijo) y [pausas de SLA](nexoti:glosario.pausa-sla).

## Qué puedes hacer aquí

### Para administradores y agentes

**Cola y navegación**

- Recorrer las **colas predefinidas** con chips: Todos, Abiertos, Sin asignar, Vencidos (SLA), Escalados, Pendientes usuario, Resueltos y Cerrados.
- Filtrar y buscar con la FilterBar: texto con debounce, estado, prioridad, tipo, tema de ayuda, origen y sede.
- Crear **vistas guardadas** con el View Builder: filtros + columnas + orden reutilizables, propias o compartidas con todos los agentes de la mesa (chip con icono de usuarios).
- Usar las **vistas compartidas de serie**: «Mis abiertos asignados» (tickets en abierto, en progreso o pendiente de usuario **asignados a quien la aplica**) y «Vencidos» (abiertos con SLA vencido). La primera es **dinámica**: si guardas una vista con tu propio usuario en el filtro «Asignado a», se marca como «yo» y muestra los tuyos aunque la comparta todo el equipo o cambies de rol.
- **Compartir la vista activa por enlace**: la vista guardada en uso se refleja en la URL de la mesa de servicio como `?view=<id>` (mismo patrón que el deep-link `?ticket=`). Quien abra ese enlace entra con esa vista aplicada — útil para pasarle a un compañero «mira mi cola de vencidos» sin explicarle los filtros; si el id ya no existe (vista borrada o enlace viejo), el parámetro se limpia y la mesa carga normal.
- Configurar las **columnas visibles** (mínimo 2) desde su popover y ordenar la lista haciendo clic en cualquier cabecera de columna, en asc/desc.
- Vigilar los **KPIs de la cola**: cinco mini-tarjetas (abiertos, sin asignar, vencidos por SLA, escalados y resueltos del mes) calculadas sobre la cola actual.
- Navegar la lista **con el teclado**: `j`/`k` mueven el resaltado de fila, `o` o `Enter` abren el detalle resaltado y `n` abre el formulario de nuevo ticket.
- **Exportar la cola filtrada a CSV** (`tickets-nexoti.csv`) con código, título, tipo, prioridad, estado, origen, solicitante, asignado y SLA.

**Alta y edición**

- Crear y editar tickets en el formulario donde el [tema de ayuda](nexoti:glosario.tema-ayuda) enruta la prioridad sugerida, el departamento, el SLA y los campos personalizados dinámicos; admite solicitante externo (sin cuenta) y activo vinculado.
- Elegir un **[ticket padre](nexoti:glosario.ticket-padre-hijo) (opcional)** al crear: el buscador encuentra candidatos por código o título y el nuevo ticket nace vinculado como hijo.
- Usar la **[matriz de prioridad sugerida](nexoti:glosario.matriz-prioridades)** (urgencia × impacto, ejes ITIL): al elegir ambos ejes la matriz configurable sugiere la prioridad y el ajuste manual del agente siempre prevalece.

**Detalle del ticket**

- Trabajar el **detalle con 7 pestañas**: Hilo, Tareas, Solicitante, Historial, Activo, Acciones y **Avanzado** (v4.8), además de la ficha de datos y los badges de estado/prioridad/origen.
- Abrir el detalle **a pantalla completa**, en **nueva pestaña** o vía **deep-link** `?ticket=TCK-…` que resuelve el código y abre el ticket directo.
- Leer el **hilo conversacional con Markdown**: mensaje original y respuestas renderizados en GFM compacto; cada mensaje se colapsa individualmente o todos a la vez; los eventos de sistema se muestran en fila delgada.
- Descargar los **adjuntos** del hilo: chips con icono según tipo y tamaño en KB, abiertos en pestaña nueva vía `/api/files/[id]`.

**Respuestas y productividad**

- Alternar entre **Respuesta al solicitante** y **[Nota interna](nexoti:glosario.notas-internas)** (ámbito ámbar, no llega al solicitante); límite de 4000 caracteres validado al enviar.
- Insertar **respuestas guardadas** (canned) desde el popover con búsqueda, que añade la plantilla activa al final del texto del compositor.
- Teclear `::` para abrir el **picker de [módulos de texto](nexoti:glosario.text-modules)** filtrable por tema de ayuda; flechas/Enter/Tab seleccionan y reemplazan el token dejando el cursor en posición.
- Contar con **[borradores con autosave](nexoti:glosario.borradores-compartidos)**: el borrador personal se guarda solo por ticket y se restaura al recargar; además puedes consultar los borradores del equipo y publicar el tuyo como compartido.
- Dejar que la **[firma](nexoti:glosario.firma-usuario)** definida en Preferencias se inserte una sola vez por ticket y sesión al enfocar el compositor (si mantienes «usar firma» activo).
- Protegerte con el **[Traffic Cop](nexoti:glosario.traffic-cop)**: antes de enviar se revalida el ticket y, si cambió mientras escribías (otra persona respondió o escaló), puedes «Ver cambios» o «Enviar de todos modos» sin perder el texto.
- Ver el **aviso de colisión**: latido cada 15 s por sesión; si otro agente está viendo el mismo ticket se muestra «Posible colisión» con los nombres, y el campo «Atendiendo como» fija la identidad mostrada.

**Gestión y ciclo de vida**

- Gestionar el checklist de **tareas del ticket** con barra de progreso, vencimiento y fecha de completado; el cierre del ticket queda bloqueado mientras haya tareas pendientes.
- Añadir y quitar **colaboradores (CC)** del hilo con validación de nombre y correo.
- Gestionar el ticket desde la pestaña **Acciones**: cambio de estado, prioridad (con horas SLA), asignación a agente o equipo, transferencia a departamento y tema de ayuda.
- Confiar en el **[SLA y escalamiento automático](nexoti:glosario.escalamiento)**: fecha de vencimiento por prioridad con badges Vencido/Por vencer; el barrido del gateway marca vencidos, escala la prioridad y notifica (evento «escalamiento» en el historial).
- **Fusionar tickets**: selección múltiple de tickets no cerrados que se incorporan a un destino (mensajes, tareas e historial); los origen se cierran y queda la referencia cruzada.
- Explorar el **[panel 360 del solicitante](nexoti:glosario.panel-360)**: mini-KPIs (totales/abiertos/resueltos/CSAT), tarjeta de organización, activos asignados clicables y últimos tickets con navegación directa.
- Activar el **[modo focus](nexoti:glosario.modo-focus)** con `f` o el botón «Modo focus»: barra a pantalla completa con posición «n / total» y botones «Enviar y siguiente» / «Resolver y siguiente».
- **Vincular el ticket a una incidencia** abierta (Status Page) para agrupar reportes del mismo incidente mayor.
- Consultar el **historial de eventos**: línea de tiempo con icono por tipo (estado, asignación, prioridad, escalamiento, fusión, correo, encuesta…) y autor de cada cambio.
- Revisar en la pestaña **Activo** la ficha del activo vinculado (tipo, serie, asignado, garantía) y la lista de otros tickets del mismo activo.

**Trabajo avanzado (pestaña Avanzado, v4.8)**

- Registrar el **[tiempo trabajado](nexoti:glosario.tiempo-trabajado)**: total dedicado en formato «1h 15m», entradas de minutos (1-1440) con descripción e historial con autor; cada registro lo borra su autor o un administrador.
- **Cronometrar en vivo** (v4.9): el botón **«Iniciar cronómetro»** arranca un [cronómetro de trabajo](nexoti:glosario.cronometro-trabajo) con contador hh:mm:ss, y **«Detener»** convierte el intervalo en entrada de tiempo automática (1-1440 min) — sin teclear números. Cada usuario tiene **un solo cronómetro activo en toda la aplicación** (iniciarlo en otro ticket responde 409 indicando dónde corre) y, si otro agente lo tiene activo en el ticket, la ficha muestra el chip «Cronómetro activo: …» con su nombre.
- Manejar las **[aprobaciones](nexoti:glosario.aprobacion-ticket)**: solicitar a un agente o administrador (con comentario), decidir **Aprobar/Rechazar** como aprobador, con estados pendiente/aprobado/rechazado, notificaciones en la campana (al aprobador y al asignado) y eventos en el historial del ticket.
- Escalar las aprobaciones en **[cadenas multinivel](nexoti:glosario.cadena-aprobacion)** (v4.9): al solicitar, se elige el **Nivel (1-5)**; los aprobadores del **mismo nivel** deciden en paralelo (todos deben aprobar) y los **niveles superiores se activan al completarse los inferiores**, con notificación al aprobador de turno. Un rechazo **detiene la cadena** (candado «Detenida por rechazo») y el resumen «Cadena: X aprobados · Y rechazados · Z pendientes» muestra el badge **«Completa»** cuando no queda nada pendiente.
- Mantener la **[jerarquía padre-hijo](nexoti:glosario.ticket-padre-hijo)**: ver el padre (clic y se abre) y los hijos, vincular por código o desvincular, con validación anti-ciclo (un ticket nunca puede ser ancestro de sí mismo).
- **Pausar el SLA** con motivo cuando el reloj no debe correr (espera del proveedor, del solicitante…): el vencimiento se congela con el chip **«SLA en pausa»** en la ficha, y **«Reanudar SLA»** extiende la fecha por los minutos pausados (toast «+Xm añadidos al SLA»). El historial de pausas guarda motivo y duración, y los tickets pausados **ni aparecen como vencidos ni los escala el barrido**. Desde v4.9, las reglas de automatización también pueden pausar y reanudar el SLA solas (ver [Automatización](nexoti:guia.automatizacion)).

### Para solicitantes

El hogar del solicitante es el [Portal del cliente](nexoti:modulo.portal); desde allí abre tickets, consulta el hilo, responde y califica el servicio. La mesa de servicio lo tiene en cuenta como rol de respaldo (la API solo devuelve sus tickets), pero en la práctica toda su interacción vive en el portal:

- Recibir y leer respuestas del equipo TI en el hilo (con Markdown y adjuntos).
- Calificar la atención con la **encuesta CSAT** (1–5 con comentario opcional) cuando el ticket está resuelto o cerrado.
- Consultar el estado y el historial de sus propios tickets.

## Cómo usarlo

**Atender la cola:**

1. Entra a **Mesa de servicio** y elige una cola con los chips (p. ej. «Sin asignar» o «Vencidos (SLA)»).
2. Afina con los filtros de la FilterBar o aplica una vista guardada.
3. Recorre las filas con `j`/`k` y abre un ticket con `o` o `Enter`.
4. Lee el hilo, responde (o escribe una nota interna) y envía; el Traffic Cop te avisa si el ticket cambió mientras escribías.

**Crear un ticket desde la consola:**

1. Pulsa **Nuevo ticket** (o `n`).
2. Elige el **tema de ayuda**: se sugieren prioridad, departamento, SLA y campos adicionales.
3. Marca urgencia e impacto para recibir la **prioridad sugerida por la matriz**; ajústala manualmente si lo necesitas.
4. Completa solicitante (con cuenta o externo), activo vinculado y descripción; guarda.

**Resolver y avanzar (modo focus):**

1. Activa el modo focus con `f` o el botón **Modo focus**.
2. Responde o resuelve el ticket actual con **Enviar y siguiente** / **Resolver y siguiente**.
3. La barra te muestra la posición en la cola del filtro activo hasta terminarla.

**Fusionar tickets duplicados:**

1. Selecciona varios tickets no cerrados en la lista.
2. Pulsa **Fusionar** y elige el ticket destino.
3. Mensajes, tareas e historial se incorporan al destino; los tickets origen se cierran con referencia cruzada.

**Aplicar acciones en lote:**

1. Marca varios tickets con los **checkboxes de la lista** (los mismos que usa la fusión): aparece la **barra flotante de acciones en lote**.
2. Elige la acción: **cambiar estado, cambiar prioridad, asignar agente, asignar equipo, añadir una [nota interna](nexoti:glosario.notas-internas) o aplicar una [macro](nexoti:glosario.macro)** (paquete de hasta 5 acciones configurado en [Administración](nexoti:modulo.admin)).
3. Confirma: el lote admite **hasta 50 tickets** y siempre pide confirmación antes de aplicar.
4. Cada cambio queda en el **historial de cada ticket** como evento **«lote»**, con la misma trazabilidad que si lo hicieras uno a uno.

**Trabajo avanzado (pestaña Avanzado):**

1. Abre un ticket y ve a la séptima pestaña, **Avanzado**.
2. **Tiempo trabajado**: escribe los minutos (1-1440) con una descripción y registra; el total se actualiza al momento (p. ej. «1h 15m») y cada entrada muestra su autor — bórrala si es tuya o si eres admin.
3. **Cronómetro**: pulsa **Iniciar cronómetro** al empezar a trabajar y deja el contador correr; al pulsar **Detener**, el intervalo se registra como entrada de tiempo (1-1440 min) con la descripción automática. Si ya corres un cronómetro en otro ticket, el sistema te lo dice (409) en vez de abrir uno segundo.
4. **Aprobaciones**: elige un aprobador (agente o admin), añade un comentario y el **nivel de la cadena (1-5)**, y solicita; el aprobador la ve en su campana, la decide con **Aprobar/Rechazar** y el resultado queda como evento en el historial del ticket (el asignado también recibe la notificación).
5. **Cadena multinivel**: pide el nivel 1 a quien debe aprobar primero; cuando todo el nivel aprueba, el nivel 2 se activa y su aprobador recibe la notificación — y así hasta el 5. Un rechazo detiene la cadena con el candado «Detenida por rechazo»; el resumen «Cadena: X aprobados · Y rechazados · Z pendientes» muestra el badge **Completa** cuando termina limpia.
6. **Padre-hijo**: consulta el padre (clic para abrirlo) y los hijos; vincula otro ticket por código con **Vincular** o corta el vínculo con **Desvincular** — el sistema impide ciclos.
7. **Pausas de SLA**: pulsa **Pausar SLA**, escribe el motivo (obligatorio) y el vencimiento queda congelado; al pulsar **Reanudar SLA**, la fecha de vencimiento se extiende por los minutos pausados y el toast te confirma («+Xm añadidos al SLA»).

Para dominar el conjunto (reglas que corren solas, macros, mantenimiento automático), ver la guía de [Automatización](nexoti:guia.automatizacion).

## Opciones y herramientas

| Opción | Qué hace | Dónde |
| --- | --- | --- |
| Colas predefinidas | Chips de filtrado rápido por grupo de estado | Cabecera de la lista |
| Vistas guardadas | Guarda y aplica filtros + columnas + orden; propias o compartidas; la activa queda en la URL (`?view=`) | Barra de vistas sobre la tabla |
| Columnas | Muestra/oculta columnas (mínimo 2) | Popover «Columnas» |
| Exportar CSV | Descarga la cola filtrada actual | Botón «Exportar CSV» |
| Nuevo ticket | Abre el formulario de alta | Botón «Nuevo ticket» o tecla `n` |
| Modo focus | Barra concentrada para responder/resolver en serie | Botón «Modo focus» o tecla `f` |
| Pestañas del detalle | Hilo, Tareas, Solicitante, Historial, Activo, Acciones y Avanzado | Panel lateral del ticket |
| Tiempo trabajado | Total («1h 15m») y registro de minutos (1-1440) con descripción, historial y borrado (propio o admin) | Detalle del ticket → Avanzado |
| Cronómetro en vivo | Contador hh:mm:ss que al detenerse registra la entrada de tiempo (1-1440 min); un activo por usuario, chip si lo corre otro agente | Detalle del ticket → Avanzado |
| Aprobaciones | Solicitar a agente/admin con comentario y decidir Aprobar/Rechazar, con notificaciones e historial | Detalle del ticket → Avanzado |
| Cadena de aprobación | Niveles 1-5 con aprobadores paralelos por nivel, activación secuencial, candado de rechazo y badge «Completa» | Detalle del ticket → Avanzado |
| Jerarquía padre-hijo | Campo «Ticket padre» al crear; vincular/desvincular por código, con validación anti-ciclo | Detalle del ticket → Avanzado |
| Pausa de SLA | Congela el vencimiento con motivo; reanudar extiende la fecha por los minutos pausados | Detalle del ticket → Avanzado |
| Pantalla completa / nueva pestaña | Expande el detalle o lo abre con deep-link `?ticket=` | Botones del detalle |
| Respuesta / Nota interna | Alterna el ámbito del mensaje | Toggle del compositor |
| Respuestas guardadas | Inserta canned responses activas | Popover del compositor |
| Módulos de texto | Inserta fragmentos tecleando `::` | Compositor del ticket |
| Borradores | Autosave personal y borradores compartidos por equipo | Compositor del ticket |
| Fusionar | Une tickets duplicados en un destino | Selección múltiple de la lista |
| Acciones en lote | Cambia estado/prioridad/asignación, añade nota o aplica macro a hasta 50 tickets | Barra flotante de la selección múltiple |
| Vincular incidencia | Asocia el ticket a una incidencia mayor | Detalle del ticket |

## Conceptos clave

- **[SLA](nexoti:glosario.sla)** — horas de gracia por prioridad que definen el vencimiento del ticket y disparan el escalamiento.
- **[Escalamiento](nexoti:glosario.escalamiento)** — el barrido del gateway marca vencidos, sube la prioridad y notifica.
- **[Modo focus](nexoti:glosario.modo-focus)** — trabajo en serie sobre la cola con «Enviar/Resolver y siguiente».
- **[Módulos de texto](nexoti:glosario.text-modules)** — fragmentos insertables con `::` y filtrables por tema.
- **[CSAT](nexoti:glosario.csat)** — encuesta de satisfacción que responde solo el solicitante.
- **[Panel 360](nexoti:glosario.panel-360)** — contexto completo del solicitante en la pestaña homónima.
- **[Borradores compartidos](nexoti:glosario.borradores-compartidos)** — autosave personal y borradores de equipo por ticket.
- **[Traffic Cop](nexoti:glosario.traffic-cop)** — revalidación antes de enviar para no pisar cambios ajenos.
- **[Matriz de prioridades](nexoti:glosario.matriz-prioridades)** — sugerencia urgencia × impacto con override manual.
- **[Tema de ayuda](nexoti:glosario.tema-ayuda)** — enruta prioridad, departamento, SLA y campos dinámicos.
- **[Vistas guardadas](nexoti:glosario.vistas-guardadas)** — filtros + columnas + orden reutilizables.
- **[Notas internas](nexoti:glosario.notas-internas)** — mensajes que nunca llegan al solicitante.
- **[Fusión de tickets](nexoti:glosario.fusion-tickets)** — incorpora duplicados en un ticket destino.
- **[Tiempo trabajado](nexoti:glosario.tiempo-trabajado)** — minutos dedicados al ticket con descripción, autor y total.
- **[Cronómetro de trabajo](nexoti:glosario.cronometro-trabajo)** — intervalo en vivo (hh:mm:ss) que al detenerse se convierte en registro de tiempo.
- **[Aprobación de ticket](nexoti:glosario.aprobacion-ticket)** — petición a un agente o admin que decide aprobar o rechazar.
- **[Cadena de aprobación](nexoti:glosario.cadena-aprobacion)** — niveles secuenciales 1-5 con quórum paralelo por nivel.
- **[Ticket padre/hijo](nexoti:glosario.ticket-padre-hijo)** — jerarquía de tickets relacionados con validación anti-ciclo.
- **[Pausa de SLA](nexoti:glosario.pausa-sla)** — congela el vencimiento con motivo y lo extiende al reanudar.
- **[Presencia y colisión](nexoti:glosario.presencia-colision)** — aviso cuando dos agentes atienden el mismo ticket.
- **[Firma del usuario](nexoti:glosario.firma-usuario)** — firma insertable definida en Preferencias.

## Relación con otros módulos

- [Chat interno](nexoti:modulo.chat) — los canales de soporte del portal alimentan la atención en vivo; el chat flotante mantiene la conversación mientras trabajas la cola.
- [Base de conocimiento](nexoti:modulo.kb) — enlaza artículos publicados en tus respuestas y reduce tickets repetitivos.
- [Organizaciones](nexoti:modulo.orgs) — el panel 360 muestra la cuenta del solicitante con sus usuarios y tickets.
- [Inventario](nexoti:modulo.assets) — vincula el activo afectado y consulta su historial de tickets.
- [Incidencias](nexoti:modulo.issues) — vincula tickets a la incidencia mayor para agrupar reportes duplicados.
- [Portal del cliente](nexoti:modulo.portal) — el canal de entrada principal de tickets del solicitante.
- [Atajos de teclado](nexoti:modulo.atajos) — `j`/`k`, `o`, `n`, `r`, `1-5` y `f` aceleran la operación de la mesa.
