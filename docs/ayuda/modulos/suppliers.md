---
id: modulo.suppliers
titulo: Proveedores
categoria: Gestión
tipo: usuario
modulosRelacionados: [reports, admin, infrastructure]
roles: [admin, agente]
versionIntroducida: "2.0"
versionAplicable: "4.5.1"
ultimaActualizacion: 2026-11-18
estado: publicado
resumen: Proveedores, contratos y licencias con KPIs navegables y alertas de vencimiento
palabrasClave: [proveedores, contratos, licencias, vencimientos, portafolio, costos]
---

# Proveedores

## Qué es este módulo

Proveedores centraliza el **portafolio de terceros** del departamento en tres pestañas: **Proveedores**, **Contratos** y **Licencias**. Los KPIs son navegables (pulsar una tarjeta te lleva a la pestaña correspondiente) y las **[alertas de vencimiento](nexoti:glosario.alertas-vencimiento)** — con filtros clicables y badges por urgencia — evitan renovaciones olvidadas y cortes de servicio.

Los costos de contratos y licencias alimentan los reportes gerenciales de costos de TI.

## Qué puedes hacer aquí

### Para administradores y agentes

- Gestionar el **CRUD de proveedores**: tipo, datos de contacto y relación con contratos y licencias.
- Navegar con los **KPIs de portafolio**: las tarjetas del tab Proveedores (contratos y licencias del portafolio) saltan al tab correspondiente al hacer clic.
- Administrar **contratos**: lista con proveedor, tipo, estado, ciclo de facturación, costo y fechas de vigencia.
- Filtrar vencimientos con un clic: el filtro **«Por vencer ≤60d / Vencidos»** es compartido con licencias; las alertas aplican el filtro con un clic y los badges colorean por urgencia (≤15/≤60 días).
- Administrar **licencias**: tipo, asientos, costo y proveedor, con KPIs clicables de la cartera.
- Recibir la **alerta destacada de licencias vencidas** y filtrar la lista de licencias por vencimiento (igual que en contratos).
- **Exportar a CSV** proveedores, contratos o licencias filtrados desde cada pestaña.

## Cómo usarlo

1. Entra a **Proveedores** (o `g s`). El tab activo muestra sus KPIs y su lista.
2. Registra primero el **proveedor**; después crea sus contratos y licencias asociadas.
3. Vigila las alertas superiores: «Vencidos» o «Por vencer ≤60d» con botón de filtrado directo.
4. Haz clic en los KPIs del tab Proveedores para saltar a Contratos o Licencias.
5. Antes de renovar, revisa costos y ciclo de facturación en el detalle del contrato; exporta el tab filtrado a CSV para la gestión.

## Opciones y herramientas

| Opción | Qué hace | Dónde |
| --- | --- | --- |
| Pestañas | Proveedores, Contratos y Licencias | Tabs superiores |
| KPIs navegables | Contratos y licencias del portafolio saltan al tab | Tarjetas del tab Proveedores |
| Filtro de vencimiento | Por vencer ≤60d / Vencidos (compartido con licencias) | Select de la barra y alertas |
| Badges de urgencia | Colorean por días restantes (≤15 / ≤60) | Filas de contratos y licencias |
| Alerta de licencias vencidas | Destacado con filtro rápido | Cabecera del tab Licencias |
| Exportar CSV | Cada pestaña exporta su lista filtrada | Cabecera de cada pestaña |

## Preguntas rápidas

- **¿Qué significa «en riesgo» aquí?** — Contratos o licencias por vencer en ≤60 días o ya vencidos: los badges colorean por urgencia (≤15/≤60 días).
- **¿Los KPIs filtran o solo informan?** — Filtran: en Contratos y Licencias, tocar «Por vencer ≤60d» o «Vencidos» aplica el filtro a la tabla y resalta el activo; en el tab Proveedores, los KPIs navegan a la pestaña correspondiente.
- **¿Dónde quedan los costos?** — Los contratos y licencias de aquí alimentan el reporte de [Costos de TI](nexoti:modulo.reports) (mensual, anual y total estimado).

## Conceptos clave

- **[Alertas de vencimiento](nexoti:glosario.alertas-vencimiento)** — avisos y filtros clicables por urgencia sobre las fechas de vigencia.

## Relación con otros módulos

- [Reportes](nexoti:modulo.reports) — los costos de contratos y licencias alimentan el reporte de costos de TI.
- [Administración](nexoti:modulo.admin) — la moneda de costos y otros catálogos se configuran allí.
- [Infraestructura](nexoti:modulo.infrastructure) — cada elemento puede señalar su proveedor de soporte.
