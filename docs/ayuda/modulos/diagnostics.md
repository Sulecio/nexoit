---
id: modulo.diagnostics
titulo: Diagnósticos
categoria: Recursos
tipo: usuario
modulosRelacionados: [infrastructure, issues]
roles: [admin, agente]
versionIntroducida: "4.1.1"
versionAplicable: "4.5.1"
ultimaActualizacion: 2026-11-18
estado: publicado
resumen: Herramientas de red del personal TI con test de velocidad, 12 utilidades y escáner IP
palabrasClave: [diagnósticos, red, velocidad, ping, traceroute, escáner IP, puertos]
---

# Diagnósticos

## Qué es este módulo

Diagnósticos es la caja de herramientas de red del personal de TI. La prueba principal mide la **salida a Internet del propio servidor** (multi-proveedor con respaldo automático), complementada por la medición de la **ruta interna estación ↔ servidor**, un panel de **12 herramientas de red** y un **escáner IP** por lotes.

Es un módulo **reservado al personal TI**: la vista avisa al solicitante y el API rechaza con 403 a quien no es admin o agente.

## Qué puedes hacer aquí

### Para administradores y agentes

- Medir la **salida a Internet del servidor**: prueba multi-proveedor (Cloudflare con respaldo Ookla/OVH/Hetzner/Leaseweb) de bajada, subida y ping desde el propio servidor.
- Medir la **ruta estación ↔ servidor**: velocidad interna con la que tu estación alcanza la plataforma Nexo TI.
- Ejecutar las **herramientas de red**: paneles de ping, traceroute, DNS, sondeo de puertos, HTTP check, whois, certificado SSL, ARP, NDP, netstat, interfaces y captura de paquetes.
- Descubrir equipos con el **escáner IP** (Advanced IP Scanner por lotes): puertos abiertos y fabricante estimado.

## Cómo usarlo

1. Entra a **Diagnósticos**. La prueba principal (salida a Internet del servidor) se ejecuta con su botón y muestra bajada, subida y ping; si el proveedor principal falla o está filtrado, la prueba respalda automáticamente con otro.
2. Si el problema es de red interna, lanza la **ruta estación ↔ servidor** para comparar con la salida a Internet.
3. Usa la herramienta específica que necesites (ver tabla siguiente): alcance con ping, camino con traceroute, resolución con DNS, exposición con el sondeo de puertos, etc.
4. Para inventariar un segmento, lanza el **escáner IP** por lotes y revisa puertos abiertos y fabricantes estimados.
5. Con los resultados, abre un ticket o una [incidencia](nexoti:modulo.issues) si hay impacto de servicio.

## Opciones y herramientas

| Opción | Qué hace | Dónde |
| --- | --- | --- |
| Salida a Internet del servidor | Bajada, subida y ping multi-proveedor (Cloudflare con respaldo Ookla/OVH/Hetzner/Leaseweb) | Panel principal |
| Ruta estación ↔ servidor | Velocidad interna hacia la plataforma | Medición secundaria |
| Ping | Alcance y latencia hacia un host | Herramientas de red |
| Traceroute | Camino de saltos hasta el destino | Herramientas de red |
| DNS | Resolución de nombres | Herramientas de red |
| Sondeo de puertos | Puertos abiertos en un objetivo | Herramientas de red |
| HTTP check | Respuesta de un servicio web | Herramientas de red |
| Whois | Información de registro de un dominio | Herramientas de red |
| Certificado SSL | Validez del certificado TLS | Herramientas de red |
| ARP / NDP | Tablas de resolución de direcciones (IPv4/IPv6) | Herramientas de red |
| Netstat | Conexiones y puertos locales | Herramientas de red |
| Interfaces | Tarjetas de red del equipo | Herramientas de red |
| Captura de paquetes | Trazas de tráfico para análisis | Herramientas de red |
| Escáner IP | Descubrimiento por lotes con puertos y fabricante | Panel del escáner |

## Notas de uso

- La prueba principal mide **desde el propio servidor** de Nexo TI, no desde la máquina del técnico: distingue así la salida a Internet de la plataforma de la ruta interna de tu estación.
- El acceso es doblemente restringido: la vista avisa al solicitante y el API rechaza con **403** a quien no es admin o agente, aunque llegue por URL directa.

## Conceptos clave

Este módulo no define conceptos propios; trabaja sobre los elementos registrados en [Infraestructura](nexoti:modulo.infrastructure) y puede desembocar en [Incidencias](nexoti:modulo.issues).

## Relación con otros módulos

- [Infraestructura](nexoti:modulo.infrastructure) — los elementos diagnosticados viven registrados aquí con su criticidad y responsable.
- [Incidencias](nexoti:modulo.issues) — cuando el diagnóstico confirma un impacto mayor, se registra la incidencia y se publica en la página de estado.
