---
id: guia.sistema-de-ayuda
titulo: El sistema de ayuda de Nexo TI
categoria: Guías
tipo: administracion
modulosRelacionados: [admin, reports]
roles: [admin]
versionIntroducida: "4.5.1"
versionAplicable: "5.1.5"
ultimaActualizacion: 2026-12-07
estado: publicado
resumen: Cómo funciona la ayuda en tres niveles, cómo se valora un documento y cómo se escribe y gobierna su documentación
palabrasClave: [ayuda, documentación, centro de ayuda, frontmatter, gate, cobertura, valoraciones]
---

# El sistema de ayuda de Nexo TI

## Los tres niveles de ayuda

La ayuda de Nexo TI está diseñada para estar **en el lugar donde surge la duda**, en tres niveles:

1. **Centro de ayuda (nivel 1)** — la vista de ayuda de la consola: buscador vivo, filtros por categoría/tipo/estado, navegación por módulos, visor de documentos con tabla de contenidos y metadatos, glosario y novedades. Es el punto de entrada general.
2. **Ayuda contextual (nivel 2)** — en cada vista, el panel «Estás en…» resume el módulo, **qué puedes hacer aquí por rol** (tomado del mapa funcional), los conceptos clave y el enlace al documento completo. Si un módulo aún no tiene documento, degrada honestamente en lugar de mostrar vacío.
3. **Términos del glosario (nivel 3)** — las palabras técnicas marcadas en la documentación (SLA, CSAT, ruta crítica…) abren un popover con la definición y un «ver más» que salta al documento donde se profundiza.

Los niveles se enlazan entre sí: un término del nivel 3 puede abrir el centro de ayuda en el documento del nivel 1.

## Cómo funciona el centro de ayuda

- Los documentos viven en disco como **markdown con frontmatter** (ver abajo); un registro en caliente los escanea, cachea y revalida por firma de mtimes **en cada acceso**: editar un archivo se refleja en la siguiente petición, sin reiniciar nada.
- El **visor** renderiza markdown GFM (tablas, listas, bloques de código) con tabla de contenidos generada de los encabezados y metadatos del documento (categoría, roles, versión, estado).
- La **búsqueda** es multi-término y ponderada: la consulta se parte en términos y cada uno suma puntos según dónde coincida — título (40) por encima de palabras clave (20), resumen (10) y cuerpo (5 por ocurrencia) —, de modo que los resultados se ordenan por relevancia y no por orden de archivo. Cada resultado incluye un **fragmento del cuerpo** alrededor de la primera coincidencia y **resalta los términos buscados**; los filtros acotan por categoría, tipo y estado.
- La documentación de tipo `administracion` (Reportes, Administración y esta guía) muestra **candado** para quienes no son admin: puede consultarse el índice, pero el contenido es de gestión del sistema.
- Las APIs `/api/help/*` (docs, contexto por módulo, glosario, mapa, valoraciones y las de administración) alimentan los tres niveles; la base de datos solo **audita** eventos (cambios de estado) — y desde v4.8 guarda también las **valoraciones** — pero no guarda los documentos.

## Las valoraciones de los documentos (v4.8)

Cada documento publicado cierra con la pregunta **«¿Te sirvió este documento?»**: la [valoración](nexoti:glosario.valoracion-documento) alimenta la mejora continua de la ayuda.

**Cómo votar (cualquier usuario):**

1. Al final del documento, elige **Sí** o **No**.
2. Si quieres, añade un **comentario de hasta 1000 caracteres** (opcional) y envíalo.
3. Tu voto es **uno por documento y actualizable**: puedes cambiar el Sí por un No (o al revés) cuando quieras, y el comentario se conserva entre votos si no escribes uno nuevo.

El documento muestra el agregado — **«X de Y encontraron útil este documento»** — y la **lista de comentarios con su autor** (nombre visible, sin direcciones de correo). En los **documentos restringidos** (los de candado, vistos por quien no es admin) el widget no aparece: solo valora quien puede leer el contenido.

**Dónde ve el administrador los resultados:** en **[Administración](nexoti:modulo.admin) → Mesa de servicio → pestaña Valoraciones**, con las estadísticas globales (total de valoraciones, porcentaje útil y comentarios), la **tabla por documento** ordenada por número de valoraciones con su barra de % útil, y el **diálogo de comentarios** de cada documento para leer el detalle.

## Cómo se escribe documentación nueva

**Ubicación de los archivos:**

- `docs/ayuda/modulos/<id>.md` — un documento por módulo del mapa (id `modulo.<id-mapa>`).
- `docs/ayuda/guias/<slug>.md` — guías transversales (id `guia.<slug>`).
- `docs/ayuda/_data/glosario.json` — el glosario de términos.
- `docs/ayuda/_data/mapa-funcional.json` — el mapa funcional (fuente de verdad; **no se edita para escribir docs**).

**El contrato frontmatter:** todo documento arranca con un bloque `---` con estas claves, en este orden, validadas por el contrato `.elianai-ai/contracts/v451-frontmatter.schema.json`:

```yaml
---
id: modulo.tickets
titulo: Mesa de servicio
categoria: Operación
tipo: usuario
modulosRelacionados: [chat, kb, orgs]
roles: [admin, agente, solicitante]
versionIntroducida: "2.0"
versionAplicable: "4.5.1"
ultimaActualizacion: 2026-11-18
estado: publicado
resumen: Incidencias, solicitudes y cambios del departamento de TI
palabrasClave: [tickets, incidencias, solicitudes, SLA]
---
```

Reglas del contrato:

- `id` — único, con prefijo `modulo.`, `guia.` o `concepto.`.
- `categoria` — Operación, Recursos, Gestión, Sistema, Acceso, Portal, Productividad o Guías.
- `tipo` — `usuario` o `administracion` (solo docs de gestión del sistema: Administración, Reportes y esta guía).
- `roles` — entre los enums admin/agente/solicitante/portal, mínimo uno.
- `versionIntroducida` / `versionAplicable` — cadenas `X.Y` o `X.Y.Z`; `ultimaActualizacion` en `YYYY-MM-DD`.
- `estado` — `borrador`, `publicado` o `desactualizado` (ver abajo).
- `resumen` (≥10 caracteres) y `palabrasClave` (4–8 términos de búsqueda reales).
- Nada de propiedades fuera del contrato: el gate las rechaza.

**Los estados del documento:**

- `borrador` — en redacción; visible en el centro pero marcado como no definitivo.
- `publicado` — documento vigente y verificado.
- `desactualizado` — requiere revisión; el panel de administración además **marca automáticamente** como desactualizado cualquier documento cuyo `versionAplicable` quede por debajo de la versión de la aplicación.

**El gate de validación:** antes de reportar cualquier cambio de documentación, ejecuta desde la raíz del proyecto:

```bash
bun scripts/help-gate.ts docs
```

El gate valida frontmatter (campos, enums, patrones, unicidad de ids) y la **cobertura módulo→doc**: cada módulo del mapa debe tener su `modulo.<id>`. Debe terminar en **PASS global**; si falla algo, corrige el documento antes de continuar. (Con `todo` valida también el mapa funcional.)

## El panel de administración de documentación

En **[Administración](nexoti:modulo.admin)**, la pestaña **Documentación** ofrece el gobierno del sistema de ayuda:

- **KPIs de cobertura**: módulos del mapa con documento publicado, documentos por estado y por tipo, y funcionalidades documentadas sobre el total del mapa.
- **Tabla módulo → estado → acciones**: el estado de cada documento con acciones directas, incluido el **cambio de estado** (borrador/publicado/desactualizado) con escritura atómica sobre el archivo.
- **Sin doc / pendientes**: módulos que aún no tienen documento y documentos pendientes de revisión.
- **Historial**: cada cambio de estado queda auditado como evento (`HelpDocEvent`) con autor y fecha, consultable desde el propio panel.

## La regla de contraste

La regla inviolable del sistema de ayuda: **la documentación nunca describe funcionalidades que el sistema no implementa**. Para garantizarla:

1. La fuente única de verdad es el **mapa funcional** (`docs/ayuda/_data/mapa-funcional.json`), levantado desde el código real: 20 módulos y más de 240 funcionalidades mapeadas, con roles, versión y archivos fuente.
2. La documentación se redacta **desde el mapa**, no desde la memoria ni desde intenciones: si un detalle es dudoso, se contrasta contra el código fuente señalado en la funcionalidad (`fuente`).
3. Los planes futuros se marcan siempre como **PLAN** (ver la sección «Previsto» de [Novedades](nexoti:guia.novedades)) y jamás se describen como existentes.
4. El QA muestrea afirmaciones de los documentos contra la interfaz real para verificar el contraste.

Si detectas una divergencia entre un documento y el sistema, el procedimiento es: corregir el documento (o reportar el bug del sistema), cambiar su estado a `desactualizado` mientras tanto, y dejar el evento auditado en el historial.
