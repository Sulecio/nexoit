---
id: modulo.atajos
titulo: Atajos de teclado
categoria: Productividad
tipo: usuario
modulosRelacionados: [tickets, dashboard]
roles: [admin, agente, solicitante]
versionIntroducida: "4.5.0"
versionAplicable: "4.5.1"
ultimaActualizacion: 2026-11-18
estado: publicado
resumen: Capa de aceleradores de teclado de la consola con hoja de consulta y navegación g+tecla
palabrasClave: [atajos, teclado, accesibilidad, g+tecla, hoja de atajos, productividad]
---

# Atajos de teclado

## Qué es este módulo

Los Atajos son la **capa de aceleradores de teclado** de la consola. Tres piezas: la **hoja de consulta** que se abre con `?`, la **navegación `g`+tecla** para saltar entre módulos con una secuencia de dos teclas, y los **atajos propios de la vista activa** (en tickets: `j`/`k`, `o`, `n`, `r`, `1-5`, `f`, `Esc`).

Está diseñada para no estorbar: nunca actúa mientras escribes en un campo ni secuestra los atajos del navegador, y siempre existe la vía con ratón.

## Qué puedes hacer aquí

### Para administradores, agentes y solicitantes

- Consultar la **hoja de atajos con `?`**: diálogo con tres secciones — general, navegación `g`+tecla y los atajos de la vista **activa** congelados al abrirse; también se abre con el botón del sidebar.
- Navegar con la **secuencia `g`+tecla** (ventana de 800 ms): `g d` Panel, `g t` Mesa de servicio, `g c` Chat, `g e` Incidencias, `g p` Proyectos, `g a` Activos, `g i` Infraestructura, `g s` Proveedores, `g k` Base de conocimiento, `g o` Organizaciones y `g r` Reportes.
- Confiar en el **blanqueo seguro**: los atajos no actúan cuando el foco está en input/textarea/select/contenteditable (salvo `Esc`) ni con modificadores ctrl/meta/alt.
- Contar con el **respeto a la matriz de permisos**: la navegación por teclado valida VIEW_ROLES; si tu rol no puede ver la vista destino, la pulsación se ignora en silencio.

### Para administradores y agentes

- Usar los **atajos de la vista activa**: cada vista registra los suyos (en tickets: `j`/`k` filas, `o`/`Enter` abrir, `n` nuevo, `r` responder, `1-5` estados, `f` [modo focus](nexoti:glosario.modo-focus), `Esc` cerrar); solo la vista montada los atiende.

## Cómo usarlo

1. Pulsa `?` en cualquier parte de la consola (o el botón **Atajos** del sidebar) para ver la hoja completa.
2. Salta de módulo con la secuencia `g` + la tecla del módulo (p. ej. `g t` para la mesa de servicio); tienes 800 ms entre tecla y tecla.
3. Dentro de tickets, recorre la cola sin ratón: `j`/`k` para moverte, `o` para abrir, `r` para responder, `1-5` para cambiar estado y `f` para el modo focus.
4. Escribe tranquilo: mientras el foco esté en un campo de texto, ningún atajo interfiere.

## Opciones y herramientas

| Opción | Qué hace | Dónde |
| --- | --- | --- |
| Hoja `?` | Consulta de generales, navegación y vista activa | Tecla `?` o botón del sidebar |
| `g`+tecla | Salta al módulo (ventana de 800 ms) | Consola, fuera de campos |
| Atajos de vista | Operaciones de la vista montada (p. ej. tickets) | Vista activa |
| Blanqueo en campos | Ignora atajos en inputs/textarea/select/contenteditable | Automático |
| Modificadores | Ctrl/Meta/Alt+tecla nunca se interceptan | Automático |
| Matriz VIEW_ROLES | Ignora en silencio vistas vedadas al rol | Automático |

## Conceptos clave

- **[Modo focus](nexoti:glosario.modo-focus)** — el atajo `f` de la mesa de servicio activa la barra de trabajo en serie.

## Relación con otros módulos

- [Mesa de servicio](nexoti:modulo.tickets) — la vista con más atajos propios (`j`/`k`, `o`, `n`, `r`, `1-5`, `f`).
- [Panel](nexoti:modulo.dashboard) — destino del salto más común (`g d`).
