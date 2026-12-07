---
id: modulo.infrastructure
titulo: Infraestructura
categoria: Recursos
tipo: usuario
modulosRelacionados: [diagnostics, tickets, suppliers]
roles: [admin, agente]
versionIntroducida: "2.0"
versionAplicable: "4.5.1"
ultimaActualizacion: 2026-11-18
estado: publicado
resumen: Servidores, aplicaciones y servicios del parque con criticidad, entornos y alertas de certificados
palabrasClave: [infraestructura, servidores, aplicaciones, criticidad, certificados, entornos]
---

# Infraestructura

## Qué es este módulo

Infraestructura registra los **elementos tecnológicos que sostienen el servicio**: servidores, VMs, equipos de red, bases de datos y aplicaciones. Cada elemento se describe con tipo, entorno, [criticidad](nexoti:glosario.criticidad), host/IP, proveedor, responsable técnico, estado operacional y vencimiento de certificado.

Es el mapa del terreno para priorizar: los KPIs destacan lo crítico, lo caído o degradado y los certificados por vencer, y la vista conecta con [diagnósticos de red](nexoti:modulo.diagnostics) y los [proveedores](nexoti:modulo.suppliers) que respaldan cada pieza.

## Qué puedes hacer aquí

### Para administradores y agentes

- Consultar la **lista paginada** de elementos con búsqueda y filtros por tipo, entorno, criticidad y estado.
- Alternar entre la **vista agrupada por tipo** de elemento (servidor, VM, red, BD, aplicación…) y la **tabla completa** con todas las columnas.
- Priorizar con los **KPIs de criticidad y estado**: elementos críticos, caídos o degradados, y certificados por vencer.
- Crear y editar elementos con el **formulario completo**: tipo, entorno, criticidad, host/IP, proveedor, responsable técnico, estado operacional y vencimiento de certificado.
- Abrir el **detalle con mantenimientos**: sheet con los atributos completos del elemento y las tareas de mantenimiento vinculadas.
- Seguir las **alertas de vencimiento de certificados**: badges de urgencia por días restantes (Vencido / Vence en N días) y KPI de certificados por vencer sobre la fecha de expiración.
- **Exportar la lista filtrada a CSV**, incluyendo el vencimiento de certificados.

## Cómo usarlo

1. Entra a **Infraestructura** (o `g i`) y revisa los KPIs: ¿algo crítico está caído o degradado?
2. Cambia entre vista agrupada por tipo y tabla completa según prefieras explorar.
3. Registra cada elemento con su formulario: entorno, criticidad, host/IP, proveedor y responsable.
4. Anota el **vencimiento del certificado TLS**; los badges te avisarán con la urgencia real (vencido, ≤15, ≤60 días).
5. Abre el detalle para ver sus mantenimientos y, si hay problemas, salta a [Diagnósticos](nexoti:modulo.diagnostics) para medir la red.

## Opciones y herramientas

| Opción | Qué hace | Dónde |
| --- | --- | --- |
| Búsqueda y filtros | Por tipo, entorno, criticidad y estado | FilterBar |
| Vista agrupada / tabla | Agrupa por tipo de elemento o muestra todas las columnas | Conmutador de la lista |
| KPIs | Críticos, caídos/degradados y certificados por vencer | Tarjetas superiores |
| Nuevo / editar elemento | Formulario con entorno, criticidad, host/IP y responsable | Botón de creación |
| Detalle | Atributos completos y mantenimientos vinculados | Fila del elemento |
| Alertas de certificados | Badges Vencido / Vence en N días | Lista y KPIs |
| Exportar CSV | Lista filtrada con vencimientos | Cabecera de la lista |

## Preguntas rápidas

- **¿Qué cuenta como «crítico»?** — Los elementos cuya criticidad registrada implica alto impacto en el negocio; los KPIs los agrupan junto con los caídos o degradados.
- **¿Cuándo salta la alerta de certificado?** — Cuando la fecha de vencimiento se acerca o pasó: los badges muestran «Vence en N días» o «Vencido», y el KPI cuenta los certificados por vencer.
- **¿Puedo ver solo un tipo de elemento?** — Sí: la vista agrupada por tipo (servidor, VM, red, BD, aplicación…) o los filtros de la tabla completa.

## Conceptos clave

- **[Criticidad](nexoti:glosario.criticidad)** — clasificación del impacto de cada elemento en el negocio para priorizar la atención.

## Relación con otros módulos

- [Diagnósticos](nexoti:modulo.diagnostics) — mide velocidad y ejecuta herramientas de red sobre la infraestructura registrada.
- [Mesa de servicio](nexoti:modulo.tickets) — las incidencias de infraestructura se atienden como tickets.
- [Proveedores](nexoti:modulo.suppliers) — el soporte y los contratos detrás de cada elemento.
