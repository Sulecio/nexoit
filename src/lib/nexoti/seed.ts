// Nexo TI — sembrado idempotente de catálogos de mesa de servicio y multimoneda
// Se ejecuta una sola vez por proceso (flag en memoria) y solo crea lo que falta.
import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { db } from "@/lib/db";
import { dbPath } from "@/lib/nexoti/paths";

let seedPromise: Promise<void> | null = null;

/** Ejecuta ensureSeed una única vez por proceso; reintenta en la próxima petición si falla */
export function ensureSeed(): Promise<void> {
  if (!seedPromise) {
    seedPromise = runSeed().catch(() => {
      seedPromise = null; // permitir reintento en la siguiente petición
    });
  }
  return seedPromise;
}

/**
 * Invalida la caché del sembrado para que la próxima llamada a ensureSeed() se
 * reejecute (necesario tras restablecer/vaciar los datos demo desde Administración,
 * porque los catálogos que crea —orgs, KB, incidencias, plantillas, baneo, vistas—
 * se borran junto con el resto de los datos).
 */
export function resetSeedCache(): void {
  seedPromise = null;
}

async function runSeed(): Promise<void> {
  // ---- Token de servicio para trabajos programados (v4.6.0 · RF-142) ----
  // Mismo patrón que el session-secret de auth.ts (raíz por NEXOTI_ROOT vía
  // paths.ts, así en Docker vive en el volumen /app/db), pero con permisos
  // explícitos 0600: lo presenta el email-gateway como Bearer para llamar a
  // POST /api/jobs/run. Solo se genera si NO existe (rotación manual por el
  // operador: reemplazar el archivo y reiniciar el gateway).
  {
    const dir = dbPath("security");
    const file = path.join(dir, "jobs-token");
    if (!existsSync(file)) {
      mkdirSync(dir, { recursive: true });
      writeFileSync(file, randomBytes(48).toString("hex"), { mode: 0o600 });
      chmodSync(file, 0o600); // el umask del proceso puede recortar mode en writeFileSync
    }
  }

  // ---- Migración de datos previos: MXN → GTQ ----
  await db.asset.updateMany({ where: { currency: "MXN" }, data: { currency: "GTQ" } });
  await db.contract.updateMany({ where: { currency: "MXN" }, data: { currency: "GTQ" } });
  await db.license.updateMany({ where: { currency: "MXN" }, data: { currency: "GTQ" } });

  // ---- Migración: tema "Problema de hardware" con campo condicional (visibleIf) ----
  // Demuestra la lógica condicional de formularios personalizados (osTicket 2.0):
  // "Especifica el equipo" solo aparece cuando el tipo de equipo es "Otro".
  {
    const hw = await db.helpTopic.findFirst({ where: { name: "Problema de hardware" } });
    if (hw?.formFields && !hw.formFields.includes("visibleIf")) {
      await db.helpTopic.update({
        where: { id: hw.id },
        data: {
          formFields: JSON.stringify([
            {
              key: "tipo_equipo", label: "Tipo de equipo", type: "select", required: true,
              options: ["Computadora de escritorio", "Laptop", "Impresora", "Monitor", "Teléfono", "Otro"],
            },
            {
              key: "equipo", label: "Equipo o número de serie", type: "text", required: false,
              visibleIf: { field: "tipo_equipo", op: "es", value: "Otro" },
            },
            { key: "sintomas", label: "Describe los síntomas", type: "textarea", required: true },
          ]),
        },
      });
    }
  }

  // ---- Monedas (GTQ por defecto, USD y EUR) ----
  if ((await db.currency.count()) === 0) {
    await db.currency.createMany({
      data: [
        { code: "GTQ", name: "Quetzal guatemalteco", symbol: "Q", rate: 1, isDefault: true, sortOrder: 1 },
        { code: "USD", name: "Dólar estadounidense", symbol: "$", rate: 7.75, sortOrder: 2 },
        { code: "EUR", name: "Euro", symbol: "€", rate: 8.4, sortOrder: 3 },
      ],
    });
  }

  // ---- Planes SLA ----
  if ((await db.slaPlan.count()) === 0) {
    await db.slaPlan.createMany({
      data: [
        { name: "Emergencias (2 h)", description: "Caída total de servicios críticos", graceHours: 2, escalate: true, sortOrder: 1 },
        { name: "Alta prioridad (8 h)", description: "Servicios degradados o usuarios bloqueados", graceHours: 8, escalate: true, sortOrder: 2 },
        { name: "Estándar (24 h)", description: "Incidentes normales de operación", graceHours: 24, escalate: true, sortOrder: 3 },
        { name: "Baja prioridad (72 h)", description: "Solicitudes y consultas sin urgencia", graceHours: 72, escalate: false, sortOrder: 4 },
      ],
    });
  }

  // ---- Temas de ayuda con enrutamiento ----
  if ((await db.helpTopic.count()) === 0) {
    const plans = await db.slaPlan.findMany({ orderBy: { sortOrder: "asc" } });
    const byName = (n: string) => plans.find((p) => p.name.startsWith(n))?.id ?? null;
    const depts = await db.department.findMany({ take: 1, orderBy: { createdAt: "asc" } });
    const deptId = depts[0]?.id ?? null;

    await db.helpTopic.createMany({
      data: [
        {
          name: "Problema de hardware",
          description: "Computadoras, impresoras, periféricos y equipos dañados",
          priority: "media", slaPlanId: byName("Estándar"), departmentId: deptId, sortOrder: 1,
          formFields: JSON.stringify([
            { key: "equipo", label: "Equipo o número de serie", type: "text", required: false },
            { key: "sintomas", label: "Describe los síntomas", type: "textarea", required: true },
          ]),
        },
        {
          name: "Software y aplicaciones",
          description: "Instalaciones, errores y licencias de programas",
          priority: "media", slaPlanId: byName("Estándar"), departmentId: deptId, sortOrder: 2,
        },
        {
          name: "Correo electrónico",
          description: "Problemas con buzones, envíos y recepciones",
          priority: "alta", slaPlanId: byName("Alta prioridad"), departmentId: deptId, sortOrder: 3,
        },
        {
          name: "Red e internet",
          description: "Conectividad, Wi-Fi y enlaces de comunicación",
          priority: "alta", slaPlanId: byName("Alta prioridad"), departmentId: deptId, sortOrder: 4,
        },
        {
          name: "SAP Business One",
          description: "Errores, bloqueos y consultas del ERP",
          priority: "alta", slaPlanId: byName("Alta prioridad"), departmentId: deptId, sortOrder: 5,
          formFields: JSON.stringify([
            { key: "modulo", label: "Módulo de SAP", type: "select", required: true, options: ["Ventas", "Compras", "Inventarios", "Contabilidad", "Producción", "Banca", "Otro"] },
            { key: "empresa", label: "Empresa / BD", type: "text", required: false },
          ]),
        },
        {
          name: "Accesos y permisos",
          description: "Altas, cambios y bajas de usuarios en sistemas",
          priority: "media", slaPlanId: byName("Estándar"), departmentId: deptId, sortOrder: 6,
          formFields: JSON.stringify([
            { key: "sistema", label: "Sistema requerido", type: "text", required: true },
            { key: "autoriza", label: "Jefe que autoriza", type: "text", required: true },
          ]),
        },
        {
          name: "Impresión y escaneo",
          description: "Impresoras, escáneres y consumibles",
          priority: "baja", slaPlanId: byName("Baja prioridad"), departmentId: deptId, sortOrder: 7,
        },
        {
          name: "Consulta general",
          description: "Dudas, peticiones de información y otros temas",
          priority: "baja", slaPlanId: byName("Baja prioridad"), departmentId: deptId, sortOrder: 8,
          isPublic: true,
        },
      ],
    });
  }

  // ---- Equipos ----
  if ((await db.team.count()) === 0) {
    await db.team.createMany({
      data: [
        { name: "Soporte Nivel 1", notes: "Primera línea de atención al usuario" },
        { name: "Infraestructura y redes", notes: "Servidores, enlaces y comunicaciones" },
        { name: "Sistemas SAP", notes: "Soporte funcional y técnico de SAP Business One" },
      ],
    });
    // Asignar agentes existentes al equipo de nivel 1 (SQLite no soporta skipDuplicates)
    const team = await db.team.findFirst({ where: { name: "Soporte Nivel 1" } });
    const agents = await db.user.findMany({ where: { role: "agente" }, take: 5 });
    if (team && agents.length > 0) {
      const existing = await db.teamMember.findMany({
        where: { teamId: team.id, userId: { in: agents.map((a) => a.id) } },
        select: { userId: true },
      });
      const existingIds = new Set(existing.map((m) => m.userId));
      const toAdd = agents.filter((a) => !existingIds.has(a.id));
      if (toAdd.length > 0) {
        await db.teamMember.createMany({ data: toAdd.map((a) => ({ teamId: team.id, userId: a.id })) });
      }
    }
  }

  // ---- Respuestas guardadas ----
  if ((await db.cannedResponse.count()) === 0) {
    await db.cannedResponse.createMany({
      data: [
        {
          title: "Saludo inicial",
          body: "Hola, gracias por contactar a soporte. Hemos recibido tu solicitud y un agente la revisará en breve. Te mantendremos informado del avance.",
          sortOrder: 1,
        },
        {
          title: "Solicitar más información",
          body: "Para poder ayudarte necesitamos algunos datos adicionales:\n\n1. ¿Desde cuándo ocurre el problema?\n2. ¿Aparece algún mensaje de error? (adjunta una captura si es posible)\n3. ¿El problema ocurre siempre o solo a veces?\n\nCon esta información podremos diagnosticar más rápido.",
          sortOrder: 2,
        },
        {
          title: "Reinicio sugerido",
          body: "Te sugerimos realizar los siguientes pasos:\n\n1. Guarda tu trabajo y cierra las aplicaciones abiertas.\n2. Reinicia el equipo.\n3. Vuelve a intentar la operación.\n\nSi el problema persiste, responde este mensaje para continuar con el diagnóstico.",
          sortOrder: 3,
        },
        {
          title: "Resolución aplicada",
          body: "Hemos aplicado una solución al problema reportado. Por favor verifica que todo funcione correctamente y confírmalo respondiendo a este mensaje. Si no hay respuesta en 48 horas cerraremos el ticket.",
          sortOrder: 4,
        },
        {
          title: "Cierre por inactividad",
          body: "No hemos recibido respuesta en los últimos días, por lo que procedemos a cerrar el ticket. Si el problema reaparece, puedes abrir uno nuevo o responder a este correo.",
          sortOrder: 5,
        },
      ],
    });
  }

  // ---- Filtros de ejemplo ----
  if ((await db.ticketFilter.count()) === 0) {
    await db.ticketFilter.createMany({
      data: [
        {
          name: "Palabras urgentes → prioridad crítica",
          sortOrder: 1,
          rules: JSON.stringify([
            { field: "subject", op: "contiene", value: "urgente" },
            { field: "subject", op: "contiene", value: "emergencia" },
            { field: "subject", op: "contiene", value: "caída" },
            { field: "body", op: "contiene", value: "no funciona nada" },
          ]),
          actions: JSON.stringify({ priority: "critica" }),
        },
        {
          name: "Correos automáticos / no-reply → rechazar",
          sortOrder: 2,
          rules: JSON.stringify([
            { field: "fromEmail", op: "contiene", value: "noreply" },
            { field: "fromEmail", op: "contiene", value: "no-reply" },
            { field: "fromEmail", op: "contiene", value: "notificaciones@" },
          ]),
          actions: JSON.stringify({ reject: true }),
        },
        {
          name: "SAP en el asunto → tema SAP y prioridad alta",
          sortOrder: 3,
          rules: JSON.stringify([{ field: "subject", op: "contiene", value: "sap" }]),
          actions: JSON.stringify({ priority: "alta" }),
        },
      ],
    });
  }

  // ---- Bandeja de correo por defecto ----
  if ((await db.emailInbox.count()) === 0) {
    await db.emailInbox.create({
      data: {
        name: "Mesa de servicio (principal)",
        email: "soporte@nexoti.gt",
        protocol: "webhook",
        notes: "Bandeja principal: recibe correos vía gateway (webhook/SMTP) y crea tickets automáticamente.",
      },
    });
  }

  // ---- Organizaciones (estilo osTicket orgs) ----
  if ((await db.organization.count()) === 0) {
    await db.organization.createMany({
      data: [
        {
          name: "Grupo Corporativo Nexos",
          account: "ACC-001",
          notes: "Matriz del grupo empresarial: administración, finanzas y dirección general.",
        },
        {
          name: "Comercial del Este, S.A.",
          account: "ACC-002",
          notes: "Unidad de negocio comercial: ventas, showroom y sucursales.",
        },
        {
          name: "Industrial Los Altos",
          account: "ACC-003",
          notes: "Planta de producción y logística. Requiere monitoreo de red industrial.",
        },
      ],
    });
    // Asignar ~6 usuarios existentes (solicitantes) en ronda a las organizaciones
    const orgs = await db.organization.findMany({ orderBy: { account: "asc" }, select: { id: true } });
    const users = await db.user.findMany({
      where: { role: "solicitante", organizationId: null },
      orderBy: { createdAt: "asc" },
      take: 6,
      select: { id: true },
    });
    for (let i = 0; i < users.length; i++) {
      await db.user.update({
        where: { id: users[i].id },
        data: { organizationId: orgs[i % orgs.length]?.id ?? null },
      });
    }
  }

  // ---- Base de conocimiento (estilo osTicket FAQ/KB) ----
  if ((await db.kbCategory.count()) === 0) {
    await db.kbCategory.createMany({
      data: [
        { name: "Acceso y cuentas", description: "Contraseñas, usuarios y permisos de sistemas", icon: "key-round", sortOrder: 1 },
        { name: "Correo electrónico", description: "Configuración de buzones, Outlook y móvil", icon: "mail", sortOrder: 2 },
        { name: "SAP Business One", description: "Guías rápidas del ERP y módulos", icon: "database", sortOrder: 3 },
        { name: "Red e internet", description: "Wi-Fi, VPN, impresión y conectividad", icon: "network", sortOrder: 4 },
      ],
    });
  }

  if ((await db.kbArticle.count()) === 0) {
    const cats = await db.kbCategory.findMany({ orderBy: { sortOrder: "asc" } });
    const catId = (n: string) => cats.find((c) => c.name === n)?.id ?? null;
    await db.kbArticle.createMany({
      data: [
        {
          title: "Cómo restablecer mi contraseña de Outlook",
          summary: "Cambia tu contraseña desde el portal de autoservicio en menos de 2 minutos.",
          body: "Si olvidaste tu contraseña de correo, sigue estos pasos:\n\n1. Ingresa al portal de autoservicio (enlace desde la intranet) con tu usuario.\n2. Verifica tu identidad con el código enviado a tu teléfono registrado.\n3. Escribe la nueva contraseña: mínimo 10 caracteres, con mayúscula y número.\n4. Cierra y vuelve a abrir Outlook para que pida la nueva clave.\n\nSi el portal no reconoce tu usuario, abre un ticket con el tema \"Accesos y permisos\".",
          categoryId: catId("Correo electrónico"),
          status: "publicado",
          featured: true,
          tags: "contraseña,outlook,correo,aut servicio",
        },
        {
          title: "Solicitar acceso a SAP Business One",
          summary: "Requisitos y pasos para que un usuario nuevo obtenga licencia y permisos en SAP.",
          body: "Para dar de alta un usuario en SAP Business One se necesita:\n\n1. Solicitud con nombre completo, puesto y empresa (BD) a la que ingresará.\n2. Autorización del jefe de área indicada en el formulario.\n3. Perfiles y módulos requeridos (Ventas, Compras, Inventarios, Contabilidad o Producción).\n\nAbre un ticket con el tema \"SAP Business One\" completando el campo de módulo. La mesa de servicio coordina con el área de sistemas la asignación de licencia; el plazo habitual es de 24 a 48 horas hábiles.",
          categoryId: catId("SAP Business One"),
          status: "publicado",
          tags: "sap,accesos,licencia",
        },
        {
          title: "Configurar correo en el teléfono",
          summary: "Configura tu cuenta corporativa en Android e iPhone con estos ajustes.",
          body: "Puedes recibir el correo corporativo en tu teléfono usando la app Outlook:\n\n1. Instala Microsoft Outlook desde la tienda de aplicaciones.\n2. Abre la app y elige \"Agregar cuenta\".\n3. Escribe tu correo corporativo completo y tu contraseña.\n4. Acepta las políticas de seguridad del dispositivo.\n\nSi te pide configuración manual, usa servidor de correoExchange con tu dominio corporativo. Para dudas abre un ticket con el tema \"Correo electrónico\".",
          categoryId: catId("Correo electrónico"),
          status: "publicado",
          tags: "móvil,outlook,android,iphone",
        },
        {
          title: "VPN no conecta: primeros pasos",
          summary: "Checklist inicial antes de reportar una falla de VPN corporativa.",
          body: "Si la VPN no conecta, verifica lo siguiente antes de abrir un ticket:\n\n1. Confirma que tienes internet navegando una página web.\n2. Revisa que el usuario y contraseña sean correctos (no la del correo, la de VPN).\n3. Desconecta, espera 10 segundos y vuelve a conectar.\n4. Reinicia el cliente de VPN si lleva mucho tiempo abierto.\n5. Prueba desde otra red (datos móviles) para descartar el enlace de tu sede.\n\nSi persiste, abre un ticket con el tema \"Red e internet\" e indica el mensaje de error exacto.",
          categoryId: catId("Red e internet"),
          status: "publicado",
          tags: "vpn,red,conectividad",
        },
        {
          title: "Impresora no imprime: checklist",
          summary: "Diagnóstico rápido de impresoras de red: cola, conexión y consumibles.",
          body: "Cuando una impresora no responde, revisa en este orden:\n\n1. Encendido y sin luces de error (papel atascado, tóner).\n2. Que otros compañeros puedan imprimir (si es solo tu equipo, reinícialo).\n3. La cola de impresión: cancela documentos pendientes y reenvía.\n4. Cable de red o Wi-Fi de la impresora (en panel: configuración de red).\n\nSi nadie imprime y el panel muestra error, abre un ticket con el tema \"Impresión y escaneo\" indicando el número de serie del equipo.",
          categoryId: catId("Red e internet"),
          status: "publicado",
          tags: "impresora,impresión,checklist",
        },
        {
          title: "Wi-Fi lento en la planta: qué revisar",
          summary: "Causas frecuentes de lentitud inalámbrica en zonas de producción.",
          body: "El Wi-Fi de la planta comparte espectro con equipos industriales, por lo que puede degradarse. Qué revisar:\n\n1. Qué tan lento es: prueba de velocidad y compara con un compañero cercano.\n2. Si ocurre en horario pico (mañana) o todo el día.\n3. La banda: usa la red de 5 GHz si tu equipo lo soporta.\n\nCon esos datos abre un ticket con el tema \"Red e internet\"; el equipo de infraestructura revisará el punto de acceso y la saturación del canal.",
          categoryId: catId("Red e internet"),
          status: "publicado",
          tags: "wi-fi,red,planta,velocidad",
        },
        {
          title: "Backups: qué hacer si un archivo se perdió",
          summary: "Cómo solicitar la restauración de archivos desde las copias de seguridad.",
          body: "Los servidores de archivos tienen copias de seguridad cada noche con retención de 30 días. Si borraste o perdiste un archivo:\n\n1. Verifica la papelera de reciclaje de tu equipo y la carpeta compartida.\n2. Anota la ruta exacta del archivo y la última fecha en que lo viste con contenido.\n3. Abre un ticket con el tema \"Consulta general\" con esos datos.\n\nLa restauración se programa fuera de horario laboral para no afectar la operación; el plazo típico es de 24 horas.",
          categoryId: catId("Acceso y cuentas"),
          status: "publicado",
          tags: "backups,restauración,archivos",
        },
        {
          title: "Reportar una incidencia correctamente",
          summary: "La información que necesitamos para atender tu reporte más rápido.",
          body: "Un buen reporte reduce a la mitad el tiempo de solución. Incluye siempre:\n\n1. Qué ocurre y desde cuándo.\n2. El mensaje de error exacto (una captura de pantalla ayuda mucho).\n3. Si te afecta a ti solamente o a más compañeros.\n4. Qué intentaste antes de reportar (reinicios, otro navegador, otro equipo).\n\nUsa el tema de ayuda que mejor coincida: eso enruta tu ticket al equipo correcto y asigna la prioridad adecuada.",
          categoryId: catId("Acceso y cuentas"),
          status: "publicado",
          tags: "reportar,incidencia,buenas prácticas",
        },
      ],
    });
  }

  // ---- Issues / página de estado (osTicket 2.0) ----
  if ((await db.issue.count()) === 0) {
    const now = Date.now();
    const HOUR = 3_600_000;
    const DAY = 24 * HOUR;

    // Issue activa: SAP B1 lento en facturación
    const activa = await db.issue.create({
      data: {
        code: "ISS-0001",
        title: "SAP Business One lento en el proceso de facturación",
        description:
          "Los usuarios de facturación reportan demoras de 30-60 segundos al grabar facturas. Se investiga bloqueo en la base de datos SQL.",
        status: "investigando",
        severity: "alta",
        impact: "Aproximadamente 12 usuarios del área de ventas no pueden facturar con fluidez.",
        services: JSON.stringify([
          { name: "SAP Business One", status: "degradado" },
          { name: "Servidor SQL", status: "operativo" },
        ]),
        startedAt: new Date(now - 6 * HOUR),
      },
    });
    await db.issueUpdate.createMany({
      data: [
        {
          issueId: activa.id,
          status: "investigando",
          message: "Incidente registrado",
          createdAt: new Date(now - 6 * HOUR),
        },
        {
          issueId: activa.id,
          status: "investigando",
          message: "El equipo de sistemas revisa los reportes de bloqueos y el plan de mantenimiento del servidor SQL.",
          createdAt: new Date(now - 4 * HOUR),
        },
        {
          issueId: activa.id,
          status: "investigando",
          message: "Se identifican consultas lentas en el módulo de facturación; se coordina revisión con el consultor SAP.",
          createdAt: new Date(now - 90 * 60 * 1000),
        },
      ],
    });

    // Issue resuelta: caída parcial de red en planta (ayer)
    const resuelta = await db.issue.create({
      data: {
        code: "ISS-0002",
        title: "Caída parcial de red en planta",
        description:
          "Dos switches de acceso dejaron de responder en el área de envasado, afectando impresoras y terminales de producción.",
        status: "resuelto",
        severity: "critica",
        impact: "Alrededor de 25 usuarios y 8 equipos industriales sin red durante 2 horas.",
        services: JSON.stringify([
          { name: "Red planta - envasado", status: "operativo" },
          { name: "Wi-Fi industrial", status: "operativo" },
        ]),
        startedAt: new Date(now - 2 * DAY),
        resolvedAt: new Date(now - 1 * DAY),
        createdAt: new Date(now - 2 * DAY),
      },
    });
    await db.issueUpdate.createMany({
      data: [
        {
          issueId: resuelta.id,
          status: "investigando",
          message: "Incidente registrado",
          createdAt: new Date(now - 2 * DAY),
        },
        {
          issueId: resuelta.id,
          status: "identificado",
          message: "Falla identificada en la fuente de poder del switch de acceso SW-PLANTA-02.",
          createdAt: new Date(now - 2 * DAY + 2 * HOUR),
        },
        {
          issueId: resuelta.id,
          status: "monitoreando",
          message: "Switch reemplazado por equipo de respaldo; se monitorea la estabilidad del enlace.",
          createdAt: new Date(now - 2 * DAY + 4 * HOUR),
        },
        {
          issueId: resuelta.id,
          status: "resuelto",
          message: "Red estable durante 12 horas. Se cierra la incidencia y se ordena fuente de poder de reemplazo.",
          createdAt: new Date(now - 1 * DAY),
        },
      ],
    });

    // Vincular los primeros tickets existentes a la issue resuelta
    const tickets = await db.ticket.findMany({
      orderBy: { createdAt: "asc" },
      take: 4,
      select: { id: true },
    });
    for (const t of tickets) {
      await db.ticket.update({ where: { id: t.id }, data: { issueId: resuelta.id } });
    }
  }

  // ---- Plantillas de correo editables (estilo osTicket) ----
  if ((await db.emailTemplate.count()) === 0) {
    await db.emailTemplate.createMany({
      data: [
        {
          type: "autorespuesta",
          name: "Auto-respuesta de nuevo ticket",
          subject: "[{{ticket.code}}] {{ticket.title}} — Solicitud recibida",
          body: "Hola {{user.name}}:\n\nHemos recibido tu solicitud \"{{ticket.title}}\" y quedó registrada con el código {{ticket.code}}.\n\nPuedes consultar el estado en cualquier momento desde el Portal del Cliente: {{portal_url}}\n{{ticket.link}}\nSaludos,\nMesa de Servicio — Departamento de Informática",
        },
        {
          type: "asignacion",
          name: "Notificación de asignación a agente",
          subject: "[{{ticket.code}}] {{ticket.title}} — Ticket asignado",
          body: "Hola {{user.name}}:\n\nEl ticket {{ticket.code}} (\"{{ticket.title}}\") te fue asignado.\n\nRevisa el detalle y el vencimiento SLA ({{sla.dueAt}}) desde la consola de agente: {{portal_url}}\n\nMesa de Servicio — Departamento de Informática",
        },
        {
          type: "estado",
          name: "Notificación de cambio de estado",
          subject: "[{{ticket.code}}] {{ticket.title}} — Estado: {{ticket.status}}",
          body: "Hola {{user.name}}:\n\nEl estado de tu solicitud {{ticket.code}} (\"{{ticket.title}}\") cambió a: {{ticket.status}}.\n\nConsulta el detalle desde el Portal del Cliente: {{portal_url}}\n\nMesa de Servicio — Departamento de Informática",
        },
        {
          type: "sla_vencido",
          name: "Alerta de SLA vencido",
          subject: "[{{ticket.code}}] {{ticket.title}} — SLA vencido",
          body: "Hola {{user.name}}:\n\nEl ticket {{ticket.code}} superó su tiempo de atención (vencía el {{sla.dueAt}}) y fue escalado para atención prioritaria.\n\nDetalle: {{portal_url}}\n\nMesa de Servicio — Departamento de Informática",
        },
        {
          type: "encuesta",
          name: "Encuesta de satisfacción",
          subject: "[{{ticket.code}}] ¿Cómo fue tu experiencia?",
          body: "Hola {{user.name}}:\n\nTu solicitud {{ticket.code}} (\"{{ticket.title}}\") fue resuelta. Te invitamos a calificar la atención recibida (1 a 5) desde el Portal del Cliente: {{portal_url}}\n\nTus respuestas nos ayudan a mejorar el servicio.\n\nMesa de Servicio — Departamento de Informática",
        },
      ],
    });
  }

  // ---- Reglas de baneo de remitentes (estilo osTicket banlist) ----
  if ((await db.banRule.count()) === 0) {
    await db.banRule.createMany({
      data: [
        {
          type: "email",
          pattern: "spam@ejemplo.com",
          reason: "Spam reincidente",
        },
        {
          type: "dominio",
          pattern: "marketing-mail.com",
          reason: "Dominio de correo masivo no solicitado",
        },
      ],
    });
  }

  // ---- Vistas guardadas (osTicket 2.0 View Builder) ----
  if ((await db.savedView.count()) === 0) {
    await db.savedView.createMany({
      data: [
        {
          name: "Mis abiertos asignados",
          entity: "ticket",
          // (v4.6.1, RF-145) assigneeId "@me": token dinámico que la consola
          // resuelve al usuario de la sesión al aplicar la vista. Antes solo
          // filtraba por estado y mostraba los abiertos de TODA la organización.
          filters: JSON.stringify({
            status: "abierto,en_progreso,pendiente_usuario",
            assigneeId: "@me",
          }),
          columns: JSON.stringify(["code", "title", "status", "priority", "assignee", "slaDueAt", "lastMessageAt"]),
          sortBy: "slaDueAt",
          sortDir: "asc",
          isShared: true,
        },
        {
          name: "Vencidos",
          entity: "ticket",
          filters: JSON.stringify({ overdue: 1, status: "abierto,en_progreso,pendiente_usuario" }),
          columns: JSON.stringify(["code", "title", "status", "priority", "requester", "assignee", "slaDueAt"]),
          sortBy: "slaDueAt",
          sortDir: "asc",
          isShared: true,
        },
      ],
    });
  }
  // (v4.6.1, RF-145) Migración idempotente de bases existentes: la vista
  // «Mis abiertos asignados» sembrada antes de v4.6.1 no filtraba por
  // responsable. Se restaura la forma correcta SOLO si aún no lleva el token
  // @me — el nombre de la vista es el contrato: con ese nombre debe mostrar
  // los abiertos del responsable que la aplica.
  {
    const vistaMia = await db.savedView.findFirst({
      where: { name: "Mis abiertos asignados", entity: "ticket" },
    });
    if (vistaMia && !vistaMia.filters.includes("@me")) {
      await db.savedView.update({
        where: { id: vistaMia.id },
        data: {
          filters: JSON.stringify({
            status: "abierto,en_progreso,pendiente_usuario",
            assigneeId: "@me",
          }),
        },
      });
    }
  }

  // ---- Horario laboral del plan SLA por defecto ----
  {
    const plan =
      (await db.slaPlan.findFirst({ where: { name: { contains: "24" } }, orderBy: { sortOrder: "asc" } })) ??
      (await db.slaPlan.findFirst({ orderBy: { sortOrder: "asc" } }));
    if (plan && !plan.schedule) {
      await db.slaPlan.update({
        where: { id: plan.id },
        data: {
          schedule: JSON.stringify({
            timezone: "America/Guatemala",
            days: [1, 2, 3, 4, 5],
            start: "08:00",
            end: "17:00",
            holidays: [],
          }),
        },
      });
    }
  }
}
