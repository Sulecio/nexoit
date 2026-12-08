---
id: modulo.inventory
titulo: Inventario
categoria: Recursos
tipo: usuario
modulosRelacionados: [assets, admin, tickets]
roles: [admin, agente]
versionIntroducida: "5.1"
versionAplicable: "5.1.5"
ultimaActualizacion: 2026-12-07
estado: publicado
resumen: Panel del inventario vivo con cobertura del parque, cola de fusión de duplicados y registro de agentes con comandos remotos
palabrasClave: [inventario, descubrimiento, cobertura, agentes, token de agente, huérfanos, duplicados, fusión, deduplicación, cola de fusión, comandos remotos, MergeLog]
---

# Inventario

## Qué es este módulo

La vista **Inventario** (grupo Recursos, atajo `g`+`n`, icono de radar) es el **panel del inventario vivo** que llegó en v5.1: el termómetro de salud del descubrimiento — quién reporta, qué duplicados esperan revisión y qué agentes están registrados. El registro en sí (la lista y la ficha de cada activo) vive en [Activos](nexoti:modulo.assets) (`g a`); aquí se vigila y se gobierna cómo se llena.

Se organiza en tres pestañas: **Panel** (cobertura y actividad, para todo el personal de TI), **Cola de fusión** (revisión de duplicados) y **Agentes** (registro, guía de instalación y comandos remotos) — estas dos últimas son de administración.

## Qué puedes hacer aquí

### Para administradores y agentes — pestaña Panel

- Vigilar la **cobertura del inventario**: el porcentaje de activos con reporte reciente (snapshot ≤ 30 días) frente al total del parque, con el detalle de cuántos reportan.
- Contar los **duplicados detectados**: pares esperando revisión; el KPI es clicable y salta directo a la cola de fusión.
- Detectar los **activos huérfanos**: descubiertos por una fuente automática (agente, escáner, importación) y sin responsable asignado.
- Medir la **frescura del inventario**: cuánto hace que cada activo reportó — el KPI «Sin reporte >90 días» marca el inventario vencido (quienes nunca reportaron los cubre la cobertura, no la campana).
- Consultar la **distribución por fuente**: cómo se conoció el último inventario de cada activo (agente, SNMP, escáner, importación o manual).
- Seguir la **actividad reciente**: los últimos reportes procesados con su resultado (creado, fusionado o actualizado).

### Para administradores — pestaña Cola de fusión

- Revisar los **pares candidatos con su puntuación** y las señales que la dispararon (UUID, serie+fabricante, assetTag, MAC, hostname, IP).
- Decidir con la **comparación lado a lado**: ficha contra ficha — tipo, serie, UUID, última fuente y último inventario — antes de tocar nada.
- Aplicar la decisión: **fusionar** (el superviviente absorbe al hallazgo) o **mantener separados** (se conservan ambos activos).
- Deshacer con **«Deshacer fusión»** sobre el historial (MergeLog): cada fusión queda con su estado (Sugerido, Aplicado, Rechazado, Revertido), quién la revisó y su puntuación, y restaurar devuelve el estado previo de ambos activos.

### Para administradores — pestaña Agentes

- Administrar el **registro de agentes conectados** (AgentRegistry): nombre, plataforma (Windows, Linux o macOS), activo vinculado, último reporte y estado de bloqueo.
- Dar de alta con **token de una sola vez**: al crear el agente se genera un token `nxa_…` que se muestra **una única vez** — en la base de datos solo se guarda su hash sha256 y el prefijo legible, así que si se pierde no se puede recuperar.
- Seguir la **guía de instalación** con los comandos listos para pegar por plataforma, incluida la descarga de los scripts oficiales.
- **Bloquear y desbloquear agentes**: un agente bloqueado ve rechazados sus reportes (403) y queda fuera de la vía de comandos; el registro también se puede eliminar.
- Enviar **comandos remotos (v5.1.4)** desde el diálogo «Comandos remotos» de cada agente:
  - Solo administradores, con **confirmación explícita en la interfaz**: el diálogo muestra el comando y advierte que el comando, su resultado y tu nombre quedan en la bitácora.
  - Un comando de **una sola línea** con **tiempo límite de 5 a 600 s** (120 por defecto); el agente lo recoge en su siguiente ejecución (reporte programado o manual) y tiene 24 h antes de quedar «Expirado».
  - El **resultado completo** queda en el registro: stdout, stderr, código de salida, duración y estado (Pendiente, Enviado, Ejecutado, Fallido, Tiempo agotado o Expirado).
  - Cada comando queda en la **bitácora inmutable con su autor** — trazado para siempre con el administrador que lo envió.
  - La organización puede **cortar la vía por completo** con el ajuste `comandos_remotos_agente` en «deshabilitado» (se chequea en cada envío); los agentes bloqueados quedan excluidos.
- Descargar los **agentes de inventario multiplataforma**: `nexoti-agent.sh` (Linux), `nexoti-agent.ps1` (Windows) y `com.elianai.nexoti.agent.plist` (macOS) — nunca envían credenciales ni contenido de archivos, solo datos de hardware, software y red, y se anclan a la plataforma con su token de servicio.

## Cómo usarlo

**Puesta en marcha del inventario vivo:**

1. Entra a **Inventario** (`g`+`n`) → pestaña **Agentes**.
2. Crea el agente con nombre y plataforma, y copia su **token de una sola vez** antes de cerrar el diálogo.
3. Instala el script con los comandos de la guía (variables `NEXOTI_URL` y `NEXOTI_TOKEN`) y programa la ejecución periódica (cron, tarea programada o launchd según la plataforma).
4. Con el primer reporte verás el activo en [Activos](nexoti:modulo.assets) y la cobertura subir en el Panel.

**Revisar los duplicados de la cola:**

1. Pulsa el KPI **Duplicados pendientes** para saltar a la cola.
2. Compara lado a lado los dos activos con su puntuación y señales.
3. Decide: **fusionar** o **mantener separados**; si te equivocas, «Deshacer fusión» del historial restaura el estado previo de ambos.

**Enviar un comando remoto (v5.1.4):**

1. En la pestaña **Agentes**, abre el botón de **comandos remotos** del agente.
2. Escribe el comando de una sola línea y el tiempo límite (5–600 s).
3. Confirma explícitamente: el agente lo recoge en su siguiente ejecución (reporte programado o manual).
4. Revisa el resultado en el registro — stdout, stderr, código de salida y duración — con tu nombre como autor.

## Opciones y herramientas

| Opción | Qué hace | Dónde |
| --- | --- | --- |
| KPIs de cobertura | Cobertura (snapshot ≤ 30 días), duplicados pendientes, huérfanos y sin reporte >90 días | Pestaña Panel |
| Distribución por fuente | Cómo se conoció el último inventario de cada activo | Pestaña Panel |
| Actividad reciente | Últimos reportes procesados con su resultado | Pestaña Panel |
| Comparación lado a lado | Ficha contra ficha con puntuación y señales | Pestaña Cola de fusión |
| Fusionar / mantener separados | El superviviente absorbe al hallazgo, o se conservan ambos activos | Pestaña Cola de fusión |
| Deshacer fusión | Restaura el estado previo de ambos activos sobre el historial (MergeLog) | Cola de fusión → Historial |
| Alta de agente | Token de una sola vez (sha256 en base de datos) y guía de instalación | Pestaña Agentes |
| Bloquear / desbloquear | Rechaza los reportes del agente bloqueado (403) | Pestaña Agentes |
| Comandos remotos | Una línea, techo 5–600 s, confirmación explícita, resultado completo y bitácora inmutable con autor | Agentes → «Comandos remotos» |
| Agentes descargables | `nexoti-agent.sh` (Linux), `nexoti-agent.ps1` (Windows), `com.elianai.nexoti.agent.plist` (macOS) | Guía de instalación |

## Preguntas rápidas

- **¿Perdí el token del agente, qué hago?** — No se puede recuperar (solo queda su hash en la base de datos): elimina el registro y crea un agente nuevo con token fresco.
- **¿Un agente bloqueado sigue ejecutando comandos?** — No: sus reportes se rechazan con 403 y queda excluido de la vía de comandos remotos.
- **¿Quién puede enviar comandos remotos?** — Solo administradores, con confirmación explícita; y si la organización fija el ajuste `comandos_remotos_agente` en «deshabilitado», la vía queda cortada para todos.
- **¿El agente ve mis contraseñas o mis archivos?** — No: los scripts oficiales nunca envían credenciales ni contenido de archivos — solo datos de hardware, software y red del equipo.

## Conceptos clave

- **Agente de inventario** — script oficial multiplataforma que reporta identidad, hardware, software y red de su equipo, anclado con su token de servicio.
- **Cola de fusión** — la revisión humana de los duplicados en la zona gris (puntuación 0.50–0.89), con comparación lado a lado y decisión final de una persona.
- **Comando remoto** — orden de una sola línea que un administrador envía al equipo del agente con confirmación explícita y registro inmutable con autor.
- **[Bitácora de auditoría](nexoti:glosario.bitacora-auditoria)** — donde queda trazado cada comando con el administrador que lo envió.

## Relación con otros módulos

- [Activos](nexoti:modulo.assets) — la ficha del activo con sus 6 pestañas; la fusión y los agentes alimentan su contenido.
- [Administración](nexoti:modulo.admin) — el gobierno de la plataforma y el ajuste organizacional que corta los comandos remotos.
- [Mesa de servicio](nexoti:modulo.tickets) — el activo descubierto se vincula a los tickets y la frescura del inventario da contexto al agente.
