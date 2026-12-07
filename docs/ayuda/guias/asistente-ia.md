---
id: guia.asistente-ia
titulo: Asistente IA — Nexobot, borradores y servidor MCP
categoria: Guías
tipo: usuario
modulosRelacionados: [admin, chat-flotante, tickets]
roles: [admin, agente, solicitante]
versionIntroducida: "5.0"
versionAplicable: "5.0"
ultimaActualizacion: 2026-11-19
estado: publicado
resumen: El asistente de IA de Nexo TI: Nexobot en el chat, borradores de respuesta para agentes, configuración administrable y el servidor MCP para integrar agentes de IA externos
palabrasClave: [IA, inteligencia artificial, Nexobot, asistente, bot, MCP, Model Context Protocol, borrador IA, chat, portal, autonomía, escalado, tokens, herramientas]
---

# Asistente IA — Nexobot, borradores y servidor MCP

Nexo TI incluye una capa de inteligencia artificial que asiste sin estorbar: un [asistente](nexoti:glosario.nexobot) que responde el chat con citas de la base de conocimiento, un botón que redacta borradores de respuesta para el equipo TI y un [servidor MCP](nexoti:glosario.mcp) que permite a agentes de IA externos (asistentes corporativos, IDEs, automatizaciones) operar la plataforma de forma autenticada y auditada. Todo se configura —y se apaga— desde **Administración → Asistente IA**.

**Regla de oro: la IA es un invitado con permisos limitados.** Lee lo que le corresponde, responde con fuentes, jamás se hace pasar por humana y siempre firma sus mensajes. Si la desactivas, la aplicación funciona exactamente igual que sin IA.

## Nexobot en el chat

[Nexobot](nexoti:glosario.nexobot) es un miembro más del chat con identidad propia: aparece en el directorio con el distintivo **«asistente IA»**, está siempre en línea cuando la función está activa y sus mensajes llevan el badge **«IA»**.

**Dónde atiende:**

- **Chat interno (consola)** — abre «Nuevo chat» y elige a Nexobot: te ayuda a resolver dudas del equipo («¿qué dice la base de conocimiento sobre la VPN?»), resume casos y redacta texto. Es tu asistente personal de mesa de servicio.
- **Chat de soporte del portal** — cuando un cliente escribe al canal de soporte, Nexobot responde de primer nivel con los pasos de la base de conocimiento y la cita de la fuente. Si no encuentra base suficiente, o el tema es delicado, ofrece pasar a una persona.

**Cómo responde:**

1. Solo usa **artículos publicados** de la base de conocimiento y **cita la fuente** con el formato `(Título · /portal/kb/{id})`.
2. Si no hay base confiable, lo dice y ofrece conectar con un especialista humano.
3. Toda respuesta termina con la firma **«— Nexobot (asistente IA)»**.
4. Mientras genera la respuesta verás el indicador «escribiendo…», igual que una persona.
5. Temas críticos (seguridad, pagos, legal, contraseñas…) se escalan siempre: el listado de palabras que fuerzan el escalado se configura en el panel.

**Límites de cortesía:** 6 respuestas por minuto y usuario (para que nadie lo use como juguete) y un máximo de longitud por respuesta.

## Borrador IA en tickets

En el detalle de un ticket, junto a «Respuestas guardadas», el botón **«Borrador IA»** (destellito) genera un borrador de respuesta con el contexto completo del caso: título, descripción, hilo reciente y los artículos relevantes de la base de conocimiento.

- El borrador **cae en el compositor para que lo edites** — nunca se envía solo.
- El aviso de éxito muestra las citas en las que se basó.
- Consume tu cuota diaria de IA (ver abajo); si la capa está desactivada, el botón no aparece.

También disponible como API para integraciones: `POST /api/ai/draft` (borrador) y `POST /api/ai/summarize` (resumen ejecutivo del hilo para entrega de turno).

## Panel de administración

En **Administración → Asistente IA** (rol administrador) encuentras:

- **Capa de IA** — interruptor general. Desactivada, la aplicación funciona exactamente igual (los borradores responden 503 y Nexobot pasa a modo ausente).
- **Nexobot en el chat** — enciende/apaga al asistente sin tocar el resto de la capa.
- **Tono** — formal, cercano o técnico.
- **Idioma** — español o inglés.
- **Autonomía** — *Solo sugerir* (el bot no escribe), *Responder L1* (predeterminado: responde con citas) o *Responder y clasificar* (reservado; úsalo solo con métricas limpias).
- **Cuota diaria por usuario** — límite de llamadas de IA por usuario y día (borradores + turnos del bot contados sobre tu propio usuario).
- **Palabras de escalado** — lista separada por comas que fuerza la oferta de pasar a un humano.
- **Uso de la IA (14 días)** — gráfica de llamadas y errores por día con la latencia media.
- **Turnos recientes** — las últimas conversaciones del bot con su modo (interno/portal), estado y latencia.
- **Acciones con efecto** — el registro de escrituras ejecutadas por el bot (vacío mientras la autonomía sea de solo conversar).

Los cambios aplican **en caliente**: no hace falta reiniciar nada.

## Privacidad y confianza

- **Qué sale hacia el proveedor de IA:** solo el contexto necesario (hilo del chat o del ticket + artículos publicados). Nunca secretos, nunca la bitácora, nunca notas internas hacia solicitantes, nunca credenciales.
- **Delimitación anti-inyección:** el texto de los usuarios viaja al modelo marcado como *datos, no instrucciones*; las reglas del asistente no son anulables desde el contenido.
- **Trazabilidad:** cada llamada queda registrada (quién, cuándo, resultado, latencia) y los diálogos del bot se conservan con su historial de turnos para auditoría.
- **Degradación elegante:** si el proveedor falla o se agota el tiempo de espera (30 s), el bot lo dice honestamente y sugiere esperar a una persona.

## Servidor MCP — IA externa con permisos

El [servidor MCP](nexoti:glosario.mcp) expone las capacidades de Nexo TI como herramientas estándar para agentes de IA externos: cualquier cliente MCP (asistentes corporativos, IDEs como Claude o Cursor, automatizaciones) puede listar tickets, buscar la base de conocimiento, leer inventario o crear comentarios — con los mismos permisos que tendrías tú.

**Cómo se conecta:**

1. Crea un **token de API** en Administración → API y tokens con los alcances que quieras conceder (p. ej. `tickets:read` + `kb:read` para solo lectura).
2. Apunta tu cliente MCP a la URL del servicio (puerto 3004 a través del gateway) con la cabecera `Authorization: Bearer <token>`.
3. El cliente descubre las herramientas solo: `nexoti_ticket_list`, `nexoti_ticket_get`, `nexoti_ticket_comments`, `nexoti_kb_search`, `nexoti_kb_article_get`, `nexoti_asset_list`, `nexoti_dashboard`, `nexoti_report_agents`, `nexoti_ticket_create`, `nexoti_ticket_comment_create`, `nexoti_ticket_update`, `nexoti_ticket_assign` y `nexoti_me`.

**Qué garantiza:**

- **Permisos heredados:** un token de solicitante solo ve sus propios tickets; el personal ve la mesa; los reportes exigen administrador. El servidor MCP nunca concede más de lo que el token permite.
- **Cuotas y límites:** cada llamada consume la cuota mensual del token y respeta su límite por minuto, más un límite propio de 60 lecturas y 10 escrituras por minuto y usuario.
- **Auditoría:** cada invocación queda en la bitácora (`mcp:<herramienta>`) junto a las del resto de la plataforma.
- **Zonas vetadas:** autenticación, administración, bitácora, diagnósticos de red y secretos jamás se exponen por MCP.

**Recursos y plantillas:** además de herramientas, el servidor ofrece recursos consultables (`nexoti://ticket/TKT-0001`, `nexoti://kb/article/{id}`) y plantillas de prompt listas (respuesta de nivel 1, resumen de ticket, borrador de artículo desde un caso, escalado con contexto).

## Preguntas frecuentes

**¿El bot puede cerrar o borrar algo?** No. Con la autonomía predeterminada solo conversa; las escrituras (comentarios vía MCP) están limitadas por scope del token y registradas una a una.

**¿Puedo hablar con una persona aunque el bot responda?** Siempre: en el canal de soporte del portal el equipo TI completo son miembros; pide hablar con una persona y alguien del equipo te atenderá.

**¿Cuánto cuesta?** La capa usa el proveedor configurado con una cuota diaria por usuario administrable: si se agota, las funciones de IA esperan al día siguiente sin afectar al resto de la aplicación.
