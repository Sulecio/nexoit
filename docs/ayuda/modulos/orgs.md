---
id: modulo.orgs
titulo: Organizaciones
categoria: Gestión
tipo: usuario
modulosRelacionados: [tickets, portal, admin]
roles: [admin, agente]
versionIntroducida: "2.0"
versionAplicable: "4.9"
ultimaActualizacion: 2026-11-19
estado: publicado
resumen: Empresas clientes con usuarios y tickets asociados, datos fiscales por país, multi-contactos y presupuesto de API
palabrasClave: [organizaciones, cuentas, clientes, NIT, contactos, empresas, presupuesto, API]
---

# Organizaciones

## Qué es este módulo

Organizaciones gestiona las **empresas clientes** ([cuentas](nexoti:glosario.cuenta-cliente)) y agrupa a sus usuarios y tickets para tener el contexto completo del cliente en un solo lugar. El formulario normaliza los **datos fiscales por país** — la etiqueta de la [identificación tributaria](nexoti:glosario.identificacion-tributaria) cambia según el país (NIT/CIF/RFC…) — y admite contactos y direcciones multivaluadas.

Es la bisagra entre el portal del cliente y la mesa de servicio: de un vistazo sabes quién es el cliente, quiénes son sus usuarios y qué tickets tiene abiertos.

## Qué puedes hacer aquí

### Para administradores y agentes

- Consultar la **lista de organizaciones** con búsqueda por nombre (con debounce) y estados de actividad.
- Abrir el **detalle de la cuenta**: sheet con la información de la organización, sus usuarios y los tickets de la cuenta.
- Registrar **datos fiscales dinámicos**: la etiqueta de la identificación tributaria se adapta al país (NIT/CIF/RFC…), y contactos y direcciones son multivaluados (4FN) en el formulario.
- **Activar o desactivar** la organización con interruptor y confirmación al eliminar, con feedback por toast.
- Crear y editar organizaciones con el **formulario completo**: país, identificación tributaria, tipo de cuenta, notas y datos de contacto.
- Definir el **[presupuesto mensual de API](nexoti:glosario.presupuesto-organizacion)** (v4.9): el campo opcional «Presupuesto API (mensual)» — en la moneda de facturación — marca el límite de consumo del mes para la cuenta; el [Informe de uso](nexoti:modulo.admin) lo despliega con el **% consumido** y el chip **«Excedido»**, y los administradores de la organización reciben **alertas in-app al 80 % y al 100 %** (deduplicadas por mes y umbral). Vacío = sin presupuesto, solo consumo informativo.

## Cómo usarlo

1. Entra a **Organizaciones** (o `g o`) y busca la cuenta por nombre.
2. Crea la organización con su **país**: la etiqueta fiscal se ajusta automáticamente (NIT, CIF, RFC…).
3. Completa contactos y direcciones (admite varios) y el tipo de cuenta.
4. Abre el detalle para revisar **usuarios** y **tickets** de la cuenta antes de atender.
5. Si la cuenta consume API, fija su **presupuesto mensual** en el formulario: los admins de la organización recibirán las alertas al 80 % y 100 %, y el detalle de la cuenta muestra el valor («Presupuesto API (mensual)»).
6. Desactiva la cuenta cuando el cliente se va; la confirmación evita borrados accidentales.

## Preguntas rápidas

- **¿Diferencia entre organización y usuario?** — La organización es la empresa cliente (la cuenta); los usuarios son las personas que reportan en su nombre y se gestionan en [Administración → Usuarios](nexoti:modulo.admin).
- **¿Por qué cambia la etiqueta del campo fiscal?** — Es la identificación tributaria dinámica: el nombre del campo se adapta al país seleccionado.
- **¿Desactivar elimina los tickets?** — No: la desactivación solo marca la cuenta como inactiva; el historial se conserva.

## Opciones y herramientas

| Opción | Qué hace | Dónde |
| --- | --- | --- |
| Búsqueda | Por nombre con debounce | Barra superior |
| Detalle de la cuenta | Información, usuarios y tickets del cliente | Fila de la organización |
| Identificación tributaria | Etiqueta dinámica según país (NIT/CIF/RFC…) | Formulario |
| Contactos y direcciones | Multivaluados (4FN) | Formulario |
| Presupuesto API (mensual) | Límite de consumo del mes en moneda de facturación; informe con % y chip «Excedido», alertas 80 %/100 % | Formulario y detalle de la cuenta |
| Activar / desactivar | Conmutador de actividad con confirmación | Lista y ficha |

## Conceptos clave

- **[Cuenta de cliente](nexoti:glosario.cuenta-cliente)** — la organización que agrupa usuarios y tickets del cliente.
- **[Identificación tributaria](nexoti:glosario.identificacion-tributaria)** — el dato fiscal normalizado por país de la organización.
- **[Presupuesto de organización](nexoti:glosario.presupuesto-organizacion)** — límite mensual de consumo de API de la cuenta, con alertas al 80 %/100 %.

## Relación con otros módulos

- [Mesa de servicio](nexoti:modulo.tickets) — el panel 360 del solicitante muestra la tarjeta de su organización.
- [Portal del cliente](nexoti:modulo.portal) — las cuentas de cliente del portal corresponden a organizaciones.
- [Administración](nexoti:modulo.admin) — los usuarios que pertenecen a cada cuenta se gestionan en la pestaña Usuarios.
