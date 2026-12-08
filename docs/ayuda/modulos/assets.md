---
id: modulo.assets
titulo: Inventario
categoria: Recursos
tipo: usuario
modulosRelacionados: [tickets, admin, projects, inventory]
roles: [admin, agente]
versionIntroducida: "2.0"
versionAplicable: "5.1.5"
ultimaActualizacion: 2026-12-07
estado: publicado
resumen: Activos tecnológicos con ficha de 6 pestañas, inventario vivo reportado por agentes, fusión de duplicados, ciclo de vida, financieros (TCO) y acceso remoto auditado
palabrasClave: [inventario, activos, equipos, ficha del activo, hardware, software consolidado, ciclo de vida, depreciación, TCO, fusión, deduplicación, agentes, importación CSV, acceso remoto, RustDesk, AnyDesk, TeamViewer, bóveda, garantía]
---

# Inventario

## Qué es este módulo

El Inventario es el registro de los **activos tecnológicos de la empresa**: computadoras, servidores, impresoras, móviles y demás equipo. En la barra lateral se abre como **Activos** (`g a`) y desde v5.1 convive con la vista **[Inventario](nexoti:modulo.inventory)** (`g n`) — el panel de descubrimiento que vigila la salud de este registro.

Desde v5.1 el registro es **vivo**: cada activo guarda su identidad física (serie, etiqueta y el UUID de SMBIOS que reporta el agente), su ficha ampliada en **6 pestañas** (Resumen, Hardware, Software, Red, Ciclo de vida y Financiero), su **ciclo de vida de negocio**, sus costos, el [snapshot](nexoti:glosario.snapshot-so) de sus sistemas operativos, una galería de fotos y las herramientas de **[acceso remoto](nexoti:glosario.acceso-remoto)** con bitácora de conexiones. Un agente instalado en el equipo lo reporta solo y un motor de fusión evita que el mismo equipo se cargue dos veces.

Su historial conecta con el resto de la plataforma: tickets vinculados y mantenimientos/tareas del activo.

## Qué puedes hacer aquí

### Para administradores y agentes

**Lista, alta y edición**

- Consultar la **lista paginada de activos** con búsqueda por texto (con debounce) y filtros por tipo, estado, sede y demás criterios de la FilterBar.
- Vigilar los **KPIs del parque**: total, en uso, en stock, en mantenimiento y por renovar (antigüedad ≥ 4 años), calculados sobre la lista.
- Crear y editar activos con el formulario: identidad (tipo, marca/modelo, serie, etiqueta), especificaciones, asignación a persona y sede, garantía, proveedor y arrendamiento.
- Marcar los **sistemas operativos instalados**: selección múltiple del catálogo administrable; el activo guarda un [snapshot](nexoti:glosario.snapshot-so), por lo que editar el catálogo no rompe el historial.
- Administrar la **galería de fotos** (hasta 5 fotos por activo con lightbox) y **exportar el inventario filtrado a CSV**.

**La ficha del activo: 6 pestañas**

- **Resumen** — la identidad: tipo, marca/modelo, serie, código, etiqueta (assetTag) y UUID de SMBIOS auto-reportado; junto a especificaciones, SO, asignación, garantía y acceso remoto, más las sub-pestañas de **tickets vinculados** y **mantenimientos/tareas**.
- **Hardware** — los componentes reportados por el agente en tabla estructurada por clase (CPU, RAM, discos, GPU, monitores); si el activo nunca reportó, muestra las especificaciones manuales como respaldo.
- **Software** — el inventario consolidado del equipo: el software de **todas** las fuentes del sistema, fusionado por nombre, con búsqueda por nombre, versión o editor, columnas de primera y última vista, y el histórico colapsable de lo desinstalado.
- **Red** — las interfaces del equipo: MAC, IPs, hostname y última vista.
- **Ciclo de vida** — la fase de negocio con **FSM formal** (planificado → pedido → recibido → desplegado → retirado; desplegado ⇄ retirado reversible), el control de transición (fase destino entre las válidas, motivo, ticket vinculado y costo) y la **línea de tiempo de eventos** con el actor de cada cambio.
- **Financiero** (solo administradores) — eventos de costo, **depreciación lineal**, valor en libros y **TCO** (costo de adquisición + gastos operativos).

**Inventario vivo con agentes (v5.1)**

- Instalar el **agente de inventario** — Linux (bash), Windows (PowerShell) o macOS (LaunchAgent), descargable desde la vista [Inventario](nexoti:modulo.inventory) — y dejar que el equipo se reporte solo con cada conexión.
- Confiar en el **software consolidado**: el agente escanea todas las fuentes del sistema y la plataforma las fusiona por nombre — Linux: dpkg/rpm + snap + flatpak; Windows: registro HKLM de 64/32 bits + HKCU + paquetes Appx; macOS: brew + las apps de /Applications con la versión de su Info.plist.
- Consultar la frescura del dato: cada activo guarda su **«último inventario»** (lastInventoryAt) y el **origen** (inventorySource: agente, SNMP, escáner, importación o manual), visibles en la ficha y en la comparación de duplicados.

**Fusión y deduplicación**

- Confiar en el **motor de scoring por señales**: UUID de SMBIOS 1.00 · serie+fabricante 0.95 · assetTag 0.95 · MAC 0.70 · hostname 0.60 · IP 0.30 — solo la identidad de fábrica alcanza la fusión automática.
- **≥0.90** fusión automática · **0.50–0.89** cola humana de revisión con comparación lado a lado · **<0.50** se crea un activo nuevo.
- Deshacer con **«Deshacer fusión»**: toda fusión queda trazada en el historial (MergeLog) y el activo absorbido no se borra — la fusión es reversible.
- Los datos **financieros jamás se sobrescriben** por la ingesta automática.

**Importación masiva CSV**

- Cargar el inventario histórico el primer día, sin agentes: **plantilla descargable** con las cabeceras en español (opcionales; separador coma o punto y coma).
- Resolver la identidad por **código** o por **serie + marca** para crear o actualizar cada fila.
- Importar sin miedo: la **celda vacía no toca el valor existente**; el resumen muestra creados, actualizados y errores por fila.

**Alertas automáticas**

- **Garantía por vencer**: aviso a −30 días y banda crítica a −7.
- **Arrendamiento por vencer**: a −30 días.
- **Activo no visto**: sin reporte de inventario hace más de 90 días.
- Llegan como notificaciones deduplicadas a los administradores y al asignado; los activos retirados no alertan.

**Acceso remoto accionable (v5.1)**

- Registrar la herramienta — **RustDesk, AnyDesk, TeamViewer** u otra — con su identificador y validación suave del formato del ID (avisa, no bloquea).
- Pulsar **«Conectar»** para abrir el cliente instalado del técnico vía deep links (`rustdesk://…`, `anydesk://…`); para TeamViewer y otras herramientas, **«Copiar ID»** al portapapeles.
- Contar con la **bitácora de conexiones 100 % auditada**: cada intento queda registrado en el activo.
- Activar la **bóveda de credenciales** opcional (desactivada por defecto): guarda la contraseña cifrada con **AES-256-GCM** y el descifrado ocurre en el servidor solo para RustDesk — ninguna otra herramienta recibe contraseña en la URL.

### Para administradores

- Gestionar la pestaña **Financiero** de cada ficha: eventos de costo, depreciación lineal (vida útil y valor residual), valor en libros y TCO — invisible para los agentes.
- Administrar los **agentes de inventario** y sus comandos remotos desde la vista [Inventario](nexoti:modulo.inventory) (atajo `g`+`n`).

## Cómo usarlo

**Recorrer el parque:**

1. Entra a **Activos** (o `g a`); usa la búsqueda o los filtros para acotar la lista y vigila los KPIs del parque.
2. Abre un activo para ver su ficha con las 6 pestañas; en Resumen, las sub-pestañas muestran sus tickets y mantenimientos.
3. Exporta la lista filtrada a CSV cuando necesites el inventario en Excel.

**Cargar el inventario histórico (CSV):**

1. Pulsa **Importar CSV** y descarga la **plantilla** de ejemplo.
2. Completa una fila por activo con identidad por código o serie+marca; deja en blanco lo que no quieras tocar.
3. Sube el archivo y revisa el resumen: creados, actualizados y errores por fila.

**Poner un equipo a reportar (agente):**

1. Ve a la vista **[Inventario](nexoti:modulo.inventory)** (atajo `g`+`n`) y abre la pestaña **Agentes**.
2. Crea el agente, copia su **token de una sola vez** y sigue la guía de instalación de la plataforma del equipo.
3. Con el primer reporte, la ficha gana hardware, software y red; los duplicados se puntúan y, si hace falta, caen en la cola de fusión.

**Mover la fase de negocio de un activo:**

1. Abre la ficha → pestaña **Ciclo de vida**.
2. Elige la fase destino (solo se ofrecen las transiciones válidas) y, si aplica, motivo, ticket vinculado y costo.
3. El evento queda en la línea de tiempo con su actor; retirar o rehabilitar un activo exige motivo.

**Conectar a un equipo:**

1. En la ficha del activo, verifica la herramienta y el ID del acceso remoto.
2. Pulsa **Conectar** (RustDesk/AnyDesk abren el cliente con deep link) o **Copiar ID** (TeamViewer/otras).
3. El intento queda en la bitácora de conexiones; con la bóveda activa, RustDesk recibe la contraseña descifrada en el servidor, dentro del deep link.

## Opciones y herramientas

| Opción | Qué hace | Dónde |
| --- | --- | --- |
| Búsqueda y filtros | Texto con debounce; tipo, estado, sede y más | FilterBar |
| KPIs del parque | Total, en uso, en stock, mantenimiento y por renovar | Tarjetas superiores |
| Nuevo / editar activo | Identidad, especificaciones, asignación, garantía y arrendamiento | Botón de creación |
| Ficha con 6 pestañas | Resumen, Hardware, Software, Red, Ciclo de vida y Financiero (solo admin) | Fila del activo |
| Importar CSV | Plantilla descargable, identidad por código o serie+marca, celda vacía no toca | Cabecera de la lista |
| Exportar CSV | Inventario filtrado a CSV | Cabecera de la lista |
| Fusión de duplicados | Scoring por señales: automática ≥0.90, cola humana 0.50–0.89, «Deshacer fusión» | Vista Inventario → Cola de fusión |
| Alertas | Garantía −30/−7, arrendamiento −30 y no visto >90 días | Notificaciones |
| Acceso remoto | «Conectar» con deep links, «Copiar ID», bitácora auditada y bóveda AES-256-GCM | Ficha → Resumen |

## Preguntas rápidas

- **¿El mismo equipo apareció dos veces?** — El motor puntúa el parecido por señales: la identidad de fábrica (UUID, serie+marca, assetTag) fusiona en automático; la zona gris va a la cola de revisión de la vista [Inventario](nexoti:modulo.inventory) para que una persona decida. Toda fusión se puede deshacer.
- **¿La ingesta del agente pisa los costos del activo?** — No: lo financiero (costo, factura, proveedor, depreciación, arrendamiento) nunca se sobrescribe por la ingesta automática.
- **¿Importé mal una columna?** — Reimporta con calma: la celda vacía no toca el valor existente, así que solo rellena lo que quieras corregir.
- **¿Estado y fase son lo mismo?** — No: el estado operativo (en uso, stock, mantenimiento, baja…) dice qué pasa con el equipo; la fase del ciclo de vida (planificado → … → retirado) dice en qué punto de su vida de negocio está.
- **¿Y el fin de soporte (EOL) del sistema operativo?** — Previsto: la alerta EOL espera fechas de fin de vida en el catálogo de SO; hoy alertan la garantía (−30/−7), el arrendamiento (−30) y el activo no visto (>90 días).
- **¿Para qué sirve vincular el activo al ticket?** — Da contexto inmediato al agente (serie, asignado, garantía) y alimenta la ficha con el historial de otros tickets del mismo equipo.

## Conceptos clave

- **[Snapshot de SO](nexoti:glosario.snapshot-so)** — copia congelada de familia y versión del sistema operativo que preserva el historial del activo.
- **[Acceso remoto](nexoti:glosario.acceso-remoto)** — herramienta e identificador para el soporte remoto del equipo.
- **Fusión de duplicados** — el motor que puntúa señales de identidad (UUID, serie+marca, assetTag, MAC, hostname, IP) y decide entre fusión automática, cola de revisión y activo nuevo.
- **Ciclo de vida (FSM)** — la fase de negocio planificado → pedido → recibido → desplegado → retirado, con transiciones validadas y eventos trazados; independiente del estado operativo.
- **TCO** — costo total de propiedad: adquisición más gastos operativos del activo.

## Relación con otros módulos

- [Mesa de servicio](nexoti:modulo.tickets) — el activo vinculado enriquece el ticket y la ficha muestra su historial de incidencias.
- [Administración](nexoti:modulo.admin) — el catálogo de sistemas operativos que alimentan los snapshots se gestiona allí.
- [Proyectos y tareas](nexoti:modulo.projects) — los mantenimientos del activo se planifican como tareas del cronograma.
- [Inventario](nexoti:modulo.inventory) — el panel de descubrimiento (agentes, cola de fusión y cobertura) mantiene vivo este registro.
