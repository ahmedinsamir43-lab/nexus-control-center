/**
 * Abgeleitete Sichten auf den Simulationszustand.
 * Reine Funktionen ohne UI – Seiten und KI-Modul greifen nur hierüber auf Details zu.
 */
import { EQUIPMENT, EQUIPMENT_BY_ID, SYSTEM_LABEL, ZONES, ZONE_BY_ID, ZONE_IDS } from '../data/layout';
import { LANES } from '../data/flows';
import { minutesUntil, planRate, hourOf, planVolume, minuteOfDay } from '../sim/demand';
import { PRIORITY_RANK, isActive } from '../sim/incidents';
import type { EquipmentDef, Incident, SimState, Snapshot, Status, SystemGroup, Tour, ZoneId } from './types';

export const STATUS_RANK: Record<Status, number> = { critical: 0, warn: 1, maintenance: 2, ok: 3 };
export const STATUS_LABEL: Record<Status, string> = { ok: 'Normal', warn: 'Warnung', critical: 'Störung', maintenance: 'Wartung' };

export const activeIncidents = (s: SimState): Incident[] =>
  s.incidents.filter(isActive).sort((a, b) => PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] || b.ts - a.ts);

/** Ungeplante aktive Störungen – das ist die Zahl im Navigations-Badge. */
export const openFaultCount = (s: SimState): number => s.incidents.filter((i) => isActive(i) && !i.planned).length;

export interface SystemRow {
  system: SystemGroup;
  label: string;
  availability: number;
  utilization: number;
  status: Status;
  equipment: number;
  faults: number;
}

export function systemStatus(s: SimState): SystemRow[] {
  const groups: SystemGroup[] = ['autostore', 'conveyor', 'hanging', 'agv', 'akl'];
  return groups.map((system) => {
    const eq = EQUIPMENT.filter((e) => e.system === system);
    const st = eq.map((e) => s.assets[e.id]);
    const worst = st.reduce<Status>((w, a) => (STATUS_RANK[a.status] < STATUS_RANK[w] ? a.status : w), 'ok');
    return {
      system, label: SYSTEM_LABEL[system],
      availability: st.reduce((a, x) => a + x.availability, 0) / st.length,
      utilization: st.reduce((a, x) => a + x.utilization, 0) / st.length,
      status: worst, equipment: eq.length,
      faults: st.filter((a) => a.status === 'critical' || a.status === 'warn').length,
    };
  });
}

export interface AssetRow {
  def: EquipmentDef;
  status: Status;
  utilization: number;
  throughput: number;
  availability: number;
  backlog: number;
  unit: string;
}

export const equipmentRows = (s: SimState, zone?: ZoneId): AssetRow[] =>
  EQUIPMENT.filter((e) => !zone || e.zone === zone).map((def) => {
    const a = s.assets[def.id];
    return { def, status: a.status, utilization: a.utilization, throughput: a.throughput, availability: a.availability, backlog: a.backlog, unit: ZONE_BY_ID[def.zone].unit };
  });

/** Anlagen mit Handlungsbedarf, schlimmste zuerst. */
export const criticalAssets = (s: SimState, limit = 5): AssetRow[] =>
  equipmentRows(s)
    .filter((r) => r.status !== 'ok' || r.utilization > 0.95)
    .sort((a, b) => STATUS_RANK[a.status] - STATUS_RANK[b.status] || b.utilization - a.utilization)
    .slice(0, limit);

export interface BacklogRow {
  zone: ZoneId;
  name: string;
  backlog: number;
  unit: string;
  /** Minuten, um den Rückstau bei aktuellem Durchsatz abzubauen. */
  delayMin: number;
  status: Status;
  utilization: number;
}

export const backlogs = (s: SimState): BacklogRow[] =>
  ZONE_IDS.map((id) => {
    const z = s.zones[id];
    const def = ZONE_BY_ID[id];
    return {
      zone: id, name: def.name, backlog: z.backlog * def.unitFactor, unit: def.unit.replace('/h', ''),
      delayMin: z.throughput > 1 ? (z.backlog / z.throughput) * 60 : 0, status: z.status, utilization: z.utilization,
    };
  }).sort((a, b) => b.delayMin - a.delayMin);

export interface TourView extends Tour {
  minutesLeft: number;
  remaining: number;
  projected: number;
  /** Voraussichtlich nicht rechtzeitig fertig werdende Aufträge. */
  gap: number;
  risk: 'ok' | 'warn' | 'critical' | 'departed';
  progress: number;
}

export function tourViews(s: SimState): TourView[] {
  const hour = hourOf(s.now);
  return s.tours
    .map((t) => {
      const minutesLeft = minutesUntil(s.now, t.cutoffMin);
      const perf = Math.min(1.15, Math.max(0.3, s.shipRate[t.channel] / Math.max(1, planRate(t.channel, hour))));
      const active = !t.departed && s.tours.filter((x) => x.channel === t.channel && !x.departed)
        .every((x) => minutesUntil(s.now, x.cutoffMin) >= minutesLeft);
      const remaining = Math.max(0, t.planned - t.staged);
      const projected = active ? planVolume(t.channel, hour - 0.7, hour - 0.7 + minutesLeft / 60) * perf : remaining;
      const gap = active ? Math.max(0, remaining - projected) : 0;
      const risk: TourView['risk'] = t.departed ? 'departed' : gap > t.planned * 0.06 ? 'critical' : gap > t.planned * 0.015 ? 'warn' : 'ok';
      return { ...t, minutesLeft, remaining, projected, gap, risk, progress: Math.min(1, t.staged / Math.max(1, t.planned)) };
    })
    .sort((a, b) => Number(a.departed) - Number(b.departed) || a.minutesLeft - b.minutesLeft);
}

/** Nächste noch offene Tour (optional je Kanal). */
export const nextTour = (s: SimState, channel?: 'online' | 'store'): TourView | undefined =>
  tourViews(s).find((t) => !t.departed && (!channel || t.channel === channel));

/** Versandbereite Pakete: bereitgestellte Aufträge aller offenen Touren × Pakete je Auftrag. */
export const readyParcels = (s: SimState): number =>
  s.tours.filter((t) => !t.departed).reduce((a, t) => a + t.staged * (t.channel === 'online' ? 1.06 : 3.4), 0);

export const atRiskShipments = (s: SimState): number => tourViews(s).reduce((a, t) => a + t.gap, 0);

/** Rückstand offener Aufträge nach Alter. */
export function ageBuckets(s: SimState): { label: string; value: number }[] {
  const delayH = (s.kpis.leadTimeMin - 94) / 60;
  const base = [0.46, 0.27, 0.17, 0.08, 0.02];
  const shift = Math.min(0.6, Math.max(0, delayH) * 0.5);
  const w = base.map((b, i) => b * (1 - shift) + shift * [0.18, 0.24, 0.28, 0.2, 0.1][i]);
  const sum = w.reduce((a, b) => a + b, 0);
  return ['< 1 h', '1–2 h', '2–4 h', '4–8 h', '> 8 h'].map((label, i) => ({ label, value: (s.kpis.openOrders * w[i]) / sum }));
}

/** Aufträge, die sich gerade in der Halle befinden (freigegeben, noch nicht versendet). */
export const ordersInProcess = (s: SimState): number => s.kpis.openOrders - s.pool.online - s.pool.store;

/** Hochrechnung der kritischen Aufträge aus der verfolgten Stichprobe. */
export function criticalOrderEstimate(s: SimState): number {
  const share = s.orders.filter((o) => o.risk === 'critical').length / Math.max(1, s.orders.length);
  return s.kpis.openOrders * share;
}

export interface ChainStep {
  zone: ZoneId;
  title: string;
  text: string;
  severity: Status;
}

const EFFECT: Partial<Record<ZoneId, string>> = {
  putaway: 'Einlagerung staut zurück',
  autostore: 'Behälterbereitstellung verzögert',
  akl: 'Behälterbereitstellung verzögert',
  hanging: 'Hängeware kommt verzögert',
  manual: 'Nachschub aus dem Palettenlager verzögert',
  picking: 'verzögerte Kommissionierung',
  packing: 'Packlinien laufen ungleichmäßig',
  shipping: 'Versandbereitstellung verzögert',
};

/** Wirkungskette einer Störung auf die nachgelagerten Prozesse. */
export function impactChain(s: SimState, inc: Incident): ChainStep[] {
  const z = s.zones[inc.zone];
  const def = ZONE_BY_ID[inc.zone];
  const steps: ChainStep[] = [
    {
      zone: inc.zone, title: inc.assetName,
      text: inc.planned ? `geplant außer Betrieb, Kapazität ${def.name} −${Math.round(inc.impact * 100)} %` : `reduzierte Leistung, Kapazität ${def.name} −${Math.round(inc.impact * 100)} %`,
      severity: inc.planned ? 'maintenance' : inc.priority === 'critical' || inc.priority === 'high' ? 'critical' : 'warn',
    },
  ];
  const fluid = Object.values(z.queue).reduce((a, b) => a + b, 0);
  steps.push({
    zone: inc.zone, title: `Rückstau ${def.name}`,
    text: fluid > 1 ? `${Math.round(z.backlog * def.unitFactor).toLocaleString('de-DE')} ${def.unit.replace('/h', '')} warten, Auslastung ${Math.round(z.utilization * 100)} %`
      : `noch kein Rückstau, Auslastung ${Math.round(z.utilization * 100)} % – Reserve ${Math.round((1 - z.utilization) * 100)} %`,
    severity: fluid > def.capacity * 0.035 ? 'critical' : z.utilization > 0.94 ? 'warn' : 'ok',
  });
  const seen = new Set<ZoneId>([inc.zone]);
  const order: ZoneId[] = [];
  for (const l of LANES) {
    const idx = l.zones.indexOf(inc.zone);
    if (idx < 0) continue;
    for (const d of l.zones.slice(idx + 1)) if (!seen.has(d)) { seen.add(d); order.push(d); }
  }
  const rank = (id: ZoneId) => ZONE_IDS.indexOf(id);
  for (const d of order.sort((a, b) => rank(a) - rank(b))) {
    const dz = s.zones[d];
    const starving = dz.arrivals < dz.effCapacity * 0.8 && fluid > 1;
    steps.push({
      zone: d, title: ZONE_BY_ID[d].name,
      text: `${EFFECT[d] ?? 'nachgelagert betroffen'}${starving ? ' – Zulauf unter Plan' : ''}, Auslastung ${Math.round(dz.utilization * 100)} %`,
      severity: dz.status === 'critical' ? 'critical' : starving || dz.status === 'warn' ? 'warn' : 'ok',
    });
  }
  if (seen.has('shipping') || inc.zone === 'shipping') {
    const risky = tourViews(s).filter((t) => !t.departed && inc.affectedFlows.includes(t.channel)).slice(0, 2);
    for (const t of risky) {
      steps.push({
        zone: 'shipping', title: `Cut-off ${t.name}`,
        text: t.gap > 0 ? `gefährdet: voraussichtlich ${Math.round(t.gap).toLocaleString('de-DE')} Aufträge nicht rechtzeitig (${formatMin(t.cutoffMin)} Uhr)`
          : `aktuell erreichbar (${formatMin(t.cutoffMin)} Uhr, noch ${Math.round(t.remaining).toLocaleString('de-DE')} Aufträge offen)`,
        severity: t.risk === 'critical' ? 'critical' : t.risk === 'warn' ? 'warn' : 'ok',
      });
    }
  }
  return steps;
}

const formatMin = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

export type KpiKey = 'ordersToday' | 'throughput' | 'sla' | 'availability' | 'openOrders' | 'shipBacklog';

/** Verlauf einer Kennzahl aus den Minuten-Schnappschüssen (letzte `n` Werte). */
export const kpiSeries = (s: SimState, key: KpiKey, n = 60): number[] => s.history.slice(-n).map((h) => h[key]);

/** Veränderung gegenüber dem Wert vor `minutesBack` Minuten, in Prozent bzw. Prozentpunkten. */
export function kpiDelta(s: SimState, key: KpiKey, minutesBack = 60): { abs: number; pct: number } {
  const h = s.history;
  const now = h[h.length - 1]?.[key] ?? 0;
  const then = h[Math.max(0, h.length - 1 - minutesBack)]?.[key] ?? now;
  return { abs: now - then, pct: then !== 0 ? ((now - then) / then) * 100 : 0 };
}

/** „Aufträge heute" wächst naturgemäß – verglichen wird deshalb mit dem Plan bis jetzt. */
export function ordersVsPlan(s: SimState): number {
  const hour = hourOf(s.now);
  const plan = planVolume('online', 0, hour) + planVolume('store', 0, hour) + planVolume('returns', 0, hour);
  return plan > 0 ? ((s.kpis.ordersToday - plan) / plan) * 100 : 0;
}

export interface StaffRow {
  zone: ZoneId;
  name: string;
  actual: number;
  plan: number;
  /** Einheiten je Mitarbeiterstunde in der Anzeigeeinheit des Bereichs. */
  productivity: number;
  unit: string;
  utilization: number;
  overloaded: boolean;
  status: Status;
}

export const staffRows = (s: SimState): StaffRow[] =>
  ZONES.map((def) => {
    const z = s.zones[def.id];
    return {
      zone: def.id, name: def.name, actual: z.staffActual, plan: z.staffPlan,
      productivity: (z.throughput * def.unitFactor) / Math.max(1, z.staffActual),
      unit: def.unit.replace('/h', ''), utilization: z.utilization,
      overloaded: z.utilization > 0.94 || z.status === 'critical', status: z.status,
    };
  });

export const staffTotals = (s: SimState) => {
  const rows = staffRows(s);
  return { actual: rows.reduce((a, r) => a + r.actual, 0), plan: rows.reduce((a, r) => a + r.plan, 0) };
};

/** Schichtleistung: erledigte Aufträge seit Schichtbeginn gegen Plan. */
export function shiftPerformance(s: SimState, shiftStartMs: number): { actual: number; plan: number } {
  const snaps = s.history.filter((h) => h.t >= shiftStartMs);
  const actual = snaps.reduce((a, h) => a + h.throughput / 60, 0);
  const plan = snaps.reduce((a, h) => a + h.plan / 60, 0);
  return { actual, plan };
}

/** Zustand eines Bereichs für die 3D-Ansicht – live oder aus einem Schnappschuss. */
export interface ZoneView {
  u: number;
  q: number;
  tp: number;
  st: Status;
  af: number;
}

export const liveZoneViews = (s: SimState): Record<ZoneId, ZoneView> =>
  Object.fromEntries(
    ZONE_IDS.map((id) => {
      const z = s.zones[id];
      return [id, { u: z.utilization, q: z.backlog, tp: z.throughput * ZONE_BY_ID[id].unitFactor, st: z.status, af: z.availFactor }];
    }),
  ) as Record<ZoneId, ZoneView>;

export const snapshotZoneViews = (snap: Snapshot): Record<ZoneId, ZoneView> => snap.zones;

export const equipmentOf = (id: string) => EQUIPMENT_BY_ID[id];
export const minuteNow = (s: SimState) => minuteOfDay(s.now);
