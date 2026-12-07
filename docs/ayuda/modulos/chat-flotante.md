---
id: modulo.chat-flotante
titulo: Chat flotante
categoria: Productividad
tipo: usuario
modulosRelacionados: [chat, portal]
roles: [admin, agente]
versionIntroducida: "4.0"
versionAplicable: "4.5.1"
ultimaActualizacion: 2026-11-18
estado: publicado
resumen: Widget de chat persistente del personal TI, arrastrable y con notificaciones de escritorio
palabrasClave: [chat flotante, widget, persistente, arrastrable, ding, notificaciones]
---

# Chat flotante

## Qué es este módulo

El Chat flotante es el **widget de chat persistente del personal TI**: está montado fuera del switch de vistas, así que el canal abierto, el historial y las posiciones **sobreviven a los cambios de módulo**. La burbuja y el panel son **arrastrables** (con persistencia en el navegador) y te avisa de mensajes nuevos con un **ding** sintetizado y notificaciones de escritorio cuando la pestaña está en segundo plano.

Añade un extra de contexto: la cabecera muestra el módulo activo de la consola y puedes prefijar tus envíos con él.

## Qué puedes hacer aquí

### Para administradores y agentes

- Mantener la conversación con el **widget persistente y arrastrable**: canal abierto, historial y posiciones sobreviven al cambiar de módulo; burbuja y panel se arrastran y su posición persiste en el navegador.
- Seguir los **canales y no leídos** dentro del widget: badge refrescado por REST y por el evento de notificación del socket, más el pulso de la burbuja al llegar mensajes.
- Añadir el **[contexto del módulo activo](nexoti:glosario.contexto-modulo)**: la cabecera muestra el chip del módulo de la consola y el toggle «adjuntar contexto» prefija los envíos con `[Contexto: módulo]`.
- Recibir el **ding y notificaciones de escritorio**: sonido sintetizado (Web Audio, sin assets) y notificación del navegador con la pestaña en segundo plano; el permiso se pide con gesto explícito y hay anti-spam de 3 s.
- Usarlo en el móvil con el **modo móvil**: en pantallas <640 px el panel se ancla como hoja inferior casi completa respetando los márgenes seguros, y la burbuja sigue arrastrable.

## Cómo usarlo

1. Pulsa la **burbuja de chat** (esmeralda, con icono de mensaje) para abrir el panel; arrástrala donde te sea cómodo.
2. Elige un canal de la lista del widget; el badge de no leídos se actualiza solo.
3. Si estás viendo tickets y quieres que se sepa, activa **«adjuntar contexto»**: tus mensajes saldrán prefijados con el módulo activo.
4. La primera vez que quieras notificaciones de escritorio, concédelo desde el botón de la campana; el ding suena sin permisos.
5. Cambia de módulo cuando quieras: el chat sigue abierto y en su sitio.

## Opciones y herramientas

| Opción | Qué hace | Dónde |
| --- | --- | --- |
| Burbuja y panel arrastrables | Se reposicionan y la posición persiste | Arrastre del widget |
| Lista de canales | Canales con badge de no leídos | Panel del widget |
| Adjuntar contexto | Prefija los envíos con `[Contexto: módulo]` | Toggle de la cabecera |
| Ding | Sonido sintetizado al llegar mensajes | Widget (automático) |
| Notificaciones de escritorio | Aviso del navegador con la pestaña en segundo plano | Botón de la campana |
| Modo móvil | Hoja inferior casi completa en <640 px | Pantallas pequeñas |

## Notas de uso

- El widget está montado **fuera del switch de vistas**: por eso el canal, el historial y las posiciones no se pierden al navegar.
- El **ding** se sintetiza con Web Audio (no descarga archivos) y tiene anti-spam de 3 s; las notificaciones de escritorio solo llegan si otorgas el permiso con un gesto explícito y la pestaña está en segundo plano.
- En móvil (<640 px) el panel ocupa una hoja inferior casi completa respetando los márgenes seguros, y la burbuja sigue siendo arrastrable.

## Conceptos clave

- **[Staging de adjuntos](nexoti:glosario.staging-adjuntos)** — el motor de adjuntos compartido con el chat, con 24 h de vigencia.
- **[Contexto del módulo](nexoti:glosario.contexto-modulo)** — el prefijo `[Contexto: …]` que indica desde qué vista se escribe.

## Relación con otros módulos

- [Chat interno](nexoti:modulo.chat) — comparten el motor de hilo y los canales; el flotante es la capa persistente.
- [Portal del cliente](nexoti:modulo.portal) — los canales de soporte que nacen del widget del cliente también aparecen aquí.
