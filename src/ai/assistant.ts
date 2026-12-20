/**
 * NEXUS Assistent: Schnittstelle, regelbasierter Provider, lokales KI-Modell und Remote-Provider.
 *
 * Der regelbasierte Provider erkennt die Absicht einer Frage über deutsche Schlüsselwörter und
 * antwortet ausschließlich aus den Analysefunktionen (`analytics.ts`) auf dem aktuellen
 * Simulationszustand (DEMO-Daten). Er versteht keine freie Sprache wie ein KI-Modell.
 *
 * Der Provider für ein lokales KI-Modell spricht die OpenAI-kompatible Schnittstelle, die Ollama,
 * LM Studio, llama.cpp und vLLM anbieten. Das Modell formuliert die Antwort in freier Sprache;
 * Zahlen, Belege und Aktionen kommen weiterhin aus der Auswertung des Leitstands. Anfragen gehen
 * nur an die eingestellte Adresse. Ist das Modell nicht erreichbar, antwortet der regelbasierte
 * Provider und sagt das.
 *
 * Der Remote-Provider ist die vorbereitete Anbindung über einen eigenen Dienst. Ohne Einstellung
 * liefert `createAssistant()` den regelbasierten Provider.
 */
import { ASSET_BY_ID, ZONES, ZONE_BY_ID, ZONE_IDS } from '../data/layout';
import { STATUS_LABEL, activeIncidents, readyParcels, staffTotals, systemStatus, tourViews } from '../domain/selectors';
import type { SimState, ZoneId } from '../domain/types';
import { fmt1, fmtDuration, fmtInt, fmtPct, fmtShare, fmtSigned, fmtTime } from '../lib/format';
import { formatDayMinute } from '../sim/demand';
import { PRIORITY_LABEL, STATUS_LABEL as INCIDENT_STATUS_LABEL } from '../sim/incidents';
import {
  DEMO_NOTE, actionLabel, atRiskOrders, bottleneckForecast, currentBottleneck, detectAnomalies, incidentFrequency, planVsActual,
  recommendations, regressionSlope, shiftReport, staffingAdvice, throughputGapCauses, trends,
  type Evidence, type Recommendation, type RecommendationAction,
} from './analytics';

/* ---------------------------------------------------------------- */
/* Schnittstelle                                                     */
/* ---------------------------------------------------------------- */

export interface AssistantAnswer {
  text: string;
  bullets?: string[];
  /** Datengrundlage der Antwort – jede Zahl im Text ist hier belegt. */
  evidence: Evidence[];
  /** Aktionen, die der Leitstand direkt aus der Antwort auslösen kann. */
  actions?: { label: string; action: Recommendation['action'] }[];
  /** Erkannte Absicht (für Tests, Protokoll und Auswertung). */
  intent: string;
}

export interface AssistantProvider {
  id: string;
  label: string;
  ask(question: string, sim: SimState): Promise<AssistantAnswer>;
}

export const SUGGESTED_QUESTIONS: string[] = [
  'Warum liegt der Durchsatz unter Plan?',
  'Welche Anlage verursacht aktuell den größten Engpass?',
  'Welche Aufträge sind durch Störungen gefährdet?',
  'Wo sollte zusätzliches Personal eingesetzt werden?',
  'Welche Störungen treten besonders häufig auf?',
  'Wie entwickelt sich die Auslastung in den nächsten zwei Stunden?',
];

/* ---------------------------------------------------------------- */
/* Absichtserkennung                                                 */
/* ---------------------------------------------------------------- */

/**
 * Vereinheitlicht Schreibweisen: Kleinbuchstaben, Umlaute und ihre Umschreibungen auf denselben
 * Grundbuchstaben („Störung“, „Stoerung“, „Storung“ → „storung“), Satzzeichen zu Leerzeichen.
 * Schlüsselwörter laufen durch dieselbe Funktion, deshalb bleiben beide Seiten vergleichbar.
 */
export function normalize(text: string): string {
  return text
    .toLowerCase()
    .replace(/ä/g, 'a').replace(/ö/g, 'o').replace(/ü/g, 'u').replace(/ß/g, 'ss')
    .replace(/ae/g, 'a').replace(/oe/g, 'o').replace(/ue/g, 'u')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/**
 * Begriffe dürfen Wortteil sein („personal“ trifft „Personalbedarf“). Kurze Begriffe (bis drei
 * Zeichen) und solche mit führendem „=“ müssen als ganzes Wort stehen („=lage“ trifft nicht „Anlage“).
 */
function matches(q: string, term: string): boolean {
  const whole = term.startsWith('=');
  const t = normalize(whole ? term.slice(1) : term);
  if (!t) return false;
  return whole || t.length <= 3 ? ` ${q} `.includes(` ${t} `) : q.includes(t);
}

const ZONE_TERMS: Record<ZoneId, string[]> = {
  inbound: ['wareneingang', 'anlieferung', 'entladung', 'we'],
  putaway: ['einlagerung', 'dekantier'],
  autostore: ['autostore', 'auto store'],
  akl: ['akl', 'kleinteilelager'],
  hanging: ['hängeförder', 'hängeware', 'taschensorter'],
  manual: ['manuelles lager', 'manuellen lager', 'palettenlager', 'palettenregal', 'blocklager', 'stapler'],
  picking: ['kommissionier', 'picking', 'pickzone', 'kommi'],
  packing: ['verpackung', 'verpacken', 'packerei', 'packlinie', 'packplatz', 'packing'],
  shipping: ['versand', 'versandsorter', 'warenausgang'],
  returns: ['retoure'],
};

/** Erkennt einen in der Frage genannten Bereich (Namen aus ZONES plus gängige Synonyme). */
export function detectZone(question: string): ZoneId | null {
  const q = normalize(question);
  for (const def of ZONES) {
    if (matches(q, def.name) || ZONE_TERMS[def.id].some((t) => matches(q, t))) return def.id;
  }
  return null;
}

type IntentId =
  | 'durchsatz' | 'engpass' | 'gefaehrdet' | 'personal' | 'haeufigkeit' | 'prognose' | 'stoerungen' | 'versand' | 'retouren'
  | 'sla' | 'schichtbericht' | 'verfuegbarkeit' | 'empfehlung' | 'lage' | 'anomalien' | 'trend' | 'auftraege' | 'bereich' | 'hilfe';

/**
 * Je Absicht Gruppen aus Gewicht und Begriffen; jede Gruppe zählt höchstens einmal.
 * `need` nennt Begriffe, von denen mindestens einer vorkommen muss.
 */
const INTENTS: { id: IntentId; need?: string[]; groups: [weight: number, ...terms: string[]][] }[] = [
  { id: 'durchsatz', need: ['durchsatz', 'leistung', 'output', 'stückzahl', 'unter plan', 'hinter plan', 'planabweichung'], groups: [[2, 'durchsatz', 'leistung', 'output', 'stückzahl'], [2, 'unter plan', 'hinter plan', 'planabweichung', 'lücke', 'unter soll'], [1, '=plan', '=soll', '=ziel'], [1, 'warum', 'wieso', 'weshalb', 'ursache', '=grund']] },
  { id: 'engpass', groups: [[3, 'engpass', 'engpässe', 'flaschenhals', 'bottleneck', 'nadelöhr', 'rückstau', 'staut', 'wartezeit', 'bremst', 'blockier'], [1, 'anlage', 'verursacht', 'größte']] },
  { id: 'gefaehrdet', groups: [[3, 'gefährd', 'risiko', 'bedroht', 'verspät', 'kritische aufträge'], [1, 'auftrag', 'aufträge', 'sendung', 'bestellung'], [1, 'störung']] },
  { id: 'personal', groups: [[3, 'personal', 'mitarbeiter', 'mitarbeitende', 'besetzung', 'verstärkung', 'springer', 'umsetzen', 'kollegen'], [1, 'zusätzlich', 'einsetzen', 'einsatz', '=wo', '=mehr']] },
  { id: 'haeufigkeit', groups: [[3, 'häufig', '=oft', 'öfter', 'wiederhol', 'immer wieder', 'statistik', 'am meisten'], [2, 'störung', 'ausfall', 'ausfälle', 'fehler', 'defekt'], [1, 'treten', 'welche']] },
  { id: 'prognose', need: ['prognose', 'vorhersage', 'forecast', 'entwickel', 'entwicklung', 'voraussicht', 'erwarten', 'nächsten', 'kommenden', 'zwei stunden', '2 stunden', '2 h'], groups: [[3, 'prognose', 'vorhersage', 'forecast', 'entwickel', 'entwicklung', 'voraussicht', 'erwarten'], [2, 'nächsten', 'kommenden', 'zwei stunden', '2 stunden', '2 h', 'in zwei', 'später'], [1, 'auslastung', 'stunden']] },
  { id: 'stoerungen', need: ['störung', 'alarm', 'meldung', 'ausfall'], groups: [[2, 'störung', 'alarm', 'meldung', 'ausfall'], [2, 'aktiv', 'offen', 'aktuell', 'laufend', 'gerade', 'welche störungen', 'liste']] },
  { id: 'retouren', groups: [[4, 'retoure', 'rücksendung', 'rückläufer', 'wiederverkauf']] },
  { id: 'versand', groups: [[3, 'versand', 'cut-off', 'cutoff', '=tour', '=touren', 'filialtour', 'abholung', 'warenausgang', 'verladung', 'paket'], [1, 'rückstand', 'pünktlich', 'erreich']] },
  { id: 'sla', groups: [[3, 'sla', 'termintreue', 'liefertreue', 'service level', 'servicegrad', 'pünktlichkeit', 'durchlaufzeit']] },
  { id: 'schichtbericht', groups: [[3, 'schichtbericht', 'bericht', 'report', 'übergabe', 'zusammenfass', 'protokoll']] },
  { id: 'verfuegbarkeit', groups: [[3, 'verfügbarkeit', 'mttr', 'mtbf', 'stillstand']] },
  { id: 'empfehlung', groups: [[3, 'empfehl', 'maßnahme', 'massnahme', 'was tun', 'was soll', 'was jetzt', 'handlungs', 'priorisier', 'nächster schritt']] },
  { id: 'lage', groups: [[3, 'lagebild', '=lage', 'überblick', 'übersicht', 'gesamtstatus', 'wie läuft es', 'wie sieht es aus', '=status']] },
  { id: 'anomalien', groups: [[3, 'anomalie', 'auffällig', 'ungewöhnlich', 'abweichung']] },
  { id: 'trend', groups: [[3, 'trend', 'tendenz']] },
  { id: 'auftraege', groups: [[3, 'offene aufträge', 'auftragsbestand', 'auftragseingang', 'wie viele aufträge', 'auftragslage']] },
  { id: 'hilfe', groups: [[3, 'hilfe', 'help', 'was kannst', 'was kann', 'welche fragen', 'wer bist', 'beispiel', 'wie funktionierst']] },
];

/** Bewertet alle Absichten; ein genannter Bereich zählt als eigene, schwächere Absicht. */
export function detectIntent(question: string): { intent: IntentId | 'unbekannt'; zone: ZoneId | null; score: number } {
  const q = normalize(question);
  const zone = detectZone(question);
  let best: { intent: IntentId | 'unbekannt'; score: number } = { intent: 'unbekannt', score: 0 };
  for (const def of INTENTS) {
    if (def.need && !def.need.some((t) => matches(q, t))) continue;
    const score = def.groups.reduce((a, [w, ...terms]) => a + (terms.some((t) => matches(q, t)) ? w : 0), 0);
    if (score > best.score) best = { intent: def.id, score };
  }
  // Ein Bereichsname ohne klares Thema („Wie läuft die Kommissionierung?“) führt zum Bereichsstatus.
  if (zone && (best.score < 3 || best.intent === 'lage')) return { intent: 'bereich', zone, score: 2.5 };
  if (best.score < 2) return { intent: 'unbekannt', zone, score: best.score };
  return { ...best, zone };
}

/* ---------------------------------------------------------------- */
/* Antwortbausteine                                                  */
/* ---------------------------------------------------------------- */

type Draft = Omit<AssistantAnswer, 'intent'>;
type Action = NonNullable<AssistantAnswer['actions']>[number];

const fluid = (sim: SimState, zone: ZoneId): number => {
  const q = sim.zones[zone].queue;
  return q.inbound + q.online + q.store + q.returns + q.transfer;
};
const zoneUnit = (zone: ZoneId): string => ZONE_BY_ID[zone].unit.replace('/h', '');
const waitMin = (sim: SimState, zone: ZoneId): number => {
  const z = sim.zones[zone];
  return z.throughput > 1 ? (z.backlog / z.throughput) * 60 : 0;
};
const act = (action: NonNullable<RecommendationAction>): Action => ({ label: actionLabel(action), action });
const direction = (from: number, to: number, tolerance: number): string =>
  Math.abs(to - from) < tolerance ? 'bleibt etwa gleich' : to > from ? 'steigt' : 'sinkt';

function answerDurchsatz(sim: SimState): Draft {
  const g = throughputGapCauses(sim);
  const pva = planVsActual(sim);
  const actions: Action[] = [];
  const inc = g.causes.find((c) => c.incidentId && c.kind === 'incident');
  if (inc?.incidentId) actions.push(act({ kind: 'openIncident', incidentId: inc.incidentId }));
  const limit = g.causes.find((c) => c.zone && c.effective);
  if (limit?.zone) actions.push(act({ kind: 'openZone', zone: limit.zone }));
  return {
    text: `${g.text} Über den Tag liegt die Leistung bei ${fmtInt(pva.cumActual)} von ${fmtInt(pva.cumPlan)} geplanten Aufträgen (${fmtSigned(pva.cumDeviationPct)} %).`,
    bullets: g.causes.slice(0, 5).map((c) => `${c.title}: ${c.text}`),
    evidence: [...g.evidence, { label: 'Tag kumuliert Ist / Plan', value: `${fmtInt(pva.cumActual)} / ${fmtInt(pva.cumPlan)} Aufträge` }],
    actions,
  };
}

function answerEngpass(sim: SimState): Draft {
  const b = currentBottleneck(sim);
  const actions: Action[] = [];
  if (b.incident) actions.push(act({ kind: 'openIncident', incidentId: b.incident.id }));
  actions.push(act({ kind: 'openAsset', assetId: b.assetId }));
  const text = b.constrained && b.incident
    ? `Den größten Engpass verursacht aktuell ${b.assetName} im Bereich ${b.name}. ${b.incident.planned ? 'Wartung' : 'Störung'} ${b.incident.id} („${b.incident.title}“) nimmt dem Bereich ${fmtShare(b.incident.impact)} Kapazität; `
      + `${b.name} läuft mit ${fmtShare(b.utilization)} Auslastung, ${fmtInt(b.backlog)} ${b.unit} Rückstau und ${fmt1(b.waitMin)} min Wartezeit.`
    : b.text;
  return {
    text,
    bullets: b.ranking.map((r, i) => `${i + 1}. ${r.name}: ${fmt1(r.waitMin)} min Wartezeit, ${fmtShare(r.utilization)} Auslastung`),
    evidence: b.evidence,
    actions,
  };
}

function answerGefaehrdet(sim: SimState): Draft {
  const r = atRiskOrders(sim);
  const bullets: string[] = [];
  for (const row of r.byIncident.slice(0, 3)) {
    bullets.push(`${row.incident.id} · ${row.incident.assetName}: ${fmtInt(row.affectedOrders)} Aufträge betroffen (${ZONE_BY_ID[row.incident.zone].name}, Kapazität −${fmtShare(row.incident.impact)})`);
  }
  for (const t of r.tours.slice(0, 3)) {
    bullets.push(`${t.name}, Cut-off ${formatDayMinute(t.cutoffMin)} Uhr: voraussichtlich ${fmtInt(t.gap)} von ${fmtInt(t.remaining)} offenen Aufträgen zu spät`);
  }
  for (const o of r.sampleCritical.slice(0, 3)) {
    bullets.push(`Auftrag ${o.id} (${o.priority}, ${o.lines} Positionen): ${o.stage}, Restdauer ${fmtDuration(o.etaMin)} bei ${fmtDuration(Math.max(0, o.dueMin))} bis Cut-off`);
  }
  const actions: Action[] = [];
  if (r.byIncident[0]) actions.push(act({ kind: 'openIncident', incidentId: r.byIncident[0].incident.id }));
  if (r.tours.length) actions.push(act({ kind: 'openZone', zone: 'shipping' }));
  return { text: r.text, bullets, evidence: r.evidence, actions };
}

function answerPersonal(sim: SimState): Draft {
  const s = staffingAdvice(sim);
  const actions: Action[] = [];
  if (s.proposal) actions.push(act({ kind: 'moveStaff', from: s.proposal.from.zone, to: s.proposal.to.zone }));
  actions.push(act({ kind: 'openZone', zone: s.needs[0].zone }));
  return {
    text: s.text,
    bullets: s.needs.slice(0, 3).map((n) => `${n.name}: ${fmtShare(n.utilization)} Auslastung, ${n.staffActual} von ${n.staffPlan} Mitarbeitenden, +${fmtInt(n.gainPerPerson)} ${n.unit} je zusätzlicher Person`),
    evidence: s.evidence,
    actions,
  };
}

function answerHaeufigkeit(sim: SimState): Draft {
  const f = incidentFrequency(sim);
  const list = (rows: typeof f.byAsset) => rows.slice(0, 3).map((r) => `${r.label} ${r.count}× (Ø ${fmtDuration(r.meanDurationMin)})`).join(', ');
  const actions: Action[] = [];
  if (f.byAsset[0] && ASSET_BY_ID[f.byAsset[0].key]) actions.push(act({ kind: 'openAsset', assetId: f.byAsset[0].key }));
  return {
    text: f.text,
    bullets: f.total ? [
      `Nach Art: ${list(f.byKind)}`,
      `Nach Anlage: ${list(f.byAsset)}`,
      `Nach Bereich: ${list(f.byZone)}`,
      `Nach System: ${list(f.bySystem)}`,
      `Mittlere Dauer aller Störungen: ${fmtDuration(f.meanDurationMin)}; MTBF ${fmt1(sim.kpis.mtbfH)} h je Anlage`,
    ] : [],
    evidence: f.evidence,
    actions,
  };
}

function answerPrognose(sim: SimState, zone: ZoneId | null): Draft {
  const fc = bottleneckForecast(sim);
  const u = fc.overall.utilization;
  const end = fc.end;
  const focus = zone ? fc.zones.find((z) => z.zone === zone) : undefined;
  const lastTime = fc.times[fc.times.length - 1];
  const line = (z: (typeof fc.zones)[number]) => {
    const middle = z.saturatedUntil === null
      ? `Maximum ${fmtPct(z.peakUtilization, 0)} um ${fmtTime(z.peakUtilizationAt)} Uhr`
      : z.saturatedUntil >= lastTime ? 'durchgehend über 95 %' : `über 95 % bis ${fmtTime(z.saturatedUntil)} Uhr`;
    return `${z.name}: jetzt ${fmtPct(z.utilization[0], 0)}, ${middle}, in zwei Stunden ${fmtPct(z.utilization[z.utilization.length - 1], 0)}`;
  };
  const overall = `Die mittlere Auslastung aller Bereiche ${direction(u[0], end.utilization, 1.5)} in den nächsten zwei Stunden von ${fmtPct(u[0], 0)} auf ${fmtPct(end.utilization, 0)}. `
    + `Der Durchsatz liegt dann bei ${fmtInt(end.throughput)} Aufträgen/h (Plan ${fmtInt(end.plan)}), offen sind ${fmtInt(end.openOrders)} Aufträge.`;
  const text = focus
    ? `${focus.name}: Die Auslastung ${direction(focus.utilization[0], focus.utilization[focus.utilization.length - 1], 1.5)} von ${fmtPct(focus.utilization[0], 0)} auf ${fmtPct(focus.utilization[focus.utilization.length - 1], 0)} in zwei Stunden, `
      + `das Maximum liegt bei ${fmtPct(focus.peakUtilization, 0)} um ${fmtTime(focus.peakUtilizationAt)} Uhr mit bis zu ${fmtInt(focus.peakBacklog)} ${focus.unit} Rückstau. ${fc.text}`
    : `${overall} ${fc.text}`;
  return {
    text,
    bullets: [...fc.zones.slice(0, 4).map(line), ...(focus ? [overall] : [])],
    evidence: focus ? [{ label: `${focus.name} Auslastung`, value: `${fmtPct(focus.utilization[0], 0)} → ${fmtPct(focus.utilization[focus.utilization.length - 1], 0)}, max. ${fmtPct(focus.peakUtilization, 0)}` }, ...fc.evidence] : fc.evidence,
    actions: [act({ kind: 'openZone', zone: (focus ?? fc.worst).zone })],
  };
}

function answerStoerungen(sim: SimState, zone: ZoneId | null): Draft {
  const all = activeIncidents(sim);
  const list = zone ? all.filter((i) => i.zone === zone) : all;
  const where = zone ? ` im Bereich ${ZONE_BY_ID[zone].name}` : '';
  const faults = list.filter((i) => !i.planned);
  const text = list.length
    ? `Aktuell ${list.length === 1 ? 'ist' : 'sind'}${where} ${list.length} ${list.length === 1 ? 'Meldung' : 'Meldungen'} aktiv: ${faults.length} ungeplante ${faults.length === 1 ? 'Störung' : 'Störungen'} und ${list.length - faults.length} geplante ${list.length - faults.length === 1 ? 'Wartung' : 'Wartungen'}. Zusammen sind rund ${fmtInt(list.reduce((a, i) => a + i.affectedOrders, 0))} Aufträge betroffen.`
    : `Aktuell ist${where} keine Störung aktiv.`;
  return {
    text,
    bullets: list.slice(0, 5).map((i) => `${i.id} · ${i.assetName}: ${i.title} (${i.planned ? 'Wartung' : PRIORITY_LABEL[i.priority]}, ${INCIDENT_STATUS_LABEL[i.status]}), Kapazität ${ZONE_BY_ID[i.zone].name} −${fmtShare(i.impact)}, voraussichtlich behoben ${fmtTime(i.eta)} Uhr`),
    evidence: [
      { label: 'Aktive Meldungen', value: `${list.length}${where}` },
      { label: 'Betroffene Aufträge', value: fmtInt(list.reduce((a, i) => a + i.affectedOrders, 0)) },
      { label: 'Anlagenverfügbarkeit', value: fmtPct(sim.kpis.availability) },
      { label: 'MTTR / MTBF', value: `${fmtDuration(sim.kpis.mttrMin)} / ${fmt1(sim.kpis.mtbfH)} h` },
    ],
    actions: list.slice(0, 2).map((i) => act({ kind: 'openIncident', incidentId: i.id })),
  };
}

function answerVersand(sim: SimState): Draft {
  const tours = tourViews(sim).filter((t) => !t.departed);
  const next = tours[0];
  const risky = tours.filter((t) => t.gap >= 0.5);
  const z = sim.zones.shipping;
  const text = `Der Versand läuft mit ${fmtShare(z.utilization)} Auslastung (${STATUS_LABEL[z.status]}), der Versandrückstand beträgt ${fmtInt(sim.shipBacklog)} Aufträge, versandbereit sind ${fmtInt(readyParcels(sim))} Pakete. `
    + (next ? `Nächster Cut-off: ${next.name} um ${formatDayMinute(next.cutoffMin)} Uhr (in ${fmtDuration(next.minutesLeft)}), ${fmtInt(next.staged)} von ${fmtInt(next.planned)} Aufträgen bereitgestellt. ` : '')
    + (risky.length ? `Gefährdet: ${risky.map((t) => `${t.name} mit voraussichtlich ${fmtInt(t.gap)} Aufträgen zu spät`).join(', ')}.` : 'Alle offenen Touren erreichen nach aktueller Leistung ihren Cut-off.');
  return {
    text,
    bullets: tours.slice(0, 4).map((t) => `${t.name} (${t.carrier}, Tor ${t.gate}), Cut-off ${formatDayMinute(t.cutoffMin)} Uhr: ${fmtInt(t.staged)} von ${fmtInt(t.planned)} Aufträgen, ${t.gap >= 0.5 ? `Lücke ${fmtInt(t.gap)}` : 'im Plan'}`),
    evidence: [
      { label: 'Auslastung Versand', value: fmtShare(z.utilization) },
      { label: 'Versandrückstand', value: `${fmtInt(sim.shipBacklog)} Aufträge` },
      { label: 'Versandleistung Online / Filiale', value: `${fmtInt(sim.shipRate.online)} / ${fmtInt(sim.shipRate.store)} Aufträge/h` },
      { label: 'Gefährdete Touren', value: risky.length ? `${risky.length} (${fmtInt(risky.reduce((a, t) => a + t.gap, 0))} Aufträge)` : 'keine' },
      ...(next ? [{ label: `${next.name} bereitgestellt`, value: `${fmtInt(next.staged)} von ${fmtInt(next.planned)} Aufträgen` }] : []),
    ],
    actions: [act({ kind: 'openZone', zone: 'shipping' })],
  };
}

function answerRetouren(sim: SimState): Draft {
  const r = sim.returns;
  const z = sim.zones.returns;
  return {
    text: `Heute sind ${fmtInt(r.receivedToday)} Retouren eingegangen, ${fmtInt(r.processedToday)} davon sind bearbeitet. Die Bearbeitungszeit liegt bei ${fmt1(r.processingH)} h, `
      + `${fmtPct(r.resaleRate)} gehen als A-Ware zurück in den Verkauf, ${fmtPct(r.blocked)} ins Sperrlager. Der Bereich läuft mit ${fmtShare(z.utilization)} Auslastung, ${fmtInt(z.backlog)} Retouren warten vor der Prüfung.`,
    bullets: [
      `Wiedereinlagerung dauert im Mittel ${fmtDuration(r.restockMin)} bis zur Wiederverfügbarkeit`,
      `B-Ware ${fmtPct(r.gradeB)}, Sperrlager ${fmtPct(r.blocked)}`,
      `${fmtPct(r.reorderMatch)} der Retouren treffen auf offene Nachfrage`,
    ],
    evidence: [
      { label: 'Eingegangen / bearbeitet heute', value: `${fmtInt(r.receivedToday)} / ${fmtInt(r.processedToday)} Retouren` },
      { label: 'Bearbeitungszeit', value: `${fmt1(r.processingH)} h` },
      { label: 'Wiederverkaufsquote', value: fmtPct(r.resaleRate) },
      { label: 'Auslastung Retouren', value: fmtShare(z.utilization) },
      { label: 'Besetzung', value: `${z.staffActual} von ${z.staffPlan} Mitarbeitenden` },
    ],
    actions: [act({ kind: 'openZone', zone: 'returns' })],
  };
}

function answerSla(sim: SimState): Draft {
  const k = sim.kpis;
  const t = trends(sim).find((x) => x.key === 'sla');
  const risk = atRiskOrders(sim);
  const before = sim.history[Math.max(0, sim.history.length - 61)]?.sla ?? k.sla;
  return {
    text: `Die SLA-Erfüllung liegt bei ${fmtPct(k.sla)}, vor 60 Minuten waren es ${fmtPct(before)} – Tendenz ${t?.direction ?? 'stabil'}${t && t.direction !== 'stabil' ? ` (${fmtSigned(t.perHour)} Punkte je Stunde)` : ''}. `
      + `Die Durchlaufzeit beträgt ${fmtDuration(k.leadTimeMin)}. ${risk.tours.length ? `${risk.tours.length === 1 ? 'Eine Tour ist' : `${risk.tours.length} Touren sind`} gefährdet (${fmtInt(risk.tourGap)} Aufträge), das drückt die SLA weiter.` : 'Kein Cut-off ist aktuell gefährdet.'}`,
    bullets: risk.byIncident.slice(0, 3).map((r) => `${r.incident.id} · ${r.incident.assetName}: ${fmtInt(r.affectedOrders)} Aufträge betroffen`),
    evidence: [
      { label: 'SLA-Erfüllung', value: fmtPct(k.sla, 2) },
      { label: 'Vor 60 Minuten', value: fmtPct(before, 2) },
      { label: 'Durchlaufzeit', value: fmtDuration(k.leadTimeMin) },
      { label: 'Gefährdete Touren', value: risk.tours.length ? `${risk.tours.length} (${fmtInt(risk.tourGap)} Aufträge)` : 'keine' },
      { label: 'Auf die nächste Tour übertragen', value: `${fmtInt(sim.shipCarry.online + sim.shipCarry.store)} Aufträge` },
    ],
  };
}

function answerSchichtbericht(sim: SimState): Draft {
  const rep = shiftReport(sim);
  const pick = (heading: string) => rep.sections.find((s) => s.heading === heading);
  const m = rep.summary;
  return {
    text: `${rep.title}, ${rep.subtitle}: ${fmtInt(m.actual)} erledigte Aufträge bei ${fmtInt(m.plan)} im Plan (${fmtSigned(m.deviationPct)} %), `
      + `${m.faults === 1 ? 'eine ungeplante Störung' : `${m.faults} ungeplante Störungen`}, davon ${m.openFaults} noch offen, und ${m.handover === 1 ? 'ein offener Punkt' : `${m.handover} offene Punkte`} für die Übergabe. `
      + 'Den vollständigen Bericht erzeugt die Schaltfläche „Schichtbericht erzeugen“ im Feld Schichtbericht; dort lässt er sich als Text kopieren.',
    bullets: (pick('Offene Punkte für die Übergabe')?.bullets ?? []).slice(0, 6),
    evidence: [...(pick('Leistung')?.rows.slice(0, 4) ?? []), ...(pick('Störungen der Schicht')?.rows.slice(0, 3) ?? []), ...(pick('Service und Verfügbarkeit')?.rows.slice(0, 2) ?? [])],
  };
}

function answerVerfuegbarkeit(sim: SimState): Draft {
  const k = sim.kpis;
  const rows = systemStatus(sim).sort((a, b) => a.availability - b.availability);
  const worst = rows[0];
  return {
    text: `Die Anlagenverfügbarkeit liegt bei ${fmtPct(k.availability)}. Im Mittel dauert eine Störung ${fmtDuration(k.mttrMin)} (MTTR), zwischen zwei Störungen einer Anlage liegen ${fmt1(k.mtbfH)} h (MTBF). `
      + `Schwächstes System ist ${worst.label} mit ${fmtPct(worst.availability)} Verfügbarkeit.`,
    bullets: rows.map((r) => `${r.label}: ${fmtPct(r.availability)} verfügbar, ${fmtShare(r.utilization)} ausgelastet, ${r.faults} von ${r.equipment} Anlagen mit Meldung`),
    evidence: [
      { label: 'Anlagenverfügbarkeit', value: fmtPct(k.availability, 2) },
      { label: 'MTTR', value: fmtDuration(k.mttrMin) },
      { label: 'MTBF', value: `${fmt1(k.mtbfH)} h` },
      { label: `Schwächstes System`, value: `${worst.label}, ${fmtPct(worst.availability)}` },
    ],
  };
}

function answerEmpfehlung(sim: SimState): Draft {
  const recs = recommendations(sim);
  return {
    text: `Aus der aktuellen Lage ergeben sich ${recs.length} ${recs.length === 1 ? 'Handlungsempfehlung' : 'Handlungsempfehlungen'}. Wichtigste: ${recs[0].title}. ${recs[0].reason}`,
    bullets: recs.map((r) => `${r.priority[0].toUpperCase()}${r.priority.slice(1)}: ${r.title}`),
    evidence: recs[0].evidence,
    actions: recs.slice(0, 3).flatMap((r) => (r.action ? [act(r.action)] : [])),
  };
}

/** Lagebild in einem Satz – auch Grundlage der Begrüßung. */
export function situationSentence(sim: SimState): string {
  const k = sim.kpis;
  const gapPct = k.planThroughput > 0 ? ((k.throughput - k.planThroughput) / k.planThroughput) * 100 : 0;
  const faults = activeIncidents(sim).filter((i) => !i.planned).length;
  const b = currentBottleneck(sim);
  return `Der Durchsatz liegt bei ${fmtInt(k.throughput)} Aufträgen/h (${fmtSigned(gapPct)} % zum Plan), die SLA-Erfüllung bei ${fmtPct(k.sla)}, `
    + `${faults === 0 ? 'keine ungeplante Störung ist aktiv' : faults === 1 ? 'eine ungeplante Störung ist aktiv' : `${faults} ungeplante Störungen sind aktiv`}`
    + `${b.constrained ? ` und der größte Engpass ist ${b.name} mit ${fmtShare(b.utilization)} Auslastung` : ' und kein Bereich läuft an der Kapazitätsgrenze'}.`;
}

const situationEvidence = (sim: SimState): Evidence[] => {
  const k = sim.kpis;
  const staff = staffTotals(sim);
  return [
    { label: 'Durchsatz Ist / Plan', value: `${fmtInt(k.throughput)} / ${fmtInt(k.planThroughput)} Aufträge/h` },
    { label: 'SLA-Erfüllung', value: fmtPct(k.sla) },
    { label: 'Anlagenverfügbarkeit', value: fmtPct(k.availability) },
    { label: 'Offene Aufträge', value: fmtInt(k.openOrders) },
    { label: 'Aktive Störungen', value: fmtInt(activeIncidents(sim).filter((i) => !i.planned).length) },
    { label: 'Besetzung Ist / Plan', value: `${staff.actual} / ${staff.plan} Mitarbeitende` },
  ];
};

function answerLage(sim: SimState): Draft {
  const recs = recommendations(sim);
  return {
    text: `Lagebild: ${situationSentence(sim)}`,
    bullets: [
      `Offene Aufträge: ${fmtInt(sim.kpis.openOrders)}, Versandrückstand ${fmtInt(sim.shipBacklog)} Aufträge`,
      `Verfügbarkeit ${fmtPct(sim.kpis.availability)}, Durchlaufzeit ${fmtDuration(sim.kpis.leadTimeMin)}`,
      ...recs.slice(0, 2).map((r) => `Empfehlung (${r.priority}): ${r.title}`),
    ],
    evidence: situationEvidence(sim),
    actions: recs.slice(0, 1).flatMap((r) => (r.action ? [act(r.action)] : [])),
  };
}

function answerAnomalien(sim: SimState): Draft {
  const list = detectAnomalies(sim);
  if (!list.length) {
    return {
      text: 'In den letzten 60 Minuten gibt es keine Auffälligkeiten: Auslastung, Rückstau und Durchsatz aller Bereiche liegen innerhalb ihrer üblichen Schwankung.',
      evidence: [{ label: 'Geprüft', value: `${ZONE_IDS.length} Bereiche × 3 Kennzahlen, Schwelle 2,5 σ` }, ...situationEvidence(sim).slice(0, 3)],
    };
  }
  const first = list[0];
  return {
    text: `Es gibt ${list.length} ${list.length === 1 ? 'Auffälligkeit' : 'Auffälligkeiten'}, davon ${list.filter((a) => a.severity === 'critical').length} kritisch. Stärkste: ${first.title} seit ${fmtTime(first.since)} Uhr – ${first.text}`,
    bullets: list.slice(0, 5).map((a) => `${a.title} (seit ${fmtTime(a.since)} Uhr)`),
    evidence: first.evidence,
    actions: first.zone ? [act({ kind: 'openZone', zone: first.zone })] : [],
  };
}

function answerTrend(sim: SimState): Draft {
  const list = trends(sim);
  const moving = list.filter((t) => t.direction !== 'stabil');
  const fmtT = (v: number, digits: 0 | 1) => (digits === 0 ? fmtInt(v) : fmt1(v));
  return {
    text: moving.length
      ? `In den letzten 60 Minuten bewegen sich ${moving.map((t) => `${t.label} (${t.direction}, ${fmtSigned(t.perHour, t.digits)} ${t.unit === '%' ? 'Punkte' : t.unit} je Stunde)`).join(', ')}. Die übrigen Kennzahlen sind stabil.`
      : 'In den letzten 60 Minuten sind Durchsatz, SLA, Verfügbarkeit, offene Aufträge und Versandrückstand stabil.',
    bullets: list.map((t) => `${t.label}: ${fmtT(t.current, t.digits)} ${t.unit}, ${t.direction}`),
    evidence: list.map((t) => ({ label: t.label, value: `${fmtT(t.current, t.digits)} ${t.unit}, ${fmtSigned(t.perHour, t.digits)} je Stunde` })),
  };
}

function answerAuftraege(sim: SimState): Draft {
  const k = sim.kpis;
  const risk = atRiskOrders(sim);
  const inHall = k.openOrders - sim.pool.online - sim.pool.store;
  return {
    text: `Heute sind ${fmtInt(k.ordersToday)} Aufträge eingegangen. Offen sind ${fmtInt(k.openOrders)} Aufträge, davon ${fmtInt(inHall)} in Bearbeitung in der Halle und ${fmtInt(sim.pool.online + sim.pool.store)} noch nicht freigegeben. `
      + `Die Durchlaufzeit liegt bei ${fmtDuration(k.leadTimeMin)}; hochgerechnet sind rund ${fmtInt(risk.estimateCritical)} Aufträge kritisch.`,
    bullets: [
      `Online: ${fmtInt(sim.pool.online)} im Vorrat, Versandleistung ${fmtInt(sim.shipRate.online)} Aufträge/h`,
      `Filiale: ${fmtInt(sim.pool.store)} im Vorrat, Versandleistung ${fmtInt(sim.shipRate.store)} Aufträge/h`,
    ],
    evidence: [
      { label: 'Auftragseingang heute', value: `${fmtInt(k.ordersToday)} Aufträge` },
      { label: 'Offene Aufträge', value: fmtInt(k.openOrders) },
      { label: 'Durchlaufzeit', value: fmtDuration(k.leadTimeMin) },
      { label: 'Kritisch in der Stichprobe', value: `${risk.sampleCritical.length} von ${risk.sampleSize}` },
    ],
  };
}

function answerBereich(sim: SimState, zone: ZoneId): Draft {
  const def = ZONE_BY_ID[zone];
  const z = sim.zones[zone];
  const unit = zoneUnit(zone);
  const incs = activeIncidents(sim).filter((i) => i.zone === zone);
  const hist = sim.history.slice(-60).map((h) => h.zones[zone].u * 100);
  const perHour = regressionSlope(hist) * 60;
  const tendency = Math.abs(perHour) < 2 ? 'stabil' : perHour > 0 ? 'steigend' : 'fallend';
  const queued = fluid(sim, zone);
  const actions: Action[] = [act({ kind: 'openZone', zone })];
  if (incs[0]) actions.push(act({ kind: 'openIncident', incidentId: incs[0].id }));
  return {
    text: `${def.name}: Status ${STATUS_LABEL[z.status]}, ${fmtShare(z.utilization)} Auslastung (Tendenz ${tendency}), Durchsatz ${fmtInt(z.throughput * def.unitFactor)} ${def.unit} `
      + `bei ${fmtInt(z.effCapacity * def.unitFactor)} ${def.unit} wirksamer Kapazität. Rückstau ${fmtInt(z.backlog * def.unitFactor)} ${unit} (${fmt1(waitMin(sim, zone))} min Wartezeit), `
      + `besetzt mit ${z.staffActual} von ${z.staffPlan} Mitarbeitenden. ${incs.length ? `${incs.length === 1 ? 'Eine Meldung ist' : `${incs.length} Meldungen sind`} aktiv.` : 'Keine aktive Störung.'}`,
    bullets: [
      ...incs.map((i) => `${i.id} · ${i.assetName}: ${i.title}, Kapazität −${fmtShare(i.impact)}, voraussichtlich behoben ${fmtTime(i.eta)} Uhr`),
      queued > def.capacity * 0.01 ? `Der Zulauf übersteigt die Kapazität: ${fmtInt(queued * def.unitFactor)} ${unit} stauen sich vor dem Bereich` : `Reserve bis zur Kapazitätsgrenze: ${fmtShare(Math.max(0, 1 - z.utilization))}`,
    ],
    evidence: [
      { label: 'Status', value: STATUS_LABEL[z.status] },
      { label: 'Auslastung', value: `${fmtShare(z.utilization)} (${fmtSigned(perHour)} Punkte je Stunde)` },
      { label: 'Durchsatz / wirksame Kapazität', value: `${fmtInt(z.throughput * def.unitFactor)} / ${fmtInt(z.effCapacity * def.unitFactor)} ${def.unit}` },
      { label: 'Rückstau', value: `${fmtInt(z.backlog * def.unitFactor)} ${unit}` },
      { label: 'Besetzung', value: `${z.staffActual} von ${z.staffPlan} Mitarbeitenden` },
    ],
    actions,
  };
}

const CAPABILITIES = [
  'Durchsatz gegen Plan und Ursachen einer Lücke',
  'Aktueller Engpass und verursachende Anlage',
  'Gefährdete Aufträge und Cut-offs',
  'Personaleinsatz und Umsetzungsvorschläge',
  'Störungen: aktiv, Häufigkeit, Verfügbarkeit',
  'Prognose der Auslastung für zwei Stunden',
  'Status einzelner Bereiche, Versand, Retouren, SLA, Schichtbericht',
];

function answerHilfe(sim: SimState, unknown: boolean): Draft {
  return {
    text: (unknown ? 'Diese Frage kann ich nicht sicher zuordnen. ' : '')
      + 'Ich bin ein regelbasierter Assistent: Ich erkenne Schlüsselwörter in der Frage und antworte mit Auswertungen des aktuellen Leitstandzustands (Demo-Daten). '
      + 'Freie Sprache verstehe ich nicht wie ein KI-Modell. Zu diesen Themen kann ich Auskunft geben:',
    bullets: [...CAPABILITIES, `Beispiel: „${SUGGESTED_QUESTIONS[1]}“`, `Beispiel: „${SUGGESTED_QUESTIONS[3]}“`],
    evidence: situationEvidence(sim).slice(0, 3),
  };
}

/* ---------------------------------------------------------------- */
/* Regelbasierter Provider                                           */
/* ---------------------------------------------------------------- */

/** Beantwortet eine Frage synchron aus den Analysefunktionen. */
export function answerQuestion(question: string, sim: SimState): AssistantAnswer {
  const { intent, zone } = detectIntent(question);
  let draft: Draft;
  switch (intent) {
    case 'durchsatz': draft = answerDurchsatz(sim); break;
    case 'engpass': draft = answerEngpass(sim); break;
    case 'gefaehrdet': draft = answerGefaehrdet(sim); break;
    case 'personal': draft = answerPersonal(sim); break;
    case 'haeufigkeit': draft = answerHaeufigkeit(sim); break;
    case 'prognose': draft = answerPrognose(sim, zone); break;
    case 'stoerungen': draft = answerStoerungen(sim, zone); break;
    case 'versand': draft = answerVersand(sim); break;
    case 'retouren': draft = answerRetouren(sim); break;
    case 'sla': draft = answerSla(sim); break;
    case 'schichtbericht': draft = answerSchichtbericht(sim); break;
    case 'verfuegbarkeit': draft = answerVerfuegbarkeit(sim); break;
    case 'empfehlung': draft = answerEmpfehlung(sim); break;
    case 'lage': draft = answerLage(sim); break;
    case 'anomalien': draft = answerAnomalien(sim); break;
    case 'trend': draft = answerTrend(sim); break;
    case 'auftraege': draft = answerAuftraege(sim); break;
    case 'bereich': draft = zone ? answerBereich(sim, zone) : answerHilfe(sim, true); break;
    case 'hilfe': draft = answerHilfe(sim, false); break;
    default: draft = answerHilfe(sim, true);
  }
  return {
    ...draft,
    bullets: draft.bullets?.length ? draft.bullets : undefined,
    actions: draft.actions?.length ? draft.actions : undefined,
    evidence: [...draft.evidence, { label: 'Datenstand', value: `${fmtTime(sim.now)} Uhr · Demo-Simulation` }],
    intent,
  };
}

/** Begrüßung beim ersten Öffnen: Lagebild in einem Satz. */
export function greeting(sim: SimState): AssistantAnswer {
  return {
    text: `Guten Tag. ${situationSentence(sim)} Fragen Sie nach Durchsatz, Engpässen, Störungen, Personal oder der Prognose.`,
    evidence: [...situationEvidence(sim), { label: 'Datenstand', value: `${fmtTime(sim.now)} Uhr · Demo-Simulation` }],
    intent: 'begruessung',
  };
}

export class RuleBasedProvider implements AssistantProvider {
  readonly id = 'rules';
  readonly label = 'Regelbasierter Assistent';

  ask(question: string, sim: SimState): Promise<AssistantAnswer> {
    return Promise.resolve(answerQuestion(question, sim));
  }
}

/* ---------------------------------------------------------------- */
/* Remote-Provider (vorbereitete Schnittstelle für ein KI-Modell)    */
/* ---------------------------------------------------------------- */

/** Kompaktes, serialisierbares Lagebild, das zusammen mit der Frage an ein KI-Modell geht. */
export interface AssistantContext {
  generatedAt: string;
  note: string;
  kpis: {
    throughput: number; planThroughput: number; sla: number; availability: number; openOrders: number; ordersToday: number;
    leadTimeMin: number; shipBacklog: number; mttrMin: number; mtbfH: number;
  };
  zones: { id: ZoneId; name: string; status: string; utilizationPct: number; throughput: number; capacity: number; unit: string; backlog: number; waitMin: number; staffActual: number; staffPlan: number }[];
  incidents: { id: string; asset: string; zone: string; title: string; priority: string; status: string; planned: boolean; impactPct: number; affectedOrders: number; etaMin: number }[];
  tours: { id: string; name: string; channel: string; cutoff: string; minutesLeft: number; planned: number; staged: number; gap: number; risk: string }[];
  bottleneck: { zone: string; asset: string; utilizationPct: number; waitMin: number; incidentId: string | null };
  forecast: { horizonMin: number; worstZone: string; peakUtilizationPct: number; peakAt: string; endThroughput: number; endOpenOrders: number };
  recommendations: { priority: string; title: string; reason: string; action: RecommendationAction }[];
}

const round = (v: number, digits = 0): number => Number(v.toFixed(digits));

export function buildContext(sim: SimState): AssistantContext {
  const k = sim.kpis;
  const fc = bottleneckForecast(sim);
  const b = currentBottleneck(sim);
  return {
    generatedAt: new Date(sim.now).toISOString(),
    note: DEMO_NOTE,
    kpis: {
      throughput: round(k.throughput), planThroughput: round(k.planThroughput), sla: round(k.sla, 2), availability: round(k.availability, 2),
      openOrders: round(k.openOrders), ordersToday: round(k.ordersToday), leadTimeMin: round(k.leadTimeMin), shipBacklog: round(sim.shipBacklog),
      mttrMin: round(k.mttrMin, 1), mtbfH: round(k.mtbfH, 1),
    },
    zones: ZONES.map((def) => {
      const z = sim.zones[def.id];
      return {
        id: def.id, name: def.name, status: STATUS_LABEL[z.status], utilizationPct: round(z.utilization * 100, 1),
        throughput: round(z.throughput * def.unitFactor), capacity: round(z.effCapacity * def.unitFactor), unit: def.unit,
        backlog: round(z.backlog * def.unitFactor), waitMin: round(waitMin(sim, def.id), 1), staffActual: z.staffActual, staffPlan: z.staffPlan,
      };
    }),
    incidents: activeIncidents(sim).map((i) => ({
      id: i.id, asset: i.assetName, zone: ZONE_BY_ID[i.zone].name, title: i.title, priority: PRIORITY_LABEL[i.priority], status: INCIDENT_STATUS_LABEL[i.status],
      planned: i.planned, impactPct: round(i.impact * 100), affectedOrders: i.affectedOrders, etaMin: round(Math.max(0, (i.eta - sim.now) / 60_000)),
    })),
    tours: tourViews(sim).filter((t) => !t.departed).map((t) => ({
      id: t.id, name: t.name, channel: t.channel, cutoff: formatDayMinute(t.cutoffMin), minutesLeft: round(t.minutesLeft), planned: t.planned,
      staged: round(t.staged), gap: round(t.gap), risk: t.risk,
    })),
    bottleneck: { zone: b.name, asset: b.assetName, utilizationPct: round(b.utilization * 100, 1), waitMin: round(b.waitMin, 1), incidentId: b.incident?.id ?? null },
    forecast: {
      horizonMin: fc.horizonMin, worstZone: fc.worst.name, peakUtilizationPct: round(fc.worst.peakUtilization, 1), peakAt: fmtTime(fc.peakAt),
      endThroughput: round(fc.end.throughput), endOpenOrders: round(fc.end.openOrders),
    },
    recommendations: recommendations(sim, fc).map((r) => ({ priority: r.priority, title: r.title, reason: r.reason, action: r.action })),
  };
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const isZone = (v: unknown): v is ZoneId => typeof v === 'string' && (ZONE_IDS as string[]).includes(v);

/** Lässt nur Aktionen durch, die der Leitstand kennt und deren Ziel existiert. */
function parseAction(v: unknown, sim: SimState): RecommendationAction {
  if (!isRecord(v)) return null;
  if (v.kind === 'moveStaff' && isZone(v.from) && isZone(v.to) && v.from !== v.to) return { kind: 'moveStaff', from: v.from, to: v.to };
  if (v.kind === 'openIncident' && typeof v.incidentId === 'string' && sim.incidents.some((i) => i.id === v.incidentId)) return { kind: 'openIncident', incidentId: v.incidentId };
  if (v.kind === 'openAsset' && typeof v.assetId === 'string' && ASSET_BY_ID[v.assetId]) return { kind: 'openAsset', assetId: v.assetId };
  if (v.kind === 'openZone' && isZone(v.zone)) return { kind: 'openZone', zone: v.zone };
  return null;
}

/** Prüft die Antwort des Dienstes gegen den Vertrag; null, wenn sie ihn nicht erfüllt. */
export function parseAnswer(json: unknown, sim: SimState): AssistantAnswer | null {
  if (!isRecord(json) || typeof json.text !== 'string' || !json.text.trim()) return null;
  const evidence: Evidence[] = Array.isArray(json.evidence)
    ? json.evidence.flatMap((e) => (isRecord(e) && typeof e.label === 'string' && typeof e.value === 'string' ? [{ label: e.label, value: e.value }] : []))
    : [];
  const bullets = Array.isArray(json.bullets) ? json.bullets.filter((b): b is string => typeof b === 'string') : [];
  const actions: Action[] = Array.isArray(json.actions)
    ? json.actions.flatMap((a) => {
      if (!isRecord(a) || typeof a.label !== 'string') return [];
      const action = parseAction(a.action, sim);
      return action ? [{ label: a.label, action }] : [];
    })
    : [];
  return {
    text: json.text.trim(), evidence, intent: typeof json.intent === 'string' ? json.intent : 'ki-modell',
    bullets: bullets.length ? bullets : undefined, actions: actions.length ? actions : undefined,
  };
}

export interface RemoteProviderOptions {
  /** URL des Dienstes, der die Frage an ein KI-Modell weiterreicht. */
  endpoint: string;
  /** Zusätzliche Header, z. B. Authorization. Schlüssel gehören auf den Server, nicht in den Browser. */
  headers?: Record<string, string>;
  /** Zeitlimit in Millisekunden (Standard 15 s). */
  timeoutMs?: number;
  /** Austauschbar für Tests. */
  fetchImpl?: typeof fetch;
}

/**
 * Vorbereitete Anbindung eines KI-Modells über einen eigenen Dienst.
 *
 * Vertrag:
 *   Anfrage  POST {endpoint}, Content-Type application/json
 *            Body { question: string, context: AssistantContext }
 *   Antwort  200, JSON im Format `AssistantAnswer`:
 *            { text: string, bullets?: string[], evidence: {label, value}[],
 *              actions?: { label, action: RecommendationAction }[], intent?: string }
 * Der Dienst soll ausschließlich aus `context` antworten und seine Zahlen in `evidence` belegen.
 * Unbekannte Aktionen werden verworfen. Bei Netzwerkfehler, Zeitüberschreitung, HTTP-Fehler oder
 * ungültiger Antwort antwortet der regelbasierte Provider; der Antworttext weist darauf hin.
 */
export class RemoteProvider implements AssistantProvider {
  readonly id = 'remote';
  readonly label = 'KI-Modell';
  private readonly fallback = new RuleBasedProvider();

  constructor(private readonly options: RemoteProviderOptions) {}

  async ask(question: string, sim: SimState): Promise<AssistantAnswer> {
    const { endpoint, headers, timeoutMs = 15_000 } = this.options;
    const doFetch = this.options.fetchImpl ?? globalThis.fetch;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      if (typeof doFetch !== 'function') throw new Error('fetch ist in dieser Umgebung nicht verfügbar');
      const res = await doFetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...headers },
        body: JSON.stringify({ question, context: buildContext(sim) }),
        signal: controller.signal,
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const answer = parseAnswer(await res.json(), sim);
      if (!answer) throw new Error('Antwort entspricht nicht dem erwarteten Format');
      return answer;
    } catch (err) {
      const reason = err instanceof Error ? (err.name === 'AbortError' ? 'Zeitüberschreitung' : err.message) : 'unbekannter Fehler';
      const local = await this.fallback.ask(question, sim);
      return {
        ...local,
        text: `Das KI-Modell ist nicht erreichbar (${reason}). Antwort des regelbasierten Assistenten: ${local.text}`,
        evidence: [...local.evidence, { label: 'Quelle', value: 'Regelbasierter Assistent (Rückfall)' }],
        intent: `${local.intent}:rueckfall`,
      };
    } finally {
      clearTimeout(timer);
    }
  }
}

/* ---------------------------------------------------------------- */
/* Lokales KI-Modell (OpenAI-kompatible Schnittstelle)               */
/* ---------------------------------------------------------------- */

export interface LocalModelConfig {
  /** Basisadresse des Modell-Servers, z. B. http://localhost:11434/v1 (Ollama) oder http://localhost:1234/v1 (LM Studio). */
  baseUrl: string;
  /** Name des Modells auf dem Server, z. B. „llama3.1“. */
  model: string;
}

export const LOCAL_MODEL_DEFAULT_URL = 'http://localhost:11434/v1';

const trimUrl = (url: string): string => url.trim().replace(/\/+$/, '');

/** Kurzform der Adresse für die Anzeige („localhost:11434“). */
export function hostOf(baseUrl: string): string {
  try { return new URL(trimUrl(baseUrl)).host; } catch { return trimUrl(baseUrl); }
}

/** Fehlertext für die Oberfläche; Browser melden eine fehlende Verbindung als TypeError ohne Ursache. */
function failureReason(err: unknown): string {
  if (!(err instanceof Error)) return 'unbekannter Fehler';
  if (err.name === 'AbortError') return 'Zeitüberschreitung';
  if (err.name === 'TypeError') return 'keine Verbindung zur eingestellten Adresse';
  return err.message;
}

/**
 * Lagebild als kurzer Text. Lokale Modelle haben oft ein kleines Kontextfenster, deshalb geht
 * nicht das ganze JSON an das Modell, sondern eine Zeile je Bereich, Störung und Tour.
 */
export function contextText(ctx: AssistantContext): string {
  const k = ctx.kpis;
  const lines = [
    `Kennzahlen: Durchsatz ${fmtInt(k.throughput)} Aufträge/h (Plan ${fmtInt(k.planThroughput)}), Termintreue ${fmtPct(k.sla, 1)}, `
      + `Anlagenverfügbarkeit ${fmtPct(k.availability, 1)}, offene Aufträge ${fmtInt(k.openOrders)}, Aufträge heute ${fmtInt(k.ordersToday)}, `
      + `Durchlaufzeit ${fmtInt(k.leadTimeMin)} min, Versandrückstand ${fmtInt(k.shipBacklog)}.`,
    'Bereiche (Status, Auslastung, Durchsatz von Kapazität, Rückstau, Personal Ist/Plan):',
    ...ctx.zones.map((z) => `- ${z.name}: ${z.status}, ${fmtPct(z.utilizationPct, 0)}, ${fmtInt(z.throughput)} von ${fmtInt(z.capacity)} ${z.unit}, `
      + `Rückstau ${fmtInt(z.backlog)}, Personal ${z.staffActual}/${z.staffPlan}`),
    ctx.incidents.length ? 'Aktive Störungen:' : 'Aktive Störungen: keine.',
    ...ctx.incidents.map((i) => `- ${i.asset} (${i.zone}): ${i.title}, Priorität ${i.priority}, ${i.status}, Kapazität −${i.impactPct} %, `
      + `${fmtInt(i.affectedOrders)} Aufträge betroffen, voraussichtlich behoben in ${i.etaMin} min${i.planned ? ', geplant' : ''}`),
    ctx.tours.length ? 'Offene Touren (Cut-off, bereitgestellt von geplant, Lücke):' : 'Offene Touren: keine.',
    ...ctx.tours.map((t) => `- ${t.name}: ${t.cutoff} Uhr, noch ${t.minutesLeft} min, ${fmtInt(t.staged)} von ${fmtInt(t.planned)}, Lücke ${fmtInt(t.gap)}`),
    `Engpass: ${ctx.bottleneck.zone}, Anlage ${ctx.bottleneck.asset}, Auslastung ${fmtPct(ctx.bottleneck.utilizationPct, 0)}, Wartezeit ${fmt1(ctx.bottleneck.waitMin)} min.`,
    `Prognose für ${ctx.forecast.horizonMin} min: höchste Auslastung ${ctx.forecast.worstZone} mit ${fmtPct(ctx.forecast.peakUtilizationPct, 0)} um ${ctx.forecast.peakAt} Uhr; `
      + `am Ende Durchsatz ${fmtInt(ctx.forecast.endThroughput)} Aufträge/h, offene Aufträge ${fmtInt(ctx.forecast.endOpenOrders)}.`,
    ...(ctx.recommendations.length ? ['Empfehlungen des Leitstands:', ...ctx.recommendations.slice(0, 4).map((r) => `- ${r.title}: ${r.reason}`)] : []),
  ];
  return lines.join('\n');
}

export const LOCAL_SYSTEM_PROMPT = [
  'Du bist der Assistent eines Leitstands in einem Distributionszentrum.',
  'Antworte auf Deutsch, sachlich und in höchstens fünf Sätzen, ohne Aufzählungszeichen und ohne Formatierung.',
  'Nutze ausschließlich die Zahlen aus dem Lagebild und aus der Auswertung des Leitstands. Erfinde keine Werte.',
  'Reichen die Angaben für die Frage nicht aus, sage das in einem Satz.',
  'Alle Daten sind Demo-Daten einer Simulation.',
].join(' ');

/** Entfernt Denkabschnitte, die manche Modelle vor der Antwort ausgeben. */
const cleanModelText = (text: string): string => text.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();

export interface LocalModelOptions extends LocalModelConfig {
  /** Zeitlimit in Millisekunden (Standard 60 s, lokale Modelle antworten langsamer). */
  timeoutMs?: number;
  /** Austauschbar für Tests. */
  fetchImpl?: typeof fetch;
}

/** Fragt die Modelle des Servers ab (GET {baseUrl}/models); dient zugleich als Verbindungstest. */
export async function listLocalModels(baseUrl: string, options: { timeoutMs?: number; fetchImpl?: typeof fetch } = {}): Promise<string[]> {
  const doFetch = options.fetchImpl ?? globalThis.fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 8_000);
  try {
    const res = await doFetch(`${trimUrl(baseUrl)}/models`, { headers: { Accept: 'application/json' }, signal: controller.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json: unknown = await res.json();
    const data = isRecord(json) && Array.isArray(json.data) ? json.data : null;
    if (!data) throw new Error('Antwort entspricht nicht dem erwarteten Format');
    return data.flatMap((m) => (isRecord(m) && typeof m.id === 'string' ? [m.id] : []));
  } catch (err) {
    throw new Error(failureReason(err));
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Lokales KI-Modell über die OpenAI-kompatible Schnittstelle.
 *
 * Anfrage  POST {baseUrl}/chat/completions
 *          Body { model, messages: [system, user], temperature, max_tokens, stream: false }
 * Antwort  200, JSON mit choices[0].message.content
 *
 * Die Frage läuft zuerst durch die Auswertung des Leitstands. Deren Ergebnis geht zusammen mit dem
 * Lagebild an das Modell; Belege und Aktionen der Antwort stammen aus der Auswertung, nur der Text
 * kommt vom Modell.
 */
export class LocalModelProvider implements AssistantProvider {
  readonly id = 'local';
  readonly label: string;
  private readonly baseUrl: string;

  constructor(private readonly options: LocalModelOptions) {
    this.baseUrl = trimUrl(options.baseUrl);
    this.label = `Lokales KI-Modell · ${options.model}`;
  }

  async ask(question: string, sim: SimState): Promise<AssistantAnswer> {
    const { model, timeoutMs = 60_000 } = this.options;
    const doFetch = this.options.fetchImpl ?? globalThis.fetch;
    const local = answerQuestion(question, sim);
    const known = local.intent !== 'unbekannt' && local.intent !== 'hilfe';
    const ctx = buildContext(sim);
    const prompt = [
      `Lagebild, Stand ${fmtTime(sim.now)} Uhr:`,
      contextText(ctx),
      ...(known ? ['', 'Auswertung des Leitstands zur Frage:', local.text, ...(local.bullets ?? []).map((b) => `- ${b}`)] : []),
      '',
      `Frage: ${question}`,
    ].join('\n');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      if (typeof doFetch !== 'function') throw new Error('fetch ist in dieser Umgebung nicht verfügbar');
      const res = await doFetch(`${this.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          model, stream: false, temperature: 0.2, max_tokens: 500,
          messages: [{ role: 'system', content: LOCAL_SYSTEM_PROMPT }, { role: 'user', content: prompt }],
        }),
        signal: controller.signal,
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json: unknown = await res.json();
      const choice = isRecord(json) && Array.isArray(json.choices) ? json.choices[0] : null;
      const content = isRecord(choice) && isRecord(choice.message) ? choice.message.content : null;
      const text = typeof content === 'string' ? cleanModelText(content) : '';
      if (!text) throw new Error('Antwort entspricht nicht dem erwarteten Format');
      return {
        text,
        evidence: [...local.evidence, { label: 'Antworttext', value: `Lokales KI-Modell ${model} (${hostOf(this.baseUrl)})` }],
        actions: known ? local.actions : undefined,
        intent: `${local.intent}:lokal`,
      };
    } catch (err) {
      return {
        ...local,
        text: `Das lokale KI-Modell ist nicht erreichbar (${failureReason(err)}). Antwort des regelbasierten Assistenten: ${local.text}`,
        evidence: [...local.evidence, { label: 'Quelle', value: 'Regelbasierter Assistent (Rückfall)' }],
        intent: `${local.intent}:rueckfall`,
      };
    } finally {
      clearTimeout(timer);
    }
  }
}

/**
 * Fabrik: mit lokalem Modell der Provider dafür, mit Endpoint der Remote-Provider,
 * sonst der regelbasierte Provider.
 */
export function createAssistant(config?: { endpoint?: string; headers?: Record<string, string>; local?: LocalModelConfig | null }): AssistantProvider {
  if (config?.local?.baseUrl.trim() && config.local.model.trim()) return new LocalModelProvider({ baseUrl: config.local.baseUrl, model: config.local.model.trim() });
  return config?.endpoint ? new RemoteProvider({ endpoint: config.endpoint, headers: config.headers }) : new RuleBasedProvider();
}
