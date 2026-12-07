---
id: modulo.issues
titulo: Incidencias
categoria: Operación
tipo: usuario
modulosRelacionados: [portal, tickets, dashboard]
roles: [admin, agente, solicitante]
versionIntroducida: "2.0"
versionAplicable: "4.5.1"
ultimaActualizacion: 2026-11-18
estado: publicado
resumen: Incidencias mayores que afectan servicios, con timeline y publicación en la página de estado
palabrasClave: [incidencias, incidentes, página de estado, servicios afectados, severidad]
---

# Incidencias

## Qué es este módulo

Las Incidencias registran los **incidentes mayores que afectan a servicios completos** (caída de correo, ERP inaccesible, red de una sede), a diferencia del ticket individual. Cada incidencia agrupa un mensaje inicial, actualizaciones con timeline, servicios afectados y severidad, y se **publica en la [página de estado](nexoti:glosario.pagina-estado)** del [portal del cliente](nexoti:modulo.portal) para comunicar el estado del sistema con transparencia.

Vincular los tickets duplicados a la incidencia reduce el ruido en la mesa mientras el equipo trabaja la causa raíz.

## Qué puedes hacer aquí

### Para administradores y agentes

- Consultar los **KPIs de incidencias**: chips con incidencias activas, resueltas en la última semana y total registrado.
- Buscar y filtrar la **lista de incidencias** por código, título o descripción (con debounce) y por estado y severidad.
- Abrir el **detalle con timeline y duración en vivo**: duración transcurriendo en tiempo real (o duración total si está resuelta), severidad, servicios afectados y timeline de actualizaciones.
- **Registrar un incidente** con severidad, servicios afectados (lista editable) y mensaje inicial visible en la página de estado del portal.
- **Vincular y desvincular tickets** abiertos a la incidencia desde el detalle, para agrupar reportes duplicados del mismo incidente.
- Publicar las incidencias y sus actualizaciones en la **página de estado pública** del portal, con historial de resueltas.

### Para solicitantes

- Consultar el estado de los servicios en la **página de estado** del portal: incidentes activos con sus servicios afectados y timeline, más el historial de incidentes resueltos.
- Revisar los KPIs y la lista de incidencias como contexto de por qué un servicio no responde.

## Cómo usarlo

1. Entra a **Incidencias** (o `g e`) y revisa los chips de KPIs.
2. Ante una interrupción mayor, pulsa **Registrar incidente**: define severidad, marca los servicios afectados y escribe el mensaje inicial que verán los clientes.
3. Mantén informado: añade actualizaciones al timeline conforme avanza el diagnóstico.
4. Vincula los tickets que lleguen por el mismo problema («Vincular tickets» en el detalle) para agruparlos.
5. Al restaurar el servicio, marca la incidencia como resuelta; quedará en el historial de la página de estado.

## Opciones y herramientas

| Opción | Qué hace | Dónde |
| --- | --- | --- |
| KPIs | Activas, resueltas última semana y total | Chips superiores |
| Búsqueda y filtros | Por código, título, descripción, estado y severidad | Barra de filtros |
| Detalle | Duración en vivo, severidad, servicios y timeline | Panel de detalle |
| Registrar incidente | Alta con severidad, servicios y mensaje inicial | Botón de creación |
| Vincular / desvincular tickets | Agrupa reportes duplicados en la incidencia | Detalle de la incidencia |
| Página de estado | Publicación pública con historial de resueltas | Portal del cliente |

## Preguntas rápidas

- **¿Ticket o incidencia?** — El ticket atiende un caso individual; la incidencia registra una interrupción mayor que afecta a un servicio y se comunica en la página de estado.
- **¿Quién ve la incidencia?** — Todos: la página de estado del portal es pública y muestra las activas con su timeline y el historial de resueltas.
- **¿Por qué vincular tickets?** — Para agrupar los reportes duplicados del mismo incidente: el detalle de la incidencia los concentra y evita atenderlos uno a uno.

## Conceptos clave

- **[Página de estado](nexoti:glosario.pagina-estado)** — vista pública del portal con incidentes activos, timeline e historial, refrescada por minuto.

## Relación con otros módulos

- [Portal del cliente](nexoti:modulo.portal) — publica la página de estado con las incidencias y sus actualizaciones.
- [Mesa de servicio](nexoti:modulo.tickets) — los tickets vinculados agrupan los reportes individuales del incidente.
- [Panel](nexoti:modulo.dashboard) — el widget de incidencias activas resume lo que está en curso.
