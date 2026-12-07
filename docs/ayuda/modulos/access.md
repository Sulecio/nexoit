---
id: modulo.access
titulo: Accesos
categoria: Recursos
tipo: usuario
modulosRelacionados: [admin, tickets]
roles: [admin, agente]
versionIntroducida: "2.0"
versionAplicable: "4.5.1"
ultimaActualizacion: 2026-11-18
estado: publicado
resumen: Solicitudes de acceso y permisos con flujo de aprobación, justificación y trazabilidad
palabrasClave: [accesos, permisos, solicitudes, aprobación, justificación, SAP]
---

# Accesos

## Qué es este módulo

Accesos gestiona el ciclo de vida de las **solicitudes de acceso y permisos** a los sistemas de la empresa: quién pide qué, quién lo aprueba, cuándo se implementa y por qué. Cada solicitud sigue el **flujo pendiente → aprobada/rechazada → implementada** con [justificación](nexoti:glosario.flujo-aprobacion) obligatoria y registro del aprobador y las fechas de cada transición.

El formulario trae **sistemas frecuentes predefinidos** (SAP Business One, Microsoft 365, VPN, carpetas…) más la opción «Otro», para no teclear lo de siempre.

## Qué puedes hacer aquí

### Para administradores y agentes

- Consultar la **lista paginada de solicitudes** con búsqueda con debounce y filtros por estado y tipo de acceso.
- Vigilar los **KPIs de solicitudes**: pendientes, aprobadas y demás estados calculados sobre la lista filtrada.
- Ejecutar el **flujo de aprobación**: aprobar, rechazar y marcar implementada; cada transición queda registrada con el aprobador y las fechas del flujo.
- Crear solicitudes con el **formulario**: sistemas frecuentes predefinidos u «Otro», solicitante, departamento y justificación.
- Crear o editar la **justificación** de la solicitud en su diálogo, antes de someterla a aprobación.
- **Exportar las solicitudes filtradas a CSV** con sistema, tipo, solicitante, justificación, aprobador y fechas.

## Cómo usarlo

1. Entra a **Accesos** y revisa los KPIs de pendientes.
2. Crea la solicitud: elige el sistema (o «Otro»), el solicitante y su departamento.
3. Escribe la **justificación** en el diálogo; es la evidencia que verá quien apruebe.
4. Quien aprueba pulsa **Aprobar** o **Rechazar**; el flujo queda registrado con su nombre y fecha.
5. Cuando el acceso esté efectivamente concedido en el sistema de destino, márcalo como **Implementada** para cerrar el ciclo.
6. Exporta a CSV para auditorías o revisiones periódicas.

## Opciones y herramientas

| Opción | Qué hace | Dónde |
| --- | --- | --- |
| Búsqueda y filtros | Texto con debounce; por estado y tipo de acceso | FilterBar |
| KPIs | Pendientes, aprobadas y otros estados | Tarjetas superiores |
| Aprobar / Rechazar / Implementada | Transiciones del flujo con trazabilidad | Fila de la solicitud |
| Nueva solicitud | Sistemas frecuentes u «Otro» + solicitante y departamento | Botón de creación |
| Justificación | Crear o editar el motivo antes de aprobar | Diálogo de la solicitud |
| Exportar CSV | Solicitudes filtradas con todo el detalle | Cabecera de la lista |

## Preguntas rápidas

- **¿Quién puede aprobar?** — Cualquier admin o agente con acceso al módulo; la transición registra siempre el aprobador y la fecha.
- **¿Se puede editar una solicitud rechazada?** — La justificación se puede crear o editar antes de someterla a aprobación; el histórico de transiciones queda registrado.
- **¿Qué trae el CSV?** — Sistema, tipo, solicitante, justificación, aprobador y las fechas del flujo, sobre la lista filtrada.

## Conceptos clave

- **[Flujo de aprobación](nexoti:glosario.flujo-aprobacion)** — secuencia pendiente → aprobada/rechazada → implementada con aprobador y fechas registradas.

## Relación con otros módulos

- [Administración](nexoti:modulo.admin) — los usuarios y departamentos implicados en cada solicitud se gestionan allí.
- [Mesa de servicio](nexoti:modulo.tickets) — las solicitudes complejas pueden nacer como tickets y trazarse aquí.
