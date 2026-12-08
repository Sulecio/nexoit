---
id: guia.primeros-pasos
titulo: Primeros pasos en Nexo TI
categoria: Guías
tipo: usuario
modulosRelacionados: [acceso, dashboard, tickets, portal, preferencias, atajos]
roles: [admin, agente, solicitante]
versionIntroducida: "4.5.1"
versionAplicable: "5.1.5"
ultimaActualizacion: 2026-12-07
estado: publicado
resumen: Tu primera hora en Nexo TI, desde el ingreso hasta tu primer ticket y la ayuda
palabrasClave: [primeros pasos, inicio, onboarding, primer ticket, ayuda, atajos, demo, auto-arranque, primer inicio de sesión]
---

# Primeros pasos en Nexo TI

## Ingresa a la plataforma

1. Abre la URL de tu instancia de Nexo TI. Si no tienes sesión activa verás la pantalla de ingreso: split-screen con el panel de marca a un lado y el formulario al otro.
2. Escribe tu **usuario o correo** — el campo único acepta ambos — y tu contraseña. Si tu instalación muestra credenciales demo, un clic las autocompleta (el administrador puede ocultarlas).
3. ¿Primera vez como cliente? Usa el diálogo de sesión del **[portal del cliente](nexoti:modulo.portal)** para registrarte (con captcha) o entra con el enlace que te haya llegado por correo.
4. ¿Olvidaste la clave? Pulsa **¿Olvidaste tu contraseña?**: recibirás un enlace de 1 hora si hay SMTP configurado, o los administradores serán avisados para ayudarte.

Según tu rol entrarás a un sitio distinto: administradores y agentes a la **consola**; clientes (solicitantes) al **portal**.

**¿Instancia de demostración? Nada que preparar:** con la base de datos vacía, el primer inicio de sesión siembra automáticamente el [dataset de demostración](nexoti:glosario.auto-arranque-demo) (v5.1.3) — no existen pasos manuales de re-siembra. La siembra es idempotente y está protegida contra llamadas concurrentes (varios ingresos simultáneos no duplican datos), y está confinada a las instancias de demostración y desarrollo: nunca toca una base de datos con datos reales.

## Entiende la consola

Si eres admin o agente, la consola te recibe con:

- **Barra lateral** con los módulos agrupados en Operación, Recursos, Gestión y Sistema — filtrada según tu rol (un agente no ve Reportes ni Administración).
- **[Panel](nexoti:modulo.dashboard)** como pantalla de inicio: 13 widgets personalizables (arrástralos, ocúltalos, reordénalos) con KPIs, gráficos, carga por agente, SLA, CSAT, incidencias y vencimientos.
- **Topbar** con la búsqueda y tu menú de cuenta (cambio de contraseña, [preferencias](nexoti:modulo.preferencias), cerrar sesión).

Explora con calma el Panel: es el termómetro del departamento. Después, la [Mesa de servicio](nexoti:modulo.tickets) será tu hogar diario.

## Crea tu primer ticket

**Desde la consola (agente o admin):**

1. Entra a **Mesa de servicio** y pulsa **Nuevo ticket** (o `n`).
2. Elige el **tema de ayuda**: sugiere prioridad, departamento, SLA y los campos adicionales del formulario.
3. Marca urgencia e impacto: la **matriz de prioridad** sugiere la prioridad (puedes ajustarla a mano).
4. Completa solicitante, activo vinculado si aplica, y la descripción. Guarda.

**Desde el portal (cliente):**

1. Entra al **[portal](nexoti:modulo.portal)** y pulsa **Abrir ticket**.
2. Selecciona el tema de ayuda y completa los campos; con cuenta, tus datos van precargados (y puedes adjuntar hasta 5 archivos).
3. Al enviar verás la pantalla de éxito con el **código del ticket** — cópialo. El correo de confirmación trae además un **enlace privado** de acceso directo.
4. Sigue el avance en **Mis tickets** y responde desde el detalle cuando el agente te escriba.

## Dónde está la ayuda

Nexo TI tiene ayuda en **tres niveles**, todos a mano:

1. **Centro de ayuda (nivel 1)** — la vista de ayuda de la consola: buscador, documentos por módulo y categoría, glosario y novedades. Ábrela desde la navegación.
2. **Ayuda contextual (nivel 2)** — desde cualquier vista, la ayuda «Estás en…» resume qué puedes hacer allí según tu rol, con los conceptos clave y el enlace al documento completo del módulo.
3. **Términos (nivel 3)** — las palabras subrayadas en la documentación (como [SLA](nexoti:glosario.sla) o [CSAT](nexoti:glosario.csat)) abren una definición rápida con «ver más».

## Acelera con atajos básicos

- `?` abre la **hoja de atajos** con todo lo disponible en la vista actual.
- `g` + tecla salta de módulo: `g d` Panel, `g t` Mesa de servicio, `g p` Proyectos…
- En la cola de tickets: `j`/`k` para recorrer filas, `o` para abrir, `r` para responder, `f` para el [modo focus](nexoti:glosario.modo-focus).
- Tranquilidad: mientras escribas en un campo, ningún atajo interfiere. Ver [Atajos de teclado](nexoti:modulo.atajos).

## Personaliza tus preferencias

Abre tu menú de cuenta → **[Preferencias](nexoti:modulo.preferencias)** y configura:

- Tu **firma** (hasta 500 caracteres) que se inserta sola en tus respuestas.
- Qué **notificaciones** quieres: asignaciones, comentarios, escalados de SLA y el resumen diario.
- El **idioma** de tus correos (Español / English).

## Siguientes pasos

- Profundiza en tu módulo principal: [Mesa de servicio](nexoti:modulo.tickets) o [Portal del cliente](nexoti:modulo.portal).
- Entiende quién ve qué con la guía [Roles y permisos](nexoti:guia.roles-y-permisos).
- Ponte al día con [Novedades y ruta del producto](nexoti:guia.novedades).
