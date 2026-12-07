---
id: modulo.dashboard
titulo: Panel
categoria: Operación
tipo: usuario
modulosRelacionados: [tickets, issues, suppliers, reports]
roles: [admin, agente]
versionIntroducida: "2.0"
versionAplicable: "4.5.1"
ultimaActualizacion: 2026-11-18
estado: publicado
resumen: Workspace de widgets con los indicadores generales del departamento
palabrasClave: [panel, dashboard, widgets, KPIs, gráficos, indicadores]
---

# Panel

## Qué es este módulo

El Panel es la pantalla de inicio de la consola y el termómetro del departamento de TI. Se organiza como un **workspace de 13 widgets personalizables**: cada bloque se puede ocultar, reordenar y arrastrar, y la disposición persiste en tu navegador (clave de almacenamiento local `nexoti.dashboard.widgets`), de modo que cada agente conserva su propia distribución.

Los datos provienen del endpoint `/api/dashboard` y cubren operación (tickets, [SLA](nexoti:glosario.sla)), parque tecnológico, portafolio de proveedores y [CSAT](nexoti:glosario.csat) en una sola vista.

## Qué puedes hacer aquí

### Para administradores y agentes

- Organizar el **workspace de widgets**: oculta, muestra, reordena y arrastra cada bloque a tu gusto; la disposición se guarda sola.
- Vigilar los **indicadores clave** del departamento: volumen de tickets, activos, SLA y estado general.
- Analizar los **gráficos de la mesa de servicio**: tickets por estado, por prioridad, tendencia de creación por mes y distribución por canal de entrada.
- Detectar desbalanceos con la **carga por agente**: trabajo asignado a cada miembro del equipo.
- Seguir el widget de **SLA y vencidos** y el de **satisfacción del cliente** con el promedio de las encuestas CSAT respondidas.
- Atender las **incidencias activas** del sistema y los **vencimientos próximos** de contratos, licencias y garantías.
- Consultar el **panorama general** del parque tecnológico y el feed de **actividad reciente** con lo último en tickets, activos y entidades.

## Cómo usarlo

1. Inicia sesión; la consola abre por defecto en **Panel** (o salta aquí con `g d`).
2. Explora los widgets: los numéricos resumen volúmenes y los gráficos muestran composición y tendencia.
3. Personaliza la vista: usa el control de widgets para ocultar o mostrar bloques y arrástralos para reordenarlos.
4. Profundiza desde aquí: los vencimientos te llevan al portafolio de [Proveedores](nexoti:modulo.suppliers), las incidencias al módulo homónimo y la operación a la [Mesa de servicio](nexoti:modulo.tickets).
5. Si recargas o vuelves mañana, tu disposición de widgets sigue igual (persistencia local).

## Opciones y herramientas

| Opción | Qué hace | Dónde |
| --- | --- | --- |
| Indicadores clave | KPIs de volumen de tickets, activos, SLA y estado general | Widget superior (ancho) |
| Mesa de servicio | Resumen numérico de la operación de tickets | Widget superior (ancho) |
| Tickets por estado / por prioridad | Composición de la cola en gráfico | Widgets de gráficos |
| Tickets creados por mes | Tendencia de creación | Widget de tendencia (ancho) |
| Tickets por canal de entrada | Distribución por origen (portal, correo, teléfono…) | Widget de canal |
| Carga por agente | Trabajo asignado por miembro del equipo | Widget de carga |
| SLA y vencidos | Cumplimiento de SLA y tickets vencidos | Widget de SLA |
| Satisfacción del cliente | Promedio CSAT de las encuestas respondidas | Widget de CSAT |
| Incidencias activas | Incidencias abiertas del sistema | Widget de incidencias |
| Vencimientos próximos | Contratos, licencias y garantías por vencer | Widget de vencimientos |
| Panorama general | Resumen del parque tecnológico | Widget de panorama |
| Actividad reciente | Feed de últimos cambios en tickets, activos y entidades | Widget de actividad (ancho) |
| Personalización de widgets | Ocultar, mostrar, reordenar y arrastrar bloques | Controles del workspace |

## Notas de uso

- Los KPIs y gráficos se alimentan del endpoint `/api/dashboard`: los valores reflejan el estado real del departamento en cada carga.
- La personalización es **por navegador y por usuario**: tu disposición no afecta la de tus compañeros.
- Los 13 widgets: Indicadores clave, Mesa de servicio, Tickets por estado, Tickets por prioridad, Tickets creados por mes, Carga por agente, Tickets por canal de entrada, SLA y vencidos, Satisfacción del cliente, Incidencias activas, Vencimientos próximos, Panorama general y Actividad reciente.

## Conceptos clave

- **[Widgets del panel](nexoti:glosario.widgets-panel)** — bloques configurables cuya disposición persiste por navegador.
- **[SLA](nexoti:glosario.sla)** — horas de gracia por prioridad que miden el cumplimiento del servicio.
- **[CSAT](nexoti:glosario.csat)** — satisfacción del cliente medida con encuestas de 1 a 5.

## Relación con otros módulos

- [Mesa de servicio](nexoti:modulo.tickets) — los widgets de tickets y SLA resumen la operación diaria de la cola.
- [Incidencias](nexoti:modulo.issues) — el widget de incidencias activas enlaza con los incidentes mayores en curso.
- [Proveedores](nexoti:modulo.suppliers) — los vencimientos próximos avisan de contratos y licencias que requieren gestión.
- [Reportes](nexoti:modulo.reports) — cuando necesitas el análisis gerencial profundo (equipo, costos, sedes) con rangos de tiempo.
