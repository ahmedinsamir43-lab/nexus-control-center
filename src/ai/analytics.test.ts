import { describe, expect, it } from 'vitest';
import { ZONE_IDS, findComponent } from '../data/layout';
import type { SimState, ZoneId } from '../domain/types';
import { advance, createInitialState, mutate } from '../sim/engine';
import { createIncident } from '../sim/incidents';
import { shiftAt, shiftEnd } from '../sim/demand';
import {
  atRiskOrders, bottleneckForecast, currentBottleneck, detectAnomalies, incidentFrequency, planVsActual, recommendations,
  currentShiftZoneUtil, monthShiftUtil, monthStartOf, regressionSlope, shiftReport, shiftStaffProposal, situation, staffingAdvice, throughputGapCauses, trends,
} from './analytics';

const s0 = createInitialState(new Date(2026, 11, 8, 14, 37).getTime());
/**
 * Die Tests prüfen Struktur und Zusammenhänge am Startzustand; konkrete Bereiche und Zahlen
 * prüfen sie nur an der selbst eingefügten Störung, damit sie nicht am Demo-Lagebild hängen.
 */
const waitOf = (sim: typeof s0, zone: ZoneId) => (sim.zones[zone].throughput > 1 ? (sim.zones[zone].backlog / sim.zones[zone].throughput) * 60 : 0);

/** Kritische Störung am Versandsorter: halbiert die Kapazität des Versands. */
const withSorterFault = () => {
  let id = '';
  const sim = mutate(s0, (s) => {
    id = createIncident(s, { assetId: findComponent('sh-sorter', 'Antrieb SO-1'), priority: 'critical', impact: 0.5, durationMin: 90 }).id;
  });
  return { sim, id };
};

describe('Analysefunktionen', () => {
  it('Regression liefert die Steigung je Schritt', () => {
    expect(regressionSlope([1, 3, 5, 7])).toBeCloseTo(2);
    expect(regressionSlope([4, 4, 4])).toBe(0);
    expect(regressionSlope([5])).toBe(0);
  });

  it('liefert Auffälligkeiten mit Schweregrad, Zeitpunkt und Datengrundlage', () => {
    const list = detectAnomalies(s0);
    expect(new Set(list.map((a) => a.id)).size).toBe(list.length);
    for (const a of list) {
      expect(['warn', 'critical']).toContain(a.severity);
      expect(a.text.length).toBeGreaterThan(10);
      expect(a.evidence.length).toBeGreaterThan(0);
      expect(a.since).toBeLessThanOrEqual(s0.now);
    }
  });

  it('liefert ohne Historie keine Auffälligkeiten', () => {
    expect(detectAnomalies({ ...s0, history: s0.history.slice(-10) })).toEqual([]);
  });

  it('prognostiziert zwei Stunden in 5-Minuten-Schritten', () => {
    const fc = bottleneckForecast(s0);
    expect(fc.times.length).toBe(25);
    expect(fc.labels.length).toBe(25);
    expect(fc.zones.length).toBe(10);
    expect(fc.worst).toBe(fc.zones[0]);
    expect(fc.worst.peakWaitMin).toBe(Math.max(...fc.zones.map((z) => z.peakWaitMin)));
    expect(fc.times[0]).toBe(s0.now);
    expect(fc.times.at(-1)).toBe(s0.now + 120 * 60_000);
    expect(fc.peakAt).toBeGreaterThanOrEqual(s0.now);
    // Erste Stützstelle = aktueller Zustand.
    for (const z of fc.zones) expect(z.utilization[0]).toBeCloseTo(s0.zones[z.zone].utilization * 100, 6);
    for (const z of fc.zones) {
      expect(z.utilization.length).toBe(25);
      expect(Math.max(...z.utilization)).toBeLessThanOrEqual(100.0001);
      expect(Math.min(...z.utilization)).toBeGreaterThanOrEqual(0);
    }
    expect(fc.end.throughput).toBeGreaterThan(1000);
    expect(fc.evidence.length).toBeGreaterThan(3);
  });

  it('die Prognose verändert den Ausgangszustand nicht', () => {
    const before = JSON.stringify({ tick: s0.tick, now: s0.now, zones: s0.zones, incidents: s0.incidents });
    bottleneckForecast(s0);
    expect(JSON.stringify({ tick: s0.tick, now: s0.now, zones: s0.zones, incidents: s0.incidents })).toBe(before);
  });

  it('berechnet Trends über 60 Minuten', () => {
    const t = trends(s0);
    expect(t.map((x) => x.key)).toEqual(['throughput', 'sla', 'availability', 'openOrders', 'shipBacklog']);
    for (const x of t) {
      expect(['steigend', 'fallend', 'stabil']).toContain(x.direction);
      expect(x.series.length).toBe(60);
      expect(Number.isFinite(x.perHour)).toBe(true);
    }
  });

  it('vergleicht Plan und Ist je Stunde bis zur laufenden Stunde', () => {
    const p = planVsActual(s0);
    expect(p.rows.length).toBe(15);
    expect(p.rows[p.currentIndex].current).toBe(true);
    expect(p.rows[p.currentIndex].hour).toBe(14);
    expect(p.cumActual).toBeCloseTo(p.rows.reduce((a, r) => a + r.actual, 0));
    expect(p.cumDeviation).toBeCloseTo(p.cumActual - p.cumPlan);
    expect(p.chartFrom).toBeGreaterThanOrEqual(0);
    expect(p.chartFrom).toBeLessThanOrEqual(p.currentIndex);
    for (const r of p.rows) expect(r.deviation).toBeCloseTo(r.actual - r.plan);
  });

  it('nennt als aktuellen Engpass den Bereich mit der längsten Wartezeit', () => {
    const b = currentBottleneck(s0);
    expect(b.waitMin).toBeCloseTo(Math.max(...ZONE_IDS.map((z) => waitOf(s0, z))));
    expect(b.ranking[0].zone).toBe(b.zone);
    expect(b.ranking.length).toBe(3);
    expect(b.assetId.length).toBeGreaterThan(0);
    expect(b.evidence.length).toBeGreaterThan(3);
    // Liegt im Engpassbereich eine aktive Störung, wird sie als Ursache genannt.
    const inZone = s0.incidents.filter((i) => i.status !== 'resolved' && i.zone === b.zone);
    expect(b.incident === null).toBe(inZone.length === 0);
    if (b.incident) expect(b.assetId).toBe(b.incident.assetId);
  });

  it('ist ehrlich, wenn der Durchsatz nicht unter Plan liegt', () => {
    const onPlan = { ...s0, kpis: { ...s0.kpis, throughput: s0.kpis.planThroughput * 1.004 } };
    const g = throughputGapCauses(onPlan);
    expect(g.status).toBe('im Plan');
    expect(g.text).toContain('liegt im Plan');
    const above = throughputGapCauses({ ...s0, kpis: { ...s0.kpis, throughput: s0.kpis.planThroughput * 1.05 } });
    expect(above.status).toBe('über Plan');
    expect(above.text).toContain('nicht unter Plan');
    // Aktive Störungen bleiben als Einflussfaktoren sichtbar.
    expect(g.causes.filter((c) => c.kind === 'incident').length).toBe(s0.incidents.filter((i) => i.status !== 'resolved').length);
  });

  it('zählt Störungen nach Anlage, Bereich, System und Art', () => {
    const f = incidentFrequency(s0);
    expect(f.total).toBe(s0.incidents.filter((i) => !i.planned).length);
    expect(f.total).toBeGreaterThanOrEqual(2);
    const sum = (rows: { count: number }[]) => rows.reduce((a, r) => a + r.count, 0);
    expect(sum(f.byAsset)).toBe(f.total);
    expect(sum(f.byZone)).toBe(f.total);
    expect(sum(f.bySystem)).toBe(f.total);
    expect(sum(f.byKind)).toBe(f.total);
    expect(f.byAsset[0].meanDurationMin).toBeGreaterThan(0);
  });

  it('bewertet den Personalbedarf aller Bereiche und nennt nur tragfähige Geber', () => {
    const s = staffingAdvice(s0);
    expect(s.needs.length).toBe(10);
    expect(s.text.length).toBeGreaterThan(40);
    for (const d of s.donors) {
      expect(d.zone).not.toBe(s.needs[0].zone);
      expect(d.staffActual).toBeGreaterThan(1);
      expect(d.utilizationAfter).toBeLessThanOrEqual(0.88);
    }
    if (s.proposal) {
      expect(s.proposal.to).toBe(s.needs[0]);
      expect(s.proposal.from).toBe(s.donors[0]);
      expect(s.proposal.to.gainPerPerson).toBeGreaterThan(0);
    }
  });

  it('schlägt bei einem überlasteten, personalabhängigen Bereich eine konkrete Umsetzung vor', () => {
    // Kommissionierung künstlich an die Grenze setzen, Wareneingang mit viel Reserve.
    const sim = structuredClone({ ...s0, history: [] }) as SimState;
    sim.history = s0.history;
    sim.zones.picking.utilization = 0.99;
    sim.zones.picking.queue.online = 400;
    sim.zones.inbound.utilization = 0.5;
    sim.zones.inbound.throughput = sim.zones.inbound.effCapacity * 0.5;
    sim.zones.inbound.queue = { inbound: 0, online: 0, store: 0, returns: 0, transfer: 0 };
    sim.zones.inbound.status = 'ok';
    const s = staffingAdvice(sim);
    expect(s.proposal).not.toBeNull();
    expect(s.proposal!.to.zone).toBe('picking');
    expect(s.proposal!.from.zone).not.toBe('picking');
    expect(s.proposal!.to.gainPerPerson).toBeGreaterThan(100);
    expect(s.proposal!.from.utilizationAfter).toBeLessThanOrEqual(0.88);
    const rec = recommendations(sim).find((r) => r.action?.kind === 'moveStaff');
    expect(rec?.action).toEqual({ kind: 'moveStaff', from: s.proposal!.from.zone, to: 'picking' });
  });

  it('summiert betroffene Aufträge der aktiven Störungen', () => {
    const r = atRiskOrders(s0);
    const expected = s0.incidents.filter((i) => i.status !== 'resolved').reduce((a, i) => a + i.affectedOrders, 0);
    expect(r.incidentTotal).toBe(expected);
    expect(r.sampleSize).toBe(s0.orders.length);
    expect(r.evidence.length).toBeGreaterThan(2);
  });

  it('liefert priorisierte Empfehlungen mit Begründung und Datengrundlage', () => {
    const recs = recommendations(s0);
    expect(recs.length).toBeGreaterThan(0);
    const rank = { hoch: 0, mittel: 1, niedrig: 2 };
    for (let i = 1; i < recs.length; i++) expect(rank[recs[i].priority]).toBeGreaterThanOrEqual(rank[recs[i - 1].priority]);
    for (const r of recs) {
      expect(r.title.length).toBeGreaterThan(5);
      expect(r.reason.length).toBeGreaterThan(20);
      expect(r.evidence.length).toBeGreaterThan(0);
    }
    // Jede ungeplante aktive Störung ab mittlerer Priorität führt zu einer Empfehlung.
    for (const i of s0.incidents.filter((x) => x.status !== 'resolved' && !x.planned && x.priority !== 'low')) {
      expect(recs.some((r) => r.action?.kind === 'openIncident' && r.action.incidentId === i.id)).toBe(true);
    }
    expect(recs.some((r) => r.action?.kind === 'moveStaff')).toBe(staffingAdvice(s0).proposal !== null);
    expect(new Set(recs.map((r) => r.id)).size).toBe(recs.length);
  });

  it('erzeugt einen Schichtbericht als Struktur und Klartext', () => {
    const rep = shiftReport(s0);
    const headings = rep.sections.map((s) => s.heading);
    for (const h of ['Kennzahlen Soll/Ist', 'Störungen der Schicht', 'Rückstände', 'Versand und Cut-offs', 'Retouren', 'Personal', 'Offene Punkte für die Übergabe']) {
      expect(headings).toContain(h);
    }
    expect(rep.title).toContain('Spätschicht');
    expect(rep.demoNote).toContain('Demo-Daten');
    expect(rep.text).toContain('Demo-Daten');
    expect(rep.text).toContain('Offene Punkte für die Übergabe');
    expect(rep.text.split('\n').length).toBeGreaterThan(30);
    expect(rep.sections.at(-1)!.bullets!.length).toBeGreaterThan(0);
    // Kennzahlen Soll/Ist mit Bewertung
    expect(rep.final).toBe(false);
    expect(rep.kpis.map((x) => x.key)).toEqual(expect.arrayContaining(['orders', 'throughput', 'sla', 'availability', 'open', 'shipBacklog', 'cutoff', 'mttr', 'staff']));
    for (const x of rep.kpis) expect(['ok', 'warn', 'critical']).toContain(x.status);
    expect(rep.verdict.length).toBeGreaterThan(10);
    expect(rep.text).toContain('Kennzahlen Soll/Ist');
  });

  it('mittelt die Auslastung je Bereich über die Schicht', () => {
    const rep = shiftReport(s0);
    const live = currentShiftZoneUtil(s0);
    for (const id of ZONE_IDS) {
      expect(rep.zoneUtil[id]).toBeGreaterThan(0);
      expect(rep.zoneUtil[id]).toBeLessThanOrEqual(1);
      // Der laufende Bericht und die schnelle Berechnung für das Diagramm liefern dasselbe Schichtmittel.
      expect(live[id]).toBeCloseTo(rep.zoneUtil[id], 6);
    }
    // Das Mittel entspricht dem Durchschnitt der Minutenwerte der Schicht.
    const shiftSnaps = s0.history.filter((h) => h.t >= rep.from && h.t <= s0.now);
    const mean = shiftSnaps.reduce((a, h) => a + h.zones.picking.u, 0) / shiftSnaps.length;
    expect(rep.zoneUtil.picking).toBeCloseTo(mean, 6);
  });

  it('erstellt zum Schichtende einen abgeschlossenen Bericht der vergangenen Schicht', () => {
    // s0 startet um 14:37 in der Spätschicht; um 22:00 ist Schichtwechsel.
    let sim = advance(s0, 7 * 3600, { noRandomIncidents: true });
    let ended: number | null = null;
    for (let m = 0; m < 60 && ended === null; m++) {
      const next = advance(sim, 60, { noRandomIncidents: true });
      if (shiftEnd(sim.now) <= next.now) ended = shiftEnd(sim.now);
      sim = next;
    }
    expect(ended).not.toBeNull();
    const rep = shiftReport(sim, { endedAt: ended! });
    expect(rep.final).toBe(true);
    expect(rep.shiftName).toBe('Spätschicht');
    expect(rep.to).toBe(ended);
    expect(rep.to - rep.from).toBe(8 * 3_600_000);
    expect(rep.subtitle).toContain('abgeschlossen');
    expect(rep.text).toContain('Übergabe an die Folgeschicht');
    // Danach ruht der Betrieb bis 06:00 Uhr (Zweischichtbetrieb).
    expect(shiftAt(sim.now).id).toBe(0);
    expect(shiftAt(sim.now).name).toBe('Betriebsruhe');
  });

  it('eine eingefügte kritische Störung erscheint sofort als Empfehlung und in der Prognose', () => {
    const { sim, id } = withSorterFault();
    const recs = recommendations(sim);
    const rec = recs.find((r) => r.action?.kind === 'openIncident' && r.action.incidentId === id);
    expect(rec).toBeDefined();
    expect(rec!.priority).toBe('hoch');
    expect(recs[0].priority).toBe('hoch');
    expect(bottleneckForecast(sim).worst.zone).toBe('shipping');
    expect(throughputGapCauses(sim).causes.some((c) => c.incidentId === id)).toBe(true);
  });

  it('nach zehn Minuten ist der Versand der Engpass und die Lücke erklärt', () => {
    const { sim: start, id } = withSorterFault();
    const sim = advance(start, 600, { noRandomIncidents: true });
    const b = currentBottleneck(sim);
    expect(b.zone).toBe('shipping');
    expect(b.incident?.id).toBe(id);
    expect(b.cause).toBe('incident');
    const g = throughputGapCauses(sim);
    expect(g.status).toBe('unter Plan');
    expect(g.causes[0].incidentId).toBe(id);
    expect(g.causes[0].effective).toBe(true);
    expect(atRiskOrders(sim).incidentTotal).toBeGreaterThan(atRiskOrders(s0).incidentTotal);
    const anomalies = detectAnomalies(sim);
    expect(anomalies.some((a) => a.metric === 'plan')).toBe(true);
    expect(anomalies.some((a) => a.zone === 'shipping' && a.severity === 'critical')).toBe(true);
    expect(shiftReport(sim).text).toContain(id);
  });
  it('Lagebild: eine kritische Störung macht den Betrieb „gestört“ und steht als wichtigste Maßnahme oben', () => {
    const { sim, id } = withSorterFault();
    const sit = situation(sim, recommendations(sim));
    expect(sit.status).toBe('critical');
    expect(sit.resting).toBe(false);
    expect(sit.headline).toContain('gestört');
    expect(sit.top?.action).toEqual({ kind: 'openIncident', incidentId: id });
    expect(sit.more).toBe(recommendations(sim).length - 1);
  });

  it('Lagebild: nachts meldet es die Betriebsruhe', () => {
    const night = createInitialState(new Date(2026, 11, 8, 23, 30).getTime());
    const sit = situation(night, recommendations(night));
    expect(sit.resting).toBe(true);
    expect(sit.status).toBe('maintenance');
    expect(sit.headline).toContain('Betriebsruhe bis 06:00');
  });

  it('Besetzungsvorschlag: bringt beide Schichten näher an 80 % und bleibt in den Grenzen', () => {
    const month = monthShiftUtil(monthStartOf(new Date(2026, 10, 15).getTime()), new Date(2026, 11, 8).getTime(), []);
    const p = shiftStaffProposal(month);
    expect(p.rows).toHaveLength(ZONE_IDS.length);
    // Die Frühschicht ist höher ausgelastet als die Spätschicht: dort eher mehr, hier eher weniger Personal.
    expect(p.early.delta).toBeGreaterThanOrEqual(0);
    expect(p.late.delta).toBeLessThan(0);
    expect(Math.abs(p.late.utilAfter - p.target)).toBeLessThan(Math.abs(p.late.util - p.target));
    for (const r of p.rows) {
      for (const sh of [r.early, r.late]) {
        expect(sh.staff).toBeGreaterThanOrEqual(Math.ceil(r.plan * 0.6));
        expect(sh.staff).toBeLessThanOrEqual(Math.floor(r.plan * 1.12));
        expect(sh.delta).toBe(sh.staff - r.plan);
        if (!r.adjustable) expect(sh.delta).toBe(0);
        // Weniger Personal darf die Auslastung nicht über das Ziel treiben.
        if (sh.delta < 0) expect(sh.utilAfter).toBeLessThanOrEqual(p.target + 1e-9);
        if (sh.delta > 0) expect(sh.utilAfter).toBeLessThan(sh.util);
      }
    }
  });
});
