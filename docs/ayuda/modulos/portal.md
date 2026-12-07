---
id: modulo.portal
titulo: Portal del cliente
categoria: Portal
tipo: usuario
modulosRelacionados: [tickets, issues, kb, acceso, chat]
roles: [portal, solicitante]
versionIntroducida: "2.0"
versionAplicable: "4.5.1"
ultimaActualizacion: 2026-11-18
estado: publicado
resumen: Experiencia pública del cliente con cuentas, tickets, KB, página de estado y chat de soporte
palabrasClave: [portal, cliente, abrir ticket, mis tickets, enlace privado, estado]
---

# Portal del cliente

## Qué es este módulo

El [Portal del cliente](nexoti:glosario.portal-cliente) es la cara pública de Nexo TI: desde aquí los clientes **abren tickets**, siguen **sus tickets**, consultan por código o con [enlace privado](nexoti:glosario.enlace-privado), leen la **base de conocimiento**, revisan la **página de estado** y chatean con soporte. Funciona anónimo y con **cuentas de cliente** (registro con [captcha](nexoti:glosario.captcha)); la modalidad exacta la define el administrador.

El inicio es dual: para el visitante anónimo muestra el hero de marca y el resumen del estado del sistema; con sesión, saluda y resume sus tickets y actividad reciente.

## Qué puedes hacer aquí

### Para solicitantes y clientes del portal

**Abrir y seguir tickets**

- Navegar el **inicio dual**: anónimo ve hero de marca, tarjetas de acceso rápido, resumen del estado del sistema y artículos destacados; con sesión, saludo, resumen de sus tickets y actividad reciente.
- **Abrir un ticket** con el formulario de temas de ayuda públicos y campos dinámicos; los datos de contacto van precargados con sesión y la pantalla de éxito destaca el código con botón de copia.
- Adjuntar archivos: **hasta 3 adjuntos anónimo o 5 con cuenta**, 5 MB y allowlist de tipos; suben a `/api/portal/upload` y se enlazan al crear el ticket o al responder.
- Consultar **Mis tickets**: listado completo de la cuenta con búsqueda, chips de filtro por grupo de estado y tarjetas con última actividad; el clic abre el detalle.
- Responder desde el **detalle del cliente**: hilo público con respuesta inline (`POST /api/portal/reply`, que reabre el ticket si estaba resuelto) y adjuntos de la solicitud y de cada respuesta.
- Calificar el servicio con la **encuesta [CSAT](nexoti:glosario.csat)** en tickets resueltos/cerrados, con anti-redundancia: una vez respondida muestra el estado final y nunca se re-ofrece.
- Consultar **con código**: flujo anónimo con código + correo del solicitante; con sesión de cuenta basta el código.
- Entrar directo con el **enlace privado `?t=`**: el correo de confirmación trae un token que aterriza en el detalle del ticket sin cuenta y autoriza consulta y respuesta.

**Conocimiento y estado**

- Explorar el **centro de ayuda** del portal: categorías públicas y artículos publicados con búsqueda, filtro por categoría, destacados y lector Markdown con incremento de vistas.
- Seguir la **página de estado del sistema**: incidentes activos con servicios afectados y timeline expandible bajo demanda, más historial de resueltos; refresco por minuto.
- Chatear con el **widget de chat de soporte**: burbuja flotante que abre el canal «Soporte · {nombre}» con el mismo motor de hilo de la consola; los anónimos pueden abrir el diálogo de sesión.

**Cuentas y acceso**

- Crear **cuentas de cliente**: diálogo de sesión con login, registro con captcha aritmético y honeypot, y recuperación de acceso.
- **Verificar el correo**: si la URL trae `?verify=`, se confirma la cuenta contra `/api/auth/verify-email`, se avisa y se limpia el parámetro conservando el resto.
- Respetar las **modalidades de acceso** (`portal_access_mode`): en «solo autenticados», el visitante sin sesión ve una tarjeta que le invita a entrar o registrarse.
- Orientarse con la **barra superior**: navegación de 5 secciones, badge de estado del sistema, diálogo «Acerca de» corporativo y botón de volver a la consola (exclusivo del root).

## Cómo usarlo

**Como cliente con cuenta:**

1. Entra al portal (URL `/?portal=1` o el botón correspondiente) e inicia sesión en el diálogo de cuentas; si es tu primera vez, regístrate (captcha aritmético) y verifica tu correo con el enlace recibido.
2. Pulsa **Abrir ticket**, elige el tema de ayuda y completa los campos dinámicos; tus datos de contacto van precargados y puedes adjuntar hasta 5 archivos.
3. Copia el **código** de la pantalla de éxito: con él consultas desde cualquier dispositivo, y el correo de confirmación trae además tu enlace privado.
4. Sigue el avance en **Mis tickets** (búsqueda y chips de filtro por grupo de estado) y abre el detalle: responde inline cuando el agente te pregunte — si el ticket estaba resuelto, tu respuesta lo reabre.
5. Al quedar resuelto o cerrado, califica con la **encuesta CSAT**; una vez respondida, el sistema muestra el resultado final y no vuelve a ofrecerla.

**Como visitante anónimo (si la modalidad lo permite):**

1. Consulta la **página de estado** antes de reportar: si hay una incidencia activa que explica tu síntoma, ya tienes la respuesta.
2. Revisa el **centro de ayuda**: categorías y artículos publicados con búsqueda y lector Markdown.
3. Si necesitas reportar, usa **Abrir ticket** (hasta 3 adjuntos) y guarda el código; consulta después con **código + correo** o con el **enlace privado `?t=`** del correo de confirmación.
4. Para hablar con una persona, abre el **widget de chat de soporte**: se crea el canal «Soporte · {tu nombre}» que el personal TI atiende desde la consola.

**Detalles que conviene conocer:**

- En la modalidad «solo autenticados», el visitante sin sesión ve una tarjeta que le invita a entrar o registrarse.
- La **verificación de correo** (`?verify=`) confirma tu cuenta al abrir el enlace y limpia el parámetro conservando el resto de la URL.
- El badge de la barra superior refleja el **estado del sistema**; el botón de volver a la consola solo aparece para el root.

## Opciones y herramientas

| Opción | Qué hace | Dónde |
| --- | --- | --- |
| Inicio | Hero, accesos rápidos, estado y destacados (o resumen con sesión) | Sección Inicio |
| Abrir ticket | Formulario público con temas y campos dinámicos | Sección Abrir ticket |
| Adjuntos | 3 anónimo / 5 con cuenta, 5 MB, allowlist | Formularios del portal |
| Mis tickets | Listado de la cuenta con búsqueda y filtros | Sección Mis tickets |
| Detalle y respuesta | Hilo público con respuesta inline que reabre | Detalle del ticket |
| Encuesta CSAT | Calificación 1–5 con anti-redundancia | Tickets resueltos/cerrados |
| Consulta con código | Código + correo (anónimo) o solo código (con sesión) | Sección de consulta |
| Enlace privado `?t=` | Acceso directo al detalle sin cuenta | Correo de confirmación |
| Centro de ayuda | KB pública con búsqueda y lector | Sección Centro de ayuda |
| Página de estado | Incidentes activos, timeline e historial | Sección Estado |
| Chat de soporte | Burbuja flotante con canal «Soporte · nombre» | Widget flotante |
| Cuentas | Login, registro con captcha y recuperación | Diálogo de sesión |
| Barra superior | 5 secciones, badge de estado, Acerca de y volver (root) | Topbar del portal |

## Preguntas rápidas

- **¿Necesito cuenta para reportar?** — Depende de la modalidad que definió tu administrador: solo autenticados, autenticados y públicos (recomendada), o público total. La pantalla te lo indica.
- **¿Cuántos archivos puedo adjuntar?** — Hasta 3 como anónimo y 5 con cuenta, de 5 MB cada uno y solo tipos permitidos (imágenes y documentos comunes).
- **Perdí mi código, ¿qué hago?** — Con cuenta, tus tickets están siempre en **Mis tickets**; sin cuenta, busca el correo de confirmación y usa su enlace privado.
- **¿Y si la instalación no tiene correo saliente?** — El enlace privado se muestra en pantalla al crear el ticket, de modo que no pierdas el acceso de consulta y respuesta.
- **¿Puedo reabrir un ticket resuelto?** — Sí: responder un ticket resuelto lo reabre automáticamente.
- **¿Mis adjuntos los ve el agente?** — Sí: los adjuntos de la solicitud y de cada respuesta se ven tanto en el portal como en la consola del agente.
- **¿Quién puede volver a la consola desde el portal?** — Solo el root (administrador raíz), que previsualiza la experiencia del cliente para soportarla.

## Conceptos clave

- **[Portal del cliente](nexoti:glosario.portal-cliente)** — la experiencia pública con cuentas y modalidades de acceso configurables.
- **[CSAT](nexoti:glosario.csat)** — encuesta de satisfacción con anti-redundancia.
- **[Enlace privado](nexoti:glosario.enlace-privado)** — token que autoriza consulta y respuesta de un ticket sin cuenta.
- **[Captcha](nexoti:glosario.captcha)** — captcha aritmético firmado con honeypot que protege el registro.
- **[Página de estado](nexoti:glosario.pagina-estado)** — incidentes activos y su timeline, refrescados por minuto.

## Relación con otros módulos

- [Mesa de servicio](nexoti:modulo.tickets) — cada ticket del portal entra a la cola con su solicitante, adjuntos y canal de origen.
- [Incidencias](nexoti:modulo.issues) — la página de estado publica las incidencias y su historial.
- [Base de conocimiento](nexoti:modulo.kb) — categorías y artículos publicados alimentan el centro de ayuda del portal.
- [Ingreso y recuperación](nexoti:modulo.acceso) — login, registro, verificación y recuperación del portal.
- [Chat interno](nexoti:modulo.chat) — el widget abre canales de soporte que el personal TI atiende desde la consola.
