/**
 * Materialflussnetz: Prozessstationen (Knoten), Förderwege (Kanten) und Routen (Lanes).
 * Die Simulation rechnet auf den Lanes, die 3D-Ansicht zeichnet dieselben Kanten –
 * dadurch passen Rückstau in den Kennzahlen und Rückstau im Bild immer zusammen.
 */
import type { FlowClass, ZoneId } from '../domain/types';

export interface FlowNode {
  id: string;
  label: string;
  /** Prozessschritt im Hauptprozess bzw. Retourenprozess. */
  step: string;
  zone: ZoneId;
  /** Anlage, die beim Anklicken der Station im 3D-Modell ausgewählt wird. */
  equipment: string | null;
  pos: [number, number];
  /** Typische Verweildauer an der Station in Minuten (ohne Rückstau). */
  dwellMin: number;
  /** Außenknoten (Lkw) – nicht als Start/Ziel wählbar. */
  external?: boolean;
}

const n = (
  id: string, label: string, step: string, zone: ZoneId, equipment: string | null,
  pos: [number, number], dwellMin: number, external = false,
): FlowNode => ({ id, label, step, zone, equipment, pos, dwellMin, external });

export const NODES: FlowNode[] = [
  n('truck_in', 'Anlieferung', 'Anlieferung', 'inbound', 'we-docks', [-72, 13], 0, true),
  n('we', 'Wareneingang', 'Wareneingang', 'inbound', 'we-docks', [-56, 13], 9),
  n('ident', 'Identifikation / Scan', 'Identifikation / Scan', 'inbound', 'we-scan', [-46.6, 13], 2),
  n('putaway', 'Einlagerung', 'Einlagerung', 'putaway', 'pa-decant', [-36, 13], 11),
  n('st_autostore', 'Lagerung · AutoStore', 'Lagerung', 'autostore', 'as-grid', [-11, -20], 6),
  n('st_akl', 'Lagerung · AKL', 'Lagerung', 'akl', 'akl-a2', [19, -20], 7),
  n('st_hanging', 'Lagerung · Hängeware', 'Lagerung', 'hanging', 'hg-buf-a', [47, -20], 8),
  n('st_manual', 'Lagerung · Manuell', 'Lagerung', 'manual', 'mn-rack-b', [-44, -20], 14),
  n('pick', 'Kommissionierung', 'Kommissionierung', 'picking', 'pk-zone-a', [-18, 3.5], 12),
  n('cons', 'Konsolidierung', 'Konsolidierung', 'picking', 'pk-cons', [-3, 3.5], 6),
  n('pack', 'Verpackung', 'Verpackung', 'packing', 'pc-line-2', [21, 3.5], 7),
  n('sort', 'Sortierung', 'Sortierung', 'shipping', 'sh-sorter', [42, 4], 4),
  n('out', 'Warenausgang · Paket', 'Warenausgang', 'shipping', 'sh-docks', [58.5, 4], 10),
  n('out_s', 'Warenausgang · Filiale', 'Warenausgang', 'shipping', 'sh-stage', [58.5, 22], 18),
  n('ship', 'Versand · Paketdienst', 'Versand', 'shipping', 'sh-docks', [72, 4], 0, true),
  n('ship_s', 'Versand · Filialtour', 'Versand', 'shipping', 'sh-docks', [72, 22], 0, true),
  n('rt_truck', 'Retourenanlieferung', 'Anlieferung', 'returns', 'rt-recv', [-21, 42], 0, true),
  n('rt_in', 'Retoureneingang', 'Retoureneingang', 'returns', 'rt-recv', [-21, 29.6], 14),
  n('rt_ident', 'Identifikation', 'Identifikation', 'returns', 'rt-recv', [-14, 28.4], 3),
  n('rt_qc', 'Qualitätsprüfung', 'Qualitätsprüfung', 'returns', 'rt-qc', [0, 23.5], 9),
  n('rt_block', 'Sperrlager', 'Sperrlager', 'returns', 'rt-block', [20, 27], 0),
];
export const NODE_BY_ID: Record<string, FlowNode> = Object.fromEntries(NODES.map((x) => [x.id, x]));

type P = [number, number];
const sx = (id: string) => NODE_BY_ID[id].pos[0];

/** Zwischenpunkte je Kante; Start- und Endknoten werden automatisch ergänzt. */
const VIA: Record<string, P[]> = {
  'putaway>st_autostore': [[-32, 13], [-32, -7.4], [-12.5, -7.4], [-12.5, -20]],
  'putaway>st_akl': [[-32, 13], [-32, -7.4], [17.5, -7.4], [17.5, -20]],
  'putaway>st_hanging': [[-32, 13], [-32, -7.4], [45.5, -7.4], [45.5, -20]],
  'putaway>st_manual': [[-32, 13], [-32, -7.4], [-45.5, -7.4], [-45.5, -20]],
  'st_autostore>pick': [[sx('st_autostore') + 1.5, -20], [sx('st_autostore') + 1.5, -6.6], [-18, -6.6]],
  'st_akl>pick': [[sx('st_akl') + 1.5, -20], [sx('st_akl') + 1.5, -6.6], [-18, -6.6]],
  'st_hanging>pick': [[sx('st_hanging') + 1.5, -20], [sx('st_hanging') + 1.5, -6.6], [-18, -6.6]],
  'st_manual>pick': [[sx('st_manual') + 1.5, -20], [sx('st_manual') + 1.5, -6.6], [-18, -6.6]],
  // Zuführung über den Abförderer der Verpackung an den Anfang der Sorterlinie, Ausschleusung nach Osten bzw. Filialband nach Süden
  'pack>sort': [[32.6, 3.5], [32.6, -5], [42, -5]],
  'sort>out': [[52.4, 4]],
  'sort>out_s': [[42, 22]],
  'rt_qc>putaway': [[0, 17.6], [-36, 17.6]],
  'rt_qc>rt_block': [[12, 23.5], [12, 27]],
  'st_manual>st_autostore': [[-47, -20], [-47, -8.2], [-9.5, -8.2], [-9.5, -18]],
  'st_manual>st_akl': [[-47, -20], [-47, -8.2], [20.5, -8.2], [20.5, -18]],
};

export interface FlowEdge {
  id: string;
  from: string;
  to: string;
  /** Polylinie in der Hallenebene (x, z). */
  pts: P[];
  length: number;
  /** Bereich, dessen Zustand Tempo und Farbe dieser Kante bestimmt (Zielbereich). */
  zone: ZoneId;
}

export interface Lane {
  id: string;
  cls: FlowClass;
  /** Anteil am Volumen der Flussklasse. */
  share: number;
  nodes: string[];
  /** Bereiche in Bearbeitungsreihenfolge – darauf rechnet die Simulation. */
  zones: ZoneId[];
  label: string;
}

const lane = (id: string, cls: FlowClass, share: number, label: string, nodes: string[]): Lane => {
  const zones: ZoneId[] = [];
  for (const id2 of nodes) {
    const node = NODE_BY_ID[id2];
    if (node.external) continue;
    if (zones[zones.length - 1] !== node.zone) zones.push(node.zone);
  }
  return { id, cls, share, nodes, zones, label };
};

const STORAGE = ['autostore', 'akl', 'hanging', 'manual'] as const;
const STORAGE_NAME = { autostore: 'AutoStore', akl: 'AKL', hanging: 'Hängeware', manual: 'Manuell' };

const split = (cls: FlowClass, shares: number[], build: (s: (typeof STORAGE)[number]) => string[], label: string): Lane[] =>
  STORAGE.flatMap((s, i) =>
    shares[i] > 0 ? [lane(`${cls}-${s}`, cls, shares[i], `${label} · ${STORAGE_NAME[s]}`, build(s))] : [],
  );

export const LANES: Lane[] = [
  ...split('inbound', [0.45, 0.25, 0.15, 0.15], (s) => ['truck_in', 'we', 'ident', 'putaway', `st_${s}`], 'Wareneingang'),
  ...split('online', [0.55, 0.2, 0.2, 0.05], (s) => [`st_${s}`, 'pick', 'cons', 'pack', 'sort', 'out', 'ship'], 'Online'),
  ...split('store', [0.25, 0.35, 0.25, 0.15], (s) => [`st_${s}`, 'pick', 'cons', 'pack', 'sort', 'out_s', 'ship_s'], 'Filiale'),
  lane('returns-autostore', 'returns', 0.41, 'Retoure · Wiedereinlagerung AutoStore', ['rt_truck', 'rt_in', 'rt_ident', 'rt_qc', 'putaway', 'st_autostore']),
  lane('returns-hanging', 'returns', 0.33, 'Retoure · Wiedereinlagerung Hängeware', ['rt_truck', 'rt_in', 'rt_ident', 'rt_qc', 'putaway', 'st_hanging']),
  lane('returns-akl', 'returns', 0.08, 'Retoure · Wiedereinlagerung AKL', ['rt_truck', 'rt_in', 'rt_ident', 'rt_qc', 'putaway', 'st_akl']),
  lane('returns-block', 'returns', 0.18, 'Retoure · Sperrlager', ['rt_truck', 'rt_in', 'rt_ident', 'rt_qc', 'rt_block']),
  lane('transfer-autostore', 'transfer', 0.6, 'Umlagerung · Manuell → AutoStore', ['st_manual', 'st_autostore']),
  lane('transfer-akl', 'transfer', 0.4, 'Umlagerung · Manuell → AKL', ['st_manual', 'st_akl']),
];

const dist = (a: P, b: P) => Math.hypot(a[0] - b[0], a[1] - b[1]);

function buildEdges(): Record<string, FlowEdge> {
  const out: Record<string, FlowEdge> = {};
  for (const l of LANES) {
    for (let i = 0; i < l.nodes.length - 1; i++) {
      const from = l.nodes[i];
      const to = l.nodes[i + 1];
      const id = `${from}>${to}`;
      if (out[id]) continue;
      const pts: P[] = [NODE_BY_ID[from].pos, ...(VIA[id] ?? []), NODE_BY_ID[to].pos];
      let length = 0;
      for (let k = 1; k < pts.length; k++) length += dist(pts[k - 1], pts[k]);
      out[id] = { id, from, to, pts, length, zone: NODE_BY_ID[to].zone };
    }
  }
  return out;
}

export const EDGES = buildEdges();
export const EDGE_LIST = Object.values(EDGES);

export const laneEdges = (l: Lane): FlowEdge[] => l.nodes.slice(0, -1).map((id, i) => EDGES[`${id}>${l.nodes[i + 1]}`]);

/** Der Hauptprozess, wie er im Leitstand als Kette angezeigt wird. */
export const MAIN_PROCESS: { step: string; zones: ZoneId[]; node: string }[] = [
  { step: 'Wareneingang', zones: ['inbound'], node: 'we' },
  { step: 'Identifikation / Scan', zones: ['inbound'], node: 'ident' },
  { step: 'Einlagerung', zones: ['putaway'], node: 'putaway' },
  { step: 'Lagerung', zones: ['autostore', 'akl', 'hanging', 'manual'], node: 'st_autostore' },
  { step: 'Kommissionierung', zones: ['picking'], node: 'pick' },
  { step: 'Konsolidierung', zones: ['picking'], node: 'cons' },
  { step: 'Verpackung', zones: ['packing'], node: 'pack' },
  { step: 'Sortierung', zones: ['shipping'], node: 'sort' },
  { step: 'Warenausgang', zones: ['shipping'], node: 'out' },
  { step: 'Versand', zones: ['shipping'], node: 'ship' },
];

export const RETURNS_PROCESS: { step: string; zones: ZoneId[]; node: string }[] = [
  { step: 'Retoureneingang', zones: ['returns'], node: 'rt_in' },
  { step: 'Identifikation', zones: ['returns'], node: 'rt_ident' },
  { step: 'Qualitätsprüfung', zones: ['returns'], node: 'rt_qc' },
  { step: 'Wiedereinlagerung / Sperrlager', zones: ['putaway', 'returns'], node: 'putaway' },
  { step: 'Wiederverfügbarkeit', zones: ['autostore', 'hanging', 'akl'], node: 'st_autostore' },
];

export const FLOW_LABEL: Record<FlowClass, string> = {
  inbound: 'Wareneingang',
  online: 'Online-Aufträge',
  store: 'Filialaufträge',
  returns: 'Retouren',
  transfer: 'Interne Umlagerungen',
};

/** Einheit, in der eine Flussklasse zählt. */
export const FLOW_UNIT: Record<FlowClass, string> = {
  inbound: 'Behälter',
  online: 'Aufträge',
  store: 'Aufträge',
  returns: 'Retouren',
  transfer: 'Behälter',
};

/** Wählbare Stationen für die Materialflussverfolgung. */
export const TRACE_NODES = NODES.filter((x) => !x.external);

export interface Route {
  nodes: string[];
  edges: FlowEdge[];
  /** Flussklassen, die diese Strecke tatsächlich befahren. */
  classes: FlowClass[];
}

/** Kürzeste Route zwischen zwei Stationen entlang der tatsächlich vorhandenen Förderwege. */
export function findRoute(from: string, to: string): Route | null {
  if (from === to) return null;
  const next: Record<string, string[]> = {};
  for (const e of EDGE_LIST) (next[e.from] ??= []).push(e.to);
  const prev: Record<string, string | null> = { [from]: null };
  const queue = [from];
  while (queue.length) {
    const cur = queue.shift()!;
    if (cur === to) break;
    for (const nx of next[cur] ?? []) {
      if (nx in prev) continue;
      prev[nx] = cur;
      queue.push(nx);
    }
  }
  if (!(to in prev)) return null;
  const nodes: string[] = [];
  for (let c: string | null = to; c; c = prev[c]) nodes.unshift(c);
  const edges = nodes.slice(0, -1).map((id, i) => EDGES[`${id}>${nodes[i + 1]}`]);
  const classes = [...new Set(
    LANES.filter((l) => edges.some((e) => laneEdges(l).includes(e))).map((l) => l.cls),
  )];
  return { nodes, edges, classes };
}
