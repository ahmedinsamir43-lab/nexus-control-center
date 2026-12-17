import { describe, expect, it } from 'vitest';
import { findComponent } from '../data/layout';
import { advance, createInitialState, mutate } from '../sim/engine';
import { createIncident } from '../sim/incidents';
import { staffingAdvice } from './analytics';
import {
  RemoteProvider, RuleBasedProvider, SUGGESTED_QUESTIONS, answerQuestion, buildContext, createAssistant, detectIntent, detectZone,
  greeting, normalize, parseAnswer,
} from './assistant';

const s0 = createInitialState(new Date(2026, 11, 8, 14, 37).getTime());
const rules = new RuleBasedProvider();

const withSorterFault = (minutes: number) => {
  let id = '';
  let sim = mutate(s0, (s) => {
    id = createIncident(s, { assetId: findComponent('sh-sorter', 'Antrieb SO-1'), priority: 'critical', impact: 0.5, durationMin: 90 }).id;
  });
  if (minutes > 0) sim = advance(sim, minutes * 60, { noRandomIncidents: true });
  return { sim, id };
};

describe('Regelbasierter Assistent', () => {
  it('kennt sechs Beispielfragen und ordnet jede einer eigenen Absicht zu', () => {
    expect(SUGGESTED_QUESTIONS.length).toBe(6);
    const intents = SUGGESTED_QUESTIONS.map((q) => detectIntent(q).intent);
    expect(intents).toEqual(['durchsatz', 'engpass', 'gefaehrdet', 'personal', 'haeufigkeit', 'prognose']);
  });

  it.each(SUGGESTED_QUESTIONS)('beantwortet „%s“ mit Text und Datengrundlage', async (q) => {
    const a = await rules.ask(q, s0);
    expect(a.text.trim().length).toBeGreaterThan(40);
    expect(a.evidence.length).toBeGreaterThanOrEqual(1);
    expect(a.text).toMatch(/\d/);
    expect(a.intent).not.toBe('unbekannt');
    for (const e of a.evidence) {
      expect(e.label.length).toBeGreaterThan(0);
      expect(e.value.length).toBeGreaterThan(0);
    }
  });

  it('ist robust gegen Schreibweisen ohne Umlaute und Großschreibung', () => {
    expect(normalize('Störung')).toBe(normalize('STOERUNG'));
    expect(detectIntent('welche stoerungen treten haeufig auf').intent).toBe('haeufigkeit');
    expect(detectIntent('WARUM IST DER DURCHSATZ UNTER PLAN').intent).toBe('durchsatz');
    expect(detectIntent('wo ist der engpass').intent).toBe('engpass');
    expect(detectIntent('Welche Auftraege sind gefaehrdet?').intent).toBe('gefaehrdet');
    expect(detectIntent('Prognose Auslastung naechste 2 h').intent).toBe('prognose');
  });

  it('erkennt Bereiche und weitere Themen', () => {
    expect(detectZone('Wie läuft die Kommissionierung?')).toBe('picking');
    expect(detectZone('Status AKL')).toBe('akl');
    expect(detectZone('Welche Anlage macht Probleme?')).toBeNull();
    expect(detectIntent('Wie läuft die Kommissionierung?')).toMatchObject({ intent: 'bereich', zone: 'picking' });
    expect(detectIntent('Status AutoStore')).toMatchObject({ intent: 'bereich', zone: 'autostore' });
    expect(detectIntent('Erreichen wir den nächsten Cut-off?').intent).toBe('versand');
    expect(detectIntent('Wie laufen die Retouren?').intent).toBe('retouren');
    expect(detectIntent('Wie hoch ist die SLA?').intent).toBe('sla');
    expect(detectIntent('Bitte den Schichtbericht').intent).toBe('schichtbericht');
    expect(detectIntent('Welche Störungen sind aktiv?').intent).toBe('stoerungen');
    expect(detectIntent('Was kannst du?').intent).toBe('hilfe');
    expect(detectIntent('Wie wird das Wetter morgen?').intent).toBe('unbekannt');
  });

  it('beantwortet Bereichsstatus, Versand, Retouren, SLA und Schichtbericht mit Zahlen', () => {
    const zone = answerQuestion('Wie läuft die Kommissionierung?', s0);
    expect(zone.text).toContain('Kommissionierung');
    expect(zone.actions?.[0].action).toEqual({ kind: 'openZone', zone: 'picking' });
    for (const q of ['Wie steht es um den Versand und die Cut-offs?', 'Wie laufen die Retouren?', 'Wie hoch ist die SLA?', 'Schichtbericht bitte']) {
      const a = answerQuestion(q, s0);
      expect(a.text).toMatch(/\d/);
      expect(a.evidence.length).toBeGreaterThan(1);
    }
  });

  it('sagt ehrlich, wenn der Durchsatz nicht unter Plan liegt', () => {
    const onPlan = { ...s0, kpis: { ...s0.kpis, throughput: s0.kpis.planThroughput * 1.004 } };
    const a = answerQuestion(SUGGESTED_QUESTIONS[0], onPlan);
    expect(a.text).toContain('liegt im Plan');
    expect(a.text).not.toMatch(/unter dem Plan von/);
    const above = answerQuestion(SUGGESTED_QUESTIONS[0], { ...s0, kpis: { ...s0.kpis, throughput: s0.kpis.planThroughput * 1.06 } });
    expect(above.text).toContain('nicht unter Plan');
  });

  it('erklärt die Lücke, wenn eine kritische Störung den Durchsatz drückt', () => {
    const { sim, id } = withSorterFault(10);
    const gap = answerQuestion(SUGGESTED_QUESTIONS[0], sim);
    expect(gap.text).toMatch(/unter dem Plan von/);
    expect(gap.bullets?.[0]).toContain('Versandsorter');
    expect(gap.actions?.some((x) => x.action?.kind === 'openIncident' && x.action.incidentId === id)).toBe(true);

    const bottleneck = answerQuestion(SUGGESTED_QUESTIONS[1], sim);
    expect(bottleneck.text).toContain('Versandsorter');
    expect(bottleneck.text).toContain(id);
    expect(bottleneck.actions?.some((x) => x.action?.kind === 'openAsset')).toBe(true);

    const risk = answerQuestion(SUGGESTED_QUESTIONS[2], sim);
    expect(risk.bullets?.some((b) => b.includes(id))).toBe(true);
  });

  it('bietet die Personalumsetzung als ausführbare Aktion an', () => {
    for (const sim of [s0, withSorterFault(10).sim]) {
      const proposal = staffingAdvice(sim).proposal;
      const a = answerQuestion(SUGGESTED_QUESTIONS[3], sim);
      const move = a.actions?.find((x) => x.action?.kind === 'moveStaff');
      if (proposal) {
        expect(move?.action).toEqual({ kind: 'moveStaff', from: proposal.from.zone, to: proposal.to.zone });
        expect(move!.label).toContain('Person umsetzen');
      } else {
        expect(move).toBeUndefined();
      }
      expect(a.actions?.some((x) => x.action?.kind === 'openZone')).toBe(true);
    }
  });

  it('gibt bei unbekannten Fragen ehrlich Auskunft über seine Grenzen', () => {
    const a = answerQuestion('Wie wird das Wetter morgen?', s0);
    expect(a.intent).toBe('unbekannt');
    expect(a.text).toContain('regelbasierter Assistent');
    expect(a.bullets!.length).toBeGreaterThan(3);
    expect(a.evidence.length).toBeGreaterThanOrEqual(1);
  });

  it('begrüßt mit einem Lagebild', () => {
    const g = greeting(s0);
    expect(g.text).toMatch(/Aufträgen\/h/);
    expect(g.evidence.length).toBeGreaterThan(2);
  });
});

describe('Remote-Provider und Fabrik', () => {
  it('liefert ohne Endpoint den regelbasierten Provider', () => {
    expect(createAssistant()).toBeInstanceOf(RuleBasedProvider);
    expect(createAssistant({})).toBeInstanceOf(RuleBasedProvider);
    expect(createAssistant({ endpoint: 'https://example.invalid/assistant' })).toBeInstanceOf(RemoteProvider);
  });

  it('baut ein kompaktes, serialisierbares Lagebild', () => {
    const ctx = buildContext(s0);
    const json = JSON.stringify(ctx);
    expect(JSON.parse(json)).toEqual(ctx);
    expect(ctx.zones.length).toBe(10);
    expect(ctx.incidents.length).toBe(s0.incidents.filter((i) => i.status !== 'resolved').length);
    expect(ctx.tours.length).toBeGreaterThan(0);
    expect(ctx.recommendations.length).toBeGreaterThan(0);
    expect(ctx.note).toContain('Demo-Daten');
    expect(json.length).toBeLessThan(12_000);
  });

  it('sendet Frage und Lagebild per POST und übernimmt eine gültige Antwort', async () => {
    let seen: { url: string; init: RequestInit } | null = null;
    const fetchImpl = (async (url: RequestInfo | URL, init?: RequestInit) => {
      seen = { url: String(url), init: init ?? {} };
      return new Response(JSON.stringify({
        text: 'Antwort des Modells.', evidence: [{ label: 'Quelle', value: 'Test' }, { label: 5 }],
        actions: [{ label: 'ok', action: { kind: 'openZone', zone: 'picking' } }, { label: 'unbekannt', action: { kind: 'deleteAll' } }],
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }) as typeof fetch;
    const remote = new RemoteProvider({ endpoint: 'https://example.invalid/assistant', headers: { 'X-Test': '1' }, fetchImpl });
    const a = await remote.ask('Frage', s0);
    expect(a.text).toBe('Antwort des Modells.');
    expect(a.evidence).toEqual([{ label: 'Quelle', value: 'Test' }]);
    expect(a.actions).toEqual([{ label: 'ok', action: { kind: 'openZone', zone: 'picking' } }]);
    expect(seen!.url).toBe('https://example.invalid/assistant');
    expect(seen!.init.method).toBe('POST');
    expect((seen!.init.headers as Record<string, string>)['X-Test']).toBe('1');
    const body = JSON.parse(String(seen!.init.body));
    expect(body.question).toBe('Frage');
    expect(body.context.kpis.throughput).toBeGreaterThan(1000);
  });

  it('fällt bei Fehlern auf den regelbasierten Provider zurück und sagt das', async () => {
    const failing = [
      (async () => { throw new Error('Netzwerk nicht erreichbar'); }) as unknown as typeof fetch,
      (async () => new Response('kaputt', { status: 500 })) as unknown as typeof fetch,
      (async () => new Response(JSON.stringify({ foo: 1 }), { status: 200 })) as unknown as typeof fetch,
    ];
    for (const fetchImpl of failing) {
      const remote = new RemoteProvider({ endpoint: 'https://example.invalid/assistant', fetchImpl });
      const a = await remote.ask(SUGGESTED_QUESTIONS[1], s0);
      expect(a.text).toContain('nicht erreichbar');
      expect(a.text).toContain('regelbasierten Assistenten');
      expect(a.text).toContain(answerQuestion(SUGGESTED_QUESTIONS[1], s0).text);
      expect(a.evidence.length).toBeGreaterThan(1);
      expect(a.intent).toBe('engpass:rueckfall');
    }
  });

  it('verwirft ungültige Antworten', () => {
    expect(parseAnswer(null, s0)).toBeNull();
    expect(parseAnswer({ text: '' }, s0)).toBeNull();
    expect(parseAnswer({ text: 'ok' }, s0)).toMatchObject({ text: 'ok', evidence: [] });
  });
});
