/**
 * Simulations-Engine des NEXUS Control Centers (DEMO-Daten).
 *
 * Modell: Jede Route (Lane) ist eine Kette von Bereichen. Jeder Bereich hat eine
 * Kapazität, die durch Störungen und Personal sinkt. Kommt mehr an, als verarbeitet
 * werden kann, entsteht Rückstau; der nachgelagerte Bereich bekommt entsprechend weniger.
 * Daraus leiten sich alle Kennzahlen ab – eine Störung wirkt also automatisch auf
 * Materialfluss, Aufträge, Versand und SLA.
 *
 * Die Engine ist frei von UI-Code und deterministisch (Seed im Zustand).
 */
import { ASSETS, EQUIPMENT, EQUIPMENT_BY_ZONE, ZONES, ZONE_BY_ID, ZONE_IDS, findComponent } from '../data/layout';
import { LANES } from '../data/flows';
import type {
  AssetState, FlowClass, HourBucket, Kpis, OrderRow, SimState, Snapshot, Status, ZoneId, ZoneState,
} from '../domain/types';
import {
  buildTours, dayKeyOf, hourOf, intakeRate, intakeVolume, isOperating, isOperatingHour, minuteOfDay, minutesUntil, planRate, planVolume,
  previousShifts, shiftAt, shiftEnd, startOfDay,
} from './demand';
import { availFactor, createIncident, isActive, orderShare, progressIncidents, type IncidentSpec } from './incidents';

const CLASSES: FlowClass[] = ['inbound', 'online', 'store', 'returns', 'transfer'];
const POOL_TARGET = { online: 5400, store: 3900 };
const HISTORY_MAX = 600;
const ASSET_HISTORY_MAX = 90;
const ORDER_SAMPLE = 56;

/** Typische Bearbeitungszeit je Bereich in Minuten (ohne Rückstau). */
const STAGE_MIN: Record<ZoneId, number> = {
  inbound: 11, putaway: 11, autostore: 6, akl: 7, hanging: 8, manual: 14,
  picking: 18, packing: 7, shipping: 14, returns: 26,
};

export interface StepOptions {
  /** Kein Zufall, keine neuen Störungen – für Prognosen. */
  deterministic?: boolean;
  /** Anlagen- und Auftragsdetails überspringen (schnelle Prognose). */
  light?: boolean;
  /** Zufällige Störungen unterdrücken. */
  noRandomIncidents?: boolean;
}

/* ---------------------------------------------------------------- */
/* Hilfsfunktionen                                                   */
/* ---------------------------------------------------------------- */

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** mulberry32 – der Seed liegt im Zustand, damit jeder Schritt reproduzierbar bleibt. */
function rand(s: SimState): number {
  s.seed = (s.seed + 0x6d2b79f5) | 0;
  let t = s.seed;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

/** Stabiler Pseudozufall 0..1 je Kennung (für feste Eigenschaften einer Anlage). */
export function hash01(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 10000) / 10000;
}

const emptyByClass = (): Record<FlowClass, number> => ({ inbound: 0, online: 0, store: 0, returns: 0, transfer: 0 });

const SHARE_SUM = Object.fromEntries(
  ZONE_IDS.map((z) => [z, EQUIPMENT_BY_ZONE[z].reduce((a, e) => a + e.share, 0)]),
) as Record<ZoneId, number>;

/** Flaches Verzeichnis: welche (Route, Stufe) liegt in welchem Bereich. */
const STAGES_BY_ZONE = Object.fromEntries(ZONE_IDS.map((z) => [z, [] as [number, number][]])) as Record<ZoneId, [number, number][]>;
LANES.forEach((l, li) => l.zones.forEach((z, k) => STAGES_BY_ZONE[z].push([li, k])));

function cloneState(s: SimState): SimState {
  const { history, ...rest } = s;
  const c = structuredClone(rest) as SimState;
  c.history = history;
  return c;
}

/* ---------------------------------------------------------------- */
/* Initialzustand                                                    */
/* ---------------------------------------------------------------- */

function initialZone(id: ZoneId, extraStaff: number): ZoneState {
  const def = ZONE_BY_ID[id];
  return {
    status: 'ok', rate: emptyByClass(), queue: emptyByClass(), throughput: 0, arrivals: 0,
    effCapacity: def.capacity, utilization: 0.8, backlog: 0, availFactor: 1,
    staffActual: def.staffPlan + extraStaff, staffPlan: def.staffPlan,
  };
}

function initialAsset(id: string, now: number): AssetState {
  const h = hash01(id);
  return {
    status: 'ok', utilization: 0.8, throughput: 0, availability: 97.8 + h * 2.1, backlog: 0, incidentId: null,
    lastMaintenance: now - (2 + hash01(id + 'm') * 34) * 86_400_000, history: [],
  };
}

function baseState(t0: number, seed: number): SimState {
  const hour0 = hourOf(t0);
  const zones = Object.fromEntries(
    ZONE_IDS.map((z) => [z, initialZone(z, z === 'picking' || z === 'packing' ? 1 : 0)]),
  ) as Record<ZoneId, ZoneState>;
  if (!isOperatingHour(hour0)) for (const z of ZONE_IDS) zones[z].staffActual = 0;
  const assets: Record<string, AssetState> = Object.fromEntries(ASSETS.map((a) => [a.id, initialAsset(a.id, t0)]));
  const received = {
    online: intakeVolume(0, hour0),
    store: planVolume('store', 0, hour0),
    returns: planVolume('returns', 0, hour0),
  };
  const hours: HourBucket[] = Array.from({ length: 24 }, (_, hour) => {
    if (hour >= Math.floor(hour0) || !isOperatingHour(hour)) return { hour, plan: 0, actual: 0, returns: 0 };
    const plan = planVolume('online', hour, hour + 1) + planVolume('store', hour, hour + 1) + planVolume('returns', hour, hour + 1);
    return { hour, plan, actual: plan * (0.975 + hash01(`h${hour}`) * 0.045), returns: planVolume('returns', hour, hour + 1) };
  });
  const kpis: Kpis = {
    ordersToday: received.online + received.store + received.returns,
    throughput: planRate('online', hour0) + planRate('store', hour0) + planRate('returns', hour0),
    planThroughput: 0, sla: 97.4, availability: 98.8, openOrders: 12300, leadTimeMin: 96, firstPassYield: 98.4,
    storageFill: 84.2, inventoryAccuracy: 99.62, unavailableItems: 38, pickAccuracy: 99.71, reworkRate: 1.4,
    shipErrorRate: 0.18, mttrMin: 24, mtbfH: 26,
  };
  const s: SimState = {
    now: t0, tick: 0, seed, zones, assets, incidents: [], incidentSeq: 400 + Math.floor(hash01(String(seed)) * 500),
    kpis, pool: { ...POOL_TARGET }, received,
    completed: { online: received.online * 0.985, store: received.store * 0.985, returns: received.returns * 0.95 },
    tours: initTours(t0), shipBacklog: 0,
    returns: {
      receivedToday: received.returns, processedToday: received.returns * 0.95, resaleRate: 82, processingH: 2.8,
      restockMin: 42, reorderMatch: 14.2, gradeA: 82, gradeB: 11, blocked: 7,
    },
    history: [], hours, drift: emptyByClass(), nextIncidentAt: t0 + 14 * 60_000, nextStaffAt: t0 + 9 * 60_000,
    dayKey: dayKeyOf(t0), laneQ: LANES.map((l) => l.zones.map(() => 0)),
    laneOut: LANES.map((l) => l.zones.map(() => planRate(l.cls, hour0) * l.share)),
    shipRate: { online: planRate('online', hour0), store: planRate('store', hour0) },
    shipCarry: { online: 0, store: 0 }, orders: [], orderSeq: 0, obsStart: t0, demandFactor: 1,
  };
  s.orders = Array.from({ length: ORDER_SAMPLE }, () => newOrder(s, true));
  return s;
}

function initTours(t0: number) {
  const tours = buildTours();
  const nowMin = minuteOfDay(t0);
  for (const ch of ['online', 'store'] as const) {
    const list = tours.filter((t) => t.channel === ch).sort((a, b) => a.cutoffMin - b.cutoffMin);
    const activeIdx = list.findIndex((t) => t.cutoffMin > nowMin);
    list.forEach((t, i) => {
      if (activeIdx >= 0 && i < activeIdx) {
        t.departed = true;
        t.staged = t.planned;
      }
    });
    const active = list[activeIdx >= 0 ? activeIdx : 0];
    const prev = list[(list.indexOf(active) - 1 + list.length) % list.length];
    let window = active.cutoffMin - prev.cutoffMin;
    if (window <= 0) window += 1440;
    const elapsed = window - minutesUntil(t0, active.cutoffMin);
    active.staged = Math.round(active.planned * clamp(elapsed / window, 0, 1) * 0.97);
  }
  return tours;
}

/* ---------------------------------------------------------------- */
/* Beispielaufträge                                                  */
/* ---------------------------------------------------------------- */

const ORDER_LANES = LANES.map((l, i) => ({ l, i })).filter(({ l }) => l.cls === 'online' || l.cls === 'store');

function newOrder(s: SimState, scatter: boolean): OrderRow {
  const r = rand(s);
  const online = r < 0.58;
  const pool = ORDER_LANES.filter(({ l }) => l.cls === (online ? 'online' : 'store'));
  let pick = rand(s);
  let lane = pool[0];
  for (const c of pool) {
    lane = c;
    pick -= c.l.share;
    if (pick <= 0) break;
  }
  const express = online && rand(s) < 0.22;
  const priority: OrderRow['priority'] = online ? (express ? 'Express' : 'Standard') : rand(s) < 0.25 ? 'Nachschub' : 'Filiale';
  const lines = online ? 1 + Math.floor(rand(s) * rand(s) * 7) : 14 + Math.floor(rand(s) * 60);
  const items = Math.round(lines * (online ? 1.25 + rand(s) * 0.5 : 2.4 + rand(s) * 2.6));
  const stageIdx = scatter ? Math.floor(rand(s) * (lane.l.zones.length + 1)) - 1 : -1;
  const ageMin = scatter ? (stageIdx + 1) * 22 + rand(s) * (express ? 25 : 90) : 0;
  const createdAt = s.now - ageMin * 60_000;
  // Fälligkeit: der nächste Cut-off des Kanals, der noch realistisch erreichbar ist.
  const tours = s.tours.filter((t) => t.channel === lane.l.cls).map((t) => minutesUntil(s.now, t.cutoffMin)).sort((a, b) => a - b);
  const minLead = express ? 35 : 75;
  const due = tours.find((m) => m >= minLead - (scatter ? ageMin * 0.6 : 0)) ?? tours[0] + 1440;
  s.orderSeq += 1;
  const prefix = online ? 'ON' : 'FI';
  return {
    id: `${prefix}-${String(7_400_000 + Math.floor(hash01(`${s.seed}`) * 90000) + s.orderSeq * 37)}`,
    channel: online ? 'online' : 'store', priority, lines, items, createdAt, dueAt: s.now + due * 60_000,
    lane: lane.i, stageIdx, progress: scatter ? rand(s) * 0.8 : 0, pace: 0.8 + rand(s) * 0.4,
    ageMin, zone: null, stage: '', dueMin: due, etaMin: 0, risk: 'ok',
  };
}

/** Wartezeit durch Rückstau in einem Bereich, in Minuten. */
const queueDelayMin = (z: ZoneState) => {
  const q = z.queue.online + z.queue.store + z.queue.inbound + z.queue.returns + z.queue.transfer;
  return z.throughput > 1 ? clamp((q / z.throughput) * 60, 0, 240) : 0;
};

const stageMinutes = (s: SimState, zone: ZoneId) => {
  const z = s.zones[zone];
  return STAGE_MIN[zone] * (1 + 3 * Math.max(0, z.utilization - 0.9)) + queueDelayMin(z);
};

function updateOrders(s: SimState, dtMin: number): void {
  for (let i = 0; i < s.orders.length; i++) {
    let o = s.orders[i];
    const lane = LANES[o.lane];
    const waitMin = o.priority === 'Express' ? 8 : o.channel === 'store' ? 45 : 28;
    const dur = o.stageIdx < 0 ? waitMin : stageMinutes(s, lane.zones[o.stageIdx]);
    o.progress += (dtMin / dur) * o.pace;
    while (o.progress >= 1) {
      o.progress -= 1;
      o.stageIdx += 1;
      if (o.stageIdx >= lane.zones.length) {
        o = s.orders[i] = newOrder(s, false);
        break;
      }
    }
    const l = LANES[o.lane];
    let eta = 0;
    for (let k = Math.max(0, o.stageIdx); k < l.zones.length; k++) {
      eta += stageMinutes(s, l.zones[k]) * (k === o.stageIdx ? 1 - o.progress : 1);
    }
    if (o.stageIdx < 0) eta += (o.priority === 'Express' ? 8 : 28) * (1 - o.progress);
    o.etaMin = eta;
    o.ageMin = (s.now - o.createdAt) / 60_000;
    o.dueMin = (o.dueAt - s.now) / 60_000;
    o.zone = o.stageIdx < 0 ? null : l.zones[o.stageIdx];
    o.stage = o.stageIdx < 0 ? 'Freigabe ausstehend' : ZONE_BY_ID[l.zones[o.stageIdx]].name;
    const slack = o.dueMin - eta;
    o.risk = slack < 0 ? 'critical' : slack < 20 ? 'warn' : 'ok';
  }
}

/* ---------------------------------------------------------------- */
/* Ein Simulationsschritt                                            */
/* ---------------------------------------------------------------- */

function stepInPlace(s: SimState, dtSec: number, o: StepOptions): void {
  const dtH = dtSec / 3600;
  const dtMin = dtSec / 60;
  const prevMinute = Math.floor(s.now / 60_000);
  const prevDayMin = minuteOfDay(s.now);
  s.now += dtSec * 1000;
  s.tick += 1;
  const hour = hourOf(s.now);

  // Tageswechsel: Tageszähler zurücksetzen.
  const dk = dayKeyOf(s.now);
  if (dk !== s.dayKey) {
    s.dayKey = dk;
    s.received = { online: 0, store: 0, returns: 0 };
    s.completed = { online: 0, store: 0, returns: 0 };
    s.returns.receivedToday = 0;
    s.returns.processedToday = 0;
    s.hours = Array.from({ length: 24 }, (_, h) => ({ hour: h, plan: 0, actual: 0, returns: 0 }));
    for (const t of s.tours) {
      const active = s.tours.filter((x) => x.channel === t.channel && !x.departed).sort((a, b) => minutesUntil(s.now, a.cutoffMin) - minutesUntil(s.now, b.cutoffMin))[0];
      if (t !== active) {
        t.departed = false;
        t.staged = 0;
        t.missed = 0;
      }
    }
  }

  // 1. Nachfragedrift (langsames Rauschen um den Plan).
  for (const c of CLASSES) {
    const noise = o.deterministic ? 0 : (rand(s) + rand(s) + rand(s) - 1.5) * 0.02 * Math.sqrt(dtMin);
    s.drift[c] = clamp(s.drift[c] * (1 - Math.min(1, dtMin / 35)) + noise, -0.12, 0.12);
  }

  // 2. Störungen: Lebenszyklus und zufällige Neuzugänge.
  progressIncidents(s);
  const operating = isOperating(s.now);
  if (!o.deterministic && !o.noRandomIncidents && operating && s.now >= s.nextIncidentAt) {
    s.nextIncidentAt = s.now + (11 + rand(s) * 24) * 60_000;
    if (s.incidents.filter((i) => isActive(i) && !i.planned).length < 4) spawnRandomIncident(s);
  }

  // 3. Personal: kleine Schwankungen, Schichtwechsel setzt auf Plan zurück.
  if (!o.deterministic && operating && s.now >= s.nextStaffAt) {
    s.nextStaffAt = s.now + (14 + rand(s) * 22) * 60_000;
    const z = s.zones[ZONE_IDS[Math.floor(rand(s) * ZONE_IDS.length)]];
    const delta = rand(s) < 0.5 ? -1 : 1;
    z.staffActual = clamp(z.staffActual + delta, z.staffPlan - 2, z.staffPlan + 2);
  }
  // Schichtbeginn 06:00 und Schichtwechsel 14:00: Besetzung um den Plan.
  for (const boundary of [360, 840]) {
    if (prevDayMin < boundary && minuteOfDay(s.now) >= boundary) {
      for (const id of ZONE_IDS) {
        const z = s.zones[id];
        z.staffActual = z.staffPlan + (o.deterministic ? 0 : rand(s) < 0.25 ? 1 : rand(s) < 0.12 ? -1 : 0);
      }
    }
  }
  // 22:00 Feierabend – erst im Schritt nach Schichtende, damit der Schichtbericht noch die Besetzung der Spätschicht liest.
  if (!operating && !isOperatingHour(Math.floor(prevDayMin / 60))) {
    for (const id of ZONE_IDS) s.zones[id].staffActual = 0;
  }

  // 4. Wirksame Kapazität je Bereich.
  for (const id of ZONE_IDS) {
    const z = s.zones[id];
    const def = ZONE_BY_ID[id];
    z.availFactor = availFactor(s, id);
    const staff = 1 - def.staffSensitivity + def.staffSensitivity * Math.min(1.12, z.staffActual / z.staffPlan);
    z.effCapacity = operating ? def.capacity * z.availFactor * staff : 0;
  }

  // 5. Nachfrage und Auftragsfreigabe.
  const source: Record<FlowClass, number> = emptyByClass();
  for (const c of CLASSES) {
    // Online-Bestellungen gehen rund um die Uhr ein; alles andere folgt dem Betriebsplan.
    const demand = (c === 'online' ? intakeRate(hour) : planRate(c, hour)) * s.demandFactor * (1 + s.drift[c]);
    if (c === 'online' || c === 'store') {
      s.pool[c] += demand * dtH;
      s.received[c] += demand * dtH;
      const pressure = clamp((s.pool[c] - POOL_TARGET[c]) / POOL_TARGET[c], -0.6, 1);
      const release = Math.min(s.pool[c] / dtH, planRate(c, hour) * s.demandFactor * (1 + 0.25 * pressure));
      s.pool[c] -= release * dtH;
      source[c] = release;
    } else {
      source[c] = demand;
      if (c === 'returns') {
        s.received.returns += demand * dtH;
        s.returns.receivedToday += demand * dtH;
      }
    }
  }

  // 6. Routen abarbeiten: Zulauf + Rückstau gegen Kapazität des Bereichs.
  const prevOut = s.laneOut.map((a) => a.slice());
  for (const id of ZONE_IDS) {
    const z = s.zones[id];
    const stages = STAGES_BY_ZONE[id];
    let demandUnits = 0;
    let arrivals = 0;
    const want: number[] = [];
    for (const [li, k] of stages) {
      const lane = LANES[li];
      const arr = k === 0 ? source[lane.cls] * lane.share : prevOut[li][k - 1];
      arrivals += arr;
      const w = arr * dtH + s.laneQ[li][k];
      want.push(w);
      demandUnits += w;
    }
    const ratio = demandUnits > 0 ? Math.min(1, (z.effCapacity * dtH) / demandUnits) : 1;
    z.rate = emptyByClass();
    z.queue = emptyByClass();
    stages.forEach(([li, k], n) => {
      const done = want[n] * ratio;
      s.laneQ[li][k] = want[n] - done;
      s.laneOut[li][k] = done / dtH;
      z.rate[LANES[li].cls] += done / dtH;
      z.queue[LANES[li].cls] += s.laneQ[li][k];
    });
    z.arrivals = arrivals;
    z.throughput = CLASSES.reduce((a, c) => a + z.rate[c], 0);
    const rho = !operating ? 0 : z.effCapacity > 0 ? clamp(z.throughput / z.effCapacity, 0, 1) : 1;
    z.utilization += (rho - z.utilization) * Math.min(1, dtSec / 90);
    const fluid = CLASSES.reduce((a, c) => a + z.queue[c], 0);
    const wip = ZONE_BY_ID[id].capacity * 0.006 * (z.utilization / (1 - Math.min(z.utilization, 0.96)));
    z.backlog = fluid + wip;
    z.status = zoneStatus(s, id, fluid);
  }

  // 7. Erledigte Mengen, Versandraten und Touren.
  let shipped = 0;
  const shippedBy = { online: 0, store: 0 };
  LANES.forEach((l, li) => {
    if (l.cls === 'online' || l.cls === 'store') {
      const out = s.laneOut[li][l.zones.length - 1];
      shippedBy[l.cls] += out;
      shipped += out;
    }
  });
  const returnsDone = s.zones.returns.rate.returns;
  const a = Math.min(1, dtSec / 180);
  for (const c of ['online', 'store'] as const) {
    s.completed[c] += shippedBy[c] * dtH;
    s.shipRate[c] += (shippedBy[c] - s.shipRate[c]) * a;
  }
  s.completed.returns += returnsDone * dtH;
  s.returns.processedToday += returnsDone * dtH;
  updateTours(s, shippedBy, dtH, prevDayMin);

  // 8. Kennzahlen.
  updateKpis(s, shipped + returnsDone, hour, dtSec);
  const bucket = s.hours[Math.floor(hour) % 24];
  bucket.actual += (shipped + returnsDone) * dtH;
  bucket.plan += s.kpis.planThroughput * dtH;
  bucket.returns += source.returns * dtH;
  updateReturns(s, dtSec);

  // 9. Betroffene Aufträge je aktiver Störung.
  for (const i of s.incidents) {
    if (!isActive(i)) continue;
    const z = s.zones[i.zone];
    const share = orderShare(i.zone);
    const elapsedH = Math.min(1.5, (s.now - i.ts) / 3_600_000);
    const lost = ZONE_BY_ID[i.zone].capacity * i.impact * elapsedH;
    const queued = z.queue.online + z.queue.store;
    i.affectedOrders = Math.round(share > 0 ? queued + lost * share : lost * 0.12);
  }

  const minuteCrossed = Math.floor(s.now / 60_000) !== prevMinute;
  if (!o.light) {
    updateAssets(s, minuteCrossed);
    updateOrders(s, dtMin);
  }
  if (minuteCrossed) {
    const snap = snapshot(s);
    s.history = s.history.length >= HISTORY_MAX ? [...s.history.slice(1), snap] : [...s.history, snap];
  }
}

function zoneStatus(s: SimState, id: ZoneId, fluidQueue: number): Status {
  const z = s.zones[id];
  const cap = ZONE_BY_ID[id].capacity;
  const unplanned = s.incidents.filter((i) => isActive(i) && i.zone === id && !i.planned);
  if (unplanned.some((i) => i.priority === 'critical') || z.availFactor < 0.74 || fluidQueue > cap * 0.22) return 'critical';
  if (unplanned.some((i) => i.priority !== 'low') || fluidQueue > cap * 0.035 || z.utilization > 0.94) return 'warn';
  return 'ok';
}

function updateTours(s: SimState, shippedBy: { online: number; store: number }, dtH: number, prevDayMin: number): void {
  const nowMin = minuteOfDay(s.now);
  for (const ch of ['online', 'store'] as const) {
    const list = s.tours.filter((t) => t.channel === ch);
    // Die aktive Tour wird zum Beginn des Zeitschritts bestimmt – sonst gilt ein Cut-off,
    // der mitten im Schritt liegt, bereits als „morgen“ und die Tour führe nie ab.
    const stepStart = s.now - dtH * 3_600_000;
    const pending = list.filter((t) => !t.departed).sort((x, y) => minutesUntil(stepStart, x.cutoffMin) - minutesUntil(stepStart, y.cutoffMin));
    let active = pending[0];
    if (!active) {
      for (const t of list) t.departed = false;
      active = list.sort((x, y) => minutesUntil(s.now, x.cutoffMin) - minutesUntil(s.now, y.cutoffMin))[0];
    }
    const units = shippedBy[ch] * dtH;
    active.staged += units;
    s.shipCarry[ch] = Math.max(0, s.shipCarry[ch] - units);
    const crossed = prevDayMin <= nowMin
      ? prevDayMin < active.cutoffMin && nowMin >= active.cutoffMin
      : prevDayMin < active.cutoffMin || nowMin >= active.cutoffMin;
    if (crossed) {
      active.departed = true;
      active.missed = Math.max(0, Math.round(active.planned - active.staged));
      const surplus = Math.max(0, active.staged - active.planned);
      if (active.missed === 0) active.staged = active.planned;
      const next = list.filter((t) => !t.departed).sort((x, y) => minutesUntil(s.now, x.cutoffMin) - minutesUntil(s.now, y.cutoffMin))[0]
        ?? list.sort((x, y) => minutesUntil(s.now, x.cutoffMin) - minutesUntil(s.now, y.cutoffMin)).find((t) => t !== active)!;
      next.departed = false;
      next.missed = 0;
      next.staged = surplus;
      s.shipCarry[ch] = active.missed;
    }
  }
  const z = s.zones;
  const queued = z.packing.queue.online + z.packing.queue.store + z.shipping.queue.online + z.shipping.queue.store;
  const wip = ZONE_BY_ID.shipping.capacity * 0.006 * (z.shipping.utilization / (1 - Math.min(z.shipping.utilization, 0.96)));
  s.shipBacklog = queued + wip * 1.6 + s.shipCarry.online + s.shipCarry.store;
}

function updateKpis(s: SimState, doneRate: number, hour: number, dtSec: number): void {
  const k = s.kpis;
  const fast = Math.min(1, dtSec / 180);
  const slow = Math.min(1, dtSec / 600);
  const wobble = Math.sin(s.now / 420_000) * 0.5 + Math.sin(s.now / 97_000) * 0.5;

  k.planThroughput = (planRate('online', hour) + planRate('store', hour) + planRate('returns', hour)) * s.demandFactor;
  k.throughput += (doneRate - k.throughput) * fast;
  k.ordersToday = s.received.online + s.received.store + s.received.returns;

  let orderQueue = 0;
  LANES.forEach((l, li) => {
    if (l.cls === 'online' || l.cls === 'store') orderQueue += s.laneQ[li].reduce((x, y) => x + y, 0);
  });
  const shippedRate = Math.max(200, s.shipRate.online + s.shipRate.store);
  k.openOrders = s.pool.online + s.pool.store + orderQueue + shippedRate * 0.66;

  const delayH = orderQueue / shippedRate;
  const missed = s.shipCarry.online + s.shipCarry.store;
  const slaTarget = clamp(97.3 - 13 * delayH - missed / 400 + wobble * 0.12, 78, 99.6);
  k.sla += (slaTarget - k.sla) * slow;
  k.leadTimeMin += (94 + delayH * 60 + Math.max(0, (s.pool.online + s.pool.store) / 9300 - 1) * 40 + wobble * 1.5 - k.leadTimeMin) * slow;

  let unplanned = 0;
  let planned = 0;
  for (const i of s.incidents) {
    if (!isActive(i)) continue;
    if (i.planned) planned += i.impact;
    else unplanned += i.impact;
  }
  const availTarget = clamp(98.9 - unplanned * 2.5 - planned + wobble * 0.06, 70, 99.9);
  k.availability += (availTarget - k.availability) * Math.min(1, dtSec / 240);

  const pickU = s.zones.picking.utilization;
  const packU = s.zones.packing.utilization;
  k.firstPassYield += (98.55 - 7 * Math.max(0, packU - 0.92) - 5 * Math.max(0, pickU - 0.92) + wobble * 0.08 - k.firstPassYield) * slow;
  k.pickAccuracy += (99.74 - 2.2 * Math.max(0, pickU - 0.9) + wobble * 0.02 - k.pickAccuracy) * slow;
  k.reworkRate += (1.35 + 9 * Math.max(0, packU - 0.92) + wobble * 0.06 - k.reworkRate) * slow;
  k.shipErrorRate += (0.18 + 1.5 * Math.max(0, s.zones.shipping.utilization - 0.93) + wobble * 0.01 - k.shipErrorRate) * slow;

  const stored = s.zones.autostore.rate.inbound + s.zones.akl.rate.inbound + s.zones.hanging.rate.inbound + s.zones.manual.rate.inbound;
  const retrieved = (s.shipRate.online + s.shipRate.store) * 0.92 - s.zones.returns.rate.returns * 0.8;
  k.storageFill = clamp(k.storageFill + ((stored - retrieved) * (dtSec / 3600)) / 9000, 60, 97);
  k.inventoryAccuracy = 99.62 + wobble * 0.03;
  const storageLoss = (1 - s.zones.autostore.availFactor) + (1 - s.zones.akl.availFactor) + (1 - s.zones.hanging.availFactor);
  k.unavailableItems += (38 + storageLoss * 420 + wobble * 4 - k.unavailableItems) * slow;

  const done = s.incidents.filter((i) => !i.planned && i.resolvedAt !== null);
  if (done.length) k.mttrMin = done.reduce((x, i) => x + (i.resolvedAt! - i.ts), 0) / done.length / 60_000;
  const failures = s.incidents.filter((i) => !i.planned).length;
  const obsH = Math.max(1, (s.now - s.obsStart) / 3_600_000);
  k.mtbfH = (obsH * EQUIPMENT.length) / Math.max(1, failures);
}

function updateReturns(s: SimState, dtSec: number): void {
  const r = s.returns;
  const z = s.zones.returns;
  const slow = Math.min(1, dtSec / 600);
  const wobble = Math.sin(s.now / 530_000);
  r.processingH += (2.7 + queueDelayMin(z) / 60 + 1.2 * Math.max(0, z.utilization - 0.88) + wobble * 0.08 - r.processingH) * slow;
  r.restockMin += (40 + queueDelayMin(s.zones.putaway) + 30 * Math.max(0, s.zones.putaway.utilization - 0.88) + wobble * 2 - r.restockMin) * slow;
  r.gradeA = 82 + wobble * 0.9;
  r.gradeB = 11 - wobble * 0.5;
  r.blocked = 100 - r.gradeA - r.gradeB;
  r.resaleRate = r.gradeA;
  r.reorderMatch = 14.2 + Math.sin(s.now / 800_000) * 1.1;
}

function updateAssets(s: SimState, minuteCrossed: boolean): void {
  const activeByAsset = new Map<string, (typeof s.incidents)[number]>();
  const activeByEquipment = new Map<string, (typeof s.incidents)[number]>();
  for (const i of s.incidents) {
    if (!isActive(i)) continue;
    if (!activeByAsset.has(i.assetId)) activeByAsset.set(i.assetId, i);
    if (!activeByEquipment.has(i.equipmentId)) activeByEquipment.set(i.equipmentId, i);
  }
  const statusOf = (i: (typeof s.incidents)[number]): Status =>
    i.planned ? 'maintenance' : i.priority === 'critical' || i.priority === 'high' ? 'critical' : 'warn';
  const wob = (id: string) => Math.sin(s.now / (60_000 + hash01(id) * 90_000) + hash01(id) * 40) * 0.035;
  const operating = isOperating(s.now);

  for (const e of EQUIPMENT) {
    const z = s.zones[e.zone];
    const def = ZONE_BY_ID[e.zone];
    const inc = activeByEquipment.get(e.id);
    const share = e.share / SHARE_SUM[e.zone];
    const st = s.assets[e.id];
    const loss = inc ? Math.min(0.9, inc.impact * 3) : 0;
    st.incidentId = inc ? inc.id : null;
    st.status = inc ? statusOf(inc) : z.status === 'critical' ? 'warn' : 'ok';
    st.utilization = !operating ? 0
      : inc && !inc.planned ? clamp(Math.max(z.utilization, 0.96) + wob(e.id) * 0.3, 0, 1)
        : clamp(z.utilization * (0.9 + 0.2 * hash01(e.id)) + wob(e.id), 0.02, 1);
    st.throughput = z.throughput * def.unitFactor * share * (1 - loss);
    st.backlog = z.backlog * share * (inc ? 2.2 : 1);
    const target = inc && !inc.planned ? 100 * (1 - loss) : 97.8 + hash01(e.id) * 2.1;
    st.availability += (target - st.availability) * 0.02;
    if (inc?.planned) st.lastMaintenance = s.now;
    if (minuteCrossed) pushHistory(st);

    const peers: Record<string, number> = {};
    for (const c of e.components) peers[c.kind] = (peers[c.kind] ?? 0) + 1;
    for (const c of e.components) {
      const cs = s.assets[c.id];
      const own = activeByAsset.get(c.id);
      const closs = own ? Math.min(0.95, own.impact * 4) : 0;
      const serial = c.kind === 'drive' || c.kind === 'scanner' || c.kind === 'switch' || c.kind === 'controller' || c.kind === 'buffer';
      cs.incidentId = own ? own.id : null;
      cs.status = own ? statusOf(own) : inc && inc.assetId === e.id ? 'warn' : 'ok';
      cs.utilization = !operating ? 0
        : own && !own.planned ? clamp(0.35 + wob(c.id), 0, 1)
          : clamp(st.utilization * (0.92 + 0.16 * hash01(c.id)) + wob(c.id), 0.02, 1);
      cs.throughput = (serial ? st.throughput : st.throughput / peers[c.kind]) * (1 - closs);
      cs.backlog = own ? st.backlog : st.backlog / Math.max(1, e.components.length);
      const ctarget = own && !own.planned ? 100 * (1 - closs) : 98 + hash01(c.id) * 1.9;
      cs.availability += (ctarget - cs.availability) * 0.02;
      if (own?.planned) cs.lastMaintenance = s.now;
      if (minuteCrossed) pushHistory(cs);
    }
  }
}

function pushHistory(a: AssetState): void {
  a.history.push(Math.round(a.utilization * 1000) / 1000);
  if (a.history.length > ASSET_HISTORY_MAX) a.history.shift();
}

function spawnRandomIncident(s: SimState): void {
  const candidates = ASSETS.filter((x) => x.component && !s.incidents.some((i) => isActive(i) && i.equipmentId === x.equipment.id));
  if (!candidates.length) return;
  const asset = candidates[Math.floor(rand(s) * candidates.length)];
  const r = rand(s);
  const priority = r < 0.07 ? 'critical' : r < 0.3 ? 'high' : r < 0.72 ? 'medium' : 'low';
  const range = { critical: [0.34, 0.55, 22, 50], high: [0.15, 0.27, 18, 42], medium: [0.07, 0.13, 12, 30], low: [0.02, 0.05, 10, 25] }[priority];
  createIncident(s, {
    assetId: asset.id, priority,
    impact: range[0] + rand(s) * (range[1] - range[0]),
    durationMin: range[2] + rand(s) * (range[3] - range[2]),
    pick: rand(s),
  });
}

function snapshot(s: SimState): Snapshot {
  const zones = Object.fromEntries(
    ZONE_IDS.map((id) => {
      const z = s.zones[id];
      return [id, { u: z.utilization, q: z.backlog, tp: z.throughput * ZONE_BY_ID[id].unitFactor, st: z.status, af: z.availFactor }];
    }),
  ) as Snapshot['zones'];
  const hour = hourOf(s.now);
  return {
    t: s.now, throughput: s.kpis.throughput, plan: s.kpis.planThroughput, sla: s.kpis.sla, availability: s.kpis.availability,
    openOrders: s.kpis.openOrders, ordersToday: s.kpis.ordersToday, shipBacklog: s.shipBacklog,
    returnsIn: planRate('returns', hour) * (1 + s.drift.returns),
    demand: {
      online: intakeRate(hour) * (1 + s.drift.online),
      store: planRate('store', hour) * (1 + s.drift.store),
      returns: planRate('returns', hour) * (1 + s.drift.returns),
    },
    zones,
  };
}

/* ---------------------------------------------------------------- */
/* Öffentliche API                                                   */
/* ---------------------------------------------------------------- */

/** Die drei Störungen, mit denen die Demo startet (angelehnt an ein typisches Lagebild). */
const SEED_INCIDENTS: { atMinBeforeNow: number; spec: IncidentSpec }[] = [
  {
    atMinBeforeNow: 68,
    spec: {
      assetId: findComponent('mn-fork', 'Stapler 3'), priority: 'low', impact: 0.04, durationMin: 150, planned: true, status: 'in_progress',
      title: 'Wartung – Stapler 3', description: 'Geplante UVV-Prüfung und Batteriewechsel. Stapler 3 steht für die Dauer der Wartung nicht zur Verfügung.',
      owner: 'Instandhaltung Flurförderzeuge',
    },
  },
  {
    atMinBeforeNow: 17,
    spec: {
      assetId: findComponent('as-ports', 'Port 4'), priority: 'high', impact: 0.17, durationMin: 58, status: 'in_progress',
      title: 'Port 4 mit reduzierter Leistung', description: 'Hubeinheit an Port 4 taktet verzögert, der Port läuft mit rund 65 % seiner Leistung. Behälter werden auf die übrigen Ports umverteilt.',
    },
  },
  {
    atMinBeforeNow: 5,
    spec: {
      assetId: findComponent('pk-conv', 'Rückstauzone B'), priority: 'medium', impact: 0.1, durationMin: 34, status: 'new',
      title: 'Rückstau Fördertechnik Bereich B', description: 'Pufferbahn vor der Konsolidierung ist belegt. Der Zulauf aus der Kommissionierung wird getaktet, bis die Strecke wieder frei läuft.',
    },
  },
];

/**
 * Startzustand: simuliert die letzten acht Stunden im Minutenraster vor,
 * damit Trends, Replay und Analytics sofort eine Historie haben.
 */
/** true, wenn zwischen den beiden Zeitpunkten eine Arbeitsschicht endet (das Ende der Betriebsruhe zählt nicht). */
export const crossedShiftEnd = (prevMs: number, nowMs: number): boolean => shiftAt(prevMs).id !== 0 && shiftEnd(prevMs) <= nowMs;

export function createInitialState(nowMs: number, seed = 20261): SimState {
  const MIN = 480;
  const s = baseState(nowMs - MIN * 60_000, seed);
  for (let m = MIN; m > 0; m--) {
    const quiet = m <= 75;
    if (m === 75) {
      // Lagebild beruhigen, bevor die drei Demo-Störungen beginnen.
      for (const i of s.incidents) if (isActive(i)) i.eta = Math.min(i.eta, s.now + 5 * 60_000);
    }
    stepInPlace(s, 60, { noRandomIncidents: quiet });
    for (const seedInc of SEED_INCIDENTS) if (seedInc.atMinBeforeNow === m - 1) createIncident(s, seedInc.spec);
  }
  s.nextIncidentAt = s.now + 9 * 60_000;
  // Startbesetzung der Demo: 142 Ist bei 140 Plan (in der Betriebsruhe niemand).
  for (const id of ZONE_IDS) s.zones[id].staffActual = isOperating(s.now) ? s.zones[id].staffPlan + (id === 'picking' || id === 'packing' ? 1 : 0) : 0;
  return s;
}

/**
 * Simuliert die beiden letzten Arbeitsschichten vor dem laufenden Abschnitt in einem eigenen Lauf
 * (mit einer Stunde Einschwingzeit; eine Betriebsruhe dazwischen läuft mit) und ruft `onShiftEnd`
 * direkt nach jedem Schichtende auf – mit dem Zustand samt vollständigem Schichtverlauf. Daraus
 * entsteht beim Start das Archiv der automatisch erstellten Schichtberichte. Störungsnummern liegen
 * vor denen des Live-Laufs.
 */
export function simulatePastShifts(nowMs: number, onShiftEnd: (s: SimState, endedAt: number) => void, seed = 20262): void {
  const WARMUP = 60;
  const shifts = previousShifts(nowMs, 2);
  const start = shifts[shifts.length - 1].from - WARMUP * 60_000;
  const end = shifts[0].to;
  const s = baseState(start, seed);
  s.incidentSeq = Math.max(1, 400 + Math.floor(hash01('20261') * 500) - 150);
  const minutes = Math.round((end - start) / 60_000);
  for (let m = 0; m < minutes; m++) {
    const before = s.now;
    stepInPlace(s, 60, { light: !isOperating(before) });
    if (m >= WARMUP && crossedShiftEnd(before, s.now)) onShiftEnd(s, shiftEnd(before));
  }
}

let typicalDay: Record<ZoneId, number[]> | null = null;

/**
 * Typischer Tagesverlauf der Auslastung je Bereich (Stundenmittel für 0–23 Uhr) im Zweischichtbetrieb:
 * ein Tag mit derselben Engine, ohne Zufall und ohne Störungen, nach einem halben Tag Einschwingzeit.
 * Grundlage der Monatsansicht; wird einmal berechnet und dann zwischengespeichert.
 */
export function typicalDayProfile(): Record<ZoneId, number[]> {
  if (typicalDay) return typicalDay;
  const day = startOfDay(new Date(2026, 11, 8).getTime());
  const s = baseState(day - 12 * 3600_000, 41001);
  const sum = Object.fromEntries(ZONE_IDS.map((z) => [z, Array(24).fill(0)])) as Record<ZoneId, number[]>;
  const n = Array(24).fill(0);
  for (let m = 0; m < 36 * 60; m++) {
    stepInPlace(s, 60, { deterministic: true, light: true });
    if (s.now <= day) continue;
    const h = new Date(s.now - 1).getHours();
    n[h] += 1;
    for (const z of ZONE_IDS) sum[z][h] += s.zones[z].utilization;
  }
  typicalDay = Object.fromEntries(ZONE_IDS.map((z) => [z, sum[z].map((v, h) => (n[h] ? v / n[h] : 0))])) as Record<ZoneId, number[]>;
  return typicalDay;
}

/** Simulation um `dtSec` Sekunden fortschreiben (rein funktional: gibt einen neuen Zustand zurück). */
export function advance(prev: SimState, dtSec: number, opts: StepOptions = {}): SimState {
  const s = cloneState(prev);
  let left = dtSec;
  while (left > 1e-6) {
    const dt = Math.min(60, left);
    stepInPlace(s, dt, opts);
    left -= dt;
  }
  return s;
}

/** Zustand kopieren, verändern und zurückgeben – für Bedienaktionen aus der UI. */
export function mutate(prev: SimState, fn: (s: SimState) => void): SimState {
  const s = cloneState(prev);
  fn(s);
  // Nach einer Aktion Kapazitäten und Anlagenstatus sofort nachziehen.
  for (const id of ZONE_IDS) s.zones[id].availFactor = availFactor(s, id);
  updateAssets(s, false);
  return s;
}

/** Deterministische Prognose: gleiche Engine, ohne Zufall und ohne neue Störungen. */
export function forecast(state: SimState, minutes = 120, stepMin = 5): Snapshot[] {
  const s = cloneState({ ...state, history: [] });
  const out: Snapshot[] = [snapshot(s)];
  for (let m = 1; m <= minutes; m++) {
    stepInPlace(s, 60, { deterministic: true, light: true });
    if (m % stepMin === 0) out.push(snapshot(s));
  }
  return out;
}

export interface Scenario {
  title: string;
  description: string;
  snapshots: Snapshot[];
  events: { t: number; label: string; zone: ZoneId }[];
}

/**
 * Historische Simulation: ein durchgerechneter Peak-Tag (12–20 Uhr) mit Sorterausfall.
 * Dient als abspielbares Lehrbeispiel für die Materialflussansicht.
 */
export function buildScenario(nowMs: number): Scenario {
  const start = startOfDay(nowMs) - 86_400_000 + 12 * 3600_000;
  const s = baseState(start, 77123);
  s.demandFactor = 1.08;
  const script: { at: number; label: string; spec: IncidentSpec }[] = [
    { at: 70, label: 'Sorterantrieb fällt aus', spec: { assetId: findComponent('sh-sorter', 'Antrieb SO-1'), priority: 'critical', impact: 0.46, durationMin: 52 } },
    { at: 205, label: 'AutoStore Port 2 gestört', spec: { assetId: findComponent('as-ports', 'Port 2'), priority: 'high', impact: 0.24, durationMin: 44 } },
    { at: 318, label: 'Rückstau Fördertechnik B', spec: { assetId: findComponent('pk-conv', 'Rückstauzone B'), priority: 'medium', impact: 0.13, durationMin: 36 } },
  ];
  const events: Scenario['events'] = [];
  for (let m = 0; m < 480; m++) {
    for (const ev of script) {
      if (ev.at === m) {
        const inc = createIncident(s, ev.spec);
        events.push({ t: s.now, label: ev.label, zone: inc.zone });
      }
    }
    stepInPlace(s, 60, { noRandomIncidents: true, light: true });
  }
  return {
    title: 'Peak-Tag mit Sorterausfall',
    description: 'Vortag, 12:00–20:00 Uhr, Auftragslast +8 %. Drei Störungen in Folge – gut zu sehen, wie sich der Rückstau vom Versand rückwärts aufbaut und wieder abbaut.',
    snapshots: s.history,
    events,
  };
}

/** Personal zwischen zwei Bereichen umsetzen. */
export function moveStaff(s: SimState, from: ZoneId, to: ZoneId): boolean {
  if (from === to || s.zones[from].staffActual <= 1) return false;
  s.zones[from].staffActual -= 1;
  s.zones[to].staffActual += 1;
  return true;
}

export { ZONES };
