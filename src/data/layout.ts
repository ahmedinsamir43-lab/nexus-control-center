/**
 * Statisches Anlagenmodell des fiktiven Distribution Campus.
 * Bereiche → Anlagen → Komponenten, alles in Weltkoordinaten (1 Einheit ≈ 2 m).
 * Die 3D-Szene, die Simulation und alle Listen lesen ausschließlich aus dieser Datei.
 */
import type { ComponentDef, EquipmentDef, EquipmentKind, SystemGroup, Vec3, ZoneDef, ZoneId } from '../domain/types';

export const SITE = {
  name: 'Distribution Campus Germany (Demo)',
  short: 'Distribution Center',
  bounds: { x0: -60, x1: 60, z0: -34, z1: 32 },
};

export const ZONES: ZoneDef[] = [
  {
    id: 'inbound', name: 'Wareneingang', short: 'WE', rect: { x0: -60, x1: -44, z0: -6, z1: 32 }, height: 9,
    capacity: 1420, unit: 'Behälter/h', unitFactor: 1, staffSensitivity: 0.7, staffPlan: 12,
    description: 'Entladung, Vereinnahmung und Identifikation ankommender Ware an vier Toren.',
  },
  {
    id: 'putaway', name: 'Einlagerung', short: 'EL', rect: { x0: -42, x1: -28, z0: -6, z1: 32 }, height: 9,
    capacity: 1880, unit: 'Behälter/h', unitFactor: 1, staffSensitivity: 0.6, staffPlan: 10,
    description: 'Dekantieren, Umpacken in Systembehälter und Verteilung auf die Lagersysteme.',
  },
  {
    id: 'autostore', name: 'AutoStore', short: 'AS', rect: { x0: -26, x1: 4, z0: -34, z1: -8 }, height: 9,
    capacity: 3250, unit: 'Behälter/h', unitFactor: 1.6, staffSensitivity: 0.25, staffPlan: 8,
    description: 'Kompaktlager mit Roboterflotte auf dem Grid und sechs Ports zur Ware-zur-Person-Bedienung.',
  },
  {
    id: 'akl', name: 'AKL', short: 'AKL', rect: { x0: 6, x1: 32, z0: -34, z1: -8 }, height: 17,
    capacity: 1900, unit: 'Behälter/h', unitFactor: 1.3, staffSensitivity: 0.1, staffPlan: 4,
    description: 'Automatisches Kleinteilelager mit vier Gassen, Regalbediengeräten und Vorzone.',
  },
  {
    id: 'hanging', name: 'Hängeförderer', short: 'HF', rect: { x0: 34, x1: 60, z0: -34, z1: -8 }, height: 11,
    capacity: 1560, unit: 'Teile/h', unitFactor: 1.7, staffSensitivity: 0.4, staffPlan: 9,
    description: 'Hängewarenlager mit Pufferloops und Taschensorter für Konfektion.',
  },
  {
    id: 'manual', name: 'Manuelles Lager', short: 'ML', rect: { x0: -60, x1: -28, z0: -34, z1: -8 }, height: 10,
    capacity: 1060, unit: 'Paletten/h', unitFactor: 0.12, staffSensitivity: 0.85, staffPlan: 9,
    description: 'Palettenregale und Blocklager für Großteile, Reserve und Sperrigware.',
  },
  {
    id: 'picking', name: 'Kommissionierung', short: 'KOM', rect: { x0: -26, x1: 6, z0: -6, z1: 14 }, height: 8,
    capacity: 5050, unit: 'Positionen/h', unitFactor: 2.6, staffSensitivity: 0.9, staffPlan: 34,
    description: 'Pickzonen für Ware-zur-Person und Fachboden, inklusive Konsolidierungspuffer.',
  },
  {
    id: 'packing', name: 'Verpackung', short: 'VP', rect: { x0: 8, x1: 34, z0: -6, z1: 14 }, height: 8,
    capacity: 4950, unit: 'Pakete/h', unitFactor: 1.06, staffSensitivity: 0.9, staffPlan: 28,
    description: 'Vier Packlinien mit Kartonaufrichtern, Etikettierung und Abförderung.',
  },
  {
    id: 'shipping', name: 'Versand', short: 'VS', rect: { x0: 36, x1: 60, z0: -6, z1: 32 }, height: 9,
    capacity: 5150, unit: 'Sendungen/h', unitFactor: 1.04, staffSensitivity: 0.5, staffPlan: 14,
    description: 'Versandsorter mit Ausschleusung auf Endstellen und Teleskopbänder, Filialbereitstellung und sechs Warenausgangstore.',
  },
  {
    id: 'returns', name: 'Retouren', short: 'RT', rect: { x0: -26, x1: 34, z0: 16, z1: 32 }, height: 8,
    capacity: 590, unit: 'Retouren/h', unitFactor: 1, staffSensitivity: 0.9, staffPlan: 12,
    description: 'Retourenannahme, Qualitätsprüfung, Sperrlager und Rückführung in den Bestand.',
  },
];

export const ZONE_BY_ID = Object.fromEntries(ZONES.map((z) => [z.id, z])) as Record<ZoneId, ZoneDef>;
export const ZONE_IDS = ZONES.map((z) => z.id);

export const zoneCenter = (id: ZoneId): Vec3 => {
  const r = ZONE_BY_ID[id].rect;
  return [(r.x0 + r.x1) / 2, 0, (r.z0 + r.z1) / 2];
};

export const SYSTEM_LABEL: Record<SystemGroup, string> = {
  autostore: 'AutoStore',
  conveyor: 'Fördertechnik',
  hanging: 'Hängeförderer',
  agv: 'FTS / AGV',
  akl: 'AKL',
  manual: 'Manuelle Bereiche',
};

/* ------------------------------------------------------------------ */
/* Anlagen und Komponenten                                             */
/* ------------------------------------------------------------------ */

type C = [name: string, kind: ComponentDef['kind'], pos: Vec3];

function eq(
  id: string, zone: ZoneId, name: string, kind: EquipmentKind, system: SystemGroup,
  pos: Vec3, size: Vec3, share: number, comps: C[],
): EquipmentDef {
  return {
    id, zone, name, kind, system, pos, size, share,
    components: comps.map(([cname, ckind, cpos], i) => ({ id: `${id}.c${i + 1}`, name: cname, kind: ckind, pos: cpos })),
  };
}

const row = (n: number, from: number, to: number) =>
  Array.from({ length: n }, (_, i) => (n === 1 ? (from + to) / 2 : from + ((to - from) * i) / (n - 1)));

const WE_GATES = row(4, 1, 25);
const VS_GATES = row(6, -2, 28);
const AS_PORTS = row(6, -22, 0);
const AKL_AISLES = row(4, 9.6, 28.4);

export const EQUIPMENT: EquipmentDef[] = [
  /* Wareneingang */
  eq('we-docks', 'inbound', 'Wareneingangstore 1–4', 'dock', 'manual', [-59, 2, 13], [2, 4, 34], 0.3,
    WE_GATES.map((z, i) => [`Tor WE-${i + 1}`, 'gate', [-59.2, 1.6, z]] as C)),
  eq('we-tele', 'inbound', 'Teleskopförderer', 'conveyor', 'conveyor', [-54, 0.8, 13], [7, 1.2, 30], 0.25, [
    ['Antrieb T1', 'drive', [-55, 1, 1]], ['Antrieb T3', 'drive', [-55, 1, 17]],
  ]),
  eq('we-conv', 'inbound', 'Sammelförderer WE', 'conveyor', 'conveyor', [-49.6, 0.8, 13], [1.4, 1.2, 30], 0.2, [
    ['Antrieb S1', 'drive', [-49.6, 1, 24]], ['Weiche S2', 'switch', [-49.6, 1, 13]],
  ]),
  eq('we-scan', 'inbound', 'I-Punkt / Scantunnel', 'scanner', 'conveyor', [-46.6, 1.5, 13], [3, 3, 3], 0.25, [
    ['Scanner I-1', 'scanner', [-47.2, 2.2, 13]], ['Volumenmessung', 'controller', [-46, 2.2, 13]],
  ]),

  /* Einlagerung */
  eq('pa-decant', 'putaway', 'Dekantierstationen', 'station', 'manual', [-38.5, 1.1, 20], [4, 2.2, 20], 0.4, [
    ['Dekantierplatz 1', 'workplace', [-38.5, 1.4, 12]], ['Dekantierplatz 3', 'workplace', [-38.5, 1.4, 20]],
    ['Dekantierplatz 5', 'workplace', [-38.5, 1.4, 28]],
  ]),
  eq('pa-conv', 'putaway', 'Förderstrecke Einlagerung', 'conveyor', 'conveyor', [-32, 0.8, 10], [1.4, 1.2, 36], 0.4, [
    ['Antrieb E1', 'drive', [-32, 1, 22]], ['Weiche E-Nord', 'switch', [-32, 1, -4]], ['Rückstauzone E', 'buffer', [-32, 1, 6]],
  ]),
  eq('pa-agv', 'putaway', 'FTS-Flotte', 'agv', 'agv', [-37, 0.6, 2], [8, 1.2, 8], 0.2, [
    ['FTS 01', 'robot', [-39, 0.6, 0]], ['FTS 02', 'robot', [-36, 0.6, 0]],
    ['FTS 03', 'robot', [-39, 0.6, 4]], ['Ladestation', 'controller', [-36, 0.9, 4]],
  ]),

  /* Manuelles Lager */
  eq('mn-rack-a', 'manual', 'Palettenregal Block A', 'rack', 'manual', [-54, 4, -22], [8, 8, 20], 0.25, [
    ['Übergabeplatz A', 'buffer', [-54, 0.8, -11]],
  ]),
  eq('mn-rack-b', 'manual', 'Palettenregal Block B', 'rack', 'manual', [-44, 4, -22], [8, 8, 20], 0.25, [
    ['Übergabeplatz B', 'buffer', [-44, 0.8, -11]],
  ]),
  eq('mn-rack-c', 'manual', 'Palettenregal Block C', 'rack', 'manual', [-34, 4, -22], [8, 8, 20], 0.2, [
    ['Übergabeplatz C', 'buffer', [-34, 0.8, -11]],
  ]),
  eq('mn-fork', 'manual', 'Staplerflotte', 'vehicle', 'manual', [-44, 1, -10.2], [30, 2, 3], 0.3, [
    ['Stapler 1', 'robot', [-52, 1, -10.2]], ['Stapler 2', 'robot', [-44, 1, -10.2]], ['Stapler 3', 'robot', [-36, 1, -10.2]],
  ]),

  /* AutoStore */
  eq('as-grid', 'autostore', 'Lagergrid', 'grid', 'autostore', [-11, 3, -23.5], [26, 6, 17], 0.2, [
    ['Grid-Controller', 'controller', [-23, 6.6, -31]], ['Grid-Zone Nord', 'buffer', [-11, 6.4, -29]],
    ['Grid-Zone Süd', 'buffer', [-11, 6.4, -18]],
  ]),
  eq('as-robots', 'autostore', 'Roboterflotte', 'robots', 'autostore', [-11, 6.5, -23.5], [26, 1, 17], 0.3,
    Array.from({ length: 10 }, (_, i) => [`Roboter R-${String(i + 1).padStart(2, '0')}`, 'robot',
      [-22 + (i % 5) * 5.5, 6.45, -29 + Math.floor(i / 5) * 9]] as C)),
  eq('as-ports', 'autostore', 'Ports 1–6', 'ports', 'autostore', [-11, 1.2, -12.6], [26, 2.4, 3], 0.4,
    AS_PORTS.map((x, i) => [`Port ${i + 1}`, 'port', [x, 1.5, -12.6]] as C)),
  eq('as-conv', 'autostore', 'Behälterförderer AutoStore', 'conveyor', 'conveyor', [-11, 0.8, -9.8], [28, 1.2, 1.4], 0.1, [
    ['Antrieb A1', 'drive', [-20, 1, -9.8]], ['Scanner A1', 'scanner', [-4, 1.4, -9.8]],
  ]),

  /* AKL */
  ...AKL_AISLES.map((x, i) =>
    eq(`akl-a${i + 1}`, 'akl', `Gasse ${i + 1}`, 'aisle', 'akl', [x, 7.5, -23.5], [5.4, 15, 17], 0.2, [
      [`RBG ${i + 1}`, 'crane', [x, 4, -23.5]], [`Lift ${i + 1}`, 'lift', [x, 2.5, -14.2]],
    ])),
  eq('akl-pre', 'akl', 'Vorzone AKL', 'conveyor', 'conveyor', [19, 0.8, -10.6], [24, 1.2, 2.4], 0.2, [
    ['Antrieb V1', 'drive', [10, 1, -10.6]], ['Weiche V2', 'switch', [19, 1, -10.6]], ['Scanner V3', 'scanner', [27, 1.4, -10.6]],
  ]),

  /* Hängeförderer */
  eq('hg-buf-a', 'hanging', 'Pufferloop A', 'rail', 'hanging', [41, 6, -25], [10, 1, 14], 0.25, [
    ['Antrieb HA', 'drive', [37, 6.2, -25]],
  ]),
  eq('hg-buf-b', 'hanging', 'Pufferloop B', 'rail', 'hanging', [53, 6, -25], [10, 1, 14], 0.25, [
    ['Antrieb HB', 'drive', [57, 6.2, -25]],
  ]),
  eq('hg-sorter', 'hanging', 'Taschensorter', 'rail', 'hanging', [47, 4.6, -13], [22, 1, 5], 0.3, [
    ['Antrieb TS', 'drive', [38, 4.8, -13]], ['Weiche TS-2', 'switch', [47, 4.8, -15.2]], ['Beladestation', 'workplace', [55, 1.4, -13]],
  ]),
  eq('hg-unload', 'hanging', 'Entladestationen', 'station', 'hanging', [47, 1.1, -9.6], [18, 2.2, 1.8], 0.2, [
    ['Entladeplatz 1', 'workplace', [41, 1.4, -9.6]], ['Entladeplatz 2', 'workplace', [53, 1.4, -9.6]],
  ]),

  /* Kommissionierung */
  eq('pk-zone-a', 'picking', 'Pickzone A (Ware-zur-Person)', 'station', 'manual', [-18, 1.1, -1.8], [12, 2.2, 4.4], 0.3, [
    ['Pickplatz A1', 'workplace', [-22, 1.4, -1.8]], ['Pickplatz A3', 'workplace', [-18, 1.4, -1.8]],
    ['Pickplatz A5', 'workplace', [-14, 1.4, -1.8]],
  ]),
  eq('pk-zone-b', 'picking', 'Pickzone B (Fachboden)', 'rack', 'manual', [-18, 1.5, 9.4], [12, 3, 7], 0.2, [
    ['Übergabe B', 'buffer', [-18, 0.9, 5.6]],
  ]),
  eq('pk-zone-c', 'picking', 'Pickzone C (Schnelldreher)', 'rack', 'manual', [-3, 1.5, 9.4], [13, 3, 7], 0.15, [
    ['Übergabe C', 'buffer', [-3, 0.9, 5.6]],
  ]),
  eq('pk-cons', 'picking', 'Konsolidierungspuffer', 'station', 'conveyor', [-3, 1.1, -1.8], [13, 2.2, 4.4], 0.15, [
    ['Weiche K1', 'switch', [-7, 1, -1.8]], ['Scanner K2', 'scanner', [-3, 1.4, -1.8]], ['Pufferbahn K3', 'buffer', [1, 1, -1.8]],
  ]),
  eq('pk-conv', 'picking', 'Fördertechnik Bereich B', 'conveyor', 'conveyor', [-10, 0.8, 3.5], [31, 1.2, 1.5], 0.2, [
    ['Antrieb B1', 'drive', [-22, 1, 3.5]], ['Antrieb B2', 'drive', [-8, 1, 3.5]], ['Weiche B3', 'switch', [-13, 1, 3.5]],
    ['Scanner B4', 'scanner', [0, 1.4, 3.5]], ['Rückstauzone B', 'buffer', [4, 1, 3.5]],
  ]),

  /* Verpackung */
  ...row(4, -2.6, 10.8).map((z, i) =>
    eq(`pc-line-${i + 1}`, 'packing', `Packlinie ${i + 1}`, 'station', 'manual', [21.5, 1.1, z], [18, 2.2, 2.6], 0.2, [
      [`Packplatz ${i + 1}.1`, 'workplace', [15, 1.4, z]], [`Packplatz ${i + 1}.4`, 'workplace', [24, 1.4, z]],
      [`Etikettierer ${i + 1}`, 'scanner', [29.5, 1.5, z]],
    ])),
  eq('pc-carton', 'packing', 'Kartonaufrichter', 'station', 'conveyor', [10.2, 1.4, 4], [2.6, 2.8, 12], 0.08, [
    ['Aufrichter 1', 'controller', [10.2, 1.8, 0]], ['Aufrichter 2', 'controller', [10.2, 1.8, 8]],
  ]),
  eq('pc-conv', 'packing', 'Abförderer Verpackung', 'conveyor', 'conveyor', [32.6, 0.8, 4], [1.4, 1.2, 18], 0.12, [
    ['Antrieb P1', 'drive', [32.6, 1, 10]], ['Scanner P2', 'scanner', [32.6, 1.4, 3.5]],
  ]),

  /* Versand */
  // Liniensorter: Zuführung im Norden, gerade Linie nach Süden, Ausschleusung über Schrägbänder nach Osten (Maße in scene/sorter.ts).
  eq('sh-sorter', 'shipping', 'Versandsorter', 'sorter', 'conveyor', [47, 1.95, 3.6], [12, 3.9, 18.8], 0.4, [
    ['Antrieb SO-1', 'drive', [43, 2.8, 12.3]], ['Einschleusung', 'switch', [41, 3.3, -5]],
    ['Hauptscanner', 'scanner', [42, 4.9, -3.6]], ['Sortersteuerung', 'controller', [40.3, 1.8, 5]],
  ]),
  eq('sh-chutes', 'shipping', 'Endstellen', 'station', 'conveyor', [55.5, 0.9, 4], [4, 1.8, 16], 0.15, [
    ['Teleskopbänder WA-1 bis WA-3', 'buffer', [55, 1.3, 4]], ['Rollbehälter-Endstellen', 'buffer', [55.4, 1.3, 7]],
  ]),
  eq('sh-stage', 'shipping', 'Bereitstellung Filiale', 'station', 'manual', [46, 0.9, 24], [16, 1.8, 10], 0.15, [
    ['Stellfläche Nord', 'buffer', [42, 0.9, 24]], ['Stellfläche Süd', 'buffer', [50, 0.9, 24]],
  ]),
  eq('sh-docks', 'shipping', 'Warenausgangstore 1–6', 'dock', 'manual', [59, 2, 13], [2, 4, 34], 0.3,
    VS_GATES.map((z, i) => [`Tor WA-${i + 1}`, 'gate', [59.2, 1.6, z]] as C)),

  /* Retouren */
  eq('rt-recv', 'returns', 'Retourenannahme', 'dock', 'manual', [-18, 1.2, 29.6], [12, 2.4, 3.6], 0.25, [
    ['Tor RT-1', 'gate', [-21, 1.6, 31.2]], ['Scanner RT', 'scanner', [-14, 1.5, 28.4]],
  ]),
  eq('rt-qc', 'returns', 'Qualitätsprüfung', 'station', 'manual', [0, 1.1, 23.5], [20, 2.2, 5], 0.4, [
    // Gruppen statt einzelner Plätze: keine Auswertung, die sich auf eine Person beziehen lässt.
    ['Prüfplätze 1 bis 4', 'workplace', [-6, 1.4, 23.8]], ['Prüfplätze 5 bis 7', 'workplace', [1, 1.4, 23.8]], ['Prüfplätze 8 bis 10', 'workplace', [7, 1.4, 23.8]],
  ]),
  eq('rt-block', 'returns', 'Sperrlager', 'rack', 'manual', [25, 2, 27], [14, 4, 7], 0.1, [
    ['Sperrlager-Übergabe', 'buffer', [17.5, 0.9, 27]],
  ]),
  eq('rt-conv', 'returns', 'Wiedereinlagerungsförderer', 'conveyor', 'conveyor', [-4, 0.8, 17.6], [44, 1.2, 1.4], 0.25, [
    ['Antrieb W1', 'drive', [10, 1, 17.6]], ['Weiche W2', 'switch', [0, 1, 17.6]], ['Scanner W3', 'scanner', [-18, 1.4, 17.6]],
  ]),
];

export const EQUIPMENT_BY_ID: Record<string, EquipmentDef> = Object.fromEntries(EQUIPMENT.map((e) => [e.id, e]));
export const EQUIPMENT_BY_ZONE = Object.fromEntries(
  ZONE_IDS.map((z) => [z, EQUIPMENT.filter((e) => e.zone === z)]),
) as Record<ZoneId, EquipmentDef[]>;

export interface AssetRef {
  id: string;
  name: string;
  zone: ZoneId;
  equipment: EquipmentDef;
  component: ComponentDef | null;
}

/** Flache Liste aller Anlagen und Komponenten, für Suche und Störungszuordnung. */
export const ASSETS: AssetRef[] = EQUIPMENT.flatMap((e) => [
  { id: e.id, name: e.name, zone: e.zone, equipment: e, component: null },
  ...e.components.map((c) => ({ id: c.id, name: c.name, zone: e.zone, equipment: e, component: c })),
]);
export const ASSET_BY_ID: Record<string, AssetRef> = Object.fromEntries(ASSETS.map((a) => [a.id, a]));

/** Komponente anhand ihres Namens finden (für vordefinierte Demo-Störungen). */
export const findComponent = (equipmentId: string, name: string): string => {
  const c = EQUIPMENT_BY_ID[equipmentId]?.components.find((x) => x.name === name);
  if (!c) throw new Error(`Komponente nicht gefunden: ${equipmentId} / ${name}`);
  return c.id;
};

export { WE_GATES, VS_GATES, AS_PORTS, AKL_AISLES };
