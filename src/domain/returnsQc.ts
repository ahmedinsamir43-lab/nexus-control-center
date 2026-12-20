/**
 * Qualitätsprüfung der Retouren (DEMO-Daten).
 *
 * Geprüft wird von Menschen an Prüfplätzen. Die Mitarbeitenden halten ihren Befund in fünf
 * Prüfpunkten fest; daraus leitet eine feste Regel die Einstufung (A-Ware, B-Ware, Sperrlager),
 * das Ziel der Ware und die Freigabe der Erstattung ab. Dieses Modul liefert die Prüfplätze mit
 * Besetzung und Leistung, die geprüften Retouren und die Auswertung der Befunde – als reine
 * Funktionen auf dem Simulationszustand. Artikel und Namen sind frei erfunden.
 */
import { ZONE_BY_ID } from '../data/layout';
import { hash01 } from '../sim/engine';
import { shiftAt, shiftStart } from '../sim/demand';
import type { ReturnsState, SimState, ZoneId } from './types';

/* ---------- Prüfpunkte und Regel ---------- */

export interface QcChecks {
  /** Artikel stimmt mit dem Retourenschein überein. */
  match: boolean;
  /** Etikett bzw. Hangtag ist vorhanden. */
  tag: boolean;
  condition: 'new' | 'worn' | 'damaged';
  /** Geruch und Hygiene sind in Ordnung. */
  hygiene: boolean;
  packaging: 'original' | 'damaged' | 'missing';
}

export const QC_OK: QcChecks = { match: true, tag: true, condition: 'new', hygiene: true, packaging: 'original' };

export type QcFinding = 'tag' | 'worn' | 'pack' | 'damaged' | 'mismatch' | 'hygiene';
export type QcGrade = 'A' | 'B' | 'S';

export const FINDING_LABEL: Record<QcFinding, string> = {
  tag: 'Etikett fehlt',
  worn: 'Gebrauchsspuren',
  pack: 'Verpackung mangelhaft',
  damaged: 'Beschädigung',
  mismatch: 'Falscher Artikel',
  hygiene: 'Geruch oder Hygiene',
};
export const GRADE_LABEL: Record<QcGrade, string> = { A: 'A-Ware', B: 'B-Ware', S: 'Sperrlager' };

/** Befunde, die zur Sperrung führen; alle übrigen lassen sich aufbereiten. */
const BLOCKING: QcFinding[] = ['damaged', 'mismatch', 'hygiene'];
/** Was die Aufbereitung je Befund tut. */
const REWORK: Partial<Record<QcFinding, string>> = { tag: 'neu etikettieren', worn: 'reinigen und dämpfen', pack: 'neu verpacken' };
const BLOCK_REASON: Partial<Record<QcFinding, string>> = {
  mismatch: 'Klärung mit dem Kundenservice, weil der Artikel nicht zum Retourenschein passt',
  hygiene: 'nicht wiederverkaufbar, Entscheidung über die Verwertung',
  damaged: 'Schaden dokumentieren, Reklamation oder Verwertung prüfen',
};

export interface QcArticle {
  sku: string;
  name: string;
  /** Lagerbereich, in den A-Ware zurückgeht. */
  storage: ZoneId;
  /** Anteil an den Retouren (Summe 1). */
  share: number;
  /** Beanstandungsneigung relativ zum Durchschnitt. */
  bias: number;
  /** Für diesen Artikel typischer Befund. */
  typical: QcFinding;
  /** Größenlauf; ohne Angabe Konfektionsgrößen XS bis XL, leer bei Einheitsgröße. */
  sizes?: string[];
}

const SHOE_SIZES = ['38', '39', '40', '41', '42', '43', '44'];

/** Frei erfundenes Demo-Sortiment eines Modehändlers. */
export const QC_ARTICLES: QcArticle[] = [
  { sku: 'NX-10482', name: 'Strickpullover Merino', storage: 'autostore', share: 0.12, bias: 1.0, typical: 'damaged' },
  { sku: 'NX-20917', name: 'Slim-Fit-Jeans', storage: 'autostore', share: 0.14, bias: 0.8, typical: 'worn', sizes: ['30/32', '31/32', '32/32', '33/34', '34/34'] },
  { sku: 'NX-31560', name: 'Sommerkleid Viskose', storage: 'hanging', share: 0.1, bias: 1.1, typical: 'worn' },
  { sku: 'NX-33204', name: 'Wollmantel', storage: 'hanging', share: 0.06, bias: 0.9, typical: 'tag' },
  { sku: 'NX-45071', name: 'Ledersneaker', storage: 'akl', share: 0.11, bias: 1.7, typical: 'worn', sizes: SHOE_SIZES },
  { sku: 'NX-30338', name: 'Business-Hemd', storage: 'hanging', share: 0.09, bias: 0.7, typical: 'pack' },
  { sku: 'NX-31876', name: 'Seidenbluse', storage: 'hanging', share: 0.06, bias: 1.3, typical: 'damaged' },
  { sku: 'NX-52640', name: 'Lederhandtasche', storage: 'akl', share: 0.05, bias: 0.9, typical: 'pack', sizes: [] },
  { sku: 'NX-10055', name: 'T-Shirt Basic, 3er-Pack', storage: 'autostore', share: 0.1, bias: 0.6, typical: 'pack' },
  { sku: 'NX-60213', name: 'Eau de Parfum 50 ml', storage: 'autostore', share: 0.04, bias: 2.4, typical: 'hygiene', sizes: [] },
  { sku: 'NX-33911', name: 'Daunenjacke', storage: 'hanging', share: 0.06, bias: 1.0, typical: 'worn' },
  { sku: 'NX-45390', name: 'Chelsea-Boots', storage: 'akl', share: 0.07, bias: 1.5, typical: 'worn', sizes: SHOE_SIZES },
];
const BIAS_NORM = QC_ARTICLES.reduce((a, x) => a + x.share * x.bias, 0);

/** Grundverteilung der Befunde unter allen beanstandeten Retouren. */
const FINDING_BASE: Record<QcFinding, number> = { tag: 0.17, worn: 0.25, pack: 0.19, damaged: 0.18, mismatch: 0.09, hygiene: 0.12 };
const FINDINGS = Object.keys(FINDING_BASE) as QcFinding[];

/** Anteil beanstandeter Retouren eines Artikels (0..1) bei gegebener A-Quote in Prozent. */
const defectRate = (a: QcArticle, gradeA: number): number => Math.min(0.9, ((100 - gradeA) / 100) * (a.bias / BIAS_NORM));

/**
 * Verteilung der Befunde für einen Artikel: sein typischer Befund kommt deutlich häufiger vor.
 * `k` gewichtet die Sperrgründe, damit die Befunde zur Sperrlagerquote des Tages passen.
 */
function findingMix(a: QcArticle, k: number): Record<QcFinding, number> {
  const raw = FINDINGS.map((f) => FINDING_BASE[f] * (f === a.typical ? 3 : 1) * (BLOCKING.includes(f) ? k : 1));
  const sum = raw.reduce((x, y) => x + y, 0);
  return Object.fromEntries(FINDINGS.map((f, i) => [f, raw[i] / sum])) as Record<QcFinding, number>;
}

/** Anteil der Sperrgründe an allen Beanstandungen bei Gewicht `k`. */
function blockingShare(k: number, gradeA: number): number {
  let all = 0;
  let blocking = 0;
  for (const a of QC_ARTICLES) {
    const w = a.share * defectRate(a, gradeA);
    const mix = findingMix(a, k);
    all += w;
    blocking += w * BLOCKING.reduce((x, f) => x + mix[f], 0);
  }
  return all > 0 ? blocking / all : 0;
}

/** Gewicht der Sperrgründe, bei dem ihr Anteil an den Beanstandungen `target` (0..1) ergibt. */
function calibrate(target: number, gradeA: number): number {
  let lo = 0.02;
  let hi = 50;
  for (let i = 0; i < 28; i++) {
    const mid = Math.sqrt(lo * hi);
    if (blockingShare(mid, gradeA) < target) lo = mid; else hi = mid;
  }
  return Math.sqrt(lo * hi);
}

let lastKey = '';
let lastK = 1;
/** Gewicht der Sperrgründe passend zu den Quoten des Tages (B-Ware und Sperrlager). */
function weightFor(r: ReturnsState): number {
  const key = `${r.gradeA.toFixed(1)}|${r.blocked.toFixed(1)}`;
  if (key !== lastKey) {
    lastKey = key;
    lastK = calibrate(r.blocked / Math.max(0.1, r.gradeB + r.blocked), r.gradeA);
  }
  return lastK;
}

/**
 * Feste Quoten für die einzelnen Retouren am Prüfplatz (Tagesdurchschnitt der Demo). Die
 * Tagesquoten schwanken leicht; ein Befund darf sich dadurch nicht nachträglich ändern.
 */
const ITEM_GRADE_A = 82;
const ITEM_REORDER = 0.142;
const ITEM_K = calibrate(7 / 18, ITEM_GRADE_A);

export function findingsOf(c: QcChecks): QcFinding[] {
  const out: QcFinding[] = [];
  if (!c.match) out.push('mismatch');
  if (c.condition === 'damaged') out.push('damaged');
  if (!c.hygiene) out.push('hygiene');
  if (c.condition === 'worn') out.push('worn');
  if (!c.tag) out.push('tag');
  if (c.packaging !== 'original') out.push('pack');
  return out;
}

export interface QcDecision {
  grade: QcGrade;
  findings: QcFinding[];
  /** Kurzes Ziel, z. B. „Wiedereinlagerung AutoStore“. */
  target: string;
  /** Ziel in einem Wort für Tabellen, z. B. „AutoStore“. */
  targetShort: string;
  /** Bereich, in den die Ware geht (für den Sprung ins 3D-Modell). */
  zone: ZoneId;
  /** Ein Satz: was mit der Ware passiert. */
  next: string;
  refund: 'freigegeben' | 'in Klärung';
}

/**
 * Feste Prüfregel: Der schwerste Befund bestimmt die Einstufung.
 * Sperrgründe → Sperrlager, aufbereitbare Befunde → B-Ware, ohne Befund → A-Ware.
 * A-Ware mit offener Kundenbestellung geht ohne Einlagerung direkt in die Kommissionierung.
 */
export function evaluateChecks(checks: QcChecks, article: QcArticle, reorder: boolean): QcDecision {
  const findings = findingsOf(checks);
  const blocking = findings.filter((f) => BLOCKING.includes(f));
  if (blocking.length) {
    return {
      grade: 'S', findings, target: 'Sperrlager', targetShort: 'Sperrlager', zone: 'returns', refund: 'in Klärung',
      next: `${blocking.map((f) => BLOCK_REASON[f]).join('; ')}.`.replace(/^./, (ch) => ch.toUpperCase()),
    };
  }
  if (findings.length) {
    return {
      grade: 'B', findings, target: 'Aufbereitung', targetShort: 'Aufbereitung', zone: 'returns', refund: 'freigegeben',
      next: `Aufbereitung: ${findings.map((f) => REWORK[f]).join(', ')}. Danach zurück in den Bestand, sonst Zweitvermarktung.`,
    };
  }
  if (reorder) {
    return {
      grade: 'A', findings, target: 'Direkt zur Kommissionierung', targetShort: 'Kommissionierung', zone: 'picking', refund: 'freigegeben',
      next: 'Für diesen Artikel liegt eine offene Bestellung vor: Er geht ohne Einlagerung in den nächsten Auftrag.',
    };
  }
  const zone = ZONE_BY_ID[article.storage];
  return {
    grade: 'A', findings, target: `Wiedereinlagerung ${zone.name}`, targetShort: zone.name, zone: article.storage, refund: 'freigegeben',
    next: `Ohne Befund: zurück in den verkaufsfähigen Bestand im Bereich ${zone.name}.`,
  };
}

/* ---------- Retouren am Prüfplatz ---------- */

const SIZES = ['XS', 'S', 'M', 'L', 'XL'];
const REASONS = ['Zu klein', 'Zu groß', 'Gefällt nicht', 'Entspricht nicht der Beschreibung', 'Mehrere Größen bestellt'];

export interface QcItem {
  /** Retourennummer. */
  id: string;
  article: QcArticle;
  /** Größe; leer bei Artikeln mit Einheitsgröße. */
  size: string;
  /** Vom Kunden angegebener Rücksendegrund. */
  reason: string;
  /** Befund, wie ihn die Prüferin oder der Prüfer festhält. */
  checks: QcChecks;
  /** Für den Artikel liegt eine offene Kundenbestellung vor. */
  reorder: boolean;
}

/** Deterministische Demo-Retoure: Prüfplatz `station`, laufende Nummer `index` am Tag `dayKey`. */
export function qcItem(dayKey: string, station: number, index: number): QcItem {
  const key = `${dayKey}-qc${station}-${index}`;
  const u = (tag: string) => hash01(`${key}-${tag}`);
  let acc = 0;
  const ua = u('a');
  const article = QC_ARTICLES.find((a) => (acc += a.share) > ua) ?? QC_ARTICLES[QC_ARTICLES.length - 1];
  const checks: QcChecks = { ...QC_OK };
  let finding: QcFinding | null = null;
  if (u('d') < defectRate(article, ITEM_GRADE_A)) {
    const mix = findingMix(article, ITEM_K);
    const uf = u('f');
    let c = 0;
    finding = FINDINGS.find((f) => (c += mix[f]) > uf) ?? 'worn';
    if (finding === 'tag') checks.tag = false;
    else if (finding === 'worn') checks.condition = 'worn';
    else if (finding === 'pack') checks.packaging = u('p') < 0.65 ? 'damaged' : 'missing';
    else if (finding === 'damaged') checks.condition = 'damaged';
    else if (finding === 'mismatch') checks.match = false;
    else checks.hygiene = false;
  }
  const ur = u('r');
  const reason = finding === 'mismatch' && ur < 0.7 ? 'Falscher Artikel geliefert'
    : finding === 'damaged' && ur < 0.6 ? 'Artikel defekt'
      : REASONS[Math.floor(u('r2') * REASONS.length)];
  const no = Math.floor(hash01(`${key}-n`) * 900_000) + 100_000;
  return {
    id: `RT-${dayKey.slice(2).replace(/-/g, '')}-${no}`,
    article,
    size: (article.sizes ?? SIZES)[Math.floor(u('s') * (article.sizes ?? SIZES).length)] ?? '',
    reason,
    checks,
    reorder: u('o') < ITEM_REORDER,
  };
}

/* ---------- Prüfplätze ---------- */

export const QC_STATION_COUNT = 10;
/** Mitarbeitende im Retourenbereich außerhalb der Prüfplätze (Annahme und Sperrlager). */
export const QC_OTHER_STAFF = 2;
/** Fiktive Namen je Schicht (Demo). */
const NAMES: Record<number, string[]> = {
  1: ['Aylin K.', 'Jonas M.', 'Fatima S.', 'Marek W.', 'Lena B.', 'Deniz A.', 'Sophie R.', 'Tobias H.', 'Nora V.', 'Ilyas G.'],
  2: ['Elif D.', 'Nico F.', 'Hanna L.', 'Pavel N.', 'Mira T.', 'Luca C.', 'Greta P.', 'Emre Y.', 'Jule E.', 'Dario Z.'],
};

export interface QcStation {
  /** Nummer des Prüfplatzes, 1-basiert. */
  no: number;
  staffed: boolean;
  /** Name der Prüferin oder des Prüfers (fiktiv), null bei unbesetztem Platz. */
  name: string | null;
  /** Aktuelle Prüfleistung in Retouren pro Stunde. */
  rate: number;
  /** In der laufenden Schicht an diesem Platz geprüfte Retouren. */
  shiftCount: number;
  /** Laufende Nummer der Retoure, die gerade geprüft wird. */
  index: number;
  /** Fortschritt der laufenden Prüfung, 0..1. */
  progress: number;
  /** Retoure, die gerade geprüft wird. */
  item: QcItem | null;
}

/** Individuelles Arbeitstempo je Platz und Schicht (±12 % um den Durchschnitt). */
const paceOf = (shiftId: number, no: number): number => 0.88 + hash01(`qc-pace-${shiftId}-${no}`) * 0.24;

/** In der laufenden Schicht geprüfte Retouren (aus dem Minutenverlauf des Retourenbereichs). */
function processedThisShift(sim: SimState): number {
  const from = shiftStart(sim.now);
  return sim.history.reduce((a, h) => (h.t >= from ? a + h.zones.returns.tp / 60 : a), 0);
}

/**
 * Prüfplätze mit Besetzung, Leistung und der Retoure, die gerade geprüft wird.
 * Die Besetzung folgt dem Personal im Retourenbereich: Wer dort fehlt, fehlt an einem Prüfplatz.
 */
export function qcStations(sim: SimState): QcStation[] {
  const shift = shiftAt(sim.now);
  const z = sim.zones.returns;
  const staffed = shift.id === 0 ? 0 : Math.max(0, Math.min(QC_STATION_COUNT, z.staffActual - QC_OTHER_STAFF));
  const paces = Array.from({ length: QC_STATION_COUNT }, (_, i) => paceOf(shift.id, i + 1));
  const paceAll = paces.reduce((a, b) => a + b, 0);
  const paceStaffed = paces.slice(0, staffed).reduce((a, b) => a + b, 0) || 1;
  const shiftTotal = processedThisShift(sim);
  return paces.map((pace, i) => {
    const no = i + 1;
    if (i >= staffed) return { no, staffed: false, name: null, rate: 0, shiftCount: 0, index: 0, progress: 0, item: null };
    // Zählerstände hängen am festen Anteil des Platzes, damit sie nicht springen, wenn sich die Besetzung ändert.
    const share = pace / paceAll;
    const done = sim.returns.processedToday * share;
    const index = Math.floor(done);
    return {
      no, staffed: true, name: NAMES[shift.id]?.[i] ?? null,
      rate: z.throughput * (pace / paceStaffed),
      shiftCount: shiftTotal * share,
      index,
      progress: done - index,
      item: qcItem(sim.dayKey, no, index),
    };
  });
}

/* ---------- Prüfprotokoll ---------- */

export interface QcRecord {
  id: string;
  /** Zeitpunkt des Prüfabschlusses. */
  t: number;
  station: number;
  name: string | null;
  article: string;
  sku: string;
  grade: QcGrade;
  findings: QcFinding[];
  target: string;
  /** true: im Prüfdialog des Leitstands von Hand abgeschlossen. */
  manual?: boolean;
}

export function recordOf(item: QcItem, checks: QcChecks, station: QcStation, t: number, manual = false): QcRecord {
  const d = evaluateChecks(checks, item.article, item.reorder);
  return { id: item.id, t, station: station.no, name: station.name, article: item.article.name, sku: item.article.sku, grade: d.grade, findings: d.findings, target: d.targetShort, manual };
}

/** Die zuletzt abgeschlossenen Prüfungen eines Platzes, neueste zuerst. */
export function stationLog(sim: SimState, s: QcStation, n: number): QcRecord[] {
  if (!s.staffed || s.rate <= 0) return [];
  const perItemMs = 3_600_000 / s.rate;
  const from = shiftStart(sim.now);
  const out: QcRecord[] = [];
  for (let k = 1; k <= n && s.index - k >= 0; k++) {
    const t = sim.now - (s.progress + k - 1) * perItemMs;
    if (t < from) break;
    const item = qcItem(sim.dayKey, s.no, s.index - k);
    out.push(recordOf(item, item.checks, s, t));
  }
  return out;
}

/** Prüfprotokoll über alle Plätze, neueste zuerst; von Hand abgeschlossene Prüfungen sind enthalten. */
export function qcProtocol(sim: SimState, stations: QcStation[], manual: QcRecord[], n: number): QcRecord[] {
  const own = manual.filter((m) => m.t <= sim.now);
  const ids = new Set(own.map((m) => m.id));
  return [...own, ...stations.flatMap((s) => stationLog(sim, s, 3)).filter((x) => !ids.has(x.id))]
    .sort((a, b) => b.t - a.t)
    .slice(0, n);
}

/* ---------- Auswertung ---------- */

export interface FindingStat {
  key: QcFinding;
  label: string;
  /** Anzahl heute (Erwartungswert aus Prüfmenge und Verteilung). */
  count: number;
  /** Anteil an allen Beanstandungen, 0..1. */
  share: number;
  blocking: boolean;
}

/** Befunde des Tages, häufigster zuerst. */
export function findingStats(sim: SimState): FindingStat[] {
  const total = sim.returns.processedToday;
  const k = weightFor(sim.returns);
  const counts = FINDINGS.map((f) => QC_ARTICLES.reduce((a, art) => a + total * art.share * defectRate(art, sim.returns.gradeA) * findingMix(art, k)[f], 0));
  const sum = counts.reduce((a, b) => a + b, 0) || 1;
  return FINDINGS.map((f, i) => ({ key: f, label: FINDING_LABEL[f], count: counts[i], share: counts[i] / sum, blocking: BLOCKING.includes(f) }))
    .sort((a, b) => b.count - a.count);
}

export interface ArticleStat {
  article: QcArticle;
  /** Heute geprüfte Retouren des Artikels. */
  checked: number;
  /** Anteil beanstandeter Retouren, 0..1. */
  rate: number;
  top: QcFinding;
  /** Was der Befund nahelegt. */
  hint: string;
}

const HINT: Record<QcFinding, string> = {
  worn: 'Getragene Ware: Rückgabebedingungen und Passformhinweise im Shop prüfen.',
  damaged: 'Schäden häufen sich: Lieferant und Wareneingangskontrolle einbinden.',
  hygiene: 'Geöffnete Ware: Rücknahme nur versiegelt, Hinweis im Shop ergänzen.',
  mismatch: 'Verwechslungen: Etikettierung und Kommissionierung des Artikels prüfen.',
  tag: 'Etiketten lösen sich: Befestigung mit dem Lieferanten klären.',
  pack: 'Verpackung leidet: Versandverpackung für den Artikel prüfen.',
};

/** Durchschnittliche Beanstandungsquote über alle Artikel, 0..1. */
export const averageDefectRate = (sim: SimState): number => QC_ARTICLES.reduce((a, art) => a + art.share * defectRate(art, sim.returns.gradeA), 0);

/**
 * Artikel, deren Beanstandungsquote deutlich über dem Durchschnitt liegt (mindestens das
 * 1,4-Fache, bei wenigstens 20 geprüften Retouren) – ein Hinweis für Einkauf und Qualität.
 */
export function conspicuousArticles(sim: SimState): ArticleStat[] {
  const avg = averageDefectRate(sim);
  const k = weightFor(sim.returns);
  return QC_ARTICLES.map((article) => {
    const mix = findingMix(article, k);
    const top = FINDINGS.reduce((a, f) => (mix[f] > mix[a] ? f : a), FINDINGS[0]);
    return { article, checked: sim.returns.processedToday * article.share, rate: defectRate(article, sim.returns.gradeA), top, hint: HINT[top] };
  })
    .filter((x) => x.rate >= avg * 1.4 && x.checked >= 20)
    .sort((a, b) => b.rate - a.rate);
}
