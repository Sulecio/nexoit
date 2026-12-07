---
id: modulo.acceso
titulo: Ingreso y recuperación
categoria: Acceso
tipo: usuario
modulosRelacionados: [portal, admin, preferencias]
roles: [admin, agente, solicitante, portal]
versionIntroducida: "2.0"
versionAplicable: "4.5.1"
ultimaActualizacion: 2026-11-18
estado: publicado
resumen: Autenticación de la plataforma con login dual, registro con captcha y recuperación de contraseña
palabrasClave: [login, ingreso, contraseña, recuperación, registro, verificación]
---

# Ingreso y recuperación

## Qué es este módulo

Es la puerta de autenticación de Nexo TI. La pantalla de login es **split-screen** con panel de marca y un **campo único** «Usuario o correo» que el backend resuelve como username o email. Alrededor viven el registro del portal con [captcha](nexoti:glosario.captcha), la **recuperación de contraseña** con doble vía honesta, el **restablecimiento con token** y el **cambio de contraseña** voluntario o forzado.

La identidad visual del login (marca, [credenciales demo](nexoti:glosario.credenciales-demo)) viene de `/api/settings` con fallback seguro.

## Qué puedes hacer aquí

### Para administradores, agentes y solicitantes

- Iniciar sesión con el **login de campo único**: pantalla split-screen con panel de marca; el backend acepta username o correo como identificador.
- Ver la **marca dinámica y las credenciales demo**: el login toma identidad de `/api/settings` con fallback seguro; las credenciales demo se autocompletan al clic y se ocultan si `show_demo_credentials` es false.
- Recuperar el acceso con **¿Olvidaste tu contraseña?**: diálogo reutilizable del login y del portal con doble vía honesta — enlace por correo si hay SMTP (1 h de vigencia) o aviso a los administradores si no lo hay.
- Restablecer con token en la **pantalla pública del enlace** `?reset=<token>`, con requisitos visibles de la nueva clave; también cubre el flujo manual tras un cambio administrativo.
- Cambiar la contraseña **voluntariamente** desde el menú de cuenta o **de forma forzada** cuando la sesión trae `mustChangePassword` (modo bloqueante); al completar, la sesión se relee.

### Para clientes del portal

- **Auto-registrarse** con captcha aritmético firmado (HMAC + nonce), honeypot y rate-limit deslizante por IP.
- **Verificar el correo** con el token del enlace recibido (`?verify=`), con aviso integrado y limpieza del parámetro de la URL.

## Cómo usarlo

1. Abre la plataforma: si hay sesión activa entras directo; si no, verás el login.
2. Teclea tu **usuario o correo** y tu contraseña (las credenciales demo, si están visibles, se autocompletan al clic).
3. ¿Olvidaste la clave? Pulsa **¿Olvidaste tu contraseña?**: recibirás un enlace de 1 hora si hay SMTP, o los administradores serán avisados para el cambio manual.
4. El enlace te lleva a la pantalla de restablecimiento: escribe la nueva clave cumpliendo los requisitos visibles y continúa.
5. Si el administrador forzó el cambio, el diálogo bloqueante te pedirá la clave nueva al entrar; después la sesión se actualiza sola.

## Opciones y herramientas

| Opción | Qué hace | Dónde |
| --- | --- | --- |
| Campo único | Username o correo como identificador | Pantalla de login |
| Credenciales demo | Autocompletado al clic; ocultables por ajuste | Panel del login |
| Registro del portal | Alta de cuenta con captcha, honeypot y rate-limit | Diálogo de sesión del portal |
| ¿Olvidaste tu contraseña? | Enlace por correo (1 h) o aviso a administradores | Enlace bajo el formulario |
| Restablecimiento `?reset=` | Nueva clave con requisitos visibles | Pantalla pública del enlace |
| Cambio de contraseña | Voluntario (menú de cuenta) o forzado (`mustChangePassword`) | Diálogo de cambio |
| Verificación `?verify=` | Confirma la cuenta del portal y limpia la URL | Enlace de correo |

## Conceptos clave

- **[Captcha](nexoti:glosario.captcha)** — captcha aritmético firmado (HMAC + nonce) con honeypot y rate-limit por IP.
- **[Credenciales demo](nexoti:glosario.credenciales-demo)** — accesos de prueba autocompletables que el administrador puede ocultar.

## Relación con otros módulos

- [Portal del cliente](nexoti:modulo.portal) — las cuentas de cliente comparten registro, verificación y recuperación.
- [Administración](nexoti:modulo.admin) — la marca del login, los toggles operativos y los usuarios se gestionan allí.
- [Preferencias de usuario](nexoti:modulo.preferencias) — el menú de cuenta desde donde cambias tu contraseña a voluntad.
