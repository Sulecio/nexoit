---
id: guia.seguridad-avanzada
titulo: Seguridad avanzada: doble factor, SSO y privacidad
categoria: Guías
tipo: usuario
modulosRelacionados: [preferencias, admin, acceso]
roles: [admin, agente, solicitante]
versionIntroducida: "4.7.0"
versionAplicable: "5.1.5"
ultimaActualizacion: 2026-12-07
estado: publicado
resumen: Doble factor (incluida la política obligatoria y el rescate administrativo), SSO con PKCE y mapeo de roles, tus derechos de privacidad y la robustez anti-CSRF cuando hay un proxy delante
palabrasClave: [seguridad, doble factor, TOTP, respaldos, SSO, privacidad, eliminar cuenta, obligatorio, periodo de gracia, rescate, PKCE, mapeo de roles, anti-CSRF, Sec-Fetch-Site, ORIGENES_PERMITIDOS, proxy]
---

# Seguridad avanzada: doble factor, SSO y privacidad

La seguridad de Nexo TI se apoya en tres piezas que viven en dos lugares: el [doble factor](nexoti:glosario.doble-factor) y el control de tus datos personales están en tus [Preferencias](nexoti:modulo.preferencias) (sección **Seguridad y privacidad**), mientras que el [SSO](nexoti:glosario.sso), la política de doble factor (que desde v4.8 puede ser **obligatoria**) y el rescate administrativo los configura el administrador en **[Administración](nexoti:modulo.admin) → Seguridad**. Esta guía recorre las tres: cómo activarlas, qué cambian en tu día a día y qué hacer cuando algo sale mal — perder el teléfono, por ejemplo — y, desde v5.1, también la pieza invisible que revisa cada petición: la [validación anti-CSRF](nexoti:glosario.sec-fetch-site) cuando la plataforma vive detrás de un proxy.

## Doble factor (2FA)

El [doble factor](nexoti:glosario.doble-factor) añade una capa a tu ingreso: además de la contraseña, un código de 6 dígitos que solo tu app de autenticación genera en ese momento ([TOTP](nexoti:glosario.totp)). Aunque alguien consiga tu contraseña, sin tu teléfono no entra.

### Cómo activarlo

1. Pulsa tu avatar (menú de cuenta) → **Preferencias** → sección **Seguridad y privacidad**.
2. En **Verificación en dos pasos (2FA)**, pulsa **Gestionar**.
3. Escanea el **código QR** con tu app de autenticación (Google Authenticator, Authy, 1Password…). Si prefieres configurar a mano, copia el **secreto** que se muestra bajo el QR.
4. Escribe el **código de verificación** de 6 dígitos que genere tu app y confirma.
5. Aparecerán tus [códigos de respaldo](nexoti:glosario.codigo-respaldo): guárdalos antes de cerrar (ver abajo).

### Los códigos de respaldo

Al terminar la activación, Nexo TI genera **8 códigos de respaldo** de un solo uso, pensados para entrar cuando no tengas tu app a mano. Dos reglas sin excepción:

- **Se muestran una única vez.** Usa el botón **«Copiar todos»** y guárdalos donde guardas tus contraseñas; el botón **«Ya los guardé — finalizar»** cierra el diálogo y no hay forma de volver a verlos.
- **Cada uno sirve una vez.** Al usarlo queda consumido, igual que un código TOTP.

### Qué cambia en el login

Con el doble factor activo, el ingreso tiene un paso extra: tras tu usuario y contraseña, se pide **el código de 6 dígitos de tu aplicación de autenticación (o un código de respaldo)**. Nada más cambia en la pantalla; si el código no llega a validar, puedes reintentarlo.

### Si pierdes el teléfono

Hay dos caminos de regreso a tu cuenta, en este orden:

1. **Los respaldos (la vía que siempre funciona):** entra con un **código de respaldo** en el paso de verificación del login, ve a **Preferencias → Seguridad y privacidad → Gestionar** y **desactiva** el doble factor (te pedirá tu contraseña); vuelve a **activarlo** con tu nueva app y recibirás **8 códigos de respaldo nuevos**.
2. **El rescate administrativo (v4.8):** si no tienes respaldos a mano, un administrador puede limpiar tu doble factor desde **Administración → Seguridad → «Restablecer 2FA de un usuario»** (ver abajo) — se abre un [periodo de gracia](nexoti:glosario.periodo-gracia-2fa) individual para que vuelvas a configurarlo con calma.

Por eso el paso 5 de la activación sigue siendo el más importante de toda la guía: los respaldos que guardes al activar son tu salvavidas inmediato, sin depender de nadie.

### Cómo desactivarlo

En **Preferencias → Seguridad y privacidad → Gestionar**, el diálogo ofrece **Desactivar doble factor** confirmando tu contraseña. Al apagarlo, el ingreso vuelve a pedir solo la contraseña — **salvo que la política de la organización sea Obligatoria**: en ese caso la desactivación propia está bloqueada (solo la cuenta raíz queda exenta) y el rescate pasa por el administrador (ver abajo).

## Inicio de sesión único (SSO)

El [SSO](nexoti:glosario.sso) permite entrar a Nexo TI con la cuenta corporativa de un proveedor de identidad que hable [OIDC](nexoti:glosario.oidc), en vez de (o además de) usuario y contraseña locales. Desde v4.8, el intercambio de código viaja protegido con [PKCE](nexoti:glosario.pkce) S256 y el rol de quien entra se puede derivar de los grupos del proveedor.

### Qué ve el usuario

Cuando el administrador tiene un proveedor activo, el login muestra, bajo el separador «o», el botón **«Continuar con …»** con el nombre configurado (p. ej. «Continuar con Microsoft»). Al pulsarlo vas directo al proveedor de identidad; al autenticarte allí, vuelves con la sesión iniciada. Si no hay SSO activo, el botón no aparece y el login local funciona como siempre — el SSO es una puerta adicional, no un reemplazo. Si tu grupo del proveedor está mapeado a un rol, al entrar tu rol se sincroniza automáticamente (ver el mapeo abajo).

### Cómo lo configura el administrador

En **Administración → Seguridad**, la tarjeta **Inicio de sesión único (SSO · OIDC)** concentra todo:

| Campo | Qué hace |
| --- | --- |
| Activar SSO | Interruptor principal; exige **URL del emisor** y **Client ID** antes de activarse (si faltan, avisa y no se activa) |
| Nombre visible | El texto del botón del login (p. ej. «Continuar con Microsoft») |
| URL del [emisor](nexoti:glosario.emisor) | La base del proveedor; Nexo TI descubre los endpoints OIDC automáticamente |
| Client ID / Client Secret | Credenciales de la aplicación registrada en el proveedor; el secreto se deja vacío para conservar el actual |
| Usuarios nuevos | Crear cuentas automáticamente al primer inicio (con rol **Solicitante** o **Agente**); desactivado, solo entran las cuentas ya registradas |
| Claim de grupos/roles | El claim del token donde el proveedor lista los grupos del usuario (vacío usa `groups`) |
| Mapeo de grupos a roles | JSON `{ "grupo": "rol" }` con roles solicitante, agente o administrador (hasta 30 grupos) |
| URL de redirección | La dirección exacta que hay que registrar en el proveedor, copiable con un clic |
| Probar conexión | Valida el emisor tal como está escrito en el formulario y muestra los endpoints descubiertos |

Guarda con **«Guardar configuración»**; el botón del login aparece en cuanto el SSO queda activo.

**PKCE, sin configurar nada:** cada autorización viaja con PKCE S256 automáticamente — la app genera un verificador criptográfico que se comprueba en el intercambio de código, sin guardar estado en el servidor. No hay ningún campo que tocar: es la forma en que el botón «Continuar con …» habla con el proveedor.

**Mapeo de grupos a roles:** con el claim y el mapeo configurados, al entrar por SSO el rol de la cuenta se sincroniza con el grupo del proveedor:

```json
{
  "TI-mesa": "agente",
  "TI-jefes": "administrador",
  "personal-general": "solicitante"
}
```

Reglas del mapeo:

- Los roles válidos son `solicitante`, `agente` y `administrador`; hasta 30 grupos con nombres de hasta 60 caracteres.
- **La cuenta raíz nunca se degrada**, esté en el grupo que esté.
- Si ningún grupo del usuario coincide, se aplica el **rol por defecto** configurado en «Usuarios nuevos».
- Cada cambio de rol queda auditado en la bitácora (quién, desde qué grupo, cuándo).

## Política de doble factor

El administrador define en **Administración → Seguridad**, tarjeta **Política de doble factor (2FA)**, el ánimo con que la plataforma exige protegerse, con tres valores:

- **Opcional** — cada usuario decide si activa la verificación en dos pasos.
- **Recomendado** — la plataforma recomienda activarla desde las preferencias.
- **Obligatorio** (v4.8) — sin doble factor no se trabaja: la política viene con un **periodo de gracia en días (0-90)**.

La selección se guarda automáticamente al cambiarla. Con **Obligatorio** activado:

1. Al activar la política **se sella la fecha de inicio de la gracia** (visible en la tarjeta): el conteo no se reinicia aunque se vuelva a guardar.
2. Durante la gracia, quien entra sin 2FA configurado (la **cuenta raíz está exenta**) cae en la **pantalla bloqueante «Verificación en dos pasos requerida»**: solo puede configurar su 2FA ahí mismo (QR → código → respaldos) o cerrar sesión. Nada más de la consola ni del portal es accesible — mientras la sesión esté pendiente, el resto de la API responde **403**.
3. Al terminar la configuración, la sesión se desbloquea y el usuario queda dentro con normalidad.
4. **Vencida la gracia**, el login se **deniega** con un mensaje de contacto al administrador: la única vía de regreso es el rescate (abajo).
5. Desactivar el 2FA propio queda **bloqueado** para todos (salvo la cuenta raíz), de modo que la política no se vacía por la puerta trasera.

## Rescate administrativo del doble factor

La tarjeta **«Restablecer 2FA de un usuario»** de **Administración → Seguridad** es la red de seguridad de la política obligatoria — y también la vía cuando alguien pierde su teléfono sin respaldos. Paso a paso:

1. En **Administración → Seguridad**, baja a la tarjeta **Restablecer 2FA de un usuario**.
2. **Busca al usuario** (combobox sobre usuarios activos; el resto no aparece).
3. Confirma la operación **escribiendo tu contraseña de administrador** — el rescate no se ejecuta sin ella, aunque seas admin.
4. El sistema **limpia el TOTP del usuario**, **le notifica** y le abre un **periodo de gracia individual**, aunque la gracia global ya hubiera vencido.
5. El usuario vuelve a entrar y repite la configuración (QR → código → respaldos) como en la activación normal.

Cada rescate queda **reforzado en la bitácora de auditoría** (quién lo ejecutó, sobre qué usuario y cuándo), junto con los eventos de política.

## Robustez anti-CSRF en despliegues tras proxy (v5.1.1 y v5.1.2)

Además de lo que tú y el administrador configuran, Nexo TI valida **el origen de cada petición que modifica datos** — el ingreso, una respuesta, un cambio de estado: es la protección anti-CSRF, que impide que un sitio malicioso opere en tu nombre aprovechando tu sesión (las cookies de sesión son siempre **SameSite=Lax**). La comparación de origen es estricta, y eso tiene una consecuencia en despliegues reales: cuando entre el navegador y la aplicación hay una **cadena de proxies** (TLS externo ⇄ gateway interno), el `Origin` que ve el navegador y el `Host` que llega a la aplicación pueden desalinearse, y el ingreso falla con un **403 «Origen no permitido»**. Las versiones 5.1.1 y 5.1.2 endurecieron la política para tolerar esos despliegues legítimos sin abrirle la puerta a nadie.

### Qué tolera la validación (v5.1.1)

- **Deriva de puertos del gateway:** la comparación se hace por **hostname**, ignorando que el proxy sirva el origen en puertos no estándar — el `443` implícito del navegador puede llegar a la aplicación como `:81` interno — de modo que un gateway doble ya no rompe el ingreso.
- **Allowlist de operaciones:** la variable de entorno `ORIGENES_PERMITIDOS` fija orígenes adicionales aceptados: una lista por comas donde cada entrada puede ser un host con o sin puerto o una URL completa (también se acepta el nombre estándar `ALLOWED_ORIGINS`). Es la vía cuando el dominio público nunca coincide con el `Host` interno.
- **`Origin: null` solo sin cookies:** el origen «null» (iframes sandboxeadas del panel de vista previa) se acepta **únicamente cuando la petición no lleva cookies** — sin credenciales ambientales no existe el vector CSRF.
- **Telemetría de diagnóstico:** cada rechazo queda registrado en el log del servidor **en una sola línea**, con las cabeceras de origen implicadas (sin cookies ni tokens), para diagnosticar cualquier despliegue futuro sin tener que reproducirlo.

### Atestación del navegador: Sec-Fetch-Site (v5.1.2)

Hay un caso que ninguna comparación de hosts resuelve: un proxy superior que **reescribe la cabecera `Host`** con su hostname interno — el origen público que ve el navegador nunca coincidirá con el que llega a la aplicación. La respuesta moderna es no confiar en las cabeceras que viajan (y se pueden reescribir), sino en la que el propio navegador **atestigua**: una mutación que llegue con `Sec-Fetch-Site: same-origin` se acepta, porque el navegador garantiza que la petición nace del propio origen de la app y **ningún JavaScript puede falsificar esa cabecera** (es una cabecera prohibida). De ahí las consecuencias prácticas:

- Un atacante cross-site recibe `cross-site` de su propio navegador y **sigue bloqueado**.
- `same-site` (subdominios hermanos) **deliberadamente no se acepta** — ser del mismo sitio no es ser la misma app.
- Los clientes que no son navegadores (integraciones servidor-a-servidor) no envían la cabecera y conservan el comportamiento basado en `Origin`.

### El 403 se autodiagnostica

Cuando el rechazo llega, ya no hace falta adivinar: el propio 403 **incluye un diagnóstico** con el origen y la atestación recibidos (`Origin`, `Sec-Fetch-Site` — solo datos que el propio solicitante envió, sin cookies ni tokens), mientras que el detalle completo (`Host`, `X-Forwarded-Host`) queda en el log del servidor. Comparando esos valores con el dominio público se ve en segundos si toca fijar `ORIGENES_PERMITIDOS` o revisar la cadena de proxies.

## Tus datos y tu cuenta (RGPD)

La misma sección **Seguridad y privacidad** de tus Preferencias recoge los derechos básicos sobre tus datos personales:

### Descargar mis datos

El botón **Descargar** genera una **exportación JSON con tus datos personales**: perfil, contactos y preferencias, tal como los guarda la plataforma. Ideal para revisar qué hay de ti en el sistema o llevártelo a otra parte.

### Eliminar mi cuenta

El botón **Eliminar…** abre una confirmación que pide tu **contraseña** y explica sin ambigüedad qué pasará:

- Tu cuenta se **anonimiza** y se borran tus datos personales: perfil, contactos, credenciales y preferencias.
- **Los tickets que creaste se conservan** — con el solicitante anonimizado — para la trazabilidad del historial del departamento.
- La acción **no se puede deshacer** y al completarse tu sesión se cierra.

Si solo quieres cambiar de nombre o correo, pídeselo a un administrador desde la gestión de usuarios: la eliminación es el último recurso, no una edición.

## Dónde vive cada cosa

| Funcionalidad | Dónde | Quién |
| --- | --- | --- |
| Activar/desactivar doble factor, respaldos | Preferencias → Seguridad y privacidad | Cada usuario |
| Descargar mis datos / eliminar mi cuenta | Preferencias → Seguridad y privacidad | Cada usuario |
| Paso del código en el login | Login (con 2FA activo) | Cada usuario |
| Pantalla bloqueante de 2FA requerido | Tras el login, sin 2FA bajo política Obligatorio | Usuarios sin 2FA |
| SSO (con PKCE S256), política de doble factor y mapeo de roles | Administración → Seguridad | Admin |
| Restablecer el 2FA de un usuario (rescate) | Administración → Seguridad | Admin |
| Validación de origen tras proxy (anti-CSRF) | Variable `ORIGENES_PERMITIDOS` · diagnóstico del 403 · log del servidor | Operaciones / Admin |
| Botón «Continuar con…» | Login (con SSO activo) | Todos |

## Preguntas rápidas

- **¿Puedo volver a ver mis códigos de respaldo?** — No: se muestran una sola vez al activar el doble factor. Si ya no los tienes, desactiva el doble factor (con tu contraseña, entrando normalmente o con un respaldo pendiente) y vuelve a activarlo para generar 8 nuevos; bajo política Obligatorio, pide el rescate al administrador.
- **¿El administrador puede quitarme el doble factor si pierdo mi teléfono?** — Sí, desde v4.8: la tarjeta «Restablecer 2FA de un usuario» de Administración → Seguridad limpia tu TOTP (confirmando con la contraseña del admin) y te abre un periodo de gracia individual. Aun así, los respaldos siguen siendo la vía más rápida.
- **¿Qué pasa si vence la gracia de la política obligatoria y no configuré el 2FA?** — El login se deniega con un mensaje para contactar al administrador; el rescate («Restablecer 2FA de un usuario») es la única forma de volver.
- **¿La cuenta raíz también queda bloqueada?** — No: la cuenta raíz está exenta de la política obligatoria y nunca se degrada por el mapeo de roles del SSO.
- **¿Puedo desactivar mi doble factor si la política es Obligatorio?** — No: la desactivación propia queda bloqueada (salvo para la cuenta raíz); el camino es el rescate administrativo.
- **¿El SSO elimina el login con contraseña?** — No: conviven. El botón «Continuar con…» aparece junto al login local cuando hay un proveedor activo.
- **¿Puedo usar el SSO con cualquier proveedor?** — Con cualquier proveedor que hable OIDC: se configura con su URL de emisor y las credenciales de la aplicación, y «Probar conexión» valida el descubrimiento antes de guardar. El intercambio usa PKCE S256 automáticamente.
- **¿El SSO puede cambiar mi rol?** — Solo si el administrador configuró el mapeo de grupos a roles y tu grupo del proveedor coincide: al entrar, tu rol se sincroniza con el mapeo (la cuenta raíz nunca se degrada; sin coincidencia, rol por defecto). Cada cambio queda auditado.
- **El ingreso falla con «Origen no permitido» tras poner la plataforma detrás de un proxy. ¿Qué hago?** — Es la política anti-CSRF comparando el `Origin` del navegador con el `Host` que llega a la app. Desde v5.1.1 la comparación tolera la deriva de puertos del gateway y acepta orígenes extra fijados en `ORIGENES_PERMITIDOS`; desde v5.1.2, una petición con `Sec-Fetch-Site: same-origin` pasa por atestación del navegador, inmune a los proxies que reescriben `Host`. El propio 403 trae el diagnóstico con las cabeceras recibidas para ver la desalineación de un vistazo.
- **¿Aceptar `Sec-Fetch-Site` debilita la protección anti-CSRF?** — No: la cabecera no puede falsificarse desde JavaScript, `same-site` no se acepta y un atacante cross-site sigue recibiendo su `cross-site` y el bloqueo; los clientes que no son navegadores ni siquiera la envían y conservan la validación por `Origin`.
- **¿Qué pasa con mis tickets si elimino mi cuenta?** — Se conservan con el solicitante anonimizado; lo que se borra son tus datos personales (perfil, contactos, credenciales y preferencias).
