/**
 * Analysefunktionen des NEXUS Control Centers (DEMO-Daten).
 *
 * Reine Funktionen auf dem Simulationszustand – kein React, kein Zufall, kein Netzwerk.
 * Jede Aussage trägt ihre Datengrundlage (`Evidence`), damit der Leitstand nachvollziehen
 * kann, woraus ein Hinweis oder eine Empfehlung abgeleitet wurde.
 */
import { ASSET_BY_ID, EQUIPMENT_BY_ID, SYSTEM_LABEL, ZONES, ZONE_BY_ID, ZONE_IDS } from '../data/layout';
import {
  activeIncidents, criticalOrderEstimate, equipmentRows, staffTotals, tourViews, type TourView,
} from '../domain/selectors';
import type { Incident, Kpis, OrderRow, SimState, Snapshot, Status, ZoneId, ZoneState } from '../domain/types';
import {
  fmt1, fmtDate, fmtDuration, fmtInt, fmtPct, fmtShare, fmtSigned, fmtTime,
} from '../lib/format';
import { SHIFTS, dayKeyOf, formatDayMinute, hourOf, planRate, shiftAt, shiftEnd, shiftStart } from '../sim/demand';
import { forecast, hash01, typicalDayProfile } from '../sim/engine';
import { PRIORITY_LABEL, PRIORITY_RANK, STATUS_LABEL as INCIDENT_STATUS_LABEL, isActive } from '../sim/incidents';

/* ---------------------------------------------------------------- */
/* Gemeinsame Typen                                                  */
/* ---------------------------------------------------------------- */

/** Ein Beleg zu einer Aussage: Beschriftung und fertig formatierter Wert. */
export interface Evidence {
  label: string;
  value: string;
}

export type RecommendationAction =
  | { kind: 'moveStaff'; from: ZoneId; to: ZoneId }
  | { kind: 'openIncident'; incidentId: string }
  | { kind: 'openAsset'; assetId: string }
  | { kind: 'openZone'; zone: ZoneId }
  | null;

export interface Recommendation {
  id: string;
  title: string;
  reason: string;
  action: RecommendationAction;
  actionLabel?: string;
  priority: 'hoch' | 'mittel' | 'niedrig';
  evidence: Evidence[];
}

/** Beschriftung einer Aktion, wenn kein eigener Text vorgegeben ist. */
export function actionLabel(action: RecommendationAction): string {
  if (!action) return '';
  switch (action.kind) {
    case 'moveStaff': return `Person umsetzen: ${ZONE_BY_ID[action.from].name} → ${ZONE_BY_ID[action.to].name}`;
    case 'openIncident': return `Störung ${action.incidentId} öffnen`;
    case 'openAsset': return `${ASSET_BY_ID[action.assetId]?.name ?? 'Anlage'} in 3D anzeigen`;
    case 'openZone': return `${ZONE_BY_ID[action.zone].name} in 3D anzeigen`;
  }
}

/* ---------------------------------------------------------------- */
/* Hilfsfunktionen                                                   */
/* ---------------------------------------------------------------- */

const mean = (a: number[]): number => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);

const stdDev = (a: number[]): number => {
  if (a.length < 2) return 0;
  const m = mean(a);
  return Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / (a.length - 1));
};

/** Steigung der Ausgleichsgeraden je Schritt (lineare Regression über den Index). */
export function regressionSlope(values: number[]): number {
  const n = values.length;
  if (n < 2) return 0;
  const mx = (n - 1) / 2;
  const my = mean(values);
  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i++) {
    num += (i - mx) * (values[i] - my);
    den += (i - mx) ** 2;
  }
  return den > 0 ? num / den : 0;
}

const unitOf = (zone: ZoneId): string => ZONE_BY_ID[zone].unit.replace('/h', '');
const fluidQueue = (z: ZoneState): number => z.queue.inbound + z.queue.online + z.queue.store + z.queue.returns + z.queue.transfer;
/** Wartezeit vor einem Bereich: Rückstau geteilt durch aktuellen Durchsatz, in Minuten. */
const waitMinOf = (z: ZoneState): number => (z.throughput > 1 ? (z.backlog / z.throughput) * 60 : 0);
const durationMin = (i: Incident, now: number): number => ((i.resolvedAt ?? now) - i.ts) / 60_000;
const plural = (n: number, one: string, many: string): string => `${fmtInt(n)} ${Math.round(n) === 1 ? one : many}`;

/** Größte ungeplante aktive Störung eines Bereichs (nach Kapazitätsverlust), sonst die größte geplante. */
function leadingIncident(sim: SimState, zone: ZoneId): Incident | null {
  const list = sim.incidents.filter((i) => isActive(i) && i.zone === zone);
  if (!list.length) return null;
  return list.sort((a, b) => Number(a.planned) - Number(b.planned) || b.impact - a.impact)[0];
}

/* ---------------------------------------------------------------- */
/* Anomalien                                                         */
/* ---------------------------------------------------------------- */

export type AnomalyMetric = 'utilization' | 'backlog' | 'throughput' | 'plan' | 'sla' | 'availability';

export interface Anomaly {
  id: string;
  severity: 'warn' | 'critical';
  zone: ZoneId | null;
  metric: AnomalyMetric;
  title: string;
  text: string;
  /** Beginn der Abweichung (Simulationszeit in ms). */
  since: number;
  /** Abweichung vom rollierenden Mittel in Standardabweichungen; null bei festen Schwellen. */
  zScore: number | null;
  evidence: Evidence[];
}

const BASE_MAX_MIN = 120;
const BASE_MIN_MIN = 30;
/** Die jüngsten Minuten zählen nicht zum Vergleichszeitraum, damit eine frische Abweichung ihn nicht verfälscht. */
const RECENT_MIN = 3;
const Z_WARN = 2.5;
const Z_CRITICAL = 4.5;

interface Deviation {
  metric: 'utilization' | 'backlog' | 'throughput';
  cur: number;
  avg: number;
  sd: number;
  z: number;
  since: number;
  format: (v: number) => string;
  label: string;
}

/** Erster Zeitpunkt, ab dem die Reihe durchgehend jenseits von Mittel ± 2 σ liegt. */
function deviationSince(hist: Snapshot[], pick: (h: Snapshot) => number, avg: number, sd: number, sign: number, now: number): number {
  let since = now;
  for (let i = hist.length - 1; i >= 0; i--) {
    if ((pick(hist[i]) - avg) * sign < 2 * sd) break;
    since = hist[i].t;
  }
  return since;
}

/**
 * Auffälligkeiten je Bereich (Auslastung, Rückstau, Durchsatz gegen rollierendes Mittel und
 * Standardabweichung der letzten bis zu 120 Minuten) sowie KPI-Anomalien (Durchsatz gegen Plan,
 * Abfall von SLA und Verfügbarkeit). Je Bereich wird die stärkste Abweichung gemeldet,
 * weitere abweichende Kennzahlen stehen in der Datengrundlage.
 */
export function detectAnomalies(sim: SimState): Anomaly[] {
  const hist = sim.history;
  const base = hist.slice(-(BASE_MAX_MIN + RECENT_MIN), -RECENT_MIN);
  if (base.length < BASE_MIN_MIN) return [];
  const windowLabel = `Mittel ${base.length} min`;
  const out: Anomaly[] = [];

  for (const def of ZONES) {
    const id = def.id;
    const z = sim.zones[id];
    const uf = def.unitFactor;
    const unit = unitOf(id);
    const candidates: { metric: Deviation['metric']; cur: number; pick: (h: Snapshot) => number; floor: (avg: number) => number; minDelta: (avg: number) => number; dir: -1 | 0 | 1; format: (v: number) => string; label: string }[] = [
      {
        metric: 'utilization', cur: z.utilization * 100, pick: (h) => h.zones[id].u * 100, floor: () => 1.5, minDelta: () => 4, dir: 0,
        format: (v) => fmtPct(v, 0), label: 'Auslastung',
      },
      {
        metric: 'backlog', cur: z.backlog * uf, pick: (h) => h.zones[id].q * uf, floor: (avg) => Math.max(avg * 0.08, def.capacity * uf * 0.004),
        minDelta: (avg) => Math.max(avg * 0.35, def.capacity * uf * 0.02), dir: 1, format: (v) => `${fmtInt(v)} ${unit}`, label: 'Rückstau',
      },
      {
        metric: 'throughput', cur: z.throughput * uf, pick: (h) => h.zones[id].tp, floor: (avg) => Math.max(1, avg * 0.02),
        minDelta: (avg) => avg * 0.06, dir: -1, format: (v) => `${fmtInt(v)} ${def.unit}`, label: 'Durchsatz',
      },
    ];
    const devs: Deviation[] = [];
    for (const c of candidates) {
      const series = base.map(c.pick);
      const avg = mean(series);
      const sd = Math.max(stdDev(series), c.floor(avg));
      const zScore = (c.cur - avg) / sd;
      if (Math.abs(zScore) < Z_WARN || Math.abs(c.cur - avg) < c.minDelta(avg)) continue;
      if (c.dir !== 0 && Math.sign(zScore) !== c.dir) continue;
      devs.push({
        metric: c.metric, cur: c.cur, avg, sd, z: zScore, format: c.format, label: c.label,
        since: deviationSince(hist, c.pick, avg, sd, Math.sign(zScore), sim.now),
      });
    }
    if (!devs.length) continue;
    devs.sort((a, b) => Math.abs(b.z) - Math.abs(a.z));
    const lead = devs[0];
    const inc = leadingIncident(sim, id);
    const up = lead.z > 0;
    const title = lead.metric === 'utilization'
      ? `Auslastung ${def.name} ungewöhnlich ${up ? 'hoch' : 'niedrig'}`
      : lead.metric === 'backlog' ? `Rückstau ${def.name} steigt` : `Durchsatz ${def.name} eingebrochen`;
    const cause = inc
      ? ` Aktive ${inc.planned ? 'Wartung' : 'Störung'}: ${inc.title}.`
      : lead.metric === 'utilization' && !up ? ' Der Zulauf liegt unter dem Niveau der letzten Stunden.' : '';
    // Kritisch nur bei kritischem Bereichsstatus oder bei einer zugleich statistisch und betrieblich großen Abweichung.
    const large = lead.metric === 'backlog' ? lead.cur >= lead.avg * 3
      : lead.metric === 'throughput' ? lead.cur <= lead.avg * 0.8 : lead.cur >= 97 || lead.cur <= lead.avg - 15;
    const critical = (z.status === 'critical' && (lead.metric !== 'utilization' || up)) || (Math.abs(lead.z) >= Z_CRITICAL && large);
    const evidence: Evidence[] = [];
    for (const d of devs) {
      evidence.push({ label: `${d.label} aktuell`, value: d.format(d.cur) });
      evidence.push({ label: `${d.label} ${windowLabel}`, value: `${d.format(d.avg)} (σ ${d.metric === 'utilization' ? `${fmt1(d.sd)} Pkt.` : fmtInt(d.sd)})` });
      evidence.push({ label: `${d.label} z-Wert`, value: fmtSigned(d.z) });
    }
    if (inc) evidence.push({ label: inc.planned ? 'Wartung' : 'Störung', value: `${inc.id} · ${inc.assetName}` });
    out.push({
      id: `zone-${id}`, zone: id, metric: lead.metric, zScore: lead.z,
      severity: critical ? 'critical' : 'warn',
      title, since: Math.min(...devs.map((d) => d.since)),
      text: `${lead.format(lead.cur)} gegenüber Ø ${lead.format(lead.avg)} in den letzten ${base.length} Minuten.${cause}`,
      evidence,
    });
  }

  // KPI: Durchsatz gegen Plan.
  const k = sim.kpis;
  const gapPct = k.planThroughput > 0 ? ((k.throughput - k.planThroughput) / k.planThroughput) * 100 : 0;
  if (gapPct <= -4) {
    let since = sim.now;
    for (let i = hist.length - 1; i >= 0; i--) {
      if (hist[i].plan <= 0 || (hist[i].throughput - hist[i].plan) / hist[i].plan > -0.04) break;
      since = hist[i].t;
    }
    out.push({
      id: 'kpi-plan', zone: null, metric: 'plan', zScore: null, severity: gapPct <= -10 ? 'critical' : 'warn', since,
      title: 'Durchsatz unter Plan',
      text: `${fmtInt(k.throughput)} Aufträge/h bei einem Plan von ${fmtInt(k.planThroughput)} Aufträgen/h (${fmtSigned(gapPct)} %).`,
      evidence: [
        { label: 'Durchsatz Ist', value: `${fmtInt(k.throughput)} Aufträge/h` },
        { label: 'Durchsatz Plan', value: `${fmtInt(k.planThroughput)} Aufträge/h` },
        { label: 'Abweichung', value: `${fmtSigned(gapPct)} %` },
      ],
    });
  }

  // KPI: Abfall von SLA und Verfügbarkeit gegenüber dem rollierenden Mittel.
  const drops: { id: string; metric: AnomalyMetric; label: string; cur: number; pick: (h: Snapshot) => number; warn: number; crit: number }[] = [
    { id: 'kpi-sla', metric: 'sla', label: 'SLA-Erfüllung', cur: k.sla, pick: (h) => h.sla, warn: 0.4, crit: 1.5 },
    { id: 'kpi-availability', metric: 'availability', label: 'Anlagenverfügbarkeit', cur: k.availability, pick: (h) => h.availability, warn: 0.4, crit: 1.2 },
  ];
  for (const d of drops) {
    const series = base.map(d.pick);
    const avg = mean(series);
    const sd = Math.max(stdDev(series), 0.05);
    const drop = avg - d.cur;
    const zScore = (d.cur - avg) / sd;
    if (drop < d.warn || zScore > -Z_WARN) continue;
    out.push({
      id: d.id, zone: null, metric: d.metric, zScore, severity: drop >= d.crit ? 'critical' : 'warn',
      since: deviationSince(hist, d.pick, avg, sd, -1, sim.now),
      title: `${d.label} fällt`,
      text: `${fmtPct(d.cur)} gegenüber Ø ${fmtPct(avg)} in den letzten ${base.length} Minuten (${fmtSigned(-drop)} Prozentpunkte).`,
      evidence: [
        { label: `${d.label} aktuell`, value: fmtPct(d.cur, 2) },
        { label: `${d.label} ${windowLabel}`, value: `${fmtPct(avg, 2)} (σ ${fmt1(sd)} Pkt.)` },
        { label: 'z-Wert', value: fmtSigned(zScore) },
      ],
    });
  }

  return out.sort((a, b) => Number(b.severity === 'critical') - Number(a.severity === 'critical') || Math.abs(b.zScore ?? 99) - Math.abs(a.zScore ?? 99));
}

/* ---------------------------------------------------------------- */
/* Engpassprognose                                                   */
/* ---------------------------------------------------------------- */

export interface ZoneForecast {
  zone: ZoneId;
  name: string;
  unit: string;
  /** Auslastung in Prozent je Stützstelle. */
  utilization: number[];
  /** Rückstau in der Anzeigeeinheit des Bereichs je Stützstelle. */
  backlog: number[];
  /** Wartezeit vor dem Bereich in Minuten je Stützstelle. */
  waitMin: number[];
  peakUtilization: number;
  peakUtilizationAt: number;
  peakBacklog: number;
  peakBacklogAt: number;
  peakWaitMin: number;
  peakWaitAt: number;
  /** Letzter Zeitpunkt mit mindestens 95 % Auslastung; null, wenn der Bereich nie an die Grenze kommt. */
  saturatedUntil: number | null;
}

export interface BottleneckForecast {
  horizonMin: number;
  stepMin: number;
  /** Zeitpunkte der Stützstellen (ms), erster Wert = jetzt. */
  times: number[];
  labels: string[];
  /** Alle Bereiche, nach prognostiziertem Engpass absteigend (Wartezeit, dann Auslastung). */
  zones: ZoneForecast[];
  worst: ZoneForecast;
  /** false, wenn kein Bereich im Prognosezeitraum 92 % Auslastung erreicht. */
  constrained: boolean;
  /** Zeitpunkt, zu dem der größte Engpass sein Maximum erreicht (längste Wartezeit). */
  peakAt: number;
  /** Gesamtverlauf: mittlere Auslastung aller Bereiche (%), Durchsatz und Plan (Aufträge/h), offene Aufträge. */
  overall: { utilization: number[]; throughput: number[]; plan: number[]; openOrders: number[]; sla: number[] };
  end: { utilization: number; throughput: number; plan: number; openOrders: number; sla: number };
  text: string;
  evidence: Evidence[];
}

export const FORECAST_ASSUMPTION = 'Aktive Störungen enden zur erwarteten Zeit, keine neuen Störungen, Personal unverändert';

/**
 * Prognose der nächsten zwei Stunden mit derselben Engine (deterministisch).
 * Kostet einige Millisekunden – in der Oberfläche nur gedrosselt neu berechnen.
 */
export function bottleneckForecast(sim: SimState, horizonMin = 120, stepMin = 5): BottleneckForecast {
  const snaps = forecast(sim, horizonMin, stepMin);
  const times = snaps.map((s) => s.t);
  const argMax = (a: number[]): number => a.reduce((best, v, i) => (v > a[best] + 1e-9 ? i : best), 0);

  const zones: ZoneForecast[] = ZONES.map((def) => {
    const utilization = snaps.map((s) => s.zones[def.id].u * 100);
    const backlog = snaps.map((s) => s.zones[def.id].q * def.unitFactor);
    const waitMin = snaps.map((s) => {
      const zs = s.zones[def.id];
      const rate = zs.tp / def.unitFactor;
      return rate > 1 ? (zs.q / rate) * 60 : 0;
    });
    const iu = argMax(utilization);
    const ib = argMax(backlog);
    const iw = argMax(waitMin);
    let lastSaturated = -1;
    utilization.forEach((u, i) => { if (u >= 95) lastSaturated = i; });
    return {
      saturatedUntil: lastSaturated >= 0 ? times[lastSaturated] : null,
      zone: def.id, name: def.name, unit: unitOf(def.id), utilization, backlog, waitMin,
      peakUtilization: utilization[iu], peakUtilizationAt: times[iu],
      peakBacklog: backlog[ib], peakBacklogAt: times[ib],
      peakWaitMin: waitMin[iw], peakWaitAt: times[iw],
    };
  }).sort((a, b) => b.peakWaitMin - a.peakWaitMin || b.peakUtilization - a.peakUtilization);

  const worst = zones[0];
  const last = snaps[snaps.length - 1];
  const overallUtil = snaps.map((s) => mean(ZONE_IDS.map((id) => s.zones[id].u * 100)));
  const end = {
    utilization: overallUtil[overallUtil.length - 1], throughput: last.throughput, plan: last.plan, openOrders: last.openOrders, sla: last.sla,
  };
  const now = snaps[0];
  const constrained = worst.peakUtilization >= 92;
  const lastTime = times[times.length - 1];
  const text = constrained
    ? `Größter Engpass: ${worst.name} um ${fmtTime(worst.peakWaitAt)} Uhr mit ${fmtPct(worst.peakUtilization, 0)} Auslastung, ${fmtInt(worst.peakBacklog)} ${worst.unit} Rückstau und ${fmt1(worst.peakWaitMin)} min Wartezeit.`
      + (worst.saturatedUntil === null ? '' : worst.saturatedUntil >= lastTime
        ? ' Der Bereich bleibt im gesamten Prognosezeitraum an der Kapazitätsgrenze.'
        : ` Ab etwa ${fmtTime(worst.saturatedUntil + stepMin * 60_000)} Uhr entspannt sich die Lage.`)
    : `Kein Engpass in Sicht: Am stärksten belastet ist ${worst.name} mit höchstens ${fmtPct(worst.peakUtilization, 0)} Auslastung um ${fmtTime(worst.peakUtilizationAt)} Uhr.`;
  return {
    horizonMin, stepMin, times, labels: times.map(fmtTime), zones, worst, constrained, peakAt: worst.peakWaitAt,
    overall: {
      utilization: overallUtil, throughput: snaps.map((s) => s.throughput), plan: snaps.map((s) => s.plan),
      openOrders: snaps.map((s) => s.openOrders), sla: snaps.map((s) => s.sla),
    },
    end, text,
    evidence: [
      { label: `Engpass ${worst.name}`, value: `max. ${fmtPct(worst.peakUtilization, 0)} Auslastung, ${fmtInt(worst.peakBacklog)} ${worst.unit} Rückstau` },
      { label: 'Zeitpunkt des Maximums', value: `${fmtTime(worst.peakWaitAt)} Uhr` },
      { label: 'Mittlere Auslastung aller Bereiche', value: `${fmtPct(overallUtil[0], 0)} → ${fmtPct(end.utilization, 0)}` },
      { label: 'Durchsatz', value: `${fmtInt(now.throughput)} → ${fmtInt(end.throughput)} Aufträge/h (Plan ${fmtInt(end.plan)})` },
      { label: 'Offene Aufträge', value: `${fmtInt(now.openOrders)} → ${fmtInt(end.openOrders)}` },
      { label: 'Annahmen', value: FORECAST_ASSUMPTION },
    ],
  };
}

/* ---------------------------------------------------------------- */
/* Trends                                                            */
/* ---------------------------------------------------------------- */

export type TrendKey = 'throughput' | 'sla' | 'availability' | 'openOrders' | 'shipBacklog';

export interface Trend {
  key: TrendKey;
  label: string;
  unit: string;
  current: number;
  /** Änderung je Stunde aus der Ausgleichsgeraden der letzten 60 Minuten. */
  perHour: number;
  direction: 'steigend' | 'fallend' | 'stabil';
  /** Ob die Entwicklung betrieblich günstig ist; null bei stabil bzw. neutral (Durchsatz: gemessen am Abstand zum Plan). */
  good: boolean | null;
  digits: 0 | 1;
  series: number[];
  evidence: Evidence[];
}

const TREND_DEFS: { key: TrendKey; label: string; unit: string; digits: 0 | 1; goodWhen: 'up' | 'down'; stable: (avg: number) => number }[] = [
  { key: 'throughput', label: 'Durchsatz', unit: 'Aufträge/h', digits: 0, goodWhen: 'up', stable: (avg) => avg * 0.015 },
  { key: 'sla', label: 'SLA-Erfüllung', unit: '%', digits: 1, goodWhen: 'up', stable: () => 0.15 },
  { key: 'availability', label: 'Anlagenverfügbarkeit', unit: '%', digits: 1, goodWhen: 'up', stable: () => 0.15 },
  { key: 'openOrders', label: 'Offene Aufträge', unit: 'Aufträge', digits: 0, goodWhen: 'down', stable: (avg) => avg * 0.015 },
  { key: 'shipBacklog', label: 'Versandrückstand', unit: 'Aufträge', digits: 0, goodWhen: 'down', stable: (avg) => Math.max(15, avg * 0.03) },
];

/** Trend der wichtigsten Kennzahlen: lineare Regression über die letzten 60 Minuten. */
export function trends(sim: SimState, windowMin = 60): Trend[] {
  const hist = sim.history.slice(-windowMin);
  return TREND_DEFS.map((d) => {
    const series = hist.map((h) => h[d.key]);
    const current = d.key === 'shipBacklog' ? sim.shipBacklog : sim.kpis[d.key];
    const perHour = regressionSlope(series) * 60;
    const flat = Math.abs(perHour) < d.stable(Math.abs(mean(series)));
    const direction: Trend['direction'] = flat ? 'stabil' : perHour > 0 ? 'steigend' : 'fallend';
    const fmt = (v: number) => (d.digits === 0 ? fmtInt(v) : fmt1(v));
    // Der Durchsatz folgt dem Tagesprofil: bewertet wird deshalb, ob sich der Abstand zum Plan verändert.
    const gapPerHour = d.key === 'throughput' ? regressionSlope(hist.map((h) => h.throughput - h.plan)) * 60 : 0;
    const good = d.key === 'throughput'
      ? (Math.abs(gapPerHour) < d.stable(Math.abs(mean(series))) ? null : gapPerHour > 0)
      : flat ? null : (perHour > 0) === (d.goodWhen === 'up');
    return {
      key: d.key, label: d.label, unit: d.unit, current, perHour, direction, digits: d.digits, series, good,
      evidence: [
        { label: `${d.label} aktuell`, value: `${fmt(current)} ${d.unit}` },
        { label: `Wert vor ${series.length} min`, value: `${fmt(series[0] ?? current)} ${d.unit}` },
        { label: 'Steigung (Regression)', value: `${fmtSigned(perHour, d.digits)} ${d.unit === '%' ? 'Pkt.' : d.unit} je Stunde` },
      ],
    };
  });
}

/* ---------------------------------------------------------------- */
/* Plan-Ist-Vergleich                                                */
/* ---------------------------------------------------------------- */

export interface PlanActualRow {
  hour: number;
  label: string;
  plan: number;
  actual: number;
  deviation: number;
  deviationPct: number;
  /** Laufende Stunde – Plan und Ist sind anteilig bis jetzt aufgelaufen. */
  current: boolean;
}

export interface PlanActual {
  rows: PlanActualRow[];
  currentIndex: number;
  /**
   * Index der ersten Stunde, die für ein Diagramm taugt. Die Stunde, in der die Aufzeichnung
   * begann, ist nur anteilig gefüllt und sähe wie ein Einbruch aus – sie und die Stunden davor bleiben außen vor.
   */
  chartFrom: number;
  cumPlan: number;
  cumActual: number;
  cumDeviation: number;
  cumDeviationPct: number;
  evidence: Evidence[];
}

/** Erledigte Aufträge je Stunde gegen Plan, von Tagesbeginn bis zur laufenden Stunde. */
export function planVsActual(sim: SimState): PlanActual {
  const curHour = Math.floor(hourOf(sim.now)) % 24;
  const rows: PlanActualRow[] = sim.hours.filter((h) => h.hour <= curHour).map((h) => ({
    hour: h.hour, label: `${String(h.hour).padStart(2, '0')}`, plan: h.plan, actual: h.actual, deviation: h.actual - h.plan,
    deviationPct: h.plan > 0 ? ((h.actual - h.plan) / h.plan) * 100 : 0, current: h.hour === curHour,
  }));
  const cumPlan = rows.reduce((a, r) => a + r.plan, 0);
  const cumActual = rows.reduce((a, r) => a + r.actual, 0);
  const cumDeviation = cumActual - cumPlan;
  const cumDeviationPct = cumPlan > 0 ? (cumDeviation / cumPlan) * 100 : 0;
  const cur = rows[rows.length - 1];
  const start = new Date(sim.obsStart);
  const startedToday = dayKeyOf(sim.obsStart) === sim.dayKey;
  const partialStart = startedToday && (start.getMinutes() > 0 || start.getSeconds() > 0);
  const chartFrom = partialStart ? Math.min(rows.length - 1, Math.max(0, rows.findIndex((r) => r.hour > start.getHours()))) : 0;
  return {
    rows, currentIndex: rows.length - 1, chartFrom, cumPlan, cumActual, cumDeviation, cumDeviationPct,
    evidence: [
      { label: 'Plan kumuliert', value: `${fmtInt(cumPlan)} Aufträge` },
      { label: 'Ist kumuliert', value: `${fmtInt(cumActual)} Aufträge` },
      { label: 'Abweichung kumuliert', value: `${fmtSigned(cumDeviation, 0)} Aufträge (${fmtSigned(cumDeviationPct)} %)` },
      ...(cur ? [{ label: `Laufende Stunde ${cur.label}–${String((cur.hour + 1) % 24).padStart(2, '0')} Uhr`, value: `${fmtInt(cur.actual)} von ${fmtInt(cur.plan)} Aufträgen (${fmtSigned(cur.deviationPct)} %)` }] : []),
    ],
  };
}

/* ---------------------------------------------------------------- */
/* Aktueller Engpass                                                 */
/* ---------------------------------------------------------------- */

export interface Bottleneck {
  zone: ZoneId;
  name: string;
  status: Status;
  /** 0..1 */
  utilization: number;
  waitMin: number;
  /** Rückstau in der Anzeigeeinheit des Bereichs. */
  backlog: number;
  unit: string;
  /** Verursachende Störung im Bereich, falls vorhanden. */
  incident: Incident | null;
  /** Anlage bzw. Komponente, die den Engpass verursacht oder am stärksten ausgelastet ist. */
  assetId: string;
  assetName: string;
  cause: 'incident' | 'staff' | 'capacity';
  /** false, wenn kein Bereich wirklich an der Grenze läuft (der Wert zeigt dann nur den am stärksten belasteten Bereich). */
  constrained: boolean;
  text: string;
  /** Die drei Bereiche mit der längsten Wartezeit. */
  ranking: { zone: ZoneId; name: string; waitMin: number; utilization: number }[];
  evidence: Evidence[];
}

/** Bereich mit der größten Wartezeit (Rückstau/Durchsatz), bei Gleichstand der höchsten Auslastung. */
export function currentBottleneck(sim: SimState): Bottleneck {
  const ranked = ZONE_IDS.map((id) => ({ zone: id, name: ZONE_BY_ID[id].name, waitMin: waitMinOf(sim.zones[id]), utilization: sim.zones[id].utilization }))
    .sort((a, b) => b.waitMin - a.waitMin || b.utilization - a.utilization);
  const top = ranked[0];
  const id = top.zone;
  const def = ZONE_BY_ID[id];
  const z = sim.zones[id];
  const unit = unitOf(id);
  const incident = leadingIncident(sim, id);
  const busiest = equipmentRows(sim, id).sort((a, b) => b.utilization - a.utilization)[0];
  const understaffed = z.staffActual < z.staffPlan && def.staffSensitivity >= 0.4;
  const cause: Bottleneck['cause'] = incident ? 'incident' : understaffed ? 'staff' : 'capacity';
  const constrained = z.utilization >= 0.92 || fluidQueue(z) > def.capacity * 0.01 || z.status === 'critical' || z.status === 'warn';
  const assetId = incident ? incident.assetId : busiest.def.id;
  const assetName = incident ? incident.assetName : busiest.def.name;
  const backlog = z.backlog * def.unitFactor;

  const head = constrained
    ? `Größter Engpass ist aktuell ${def.name}: ${fmtShare(z.utilization)} Auslastung, ${fmtInt(backlog)} ${unit} Rückstau, ${fmt1(top.waitMin)} min Wartezeit.`
    : `Aktuell läuft kein Bereich an der Kapazitätsgrenze. Am stärksten belastet ist ${def.name} mit ${fmtShare(z.utilization)} Auslastung und ${fmt1(top.waitMin)} min Wartezeit.`;
  const why = incident
    ? ` Ursache: ${incident.planned ? 'Wartung' : 'Störung'} ${incident.id} an ${incident.assetName} („${incident.title}“), Kapazität −${fmtShare(incident.impact)}.`
    : understaffed
      ? ` Ursache: Personalunterdeckung (${z.staffActual} von ${z.staffPlan} Mitarbeitenden), keine aktive Störung im Bereich.`
      : ` Keine aktive Störung im Bereich; am stärksten ausgelastete Anlage ist ${busiest.def.name} (${fmtShare(busiest.utilization)}).`;

  const evidence: Evidence[] = [
    { label: `Auslastung ${def.name}`, value: fmtShare(z.utilization) },
    { label: 'Rückstau', value: `${fmtInt(backlog)} ${unit}` },
    { label: 'Wartezeit (Rückstau ÷ Durchsatz)', value: `${fmt1(top.waitMin)} min` },
    { label: 'Wirksame Kapazität', value: `${fmtInt(z.effCapacity * def.unitFactor)} von ${fmtInt(def.capacity * def.unitFactor)} ${def.unit}` },
  ];
  if (incident) {
    evidence.push({ label: 'Störung', value: `${incident.id} · ${incident.assetName} · ${PRIORITY_LABEL[incident.priority]}` });
    evidence.push({ label: 'Kapazitätsverlust', value: `−${fmtShare(incident.impact)} ≈ ${fmtInt(incident.impact * def.capacity * def.unitFactor)} ${def.unit}` });
  } else {
    evidence.push({ label: 'Am stärksten ausgelastete Anlage', value: `${busiest.def.name} (${fmtShare(busiest.utilization)})` });
  }
  if (ranked[1]) evidence.push({ label: 'Zweitgrößte Wartezeit', value: `${ranked[1].name}, ${fmt1(ranked[1].waitMin)} min` });

  return {
    zone: id, name: def.name, status: z.status, utilization: z.utilization, waitMin: top.waitMin, backlog, unit, incident,
    assetId, assetName, cause, constrained, text: head + why, ranking: ranked.slice(0, 3), evidence,
  };
}

/* ---------------------------------------------------------------- */
/* Ursachen einer Durchsatzlücke                                     */
/* ---------------------------------------------------------------- */

export interface GapCause {
  kind: 'incident' | 'capacity' | 'staff' | 'demand';
  title: string;
  text: string;
  /** Größenordnung in der Einheit `unit` pro Stunde (positiv = Verlust). */
  magnitude: number;
  unit: string;
  /** Wirkt die Ursache aktuell auf den Durchsatz (Bereich an der Grenze) oder wird sie noch aufgefangen? */
  effective: boolean;
  zone: ZoneId | null;
  incidentId: string | null;
}

export interface ThroughputGap {
  actual: number;
  plan: number;
  /** Ist minus Plan in Aufträgen/h. */
  gap: number;
  gapPct: number;
  status: 'unter Plan' | 'im Plan' | 'über Plan';
  causes: GapCause[];
  text: string;
  evidence: Evidence[];
}

/** Erklärt die Lücke zwischen Ist- und Plandurchsatz aus Störungen, Kapazitätsgrenzen, Personal und Nachfrage. */
export function throughputGapCauses(sim: SimState): ThroughputGap {
  const k = sim.kpis;
  const gap = k.throughput - k.planThroughput;
  const gapPct = k.planThroughput > 0 ? (gap / k.planThroughput) * 100 : 0;
  const status: ThroughputGap['status'] = gapPct < -1 ? 'unter Plan' : gapPct > 1 ? 'über Plan' : 'im Plan';
  const causes: GapCause[] = [];
  const limiting = (z: ZoneState, cap: number) => z.utilization >= 0.97 || fluidQueue(z) > cap * 0.01;
  /** Rang einer Ursache: Kapazitätsverlust relativ zur Bereichskapazität, wirksame zuerst. */
  const weight = new Map<GapCause, number>();

  // 1. Aktive Störungen: impact × Kapazität des Bereichs.
  for (const i of activeIncidents(sim)) {
    const def = ZONE_BY_ID[i.zone];
    const z = sim.zones[i.zone];
    const loss = i.impact * def.capacity * def.unitFactor;
    const eff = limiting(z, def.capacity);
    const c: GapCause = {
      kind: 'incident', zone: i.zone, incidentId: i.id, magnitude: loss, unit: def.unit, effective: eff,
      title: `${i.planned ? 'Wartung' : 'Störung'} an ${i.assetName}`,
      text: `${i.title}: Kapazität ${def.name} −${fmtShare(i.impact)} ≈ ${fmtInt(loss)} ${def.unit}. ${eff
        ? `Der Bereich läuft an der Grenze (${fmtShare(z.utilization)} Auslastung), der Verlust wirkt voll auf den Durchfluss.`
        : `Wird derzeit durch Reserve aufgefangen (${fmtShare(z.utilization)} Auslastung).`}`,
    };
    causes.push(c);
    weight.set(c, i.impact * (eff ? 3 : 1));
  }

  // 2. Bereiche an der Kapazitätsgrenze ohne Störung.
  for (const def of ZONES) {
    const z = sim.zones[def.id];
    if (!limiting(z, def.capacity) || causes.some((c) => c.zone === def.id && c.kind === 'incident')) continue;
    const short = Math.max(0, z.arrivals - z.effCapacity) * def.unitFactor;
    const c: GapCause = {
      kind: 'capacity', zone: def.id, incidentId: null, magnitude: short, unit: def.unit, effective: true,
      title: `${def.name} an der Kapazitätsgrenze`,
      text: `${fmtShare(z.utilization)} Auslastung, ${fmtInt(z.backlog * def.unitFactor)} ${unitOf(def.id)} Rückstau${short > 1 ? `, Zulauf übersteigt die Kapazität um ${fmtInt(short)} ${def.unit}` : ''}.`,
    };
    causes.push(c);
    weight.set(c, 0.12 + (z.effCapacity > 0 ? short / (z.effCapacity * def.unitFactor) : 0));
  }

  // 3. Personalunterdeckung.
  for (const def of ZONES) {
    const z = sim.zones[def.id];
    if (z.staffActual >= z.staffPlan) continue;
    const missing = z.staffPlan - z.staffActual;
    const loss = def.capacity * def.unitFactor * def.staffSensitivity * (missing / z.staffPlan);
    const eff = limiting(z, def.capacity);
    const c: GapCause = {
      kind: 'staff', zone: def.id, incidentId: null, magnitude: loss, unit: def.unit, effective: eff,
      title: `Personalunterdeckung ${def.name}`,
      text: `${z.staffActual} von ${z.staffPlan} Mitarbeitenden besetzt, das kostet rund ${fmtInt(loss)} ${def.unit} Kapazität${eff ? ' und wirkt auf den Durchfluss' : ' – aktuell ohne Wirkung auf den Durchfluss'}.`,
    };
    causes.push(c);
    weight.set(c, def.staffSensitivity * (missing / z.staffPlan) * (eff ? 3 : 1));
  }

  // 4. Nachfrage unter Plan (langsame Drift je Kanal).
  const hour = hourOf(sim.now);
  const channels = [['online', 'Online'], ['store', 'Filiale'], ['returns', 'Retouren']] as const;
  const demandDelta = channels.reduce((a, [c]) => a + planRate(c, hour) * sim.demandFactor * sim.drift[c], 0);
  if (demandDelta < -k.planThroughput * 0.005) {
    const parts = channels.filter(([c]) => sim.drift[c] < -0.002).map(([c, label]) => `${label} ${fmtSigned(sim.drift[c] * 100)} %`);
    const c: GapCause = {
      kind: 'demand', zone: null, incidentId: null, magnitude: -demandDelta, unit: 'Aufträge/h', effective: true,
      title: 'Auftragseingang unter Plan',
      text: `Der Zulauf liegt rund ${fmtInt(-demandDelta)} Aufträge/h unter dem Tagesprofil (${parts.join(', ')}). Dieser Teil der Lücke ist keine Leistungsschwäche der Anlage.`,
    };
    causes.push(c);
    weight.set(c, (-demandDelta / Math.max(1, k.planThroughput)) * 3);
  }

  causes.sort((a, b) => Number(b.effective) - Number(a.effective) || (weight.get(b) ?? 0) - (weight.get(a) ?? 0));

  const head = status === 'unter Plan'
    ? `Der Durchsatz liegt mit ${fmtInt(k.throughput)} Aufträgen/h um ${fmtInt(-gap)} Aufträge/h (${fmtSigned(gapPct)} %) unter dem Plan von ${fmtInt(k.planThroughput)}.`
    : status === 'über Plan'
      ? `Der Durchsatz liegt nicht unter Plan: ${fmtInt(k.throughput)} Aufträge/h bei einem Plan von ${fmtInt(k.planThroughput)} (${fmtSigned(gapPct)} %).`
      : `Der Durchsatz liegt im Plan: ${fmtInt(k.throughput)} Aufträge/h bei einem Plan von ${fmtInt(k.planThroughput)} (${fmtSigned(gapPct)} %).`;
  const tail = status === 'unter Plan'
    ? causes.length ? ` Wichtigste Ursache: ${causes[0].title}.` : ' Eine eindeutige Ursache ist in den Daten nicht erkennbar; die Abweichung liegt im Bereich der normalen Schwankung.'
    : causes.length ? ` Es gibt dennoch ${plural(causes.length, 'Einflussfaktor', 'Einflussfaktoren')}, die den Durchsatz drücken können.` : '';

  return {
    actual: k.throughput, plan: k.planThroughput, gap, gapPct, status, causes, text: head + tail,
    evidence: [
      { label: 'Durchsatz Ist', value: `${fmtInt(k.throughput)} Aufträge/h` },
      { label: 'Durchsatz Plan', value: `${fmtInt(k.planThroughput)} Aufträge/h` },
      { label: 'Abweichung', value: `${fmtSigned(gap, 0)} Aufträge/h (${fmtSigned(gapPct)} %)` },
      ...causes.slice(0, 4).map((c) => ({ label: c.title, value: `${c.kind === 'demand' ? '−' : 'Kapazität −'}${fmtInt(c.magnitude)} ${c.unit}${c.effective ? '' : ' (aufgefangen)'}` })),
    ],
  };
}

/* ---------------------------------------------------------------- */
/* Störungshäufigkeit                                                */
/* ---------------------------------------------------------------- */

export interface FrequencyRow {
  key: string;
  label: string;
  count: number;
  /** Mittlere Dauer in Minuten (laufende Störungen zählen mit ihrer bisherigen Dauer). */
  meanDurationMin: number;
  /** Anteil an allen ungeplanten Störungen, 0..1. */
  share: number;
}

export interface IncidentFrequency {
  /** Ungeplante Störungen im Beobachtungszeitraum (inkl. behobener). */
  total: number;
  planned: number;
  active: number;
  windowStart: number;
  windowH: number;
  meanDurationMin: number;
  byAsset: FrequencyRow[];
  byZone: FrequencyRow[];
  bySystem: FrequencyRow[];
  byKind: FrequencyRow[];
  text: string;
  evidence: Evidence[];
}

/** Häufigkeit ungeplanter Störungen nach Anlage, Bereich, System und Art – inklusive behobener Störungen. */
export function incidentFrequency(sim: SimState): IncidentFrequency {
  const all = sim.incidents;
  const faults = all.filter((i) => !i.planned);
  const group = (keyOf: (i: Incident) => [key: string, label: string]): FrequencyRow[] => {
    const m = new Map<string, { label: string; durations: number[] }>();
    for (const i of faults) {
      const [key, label] = keyOf(i);
      const g = m.get(key) ?? { label, durations: [] };
      g.durations.push(durationMin(i, sim.now));
      m.set(key, g);
    }
    return [...m.entries()]
      .map(([key, g]) => ({ key, label: g.label, count: g.durations.length, meanDurationMin: mean(g.durations), share: g.durations.length / Math.max(1, faults.length) }))
      .sort((a, b) => b.count - a.count || b.meanDurationMin - a.meanDurationMin);
  };
  const byAsset = group((i) => [i.equipmentId, EQUIPMENT_BY_ID[i.equipmentId]?.name ?? i.assetName]);
  const byZone = group((i) => [i.zone, ZONE_BY_ID[i.zone].name]);
  const bySystem = group((i) => {
    const sys = EQUIPMENT_BY_ID[i.equipmentId]?.system ?? 'manual';
    return [sys, SYSTEM_LABEL[sys]];
  });
  const byKind = group((i) => [i.title, i.title]);
  const windowStart = Math.min(sim.obsStart, ...all.map((i) => i.ts));
  const windowH = Math.max(1 / 60, (sim.now - windowStart) / 3_600_000);
  const meanDur = mean(faults.map((i) => durationMin(i, sim.now)));
  const row = (r: FrequencyRow | undefined) => (r ? `${r.label} (${r.count}×, Ø ${fmtDuration(r.meanDurationMin)})` : '–');

  const text = faults.length
    ? `In den letzten ${fmt1(windowH)} Stunden gab es ${plural(faults.length, 'ungeplante Störung', 'ungeplante Störungen')}. Am häufigsten betroffen: Anlage ${row(byAsset[0])}, Bereich ${row(byZone[0])}, System ${row(bySystem[0])}.`
    : `In den letzten ${fmt1(windowH)} Stunden wurde keine ungeplante Störung erfasst.`;

  return {
    total: faults.length, planned: all.length - faults.length, active: faults.filter(isActive).length, windowStart, windowH,
    meanDurationMin: meanDur, byAsset, byZone, bySystem, byKind, text,
    evidence: [
      { label: 'Beobachtungszeitraum', value: `${fmtTime(windowStart)}–${fmtTime(sim.now)} Uhr (${fmt1(windowH)} h)` },
      { label: 'Ungeplante Störungen', value: `${fmtInt(faults.length)}, davon ${fmtInt(faults.filter(isActive).length)} aktiv` },
      { label: 'Mittlere Dauer', value: faults.length ? fmtDuration(meanDur) : '–' },
      { label: 'Häufigste Anlage', value: row(byAsset[0]) },
      { label: 'Häufigster Bereich', value: row(byZone[0]) },
      { label: 'Häufigstes System', value: row(bySystem[0]) },
      { label: 'Häufigste Art', value: row(byKind[0]) },
    ],
  };
}

/* ---------------------------------------------------------------- */
/* Personaleinsatz                                                   */
/* ---------------------------------------------------------------- */

export interface StaffNeed {
  zone: ZoneId;
  name: string;
  utilization: number;
  waitMin: number;
  staffActual: number;
  staffPlan: number;
  /** Zusätzliche Kapazität durch eine weitere Person, in der Anzeigeeinheit des Bereichs pro Stunde. */
  gainPerPerson: number;
  unit: string;
  /** Auslastung × Personalabhängigkeit, verstärkt durch Rückstau. */
  score: number;
  urgent: boolean;
}

export interface StaffDonor {
  zone: ZoneId;
  name: string;
  utilization: number;
  staffActual: number;
  staffPlan: number;
  lossPerPerson: number;
  unit: string;
  /** Erwartete Auslastung nach Abgabe einer Person, 0..1. */
  utilizationAfter: number;
}

export interface StaffingAdvice {
  needs: StaffNeed[];
  donors: StaffDonor[];
  /** Konkreter Umsetzungsvorschlag; null, wenn kein Bedarf oder kein geeigneter Geber. */
  proposal: { from: StaffDonor; to: StaffNeed } | null;
  text: string;
  evidence: Evidence[];
}

/** Kapazitätsfaktor aus der Besetzung – identisch zur Engine (Deckel bei 112 % Besetzung). */
const staffFactor = (sensitivity: number, actual: number, plan: number): number =>
  1 - sensitivity + sensitivity * Math.min(1.12, actual / plan);

/** Wo zusätzliches Personal am meisten bringt und aus welchem Bereich es kommen kann. */
export function staffingAdvice(sim: SimState): StaffingAdvice {
  const needs: StaffNeed[] = ZONES.map((def) => {
    const z = sim.zones[def.id];
    const gain = def.capacity * z.availFactor * (staffFactor(def.staffSensitivity, z.staffActual + 1, z.staffPlan) - staffFactor(def.staffSensitivity, z.staffActual, z.staffPlan));
    const fluidWait = z.throughput > 1 ? (fluidQueue(z) / z.throughput) * 60 : 0;
    const urgent = gain > 0 && def.staffSensitivity >= 0.25 && (z.utilization >= 0.92 || fluidQueue(z) > def.capacity * 0.01);
    return {
      zone: def.id, name: def.name, utilization: z.utilization, waitMin: waitMinOf(z), staffActual: z.staffActual, staffPlan: z.staffPlan,
      gainPerPerson: gain * def.unitFactor, unit: def.unit, urgent,
      score: gain > 0 ? z.utilization * def.staffSensitivity * (1 + Math.min(1, fluidWait / 10)) : 0,
    };
  }).sort((a, b) => Number(b.urgent) - Number(a.urgent) || b.score - a.score);

  // Geber: zuerst Bereiche über Plan, dann auf Plan, zuletzt unter Plan; innerhalb davon die größte Reserve.
  const surplus = (d: StaffDonor): number => Math.sign(d.staffActual - d.staffPlan);
  const donorsFor = (target: ZoneId): StaffDonor[] => ZONES.flatMap((def) => {
    const z = sim.zones[def.id];
    if (def.id === target || z.staffActual <= 1 || fluidQueue(z) > def.capacity * 0.01 || z.status === 'critical') return [];
    const loss = def.capacity * z.availFactor * (staffFactor(def.staffSensitivity, z.staffActual, z.staffPlan) - staffFactor(def.staffSensitivity, z.staffActual - 1, z.staffPlan));
    const after = z.effCapacity - loss > 0 ? z.throughput / (z.effCapacity - loss) : 1;
    if (after > 0.88) return [];
    return [{
      zone: def.id, name: def.name, utilization: z.utilization, staffActual: z.staffActual, staffPlan: z.staffPlan,
      lossPerPerson: loss * def.unitFactor, unit: def.unit, utilizationAfter: after,
    }];
  }).sort((a, b) => surplus(b) - surplus(a) || a.utilizationAfter - b.utilizationAfter);

  const top = needs[0];
  const donors = donorsFor(top.zone);
  const proposal = top.urgent && donors.length ? { from: donors[0], to: top } : null;

  let text: string;
  if (proposal) {
    const { from, to } = proposal;
    text = `Zusätzliches Personal bringt aktuell am meisten in ${to.name} (${fmtShare(to.utilization)} Auslastung, ${fmt1(to.waitMin)} min Wartezeit): `
      + `eine Person mehr schafft rund +${fmtInt(to.gainPerPerson)} ${to.unit}. Vorschlag: eine Person aus ${from.name} umsetzen – dort steigt die Auslastung von ${fmtShare(from.utilization)} auf etwa ${fmtShare(from.utilizationAfter)}.`;
  } else if (top.urgent) {
    text = `Zusätzliches Personal bringt aktuell am meisten in ${top.name} (${fmtShare(top.utilization)} Auslastung): eine Person mehr schafft rund +${fmtInt(top.gainPerPerson)} ${top.unit}. `
      + 'Derzeit hat aber kein anderer Bereich genug Reserve, um eine Person abzugeben – Verstärkung müsste von außen kommen (Springer, Leihkräfte).';
  } else {
    text = `Aktuell besteht kein akuter Personalbedarf: kein personalabhängiger Bereich liegt über 92 % Auslastung oder hat Rückstau. `
      + `Den größten Hebel hätte eine zusätzliche Person in ${top.name} (${fmtShare(top.utilization)} Auslastung, +${fmtInt(top.gainPerPerson)} ${top.unit}).`;
  }

  const evidence: Evidence[] = needs.slice(0, 3).map((n) => ({
    label: `${n.name} (${n.staffActual}/${n.staffPlan} MA)`,
    value: `${fmtShare(n.utilization)} Auslastung, +${fmtInt(n.gainPerPerson)} ${n.unit} je Person`,
  }));
  if (donors[0]) {
    evidence.push({ label: `Geber ${donors[0].name} (${donors[0].staffActual}/${donors[0].staffPlan} MA)`, value: `${fmtShare(donors[0].utilization)} → ${fmtShare(donors[0].utilizationAfter)} Auslastung, −${fmtInt(donors[0].lossPerPerson)} ${donors[0].unit}` });
  }
  evidence.push({ label: 'Rechenweg', value: 'Kapazität × Personalabhängigkeit ÷ Planbesetzung je Person' });
  return { needs, donors, proposal, text, evidence };
}

/* ---------------------------------------------------------------- */
/* Gefährdete Aufträge                                               */
/* ---------------------------------------------------------------- */

export interface AtRiskOrders {
  /** Aktive Störungen mit betroffenen Aufträgen, größte zuerst. */
  byIncident: { incident: Incident; affectedOrders: number }[];
  incidentTotal: number;
  /** Offene Touren, deren Cut-off voraussichtlich nicht vollständig erreicht wird. */
  tours: TourView[];
  tourGap: number;
  /** Kritische Aufträge aus der verfolgten Stichprobe. */
  sampleCritical: OrderRow[];
  sampleWarn: number;
  sampleSize: number;
  /** Hochrechnung der kritischen Aufträge auf alle offenen Aufträge. */
  estimateCritical: number;
  text: string;
  evidence: Evidence[];
}

/** Durch Störungen gefährdete Aufträge: betroffene Aufträge je Störung, gefährdete Touren, kritische Stichprobe. */
export function atRiskOrders(sim: SimState): AtRiskOrders {
  const byIncident = activeIncidents(sim)
    .filter((i) => i.affectedOrders > 0)
    .map((incident) => ({ incident, affectedOrders: incident.affectedOrders }))
    .sort((a, b) => b.affectedOrders - a.affectedOrders);
  const incidentTotal = byIncident.reduce((a, r) => a + r.affectedOrders, 0);
  const tours = tourViews(sim).filter((t) => !t.departed && t.gap >= 0.5);
  const tourGap = tours.reduce((a, t) => a + t.gap, 0);
  const sampleCritical = sim.orders.filter((o) => o.risk === 'critical').sort((a, b) => (a.dueMin - a.etaMin) - (b.dueMin - b.etaMin));
  const sampleWarn = sim.orders.filter((o) => o.risk === 'warn').length;
  const estimateCritical = criticalOrderEstimate(sim);

  const parts: string[] = [];
  const nFaults = byIncident.filter((r) => !r.incident.planned).length;
  const nMaint = byIncident.length - nFaults;
  const sources = [nFaults ? plural(nFaults, 'aktive Störung', 'aktive Störungen') : '', nMaint ? plural(nMaint, 'laufende Wartung', 'laufende Wartungen') : ''].filter(Boolean).join(' und ');
  parts.push(byIncident.length
    ? `Durch ${sources} sind rund ${fmtInt(incidentTotal)} Aufträge betroffen, am stärksten durch ${byIncident[0].incident.id} an ${byIncident[0].incident.assetName} (${fmtInt(byIncident[0].affectedOrders)} Aufträge).`
    : 'Aktuell sind keine Aufträge durch aktive Störungen betroffen.');
  parts.push(tours.length
    ? `${plural(tours.length, 'Tour ist', 'Touren sind')} gefährdet: voraussichtlich ${fmtInt(tourGap)} Aufträge erreichen ihren Cut-off nicht (${tours.map((t) => `${t.name} ${formatDayMinute(t.cutoffMin)} Uhr`).join(', ')}).`
    : 'Alle offenen Touren erreichen nach aktueller Leistung ihren Cut-off.');
  parts.push(`In der verfolgten Stichprobe sind ${sampleCritical.length} von ${sim.orders.length} Aufträgen kritisch, hochgerechnet rund ${fmtInt(estimateCritical)} offene Aufträge.`);

  return {
    byIncident, incidentTotal, tours, tourGap, sampleCritical, sampleWarn, sampleSize: sim.orders.length, estimateCritical,
    text: parts.join(' '),
    evidence: [
      { label: 'Betroffene Aufträge durch Störungen', value: fmtInt(incidentTotal) },
      ...byIncident.slice(0, 3).map((r) => ({ label: `${r.incident.id} · ${r.incident.assetName}`, value: `${fmtInt(r.affectedOrders)} Aufträge` })),
      { label: 'Gefährdete Touren', value: tours.length ? `${tours.length} (${fmtInt(tourGap)} Aufträge)` : 'keine' },
      { label: 'Kritisch in der Stichprobe', value: `${sampleCritical.length} von ${sim.orders.length} Aufträgen, ${sampleWarn} knapp` },
      { label: 'Hochrechnung kritische Aufträge', value: fmtInt(estimateCritical) },
    ],
  };
}

/* ---------------------------------------------------------------- */
/* Handlungsempfehlungen                                             */
/* ---------------------------------------------------------------- */

const PRIO_RANK: Record<Recommendation['priority'], number> = { hoch: 0, mittel: 1, niedrig: 2 };

/**
 * Priorisierte Handlungsempfehlungen aus den Analysebausteinen.
 * `fc` kann eine bereits berechnete Prognose sein (spart die erneute Vorausrechnung).
 */
export function recommendations(sim: SimState, fc?: BottleneckForecast): Recommendation[] {
  const recs: (Recommendation & { rank: number })[] = [];
  const active = activeIncidents(sim);
  const fcast = fc ?? bottleneckForecast(sim);

  // 1. Ungeplante Störungen: übernehmen bzw. eskalieren.
  for (const i of active) {
    if (i.planned || i.priority === 'low') continue;
    const def = ZONE_BY_ID[i.zone];
    const z = sim.zones[i.zone];
    const ageMin = (sim.now - i.ts) / 60_000;
    const etaMin = Math.max(0, (i.eta - sim.now) / 60_000);
    const hot = i.priority === 'critical' || z.status === 'critical' || (i.priority === 'high' && z.utilization >= 0.95);
    const verb = i.status === 'new' ? 'übernehmen' : i.status === 'escalated' ? 'nachverfolgen' : hot ? 'eskalieren' : 'verfolgen';
    recs.push({
      id: `incident-${i.id}`, priority: hot ? 'hoch' : i.priority === 'high' ? 'mittel' : 'niedrig', rank: PRIORITY_RANK[i.priority] - i.impact,
      title: `${i.assetName}: Störung ${verb}`,
      reason: `${i.title}: Kapazität ${def.name} −${fmtShare(i.impact)}, ${fmtInt(i.affectedOrders)} Aufträge betroffen, seit ${fmtDuration(ageMin)} offen. Voraussichtlich behoben in ${fmtDuration(etaMin)}.`,
      action: { kind: 'openIncident', incidentId: i.id }, actionLabel: 'Störung öffnen',
      evidence: [
        { label: 'Störung', value: `${i.id} · ${PRIORITY_LABEL[i.priority]} · ${INCIDENT_STATUS_LABEL[i.status]}` },
        { label: 'Kapazitätsverlust', value: `−${fmtShare(i.impact)} ≈ ${fmtInt(i.impact * def.capacity * def.unitFactor)} ${def.unit}` },
        { label: `Auslastung ${def.name}`, value: fmtShare(z.utilization) },
        { label: 'Betroffene Aufträge', value: fmtInt(i.affectedOrders) },
        { label: 'Voraussichtlich behoben', value: `${fmtTime(i.eta)} Uhr` },
      ],
    });
  }

  // 2. Personal umsetzen.
  const staff = staffingAdvice(sim);
  if (staff.proposal) {
    const { from, to } = staff.proposal;
    const zt = sim.zones[to.zone];
    recs.push({
      id: `staff-${from.zone}-${to.zone}`, priority: zt.status === 'critical' || to.utilization >= 0.97 ? 'hoch' : 'mittel', rank: 0.5,
      title: `Eine Person von ${from.name} nach ${to.name} umsetzen`,
      reason: `${to.name} läuft mit ${fmtShare(to.utilization)} Auslastung und ${fmt1(to.waitMin)} min Wartezeit. Eine Person mehr bringt rund +${fmtInt(to.gainPerPerson)} ${to.unit}; ${from.name} bleibt mit etwa ${fmtShare(from.utilizationAfter)} Auslastung unkritisch.`,
      action: { kind: 'moveStaff', from: from.zone, to: to.zone }, actionLabel: 'Person umsetzen',
      evidence: [
        { label: `${to.name} Besetzung`, value: `${to.staffActual} von ${to.staffPlan} Mitarbeitenden` },
        { label: `${to.name} Auslastung`, value: fmtShare(to.utilization) },
        { label: 'Kapazitätsgewinn', value: `+${fmtInt(to.gainPerPerson)} ${to.unit}` },
        { label: `${from.name} Besetzung`, value: `${from.staffActual} von ${from.staffPlan} Mitarbeitenden` },
        { label: `${from.name} Auslastung`, value: `${fmtShare(from.utilization)} → ${fmtShare(from.utilizationAfter)}` },
      ],
    });
  }

  // 3. Cut-off absichern.
  for (const t of tourViews(sim)) {
    if (t.departed || (t.risk !== 'critical' && t.risk !== 'warn')) continue;
    recs.push({
      id: `tour-${t.id}`, priority: t.risk === 'critical' ? 'hoch' : 'mittel', rank: t.minutesLeft / 600,
      title: `Cut-off ${t.name} absichern`,
      reason: `Bis ${formatDayMinute(t.cutoffMin)} Uhr (in ${fmtDuration(t.minutesLeft)}) fehlen noch ${fmtInt(t.remaining)} Aufträge. Nach aktueller Versandleistung werden voraussichtlich ${fmtInt(t.gap)} Aufträge nicht rechtzeitig fertig – Aufträge dieser Tour priorisieren oder Nachlauf mit ${t.carrier} abstimmen.`,
      action: { kind: 'openZone', zone: 'shipping' }, actionLabel: 'Versand anzeigen',
      evidence: [
        { label: 'Tour', value: `${t.name} · ${t.carrier} · Tor ${t.gate}` },
        { label: 'Bereitgestellt', value: `${fmtInt(t.staged)} von ${fmtInt(t.planned)} Aufträgen` },
        { label: 'Voraussichtliche Lücke', value: `${fmtInt(t.gap)} Aufträge` },
        { label: 'Zeit bis Cut-off', value: fmtDuration(t.minutesLeft) },
      ],
    });
  }

  // 4. Anlage prüfen: hoch ausgelastet oder mit schwacher Verfügbarkeit, ohne dass im Bereich eine Störung gemeldet ist.
  const disturbed = new Set(active.map((i) => i.zone));
  const suspect = equipmentRows(sim)
    .filter((r) => !disturbed.has(r.def.zone) && (r.utilization >= 0.98 || r.availability < 96.5))
    .sort((a, b) => a.availability - b.availability || b.utilization - a.utilization)[0];
  if (suspect) {
    recs.push({
      id: `asset-${suspect.def.id}`, priority: 'niedrig', rank: 0.2,
      title: `${suspect.def.name}: Anlage prüfen`,
      reason: suspect.availability < 96.5
        ? `Die Verfügbarkeit liegt bei ${fmtPct(suspect.availability)}, obwohl aktuell keine Störung gemeldet ist. Nach den letzten Ausfällen eine vorbeugende Sichtprüfung einplanen.`
        : `Die Anlage läuft mit ${fmtShare(suspect.utilization)} Auslastung ohne Reserve. Zulauf beobachten und Entlastung über parallele Anlagen prüfen.`,
      action: { kind: 'openAsset', assetId: suspect.def.id }, actionLabel: 'Anlage anzeigen',
      evidence: [
        { label: 'Auslastung', value: fmtShare(suspect.utilization) },
        { label: 'Verfügbarkeit', value: fmtPct(suspect.availability) },
        { label: 'Rückstau vor der Anlage', value: `${fmtInt(suspect.backlog * ZONE_BY_ID[suspect.def.zone].unitFactor)} ${unitOf(suspect.def.zone)}` },
      ],
    });
  }

  // 5. Prognostizierter Engpass, der heute noch nicht besteht.
  const w = fcast.worst;
  const nowZone = sim.zones[w.zone];
  const minutesToPeak = (w.peakWaitAt - sim.now) / 60_000;
  if (w.peakUtilization >= 95 && minutesToPeak >= 10 && w.peakWaitMin > waitMinOf(nowZone) * 1.25 && !recs.some((r) => r.action?.kind === 'moveStaff' && r.action.to === w.zone)) {
    recs.push({
      id: `forecast-${w.zone}`, priority: w.peakUtilization >= 99 ? 'mittel' : 'niedrig', rank: 0.6,
      title: `Engpass ${w.name} um ${fmtTime(w.peakWaitAt)} Uhr vorbereiten`,
      reason: `Die Prognose zeigt für ${w.name} bis zu ${fmtPct(w.peakUtilization, 0)} Auslastung und ${fmtInt(w.peakBacklog)} ${w.unit} Rückstau in ${fmtDuration(minutesToPeak)}. Vorlauf nutzen: Personal und Auftragsfreigabe rechtzeitig anpassen.`,
      action: { kind: 'openZone', zone: w.zone }, actionLabel: 'Bereich anzeigen',
      evidence: [
        { label: 'Auslastung heute → Maximum', value: `${fmtShare(nowZone.utilization)} → ${fmtPct(w.peakUtilization, 0)}` },
        { label: 'Rückstau im Maximum', value: `${fmtInt(w.peakBacklog)} ${w.unit}` },
        { label: 'Zeitpunkt', value: `${fmtTime(w.peakWaitAt)} Uhr` },
        { label: 'Annahmen', value: FORECAST_ASSUMPTION },
      ],
    });
  }

  // 6. Retouren: Bearbeitungszeit läuft hoch.
  const rz = sim.zones.returns;
  if (sim.returns.processingH >= 3.4 || fluidQueue(rz) > ZONE_BY_ID.returns.capacity * 0.05) {
    recs.push({
      id: 'returns-backlog', priority: 'niedrig', rank: 0.4,
      title: 'Retourenrückstand abbauen',
      reason: `Die Bearbeitungszeit für Retouren liegt bei ${fmt1(sim.returns.processingH)} h, vor der Prüfung warten ${fmtInt(rz.backlog)} Retouren. Wiederverkaufsfähige Ware kommt verzögert in den Bestand zurück.`,
      action: { kind: 'openZone', zone: 'returns' }, actionLabel: 'Bereich anzeigen',
      evidence: [
        { label: 'Bearbeitungszeit', value: `${fmt1(sim.returns.processingH)} h` },
        { label: 'Auslastung Retouren', value: fmtShare(rz.utilization) },
        { label: 'Rückstau', value: `${fmtInt(rz.backlog)} Retouren` },
      ],
    });
  }

  if (!recs.length) {
    const b = currentBottleneck(sim);
    recs.push({
      id: 'stable', priority: 'niedrig', rank: 0, title: 'Keine Maßnahme erforderlich',
      reason: `Die Lage ist stabil: keine ungeplante Störung, kein gefährdeter Cut-off. Am stärksten belastet ist ${b.name} mit ${fmtShare(b.utilization)} Auslastung.`,
      action: { kind: 'openZone', zone: b.zone }, actionLabel: 'Bereich anzeigen', evidence: b.evidence.slice(0, 3),
    });
  }

  return recs
    .sort((a, b) => PRIO_RANK[a.priority] - PRIO_RANK[b.priority] || a.rank - b.rank)
    .slice(0, 7)
    .map(({ rank: _rank, ...r }) => r);
}

/* ---------------------------------------------------------------- */
/* Schichtbericht                                                    */
/* ---------------------------------------------------------------- */

export interface ReportSection {
  heading: string;
  rows: Evidence[];
  /** Freitextzeilen, z. B. offene Punkte. */
  bullets?: string[];
}

/** Eine Kennzahl im Schichtbericht mit Zielwert und Bewertung. */
export interface ReportKpi {
  key: string;
  label: string;
  value: number;
  display: string;
  target: number;
  targetDisplay: string;
  /** 'min': Wert soll das Ziel mindestens erreichen; 'max': Wert soll darunter bleiben. */
  direction: 'min' | 'max';
  status: Status;
  note?: string;
}

export interface ShiftReport {
  /** Eindeutig je Schicht und Tag, z. B. „2026-12-17-2“. */
  id: string;
  title: string;
  subtitle: string;
  /** Hinweis, dass alle Werte aus der Simulation stammen. */
  demoNote: string;
  generatedAt: number;
  shiftId: number;
  shiftName: string;
  /** Beginn und Ende der Schicht (ms). */
  from: number;
  to: number;
  /** true: abgeschlossene Schicht (automatisch zum Schichtende erstellt), false: laufende Schicht. */
  final: boolean;
  /** Kennzahlen Soll/Ist der Schicht. */
  kpis: ReportKpi[];
  /** Schlechteste Bewertung aller Kennzahlen. */
  overall: Status;
  /** Regelbasierte Gesamtbewertung in ein bis zwei Sätzen. */
  verdict: string;
  /** Kernzahlen der Schicht für Kurzfassungen. */
  summary: { actual: number; plan: number; deviationPct: number; faults: number; openFaults: number; handover: number };
  /** Verlauf der Schicht in 10-Minuten-Schritten (für Diagramme im Archiv). */
  series: { t: number; throughput: number; plan: number; sla: number; availability: number; shipBacklog: number }[];
  /** Schichtmittel der Auslastung je Bereich (0..1). */
  zoneUtil: Record<ZoneId, number>;
  sections: ReportSection[];
  /** Derselbe Bericht als Klartext zum Kopieren. */
  text: string;
}

export const DEMO_NOTE = 'Demo-Daten aus der NEXUS-Simulation – keine realen Betriebsdaten.';

/**
 * Zielwerte der Schichtkennzahlen (Annahmen für die Demo). `warn` ist die Grenze, bis zu der
 * eine Abweichung als „knapp verfehlt“ gilt; darüber hinaus ist die Kennzahl kritisch.
 */
export const KPI_TARGETS = {
  /** Erledigte Aufträge in Prozent des Plans */
  planAttainment: { target: 98, warn: 94 },
  /** Ø Durchsatz in Prozent des Ø Plans */
  throughput: { target: 98, warn: 94 },
  sla: { target: 97, warn: 95.5 },
  availability: { target: 98, warn: 96.5 },
  openOrders: { target: 13_000, warn: 15_000 },
  shipBacklogMax: { target: 500, warn: 1_500 },
  cutoff: { target: 98, warn: 95 },
  leadTimeMin: { target: 100, warn: 120 },
  mttrMin: { target: 30, warn: 45 },
  /** Ungeplante Störungen der Priorität hoch oder kritisch je Schicht */
  majorFaults: { target: 2, warn: 4 },
  staffing: { target: 100, warn: 95 },
} as const;

const rate = (value: number, t: { target: number; warn: number }, direction: 'min' | 'max'): Status => {
  if (direction === 'min') return value >= t.target ? 'ok' : value >= t.warn ? 'warn' : 'critical';
  return value <= t.target ? 'ok' : value <= t.warn ? 'warn' : 'critical';
};

const RANK: Record<Status, number> = { ok: 0, maintenance: 0, warn: 1, critical: 2 };
const KPI_STATUS_TEXT: Record<Status, string> = { ok: 'Ziel erreicht', warn: 'knapp verfehlt', critical: 'deutlich verfehlt', maintenance: 'Ziel erreicht' };

const minuteOf = (ms: number): number => { const d = new Date(ms); return d.getHours() * 60 + d.getMinutes(); };

/**
 * Automatischer Schichtbericht: Kennzahlen Soll/Ist, strukturierte Abschnitte und Klartext.
 * Ohne `endedAt` gilt er für die laufende Schicht bis jetzt; mit `endedAt` (Zeitpunkt eines
 * Schichtendes) für die damit abgeschlossene Schicht – so entsteht er beim Schichtwechsel.
 */
export function shiftReport(sim: SimState, opts: { endedAt?: number } = {}): ShiftReport {
  const final = opts.endedAt !== undefined;
  const ref = final ? opts.endedAt! - 60_000 : sim.now;
  const shift = shiftAt(ref);
  const shiftFrom = shiftStart(ref);
  const shiftTo = shiftFrom + 8 * 3_600_000;
  const end = final ? Math.min(opts.endedAt!, sim.now) : sim.now;
  const start = Math.max(shiftFrom, sim.history[0]?.t ?? end);
  const snaps = sim.history.filter((h) => h.t > start - 1 && h.t <= end);
  const first = snaps[0];
  const last = snaps[snaps.length - 1];
  const k = sim.kpis;
  const elapsedMin = (end - start) / 60_000;

  // Leistung aus dem Minutenverlauf
  const actual = snaps.reduce((a, h) => a + h.throughput / 60, 0);
  const plan = snaps.reduce((a, h) => a + h.plan / 60, 0);
  const perfPct = plan > 0 ? ((actual - plan) / plan) * 100 : 0;
  const avgTp = mean(snaps.map((h) => h.throughput));
  const avgPlan = mean(snaps.map((h) => h.plan));
  const slaAvg = snaps.length ? mean(snaps.map((h) => h.sla)) : k.sla;
  const availAvg = snaps.length ? mean(snaps.map((h) => h.availability)) : k.availability;
  const availMin = snaps.length ? Math.min(...snaps.map((h) => h.availability)) : k.availability;
  const openEnd = last?.openOrders ?? k.openOrders;
  const shipMax = snaps.length ? Math.max(...snaps.map((h) => h.shipBacklog)) : sim.shipBacklog;
  const shipMaxAt = snaps.find((h) => h.shipBacklog === shipMax)?.t ?? end;

  // Störungen der Schicht
  const inShift = sim.incidents.filter((i) => i.ts <= end && (i.resolvedAt ?? Infinity) >= start);
  const faults = inShift.filter((i) => !i.planned);
  const resolved = faults.filter((i) => i.resolvedAt !== null && i.resolvedAt <= end);
  const openFaults = faults.filter((i) => i.resolvedAt === null || i.resolvedAt > end);
  const dur = (i: Incident) => (Math.min(i.resolvedAt ?? end, end) - Math.max(i.ts, start)) / 60_000;
  const mttr = resolved.length ? mean(resolved.map((i) => durationMin(i, end))) : null;
  const top3 = [...faults].sort((a, b) => b.impact * dur(b) - a.impact * dur(a)).slice(0, 3);
  const downtime = faults.reduce((a, i) => a + i.impact * dur(i), 0);
  const major = faults.filter((i) => i.priority === 'high' || i.priority === 'critical').length;

  // Touren, die in der Schicht abgefahren sind
  const startMin = minuteOf(start);
  const endMin = minuteOf(end);
  const inWindow = (m: number) => (startMin <= endMin ? m > startMin && m <= endMin : m > startMin || m <= endMin);
  const departedInShift = sim.tours.filter((t) => t.departed && inWindow(t.cutoffMin));
  const tourPlanned = departedInShift.reduce((a, t) => a + t.planned, 0);
  const missed = departedInShift.reduce((a, t) => a + t.missed, 0);
  const cutoffPct = tourPlanned > 0 ? ((tourPlanned - missed) / tourPlanned) * 100 : NaN;

  const tours = tourViews(sim);
  const nextTours = tours.filter((t) => !t.departed).slice(0, 3);
  const risky = tours.filter((t) => !t.departed && t.gap >= 0.5);
  const staff = staffTotals(sim);
  const staffPct = staff.plan > 0 ? (staff.actual / staff.plan) * 100 : 100;
  const under = ZONES.filter((d) => sim.zones[d.id].staffActual < sim.zones[d.id].staffPlan);
  const over = ZONES.filter((d) => sim.zones[d.id].staffActual > sim.zones[d.id].staffPlan);
  const advice = staffingAdvice(sim);
  const bottleneck = currentBottleneck(sim);
  const r = sim.returns;
  const zoneBacklogs = ZONE_IDS.map((id) => ({ id, name: ZONE_BY_ID[id].name, wait: waitMinOf(sim.zones[id]), backlog: sim.zones[id].backlog * ZONE_BY_ID[id].unitFactor, unit: unitOf(id) }))
    .sort((a, b) => b.wait - a.wait).slice(0, 3);

  /* ---------- Kennzahlen Soll/Ist ---------- */
  const T = KPI_TARGETS;
  const attainPct = plan > 0 ? (actual / plan) * 100 : 100;
  const tpPct = avgPlan > 0 ? (avgTp / avgPlan) * 100 : 100;
  const kpis: ReportKpi[] = [
    {
      key: 'orders', label: 'Erledigte Aufträge', value: actual, display: fmtInt(actual), target: plan,
      targetDisplay: `Plan ${fmtInt(plan)}`, direction: 'min', status: rate(attainPct, T.planAttainment, 'min'),
      note: `${fmtSigned(perfPct)} % zum Plan`,
    },
    {
      key: 'throughput', label: 'Ø Durchsatz', value: avgTp, display: `${fmtInt(avgTp)} Aufträge/h`, target: avgPlan,
      targetDisplay: `Plan ${fmtInt(avgPlan)}/h`, direction: 'min', status: rate(tpPct, T.throughput, 'min'),
      note: snaps.length ? `Minimum ${fmtInt(Math.min(...snaps.map((h) => h.throughput)))}/h` : undefined,
    },
    {
      key: 'sla', label: 'SLA-Termintreue (Ø)', value: slaAvg, display: fmtPct(slaAvg), target: T.sla.target,
      targetDisplay: `≥ ${fmtPct(T.sla.target)}`, direction: 'min', status: rate(slaAvg, T.sla, 'min'),
      note: `${final ? 'zum Schichtende' : 'aktuell'} ${fmtPct(last?.sla ?? k.sla)}`,
    },
    {
      key: 'availability', label: 'Anlagenverfügbarkeit (Ø)', value: availAvg, display: fmtPct(availAvg), target: T.availability.target,
      targetDisplay: `≥ ${fmtPct(T.availability.target)}`, direction: 'min', status: rate(availAvg, T.availability, 'min'),
      note: `Tiefstwert ${fmtPct(availMin)}`,
    },
    {
      key: 'open', label: final ? 'Offene Aufträge bei Schichtende' : 'Offene Aufträge aktuell', value: openEnd, display: fmtInt(openEnd),
      target: T.openOrders.target, targetDisplay: `≤ ${fmtInt(T.openOrders.target)}`, direction: 'max', status: rate(openEnd, T.openOrders, 'max'),
      note: first ? `Schichtbeginn ${fmtInt(first.openOrders)}` : undefined,
    },
    {
      key: 'shipBacklog', label: 'Versandrückstand (Maximum)', value: shipMax, display: `${fmtInt(shipMax)} Aufträge`,
      target: T.shipBacklogMax.target, targetDisplay: `≤ ${fmtInt(T.shipBacklogMax.target)}`, direction: 'max',
      status: rate(shipMax, T.shipBacklogMax, 'max'), note: `um ${fmtTime(shipMaxAt)} Uhr`,
    },
    Number.isNaN(cutoffPct)
      ? {
        key: 'cutoff', label: 'Cut-off-Erfüllung', value: 100, display: '–', target: T.cutoff.target,
        targetDisplay: `≥ ${fmtPct(T.cutoff.target, 0)}`, direction: 'min', status: 'ok', note: 'noch keine Tour abgefahren',
      }
      : {
        key: 'cutoff', label: 'Cut-off-Erfüllung', value: cutoffPct, display: fmtPct(cutoffPct), target: T.cutoff.target,
        targetDisplay: `≥ ${fmtPct(T.cutoff.target, 0)}`, direction: 'min', status: rate(cutoffPct, T.cutoff, 'min'),
        note: `${plural(departedInShift.length, 'Tour', 'Touren')}, ${fmtInt(missed)} Aufträge verpasst`,
      },
    {
      key: 'leadTime', label: 'Durchlaufzeit', value: k.leadTimeMin, display: fmtDuration(k.leadTimeMin), target: T.leadTimeMin.target,
      targetDisplay: `≤ ${fmtDuration(T.leadTimeMin.target)}`, direction: 'max', status: rate(k.leadTimeMin, T.leadTimeMin, 'max'),
      note: 'Auftragseingang bis Versandbereitschaft',
    },
    {
      key: 'faults', label: 'Störungen hoch/kritisch', value: major, display: fmtInt(major), target: T.majorFaults.target,
      targetDisplay: `≤ ${fmtInt(T.majorFaults.target)}`, direction: 'max', status: rate(major, T.majorFaults, 'max'),
      note: `${fmtInt(faults.length)} ungeplante insgesamt, ${fmtInt(Math.round(downtime))} min Vollausfall-Äquivalent`,
    },
    mttr === null
      ? {
        key: 'mttr', label: 'MTTR der Schicht', value: k.mttrMin, display: '–', target: T.mttrMin.target,
        targetDisplay: `≤ ${fmtInt(T.mttrMin.target)} min`, direction: 'max', status: 'ok', note: `keine Störung behoben (rollierend ${fmtDuration(k.mttrMin)})`,
      }
      : {
        key: 'mttr', label: 'MTTR der Schicht', value: mttr, display: fmtDuration(mttr), target: T.mttrMin.target,
        targetDisplay: `≤ ${fmtInt(T.mttrMin.target)} min`, direction: 'max', status: rate(mttr, T.mttrMin, 'max'),
        note: `${plural(resolved.length, 'Störung', 'Störungen')} behoben`,
      },
    {
      key: 'staff', label: 'Personal Ist / Plan', value: staffPct, display: `${fmtInt(staff.actual)} / ${fmtInt(staff.plan)}`, target: 100,
      targetDisplay: '≥ 100 % Besetzung', direction: 'min', status: rate(staffPct, T.staffing, 'min'),
      note: `${fmtPct(staffPct, 0)} Besetzung`,
    },
  ];
  const overall: Status = kpis.reduce<Status>((w, x) => (RANK[x.status] > RANK[w] ? x.status : w), 'ok');
  const missedKpis = kpis.filter((x) => x.status !== 'ok');
  const verdict = missedKpis.length === 0
    ? `Alle ${kpis.length} Kennzahlen im Ziel. ${final ? 'Die Schicht lief' : 'Die Schicht läuft bisher'} planmäßig (${fmtSigned(perfPct)} % zum Plan).`
    : `${plural(kpis.length - missedKpis.length, 'Kennzahl', 'Kennzahlen')} im Ziel, ${missedKpis.length} verfehlt: ${missedKpis.map((x) => `${x.label} ${x.display} (${KPI_STATUS_TEXT[x.status]})`).join(', ')}.`
      + (top3[0] ? ` Größter Einfluss: ${top3[0].assetName} – ${top3[0].title}.` : '');

  /* ---------- Übergabepunkte ---------- */
  const handover: string[] = [];
  for (const i of activeIncidents(sim)) {
    handover.push(`${i.planned ? 'Wartung' : 'Störung'} ${i.id} an ${i.assetName} (${PRIORITY_LABEL[i.priority]}, ${INCIDENT_STATUS_LABEL[i.status]}): ${i.title}; voraussichtlich behoben ${fmtTime(i.eta)} Uhr, zuständig ${i.owner}.`);
  }
  for (const t of risky) handover.push(`Cut-off ${t.name} um ${formatDayMinute(t.cutoffMin)} Uhr gefährdet: voraussichtlich ${fmtInt(t.gap)} Aufträge nicht rechtzeitig.`);
  if (bottleneck.constrained) handover.push(`Engpass ${bottleneck.name}: ${fmtShare(bottleneck.utilization)} Auslastung, ${fmtInt(bottleneck.backlog)} ${bottleneck.unit} Rückstau.`);
  if (advice.proposal) handover.push(`Personal: eine Person von ${advice.proposal.from.name} nach ${advice.proposal.to.name} umsetzen (+${fmtInt(advice.proposal.to.gainPerPerson)} ${advice.proposal.to.unit}).`);
  if (missed > 0) handover.push(`${fmtInt(missed)} Aufträge haben in dieser Schicht ihren Cut-off verpasst und laufen mit der nächsten Tour.`);
  if (!handover.length) handover.push('Keine offenen Punkte – Betrieb läuft im Normalzustand.');

  const range = `${fmtTime(shiftFrom)}–${fmtTime(final ? shiftTo : end)} Uhr`;
  const sections: ReportSection[] = [
    {
      heading: 'Schicht und Zeitraum',
      rows: [
        { label: 'Schicht', value: `${shift.name}, ${String(shift.from).padStart(2, '0')}:00–${String(shift.to).padStart(2, '0')}:00 Uhr (Zweischichtbetrieb)` },
        { label: 'Berichtszeitraum', value: `${fmtDate(start)}, ${range} (${fmtDuration(elapsedMin)}${final ? ', Schicht abgeschlossen' : ', Schicht läuft'})` },
        { label: 'Erstellt', value: final ? `${fmtTime(sim.now)} Uhr, automatisch zum Schichtende` : `${fmtTime(sim.now)} Uhr, automatisch aus dem laufenden Betrieb` },
      ],
    },
    {
      heading: 'Kennzahlen Soll/Ist',
      rows: kpis.map((x) => ({ label: x.label, value: `${x.display} · Ziel ${x.targetDisplay} · ${KPI_STATUS_TEXT[x.status]}${x.note ? ` (${x.note})` : ''}` })),
      bullets: [verdict],
    },
    {
      heading: 'Störungen der Schicht',
      rows: [
        { label: 'Ungeplante Störungen', value: `${fmtInt(faults.length)}, davon ${fmtInt(openFaults.length)} ${final ? 'zum Schichtende offen' : 'noch offen'}` },
        { label: 'Geplante Wartungen', value: fmtInt(inShift.length - faults.length) },
        ...top3.map((i, n) => ({
          label: `Top ${n + 1}`,
          value: `${i.id} · ${i.assetName} · ${i.title} · −${fmtShare(i.impact)} Kapazität · ${fmtDuration(dur(i))}${openFaults.includes(i) ? ' (offen)' : ''}`,
        })),
      ],
    },
    {
      heading: 'Rückstände',
      rows: [
        { label: 'Versandrückstand aktuell', value: `${fmtInt(sim.shipBacklog)} Aufträge` },
        ...zoneBacklogs.map((b) => ({ label: `Rückstau ${b.name}`, value: `${fmtInt(b.backlog)} ${b.unit}, ${fmt1(b.wait)} min Wartezeit` })),
      ],
    },
    {
      heading: 'Versand und Cut-offs',
      rows: [
        { label: 'Abgefahrene Touren der Schicht', value: departedInShift.length ? departedInShift.map((t) => `${t.name} ${formatDayMinute(t.cutoffMin)}${t.missed ? ` (${fmtInt(t.missed)} verpasst)` : ''}`).join(', ') : 'keine' },
        ...nextTours.map((t) => ({
          label: `${t.name} · Cut-off ${formatDayMinute(t.cutoffMin)}`,
          value: `${fmtInt(t.staged)} von ${fmtInt(t.planned)} Aufträgen bereitgestellt${t.gap >= 0.5 ? `, voraussichtlich ${fmtInt(t.gap)} zu spät` : ', im Plan'}`,
        })),
      ],
    },
    {
      heading: 'Retouren',
      rows: [
        { label: 'Eingegangen heute', value: `${fmtInt(r.receivedToday)} Retouren` },
        { label: 'Bearbeitet heute', value: `${fmtInt(r.processedToday)} Retouren` },
        { label: 'Bearbeitungszeit', value: `${fmt1(r.processingH)} h` },
        { label: 'Wiederverkaufsquote', value: `${fmtPct(r.resaleRate)} (Sperrlager ${fmtPct(r.blocked)})` },
      ],
    },
    {
      heading: 'Personal',
      rows: [
        { label: 'Besetzung Ist / Plan', value: `${fmtInt(staff.actual)} / ${fmtInt(staff.plan)} Mitarbeitende` },
        { label: 'Unter Plan', value: under.length ? under.map((d) => `${d.name} ${sim.zones[d.id].staffActual}/${sim.zones[d.id].staffPlan}`).join(', ') : 'kein Bereich' },
        { label: 'Über Plan', value: over.length ? over.map((d) => `${d.name} ${sim.zones[d.id].staffActual}/${sim.zones[d.id].staffPlan}`).join(', ') : 'kein Bereich' },
      ],
    },
    { heading: final ? 'Übergabe an die Folgeschicht' : 'Offene Punkte für die Übergabe', rows: [], bullets: handover },
  ];

  const title = `Schichtbericht ${shift.name}`;
  const subtitle = `${fmtDate(start)}, ${range}${final ? ' · abgeschlossen' : ' · laufend'}`;
  const lines: string[] = [`NEXUS ${title}`, subtitle, `Hinweis: ${DEMO_NOTE}`, ''];
  for (const sec of sections) {
    lines.push(sec.heading);
    for (const row of sec.rows) lines.push(`  ${row.label}: ${row.value}`);
    for (const b of sec.bullets ?? []) lines.push(`  - ${b}`);
    lines.push('');
  }
  return {
    id: `${dayKeyOf(shiftFrom)}-${shift.id}`,
    title, subtitle, demoNote: DEMO_NOTE, generatedAt: sim.now,
    shiftId: shift.id, shiftName: shift.name, from: shiftFrom, to: shiftTo, final,
    kpis, overall, verdict, sections, text: lines.join('\n').trimEnd(),
    summary: { actual, plan, deviationPct: perfPct, faults: faults.length, openFaults: openFaults.length, handover: handover.length },
    series: seriesOf(snaps),
    zoneUtil: zoneUtilMeans(snaps, sim),
  };
}

/**
 * Schichtmittel der Auslastung je Bereich aus dem Minutenverlauf.
 * Ohne Verlauf (z. B. direkt nach dem Start) gilt der aktuelle Wert.
 */
export function zoneUtilMeans(snaps: Snapshot[], sim: SimState): Record<ZoneId, number> {
  return Object.fromEntries(
    ZONE_IDS.map((id) => [id, snaps.length ? mean(snaps.map((h) => h.zones[id].u)) : sim.zones[id].utilization]),
  ) as Record<ZoneId, number>;
}

/** Schichtmittel je Bereich für die laufende Schicht – ohne den ganzen Bericht zu erzeugen. */
export function currentShiftZoneUtil(sim: SimState): Record<ZoneId, number> {
  const from = Math.max(shiftStart(sim.now), sim.history[0]?.t ?? sim.now);
  return zoneUtilMeans(sim.history.filter((h) => h.t >= from && h.t <= sim.now), sim);
}

/* ---------- Monatsansicht: Auslastung je Bereich im Monatsmittel, getrennt nach Früh- und Spätschicht ---------- */

/** Saisonfaktor je Monat (Januar–Dezember) relativ zum Dezember mit dem Weihnachtsgeschäft – Demo-Annahme. */
const SEASON = [0.8, 0.78, 0.82, 0.84, 0.83, 0.81, 0.8, 0.82, 0.86, 0.9, 0.98, 1.0];
/** Wochentagsfaktor (Sonntag–Samstag): montags am meisten, am Wochenende weniger – Demo-Annahme. */
const WEEKDAY = [0.84, 1.06, 1.02, 0.99, 1.0, 1.03, 0.9];

const monthName = new Intl.DateTimeFormat('de-DE', { month: 'long', year: 'numeric' });

export interface MonthUtil {
  /** Erster Tag des Monats, 00:00 Uhr. */
  start: number;
  /** z. B. „Dezember 2026“. */
  label: string;
  /** true für den laufenden Monat (enthält nur die bereits beendeten Schichten). */
  current: boolean;
  /** Ende der letzten enthaltenen Schicht. */
  through: number;
  early: Record<ZoneId, number>;
  late: Record<ZoneId, number>;
  earlyCount: number;
  lateCount: number;
}

/** Erster Tag des Monats von `ms`, verschoben um `offset` Monate. */
export function monthStartOf(ms: number, offset = 0): number {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth() + offset, 1).getTime();
}

/**
 * Monatsmittel der Auslastung je Bereich für Früh- und Spätschicht. Schichten aus dem Berichtsarchiv
 * gehen mit ihrem simulierten Schichtmittel ein; alle übrigen Tage leiten sich aus dem typischen
 * Tagesverlauf der Simulation ab – mit Saison, Wochentag und Tagesschwankung (Demo-Daten).
 * Gezählt werden nur Schichten, die vor `nowMs` beendet waren.
 */
export function monthShiftUtil(monthStart: number, nowMs: number, reports: ShiftReport[]): MonthUtil {
  const profile = typicalDayProfile();
  const archived = new Map(reports.filter((r) => r.final && r.zoneUtil).map((r) => [r.id, r.zoneUtil]));
  const base = SHIFTS.map((sh) => Object.fromEntries(ZONE_IDS.map((z) => [z, mean(profile[z].slice(sh.from, sh.to))])) as Record<ZoneId, number>);
  const sums = SHIFTS.map(() => Object.fromEntries(ZONE_IDS.map((z) => [z, 0])) as Record<ZoneId, number>);
  const counts = SHIFTS.map(() => 0);
  const first = new Date(monthStart);
  let through = monthStart;
  for (let d = 1; d <= 31; d++) {
    const day = new Date(first.getFullYear(), first.getMonth(), d);
    if (day.getMonth() !== first.getMonth()) break;
    const key = dayKeyOf(day.getTime());
    const dayLoad = SEASON[day.getMonth()] * WEEKDAY[day.getDay()] * (1 + (hash01(`${key}-load`) - 0.5) * 0.06);
    SHIFTS.forEach((sh, i) => {
      const to = new Date(day.getFullYear(), day.getMonth(), d, sh.to).getTime();
      if (to > nowMs) return;
      const real = archived.get(`${key}-${sh.id}`);
      for (const z of ZONE_IDS) {
        let u = real?.[z];
        if (u === undefined) {
          const noise = 1 + (hash01(`${key}-${sh.id}-${z}`) - 0.5) * 0.08;
          // An einzelnen Tagen hängt ein Bereich nach einer Störung nach und ist entsprechend höher ausgelastet.
          const fault = hash01(`${key}-${sh.id}-${z}-f`) < 0.05 ? 0.06 : 0;
          u = Math.min(0.99, Math.max(0.05, base[i][z] * dayLoad * noise + fault));
        }
        sums[i][z] += u;
      }
      counts[i] += 1;
      through = Math.max(through, to);
    });
  }
  const avg = (i: number) => Object.fromEntries(ZONE_IDS.map((z) => [z, counts[i] ? sums[i][z] / counts[i] : 0])) as Record<ZoneId, number>;
  return {
    start: monthStart,
    label: monthName.format(monthStart),
    current: monthStartOf(nowMs) === monthStart,
    through,
    early: avg(0),
    late: avg(1),
    earlyCount: counts[0],
    lateCount: counts[1],
  };
}

/* ---------------------------------------------------------------- */
/* Besetzungsvorschlag je Schicht                                    */
/* ---------------------------------------------------------------- */

/** Zielauslastung im Schichtmittel; innerhalb von ±5 Punkten bleibt die Besetzung unverändert. */
export const STAFF_TARGET = 0.8;
const STAFF_BAND = 0.05;
/** Mindestbesetzung als Anteil des Plans; mehr als 112 % bringen im Modell keine zusätzliche Kapazität. */
const STAFF_MIN_RATIO = 0.6;
const STAFF_MAX_RATIO = 1.12;
/** Unterhalb dieser Personalabhängigkeit gilt ein Bereich als automatisiert: mehr oder weniger Personal ändert kaum etwas. */
const STAFF_MIN_SENSITIVITY = 0.4;

export interface ShiftStaffing {
  /** Monatsmittel der Auslastung mit Planbesetzung (0..1). */
  util: number;
  /** Vorgeschlagene Besetzung. */
  staff: number;
  /** Vorschlag minus Plan. */
  delta: number;
  /** Erwartete Auslastung mit der vorgeschlagenen Besetzung (0..1). */
  utilAfter: number;
}

export interface StaffProposalRow {
  zone: ZoneId;
  name: string;
  plan: number;
  /** false: automatisierter Bereich, Besetzung bleibt wie geplant. */
  adjustable: boolean;
  early: ShiftStaffing;
  late: ShiftStaffing;
}

export interface StaffProposal {
  target: number;
  rows: StaffProposalRow[];
  /** Summen über alle Bereiche. `util` und `utilAfter` sind Mittelwerte der Bereiche. */
  early: ShiftStaffing & { plan: number };
  late: ShiftStaffing & { plan: number };
}

function staffingFor(util: number, plan: number, sensitivity: number): ShiftStaffing {
  const same: ShiftStaffing = { util, staff: plan, delta: 0, utilAfter: util };
  if (sensitivity < STAFF_MIN_SENSITIVITY || util <= 0 || Math.abs(util - STAFF_TARGET) <= STAFF_BAND) return same;
  // Auslastung = Last ÷ Kapazität; die Kapazität hängt über den Personalfaktor an der Besetzung.
  const ratio = (util / STAFF_TARGET - (1 - sensitivity)) / sensitivity;
  const min = Math.ceil(plan * STAFF_MIN_RATIO);
  const max = Math.floor(plan * STAFF_MAX_RATIO);
  const staff = Math.min(max, Math.max(min, Math.ceil(plan * ratio - 1e-9)));
  if (staff === plan) return same;
  return { util, staff, delta: staff - plan, utilAfter: util / staffFactor(sensitivity, staff, plan) };
}

/**
 * Rechenvorschlag für die Besetzung je Bereich und Schicht: so viele Mitarbeitende, dass das
 * Schichtmittel der Auslastung bei rund 80 % liegt. Grundlage ist das Monatsmittel mit Planbesetzung.
 */
export function shiftStaffProposal(m: MonthUtil): StaffProposal {
  const rows: StaffProposalRow[] = ZONES.map((def) => ({
    zone: def.id,
    name: def.name,
    plan: def.staffPlan,
    adjustable: def.staffSensitivity >= STAFF_MIN_SENSITIVITY,
    early: staffingFor(m.early[def.id], def.staffPlan, def.staffSensitivity),
    late: staffingFor(m.late[def.id], def.staffPlan, def.staffSensitivity),
  }));
  const total = (key: 'early' | 'late') => ({
    plan: rows.reduce((a, r) => a + r.plan, 0),
    staff: rows.reduce((a, r) => a + r[key].staff, 0),
    delta: rows.reduce((a, r) => a + r[key].delta, 0),
    util: mean(rows.map((r) => r[key].util)),
    utilAfter: mean(rows.map((r) => r[key].utilAfter)),
  });
  return { target: STAFF_TARGET, rows, early: total('early'), late: total('late') };
}

/* ---------------------------------------------------------------- */
/* Lagebild                                                          */
/* ---------------------------------------------------------------- */

const worstOf = (list: Status[]): Status => list.reduce<Status>((a, b) => (RANK[b] > RANK[a] ? b : a), 'ok');

/** Bewertung der vier Live-Kennzahlen der Übersicht (Annahmen für die Demo). */
export function liveKpiStatus(k: Kpis): { throughput: Status; sla: Status; availability: Status; open: Status } {
  const ratio = k.planThroughput > 0 ? k.throughput / k.planThroughput : 1;
  return {
    throughput: ratio >= 0.97 ? 'ok' : ratio >= 0.9 ? 'warn' : 'critical',
    sla: k.sla >= 97 ? 'ok' : k.sla >= 95 ? 'warn' : 'critical',
    availability: k.availability >= 98 ? 'ok' : k.availability >= 96 ? 'warn' : 'critical',
    open: k.openOrders < 14500 ? 'ok' : k.openOrders < 17000 ? 'warn' : 'critical',
  };
}

export interface Situation {
  /** 'maintenance' steht für die Betriebsruhe. */
  status: Status;
  resting: boolean;
  /** Ein Satz: Wie läuft es? */
  headline: string;
  /** Ein bis zwei Sätze: woran es liegt. */
  detail: string;
  /** Die wichtigste Maßnahme, falls es eine gibt. */
  top: Recommendation | null;
  /** Anzahl weiterer Empfehlungen. */
  more: number;
}

/** Lagebild für die Übersicht: Gesamtstatus in einem Satz und die wichtigste Maßnahme. */
export function situation(sim: SimState, recs: Recommendation[]): Situation {
  if (shiftAt(sim.now).id === 0) {
    const top = recs.find((r) => r.action?.kind === 'openIncident') ?? null;
    return {
      status: 'maintenance', resting: true,
      headline: `Betriebsruhe bis ${fmtTime(shiftEnd(sim.now))} Uhr.`,
      detail: `Über Nacht gehen weiter Online-Bestellungen ein. Die Frühschicht startet nach aktuellem Stand mit ${fmtInt(sim.kpis.openOrders)} offenen Aufträgen.`,
      top, more: top ? recs.length - 1 : recs.length,
    };
  }
  const k = sim.kpis;
  const st = liveKpiStatus(k);
  const unplanned = activeIncidents(sim).filter((i) => !i.planned);
  const incidentStatus: Status = unplanned.some((i) => i.priority === 'critical') ? 'critical' : unplanned.some((i) => i.priority === 'high') ? 'warn' : 'ok';
  const zoneStatus: Status = ZONE_IDS.some((z) => sim.zones[z].status === 'critical') ? 'critical' : 'ok';
  const status = worstOf([st.throughput, st.sla, st.availability, st.open, incidentStatus, zoneStatus]);

  const dev = k.planThroughput > 0 ? (k.throughput / k.planThroughput - 1) * 100 : 0;
  const plan = Math.abs(dev) < 0.5 ? 'im Plan' : `${fmtInt(Math.abs(dev))} % ${dev > 0 ? 'über' : 'unter'} Plan`;
  const b = currentBottleneck(sim);
  const cause = b.incident ? `, Ursache ist ${b.incident.planned ? 'die Wartung' : 'die Störung'} an ${b.incident.assetName}` : b.cause === 'staff' ? ', dort fehlt Personal' : '';
  const bottleneck = b.constrained
    ? `Engpass ist ${b.name} mit ${fmtShare(b.utilization)} Auslastung${cause}.`
    : 'Kein Bereich läuft an der Kapazitätsgrenze.';
  return {
    status, resting: false,
    headline: status === 'ok' ? 'Der Betrieb läuft stabil.' : status === 'warn' ? 'Der Betrieb läuft mit Einschränkungen.' : 'Der Betrieb ist gestört.',
    detail: `Durchsatz ${plan}, Termintreue ${fmtPct(k.sla)}. ${bottleneck}`,
    top: recs[0] ?? null,
    more: Math.max(0, recs.length - 1),
  };
}

/** Mittelwerte je 10 Minuten – hält archivierte Berichte klein. */
function seriesOf(snaps: Snapshot[]): ShiftReport['series'] {
  const out: ShiftReport['series'] = [];
  for (let i = 0; i < snaps.length; i += 10) {
    const part = snaps.slice(i, i + 10);
    out.push({
      t: part[part.length - 1].t,
      throughput: mean(part.map((h) => h.throughput)),
      plan: mean(part.map((h) => h.plan)),
      sla: mean(part.map((h) => h.sla)),
      availability: mean(part.map((h) => h.availability)),
      shipBacklog: Math.max(...part.map((h) => h.shipBacklog)),
    });
  }
  return out;
}
