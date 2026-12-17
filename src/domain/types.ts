/**
 * Zentrale Domänentypen des NEXUS Control Centers.
 * Alle Werte, die diese Typen zur Laufzeit tragen, sind DEMO-Daten aus der Simulation.
 */

export type ZoneId =
  | 'inbound'
  | 'putaway'
  | 'autostore'
  | 'akl'
  | 'hanging'
  | 'manual'
  | 'picking'
  | 'packing'
  | 'shipping'
  | 'returns';

/** Materialflussklassen. Jede Klasse zählt in ihrer eigenen Einheit. */
export type FlowClass = 'inbound' | 'online' | 'store' | 'returns' | 'transfer';

/** Die vier Filter der Materialflussansicht (Wareneingang läuft immer mit). */
export type FlowFilter = 'online' | 'store' | 'returns' | 'transfer';

export type Status = 'ok' | 'warn' | 'critical' | 'maintenance';

/** Zustand eines Materialflusssegments – bestimmt Farbe und Tempo in der 3D-Ansicht. */
export type FlowState = 'normal' | 'active' | 'high' | 'blocked';

export type SystemGroup = 'autostore' | 'conveyor' | 'hanging' | 'agv' | 'akl' | 'manual';

export type Vec3 = [number, number, number];

/** Achsparalleler Grundriss eines Bereichs in Weltkoordinaten (1 Einheit ≈ 2 m). */
export interface Rect {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
}

export interface ZoneDef {
  id: ZoneId;
  name: string;
  short: string;
  rect: Rect;
  /** Gebäudehöhe des Bereichs (für Hülle und Kamerafahrt). */
  height: number;
  /** Nennkapazität in Flusseinheiten pro Stunde. */
  capacity: number;
  /** Einheit, in der der Durchsatz des Bereichs angezeigt wird. */
  unit: string;
  /** Umrechnung Flusseinheit → Anzeigeeinheit (z. B. Aufträge → Positionen). */
  unitFactor: number;
  /** Wie stark die Kapazität am Personal hängt (0 = vollautomatisch, 1 = rein manuell). */
  staffSensitivity: number;
  staffPlan: number;
  description: string;
}

export type EquipmentKind =
  | 'dock'
  | 'conveyor'
  | 'scanner'
  | 'sorter'
  | 'grid'
  | 'robots'
  | 'ports'
  | 'aisle'
  | 'rail'
  | 'rack'
  | 'vehicle'
  | 'station'
  | 'agv';

export interface ComponentDef {
  id: string;
  name: string;
  kind: 'drive' | 'scanner' | 'switch' | 'port' | 'robot' | 'lift' | 'crane' | 'buffer' | 'gate' | 'workplace' | 'controller';
  /** Position in Weltkoordinaten. */
  pos: Vec3;
}

export interface EquipmentDef {
  id: string;
  zone: ZoneId;
  name: string;
  kind: EquipmentKind;
  system: SystemGroup;
  /** Mittelpunkt und Ausdehnung in Weltkoordinaten. */
  pos: Vec3;
  size: Vec3;
  /** Anteil an der Bereichskapazität (Summe je Bereich = 1). */
  share: number;
  components: ComponentDef[];
}

/** Live-Zustand einer Anlage oder Komponente. */
export interface AssetState {
  status: Status;
  /** 0..1 */
  utilization: number;
  /** In der Einheit des Bereichs pro Stunde. */
  throughput: number;
  /** Prozent, rollierend über die Schicht. */
  availability: number;
  /** Wartende Einheiten vor der Anlage. */
  backlog: number;
  /** Aktive Störung, falls vorhanden. */
  incidentId: string | null;
  /** Zeitpunkt der letzten Wartung (ms). */
  lastMaintenance: number;
  /** Auslastungsverlauf, ein Wert je Simulationsminute. */
  history: number[];
}

export interface ZoneState {
  status: Status;
  /** Verarbeitete Einheiten pro Stunde je Flussklasse. */
  rate: Record<FlowClass, number>;
  /** Rückstau je Flussklasse (Einheiten). */
  queue: Record<FlowClass, number>;
  /** Summe verarbeiteter Einheiten pro Stunde. */
  throughput: number;
  /** Nachfrage (Zulauf) pro Stunde. */
  arrivals: number;
  /** Wirksame Kapazität nach Störungen und Personal. */
  effCapacity: number;
  /** 0..1 */
  utilization: number;
  /** Gesamtrückstau inkl. arbeitsbedingtem Puffer. */
  backlog: number;
  /** Kapazitätsfaktor aus aktiven Störungen (1 = keine Einschränkung). */
  availFactor: number;
  staffActual: number;
  staffPlan: number;
}

export type Priority = 'critical' | 'high' | 'medium' | 'low';
export type IncidentStatus = 'new' | 'in_progress' | 'escalated' | 'resolved';

export interface IncidentLogEntry {
  ts: number;
  text: string;
}

export interface Incident {
  id: string;
  assetId: string;
  assetName: string;
  /** Übergeordnete Anlage, falls die Störung an einer Komponente liegt. */
  equipmentId: string;
  zone: ZoneId;
  ts: number;
  resolvedAt: number | null;
  priority: Priority;
  status: IncidentStatus;
  title: string;
  description: string;
  /** Kapazitätsverlust des Bereichs, 0..1. */
  impact: number;
  /** Geplante Wartung statt ungeplanter Störung. */
  planned: boolean;
  owner: string;
  /** Simulationszeit, zu der die Störung voraussichtlich behoben ist. */
  eta: number;
  affectedOrders: number;
  affectedFlows: FlowClass[];
  log: IncidentLogEntry[];
}

export interface Kpis {
  ordersToday: number;
  /** Erledigte Aufträge pro Stunde (Online + Filiale + Retouren). */
  throughput: number;
  planThroughput: number;
  sla: number;
  availability: number;
  openOrders: number;
  leadTimeMin: number;
  firstPassYield: number;
  storageFill: number;
  inventoryAccuracy: number;
  unavailableItems: number;
  pickAccuracy: number;
  reworkRate: number;
  shipErrorRate: number;
  mttrMin: number;
  mtbfH: number;
}

export interface Tour {
  id: string;
  name: string;
  carrier: string;
  channel: 'online' | 'store';
  /** Cut-off als Minute des Tages. */
  cutoffMin: number;
  /** Abholung als Minute des Tages. */
  pickupMin: number;
  gate: string;
  planned: number;
  staged: number;
  departed: boolean;
  missed: number;
}

/** Ein verfolgter Beispielauftrag aus der Stichprobe, die der Leitstand im Detail zeigt. */
export interface OrderRow {
  id: string;
  channel: 'online' | 'store';
  priority: 'Express' | 'Standard' | 'Filiale' | 'Nachschub';
  /** Auftragspositionen. */
  lines: number;
  /** Artikel (Stück) über alle Positionen. */
  items: number;
  createdAt: number;
  dueAt: number;
  /** Index der Route in LANES. */
  lane: number;
  /** -1 = wartet auf Freigabe, sonst Index in lane.zones. */
  stageIdx: number;
  /** Fortschritt in der aktuellen Stufe, 0..1. */
  progress: number;
  pace: number;
  ageMin: number;
  zone: ZoneId | null;
  stage: string;
  /** Minuten bis zum Cut-off (negativ = überfällig). */
  dueMin: number;
  /** Geschätzte Restdauer bis Versand in Minuten. */
  etaMin: number;
  risk: 'ok' | 'warn' | 'critical';
}

export interface ReturnsState {
  receivedToday: number;
  processedToday: number;
  resaleRate: number;
  processingH: number;
  restockMin: number;
  reorderMatch: number;
  gradeA: number;
  gradeB: number;
  blocked: number;
}

/** Ein Schnappschuss je Simulationsminute – Grundlage für Trends, Replay und Analytics. */
export interface Snapshot {
  t: number;
  throughput: number;
  plan: number;
  sla: number;
  availability: number;
  openOrders: number;
  ordersToday: number;
  shipBacklog: number;
  returnsIn: number;
  demand: Record<'online' | 'store' | 'returns', number>;
  zones: Record<ZoneId, { u: number; q: number; tp: number; st: Status; af: number }>;
}

export interface HourBucket {
  hour: number;
  plan: number;
  actual: number;
  returns: number;
}

export interface SimState {
  now: number;
  tick: number;
  seed: number;
  zones: Record<ZoneId, ZoneState>;
  assets: Record<string, AssetState>;
  incidents: Incident[];
  incidentSeq: number;
  kpis: Kpis;
  /** Auftragsvorrat, der noch nicht in die Halle freigegeben wurde. */
  pool: Record<'online' | 'store', number>;
  received: Record<'online' | 'store' | 'returns', number>;
  completed: Record<'online' | 'store' | 'returns', number>;
  tours: Tour[];
  shipBacklog: number;
  returns: ReturnsState;
  history: Snapshot[];
  hours: HourBucket[];
  /** Langsame Zufallsdrift je Nachfragekanal. */
  drift: Record<FlowClass, number>;
  nextIncidentAt: number;
  nextStaffAt: number;
  dayKey: string;
  /** Rückstau je Route und Bearbeitungsstufe (Index wie LANES / lane.zones). */
  laneQ: number[][];
  /** Zuletzt verarbeitete Rate je Route und Stufe (Einheiten/h). */
  laneOut: number[][];
  /** Geglättete Versandrate je Kanal (Aufträge/h). */
  shipRate: Record<'online' | 'store', number>;
  /** Nach verpasstem Cut-off auf die nächste Tour übertragene Aufträge. */
  shipCarry: Record<'online' | 'store', number>;
  orders: OrderRow[];
  orderSeq: number;
  /** Beginn des Beobachtungszeitraums (für MTBF). */
  obsStart: number;
  /** Nachfragefaktor – 1 im Normalbetrieb, >1 in Peak-Szenarien. */
  demandFactor: number;
}

export type Selection =
  | { level: 'site' }
  | { level: 'zone'; zone: ZoneId }
  | { level: 'equipment'; zone: ZoneId; equipment: string }
  | { level: 'component'; zone: ZoneId; equipment: string; component: string };

export type TimeMode = 'live' | '15m' | '1h' | 'shift' | 'sim';
