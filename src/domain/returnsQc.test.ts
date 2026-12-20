import { describe, expect, it } from 'vitest';
import { advance, createInitialState } from '../sim/engine';
import {
  QC_ARTICLES, QC_OK, QC_OTHER_STAFF, QC_STATION_COUNT, conspicuousArticles, evaluateChecks, findingStats, qcAverageRate, qcInspections, qcItem, qcProtocol,
  qcStaffed, recordOf,
} from './returnsQc';

/** Dienstag, 10:00 Uhr: Frühschicht läuft. */
const T0 = new Date(2026, 2, 10, 10, 0, 0).getTime();
const running = () => advance(createInitialState(T0), 20 * 60);
const article = QC_ARTICLES[0];

describe('Prüfregel der Retouren', () => {
  it('stuft Ware ohne Befund als A-Ware ein und lagert sie wieder ein', () => {
    const d = evaluateChecks(QC_OK, article, false);
    expect(d.grade).toBe('A');
    expect(d.findings).toEqual([]);
    expect(d.zone).toBe(article.storage);
    expect(d.refund).toBe('freigegeben');
  });

  it('schickt A-Ware mit offener Bestellung direkt in die Kommissionierung', () => {
    const d = evaluateChecks(QC_OK, article, true);
    expect(d.grade).toBe('A');
    expect(d.zone).toBe('picking');
  });

  it('macht aus aufbereitbaren Befunden B-Ware', () => {
    const d = evaluateChecks({ ...QC_OK, tag: false, packaging: 'missing' }, article, true);
    expect(d.grade).toBe('B');
    expect(d.findings).toEqual(['tag', 'pack']);
    expect(d.next).toContain('neu etikettieren');
    expect(d.refund).toBe('freigegeben');
  });

  it('sperrt Ware, sobald ein Sperrgrund vorliegt, und hält die Erstattung an', () => {
    for (const checks of [{ ...QC_OK, match: false }, { ...QC_OK, hygiene: false }, { ...QC_OK, condition: 'damaged' as const, tag: false }]) {
      const d = evaluateChecks(checks, article, true);
      expect(d.grade).toBe('S');
      expect(d.target).toBe('Sperrlager');
      expect(d.refund).toBe('in Klärung');
    }
  });
});

describe('Prüfplätze', () => {
  it('liefert für denselben Platz und dieselbe Nummer immer dieselbe Retoure', () => {
    expect(qcItem('2026-03-10', 3, 41)).toEqual(qcItem('2026-03-10', 3, 41));
    expect(qcItem('2026-03-10', 3, 41).id).not.toBe(qcItem('2026-03-10', 3, 42).id);
  });

  it('trifft mit den einzelnen Retouren ungefähr die A-Quote', () => {
    let a = 0;
    const n = 4000;
    for (let i = 0; i < n; i++) {
      const it = qcItem('2026-03-10', 1 + (i % QC_STATION_COUNT), i);
      if (evaluateChecks(it.checks, it.article, it.reorder).grade === 'A') a++;
    }
    expect(a / n).toBeGreaterThan(0.78);
    expect(a / n).toBeLessThan(0.86);
  });

  it('besetzt die Plätze nach dem Personal im Retourenbereich', () => {
    const sim = running();
    expect(qcStaffed(sim)).toBe(Math.min(QC_STATION_COUNT, Math.max(0, sim.zones.returns.staffActual - QC_OTHER_STAFF)));
    const short = { ...sim, zones: { ...sim.zones, returns: { ...sim.zones.returns, staffActual: 7 } } };
    expect(qcStaffed(short)).toBe(5);
    expect(qcInspections(short)).toHaveLength(5);
  });

  it('zeigt je besetztem Platz eine Retoure in Prüfung und rechnet nur mit dem Durchschnitt', () => {
    const sim = running();
    const list = qcInspections(sim);
    expect(list).toHaveLength(qcStaffed(sim));
    expect(new Set(list.map((x) => x.item.id)).size).toBe(list.length);
    expect(qcAverageRate(sim) * qcStaffed(sim)).toBeCloseTo(sim.zones.returns.throughput, 6);
  });

  it('enthält keinen Personenbezug: keine Namen, keine Platznummer im Protokoll', () => {
    const sim = running();
    const list = qcInspections(sim);
    const record = qcProtocol(sim, list, [], 10)[0];
    expect(Object.keys(record).sort()).toEqual(['article', 'findings', 'grade', 'id', 'manual', 'sku', 't', 'target']);
    expect(Object.keys(list[0]).sort()).toEqual(['index', 'item', 'progress', 'slot']);
  });

  it('lässt in der Betriebsruhe alle Plätze unbesetzt', () => {
    const night = createInitialState(new Date(2026, 2, 10, 23, 30, 0).getTime());
    expect(qcStaffed(night)).toBe(0);
    expect(qcInspections(night)).toEqual([]);
  });
});

describe('Prüfprotokoll und Auswertung', () => {
  it('führt Nachprüfungen des Leitstands und zeigt dieselbe Retoure nicht doppelt', () => {
    const sim = running();
    const list = qcInspections(sim);
    const auto = qcProtocol(sim, list, [], 10);
    expect(auto.length).toBeGreaterThan(0);
    expect(auto.every((p, i) => i === 0 || auto[i - 1].t >= p.t)).toBe(true);

    const x = list[0];
    const manual = recordOf(x.item, { ...x.item.checks, hygiene: false }, sim.now, true);
    const both = qcProtocol(sim, list, [manual], 10);
    expect(both[0]).toMatchObject({ id: manual.id, manual: true, grade: 'S' });
    expect(both.filter((p) => p.id === manual.id)).toHaveLength(1);
  });

  it('passt die Befunde zu den Quoten des Tages', () => {
    const sim = running();
    const stats = findingStats(sim);
    const r = sim.returns;
    const total = stats.reduce((a, f) => a + f.count, 0);
    const blocking = stats.filter((f) => f.blocking).reduce((a, f) => a + f.count, 0);
    expect(stats.reduce((a, f) => a + f.share, 0)).toBeCloseTo(1, 6);
    expect(total).toBeCloseTo((r.processedToday * (100 - r.gradeA)) / 100, 3);
    expect(blocking / r.processedToday).toBeCloseTo(r.blocked / 100, 3);
  });

  it('nennt nur Artikel, die deutlich über dem Durchschnitt liegen', () => {
    const list = conspicuousArticles(running());
    expect(list.length).toBeGreaterThan(0);
    expect(list.length).toBeLessThan(QC_ARTICLES.length / 2);
    expect(list[0].article.name).toBe('Eau de Parfum 50 ml');
    expect(list[0].top).toBe('hygiene');
  });
});
