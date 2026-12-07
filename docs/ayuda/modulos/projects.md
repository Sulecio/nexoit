---
id: modulo.projects
titulo: Proyectos y tareas
categoria: Operación
tipo: usuario
modulosRelacionados: [reports, assets, dashboard]
roles: [admin, agente]
versionIntroducida: "2.0"
versionAplicable: "4.5.1"
ultimaActualizacion: 2026-11-18
estado: publicado
resumen: Trabajos, mantenimientos y planificación con Gantt CPM, línea base e indicadores PERT y EVM
palabrasClave: [proyectos, tareas, Gantt, CPM, ruta crítica, línea base, PERT, EVM]
---

# Proyectos y tareas

## Qué es este módulo

Proyectos y tareas gestiona los **trabajos estructurados del departamento**: proyectos, mantenimientos planificados y cualquier esfuerzo con cronograma. Su pieza central es el **diagrama de Gantt interactivo** con [WBS](nexoti:glosario.wbs) jerárquico, dependencias y **cálculo [CPM](nexoti:glosario.cpm)** real en el servidor: [ruta crítica](nexoti:glosario.ruta-critica), [holguras](nexoti:glosario.holgura) y duración en días laborables.

Sobre el cronograma se montan la [línea base](nexoti:glosario.linea-base) para comparar plan contra real, la reprogramación por arrastre con recálculo, los indicadores [PERT](nexoti:glosario.pert)/[EVM](nexoti:glosario.evm) y las exportaciones a PNG, CSV y PDF.

## Qué puedes hacer aquí

### Para administradores y agentes

- Gestionar la **lista de proyectos con KPIs**: tarjetas con proyectos activos y en riesgo (los que terminan en ≤ 7 días), filtros y acción de apertura directa en Gantt.
- Consultar el **detalle con resumen del cronograma**: duración en días laborables, número de tareas críticas y holgura mínima, con salto directo al Gantt.
- Trabajar la **lista de tareas** con KPIs (hechas este mes), filtros, acciones rápidas de estado y acceso al formulario de planificación.
- Planificar con el **formulario de tarea**: duración, dependencias, hitos y estimaciones PERT (optimista / más probable / pesimista) para las tareas críticas.
- Visualizar el **Gantt interactivo**: [WBS](nexoti:glosario.wbs) jerárquico, hitos en rombo, dependencias, sombreado de días no laborables, marcador de hoy y colapso de grupos.
- Cambiar la **escala temporal** del Gantt con el zoom día / semana / mes; en móvil la escala queda fija en semanas.
- Resaltar la **[ruta crítica](nexoti:glosario.ruta-critica)** calculada por CPM y conmutar el modo «solo crítica» para ver únicamente las tareas críticas.
- Fijar la **[línea base](nexoti:glosario.linea-base)**: congela el plan original (fechas baseline) para comparar plan vs. real, con fecha de fijación visible.
- **Reprogramar por arrastre**: en escritorio mueve o redimensiona las barras con el ratón y mueve 1 día con `Alt`+flechas (`Alt`+`Shift` redimensiona); el servidor recalcula el CPM y pinta el resultado real.
- Analizar el **panel de indicadores PERT/EVM**: SPI/CPI/EAC con salud ponderada, [curva S](nexoti:glosario.curva-s) (PV/EV/AC), burndown semanal, PERT probabilístico (σ y probabilidad de fecha) y ruta crítica PERT vs. CPM.
- **Exportar el cronograma** como PNG (render en cliente), CSV o PDF desde el endpoint de exportación del proyecto.
- Gestionar **dependencias fin-inicio con detección de ciclos**: si se forma un ciclo, el cronograma no se calcula y un banner muestra las relaciones a corregir.
- Convivir con el **[modo degradado](nexoti:glosario.modo-degradado)**: las tareas sin duración planificada se muestran como barras de 1 día ancladas a su vencimiento hasta que se les edite la duración.
- **Exportar a CSV** los listados de proyectos y de tareas filtrados, desde la cabecera de cada pestaña.

## Cómo usarlo

**Preparar el proyecto:**

1. Entra a **Proyectos y tareas** (o `g p`). La pestaña Proyectos muestra las tarjetas con KPIs: proyectos activos y **en riesgo** (los que terminan en ≤ 7 días).
2. Crea el proyecto y abre su detalle: el **resumen CPM** (duración en días laborables, tareas críticas y holgura mínima) te da el pulso antes de planificar, con salto directo al Gantt.
3. Añade tareas desde la pestaña **Tareas** con el formulario: duración, dependencias, hitos y — para las críticas — estimaciones PERT (optimista / más probable / pesimista).
4. Declara las **dependencias fin-inicio**: si forman un ciclo, el cronograma no se calcula y un banner te indica exactamente qué relaciones corregir.

**Trabajar el cronograma:**

1. Abre el **Gantt**: ajusta el zoom (día / semana / mes — 34, 9 y 3.2 píxeles por día respectivamente; en móvil la escala queda fija en semanas).
2. Expande o colapsa los grupos del WBS y ubica el **marcador de hoy**; los días no laborables aparecen sombreados.
3. Activa **solo crítica** para centrarte en la [ruta crítica](nexoti:glosario.ruta-critica) o resáltala sobre el plan completo.
4. Reprograma arrastrando las barras (solo ratón, en escritorio) o con `Alt`+flechas para mover 1 día y `Alt`+`Shift`+flechas para redimensionar; el servidor recalcula el CPM y pinta el resultado real.
5. Las tareas sin duración planificada aparecen en [modo degradado](nexoti:glosario.modo-degradado) (barra de 1 día anclada al vencimiento) hasta que las edites.

**Medir y comunicar:**

1. Cuando el plan esté aprobado, **fija la línea base**: congela las fechas originales para comparar plan vs. real en cada revisión.
2. Sigue la salud en la subpestaña **Indicadores**: SPI/CPI/EAC con salud ponderada, [curva S](nexoti:glosario.curva-s), burndown semanal y probabilidad de fecha según PERT.
3. Exporta el cronograma (PNG renderizado en cliente, CSV o PDF) o los listados filtrados (CSV) para comités y entregables.

## Opciones y herramientas

| Opción | Qué hace | Dónde |
| --- | --- | --- |
| KPIs de proyectos | Activos y en riesgo (fin ≤ 7 días) | Tarjetas de la pestaña Proyectos |
| Resumen CPM | Duración, tareas críticas y holgura mínima | Detalle del proyecto |
| Lista de tareas | KPIs, filtros y acciones rápidas de estado | Pestaña Tareas |
| Formulario de tarea | Duración, dependencias, hitos y PERT | Alta/edición de tarea |
| Gantt | WBS, hitos, dependencias, días no laborables y hoy | Vista del proyecto |
| Zoom | Escala día / semana / mes (móvil fijo en semanas) | Selector del Gantt |
| Solo crítica | Muestra únicamente las tareas de la ruta crítica | Conmutador del Gantt |
| Línea base | Congela el plan original para comparar | Acción del cronograma |
| Arrastre y Alt+flechas | Mueve/redimensiona con recálculo CPM | Barras del Gantt (escritorio) |
| Indicadores | SPI/CPI/EAC, curva S, burndown y PERT | Subpestaña Indicadores |
| Exportar cronograma | PNG, CSV o PDF del Gantt | Botones de exportación |
| Exportar CSV | Listados filtrados de proyectos y tareas | Cabecera de cada pestaña |

## Conceptos clave

- **[Ruta crítica](nexoti:glosario.ruta-critica)** — cadena de tareas sin holgura que determina la duración mínima del proyecto.
- **[Línea base](nexoti:glosario.linea-base)** — plan congelado que sirve de referencia para medir desviaciones.
- **[Modo degradado](nexoti:glosario.modo-degradado)** — barras de 1 día para tareas aún sin duración planificada.
- **[CPM](nexoti:glosario.cpm)** — método de la ruta crítica calculado en el servidor.
- **[PERT](nexoti:glosario.pert)** — estimación probabilística con tres escenarios y σ.
- **[EVM](nexoti:glosario.evm)** — gestión del valor ganado con SPI/CPI/EAC.
- **[Curva S](nexoti:glosario.curva-s)** — comparación de PV/EV/AC a lo largo del tiempo.
- **[Holgura](nexoti:glosario.holgura)** — margen de una tarea antes de afectar la fecha final.
- **[WBS](nexoti:glosario.wbs)** — desglose jerárquico de tareas y grupos del Gantt.

## Cómo leer los indicadores

- **SPI** compara el avance real contra el planificado: por debajo de 1, el proyecto va tarde respecto a lo previsto.
- **CPI** compara el valor ganado contra el costo real: por debajo de 1, cada unidad gastada rinde menos de lo planificado.
- **EAC** estima el costo final si se mantiene el rendimiento actual; el panel lo acompaña de una salud ponderada global.
- **La curva S** muestra las tres líneas (PV/EV/AC) acumuladas: la separación entre EV y PV revela adelanto o retraso, y entre EV y AC, eficiencia del costo.
- **El PERT probabilístico** expone la desviación estándar (σ) y la probabilidad de cumplir la fecha objetivo, y contrasta la ruta crítica PERT con la CPM clásica.

## Preguntas rápidas

- **¿Por qué no se calcula mi cronograma?** — Casi siempre por un ciclo en las dependencias: el banner del Gantt te indica las relaciones que debes corregir.
- **¿Qué significan los rombos?** — Son hitos: tareas de duración cero que marcan fechas clave del plan.
- **¿Por qué mi tarea es una barra de un solo día?** — Está en [modo degradado](nexoti:glosario.modo-degradado): aún no tiene duración planificada y se ancla a su vencimiento hasta que la edites.
- **¿Funciona el Gantt en el móvil?** — Sí, con la escala fija en semanas; el arrastre y `Alt`+flechas son para escritorio.
- **¿Qué puedo exportar?** — El cronograma completo en PNG (render en cliente), CSV o PDF, y los listados de proyectos y tareas filtrados en CSV.

## Relación con otros módulos

- [Reportes](nexoti:modulo.reports) — el resumen ejecutivo incluye proyectos activos y el cumplimiento de mantenimientos.
- [Inventario](nexoti:modulo.assets) — los mantenimientos de los activos se planifican como tareas y proyectos.
- [Panel](nexoti:modulo.dashboard) — la actividad del parque y los vencimientos orientan qué planificar.
