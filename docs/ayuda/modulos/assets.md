---
id: modulo.assets
titulo: Inventario
categoria: Recursos
tipo: usuario
modulosRelacionados: [tickets, admin, projects]
roles: [admin, agente]
versionIntroducida: "2.0"
versionAplicable: "4.5.1"
ultimaActualizacion: 2026-11-18
estado: publicado
resumen: Activos tecnológicos de la empresa con especificaciones, acceso remoto, fotos e historial
palabrasClave: [inventario, activos, equipos, especificaciones, acceso remoto, fotos]
---

# Inventario

## Qué es este módulo

El Inventario es el registro de los **activos tecnológicos de la empresa**: computadoras, servidores, impresoras, móviles y demás equipo. Cada activo guarda identidad (tipo, marca/modelo, serie), **especificaciones ampliadas** (CPU, RAM, disco, GPU y monitores), asignación a persona y sede, garantía, herramientas de **[acceso remoto](nexoti:glosario.acceso-remoto)**, los [sistemas operativos instalados](nexoti:glosario.snapshot-so) con snapshot y una galería de fotos.

Su historial conecta con el resto de la plataforma: tickets vinculados y mantenimientos/tareas del activo.

## Qué puedes hacer aquí

### Para administradores y agentes

- Consultar la **lista paginada de activos** con búsqueda por texto (con debounce) y filtros por tipo, estado, sede y demás criterios de la FilterBar.
- Vigilar los **KPIs de inventario**: totales por estado del parque (en uso, stock, mantenimiento, baja…) calculados sobre la lista.
- Crear y editar activos con el **formulario de especificaciones**: tipo, marca/modelo, serie, especificaciones ampliadas (CPU, RAM, disco, GPU y monitores), asignación, sede y ubicación.
- Abrir el **detalle con historial**: ficha con pestañas de tickets vinculados y de mantenimientos/tareas, más datos de asignación y garantía.
- Registrar la **[herramienta de acceso remoto](nexoti:glosario.acceso-remoto)** del activo (RustDesk/AnyDesk/Otra) con identificador y botón de copiar al portapapeles.
- Marcar los **sistemas operativos instalados**: selección múltiple de familias y versiones del catálogo administrable; el activo guarda un [snapshot](nexoti:glosario.snapshot-so), por lo que editar el catálogo no rompe el historial.
- Administrar la **galería de fotos**: hasta 5 fotos por activo con subida real (`/api/uploads`), grid de miniaturas y lightbox con navegación.
- **Exportar el inventario filtrado a CSV** con los datos principales de cada activo.

## Cómo usarlo

1. Entra a **Inventario** (o `g a`). Usa la búsqueda o los filtros para acotar el parque.
2. Pulsa **Nuevo activo** y completa el formulario: identidad, especificaciones ampliadas, asignación, sede y ubicación.
3. En la ficha, registra la herramienta de **acceso remoto** y su identificador para soportar sin desplazarte.
4. Marca los **sistemas operativos** instalados desde el catálogo; quedan congelados como snapshot en el activo.
5. Sube hasta 5 fotos del equipo para dejar evidencia de su estado físico.
6. Consulta las pestañas del detalle para ver los **tickets** y los **mantenimientos** del activo, y exporta la lista filtrada a CSV cuando necesites el inventario en Excel.

## Opciones y herramientas

| Opción | Qué hace | Dónde |
| --- | --- | --- |
| Búsqueda y filtros | Texto con debounce; tipo, estado, sede y más | FilterBar |
| KPIs | Totales por estado del parque | Tarjetas superiores |
| Nuevo / editar activo | Formulario con especificaciones ampliadas | Botón de creación |
| Detalle | Ficha con tickets vinculados y mantenimientos | Fila del activo |
| Acceso remoto | Herramienta (RustDesk/AnyDesk/Otra), ID y copiar | Formulario y ficha |
| Sistemas operativos | Selección múltiple con snapshot por activo | Formulario del activo |
| Galería de fotos | Hasta 5 fotos con lightbox | Ficha del activo |
| Exportar CSV | Inventario filtrado a CSV | Cabecera de la lista |

## Preguntas rápidas

- **¿Qué estados tiene un activo?** — El parque se clasifica por estado (en uso, stock, mantenimiento, baja…); los KPIs de la lista totalizan por estado.
- **¿Cambió el catálogo de SO y mis activos?** — No: cada activo guarda un snapshot de familia y versión al momento del registro, así que renombrar o reordenar el catálogo no rompe su historial.
- **¿Para qué sirve vincular el activo al ticket?** — Da contexto inmediato al agente (serie, asignado, garantía) y alimenta la pestaña Activo con el historial de otros tickets del mismo equipo.

## Conceptos clave

- **[Snapshot de SO](nexoti:glosario.snapshot-so)** — copia congelada de familia y versión del sistema operativo que preserva el historial del activo.
- **[Acceso remoto](nexoti:glosario.acceso-remoto)** — herramienta e identificador para soporte remoto del equipo.

## Relación con otros módulos

- [Mesa de servicio](nexoti:modulo.tickets) — el activo vinculado enriquece el ticket y la ficha muestra su historial de incidencias.
- [Administración](nexoti:modulo.admin) — el catálogo de sistemas operativos que alimentan los snapshots se gestiona allí.
- [Proyectos y tareas](nexoti:modulo.projects) — los mantenimientos del activo se planifican como tareas del cronograma.
