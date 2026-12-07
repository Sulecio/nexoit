---
id: modulo.reports
titulo: Reportes
categoria: Gestión
tipo: administracion
modulosRelacionados: [dashboard, tickets, suppliers, admin]
roles: [admin]
versionIntroducida: "2.0"
versionAplicable: "4.5.1"
ultimaActualizacion: 2026-11-18
estado: publicado
resumen: Reportes gerenciales con resumen ejecutivo, rendimiento del equipo, costos TI, sedes y bitácora
palabrasClave: [reportes, gerencia, TMR, costos, bitácora, auditoría, sedes]
---

# Reportes

## Qué es este módulo

Reportes es el módulo **gerencial** de Nexo TI, visible exclusivamente para administradores (el agente no lo ve en la navegación). Cinco vistas responden a las preguntas de la dirección: ¿cómo va el servicio? (resumen ejecutivo con [TMR](nexoti:glosario.tmr) y cumplimientos), ¿quién resuelve y quién demora? (rendimiento del equipo), ¿cuánto cuesta la TI? (costos), ¿cómo opera cada sede? y **¿qué ha pasado?** ([bitácora de auditoría](nexoti:glosario.bitacora-auditoria)).

## Qué puedes hacer aquí

### Para administradores

- Consultar el **resumen ejecutivo**: tickets totales y resueltos, TMR de resolución, cumplimiento de mantenimientos, proyectos activos y costo anual de TI.
- Analizar el **rendimiento del equipo** (pestaña Equipo): carga, SLA, [CSAT](nexoti:glosario.csat) y tendencia por agente — quién resuelve más y quién demora más — con rango de 7/30/90/365 días y exportación.
- Revisar los **costos de TI**: costo mensual y anual de contratos, costo anual de licencias y total anual estimado, con tablas de detalle por proveedor.
- Comparar la **operación por sede**: tickets por sede y activos por sede con gráficos comparativos y resumen para gerencias multi-sede.
- Auditar con la **bitácora**: actividad con filtros por entidad y acción, búsqueda y exportación; protegida por la [clave maestra](nexoti:glosario.clave-maestra) de auditoría.
- Confiar en el **acceso exclusivo de administradores**: los reportes gerenciales solo aparecen para admin.

## Cómo usarlo

1. Entra a **Reportes** (o `g r`) — solo verás el módulo si eres administrador.
2. Empieza por el **Resumen**: los KPIs dan el pulso general del servicio y del costo anual.
3. Abre la pestaña **Equipo** y elige el rango (7/30/90/365 días) para el análisis por agente; exporta la tabla si necesitas anexarla.
4. Revisa **Costos TI** antes del presupuesto: contratos y licencias con detalle por proveedor.
5. Usa **Sedes** para comparar la operación entre ubicaciones.
6. En **Bitácora**, filtra por entidad y acción para reconstruir cualquier cambio; la clave maestra de auditoría protege el acceso.

## Opciones y herramientas

| Opción | Qué hace | Dónde |
| --- | --- | --- |
| Resumen ejecutivo | KPIs gerenciales de servicio y costo | Pestaña Resumen |
| Equipo | Carga, SLA, CSAT y tendencia por agente con rangos | Pestaña Equipo |
| Rango 7/30/90/365 | Ventana de tiempo del análisis de equipo | Selector de la pestaña Equipo |
| Costos de TI | Contratos, licencias y total anual por proveedor | Pestaña Costos |
| Sedes | Tickets y activos por sede con gráficos | Pestaña Sedes |
| Bitácora | Auditoría con filtros, búsqueda y exportación | Pestaña Bitácora |
| Exportaciones | CSV del rendimiento del equipo y de la bitácora | Pestañas Equipo y Bitácora |

## Preguntas rápidas

- **¿Por qué no veo Reportes y mi compañero sí?** — Los reportes gerenciales son exclusivos del rol admin; el agente no ve siquiera el módulo en la navegación.
- **¿Qué rango de tiempo cubre la pestaña Equipo?** — 7, 30, 90 o 365 días, a elección con el selector; el resumen y los costos son acumulados anuales.
- **¿La bitácora registra todo?** — La actividad de la plataforma filtrable por entidad y acción; el acceso está protegido por la clave maestra de auditoría.

## Conceptos clave

- **[TMR](nexoti:glosario.tmr)** — Tiempo Medio de Resolución, el indicador de velocidad del servicio.
- **[CSAT](nexoti:glosario.csat)** — satisfacción del cliente promediada por agente en la pestaña Equipo.
- **[Bitácora de auditoría](nexoti:glosario.bitacora-auditoria)** — registro de actividad filtrable protegido por clave maestra.

## Relación con otros módulos

- [Panel](nexoti:modulo.dashboard) — la vista operativa diaria; Reportes profundiza con rangos y desgloses gerenciales.
- [Mesa de servicio](nexoti:modulo.tickets) — origen de los KPIs de tickets, TMR y CSAT.
- [Proveedores](nexoti:modulo.suppliers) — contratos y licencias alimentan los costos de TI.
- [Administración](nexoti:modulo.admin) — la clave maestra y los catálogos que sostienen los reportes.
