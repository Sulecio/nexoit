---
id: modulo.preferencias
titulo: Preferencias de usuario
categoria: Productividad
tipo: usuario
modulosRelacionados: [tickets, acceso]
roles: [admin, agente, solicitante]
versionIntroducida: "4.5.0"
versionAplicable: "4.7.0"
ultimaActualizacion: 2026-11-18
estado: publicado
resumen: Diálogo del menú de usuario con firma insertable, notificaciones granulares, idioma de correos y seguridad de la cuenta
palabrasClave: [preferencias, firma, notificaciones, idioma, doble factor, privacidad, usuario]
---

# Preferencias de usuario

## Qué es este módulo

Preferencias es el diálogo del menú de usuario (arriba a la derecha) disponible para **cualquier usuario autenticado**. Agrupa cuatro decisiones personales: la **[firma insertable](nexoti:glosario.firma-usuario)** de tus respuestas, la **granularidad de notificaciones** por evento, el **idioma de los correos** y la **seguridad y privacidad de tu cuenta** (doble factor y datos personales). Es preferencia, no dato crítico: cerrar sin guardar descarta los cambios sin drama — con dos excepciones en la sección de seguridad, que se aplican al momento.

Las notificaciones se filtran por estas preferencias sin cambiar el resto del comportamiento de la plataforma, y el idioma elegido aplica a los correos que el sistema te envía.

## Qué puedes hacer aquí

### Para administradores, agentes y solicitantes

- Definir tu **firma insertable**: texto de hasta 500 caracteres que se inserta automáticamente al enfocar el compositor de respuestas de tickets.
- Ajustar las **notificaciones granulares** con interruptores por evento: asignación de tickets, comentarios, escalamientos de SLA y resumen diario por correo, además del uso de la firma.
- Elegir el **idioma de los correos** (Español / English) para las notificaciones y ver tu zona horaria.
- **Proteger tu cuenta con [doble factor](nexoti:glosario.doble-factor)**: gestión de la verificación en dos pasos con QR y [códigos de respaldo](nexoti:glosario.codigo-respaldo), aplicada al momento (no usa «Guardar»).
- **Descargar tus datos** en una exportación JSON y **eliminar tu cuenta** con anonimización, en la misma sección de seguridad.
- **Guardar o descartar**: al abrir, el diálogo carga tus preferencias actuales; guardar hace `PUT` y cierra con toast, y cerrar sin guardar descarta los cambios.

## Cómo usarlo

1. Pulsa tu avatar (menú de cuenta) y elige **Preferencias**.
2. Escribe tu **firma** — piensa en «Saludos, Carlos · Mesa de servicio» — y activa o no su uso; se insertará una sola vez por ticket y sesión al enfocar el compositor.
3. Enciende solo las **notificaciones** que quieras recibir: asignaciones, comentarios, escalados de SLA y el resumen diario.
4. Selecciona el **idioma** de tus correos (Español / English) y verifica tu zona horaria, mostrada como referencia.
5. En **Seguridad y privacidad**, gestiona la **verificación en dos pasos** (botón «Gestionar»: activar con QR, desactivar con contraseña), descarga tus datos o elimina tu cuenta — estas acciones no esperan a «Guardar».
6. Pulsa **Guardar** para persistir (verás el toast de confirmación); si cierras sin guardar, nada cambia.

## Opciones y herramientas

| Opción | Qué hace | Dónde |
| --- | --- | --- |
| Firma | Texto de hasta 500 caracteres insertable en respuestas | Sección Firma |
| Usar firma | Activa o desactiva la inserción automática | Interruptor de firma |
| Notificaciones | Asignaciones, comentarios, escalados y resumen diario | Sección Notificaciones |
| Idioma de correos | Español o English para las notificaciones | Sección Idioma |
| Zona horaria | Solo lectura, informativa | Sección Idioma |
| Verificación en dos pasos | Activa o desactiva el [doble factor](nexoti:glosario.doble-factor) con QR y respaldos | Seguridad y privacidad → Gestionar |
| Descargar mis datos | Exportación JSON de tus datos personales (RGPD) | Seguridad y privacidad |
| Eliminar mi cuenta | Anonimiza la cuenta y borra tus datos; los tickets se conservan | Seguridad y privacidad |
| Guardar / descartar | PUT con toast o cierre sin persistir | Botones del diálogo |

## Notas de uso

- Las preferencias se guardan en tu **perfil de usuario** (no en el navegador): te siguen en cualquier dispositivo desde el que inicies sesión.
- La firma solo se inserta **una vez por ticket y sesión**: si la borras a mano, no vuelve a aparecer en ese ticket hasta que recargues.
- La sección **Seguridad y privacidad** se aplica al momento, sin pasar por «Guardar»: el doble factor se gestiona en su propio diálogo y la descarga/eliminación de datos son acciones inmediatas. El paso completo, con los códigos de respaldo y qué hacer si pierdes el teléfono, en la guía de [Seguridad avanzada](nexoti:guia.seguridad-avanzada).

## Conceptos clave

- **[Firma del usuario](nexoti:glosario.firma-usuario)** — texto personal insertado una vez por ticket y sesión en el compositor.
- **[Doble factor (2FA)](nexoti:glosario.doble-factor)** — código de tu app de autenticación como segundo paso del login.
- **[Código de respaldo](nexoti:glosario.codigo-respaldo)** — clave de un solo uso para entrar sin tu app.

## Relación con otros módulos

- [Mesa de servicio](nexoti:modulo.tickets) — la firma y los avisos configuran tu experiencia al responder tickets.
- [Ingreso y recuperación](nexoti:modulo.acceso) — el mismo menú de cuenta concentra el cambio de contraseña.
