/**
 * Nexo TI — Seed de datos demo realistas multi-sede (versión librería).
 * Reutilizable desde el CLI (`bun db/seed.ts`) y desde la API de administración
 * (POST /api/admin/data · acción "reset_demo"). Usa el cliente Prisma singleton.
 *
 * Contraseñas demo (hash scrypt):
 * - admin       → "NexoAdmin2025!"
 * - agente      → "NexoAgente2025!"
 * - solicitante → "NexoCliente2025!"
 */
import { createHash, randomBytes } from "node:crypto";
import { db } from "@/lib/db";
import { hashPassword } from "@/lib/nexoti/auth";
import { ensureRootAdmin } from "@/lib/nexoti/root-admin";
import { ensureOsCatalogSeeded, osSnapshot } from "@/lib/nexoti/os-catalog-seed"; // (v4.0, RF-68)
import { storeUpload } from "@/lib/nexoti/uploads"; // (v4.1, RF-72)
import sharp from "sharp";
import type { Asset, Prisma } from "@prisma/client";

const days = (n: number) => new Date(Date.now() + n * 86400000);
const pick = <T>(arr: T[], i: number) => arr[i % arr.length]!;

/** (v4.2, RF-83) Fecha del n-ésimo día LABORABLE desde start (0 = el propio
 *  start si es laborable). Salta sábados y domingos; aritmética UTC pura para
 *  que el corte ISO "YYYY-MM-DD" sea estable en la BD. n negativo = hacia atrás. */
const addWorkingDays = (start: Date, n: number): Date => {
  const d = new Date(start.getTime());
  while (d.getUTCDay() === 0 || d.getUTCDay() === 6) d.setUTCDate(d.getUTCDate() + 1);
  let remaining = Math.trunc(n);
  while (remaining > 0) {
    d.setUTCDate(d.getUTCDate() + 1);
    if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6) remaining -= 1;
  }
  while (remaining < 0) {
    d.setUTCDate(d.getUTCDate() - 1);
    if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6) remaining += 1;
  }
  return d;
};

/** (v4.1, RF-72) Foto demo generada (SVG→PNG) sellada con el código del activo:
 *  evidencia de entrega lista para visualizar sin subir nada manualmente. */
async function demoPhoto(code: string, title: string, subtitle: string, bg: string): Promise<string | null> {
  try {
    const svg = Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="900">` +
        `<rect width="1200" height="900" fill="${bg}"/>` +
        `<rect x="48" y="48" width="1104" height="804" rx="20" fill="none" stroke="rgba(255,255,255,0.28)" stroke-width="4"/>` +
        `<text x="600" y="150" font-family="Arial, Helvetica, sans-serif" font-size="34" fill="rgba(255,255,255,0.75)" text-anchor="middle">NEXO TI · Evidencia de entrega</text>` +
        `<text x="600" y="400" font-family="Arial, Helvetica, sans-serif" font-size="130" font-weight="bold" fill="#ffffff" text-anchor="middle">${code}</text>` +
        `<text x="600" y="480" font-family="Arial, Helvetica, sans-serif" font-size="42" fill="rgba(255,255,255,0.9)" text-anchor="middle">${title}</text>` +
        `<text x="600" y="545" font-family="Arial, Helvetica, sans-serif" font-size="28" fill="rgba(255,255,255,0.65)" text-anchor="middle">${subtitle}</text>` +
        `<text x="600" y="790" font-family="Arial, Helvetica, sans-serif" font-size="24" fill="rgba(255,255,255,0.5)" text-anchor="middle">Fotografía demostrativa generada por la semilla</text>` +
        `</svg>`
    );
    const png = await sharp(svg).png().toBuffer();
    const stored = await storeUpload({ buf: png, mime: "image/png", filename: `entrega-${code.toLowerCase()}.png` });
    return stored.url;
  } catch {
    return null; // la semilla jamás falla por las fotos demo
  }
}

/** Limpia las tablas de negocio en orden seguro (hijos primero). NO toca Setting ni Currency. */
async function cleanAll(): Promise<void> {
  // Chat (v3.0): primero adjuntos/mensajes, luego miembros y canales
  await db.chatAttachment.deleteMany();
  await db.chatMessage.deleteMany();
  await db.chatMember.deleteMany();
  await db.chatChannel.deleteMany();
  await db.activityLog.deleteMany();
  await db.ticketEvent.deleteMany();
  await db.ticketComment.deleteMany();
  await db.ticketTask.deleteMany();
  await db.ticketPresence.deleteMany();
  await db.ticketCollaborator.deleteMany();
  // Auto-relación de tickets fusionados: se nuliza antes de borrar en bloque
  await db.ticket.updateMany({ data: { mergedIntoId: null } });
  await db.ticket.deleteMany();
  await db.task.deleteMany();
  await db.project.deleteMany();
  await db.accessRequest.deleteMany();
  await db.license.deleteMany();
  await db.contract.deleteMany();
  await db.supplier.deleteMany();
  await db.infraItem.deleteMany();
  // v5.1 (RF-190..202) — inventario vivo: hijos estructurados primero, luego
  // los registros propios (AgentRegistry/InventorySnapshot con FK SetNull).
  await db.remoteConnectionLog.deleteMany();
  await db.costEvent.deleteMany();
  await db.lifecycleEvent.deleteMany();
  await db.mergeLog.deleteMany();
  await db.inventorySnapshot.deleteMany();
  await db.networkInterface.deleteMany();
  await db.softwareInstallation.deleteMany();
  await db.assetComponent.deleteMany();
  await db.agentRegistry.deleteMany();
  await db.asset.deleteMany();
  await db.emailLog.deleteMany();
  await db.notificationLog.deleteMany();
  await db.cannedResponse.deleteMany();
  await db.ticketFilter.deleteMany();
  await db.emailInbox.deleteMany();
  await db.issueUpdate.deleteMany();
  await db.issue.deleteMany();
  await db.savedView.deleteMany();
  await db.emailTemplate.deleteMany();
  await db.banRule.deleteMany();
  await db.kbArticle.deleteMany();
  await db.kbCategory.deleteMany();
  await db.organization.deleteMany();
  // El superadministrador root (usuario "administrador") NUNCA se elimina:
  // ni siquiera al recrear el dataset demo completo. Su contraseña ya cambiada
  // se respeta (ensureRootAdmin no la sobrescribe).
  await db.user.deleteMany({ where: { isRoot: false } });
  await db.department.deleteMany();
  await db.site.deleteMany();
  // (v4.0, RF-68) el reseed también reinicia el catálogo de SO a valores por defecto
  await db.osVersion.deleteMany();
  await db.osFamily.deleteMany();
}

/**
 * Recrea el dataset demo completo (sedes, departamentos, usuarios con contraseña,
 * activos, infraestructura, proyectos/tareas, proveedores/contratos/licencias,
 * tickets con eventos y comentarios, solicitudes de acceso y bitácora de actividad).
 * Devuelve un resumen con los conteos creados.
 */
export async function seedDemoData(): Promise<{ summary: Record<string, number> }> {
  await cleanAll();
  // Garantiza que el root exista tras el reseed (idempotente, sin tocar su password)
  const createdRoot = await ensureRootAdmin();
  // (v4.0, RF-68) catálogo de SO por defecto de la organización (misma semilla que
  // usa el bootstrap idempotente de GET /api/os-catalog — única fuente de verdad)
  await ensureOsCatalogSeeded();

  // ============ SEDES ============
  const sites = await Promise.all([
    db.site.create({ data: { code: "OC", name: "Oficinas Centrales", type: "oficina_central", address: "Av. Industrial 1200, Parque Industrial", city: "Monterrey" } }),
    db.site.create({ data: { code: "PL", name: "Planta de Producción", type: "planta", address: "Carretera Federal km 8.5", city: "Apodaca" } }),
    db.site.create({ data: { code: "S1", name: "Sucursal Norte", type: "sucursal", address: "Av. Constitución 450", city: "San Pedro" } }),
    db.site.create({ data: { code: "S2", name: "Sucursal Sur", type: "sucursal", address: "Blvd. Díaz Ordaz 88", city: "Guadalupe" } }),
  ]);
  const [oc, pl, s1, s2] = sites;

  // ============ DEPARTAMENTOS ============
  const deptData = [
    { name: "Dirección General", site: oc, manager: "Mtra. Ana Sofía Reyes" },
    { name: "Administración y Finanzas", site: oc, manager: "C.P. Jorge Medina" },
    { name: "Recursos Humanos", site: oc, manager: "Lic. Carmen Salas" },
    { name: "Ventas", site: oc, manager: "Ing. Raúl Castaños" },
    { name: "Compras", site: oc, manager: "Lic. Diana Ferrer" },
    { name: "Producción", site: pl, manager: "Ing. Luis Ocampo" },
    { name: "Calidad", site: pl, manager: "Ing. Marcela Ríos" },
    { name: "Mantenimiento", site: pl, manager: "Téc. Felipe Barrios" },
    { name: "Almacén", site: pl, manager: "Sr. Hugo Lara" },
    { name: "Atención a Clientes", site: s1, manager: "Lic. Paola Núñez" },
    { name: "Comercial Sur", site: s2, manager: "Lic. Ernesto Villa" },
  ];
  const depts = await Promise.all(deptData.map((d) =>
    db.department.create({ data: { name: d.name, siteId: d.site.id, manager: d.manager } })
  ));

  // ============ USUARIOS (con contraseña según rol + identidad 4FN v3.0) ============
  const passwordByRole: Record<string, string> = {
    admin: hashPassword("NexoAdmin2025!"),
    agente: hashPassword("NexoAgente2025!"),
    solicitante: hashPassword("NexoCliente2025!"),
  };
  /** username a partir del email: "ana.reyes@empresa.com" → "ana.reyes" */
  const usernameOf = (email: string) => email.split("@")[0]!.toLowerCase();
  /** split hispano: último token = apellido, resto = nombres */
  const splitName = (name: string): { firstName: string; lastName: string } => {
    const parts = name.trim().split(/\s+/);
    return { firstName: parts.slice(0, -1).join(" ") || name, lastName: parts[parts.length - 1] ?? "" };
  };
  const mkUser = (name: string, email: string, role: string, deptIdx: number, position: string, extras?: { extension?: string; employeeCode?: string }) => {
    const { firstName, lastName } = splitName(name);
    const celularCorp = `81${String(1000000 + Math.floor(Math.random() * 8999999))}`;
    return db.user.create({
      data: {
        name, email, role, position, password: passwordByRole[role]!,
        username: usernameOf(email),
        departmentId: depts[deptIdx]!.id,
        siteId: depts[deptIdx]!.siteId, phone: celularCorp,
        profile: {
          create: {
            firstName, lastName, jobTitle: position,
            employeeCode: extras?.employeeCode,
            extension: extras?.extension,
            officePhone: extras?.extension ? `+52 81 1234 ${extras.extension}` : null,
            hireDate: days(-(400 + Math.floor(Math.random() * 1500))),
            birthDate: days(-(9000 + Math.floor(Math.random() * 5000))),
          },
        },
        contacts: {
          create: [
            { type: "celular_corporativo", value: celularCorp, label: "Corporativo", isPrimary: true, isWhatsApp: Math.random() > 0.4 },
            ...(Math.random() > 0.35
              ? [{ type: "celular_personal", value: `81${String(2000000 + Math.floor(Math.random() * 7999999))}`, label: "Personal", isPrimary: false, isWhatsApp: true }]
              : []),
          ],
        },
      },
    });
  };

  const admin1 = await mkUser("Miguel Ángel Torres", "miguel.torres@empresa.com", "admin", 0, "Jefe de Informática", { extension: "1501", employeeCode: "EMP-0001" });
  const admin2 = await mkUser("Laura Jiménez", "laura.jimenez@empresa.com", "admin", 0, "Coordinadora TI", { extension: "1502", employeeCode: "EMP-0002" });
  const ag1 = await mkUser("Carlos Mendoza", "carlos.mendoza@empresa.com", "agente", 0, "Soporte N1", { extension: "1510", employeeCode: "EMP-0003" });
  const ag2 = await mkUser("Renata Aguilar", "renata.aguilar@empresa.com", "agente", 0, "Soporte N2", { extension: "1511", employeeCode: "EMP-0004" });
  const ag3 = await mkUser("Diego Fuentes", "diego.fuentes@empresa.com", "agente", 0, "Especialista Infraestructura", { extension: "1512", employeeCode: "EMP-0005" });
  const ag4 = await mkUser("Fernanda Rivas", "fernanda.rivas@empresa.com", "agente", 0, "Soporte N1 Sucursales", { extension: "1513", employeeCode: "EMP-0006" });
  const agents = [ag1, ag2, ag3, ag4];

  const solicitantes = await Promise.all([
    mkUser("Ana Sofía Reyes", "ana.reyes@empresa.com", "solicitante", 0, "Directora General"),
    mkUser("Jorge Medina", "jorge.medina@empresa.com", "solicitante", 1, "Gerente Finanzas"),
    mkUser("Carmen Salas", "carmen.salas@empresa.com", "solicitante", 2, "Gerente RH"),
    mkUser("Raúl Castaños", "raul.castanos@empresa.com", "solicitante", 3, "Gerente Ventas"),
    mkUser("Diana Ferrer", "diana.ferrer@empresa.com", "solicitante", 4, "Gerente Compras"),
    mkUser("Luis Ocampo", "luis.ocampo@empresa.com", "solicitante", 5, "Gerente Producción"),
    mkUser("Marcela Ríos", "marcela.rios@empresa.com", "solicitante", 6, "Gerente Calidad"),
    mkUser("Felipe Barrios", "felipe.barrios@empresa.com", "solicitante", 7, "Jefe Mantenimiento"),
    mkUser("Hugo Lara", "hugo.lara@empresa.com", "solicitante", 8, "Encargado Almacén"),
    mkUser("Paola Núñez", "paola.nunez@empresa.com", "solicitante", 9, "Gerente Atención"),
    mkUser("Ernesto Villa", "ernesto.villa@empresa.com", "solicitante", 10, "Gerente Comercial"),
    mkUser("Sofía Guerrero", "sofia.guerrero@empresa.com", "solicitante", 1, "Analista Contable"),
    mkUser("Pablo César Ortiz", "pablo.ortiz@empresa.com", "solicitante", 3, "Ejecutivo Ventas"),
    mkUser("Valeria Cruz", "valeria.cruz@empresa.com", "solicitante", 9, "Analista Servicio"),
    mkUser("Iván Herrera", "ivan.herrera@empresa.com", "solicitante", 5, "Supervisor Turno A"),
    mkUser("Karla Domínguez", "karla.dominguez@empresa.com", "solicitante", 2, "Analista RH"),
  ]);

  // ============ ORGANIZACIONES CLIENTE (v4.1.1, RF-76 — datos normalizados 4FN) ============
  // Cuentas demo con identificación tributaria (etiqueta dinámica según el país:
  // RFC en México vs CIF en España), datos de contacto y direcciones
  // multivaluadas en tabla propia (matriz / sucursal / almacén / fiscal).
  const orgs = await Promise.all([
    db.organization.create({
      data: {
        name: "Distribuidora del Norte, S.A. de C.V.", account: "ACC-1001",
        taxId: "NDN-850315-K7A", country: "MX", phone: "+52 81 2450 3300",
        email: "contacto@distnorte.mx", website: "https://www.distnorte.mx",
        notes: "Cuenta corporativa: distribuidora con sucursales en Monterrey y CDMX.",
        addresses: {
          create: [
            { label: "Matriz", line1: "Av. Constitución 2145 Ote.", line2: "Col. Centro, Edificio Corporativo DN, Piso 6", city: "Monterrey", state: "Nuevo León", postalCode: "64000", country: "MX", isDefault: true },
            { label: "Sucursal CDMX", line1: "Insurgentes Sur 1602", line2: "Col. Crédito Constructor", city: "Ciudad de México", state: "CDMX", postalCode: "03940", country: "MX", isDefault: false },
            { label: "Almacén", line1: "Carretera a Saltillo km 12.5", city: "Apodaca", state: "Nuevo León", postalCode: "66600", country: "MX", isDefault: false },
          ],
        },
      },
    }),
    db.organization.create({
      data: {
        name: "Textiles Quetzal, S.L.", account: "ACC-1002",
        taxId: "B-87654321", country: "ES", phone: "+34 963 210 087",
        email: "administracion@textilesquetzal.es", website: "https://textilesquetzal.es",
        notes: "Proveedor europeo de maquinaria de confección (facturación en EUR).",
        addresses: {
          create: [
            { label: "Fiscal", line1: "Carrer de la Indústria 112", line2: "Polígon Industrial Vara de Quart", city: "Valencia", state: "Comunidad Valenciana", postalCode: "46023", country: "ES", isDefault: true },
          ],
        },
      },
    }),
  ]);
  // Compras, Ventas y Contabilidad "pertenecen" a la cuenta Distribuidora del Norte
  await Promise.all([
    db.user.update({ where: { id: solicitantes[4]!.id }, data: { organizationId: orgs[0]!.id } }),
    db.user.update({ where: { id: solicitantes[3]!.id }, data: { organizationId: orgs[0]!.id } }),
    db.user.update({ where: { id: solicitantes[11]!.id }, data: { organizationId: orgs[0]!.id } }),
  ]);

  // ============ ACTIVOS ============
  const brands = { pc: ["Dell", "HP", "Lenovo"], laptop: ["Dell", "Lenovo", "HP", "Asus"], printer: ["HP", "Epson", "Brother"], net: ["Cisco", "TP-Link", "Ubiquiti"], phone: ["Cisco", "Yealink", "Grandstream"] };
  let astN = 0;
  const mkAsset = (data: Omit<Prisma.AssetUncheckedCreateInput, "code">) =>
    db.asset.create({ data: { ...data, code: `AST-${String(++astN).padStart(4, "0")}` } });

  const pcSpecs = (i: number) => JSON.stringify({ CPU: pick(["Intel i5-10400", "Intel i7-11700", "Ryzen 5 5600", "Intel i5-12400"], i), RAM: pick(["8 GB", "16 GB", "8 GB", "32 GB"], i), Disco: pick(["SSD 256 GB", "SSD 512 GB", "HDD 1 TB"], i), SO: pick(["Windows 11 Pro", "Windows 10 Pro", "Windows 11 Pro"], i), GPU: pick(["Intel UHD 630 (integrada)", "Intel UHD 730 (integrada)", "NVIDIA GeForce GT 1030", "AMD Radeon Vega 8 (integrada)"], i), Monitores: pick(["1× Dell P2422H 24", "2× Dell P2422H 24", "1× HP M24f", "2× Lenovo T22v-20"], i) });

  const assets: Asset[] = [];
  // Oficina central: 20 computadoras/laptops
  for (let i = 0; i < 14; i++) {
    assets.push(await mkAsset({
      type: "computadora", brand: pick(brands.pc, i), model: pick(["OptiPlex 3080", "ProDesk 400 G7", "ThinkCentre M70q"], i),
      serialNumber: `SN-OC-${1000 + i}`, specifications: pcSpecs(i), status: "en_uso",
      // (v4.0, RF-67/68) muestra de acceso remoto + SO estructurado en los primeros equipos
      ...(i === 0
        ? { remoteTool: "rustdesk", remoteId: "1 234 567 890", osInstalls: await osSnapshot("Windows", "11 Pro") }
        : {}),
      ...(i === 2
        ? { remoteTool: "rustdesk", remoteId: "1 987 654 321", osInstalls: await osSnapshot("Windows", "10 Pro") }
        : {}),
      purchaseDate: days(-300 - i * 40), purchaseCost: 14500 + (i % 4) * 1800, warrantyUntil: days(200 - i * 55),
      assignedToId: solicitantes[i % solicitantes.length]!.id, departmentId: depts[i % 5]!.id, siteId: oc.id, location: `Piso ${1 + (i % 3)}, Cubícula ${10 + i}`,
    }));
  }
  for (let i = 0; i < 8; i++) {
    assets.push(await mkAsset({
      type: "laptop", brand: pick(brands.laptop, i), model: pick(["Latitude 5420", "ThinkPad E14", "Pavilion 15"], i),
      serialNumber: `SN-OC-L${2000 + i}`, specifications: pcSpecs(i + 2), status: i === 7 ? "reparacion" : "en_uso",
      // (v4.0, RF-67/68) laptop dual: AnyDesk + Ubuntu; otra con Windows 11
      ...(i === 0
        ? { remoteTool: "anydesk", remoteId: "853 912 046", osInstalls: await osSnapshot("Linux", "Ubuntu 24.04 LTS") }
        : {}),
      ...(i === 1
        ? { remoteTool: "rustdesk", remoteId: "1 456 789 012", osInstalls: await osSnapshot("Windows", "11 Pro") }
        : {}),
      purchaseDate: days(-200 - i * 30), purchaseCost: 18500 + (i % 3) * 2500, warrantyUntil: days(300 - i * 40),
      assignedToId: solicitantes[(i + 8) % solicitantes.length]!.id, departmentId: depts[i % 5]!.id, siteId: oc.id, location: `Piso ${1 + (i % 2)}`,
    }));
  }
  // Impresoras OC
  for (let i = 0; i < 3; i++) {
    assets.push(await mkAsset({
      type: "impresora", brand: pick(brands.printer, i), model: pick(["LaserJet Pro M404", "EcoTank L5290", "HL-L2350DW"], i),
      serialNumber: `SN-OC-P${3000 + i}`, status: i === 1 ? "mantenimiento" : "en_uso",
      purchaseDate: days(-700 - i * 90), purchaseCost: 6800 + i * 1500, warrantyUntil: days(-30 + i * 20),
      departmentId: depts[i + 1]!.id, siteId: oc.id, location: "Área común",
    }));
  }
  // Planta: PCs industriales + PCs administración
  for (let i = 0; i < 10; i++) {
    assets.push(await mkAsset({
      type: "computadora", brand: pick(brands.pc, i + 1), model: pick(["OptiPlex 3070", "ProDesk 600 G5", "ThinkCentre M720q"], i),
      serialNumber: `SN-PL-${4000 + i}`, specifications: pcSpecs(i + 1), status: i === 9 ? "stock" : "en_uso",
      purchaseDate: days(-900 - i * 35), purchaseCost: 12800 + (i % 3) * 1500, warrantyUntil: days(-120 + i * 15),
      assignedToId: i < 8 ? solicitantes[11 + (i % 4)]!.id : null, departmentId: depts[5 + (i % 4)]!.id, siteId: pl.id, location: pick(["Oficina Producción", "Laboratorio Calidad", "Taller Mantenimiento", "Almacén"], i),
    }));
  }
  // Planta: servidores y red
  for (let i = 0; i < 3; i++) {
    assets.push(await mkAsset({
      type: "servidor", brand: "Dell", model: pick(["PowerEdge R450", "PowerEdge R650", "PowerEdge T350"], i),
      serialNumber: `SN-PL-S${5000 + i}`, specifications: JSON.stringify({ CPU: "Xeon Silver 4310", RAM: "64 GB", Discos: "RAID5 4x2TB SAS", SO: "Windows Server 2022" }),
      // (v4.0, RF-67/68) servidores con SO estructurado y RustDesk para soporte remoto
      osInstalls: await osSnapshot("Windows", pick(["Server 2022", "Server 2019", "Server 2016"], i)),
      ...(i === 0 ? { remoteTool: "rustdesk", remoteId: "1 112 223 334" } : {}),
      status: "en_uso", purchaseDate: days(-1000 - i * 60), purchaseCost: 88000 + i * 12000, warrantyUntil: days(400 - i * 100),
      departmentId: depts[0]!.id, siteId: pl.id, location: "Rack principal CPD",
    }));
  }
  for (let i = 0; i < 6; i++) {
    assets.push(await mkAsset({
      type: "equipo_red", brand: pick(brands.net, i), model: pick(["Catalyst 2960-X", "Archer A7", "UniFi Switch 24"], i),
      serialNumber: `SN-PL-N${6000 + i}`, status: "en_uso", purchaseDate: days(-800 - i * 45), purchaseCost: 9500 + i * 3200,
      warrantyUntil: days(-200 + i * 60), departmentId: depts[0]!.id, siteId: i < 4 ? pl.id : oc.id, location: i < 4 ? "Rack planta" : "Rack OC",
    }));
  }
  // Sucursales
  for (let i = 0; i < 6; i++) {
    assets.push(await mkAsset({
      type: i < 4 ? "computadora" : "laptop", brand: pick(brands.pc, i), model: "OptiPlex 3090",
      serialNumber: `SN-S1-${7000 + i}`, specifications: pcSpecs(i + 3), status: "en_uso",
      purchaseDate: days(-450 - i * 25), purchaseCost: 13900 + i * 900, warrantyUntil: days(100 - i * 25),
      assignedToId: solicitantes[9 + (i % 6)]!.id, departmentId: depts[9 + (i % 2)]!.id, siteId: i < 4 ? s1.id : s2.id, location: "Mostrador / Oficina",
    }));
  }
  for (let i = 0; i < 4; i++) {
    assets.push(await mkAsset({
      type: "telefono", brand: pick(brands.phone, i), model: pick(["CP-7841", "T31G", "GRP2601"], i),
      serialNumber: `SN-S-${8000 + i}`, status: "en_uso", purchaseDate: days(-600 - i * 40), purchaseCost: 3400 + i * 600,
      warrantyUntil: days(-90 + i * 45), departmentId: depts[9]!.id, siteId: i < 2 ? s1.id : s2.id, location: "Recepción",
    }));
  }
  // Activo extraviado y dados de baja
  assets.push(await mkAsset({ type: "laptop", brand: "HP", model: "ProBook 450 G8", serialNumber: "SN-OC-L2099", status: "perdida", purchaseDate: days(-800), purchaseCost: 16500, siteId: s1.id, notes: "Extraviado en traslado; acta administrativa levantada" }));
  assets.push(await mkAsset({ type: "impresora", brand: "HP", model: "LaserJet P1102", serialNumber: "SN-OC-P3999", status: "baja", purchaseDate: days(-2200), purchaseCost: 4200, siteId: oc.id, notes: "Fuera de soporte, sustituida" }));

  // (v4.1, RF-72) fotos demo: evidencia de entrega con sello del código real del activo
  const bySerial = (sn: string) => assets.find((a) => a.serialNumber === sn);
  const demoPhotos: Array<[string, string, string, string]> = [
    ["SN-OC-1000", "Computadora de escritorio", "Sede Central · accesorios completos · condición excelente", "#1e3a5f"],
    ["SN-OC-L2000", "Laptop con maletín", "Sede Central · cargador y dock incluidos", "#14532d"],
    ["SN-PL-S5000", "Servidor en rack CPD", "Planta · etiquetado y cableado verificado", "#3f2a04"],
  ];
  for (const [sn, title, subtitle, bg] of demoPhotos) {
    const target = bySerial(sn);
    if (!target) continue;
    const url = await demoPhoto(target.code, title, subtitle, bg);
    if (url) await db.asset.update({ where: { id: target.id }, data: { images: JSON.stringify([url]) } });
  }

  // ============ PROVEEDORES ============
  const suppliers = await Promise.all([
    db.supplier.create({ data: { name: "TechDistribuciones del Norte", type: "hardware", contactName: "Roberto Anaya", email: "ventas@techdist.com.mx", phone: "81-1234-5600" } }),
    db.supplier.create({ data: { name: "SoftLicencias MX", type: "software", contactName: "Mariana Solís", email: "mariana@softlic.mx", phone: "55-5533-2211" } }),
    db.supplier.create({ data: { name: "Telecom Empresarial Total", type: "internet", contactName: "Héctor Ramírez", email: "hector.ramirez@tet.com.mx", phone: "81-8787-6565" } }),
    db.supplier.create({ data: { name: "Servicios Administrados CloudTech", type: "servicios", contactName: "Adriana Peña", email: "apena@cloudtech.mx", phone: "55-2020-4040" } }),
    db.supplier.create({ data: { name: "Maintech Soluciones", type: "servicios", contactName: "Ing. Samuel Ortiz", email: "sortiz@maintech.com", phone: "81-4141-8080" } }),
    db.supplier.create({ data: { name: "OfficeMax Empresarial", type: "hardware", contactName: "Lourdes Vega", email: "lvega@officemax-emp.mx", phone: "81-3030-7070" } }),
  ]);

  // ============ CONTRATOS ============
  const contracts = await Promise.all([
    db.contract.create({ data: { supplierId: suppliers[2]!.id, name: "Enlace dedicado 200 Mbps Planta", type: "internet", contractNumber: "TET-2023-118", startDate: days(-700), endDate: days(25), cost: 14500, billingCycle: "mensual", status: "activo", nextRenewalAt: days(25), notes: "Incluye IP fija y monitoreo 24/7" } }),
    db.contract.create({ data: { supplierId: suppliers[2]!.id, name: "Enlace dedicado 100 Mbps Oficinas Centrales", type: "internet", contractNumber: "TET-2023-119", startDate: days(-700), endDate: days(25), cost: 9800, billingCycle: "mensual", status: "activo", nextRenewalAt: days(25) } }),
    db.contract.create({ data: { supplierId: suppliers[1]!.id, name: "Licenciamiento Microsoft 365 Business Premium", type: "licencia", contractNumber: "SL-M365-2024", startDate: days(-330), endDate: days(12), cost: 196800, billingCycle: "anual", status: "activo", nextRenewalAt: days(12), notes: "65 usuarios" } }),
    db.contract.create({ data: { supplierId: suppliers[1]!.id, name: "Licencias SAP Business One", type: "licencia", contractNumber: "SAP-B1-2022", startDate: days(-1400), endDate: days(180), cost: 342000, billingCycle: "anual", status: "activo", nextRenewalAt: days(180) } }),
    db.contract.create({ data: { supplierId: suppliers[4]!.id, name: "Mantenimiento preventivo de equipos de cómputo", type: "soporte", contractNumber: "MT-2024-77", startDate: days(-200), endDate: days(45), cost: 78000, billingCycle: "anual", status: "activo", nextRenewalAt: days(45) } }),
    db.contract.create({ data: { supplierId: suppliers[3]!.id, name: "Respaldo en la nube 5 TB", type: "servicio", contractNumber: "CT-BKP-556", startDate: days(-400), endDate: days(-10), cost: 36000, billingCycle: "anual", status: "vencido", notes: "Pendiente renovación aprobada por dirección" } }),
    db.contract.create({ data: { supplierId: suppliers[3]!.id, name: "Soporte SAP Business One", type: "soporte", contractNumber: "CT-SAP-331", startDate: days(-250), endDate: days(115), cost: 120000, billingCycle: "anual", status: "activo", nextRenewalAt: days(115) } }),
    db.contract.create({ data: { supplierId: suppliers[0]!.id, name: "Garantía extendida servidores PowerEdge", type: "garantia", contractNumber: "TD-GAR-908", startDate: days(-600), endDate: days(90), cost: 45000, billingCycle: "unico", status: "activo", nextRenewalAt: days(90) } }),
    db.contract.create({ data: { supplierId: suppliers[5]!.id, name: "Suministro de consumibles impresión", type: "servicio", contractNumber: "OM-2024-12", startDate: days(-100), endDate: days(265), cost: 4200, billingCycle: "mensual", status: "activo", nextRenewalAt: days(265) } }),
  ]);

  // ============ LICENCIAS ============
  await Promise.all([
    db.license.create({ data: { softwareName: "Microsoft 365 Business Premium", type: "por_usuario", totalSeats: 65, usedSeats: 58, purchaseDate: days(-330), expiresAt: days(12), cost: 3028, supplierId: suppliers[1]!.id, contractId: contracts[2]!.id } }),
    db.license.create({ data: { softwareName: "SAP Business One", type: "por_usuario", totalSeats: 20, usedSeats: 17, purchaseDate: days(-1400), expiresAt: days(180), cost: 17100, supplierId: suppliers[1]!.id, contractId: contracts[3]!.id } }),
    db.license.create({ data: { softwareName: "Adobe Creative Cloud", type: "por_usuario", totalSeats: 4, usedSeats: 3, purchaseDate: days(-280), expiresAt: days(50), cost: 9600, supplierId: suppliers[1]!.id } }),
    db.license.create({ data: { softwareName: "Antivirus Empresarial ESET", type: "por_dispositivo", totalSeats: 80, usedSeats: 74, purchaseDate: days(-150), expiresAt: days(215), cost: 560, supplierId: suppliers[1]!.id } }),
    db.license.create({ data: { softwareName: "AutoCAD LT", type: "por_usuario", totalSeats: 5, usedSeats: 5, purchaseDate: days(-500), expiresAt: days(-5), cost: 12500, supplierId: suppliers[1]!.id, notes: "Licencias vencidas — solicitud de renovación en proceso" } }),
    db.license.create({ data: { softwareName: "TeamViewer Corporate", type: "volumen", totalSeats: 10, usedSeats: 6, purchaseDate: days(-190), expiresAt: days(175), cost: 8900, supplierId: suppliers[3]!.id } }),
  ]);

  // ============ INFRAESTRUCTURA ============
  const srvApp = await db.infraItem.create({ data: { name: "SRV-APP-01 (Servidor de aplicaciones)", kind: "servidor", environment: "produccion", criticality: "critica", status: "operativo", host: "srv-app-01.empresa.local", ipAddress: "10.0.1.10", provider: "Dell", version: "Windows Server 2022", responsibleUserId: ag3.id, siteId: pl.id, lastBackupAt: days(-1), recoveryProcedure: "Restaurar imagen Veeam + validar servicios IIS", notes: "Alberga SAP B1 y aplicaciones internas" } });
  const srvDb = await db.infraItem.create({ data: { name: "SRV-DB-01 (Servidor de bases de datos)", kind: "servidor", environment: "produccion", criticality: "critica", status: "operativo", host: "srv-db-01.empresa.local", ipAddress: "10.0.1.11", provider: "Dell", version: "Windows Server 2022 + SQL Server 2019", responsibleUserId: ag3.id, siteId: pl.id, lastBackupAt: days(-0.4), recoveryProcedure: "Restaurar full+dif via Veeam; verificar integridad DB", notes: "SQL Server 2019 Always-On" } });
  const nas = await db.infraItem.create({ data: { name: "NAS-01 Almacenamiento central", kind: "almacenamiento", environment: "produccion", criticality: "alta", status: "operativo", host: "nas-01.empresa.local", ipAddress: "10.0.1.20", provider: "Synology", version: "DSM 7.2", responsibleUserId: ag3.id, siteId: pl.id, lastBackupAt: days(-0.2), notes: "4 TB RAID10 + respaldo externo" } });
  const fw = await db.infraItem.create({ data: { name: "Firewall perimetral FortiGate", kind: "equipo_red", environment: "produccion", criticality: "critica", status: "operativo", host: "fw.empresa.com", ipAddress: "200.33.x.x", provider: "Fortinet", version: "FortiOS 7.4", responsibleUserId: ag3.id, supplierId: suppliers[4]!.id, siteId: pl.id, notes: "UTM + VPN sitio a sitio a sucursales" } });
  await db.infraItem.create({ data: { name: "Switch núcleo planta", kind: "equipo_red", environment: "produccion", criticality: "alta", status: "operativo", provider: "Cisco", version: "IOS 15.2", responsibleUserId: ag3.id, siteId: pl.id } });
  await db.infraItem.create({ data: { name: "Switch distribución OC", kind: "equipo_red", environment: "produccion", criticality: "media", status: "degradado", provider: "TP-Link", responsibleUserId: ag3.id, siteId: oc.id, notes: "Puerto 12 con errores CRC — reemplazo programado" } });
  const sap = await db.infraItem.create({ data: { name: "SAP Business One (Producción)", kind: "aplicacion", environment: "produccion", criticality: "critica", status: "operativo", version: "10.0 PL28", responsibleUserId: admin1.id, supplierId: suppliers[3]!.id, siteId: pl.id, parentId: srvApp.id, notes: "Sistema ERP principal de la empresa" } });
  const sqlSap = await db.infraItem.create({ data: { name: "SQL Server — instancia SAP", kind: "base_datos", environment: "produccion", criticality: "critica", status: "operativo", host: "srv-db-01.empresa.local\\SAP", version: "SQL Server 2019", responsibleUserId: ag3.id, siteId: pl.id, parentId: srvDb.id, lastBackupAt: days(-0.4) } });
  await db.infraItem.create({ data: { name: "Microsoft Exchange Server (Correo)", kind: "servicio", environment: "produccion", criticality: "alta", status: "operativo", host: "mail.empresa.com", provider: "Microsoft", version: "Exchange 2019", responsibleUserId: ag2.id, siteId: pl.id, parentId: srvApp.id, notes: "Buzos 65" } });
  await db.infraItem.create({ data: { name: "Dominio empresa.com", kind: "dominio", environment: "produccion", criticality: "alta", status: "operativo", provider: "MarkMonitor", responsibleUserId: admin2.id, notes: "Renovación automática activada" } });
  await db.infraItem.create({ data: { name: "Certificado SSL wildcard *.empresa.com", kind: "certificado", environment: "produccion", criticality: "alta", status: "operativo", provider: "DigiCert", responsibleUserId: admin2.id, certificateExpiresAt: days(18), notes: "Renovación en proceso con proveedor" } });
  await db.infraItem.create({ data: { name: "Certificado SSL SAP portal", kind: "certificado", environment: "produccion", criticality: "media", status: "operativo", provider: "DigiCert", responsibleUserId: admin2.id, certificateExpiresAt: days(55) } });
  await db.infraItem.create({ data: { name: "Zona DNS externa empresa.com", kind: "dns", environment: "produccion", criticality: "media", status: "operativo", provider: "Cloudflare", responsibleUserId: admin2.id, parentId: srvApp.id } });
  await db.infraItem.create({ data: { name: "Hosting web institucional", kind: "hosting", environment: "produccion", criticality: "baja", status: "operativo", provider: "Hostinger", responsibleUserId: ag2.id } });
  await db.infraItem.create({ data: { name: "Respaldo en la nube Veeam Cloud Connect", kind: "nube", environment: "produccion", criticality: "alta", status: "mantenimiento", provider: "CloudTech", responsibleUserId: ag3.id, supplierId: suppliers[3]!.id, lastBackupAt: days(-3), notes: "Contrato vencido — renovación pendiente de aprobación" } });
  await db.infraItem.create({ data: { name: "Enlace dedicado Planta 200 Mbps", kind: "enlace", environment: "produccion", criticality: "critica", status: "operativo", provider: "Telecom Empresarial Total", responsibleUserId: ag3.id, supplierId: suppliers[2]!.id, siteId: pl.id } });
  await db.infraItem.create({ data: { name: "Enlace dedicado OC 100 Mbps", kind: "enlace", environment: "produccion", criticality: "alta", status: "degradado", provider: "Telecom Empresarial Total", responsibleUserId: ag3.id, supplierId: suppliers[2]!.id, siteId: oc.id, notes: "Latencia elevada intermitente reportada por proveedor" } });
  await db.infraItem.create({ data: { name: "Enlace DLS Sucursal Norte", kind: "enlace", environment: "produccion", criticality: "media", status: "operativo", provider: "Telmex", responsibleUserId: ag4.id, siteId: s1.id } });
  await db.infraItem.create({ data: { name: "Servidor de pruebas (Staging)", kind: "vm", environment: "staging", criticality: "baja", status: "operativo", host: "vm-stg-01.empresa.local", provider: "VMware ESXi", responsibleUserId: ag2.id, siteId: pl.id, parentId: srvApp.id } });
  await db.infraItem.create({ data: { name: "SAP Business One (Staging)", kind: "aplicacion", environment: "staging", criticality: "baja", status: "operativo", version: "10.0 PL28", responsibleUserId: admin1.id, siteId: pl.id, notes: "Ambiente de pruebas para actualizaciones" } });

  // ============ PROYECTOS ============
  const prj1 = await db.project.create({ data: { code: "PRJ-0001", name: "Migración Microsoft 365 → nuevo tenant", description: "Consolidación del correo corporativo y migración de buzones al nuevo tenant con dominio actualizado.", status: "activo", priority: "alta", managerId: admin2.id, startDate: days(-45), endDate: days(30), progress: 40, siteId: oc.id } });
  const prj2 = await db.project.create({ data: { code: "PRJ-0002", name: "Renovación de equipos de cómputo 2026", description: "Sustitución de 18 equipos con antigüedad mayor a 4 años en oficinas centrales y planta.", status: "planificacion", priority: "media", managerId: admin1.id, startDate: days(15), endDate: days(150), progress: 10, siteId: oc.id } });
  const prj3 = await db.project.create({ data: { code: "PRJ-0003", name: "Implementación showroom sucursal Sur", description: "Infraestructura tecnológica para nuevo showroom: red, CCTV, puntos de venta y conectividad.", status: "activo", priority: "alta", managerId: ag4.id, startDate: days(-20), endDate: days(40), progress: 55, siteId: s2.id } });
  const prj4 = await db.project.create({ data: { code: "PRJ-0004", name: "Actualización SAP B1 PL26 → PL30", description: "Actualización de patch level de SAP Business One con pruebas en staging y plan de reversión.", status: "activo", priority: "critica", managerId: admin1.id, startDate: days(-10), endDate: days(20), progress: 25, siteId: pl.id } });
  await db.project.create({ data: { code: "PRJ-0005", name: "Auditoría de seguridad interna", description: "Revisión de accesos, permisos y vulnerabilidades de la infraestructura.", status: "completado", priority: "media", managerId: ag3.id, startDate: days(-120), endDate: days(-60), progress: 100, siteId: oc.id } });

  // ============ TAREAS ============
  // title es obligatorio; el resto de campos usa los defaults del esquema (tarea/pendiente/media/única)
  const mkTask = (data: Prisma.TaskUncheckedCreateInput) => db.task.create({ data });
  await mkTask({ title: "Mantenimiento preventivo — laptops gerenciales OC", type: "mantenimiento_preventivo", status: "hecha", assigneeId: ag1.id, dueDate: days(-8), completedAt: days(-9), hoursSpent: 6, recurrence: "trimestral", assetId: assets[14]!.id, siteId: oc.id });
  await mkTask({ title: "Limpieza física y revisión — servidores rack planta", type: "mantenimiento_preventivo", status: "pendiente", assigneeId: ag3.id, dueDate: days(6), recurrence: "trimestral", assetId: assets[35]!.id, siteId: pl.id });
  await mkTask({ title: "Respaldo completo mensual — servidor de BD", type: "respaldo", status: "hecha", assigneeId: ag3.id, dueDate: days(-2), completedAt: days(-2), hoursSpent: 2, recurrence: "mensual", infraItemId: srvDb.id, siteId: pl.id });
  await mkTask({ title: "Respaldo completo mensual — NAS", type: "respaldo", status: "pendiente", assigneeId: ag3.id, dueDate: days(-1), recurrence: "mensual", infraItemId: nas.id, siteId: pl.id, priority: "alta" });
  await mkTask({ title: "Prueba de restauración — base de datos SAP", type: "prueba_restauracion", status: "en_progreso", assigneeId: ag3.id, dueDate: days(3), recurrence: "trimestral", infraItemId: sqlSap.id, siteId: pl.id });
  await mkTask({ title: "Parcheo mensual Windows Server — enero", type: "parcheo", status: "pendiente", assigneeId: ag2.id, dueDate: days(4), recurrence: "mensual", infraItemId: srvApp.id, siteId: pl.id });
  await mkTask({ title: "Revisión de firewall — reglas y firmware", type: "revision_seguridad", status: "pendiente", assigneeId: ag3.id, dueDate: days(-3), recurrence: "trimestral", infraItemId: fw.id, siteId: pl.id, priority: "alta" });
  await mkTask({ title: "Renovación de certificado SSL wildcard", type: "tarea", status: "en_progreso", assigneeId: admin2.id, dueDate: days(15), priority: "alta", recurrence: "unica" });
  await mkTask({ title: "Levantamiento de requerimientos showroom Sur", type: "tarea", status: "hecha", assigneeId: ag4.id, dueDate: days(-15), completedAt: days(-16), hoursSpent: 8, projectId: prj3.id, siteId: s2.id });
  await mkTask({ title: "Instalación de cableado estructurado showroom", type: "tarea", status: "en_progreso", assigneeId: ag4.id, dueDate: days(10), hoursSpent: 12, projectId: prj3.id, siteId: s2.id });
  await mkTask({ title: "Pruebas de migración de buzones piloto", type: "tarea", status: "en_progreso", assigneeId: admin2.id, dueDate: days(5), hoursSpent: 10, projectId: prj1.id });
  await mkTask({ title: "Snapshot previo y plan de reversión", type: "tarea", status: "hecha", assigneeId: ag3.id, dueDate: days(-5), completedAt: days(-6), hoursSpent: 4, projectId: prj4.id });
  await mkTask({ title: "Actualizar SAP B1 en ambiente staging", type: "tarea", status: "en_progreso", assigneeId: ag2.id, dueDate: days(2), priority: "alta", projectId: prj4.id });
  await mkTask({ title: "Sondeo de precios equipos nuevos (3 cotizaciones)", type: "tarea", status: "pendiente", assigneeId: admin2.id, dueDate: days(8), projectId: prj2.id });
  await mkTask({ title: "Inventario físico de activos — Sucursal Norte", type: "tarea", status: "pendiente", assigneeId: ag4.id, dueDate: days(-2), priority: "media", siteId: s1.id });
  await mkTask({ title: "Revisión de accesos y permisos — usuario semestral", type: "revision_seguridad", status: "hecha", assigneeId: admin2.id, dueDate: days(-30), completedAt: days(-31), hoursSpent: 5, recurrence: "semestral" });
  await mkTask({ title: "Mantenimiento preventivo — impresoras planta", type: "mantenimiento_preventivo", status: "bloqueada", assigneeId: ag1.id, dueDate: days(-1), recurrence: "trimestral", notes: "Bloqueada: falta autorización de compra de insumos" });
  await mkTask({ title: "Actualización de antivirus — clientes y servidores", type: "parcheo", status: "hecha", assigneeId: ag2.id, dueDate: days(-12), completedAt: days(-12), hoursSpent: 3, recurrence: "mensual" });

  // ============ PLANIFICACIÓN v4.2 (RF-83): cronogramas demo para el Gantt ============
  // PRJ-0006 «Implantación de red corporativa»: ejemplo §4.2 del SPEC — 7 tareas
  // (A–G) con dependencias FS, CPM completo y línea base fijada (con un desvío
  // visible en B). PRJ-0007 «Migración de correo (legacy)»: proyecto heredado sin
  // duraciones ni dependencias → modo degradado v4.1 (barras de 1 día ancladas al
  // vencimiento). El arranque es el LUNES de hace 2 semanas para que el marcador
  // de "hoy" caiga en medio del cronograma en las demos.
  const redStart = new Date(); // día laborable 0 del cronograma de red
  redStart.setUTCHours(0, 0, 0, 0);
  redStart.setUTCDate(redStart.getUTCDate() - ((redStart.getUTCDay() + 6) % 7) - 14);

  const prj6 = await db.project.create({
    data: {
      code: "PRJ-0006", name: "Implantación de red corporativa",
      description: "Renovación integral de la red LAN/WLAN de oficinas centrales: kick-off, inventario, diseño de arquitectura, adquisición de equipo, despliegue y go-live (cronograma de referencia del módulo de planificación v4.2).",
      status: "activo", priority: "alta", managerId: admin1.id,
      startDate: redStart, endDate: addWorkingDays(redStart, 21),
      progress: 34, siteId: oc.id, workingDays: "1,2,3,4,5", budgetBAC: 485000,
      hourlyRate: 250, // EVM v4.3: tarifa h-hombre (Q/h) — AC de tareas sin actualCost = hoursSpent × tarifa
    },
  });

  // Tareas A–G (duración en días laborables; dueDate = su fecha EF). Índices
  // laborables ES→EF del CPM: A 0→2 · B 2→7 · C 2→6 · D 7→13 · E 13→18 · F 18→21 · G 21.
  // PERT/EVM v4.3: o/m/p en la misma unidad que durationValue (días) y costos
  // laborales por tarea (BAC operativo = Σ budgetCost ≈ 53.5k Q de mano de obra,
  // aparte del budgetBAC declarado de 485k Q que incluye el equipo de red).
  const redA = await mkTask({ title: "Kickoff del proyecto", type: "tarea", status: "hecha", assigneeId: admin1.id, projectId: prj6.id, siteId: oc.id, durationValue: 2, durationUnit: "dias", progressPct: 100, actualStart: redStart, dueDate: addWorkingDays(redStart, 1), completedAt: addWorkingDays(redStart, 1), hoursSpent: 14, optimistic: 1, mostLikely: 2, pessimistic: 3, budgetCost: 4000, actualCost: 3700 });
  const redB = await mkTask({ title: "Inventario de activos de red", type: "tarea", status: "hecha", assigneeId: admin1.id, projectId: prj6.id, siteId: oc.id, durationValue: 5, durationUnit: "dias", progressPct: 100, actualStart: addWorkingDays(redStart, 2), dueDate: addWorkingDays(redStart, 6), completedAt: addWorkingDays(redStart, 6), hoursSpent: 36, optimistic: 3, mostLikely: 5, pessimistic: 8, budgetCost: 11000 });
  const redC = await mkTask({ title: "Diseño de arquitectura", type: "tarea", status: "en_progreso", assigneeId: ag3.id, projectId: prj6.id, siteId: oc.id, durationValue: 4, durationUnit: "dias", progressPct: 40, actualStart: addWorkingDays(redStart, 2), dueDate: addWorkingDays(redStart, 5), hoursSpent: 12, optimistic: 3, mostLikely: 4, pessimistic: 6, budgetCost: 9000 });
  const redD = await mkTask({ title: "Compra de equipo de red", type: "tarea", status: "pendiente", assigneeId: ag3.id, projectId: prj6.id, siteId: oc.id, durationValue: 6, durationUnit: "dias", dueDate: addWorkingDays(redStart, 12), optimistic: 4, mostLikely: 6, pessimistic: 10, budgetCost: 12500 });
  const redE = await mkTask({ title: "Configuración e implantación", type: "tarea", status: "pendiente", assigneeId: ag2.id, projectId: prj6.id, siteId: oc.id, durationValue: 5, durationUnit: "dias", dueDate: addWorkingDays(redStart, 17), optimistic: 4, mostLikely: 5, pessimistic: 7, budgetCost: 10500 });
  const redF = await mkTask({ title: "Pruebas y validación", type: "tarea", status: "pendiente", assigneeId: ag2.id, projectId: prj6.id, siteId: oc.id, durationValue: 3, durationUnit: "dias", dueDate: addWorkingDays(redStart, 20), optimistic: 2, mostLikely: 3, pessimistic: 5, budgetCost: 6500 });
  const redG = await mkTask({ title: "Go-live", type: "tarea", status: "pendiente", assigneeId: admin1.id, projectId: prj6.id, siteId: oc.id, isMilestone: true, dueDate: addWorkingDays(redStart, 21) });

  // Grafo de dependencias (todas FS, lag 0): A→B, A→C, B→D, C→E, D→E, E→F, F→G.
  const redEdges: Array<[string, string]> = [
    [redA.id, redB.id], [redA.id, redC.id], [redB.id, redD.id], [redC.id, redE.id],
    [redD.id, redE.id], [redE.id, redF.id], [redF.id, redG.id],
  ];
  await Promise.all(redEdges.map(([predecessorId, successorId]) =>
    db.taskDependency.create({ data: { predecessorId, successorId, type: "FS", lagDays: 0, projectId: prj6.id } }),
  ));

  // Línea base del proyecto 1: ES/EF del CPM (fin inclusivo = EF−1)… salvo B, cuya
  // base se fijó 1 día laborable ANTES de lo planificado (plan 2→6, base 1→5) para
  // dejar un desvío visible frente al cronograma recalculado al vuelo.
  await Promise.all([
    db.task.update({ where: { id: redA.id }, data: { baselineStart: addWorkingDays(redStart, 0), baselineFinish: addWorkingDays(redStart, 1) } }),
    db.task.update({ where: { id: redB.id }, data: { baselineStart: addWorkingDays(redStart, 1), baselineFinish: addWorkingDays(redStart, 5) } }),
    db.task.update({ where: { id: redC.id }, data: { baselineStart: addWorkingDays(redStart, 2), baselineFinish: addWorkingDays(redStart, 5) } }),
    db.task.update({ where: { id: redD.id }, data: { baselineStart: addWorkingDays(redStart, 7), baselineFinish: addWorkingDays(redStart, 12) } }),
    db.task.update({ where: { id: redE.id }, data: { baselineStart: addWorkingDays(redStart, 13), baselineFinish: addWorkingDays(redStart, 17) } }),
    db.task.update({ where: { id: redF.id }, data: { baselineStart: addWorkingDays(redStart, 18), baselineFinish: addWorkingDays(redStart, 20) } }),
    db.task.update({ where: { id: redG.id }, data: { baselineStart: addWorkingDays(redStart, 21), baselineFinish: addWorkingDays(redStart, 21) } }),
    db.project.update({ where: { id: prj6.id }, data: { baselineLockedAt: new Date() } }),
  ]);

  // PRJ-0007 — proyecto LEGACY en modo degradado: tareas SIN durationValue y SIN
  // dependencias, solo dueDate (una ya vencida). El Gantt v4.1 las dibuja como
  // barras de 1 día ancladas al vencimiento hasta que se planifiquen.
  const prj7 = await db.project.create({
    data: {
      code: "PRJ-0007", name: "Migración de correo (legacy)",
      description: "Cierre del sistema de correo heredado tras la migración al nuevo tenant. Tareas importadas sin planificación v4.2: sin duración ni dependencias, únicamente fecha límite.",
      status: "planificacion", priority: "media", managerId: admin2.id,
      startDate: days(-12), endDate: days(25), progress: 10, siteId: oc.id,
    },
  });
  await mkTask({ title: "Exportar buzones a PST", type: "tarea", status: "pendiente", assigneeId: ag2.id, projectId: prj7.id, dueDate: days(-3), notes: "Tarea heredada sin duración planificada: el Gantt la muestra como barra de 1 día (modo degradado)" });
  await mkTask({ title: "Inventario de listas de distribución y alias", type: "tarea", status: "en_progreso", assigneeId: ag2.id, projectId: prj7.id, dueDate: days(4), hoursSpent: 5 });
  await mkTask({ title: "Comunicar corte del sistema legacy a usuarios", type: "tarea", status: "pendiente", assigneeId: admin2.id, projectId: prj7.id, dueDate: days(12) });
  await mkTask({ title: "Desactivar servidor de correo legacy", type: "tarea", status: "pendiente", assigneeId: ag3.id, projectId: prj7.id, dueDate: days(22) });

  // ============ TICKETS ============
  const SLA: Record<string, number> = { critica: 4, alta: 8, media: 24, baja: 72 };
  const ticketSeeds: Array<{
    type: string; category: string; title: string; description: string; priority: string; status: string;
    req: number; ag?: number; assetIdx?: number; siteIdx: number; deptIdx: number; createdDaysAgo: number;
    respondHrs?: number | null; resolveHrs?: number | null;
    // v4.5.0 (RF-124a): ejes ITIL (urgencia×impacto) en una muestra variada de
    // tickets demo — alineados con la matriz por defecto para que el detalle
    // muestre la sugerencia de prioridad coherente con la prioridad guardada.
    urgency?: string; impact?: string;
  }> = [
    { type: "incidente", category: "sap", title: "SAP Business One no responde al iniciar sesión", description: "Al abrir SAP aparece 'No se pudo conectar con el servidor'. Impacta facturación.", priority: "critica", status: "en_progreso", req: 1, ag: 3, siteIdx: 1, deptIdx: 1, createdDaysAgo: 0.2, respondHrs: 0.3, urgency: "critica", impact: "alta" },
    { type: "incidente", category: "hardware", title: "Computadora no enciende — Gerencia de Ventas", description: "El equipo no da señal de video ni enciende el LED de power.", priority: "alta", status: "abierto", req: 3, assetIdx: 3, siteIdx: 0, deptIdx: 3, createdDaysAgo: 0.5, urgency: "alta", impact: "media" },
    { type: "incidente", category: "red", title: "Internet intermitente en planta — área de calidad", description: "La conexión se cae cada 10 minutos aproximadamente.", priority: "alta", status: "en_progreso", req: 6, ag: 2, siteIdx: 1, deptIdx: 6, createdDaysAgo: 1, respondHrs: 1.5 },
    { type: "solicitud", category: "software", title: "Instalación de AutoCAD LT en equipo nuevo", description: "Se requiere instalar AutoCAD LT con la licencia corporativa.", priority: "media", status: "abierto", req: 5, siteIdx: 0, deptIdx: 4, createdDaysAgo: 1.5 },
    { type: "incidente", category: "impresion", title: "Impresora de planta atascada con frecuencia", description: "La LaserJet del pasillo de producción se atasca en cada trabajo grande.", priority: "media", status: "pendiente_usuario", req: 8, ag: 1, assetIdx: 25, siteIdx: 1, deptIdx: 5, createdDaysAgo: 2, respondHrs: 3, urgency: "baja", impact: "media" },
    { type: "solicitud", category: "acceso", title: "Alta de usuario nuevo — analista contable", description: "Se solicita crear usuario de red, correo y SAP para la nueva analista.", priority: "media", status: "resuelto", req: 1, ag: 4, siteIdx: 0, deptIdx: 1, createdDaysAgo: 4, respondHrs: 1, resolveHrs: 20 },
    { type: "incidente", category: "correo", title: "Correos rebotados a clientes de dominio externo", description: "Varios clientes reportan que los correos rebotan desde ayer.", priority: "alta", status: "resuelto", req: 0, ag: 2, siteIdx: 0, deptIdx: 0, createdDaysAgo: 5, respondHrs: 0.5, resolveHrs: 6 },
    { type: "cambio", category: "sap", title: "Solicitud de reporte adicional en SAP", description: "El área de finanzas requiere un campo adicional en el reporte de ventas.", priority: "baja", status: "abierto", req: 1, ag: 3, siteIdx: 0, deptIdx: 1, createdDaysAgo: 6 },
    { type: "incidente", category: "hardware", title: "Laptop con batería degradada", description: "La batería dura menos de 30 minutos.", priority: "baja", status: "en_progreso", req: 9, ag: 1, assetIdx: 18, siteIdx: 1, deptIdx: 8, createdDaysAgo: 7, respondHrs: 5 },
    { type: "incidente", category: "red", title: "Puntos de red sin conexión — sala de juntas", description: "Los 4 puntos de la sala de juntas no tienen enlace.", priority: "media", status: "resuelto", req: 0, ag: 4, siteIdx: 0, deptIdx: 0, createdDaysAgo: 8, respondHrs: 2, resolveHrs: 30 },
    { type: "solicitud", category: "software", title: "Actualización de licencias Adobe", description: "Renovar las 4 licencias de Creative Cloud del área de marketing.", priority: "media", status: "pendiente_usuario", req: 3, ag: 4, siteIdx: 0, deptIdx: 3, createdDaysAgo: 9, respondHrs: 4 },
    { type: "incidente", category: "hardware", title: "Pantalla con líneas verticales", description: "El monitor de la estación de compras muestra líneas verticales.", priority: "media", status: "abierto", req: 4, siteIdx: 0, deptIdx: 4, createdDaysAgo: 10 },
    { type: "incidente", category: "sap", title: "Impresión de documentos SAP falla en planta", description: "Al imprimir pedidos desde SAP se envían a otra impresora.", priority: "alta", status: "cerrado", req: 5, ag: 1, assetIdx: 25, siteIdx: 1, deptIdx: 5, createdDaysAgo: 12, respondHrs: 1, resolveHrs: 10 },
    { type: "solicitud", category: "acceso", title: "Baja de usuario — personal desvinculado", description: "Dar de baja accesos de red, correo y SAP del personal que salió el viernes.", priority: "alta", status: "cerrado", req: 2, ag: 4, siteIdx: 0, deptIdx: 2, createdDaysAgo: 14, respondHrs: 0.5, resolveHrs: 3 },
    { type: "incidente", category: "red", title: "VPN no conecta desde sucursal Norte", description: "Los usuarios de sucursal no logran conectarse a la VPN corporativa.", priority: "alta", status: "resuelto", req: 9, ag: 3, siteIdx: 2, deptIdx: 9, createdDaysAgo: 15, respondHrs: 1, resolveHrs: 8 },
    { type: "incidente", category: "hardware", title: "Teléfono IP sin línea en recepción sur", description: "El teléfono de recepción muestra 'sin servicio'.", priority: "media", status: "cerrado", req: 10, ag: 4, assetIdx: 44, siteIdx: 3, deptIdx: 10, createdDaysAgo: 18, respondHrs: 6, resolveHrs: 26 },
    { type: "solicitud", category: "otro", title: "Traslado de equipo a sucursal Sur", description: "Solicito el traslado de una laptop a la sucursal sur para el nuevo ejecutivo.", priority: "baja", status: "cerrado", req: 10, ag: 1, siteIdx: 3, deptIdx: 10, createdDaysAgo: 20, respondHrs: 10, resolveHrs: 48 },
    { type: "incidente", category: "software", title: "Excel se cierra inesperadamente", description: "Al abrir archivos pesados de inventario Excel se cierra solo.", priority: "media", status: "resuelto", req: 8, ag: 1, assetIdx: 30, siteIdx: 1, deptIdx: 8, createdDaysAgo: 22, respondHrs: 3, resolveHrs: 22 },
    { type: "incidente", category: "correo", title: "Correo lleno — buzón de calidad", description: "El buzón alcanzó su cuota y no recibe correos.", priority: "media", status: "cerrado", req: 6, ag: 2, siteIdx: 1, deptIdx: 6, createdDaysAgo: 25, respondHrs: 2, resolveHrs: 5 },
    { type: "cambio", category: "software", title: "Habilitar acceso remoto para supervisor de turno", description: "El supervisor necesita acceder al sistema desde casa los fines de semana.", priority: "baja", status: "cancelado", req: 14, siteIdx: 1, deptIdx: 5, createdDaysAgo: 28 },
    { type: "incidente", category: "red", title: "Switch de distribución con errores", description: "El switch del rack OC reporta errores CRC en varios puertos.", priority: "alta", status: "en_progreso", req: 0, ag: 3, siteIdx: 0, deptIdx: 0, createdDaysAgo: 3, respondHrs: 0.8 },
    { type: "incidente", category: "hardware", title: "Teclado con teclas inservibles", description: "Varias teclas del teclado no responden.", priority: "baja", status: "resuelto", req: 12, ag: 1, assetIdx: 6, siteIdx: 0, deptIdx: 3, createdDaysAgo: 32, respondHrs: 8, resolveHrs: 40 },
    { type: "incidente", category: "sap", title: "Facturación electrónica rechazada por PAC", description: "Los CFDI se rechazan por certificado vencido del PAC.", priority: "critica", status: "resuelto", req: 1, ag: 3, siteIdx: 1, deptIdx: 1, createdDaysAgo: 35, respondHrs: 0.2, resolveHrs: 3, urgency: "alta", impact: "critica" },
    { type: "solicitud", category: "software", title: "Instalación de software de videoconferencia en sala", description: "Instalar cliente de videoconferencia en la PC de la sala de juntas.", priority: "media", status: "cerrado", req: 0, ag: 4, siteIdx: 0, deptIdx: 0, createdDaysAgo: 40, respondHrs: 4, resolveHrs: 28 },
    { type: "incidente", category: "impresion", title: "Impresora OC con manchas en impresión", description: "Las impresiones salen con manchas de tóner.", priority: "baja", status: "cerrado", req: 11, ag: 1, assetIdx: 24, siteIdx: 0, deptIdx: 2, createdDaysAgo: 45, respondHrs: 12, resolveHrs: 60, urgency: "baja", impact: "baja" },
    { type: "incidente", category: "red", title: "WiFi lento en área de almacén", description: "La red inalámbrica está muy lenta para los escáneres.", priority: "media", status: "resuelto", req: 8, ag: 2, siteIdx: 1, deptIdx: 8, createdDaysAgo: 50, respondHrs: 5, resolveHrs: 44 },
    { type: "incidente", category: "hardware", title: "Disco duro con sectores dañados", description: "El disco del equipo hace ruidos y el sistema se congela.", priority: "critica", status: "cerrado", req: 7, ag: 1, assetIdx: 31, siteIdx: 1, deptIdx: 6, createdDaysAgo: 55, respondHrs: 0.5, resolveHrs: 20, urgency: "critica", impact: "critica" },
    { type: "solicitud", category: "acceso", title: "Modificación de permisos — carpeta compartida", description: "El usuario requiere acceso de escritura a la carpeta de compras.", priority: "baja", status: "cerrado", req: 4, ag: 4, siteIdx: 0, deptIdx: 4, createdDaysAgo: 60, respondHrs: 6, resolveHrs: 30 },
    { type: "incidente", category: "sap", title: "Usuarios bloqueados en SAP por intentos fallidos", description: "Varios usuarios se bloquearon tras cambios de contraseña.", priority: "media", status: "cerrado", req: 1, ag: 3, siteIdx: 1, deptIdx: 1, createdDaysAgo: 65, respondHrs: 1, resolveHrs: 2 },
    { type: "incidente", category: "hardware", title: "Fuente de poder quemada tras baja de voltaje", description: "Tras el corte eléctrico el equipo no enciende.", priority: "alta", status: "cerrado", req: 6, ag: 1, assetIdx: 28, siteIdx: 1, deptIdx: 5, createdDaysAgo: 70, respondHrs: 2, resolveHrs: 50 },
    { type: "solicitud", category: "otro", title: "Configuración de nueva cuenta de correo en celular", description: "Configurar el correo corporativo en el teléfono nuevo.", priority: "baja", status: "cerrado", req: 13, ag: 4, siteIdx: 2, deptIdx: 9, createdDaysAgo: 75, respondHrs: 10, resolveHrs: 24 },
    { type: "incidente", category: "software", title: "Error al generar reporte mensual", description: "El reporte de costos falla con error de conexión a BD.", priority: "alta", status: "cerrado", req: 1, ag: 3, siteIdx: 1, deptIdx: 1, createdDaysAgo: 80, respondHrs: 1, resolveHrs: 7 },
    { type: "incidente", category: "red", title: "Enlace de sucursal Sur caído por obras", description: "Corte total del enlace por obras del municipio.", priority: "critica", status: "cerrado", req: 10, ag: 3, siteIdx: 3, deptIdx: 10, createdDaysAgo: 85, respondHrs: 0.3, resolveHrs: 36, urgency: "alta", impact: "critica" },
    { type: "solicitud", category: "hardware", title: "Solicitud de segunda monitor para diseño", description: "El diseñador requiere un segundo monitor.", priority: "baja", status: "cancelado", req: 3, siteIdx: 0, deptIdx: 3, createdDaysAgo: 90 },
    { type: "incidente", category: "correo", title: "Correo no llega a proveedor específico", description: "Solo a un proveedor no llegan los correos.", priority: "media", status: "cerrado", req: 4, ag: 2, siteIdx: 0, deptIdx: 4, createdDaysAgo: 95, respondHrs: 4, resolveHrs: 18 },
    { type: "incidente", category: "hardware", title: "Equipo muy lento para tareas contables", description: "El equipo tarda varios minutos en abrir el ERP.", priority: "media", status: "resuelto", req: 11, ag: 1, assetIdx: 1, siteIdx: 0, deptIdx: 1, createdDaysAgo: 100, respondHrs: 5, resolveHrs: 70 },
    { type: "incidente", category: "red", title: "Problemas de conectividad en sala de capacitación", description: "Los equipos de la sala no obtienen IP por DHCP.", priority: "media", status: "cerrado", req: 2, ag: 2, siteIdx: 0, deptIdx: 2, createdDaysAgo: 105, respondHrs: 3, resolveHrs: 12 },
    { type: "solicitud", category: "software", title: "Renovación de licencias de antivirus", description: "Renovar las licencias del antivirus corporativo.", priority: "media", status: "cerrado", req: 0, ag: 2, siteIdx: 0, deptIdx: 0, createdDaysAgo: 110, respondHrs: 6, resolveHrs: 48 },
    { type: "incidente", category: "sap", title: "Backup de SAP no completó en la noche", description: "El respaldo nocturno falló por espacio insuficiente.", priority: "alta", status: "cerrado", req: 0, ag: 3, siteIdx: 1, deptIdx: 0, createdDaysAgo: 115, respondHrs: 0.5, resolveHrs: 5 },
    { type: "incidente", category: "hardware", title: "Cámara de CCTV sin imagen", description: "Una cámara del almacén no da imagen.", priority: "baja", status: "cerrado", req: 8, ag: 4, siteIdx: 1, deptIdx: 8, createdDaysAgo: 120, respondHrs: 20, resolveHrs: 72 },
    { type: "incidente", category: "red", title: "Impresoras de red no visibles en planta", description: "Las impresoras de red desaparecieron del directorio.", priority: "media", status: "cerrado", req: 5, ag: 2, siteIdx: 1, deptIdx: 5, createdDaysAgo: 125, respondHrs: 2, resolveHrs: 15 },
    { type: "solicitud", category: "acceso", title: "Restablecimiento de contraseña olvidada", description: "Usuario olvidó su contraseña de red.", priority: "baja", status: "cerrado", req: 13, ag: 1, siteIdx: 2, deptIdx: 9, createdDaysAgo: 130, respondHrs: 1, resolveHrs: 1.5 },
    { type: "incidente", category: "hardware", title: "Bisagra de laptop rota", description: "La pantalla de la laptop no sostiene posición.", priority: "baja", status: "cerrado", req: 14, ag: 1, assetIdx: 16, siteIdx: 1, deptIdx: 5, createdDaysAgo: 135, respondHrs: 8, resolveHrs: 65 },
    { type: "incidente", category: "software", title: "Actualización de Windows causó lentitud", description: "Tras la actualización el equipo está lento.", priority: "media", status: "cerrado", req: 12, ag: 1, assetIdx: 8, siteIdx: 0, deptIdx: 3, createdDaysAgo: 140, respondHrs: 4, resolveHrs: 30 },
  ];

  const siteByIdx = [oc, pl, s1, s2];
  let tktN = 0;
  let commentN = 0;
  let eventN = 0;
  for (const t of ticketSeeds) {
    const createdAt = new Date(Date.now() - t.createdDaysAgo * 86400000);
    const slaDueAt = new Date(createdAt.getTime() + SLA[t.priority]! * 3600000);
    const firstResponseAt = t.respondHrs ? new Date(createdAt.getTime() + t.respondHrs * 3600000) : null;
    const resolvedAt = t.resolveHrs ? new Date(createdAt.getTime() + t.resolveHrs * 3600000) : null;
    const closedAt = t.status === "cerrado" && resolvedAt ? new Date(resolvedAt.getTime() + 24 * 3600000) : null;
    const requester = t.req === 0 ? admin1 : solicitantes[t.req - 1]!;
    const assignee = t.ag !== undefined ? agents[t.ag] : null;

    const ticket = await db.ticket.create({
      data: {
        code: `TKT-${String(++tktN).padStart(4, "0")}`, type: t.type, category: t.category,
        title: t.title, description: t.description, priority: t.priority, status: t.status,
        requesterId: requester.id, assigneeId: assignee?.id ?? null,
        assetId: t.assetIdx !== undefined ? assets[t.assetIdx]?.id : null,
        siteId: siteByIdx[t.siteIdx]!.id, departmentId: depts[t.deptIdx]!.id,
        // v4.5.0 (RF-124a): ejes ITIL en la muestra con urgencia/impacto definidos
        urgency: t.urgency ?? null, impact: t.impact ?? null,
        slaDueAt, firstResponseAt, resolvedAt, closedAt, createdAt, updatedAt: closedAt ?? resolvedAt ?? createdAt,
      },
    });

    // Evento de creación
    await db.ticketEvent.create({
      data: { ticketId: ticket.id, type: "creado", toValue: "abierto", byUserId: requester.id, createdAt },
    });
    eventN++;
    if (assignee) {
      await db.ticketEvent.create({
        data: { ticketId: ticket.id, type: "asignacion", toValue: assignee.name, byUserId: admin1.id, createdAt: firstResponseAt ?? createdAt },
      });
      eventN++;
    }
    if (t.status !== "abierto" && t.status !== "cancelado") {
      await db.ticketEvent.create({
        data: { ticketId: ticket.id, type: "estado", fromValue: "abierto", toValue: t.status, byUserId: assignee?.id ?? admin1.id, createdAt: firstResponseAt ?? createdAt },
      });
      eventN++;
    }
    // Comentarios para algunos
    if (["resuelto", "cerrado", "en_progreso", "pendiente_usuario"].includes(t.status)) {
      await db.ticketComment.create({
        data: { ticketId: ticket.id, authorId: assignee?.id ?? ag1.id, body: pick([
            "Se ha revisado el reporte. Se está trabajando en la solución, en breve tendré novedades.",
            "Diagnosticado el problema. Procedo con la corrección correspondiente.",
            "Se solicitó información adicional al usuario para continuar el diagnóstico.",
            "Se aplicó la solución y se verificó el correcto funcionamiento.",
          ], tktN), isInternal: false, createdAt: firstResponseAt ?? createdAt },
      });
      commentN++;
    }
    if (t.status === "resuelto" || t.status === "cerrado") {
      await db.ticketComment.create({
        data: { ticketId: ticket.id, authorId: assignee?.id ?? ag2.id, body: "Solución implementada y validada con el usuario. Se cierra el caso.", isInternal: false, createdAt: resolvedAt ?? createdAt },
      });
      commentN++;
    }
  }

  // ============ TICKET DE EJEMPLO v4.4.6: solicitante ≠ creador (RF-118) ============
  // El caso real que motivó la separación: Karla (Gerencia Financiera) llama a
  // Carlos porque SAP no le abre la sesión; Carlos REGISTRA el ticket por
  // teléfono — solicitante Karla, creado por Carlos, canal teléfono.
  {
    const createdAt = new Date(Date.now() - 0.3 * 86400000);
    const karla = solicitantes[15]!; // Karla Domínguez — Analista RH (misma persona del ejemplo)
    const ticketKarla = await db.ticket.create({
      data: {
        code: `TKT-${String(++tktN).padStart(4, "0")}`,
        type: "incidente", category: "sap",
        title: "SAP no abre sesión para la usuaria (reportado por teléfono)",
        description:
          "Karla reportó por teléfono que SAP Business One rechaza su usuario al iniciar sesión. " +
          "Registro tomado por el agente que atendió la llamada, con ella al teléfono.",
        priority: "alta", status: "en_progreso",
        urgency: "alta", impact: "media", // v4.5.0 (RF-124a): ejes ITIL del caso telefónico
        requesterId: karla.id, requesterName: karla.name, requesterEmail: karla.email,
        createdById: ag1.id, creationType: "agente",
        assigneeId: ag1.id,
        siteId: siteByIdx[0]!.id, departmentId: depts[0]!.id,
        source: "telefono",
        sourceMeta: JSON.stringify({ via: "telefono", atendidaPor: ag1.name }),
        slaDueAt: new Date(createdAt.getTime() + 8 * 3600000),
        firstResponseAt: new Date(createdAt.getTime() + 0.4 * 3600000),
        lastMessageAt: createdAt, createdAt, updatedAt: new Date(),
      },
    });
    await db.ticketEvent.create({
      data: { ticketId: ticketKarla.id, type: "creado", toValue: "abierto", byUserId: ag1.id, createdAt },
    });
    await db.ticketEvent.create({
      data: { ticketId: ticketKarla.id, type: "comentario", toValue: "Llamada recibida de Karla: SAP rechaza credenciales. Verificando bloqueo de usuario.", byUserId: ag1.id, createdAt: new Date(createdAt.getTime() + 0.4 * 3600000) },
    });
    await db.ticketComment.create({
      data: { ticketId: ticketKarla.id, authorId: ag1.id, body: "Llamada recibida de Karla: SAP rechaza las credenciales al iniciar sesión. Estoy verificando si la cuenta quedó bloqueada por intentos fallidos; en 15 minutos tengo novedades.", isInternal: false, createdAt: new Date(createdAt.getTime() + 0.4 * 3600000) },
    });
  }

  // ============ v4.6.0 (RF-134..RF-142): automatización, macros y trabajos ============
  // Semillas idempotentes (upsert por nombre único) para que el reseed no
  // duplique registros; los Settings van con "solo crear si falta" para no
  // pisar los cambios que el administrador haya guardado.
  {
    // El motor referencia equipos por id: se toma el primero del catálogo
    // (seed.ts crea «Soporte Nivel 1», «Infraestructura y redes», «Sistemas
    // SAP» — cleanAll NO borra equipos). Fallback defensivo si la base está
    // recién creada y el bootstrap aún no sembró equipos.
    let equipo1 = await db.team.findFirst({ orderBy: { createdAt: "asc" } });
    if (!equipo1) {
      equipo1 = await db.team.create({
        data: { name: "Soporte Nivel 1", notes: "Primera línea de atención al usuario" },
      });
    }

    // ---- Reglas de automatización (RF-134) ----
    const reglas: Array<{
      name: string;
      description: string;
      enabled: boolean;
      orden: number;
      trigger: string;
      conditions: { campo: string; op: string; valor: string }[];
      actions: { tipo: string; valor: string }[];
    }> = [
      {
        name: "Urgencias críticas a cola alta",
        description: "(Demo) Los tickets críticos nuevos se enrutan al primer equipo y avisan a los administradores.",
        enabled: true,
        orden: 1,
        trigger: "ticket_creado",
        conditions: [{ campo: "prioridad", op: "es", valor: "critica" }],
        actions: [
          { tipo: "equipo", valor: equipo1.id },
          { tipo: "notificar_rol", valor: JSON.stringify({ roles: ["admin"], mensaje: "Ticket crítico recibido" }) },
        ],
      },
      {
        name: "RR soporte L1",
        description: "(Demo) Round-robin global: reparte los tickets nuevos entre el personal TI activo.",
        enabled: true,
        orden: 2,
        trigger: "ticket_creado",
        conditions: [],
        actions: [{ tipo: "asignar_round_robin", valor: "" }],
      },
      {
        name: "Aviso de cierre automático",
        description: "(Demo) Recordatorio interno al comentar: revisar si el ticket puede cerrarse.",
        enabled: false,
        orden: 3,
        trigger: "comentario_agregado",
        conditions: [],
        actions: [{ tipo: "nota_interna", valor: "(Demo) Recordatorio: revisar si el ticket puede cerrarse." }],
      },
    ];
    for (const r of reglas) {
      await db.automationRule.upsert({
        where: { name: r.name },
        update: {
          description: r.description,
          enabled: r.enabled,
          orden: r.orden,
          trigger: r.trigger,
          conditions: r.conditions as unknown as Prisma.InputJsonValue,
          actions: r.actions as unknown as Prisma.InputJsonValue,
        },
        create: {
          ...r,
          conditions: r.conditions as unknown as Prisma.InputJsonValue,
          actions: r.actions as unknown as Prisma.InputJsonValue,
          createdById: admin1.id,
        },
      });
    }

    // ---- Macros de lote (RF-135) ----
    const macros: Array<{
      name: string;
      description: string;
      acciones: { tipo: string; valor: string }[];
    }> = [
      {
        name: "Cerrar con encuesta",
        description: "Marca el ticket como resuelto para disparar la encuesta de satisfacción.",
        acciones: [{ tipo: "estado", valor: "resuelto" }],
      },
      {
        name: "Priorizar TI",
        description: "Sube la prioridad y enruta el ticket al primer equipo.",
        acciones: [
          { tipo: "prioridad", valor: "alta" },
          { tipo: "equipo", valor: equipo1.id },
        ],
      },
      {
        name: "Nota de seguimiento",
        description: "Deja una nota interna de información pendiente del solicitante.",
        acciones: [
          { tipo: "nota_interna", valor: "Se solicitó información adicional al solicitante. Pendiente de respuesta." },
        ],
      },
    ];
    for (const m of macros) {
      await db.macro.upsert({
        where: { name: m.name },
        update: {
          description: m.description,
          acciones: m.acciones as unknown as Prisma.InputJsonValue,
        },
        create: {
          ...m,
          acciones: m.acciones as unknown as Prisma.InputJsonValue,
          createdById: admin1.id,
        },
      });
    }

    // ---- Recurrencia de ejemplo (RF-138: sin única por título → crear si falta) ----
    const recurrenciaDemo = await db.ticketRecurrence.findFirst({
      where: { title: "Inventario mensual de activos" },
    });
    if (!recurrenciaDemo) {
      const manana8 = new Date(Date.now() + 86_400_000);
      manana8.setHours(8, 0, 0, 0);
      await db.ticketRecurrence.create({
        data: {
          title: "Inventario mensual de activos",
          description:
            "Verificación mensual del inventario de activos TI (computadoras, impresoras y red) contra las etiquetas físicas de cada sede.",
          type: "solicitud",
          category: "otro",
          priority: "baja",
          requesterId: solicitantes[8]!.id, // Hugo Lara — Encargado de Almacén
          frecuencia: "mensual",
          nextRunAt: manana8,
          activo: true,
          createdById: admin1.id,
        },
      });
    }

    // ---- Reporte programado de ejemplo (RF-139, name @unique → upsert) ----
    {
      const proximo8 = new Date();
      proximo8.setHours(8, 0, 0, 0);
      if (proximo8.getTime() <= Date.now()) proximo8.setDate(proximo8.getDate() + 1);
      await db.scheduledReport.upsert({
        where: { name: "Resumen diario de la mesa" },
        update: {
          reportType: "resumen",
          frecuencia: "diaria",
          hora: 8,
          destinatarios: ["admin@empresa.com"] as unknown as Prisma.InputJsonValue,
          enabled: false,
        },
        create: {
          name: "Resumen diario de la mesa",
          reportType: "resumen",
          frecuencia: "diaria",
          hora: 8,
          destinatarios: ["admin@empresa.com"] as unknown as Prisma.InputJsonValue,
          enabled: false, // demo deshabilitado: el admin lo activa al configurar SMTP
          nextRunAt: proximo8,
          createdById: admin1.id,
        },
      });
    }

    // ---- Webhook de ejemplo (RF-137: sin única por nombre → crear si falta) ----
    const webhookDemo = await db.webhook.findFirst({ where: { name: "Webhook de ejemplo" } });
    if (!webhookDemo) {
      await db.webhook.create({
        data: {
          name: "Webhook de ejemplo",
          url: "https://example.com/hook",
          secret: randomBytes(16).toString("hex"), // 32 hex, mismo generador que /api/webhooks
          events: ["ticket.created"] as unknown as Prisma.InputJsonValue,
          enabled: false,
          description: "(Demo) Plantilla de integración saliente: clonar, apuntar a tu endpoint y activar.",
          createdById: admin1.id,
        },
      });
    }

    // ---- Ajustes del auto-cierre (RF-142: solo crear si faltan, no pisar cambios) ----
    const ajustesDemo: Array<{ key: string; value: string }> = [
      { key: "autoclose_enabled", value: "true" },
      { key: "autoclose_days", value: "7" },
      { key: "autoclose_aviso_dias", value: "2" },
    ];
    for (const a of ajustesDemo) {
      const existente = await db.setting.findUnique({ where: { key: a.key } });
      if (!existente) await db.setting.create({ data: { key: a.key, value: a.value } });
    }
  }

  // ============ SOLICITUDES DE ACCESO ============
  await Promise.all([
    db.accessRequest.create({ data: { type: "alta", systemName: "SAP Business One", justification: "Nueva analista contable requiere acceso al módulo de finanzas.", status: "implementada", requesterId: solicitantes[1]!.id, approvedById: admin1.id, implementedAt: days(-3), createdAt: days(-5) } }),
    db.accessRequest.create({ data: { type: "alta", systemName: "Carpeta compartida Finanzas", justification: "Acceso a estados de cuenta para conciliación.", status: "aprobada", requesterId: solicitantes[11]!.id, approvedById: admin1.id, createdAt: days(-2) } }),
    db.accessRequest.create({ data: { type: "alta", systemName: "Microsoft 365 — Buzo de correo", justification: "Alta de correo para nuevo ejecutivo comercial.", status: "pendiente", requesterId: solicitantes[3]!.id, createdAt: days(-1) } }),
    db.accessRequest.create({ data: { type: "modificacion", systemName: "SAP Business One", justification: "Ampliar permisos de reporteador a supervisor de turno.", status: "pendiente", requesterId: solicitantes[14]!.id, createdAt: days(-1) } }),
    db.accessRequest.create({ data: { type: "baja", systemName: "Accesos de red completos", justification: "Desvinculación de personal del área comercial.", status: "implementada", requesterId: solicitantes[2]!.id, approvedById: admin2.id, implementedAt: days(-6), createdAt: days(-7) } }),
    db.accessRequest.create({ data: { type: "alta", systemName: "Sistema deventas CRM", justification: "Acceso para dos ejecutivos nuevos de sucursal sur.", status: "rechazada", requesterId: solicitantes[10]!.id, approvedById: admin1.id, createdAt: days(-10) } }),
    db.accessRequest.create({ data: { type: "modificacion", systemName: "Microsoft 365 — Grupo de distribución", justification: "Agregar al supervisor al grupo de supervisores@empresa.com.", status: "pendiente", requesterId: solicitantes[14]!.id, createdAt: days(-0.5) } }),
    db.accessRequest.create({ data: { type: "alta", systemName: "VPN de acceso remoto", justification: "Acceso remoto para soporte de fin de semana.", status: "implementada", requesterId: solicitantes[14]!.id, approvedById: admin2.id, implementedAt: days(-15), createdAt: days(-16) } }),
  ]);

  // ============ LOG DE ACTIVIDAD ============
  const log = (entity: string, entityId: string, entityLabel: string, action: string, byUserId: string, daysAgo: number) =>
    db.activityLog.create({ data: { entity, entityId, entityLabel, action, byUserId, createdAt: days(-daysAgo), details: null } });
  await Promise.all([
    log("ticket", "1", "SAP Business One no responde al iniciar sesión", "creado", ag3.id, 0.2),
    log("asset", String(assets[3]!.id), "AST-0004", "actualizado", ag1.id, 0.5),
    log("contract", contracts[2]!.id, "Licenciamiento Microsoft 365 Business Premium", "actualizado", admin2.id, 1),
    log("ticket", "2", "Computadora no enciende — Gerencia de Ventas", "creado", solicitantes[3]!.id, 0.5),
    log("task", "4", "Respaldo completo mensual — NAS", "creado", ag3.id, 1),
    log("user", solicitantes[11]!.id, "Sofía Guerrero", "creado", admin1.id, 3),
    log("access_request", "1", "Alta SAP Business One", "estado", admin1.id, 3),
    log("infrastructure", String(sap.id), "SAP Business One (Producción)", "actualizado", admin1.id, 4),
    log("project", prj4.id, "Actualización SAP B1 PL26 → PL30", "creado", admin1.id, 10),
    log("asset", String(assets[45]!.id), "AST-0046", "creado", ag4.id, 12),
  ]);

  // ============ CHAT interno (v3.0) ============
  const chatMsg = (channelId: string, userId: string, body: string, minsAgo: number, seq: number) =>
    db.chatMessage.create({
      data: { channelId, userId, body, seq, createdAt: days(-minsAgo / 1440) },
    });

  // Canal de equipo: todo el personal de TI
  const canalTI = await db.chatChannel.create({
    data: {
      name: "Equipo TI", kind: "equipo", createdById: admin1.id,
      members: {
        create: [
          { userId: admin1.id, role: "admin", lastReadAt: days(-0.01) },
          { userId: admin2.id, role: "admin" },
          { userId: ag1.id }, { userId: ag2.id }, { userId: ag3.id }, { userId: ag4.id },
        ],
      },
    },
  });
  const msgsTI = [
    [admin1.id, "Buenos días equipo, recuerden el mantenimiento programado del fin de semana en los servidores de planta.", 300],
    [ag3.id, "Anotado. Ya preparé el checklist de respaldos previos.", 290],
    [ag2.id, "Yo cubro el turno de guardia el domingo por si algo sale mal 😅", 285],
    [admin2.id, "Perfecto. Fernanda, ¿puedes documentar el procedimiento en la KB después?", 280],
    [ag4.id, "Claro, lo subo hoy mismo antes de salir.", 275],
  ] as const;
  let seqTI = 0;
  for (const [uid, body, mins] of msgsTI) {
    await chatMsg(canalTI.id, uid, body, mins, ++seqTI);
  }
  await db.chatChannel.update({ where: { id: canalTI.id }, data: { lastMessageAt: days(-275 / 1440) } });

  // Canal directo agente ↔ agente
  const [uA, uB] = [ag1.id, ag2.id].sort();
  const canalDirecto = await db.chatChannel.create({
    data: {
      name: "Carlos ⇄ Renata", kind: "directo", directKey: `${uA}:${uB}`, createdById: ag1.id,
      members: { create: [{ userId: ag1.id, lastReadAt: days(-0.02) }, { userId: ag2.id, lastReadAt: days(-0.02) }] },
    },
  });
  const msgsDM = [
    [ag1.id, "Renata, ¿puedes tomar el TKT de la impresora de Gerencia? Estoy saturado con el cambio de SAP.", 180],
    [ag2.id, "Sí, adelante. Ya le di primera respuesta y quedé en pasar a las 11.", 175],
    [ag1.id, "¡Gracias! Te debo un café ☕", 170],
  ] as const;
  let seqDM = 0;
  for (const [uid, body, mins] of msgsDM) {
    await chatMsg(canalDirecto.id, uid, body, mins, ++seqDM);
  }
  await db.chatChannel.update({ where: { id: canalDirecto.id }, data: { lastMessageAt: days(-170 / 1440) } });

  // Canal de soporte del portal: Ana Reyes (solicitante) ↔ todo TI
  const canalSoporteAna = await db.chatChannel.create({
    data: {
      name: `Soporte · Ana Sofía Reyes`, kind: "equipo", directKey: `support:${solicitantes[0]!.id}`, createdById: solicitantes[0]!.id,
      members: {
        create: [
          { userId: solicitantes[0]!.id, lastReadAt: days(-0.05) },
          { userId: admin1.id }, { userId: ag1.id }, { userId: ag2.id },
        ],
      },
    },
  });
  const msgsSoporte = [
    [solicitantes[0]!.id, "Hola, tengo una reunión a las 3 y mi laptop no conecta al proyector de la sala de juntas 😟", 90],
    [ag1.id, "¡Hola Ana! Ya revisé el reporte, vamos a tu oficina en 10 minutos.", 85],
    [solicitantes[0]!.id, "Muchas gracias, los espero en el piso 2.", 83],
    [ag2.id, "Resuelto: era el adaptador HDMI. Dejamos uno de repuesto en la sala.", 40],
    [solicitantes[0]!.id, "Excelente servicio, gracias 🙌", 35],
  ] as const;
  let seqSop = 0;
  for (const [uid, body, mins] of msgsSoporte) {
    await chatMsg(canalSoporteAna.id, uid, body, mins, ++seqSop);
  }
  await db.chatChannel.update({ where: { id: canalSoporteAna.id }, data: { lastMessageAt: days(-35 / 1440) } });

  // ============ MÓDULOS DE TEXTO (v4.5.0, RF-123) ============
  // 6 respuestas rápidas «::» con visibilidad mixta: la mayoría globales,
  // «reset-clave» acotada al departamento de TI y «solicitud-info» ligada al
  // tema «Consulta general» del bootstrap (si existe; si no queda global).
  // Upsert por keyword → idempotente aunque la semilla corra sobre datos vivos.
  {
    // El seed no tiene un depto «Sistemas» dedicado: todo el personal de TI
    // (admin1/admin2/ag1..ag4) vive en «Dirección General» (depts[0]).
    const deptTi = depts[0]!;
    const temaConsulta = await db.helpTopic.findFirst({
      where: { name: { contains: "consulta" } },
      orderBy: { sortOrder: "asc" },
      select: { id: true },
    });
    const firmaCarlos = "-- Carlos Mendoza\nSoporte Nivel 1 · Ext. 1502";
    const prefsCarlos = JSON.stringify({
      asignacion: true, comentarios: true, escala: true, resumen: false, usarFirma: true,
    });
    const modulos: Array<{ keyword: string; title: string; body: string; departmentId: string | null; helpTopicId: string | null }> = [
      { keyword: "saludo", title: "Saludo inicial", body: "Hola, gracias por escribir. En breve te respondemos.", departmentId: null, helpTopicId: null },
      { keyword: "cierre", title: "Cierre y reapertura", body: "Gracias por tu paciencia. Si necesitas algo más, responde a este correo y el ticket se reabrirá.", departmentId: null, helpTopicId: null },
      { keyword: "escalamiento", title: "Escalamiento a especialista", body: "He escalado tu caso al equipo especializado. Te mantendremos informado.", departmentId: null, helpTopicId: null },
      { keyword: "solicitud-info", title: "Solicitud de información", body: "Para continuar necesitamos:\n1) …\n2) …", departmentId: null, helpTopicId: temaConsulta?.id ?? null },
      { keyword: "reset-clave", title: "Restablecimiento de clave", body: "Para restablecer tu clave:\n1) Abre el portal\n2) «Olvidé mi clave»\n3) Revisa tu correo.", departmentId: deptTi.id, helpTopicId: null },
      { keyword: "vpn-lenta", title: "Diagnóstico de VPN lenta", body: "Diagnóstico VPN lento:\n1) Verifica tu conexión\n2) Prueba el diagnóstico de velocidad del panel\n3) …", departmentId: null, helpTopicId: null },
    ];
    for (const m of modulos) {
      await db.textModule.upsert({
        where: { keyword: m.keyword },
        update: { title: m.title, body: m.body, departmentId: m.departmentId, helpTopicId: m.helpTopicId, active: true, createdById: ag1.id },
        create: { keyword: m.keyword, title: m.title, body: m.body, departmentId: m.departmentId, helpTopicId: m.helpTopicId, active: true, createdById: ag1.id },
      });
    }

    // Firma demo + granularidad de notificaciones para Carlos Mendoza (agente N1):
    // acepta avisos de asignación/comentarios/escala, sin resumen diario, con
    // firma insertable activada (v4.5.0, RF-122).
    await db.userProfile.upsert({
      where: { userId: ag1.id },
      update: { signature: firmaCarlos, notifyPrefs: prefsCarlos },
      create: { userId: ag1.id, signature: firmaCarlos, notifyPrefs: prefsCarlos },
    });
  }

  // ============ v5.1 — Inventario vivo (RF-190/192/194/195/197/198) ============
  // Datos demo del release: 2 agentes (uno vinculado a un activo con hardware/
  // software/red estructurados y frescura reciente), 2 snapshots de inventario,
  // 1 activo descubierto + 1 fusión SUGERIDA en la cola de revisión (score 0.7
  // por MAC compartida), 2 eventos de costo y 2 de ciclo de vida.
  //
  // TOKENS FIJOS del dataset demo (SOLO demo — nunca en producción; en la API
  // real el token se genera con crypto random y se muestra una única vez):
  //   "nxa_demo_gui_0001" → sha256 f2e73875718d9d9c803df2df4f453b717234a4c6bf342fab8ef9d4560fff13be
  //   "nxa_demo_srv_0002" → sha256 b175b617b97797b151c79e723dab55f031a191752b7ad361fcbbe72682806231
  // Prueba: curl -X POST /api/agent/report -H "Authorization: Bearer nxa_demo_gui_0001" …
  const gui = assets[0]!; // AST-0001 · Dell OptiPlex 3080 (rustdesk) — agente de escritorio
  const laptopVentas = assets[15]!; // AST-0016 · Lenovo ThinkPad E14 — survivor de la fusión sugerida
  const laptopTaller = assets[21]!; // AST-0022 · laptop en reparación — evento de costo reparacion

  // ---- Agente 1: escritorio de Ana Reyes (Windows, reporta su activo) ----
  // El activo vinculado queda con identidad SMBIOS + datos estructurados y
  // lastInventoryAt reciente (cuenta para la cobertura de 30 días, RF-199).
  const SMBIOS_GUI = "4C4C4544-0042-3510-8054-B7C04F443532";
  await db.asset.update({
    where: { id: gui.id },
    data: { uuid: SMBIOS_GUI, inventorySource: "agente", lastInventoryAt: days(-0.03) },
  });
  await db.assetComponent.createMany({
    data: [
      { assetId: gui.id, kind: "cpu", name: "Intel Core i5-10400", detail: JSON.stringify({ cores: 6, hilos: 12 }) },
      { assetId: gui.id, kind: "ram", name: "Kingston KVR26S19D8/16", detail: JSON.stringify({ capacidadGb: 16, velocidadMhz: 2666 }) },
      { assetId: gui.id, kind: "disk", name: "SSD Kingston A400", serial: "50026B7B6A0C1", detail: JSON.stringify({ capacidadGb: 480 }) },
      { assetId: gui.id, kind: "nic", name: "Realtek RTL8168/8111", detail: JSON.stringify({ interfaz: "GbE integrada" }) },
      { assetId: gui.id, kind: "gpu", name: "Intel UHD 630 (integrada)" },
    ],
  });
  const vistoGui = days(-0.03);
  await db.softwareInstallation.createMany({
    data: [
      { assetId: gui.id, name: "Google Chrome", version: "126.0.6478.127", publisher: "Google", firstSeenAt: vistoGui, lastSeenAt: vistoGui },
      { assetId: gui.id, name: "Microsoft 365 Apps para empresas", version: "2406", publisher: "Microsoft", firstSeenAt: vistoGui, lastSeenAt: vistoGui },
      { assetId: gui.id, name: "ESET Endpoint Antivirus", version: "11.1.2044.5", publisher: "ESET", firstSeenAt: vistoGui, lastSeenAt: vistoGui },
      { assetId: gui.id, name: "SAP Business One Client", version: "10.0 FP 2404", publisher: "SAP", firstSeenAt: vistoGui, lastSeenAt: vistoGui },
      { assetId: gui.id, name: "Adobe Acrobat Reader", version: "2024.002.20895", publisher: "Adobe", firstSeenAt: vistoGui, lastSeenAt: vistoGui },
      { assetId: gui.id, name: "7-Zip", version: "24.05", publisher: "Igor Pavlov", firstSeenAt: vistoGui, lastSeenAt: vistoGui },
    ],
  });
  await db.networkInterface.createMany({
    data: [
      { assetId: gui.id, mac: "A4:BB:6D:1E:22:33", name: "Ethernet", ips: JSON.stringify(["192.168.10.45"]), hostname: "AST0001.empresa.local", lastSeenAt: vistoGui },
      { assetId: gui.id, mac: "A4:BB:6D:1E:22:99", name: "Wi-Fi", ips: JSON.stringify(["192.168.20.12"]), hostname: "AST0001.empresa.local", lastSeenAt: vistoGui },
    ],
  });
  const agenteGui = await db.agentRegistry.create({
    data: {
      name: "Agente Demo · Escritorio Dirección",
      tokenHash: "f2e73875718d9d9c803df2df4f453b717234a4c6bf342fab8ef9d4560fff13be", // sha256(nxa_demo_gui_0001)
      tokenPrefix: "nxa_demo",
      platform: "windows",
      version: "5.1.0",
      assetId: gui.id,
      lastSeenAt: days(-0.02),
      lastReportAt: days(-0.03),
    },
  });
  // Snapshot del último reporte del agente 1 (outcome "actualizado": reportó
  // sobre su activo vinculado y la FSM de identidad lo confirmó por uuid).
  const collectedGui = new Date(days(-0.03)).toISOString();
  await db.inventorySnapshot.create({
    data: {
      agentId: agenteGui.id,
      assetId: gui.id,
      source: "agente",
      idempotencyKey: createHash("sha256").update(`${agenteGui.id}|${collectedGui}`).digest("hex"),
      payload: JSON.stringify({
        collectedAt: collectedGui,
        identity: { uuid: SMBIOS_GUI, serialNumber: "SN-OC-1000", manufacturer: "Dell", model: "OptiPlex 3080", hostname: "AST0001" },
        os: { family: "Windows", version: "11 Pro" },
        software: 6,
      }),
      outcome: "actualizado",
      outcomeDetail: JSON.stringify({ score: 1, rules: [{ clave: "uuid", peso: 1 }], agente: agenteGui.name }),
      createdAt: days(-0.03),
    },
  });

  // ---- Fusión sugerida: el agente 2 descubrió una laptop que ya existe ----
  // El survivor (AST-0016) fue inventariado antes por su MAC; el hallazgo
  // nuevo comparte MAC (score 0.70, banda de revisión 0.50–0.89) y queda en la
  // cola de revisión con estado "sugerido" (RF-198).
  const MAC_COMPARTIDA = "B8:27:EB:59:A4:2F";
  await db.networkInterface.create({
    data: {
      assetId: laptopVentas.id, mac: MAC_COMPARTIDA, name: "Ethernet",
      ips: JSON.stringify(["10.30.7.21"]), hostname: "latventas.empresa.local", lastSeenAt: days(-35),
    },
  });
  await db.softwareInstallation.createMany({
    data: [
      { assetId: laptopVentas.id, name: "Google Chrome", version: "125.0.6422.141", publisher: "Google", firstSeenAt: days(-60), lastSeenAt: days(-35) },
      { assetId: laptopVentas.id, name: "Zoom Workplace", version: "6.0.0", publisher: "Zoom", firstSeenAt: days(-60), lastSeenAt: days(-35) },
    ],
  });
  await db.assetComponent.createMany({
    data: [
      { assetId: laptopVentas.id, kind: "cpu", name: "Intel Core i5-1135G7", detail: JSON.stringify({ cores: 4, hilos: 8 }) },
      { assetId: laptopVentas.id, kind: "ram", name: "Samsung M471A1K43DB1", detail: JSON.stringify({ capacidadGb: 8 }) },
    ],
  });
  // Activo descubierto por el agente 2 (status "stock" + inventorySource
  // "agente" + nota — NO se inventa estado nuevo, §3.3 del blackboard).
  const descubierto = await mkAsset({
    type: "laptop", brand: "Lenovo", model: "ThinkPad E14 Gen 2", serialNumber: "SN-DEMO-L9001",
    uuid: "7D8E9F0A-1B2C-3D4E-5F60-718293A4B5C6",
    status: "stock", lifecycleStage: "desplegado", inventorySource: "agente",
    lastInventoryAt: days(-1.1), notes: "[Descubierto por agente Demo]",
  });
  await db.assetComponent.createMany({
    data: [
      { assetId: descubierto.id, kind: "cpu", name: "Intel Core i5-1135G7", detail: JSON.stringify({ cores: 4, hilos: 8 }) },
      { assetId: descubierto.id, kind: "ram", name: "SK Hynix HMA81GS6CJR8N", detail: JSON.stringify({ capacidadGb: 8 }) },
    ],
  });
  await db.networkInterface.create({
    data: {
      assetId: descubierto.id, mac: MAC_COMPARTIDA, name: "eth0",
      ips: JSON.stringify(["10.30.9.87"]), hostname: "LAP-VENTAS-2", lastSeenAt: days(-1.1),
    },
  });
  // Agente 2: corre en un servidor de planta y su primer reporte descubrió la
  // laptop duplicada (queda vinculado al activo hallado, como hace processReport).
  const agenteSrv = await db.agentRegistry.create({
    data: {
      name: "Agente Demo · Servidor Planta",
      tokenHash: "b175b617b97797b151c79e723dab55f031a191752b7ad361fcbbe72682806231", // sha256(nxa_demo_srv_0002)
      tokenPrefix: "nxa_demo",
      platform: "linux",
      version: "5.1.0",
      assetId: descubierto.id,
      lastSeenAt: days(-1.1),
      lastReportAt: days(-1.1),
    },
  });
  const fusionSugerida = await db.mergeLog.create({
    data: {
      survivorId: laptopVentas.id,
      absorbedId: descubierto.id,
      score: 0.7,
      rules: JSON.stringify([{ clave: "mac", peso: 0.7 }]),
      mode: "auto",
      state: "sugerido",
      beforeJson: JSON.stringify({
        identity: {
          uuid: laptopVentas.uuid, serialNumber: laptopVentas.serialNumber, assetTag: laptopVentas.assetTag,
          brand: laptopVentas.brand, model: laptopVentas.model,
        },
        nics: [{ mac: MAC_COMPARTIDA, name: "Ethernet", ips: JSON.stringify(["10.30.7.21"]), hostname: "latventas.empresa.local", lastSeenAt: new Date(days(-35)).toISOString() }],
        software: [
          { name: "Google Chrome", version: "125.0.6422.141", publisher: "Google", firstSeenAt: new Date(days(-60)).toISOString(), lastSeenAt: new Date(days(-35)).toISOString(), uninstalledAt: null },
          { name: "Zoom Workplace", version: "6.0.0", publisher: "Zoom", firstSeenAt: new Date(days(-60)).toISOString(), lastSeenAt: new Date(days(-35)).toISOString(), uninstalledAt: null },
        ],
        components: [
          { kind: "cpu", name: "Intel Core i5-1135G7", detail: JSON.stringify({ cores: 4, hilos: 8 }), serial: null },
          { kind: "ram", name: "Samsung M471A1K43DB1", detail: JSON.stringify({ capacidadGb: 8 }), serial: null },
        ],
      }),
      createdAt: days(-1.1),
    },
  });
  // Snapshot del reporte que originó la sugerencia (outcome "creado").
  const collectedSrv = new Date(days(-1.1)).toISOString();
  await db.inventorySnapshot.create({
    data: {
      agentId: agenteSrv.id,
      assetId: descubierto.id,
      source: "agente",
      idempotencyKey: createHash("sha256").update(`${agenteSrv.id}|${collectedSrv}`).digest("hex"),
      payload: JSON.stringify({
        collectedAt: collectedSrv,
        identity: { uuid: "7D8E9F0A-1B2C-3D4E-5F60-718293A4B5C6", serialNumber: "SN-DEMO-L9001", manufacturer: "Lenovo", model: "ThinkPad E14 Gen 2", hostname: "LAP-VENTAS-2" },
        os: { family: "Linux", version: "Ubuntu 24.04 LTS" },
        software: 0,
      }),
      outcome: "creado",
      outcomeDetail: JSON.stringify({ score: 0.7, rules: [{ clave: "mac", peso: 0.7 }], mergeLogId: fusionSugerida.id, agente: agenteSrv.name }),
      createdAt: days(-1.1),
    },
  });

  // ---- Eventos de costo (RF-192): compra + reparación sobre activos existentes ----
  await db.costEvent.createMany({
    data: [
      {
        assetId: gui.id, kind: "compra", amount: 14500, currency: "GTQ",
        date: gui.purchaseDate ?? days(-300), supplierId: suppliers[0]!.id,
        reference: "FAC-2024-0812", notes: "Compra inicial del equipo (mismo monto que purchaseCost: el TCO no duplica)",
        createdById: admin1.id, createdAt: days(-300),
      },
      {
        assetId: laptopTaller.id, kind: "reparacion", amount: 1850, currency: "GTQ",
        date: days(-12), supplierId: suppliers[4]!.id,
        reference: "OT-2451", notes: "Cambio de teclado y bisagra izquierda",
        createdById: admin1.id, createdAt: days(-12),
      },
    ],
  });

  // ---- Eventos de ciclo de vida (RF-191): despliegue inicial + asignación ----
  await db.lifecycleEvent.createMany({
    data: [
      {
        assetId: gui.id, kind: "stage", fromValue: "recibido", toValue: "desplegado",
        reason: "Despliegue inicial tras compra", actorId: admin1.id, createdAt: days(-298),
      },
      {
        assetId: laptopVentas.id, kind: "asignacion", fromValue: null,
        toValue: laptopVentas.assignedToId ? (solicitantes.find((s) => s.id === laptopVentas.assignedToId)?.name ?? "Usuario") : "Usuario",
        reason: "Entrega inicial del equipo", actorId: admin1.id, createdAt: days(-150),
      },
    ],
  });

  const summary: Record<string, number> = {
    sitios: await db.site.count(),
    departamentos: await db.department.count(),
    usuarios: await db.user.count(),
    activos: await db.asset.count(),
    infraestructura: await db.infraItem.count(),
    proyectos: await db.project.count(),
    tareas: await db.task.count(),
    dependencias: await db.taskDependency.count(),
    tickets: await db.ticket.count(),
    comentarios: commentN,
    eventos: eventN,
    accesos: await db.accessRequest.count(),
    proveedores: await db.supplier.count(),
    contratos: await db.contract.count(),
    licencias: await db.license.count(),
    organizaciones: await db.organization.count(),
    direcciones_org: await db.orgAddress.count(),
    actividad: await db.activityLog.count(),
    canales_chat: await db.chatChannel.count(),
    mensajes_chat: await db.chatMessage.count(),
    modulos_texto: await db.textModule.count(), // v4.5.0 (RF-123)
    // v5.1 — inventario vivo
    agentes: await db.agentRegistry.count(), // RF-194
    snapshots_inventario: await db.inventorySnapshot.count(), // RF-195
    fusiones: await db.mergeLog.count(), // RF-197 (1 sugerida en cola de revisión)
    eventos_costo: await db.costEvent.count(), // RF-192
    root_preservado: createdRoot ? 0 : 1, // 1 = ya existía (password respetado)
  };
  return { summary };
}
