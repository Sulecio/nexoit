---
id: modulo.chat
titulo: Chat interno
categoria: Operación
tipo: usuario
modulosRelacionados: [chat-flotante, portal, tickets]
roles: [admin, agente]
versionIntroducida: "3.0"
versionAplicable: "4.5.1"
ultimaActualizacion: 2026-11-18
estado: publicado
resumen: Mensajería interna del equipo TI en tiempo real con canales directos, de equipo y de soporte
palabrasClave: [chat, mensajería, canales, tiempo real, socket, adjuntos]
---

# Chat interno

## Qué es este módulo

El Chat interno es la mensajería en tiempo real del personal de TI, servida por un mini-servicio socket.io propio. Convive con la [mesa de servicio](nexoti:modulo.tickets) como canal rápido de coordinación: hay **canales directos** (1 a 1), **de equipo** (varios miembros) y **de soporte** (`support:`), que se crean desde el widget del [portal del cliente](nexoti:modulo.portal) para que el personal atienda a los solicitantes sin salir de la consola.

El hilo funciona en vivo con presencia en línea, envío optimista y reconexión manual si el gateway cae.

## Qué puedes hacer aquí

### Para administradores y agentes

- Ver la **lista de canales en vivo**: icono por tipo (directo, equipo, soporte), preview del último mensaje, tiempo relativo y badge de no leídos, ordenada por actividad y refrescada con el evento `message:new`.
- Iniciar un **chat directo** desde el directorio (`/api/chat/users`) o crear un **canal de equipo** con nombre y selección múltiple de miembros, desde el diálogo «Nuevo chat».
- Conversar en el **hilo en tiempo real** con el motor compartido del chat: socket en vivo, presencia en línea, envío optimista y reconexión manual si el gateway cae.
- Adjuntar archivos con **[staging de adjuntos](nexoti:glosario.staging-adjuntos)**: allowlist de extensiones, máximo 10 MB y 5 archivos por mensaje; suben a staging con 24 h de vigencia y, si el envío falla, el texto y las chips se restauran.
- Consultar el **directorio y la presencia**: usuarios con estado en línea (punto verde) y chips de avatar con tooltip en los canales de equipo.
- Atender los **[canales de soporte](nexoti:glosario.canal-soporte)** del portal: canales `support:` creados por el widget del cliente para atender a los solicitantes desde la consola.
- Seguir el **badge de no leídos en la navegación**: el ítem Chat del sidebar muestra el número de mensajes sin leer, sincronizado con las notificaciones del socket.

## Cómo usarlo

1. Entra a **Chat** (o `g c`) y elige un canal de la lista; los no leídos aparecen con badge.
2. Para empezar algo nuevo, pulsa **Nuevo chat**: selecciona una persona del directorio para un canal directo, o nombra un equipo y elige sus miembros.
3. Escribe y envía; los mensajes aparecen al instante y, si te desconectas, el propio hilo ofrece reconectar.
4. Adjunta archivos con el clip: se suben a staging y se envían con el mensaje (máximo 5 por mensaje, 10 MB cada uno).
5. Si llegan mensajes de un cliente por el widget del portal, verás el canal con prefijo «Soporte · nombre».

## Opciones y herramientas

| Opción | Qué hace | Dónde |
| --- | --- | --- |
| Lista de canales | Canales por actividad con preview y no leídos | Columna izquierda |
| Nuevo chat | Chat directo o canal de equipo | Botón «Nuevo chat» |
| Hilo en vivo | Mensajes en tiempo real con presencia | Panel del canal |
| Adjuntos | Subida a staging con allowlist y límites | Clip del compositor |
| Directorio | Usuarios con estado en línea | Diálogo de nuevo chat |
| Reconexión manual | Reintenta el socket si el gateway cayó | Aviso del hilo |
| Badge del sidebar | Contador de no leídos | Ítem Chat de la navegación |

## Preguntas rápidas

- **¿El solicitante usa este chat?** — No: el chat interno es del personal TI. Los clientes escriben desde el widget del [portal](nexoti:modulo.portal), que crea un canal de soporte que atiendes desde aquí.
- **¿Qué pasa si se cae el gateway?** — El hilo lo detecta y ofrece reconexión manual; si un envío falla, el texto y los adjuntos listos se restauran (el staging sigue válido 24 h).
- **¿Cómo sé quién está en línea?** — El directorio marca con punto verde a los usuarios conectados, y los canales de equipo muestran chips de avatar con tooltip.

## Conceptos clave

- **[Staging de adjuntos](nexoti:glosario.staging-adjuntos)** — subida previa con 24 h de vigencia que restaura texto y archivos si el envío falla.
- **[Canal de soporte](nexoti:glosario.canal-soporte)** — canal `support:` creado desde el portal para atender a un cliente concreto.
- **[Presencia y colisión](nexoti:glosario.presencia-colision)** — quién está en línea y quién está viendo lo mismo que tú.

## Relación con otros módulos

- [Chat flotante](nexoti:modulo.chat-flotante) — el mismo motor de hilo en un widget persistente que sobrevive los cambios de módulo.
- [Portal del cliente](nexoti:modulo.portal) — el widget de soporte del portal origina los canales `support:`.
- [Mesa de servicio](nexoti:modulo.tickets) — cuando la conversación requiere trazabilidad formal, el asunto pasa a un ticket.
