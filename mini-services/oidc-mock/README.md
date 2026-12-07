# oidc-mock — IdP OIDC de demostración (Nexo TI v4.8, RF-168)

Proveedor de identidad **OIDC** minimalista usado para verificar el flujo
**SSO + PKCE (S256)** de Nexo TI de forma end-to-end (RF-168) sin depender de
un IdP real (Azure AD, Google, Keycloak…). Implementa justo lo que la app
consume: descubrimiento, authorize (con código de autorización), token
(con verificación PKCE obligatoria) y userinfo.

- **Puerto fijo:** `3031`
- **Sin dependencias:** `Bun.serve` nativo + `node:crypto`. Proyecto bun
  independiente (mismo patrón que `mini-services/chat-service`).

## Arrancar

```bash
cd mini-services/oidc-mock
bun run dev     # modo watch (bun --hot index.ts)
# o
bun run start   # sin watch
```

## Credenciales demo

| Campo       | Valor             |
| ----------- | ----------------- |
| Usuario     | `demo@elianai.com` |
| Contraseña  | `demo1234`         |
| client_id   | `nexoti-demo`      |
| client_secret | `secreto-demo`   |

## Grupos disponibles (claim `groups`)

En el login se elige el grupo que viajará en el claim `groups` de `/userinfo`:

- `helpdesk-agentes` → mapeado a rol **agente** en la config demo de Nexo TI
- `helpdesk-admins` → mapeado a rol **administrador**
- `(sin grupo)` → valor vacío → la app cae a `sso_rol_default` (solicitante)

## Endpoints

| Método | Ruta                                | Descripción |
| ------ | ----------------------------------- | ----------- |
| GET    | `/.well-known/openid-configuration` | Documento de descubrimiento OIDC (anuncia `code_challenge_methods_supported: ["S256"]`) |
| GET    | `/authorize`                        | Página de login. Valida client_id, response_type=code, redirect_uri http(s), **code_challenge + method S256** y state; rechaza sin PKCE |
| POST   | `/authorize/submit`                 | Valida credenciales demo y redirige (302) al `redirect_uri` con `code` + `state`. El `code` vive 5 min y es de un solo uso |
| POST   | `/token`                            | Canje `authorization_code` con `client_secret_post`. **Exige `code_verifier`** cuya SHA-256 base64url coincida con el challenge (si no: `invalid_grant` / "PKCE verification failed") |
| GET    | `/userinfo`                         | Claims del `Authorization: Bearer`: `sub`, `email`, `name`, `preferred_username`, `groups` (token válido 1 h) |

## Estado en memoria

- `codes: Map<code, { redirectUri, challenge, group, exp }>` — 5 min, un solo uso, purga por request.
- `tokens: Map<token, { group, exp }>` — 1 h, purga por request.

Al reiniciar el servicio se pierden (aceptable para una demo).

## ⚠️ SOLO demostración — nunca en producción

Credenciales fijas en el código, códigos y tokens en memoria, sin id_token
ni firmas JWS, sin TLS y sin validación real de clientes más allá del
`client_id`/`client_secret` de demo. Este servicio existe únicamente para
probar y demostrar el flujo SSO + PKCE de Nexo TI en entornos locales.
