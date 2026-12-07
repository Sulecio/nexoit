---
id: modulo.kb
titulo: Base de conocimiento
categoria: Gestión
tipo: usuario
modulosRelacionados: [portal, tickets]
roles: [admin, agente, solicitante]
versionIntroducida: 2.0
versionAplicable: 4.5.1
ultimaActualizacion: 2026-11-18
estado: publicado
resumen: "Categorías y artículos con ciclo editorial, editor Markdown y publicación en el portal"
palabrasClave: [base de conocimiento, artículos, KB, categorías, Markdown, destacados]
---

# Base de conocimiento

## Qué es este módulo

La [Base de conocimiento](nexoti:glosario.base-conocimiento) (KB) organiza el conocimiento de soporte en **categorías y artículos** con ciclo editorial (borrador/publicado), editor Markdown con vista previa e imágenes, y **publicación pública en el [portal del cliente](nexoti:modulo.portal)**. Los artículos destacados y el contador de vistas orientan qué contenido funciona.

Es la primera línea de defensa de la mesa de servicio: un buen artículo responde antes que un ticket.

## Qué puedes hacer aquí

### Para administradores y agentes

- Gestionar las **categorías**: alta, edición y eliminación para organizar los artículos.
- Escribir y mantener **artículos con ciclo editorial**: estados borrador y publicado, edición completa y eliminación con confirmación.
- Redactar con el **editor Markdown**: barra de herramientas, vista previa integrada y subida real de imágenes desde el dispositivo que se insertan en el cursor.
- Marcar **artículos destacados** (con filtro propio) y seguir el **contador de vistas** que se incrementa en el lector del portal.

### Para solicitantes

- Buscar y filtrar artículos publicados: búsqueda con debounce, filtro por estado (publicado/borrador/destacados) y por categoría con contador.
- Leer artículos en el **lector en diálogo** con Markdown GFM renderizado, también disponible en la consola del solicitante como respaldo.

## Cómo usarlo

1. Entra a **Base de conocimiento** (o `g k`) y crea primero las **categorías** temáticas.
2. Pulsa **Nuevo artículo** y redacta con el editor Markdown: usa la barra de herramientas, inserta imágenes desde tu dispositivo y revisa la vista previa.
3. Guarda como **borrador** mientras pules el contenido; publícalo cuando esté listo para el portal.
4. Marca como **destacado** los artículos que quieres poner en primera fila.
5. Sigue el **contador de vistas** para detectar el contenido más consultado y actualizarlo antes de que envejezca.

## Opciones y herramientas

| Opción | Qué hace | Dónde |
| --- | --- | --- |
| Categorías | CRUD para organizar artículos | Gestión de categorías |
| Estados del artículo | Ciclo borrador/publicado y eliminación con confirmación | Editor del artículo |
| Editor Markdown | Toolbar, vista previa e imágenes en el cursor | Redacción del artículo |
| Búsqueda y filtros | Texto con debounce; estado, destacados y categoría | Barra superior |
| Lector | Diálogo con Markdown GFM renderizado | Fila del artículo |
| Destacados | Marca artículos prioritarios con filtro propio | Listado de artículos |
| Contador de vistas | Se incrementa en el lector del portal | Listado de artículos |

## Preguntas rápidas

- **¿Quién ve un borrador?** — Solo el personal TI en la consola; el portal publica exclusivamente artículos en estado publicado.
- **¿Dónde cuentan las vistas?** — En el lector del portal: cada lectura incrementa el contador del artículo.
- **¿Puedo insertar imágenes?** — Sí: el editor sube imágenes reales desde tu dispositivo y las inserta en el cursor del texto.

## Conceptos clave

- **[Base de conocimiento](nexoti:glosario.base-conocimiento)** — repositorio editorial de artículos de soporte publicado también en el portal.

## Relación con otros módulos

- [Portal del cliente](nexoti:modulo.portal) — publica categorías y artículos con búsqueda, destacados y lector con contador de vistas.
- [Mesa de servicio](nexoti:modulo.tickets) — enlaza artículos en las respuestas para resolver más rápido los casos repetitivos.
