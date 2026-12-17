import { describe, expect, it } from 'vitest';
import { advance, buildScenario, createInitialState, forecast, mutate } from './engine';
import { createIncident, resolve } from './incidents';
import { findComponent, ZONE_IDS } from '../data/layout';
import { findRoute } from '../data/flows';

const at = (h: number, m: number) => new Date(2026, 11, 8, h, m, 0).getTime();

describe('Simulations-Engine', () => {
  const s0 = createInitialState(at(14, 37));

  it('startet mit plausiblen Demo-Kennzahlen', () => {
    const k = s0.kpis;
    console.log({
      ordersToday: Math.round(k.ordersToday), throughput: Math.round(k.throughput), plan: Math.round(k.planThroughput),
      sla: k.sla.toFixed(2), avail: k.availability.toFixed(2), open: Math.round(k.openOrders), shipBacklog: Math.round(s0.shipBacklog),
      mttr: k.mttrMin.toFixed(1), mtbf: k.mtbfH.toFixed(1), incidents: s0.incidents.length,
      active: s0.incidents.filter((i) => i.status !== 'resolved').map((i) => `${i.id} ${i.title} ${i.status} ${i.affectedOrders}`),
      staff: ZONE_IDS.reduce((a, z) => a + s0.zones[z].staffActual, 0),
    });
    console.table(ZONE_IDS.map((z) => ({ z, st: s0.zones[z].status, util: s0.zones[z].utilization.toFixed(3), tp: Math.round(s0.zones[z].throughput), cap: Math.round(s0.zones[z].effCapacity), backlog: Math.round(s0.zones[z].backlog) })));
    console.table(s0.tours.map((t) => ({ id: t.id, planned: t.planned, staged: Math.round(t.staged), dep: t.departed, missed: t.missed })));
    expect(k.ordersToday).toBeGreaterThan(44000);
    expect(k.ordersToday).toBeLessThan(52000);
    expect(k.throughput).toBeGreaterThan(4300);
    expect(k.throughput).toBeLessThan(5300);
    expect(s0.history.length).toBe(480);
    expect(s0.incidents.filter((i) => i.status !== 'resolved').length).toBe(3);
  });

  it('ist rein funktional und deterministisch', () => {
    const a = advance(s0, 120);
    const b = advance(s0, 120);
    expect(a.kpis).toEqual(b.kpis);
    expect(a).not.toBe(s0);
    expect(s0.tick).toBe(480);
  });

  it('eine kritische Störung erzeugt Rückstau und senkt den Durchsatz', () => {
    let calm = s0;
    let hit = mutate(s0, (s) => {
      createIncident(s, { assetId: findComponent('sh-sorter', 'Antrieb SO-1'), priority: 'critical', impact: 0.5, durationMin: 90 });
    });
    for (let i = 0; i < 30; i++) {
      calm = advance(calm, 60, { noRandomIncidents: true });
      hit = advance(hit, 60, { noRandomIncidents: true });
    }
    console.log('calm vs hit', Math.round(calm.kpis.throughput), Math.round(hit.kpis.throughput), Math.round(calm.shipBacklog), Math.round(hit.shipBacklog), hit.zones.shipping.status, calm.kpis.sla.toFixed(2), hit.kpis.sla.toFixed(2));
    expect(hit.zones.shipping.status).toBe('critical');
    expect(hit.shipBacklog).toBeGreaterThan(calm.shipBacklog + 500);
    expect(hit.kpis.throughput).toBeLessThan(calm.kpis.throughput - 500);
    expect(hit.kpis.sla).toBeLessThan(calm.kpis.sla);
    const inc = hit.incidents[0];
    expect(inc.affectedOrders).toBeGreaterThan(100);
    const fixed = mutate(hit, (s) => resolve(s, inc.id));
    expect(fixed.zones.shipping.availFactor).toBe(1);
  });

  it('liefert Prognose und Szenario', () => {
    const f = forecast(s0, 120, 5);
    expect(f.length).toBe(25);
    const sc = buildScenario(at(14, 37));
    expect(sc.snapshots.length).toBe(480);
    expect(sc.events.length).toBe(3);
    console.log('scenario max shipBacklog', Math.round(Math.max(...sc.snapshots.map((x) => x.shipBacklog))), 'min tp', Math.round(Math.min(...sc.snapshots.map((x) => x.throughput))));
  });

  it('findet Routen durch den Hauptprozess', () => {
    const r = findRoute('we', 'ship');
    expect(r?.nodes[0]).toBe('we');
    expect(r?.nodes.at(-1)).toBe('ship');
    expect(findRoute('rt_in', 'st_autostore')).not.toBeNull();
    expect(findRoute('ship', 'we')).toBeNull();
  });
});
