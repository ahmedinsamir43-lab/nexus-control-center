/**
 * Großes Flussbild: Hauptprozess und Retourenprozess als Schema auf einen Blick, über dem ganzen Fenster.
 * Jeder Bereich zeigt Status, Auslastung und Durchsatz; die Förderwege dazwischen zeigen
 * Richtung und Zustand. Das Schema hat ein festes Koordinatensystem und wird auf das Fenster skaliert.
 */
import { useEffect, useMemo, useRef } from 'react';
import { Box, TriangleAlert, Workflow, Wrench, X } from 'lucide-react';
import { LANES, NODE_BY_ID, type Route } from '../../data/flows';
import { EQUIPMENT_BY_ZONE, ZONE_BY_ID } from '../../data/layout';
import { STATUS_LABEL, type ZoneView } from '../../domain/selectors';
import type { FlowClass, FlowState, SimState, Status, ZoneId } from '../../domain/types';
import { C, STATUS_COLOR } from '../../lib/colors';
import { fmtInt, fmtPct, fmtTime } from '../../lib/format';
import { useSize } from '../../lib/useSize';
import { edgeState } from '../../scene/FlowLayer';
import { minuteOfDay } from '../../sim/demand';
import { DemoTag, Meter, StatusTag, cx, utilColor } from '../ui';

/* ---------- Geometrie des Schemas (virtuelle Pixel) ---------- */

const W = 1380;
const H = 470;
const CW = 240;
const CH = 106;
const COL = [110, 416, 722, 1028];
const ROW = [30, 192, 354];

type Key = ZoneId | `ext:${string}`;

/** Lage der zehn Bereiche. Die Lager-Reihenfolge hält die Umlagerungen kurz (Manuell liegt zwischen AutoStore und AKL). */
const POS: Record<ZoneId, { x: number; y: number }> = {
  inbound: { x: COL[0], y: ROW[0] },
  putaway: { x: (COL[1] + COL[2]) / 2, y: ROW[0] },
  returns: { x: COL[3], y: ROW[0] },
  autostore: { x: COL[0], y: ROW[1] },
  manual: { x: COL[1], y: ROW[1] },
  akl: { x: COL[2], y: ROW[1] },
  hanging: { x: COL[3], y: ROW[1] },
  picking: { x: COL[0], y: ROW[2] },
  packing: { x: COL[1], y: ROW[2] },
  shipping: { x: COL[2], y: ROW[2] },
};
const BOARD_ZONES = Object.keys(POS) as ZoneId[];
const STORAGE: ZoneId[] = ['autostore', 'manual', 'akl', 'hanging'];

const h = (z: ZoneId) => POS[z].y + CH / 2;
const left = (z: ZoneId) => POS[z].x;
const right = (z: ZoneId) => POS[z].x + CW;
const top = (z: ZoneId) => POS[z].y;
const bottom = (z: ZoneId) => POS[z].y + CH;
const centerX = (z: ZoneId) => POS[z].x + CW / 2;

const BUS_IN = (bottom('putaway') + top('autostore')) / 2;
const BUS_OUT = (bottom('autostore') + top('picking')) / 2;
/** Endpunkte rechts unten: Paketdienst und Filialtour. */
const EXIT_H = 50;
const EXIT = { ship: ROW[2], ship_s: ROW[2] + CH - EXIT_H } as const;
const exitMid = (id: keyof typeof EXIT) => EXIT[id] + EXIT_H / 2;
/** Außenanschlüsse rechts oben: Rücksendungen herein, Sperrlager hinaus. */
const RT_IN_Y = ROW[0] + 28;
const RT_BLOCK_Y = ROW[0] + CH - 20;

interface EdgeDef {
  id: string;
  d: string;
  /** Bereich, dessen Zulauf diese Linie darstellt (bestimmt die Farbe). */
  state: ZoneId;
  arrow: boolean;
  thin?: boolean;
}

const EDGES: EdgeDef[] = [
  { id: 'ext:truck_in>inbound', state: 'inbound', arrow: true, d: `M10,${h('inbound')}H${left('inbound')}` },
  { id: 'inbound>putaway', state: 'putaway', arrow: true, d: `M${right('inbound')},${h('inbound')}H${left('putaway')}` },
  { id: 'ext:rt_truck>returns', state: 'returns', arrow: true, d: `M${W - 10},${RT_IN_Y}H${right('returns')}` },
  { id: 'returns>ext:rt_block', state: 'returns', arrow: true, d: `M${right('returns')},${RT_BLOCK_Y}H${W - 10}` },
  { id: 'returns>putaway', state: 'putaway', arrow: true, d: `M${left('returns')},${h('returns')}H${right('putaway')}` },
  // Verteilung aus der Einlagerung: Stamm in der Farbe der Einlagerung, Abzweige in der Farbe des jeweiligen Lagers
  ...STORAGE.map((z): EdgeDef => ({ id: `putaway>${z}`, state: z, arrow: true, d: `M${centerX(z)},${BUS_IN}V${top(z)}` })),
  // Umlagerung aus dem manuellen Lager in die automatischen Lager
  { id: 'manual>autostore', state: 'autostore', arrow: true, thin: true, d: `M${left('manual')},${h('manual') + 14}H${right('autostore')}` },
  { id: 'manual>akl', state: 'akl', arrow: true, thin: true, d: `M${right('manual')},${h('manual') + 14}H${left('akl')}` },
  // Zusammenführung aller Lager zur Kommissionierung
  ...STORAGE.map((z): EdgeDef => (z === 'autostore'
    ? { id: 'autostore>picking', state: 'picking', arrow: true, d: `M${centerX(z)},${bottom(z)}V${top('picking')}` }
    : { id: `${z}>picking`, state: 'picking', arrow: false, d: `M${centerX(z)},${bottom(z)}V${BUS_OUT}` })),
  { id: 'picking>packing', state: 'packing', arrow: true, d: `M${right('picking')},${h('picking')}H${left('packing')}` },
  { id: 'packing>shipping', state: 'shipping', arrow: true, d: `M${right('packing')},${h('packing')}H${left('shipping')}` },
  { id: 'shipping>ext:ship', state: 'shipping', arrow: true, d: `M${right('shipping')},${exitMid('ship')}H${COL[3]}` },
  { id: 'shipping>ext:ship_s', state: 'shipping', arrow: true, d: `M${right('shipping')},${exitMid('ship_s')}H${COL[3]}` },
];
/** Gemeinsame Sammelleitungen ohne eigenes Ziel. */
const TRUNKS: { id: string; d: string; state: ZoneId; edges: string[] }[] = [
  { id: 'trunk-in', d: `M${centerX('putaway')},${bottom('putaway')}V${BUS_IN}`, state: 'putaway', edges: STORAGE.map((z) => `putaway>${z}`) },
  { id: 'bus-in-l', d: `M${centerX('putaway')},${BUS_IN}H${centerX('autostore')}`, state: 'putaway', edges: ['putaway>autostore', 'putaway>manual'] },
  { id: 'bus-in-r', d: `M${centerX('putaway')},${BUS_IN}H${centerX('hanging')}`, state: 'putaway', edges: ['putaway>akl', 'putaway>hanging'] },
  { id: 'bus-out', d: `M${centerX('hanging')},${BUS_OUT}H${centerX('autostore')}`, state: 'picking', edges: ['manual>picking', 'akl>picking', 'hanging>picking'] },
];

/* ---------- Mengen und Flussarten je Linie aus den Routen der Simulation ---------- */

const keyOfNode = (id: string): Key => (NODE_BY_ID[id].external || id === 'rt_block' ? `ext:${id}` : NODE_BY_ID[id].zone);

/** Für jede Route die Folge der Schema-Knoten (aufeinanderfolgende gleiche zusammengefasst). */
const LANE_KEYS: Key[][] = LANES.map((l) => {
  const out: Key[] = [];
  for (const n of l.nodes) {
    const k = keyOfNode(n);
    if (out[out.length - 1] !== k) out.push(k);
  }
  return out;
});

const EDGE_CLASSES: Record<string, FlowClass[]> = {};
LANES.forEach((l, li) => {
  const keys = LANE_KEYS[li];
  for (let i = 0; i < keys.length - 1; i++) {
    const id = `${keys[i]}>${keys[i + 1]}`;
    const list = (EDGE_CLASSES[id] ??= []);
    if (!list.includes(l.cls)) list.push(l.cls);
  }
});

/** Menge pro Stunde je Linie (nur live: die Simulation führt die Raten je Route und Stufe). */
export function edgeRates(sim: SimState, filters: Record<FlowClass, boolean>): Record<string, number> {
  const out: Record<string, number> = {};
  LANES.forEach((l, li) => {
    if (!filters[l.cls]) return;
    const keys = LANE_KEYS[li];
    const rates = sim.laneOut[li] ?? [];
    // Stufe je Schema-Knoten: Außenknoten übernehmen die Rate der angrenzenden Bereichsstufe.
    let stage = -1;
    const stageOf: number[] = keys.map((k) => {
      if (!k.startsWith('ext:')) stage += 1;
      return Math.max(0, Math.min(stage, l.zones.length - 1));
    });
    for (let i = 0; i < keys.length - 1; i++) {
      const id = `${keys[i]}>${keys[i + 1]}`;
      const st = keys[i].startsWith('ext:') ? stageOf[i + 1] : stageOf[i];
      out[id] = (out[id] ?? 0) + (rates[st] ?? 0);
    }
  });
  return out;
}

/* ---------- Darstellung ---------- */

const LINE_COLOR: Record<FlowState | 'dim', string> = { normal: '#7d8fae', active: C.primary, high: C.warn, blocked: C.danger, dim: '#3a4a63' };
const STATE_TEXT: Record<FlowState, string> = { normal: 'läuft normal', active: 'verfolgte Strecke', high: 'verzögert', blocked: 'blockiert' };

export interface FlowBoardProps {
  sim: SimState;
  views: Record<ZoneId, ZoneView>;
  live: boolean;
  time: number;
  filters: Record<FlowClass, boolean>;
  route: Route | null;
  /** Station, die die verfolgte Einheit gerade ansteuert (Knoten-ID). */
  routeAt?: string | null;
  selected: ZoneId | null;
  onSelect: (zone: ZoneId | null) => void;
  onShow3D: (zone: ZoneId, assetId?: string) => void;
  onClose: () => void;
}

export function FlowBoard({ sim, views, live, time, filters, route, routeAt, selected, onSelect, onShow3D, onClose }: FlowBoardProps) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const [areaRef, area] = useSize<HTMLDivElement>();

  // Esc schließt das Flussbild; der Fokus springt beim Öffnen auf „Schließen“.
  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const fit = area.width > 0 && area.height > 0 ? Math.min(area.width / W, area.height / H) : 0;
  const scale = fit;

  // Engpass: Bereich mit der höchsten Auslastung
  const bottleneck = useMemo(() => BOARD_ZONES.reduce((a, b) => (views[b].u > views[a].u ? b : a)), [views]);
  const rates = useMemo(() => (live ? edgeRates(sim, filters) : null), [live, sim, filters]);

  const incidentsByZone = useMemo(() => {
    const out: Partial<Record<ZoneId, { faults: number; maintenance: number }>> = {};
    if (!live) return out;
    for (const i of sim.incidents) {
      if (i.resolvedAt !== null || i.status === 'resolved') continue;
      const e = (out[i.zone] ??= { faults: 0, maintenance: 0 });
      if (i.planned) e.maintenance += 1;
      else e.faults += 1;
    }
    return out;
  }, [live, sim.incidents]);

  // Verfolgte Strecke als Folge von Schema-Knoten
  const routeKeys = useMemo(() => {
    if (!route) return null;
    const keys: Key[] = [];
    for (const n of route.nodes) {
      const k = keyOfNode(n);
      if (keys[keys.length - 1] !== k) keys.push(k);
    }
    const edges = new Set(keys.slice(0, -1).map((k, i) => `${k}>${keys[i + 1]}`));
    return { nodes: new Set<Key>(keys), edges };
  }, [route]);
  const routeZone = routeAt ? keyOfNode(routeAt) : null;

  const visible = (id: string) => (EDGE_CLASSES[id] ?? []).some((c) => filters[c]);
  const lineState = (id: string, zone: ZoneId): FlowState | 'dim' => {
    if (routeKeys) return routeKeys.edges.has(id) ? 'active' : 'dim';
    if (!visible(id)) return 'dim';
    return edgeState(zone, views);
  };

  const summary = useMemo(() => {
    const blocked = BOARD_ZONES.filter((z) => edgeState(z, views) === 'blocked');
    const delayed = BOARD_ZONES.filter((z) => edgeState(z, views) === 'high');
    const names = (zs: ZoneId[]) => zs.map((z) => ZONE_BY_ID[z].name).join(', ');
    const flow = blocked.length
      ? { status: 'critical' as Status, text: `Zulauf blockiert: ${names(blocked)}.` }
      : delayed.length
        ? { status: 'warn' as Status, text: `Zulauf verzögert: ${names(delayed)}.` }
        : { status: 'ok' as Status, text: 'Alle Förderwege laufen normal.' };
    const faults = Object.values(incidentsByZone).reduce((a, x) => a + (x?.faults ?? 0), 0);
    return { flow, faults, engpass: `Engpass: ${ZONE_BY_ID[bottleneck].name} mit ${fmtPct(views[bottleneck].u * 100, 0)} Auslastung.` };
  }, [views, bottleneck, incidentsByZone]);

  const nextCutoff = (channel: 'online' | 'store') => {
    if (!live) return null;
    const now = minuteOfDay(sim.now);
    const tours = sim.tours.filter((t) => t.channel === channel && !t.departed).sort((a, b) => ((a.cutoffMin - now + 1440) % 1440) - ((b.cutoffMin - now + 1440) % 1440));
    const t = tours[0];
    if (!t) return null;
    const m = t.cutoffMin % 1440;
    return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')} Uhr`;
  };

  const rate = (id: string, unit: string) => (rates && rates[id] !== undefined ? `${fmtInt(rates[id])} ${unit}` : null);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Großes Flussbild: Hauptprozess und Retourenprozess"
      className="fixed inset-0 z-50 flex flex-col overflow-hidden bg-[#081120] p-2"
    >
      {/* Kopfzeile */}
      <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1.5 border-b border-line px-4 py-2">
        <h2 className="flex items-center gap-2 text-[15px] font-semibold">
          <Workflow className="size-[18px] text-mute" aria-hidden />
          Großes Flussbild: Hauptprozess und Retourenprozess
        </h2>
        <p className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-0.5 text-[13px]">
          <StatusTag status={summary.flow.status} label={summary.flow.text} />
          <span className="text-mute">{summary.engpass}</span>
          {live && <span className="text-mute">{summary.faults === 0 ? 'Keine Störung aktiv.' : `${summary.faults} ${summary.faults === 1 ? 'Störung' : 'Störungen'} aktiv.`}</span>}
        </p>
        <div className="flex shrink-0 items-center gap-2">
          <span className={cx('inline-flex h-[26px] items-center gap-1.5 rounded-md border px-2 text-[12.5px] font-medium', live ? 'border-line2 text-ink' : 'border-[rgb(35_137_255_/_0.5)] text-[#9fd0ff]')}>
            <span className={cx('size-2 rounded-full', live ? 'bg-ok' : 'bg-primary')} />
            {live ? `Live · ${fmtTime(time)} Uhr` : `Rückblick · ${fmtTime(time)} Uhr`}
          </span>
          <DemoTag />
          <button ref={closeRef} type="button" className="btn !h-[26px] !px-2 text-[12.5px]" onClick={onClose} title="Großes Flussbild schließen (Esc)">
            <X className="size-4" aria-hidden /> Schließen
          </button>
        </div>
      </div>

      {/* Schema */}
      <div
        ref={areaRef}
        className="relative min-h-0 flex-1"
        onClick={() => onSelect(null)}
      >
        {scale > 0 && (
          <div
            className="absolute left-1/2 top-1/2"
            style={{ width: W, height: H, transform: `translate(-50%, -50%) scale(${scale})`, transformOrigin: '50% 50%' }}
          >
            <svg width={W} height={H} className="absolute inset-0" aria-hidden>
              <defs>
                {(Object.keys(LINE_COLOR) as (FlowState | 'dim')[]).map((k) => (
                  <marker key={k} id={`fb-arrow-${k}`} viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="11" markerHeight="11" markerUnits="userSpaceOnUse" orient="auto">
                    <path d="M0,0 L10,5 L0,10 z" fill={LINE_COLOR[k]} />
                  </marker>
                ))}
              </defs>
              {TRUNKS.map((t) => {
                const st: FlowState | 'dim' = routeKeys
                  ? (t.edges.some((e) => routeKeys.edges.has(e)) ? 'active' : 'dim')
                  : t.edges.some(visible) ? edgeState(t.state, views) : 'dim';
                return <FlowLine key={t.id} d={t.d} state={st} arrow={false} />;
              })}
              {EDGES.map((e) => <FlowLine key={e.id} d={e.d} state={lineState(e.id, e.state)} arrow={e.arrow} thin={e.thin} />)}
            </svg>

            {/* Außenanschlüsse mit Menge pro Stunde (live) */}
            <Endpoint x={10} y={h('inbound')} align="left" title="Anlieferung" value={rate('ext:truck_in>inbound', 'Behälter/h')} />
            <Endpoint x={W - 10} y={RT_IN_Y} align="right" title="Rücksendungen" value={rate('ext:rt_truck>returns', 'Retouren/h')} />
            <Endpoint x={W - 10} y={RT_BLOCK_Y} align="right" title="Sperrlager" value={rate('returns>ext:rt_block', 'Retouren/h')} />
            {(['manual>autostore', 'manual>akl'] as const).map((id) => (
              <span
                key={id}
                className={cx('absolute text-center text-[11.5px] leading-tight text-mute', !filters.transfer && 'opacity-40')}
                style={{ left: id === 'manual>autostore' ? right('autostore') : right('manual'), top: h('manual') + 20, width: COL[1] - COL[0] - CW }}
              >
                Umlagerung
              </span>
            ))}

            {BOARD_ZONES.map((z) => (
              <ZoneCard
                key={z}
                zone={z}
                view={views[z]}
                cap={live ? sim.zones[z].effCapacity * ZONE_BY_ID[z].unitFactor : undefined}
                bottleneck={z === bottleneck}
                selected={selected === z}
                onRoute={routeKeys ? routeKeys.nodes.has(z) : null}
                current={routeZone === z}
                incidents={incidentsByZone[z]}
                onClick={() => onSelect(selected === z ? null : z)}
              />
            ))}

            <ExitCard
              y={EXIT.ship} title="Paketdienst" sub="Online-Aufträge"
              rate={rates?.['shipping>ext:ship']} cutoff={nextCutoff('online')}
              dim={routeKeys ? !routeKeys.nodes.has('ext:ship') : !filters.online}
            />
            <ExitCard
              y={EXIT.ship_s} title="Filialtour" sub="Filialaufträge"
              rate={rates?.['shipping>ext:ship_s']} cutoff={nextCutoff('store')}
              dim={routeKeys ? !routeKeys.nodes.has('ext:ship_s') : !filters.store}
            />
          </div>
        )}
      </div>

      {selected && (
        <ZoneDetail zone={selected} sim={sim} view={views[selected]} live={live} onClose={() => onSelect(null)} onShow3D={onShow3D} />
      )}

      {/* Legende */}
      <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1 border-t border-line px-4 py-1.5 text-[12.5px] text-mute">
        <span className="flex items-center gap-2.5">
          {(['ok', 'warn', 'critical', 'maintenance'] as Status[]).map((s) => <StatusTag key={s} status={s} />)}
        </span>
        <span className="flex items-center gap-2.5">
          {(['normal', 'high', 'blocked'] as FlowState[]).map((s) => (
            <span key={s} className="flex items-center gap-1.5"><LineSwatch color={LINE_COLOR[s]} dashed={s !== 'blocked'} />{STATE_TEXT[s]}</span>
          ))}
          {route && <span className="flex items-center gap-1.5"><LineSwatch color={LINE_COLOR.active} dashed />{STATE_TEXT.active}</span>}
        </span>
        <span className="flex items-center gap-1.5">
          <span className="rounded-full bg-ink px-2 py-px text-[11px] font-bold tracking-wide text-bg">ENGPASS</span>
          höchste Auslastung
        </span>
        <span>Prozent: Ist-Durchsatz im Verhältnis zur verfügbaren Kapazität. Darunter: Durchsatz pro Stunde, Ist von möglich. Bereich anklicken für Details.</span>
      </div>
    </div>
  );
}

/* ---------- Bausteine ---------- */

function LineSwatch({ color, dashed }: { color: string; dashed?: boolean }) {
  return (
    <svg width="22" height="6" aria-hidden>
      <line x1="1" x2="21" y1="3" y2="3" stroke={color} strokeWidth="3" strokeDasharray={dashed ? '6 3' : undefined} strokeLinecap="round" />
    </svg>
  );
}

function FlowLine({ d, state, arrow, thin }: { d: string; state: FlowState | 'dim'; arrow: boolean; thin?: boolean }) {
  const moving = state === 'normal' || state === 'active' ? 'flow-run' : state === 'high' ? 'flow-slow' : undefined;
  return (
    <path
      d={d}
      fill="none"
      stroke={LINE_COLOR[state]}
      strokeWidth={thin ? 2.5 : state === 'active' ? 5 : 3.5}
      strokeDasharray={state === 'blocked' ? undefined : '10 6'}
      className={moving}
      opacity={state === 'dim' ? 0.55 : 1}
      markerEnd={arrow ? `url(#fb-arrow-${state})` : undefined}
    />
  );
}

function Endpoint({ x, y, align, title, value }: { x: number; y: number; align: 'left' | 'right'; title: string; value: string | null }) {
  const pos = align === 'left' ? { left: x } : { right: W - x };
  return (
    <>
      <span className={cx('absolute whitespace-nowrap text-[13.5px] font-semibold text-ink', align === 'right' && 'text-right')} style={{ ...pos, top: y - 21 }}>{title}</span>
      {value && <span className={cx('tnum absolute whitespace-nowrap text-[12px] text-mute', align === 'right' && 'text-right')} style={{ ...pos, top: y + 4 }}>{value}</span>}
    </>
  );
}

function ZoneCard({
  zone, view, cap, bottleneck, selected, onRoute, current, incidents, onClick,
}: {
  zone: ZoneId;
  view: ZoneView;
  cap: number | undefined;
  bottleneck: boolean;
  selected: boolean;
  /** null: keine Strecke verfolgt; sonst ob der Bereich auf der Strecke liegt. */
  onRoute: boolean | null;
  current: boolean;
  incidents?: { faults: number; maintenance: number };
  onClick: () => void;
}) {
  const def = ZONE_BY_ID[zone];
  const u = view.u;
  // Verfügbare Kapazität: live aus der Simulation, im Rückblick aus Durchsatz und Auslastung zurückgerechnet.
  const capacity = cap ?? (u > 0.02 ? view.tp / u : def.capacity * def.unitFactor * view.af);
  const unitBase = def.unit.replace('/h', '');
  const dim = onRoute === false;
  const tip = `${def.name} – ${STATUS_LABEL[view.st]}\nAuslastung ${fmtPct(u * 100, 0)}\nDurchsatz pro Stunde: ${fmtInt(view.tp)} von ${fmtInt(capacity)} möglichen ${unitBase}\nRückstau: ${fmtInt(view.q * def.unitFactor)} ${unitBase}\nKlicken für Details`;
  return (
    <button
      type="button"
      onClick={(e) => { e.stopPropagation(); onClick(); }}
      title={tip}
      aria-label={`${def.name}: ${STATUS_LABEL[view.st]}, Auslastung ${Math.round(u * 100)} Prozent. Details anzeigen.`}
      aria-pressed={selected}
      className={cx('absolute flex flex-col rounded-[12px] border bg-card text-left transition-[opacity,box-shadow] hover:brightness-110', dim && 'opacity-45')}
      style={{
        left: POS[zone].x, top: POS[zone].y, width: CW, height: CH, padding: '8px 12px 9px 16px',
        borderColor: selected ? C.cyan : bottleneck || current ? C.primary : 'rgba(126,160,214,0.22)',
        borderWidth: selected || bottleneck || current ? 2 : 1,
        boxShadow: selected ? `0 0 0 4px ${C.cyan}33` : current ? `0 0 0 5px ${C.primary}40` : '0 6px 18px rgba(0,0,0,0.3)',
      }}
    >
      <span className="absolute inset-y-0 left-0 w-[5px] rounded-l-[11px]" style={{ background: STATUS_COLOR[view.st] }} aria-hidden />
      {bottleneck && (
        <span className="absolute -top-[11px] left-1/2 -translate-x-1/2 rounded-full bg-ink px-2.5 py-px text-[12px] font-bold tracking-wide text-bg shadow">ENGPASS</span>
      )}
      <span className="flex items-center justify-between gap-2">
        <span className="truncate text-[16px] font-semibold leading-tight">{def.name}</span>
        <span className="shrink-0 [&_span]:!text-[12.5px] [&_svg]:!size-[14px]"><StatusTag status={view.st} /></span>
      </span>
      <span className="mt-1 flex items-baseline gap-1">
        <span className="tnum text-[30px] font-bold leading-none tracking-tight">{fmtInt(u * 100)}</span>
        <span className="text-[16px] font-semibold">%</span>
        <span className="ml-1 text-[13px] text-mute">Auslastung</span>
        {incidents && incidents.faults > 0 ? (
          <span className="ml-auto flex shrink-0 items-center gap-1 self-center rounded-md px-1.5 py-px text-[12px] font-semibold" style={{ color: C.danger, background: `${C.danger}1f` }}>
            <TriangleAlert className="size-3.5" aria-hidden />{incidents.faults} {incidents.faults === 1 ? 'Störung' : 'Störungen'}
          </span>
        ) : incidents && incidents.maintenance > 0 ? (
          <span className="ml-auto flex shrink-0 items-center gap-1 self-center rounded-md px-1.5 py-px text-[12px] font-semibold" style={{ color: C.maint, background: `${C.maint}24` }}>
            <Wrench className="size-3.5" aria-hidden />Wartung
          </span>
        ) : null}
      </span>
      <span className="mt-1.5 block"><Meter value={u} height={6} color={utilColor(u)} /></span>
      <span className="tnum mt-auto block truncate text-[13px] text-mute">
        <span className="text-ink">{fmtInt(view.tp)}</span> von {fmtInt(capacity)} {def.unit}
      </span>
    </button>
  );
}

function ExitCard({ y, title, sub, rate, cutoff, dim }: { y: number; title: string; sub: string; rate: number | undefined; cutoff: string | null; dim: boolean }) {
  return (
    <div
      className={cx('absolute flex flex-col justify-center rounded-[10px] border border-dashed bg-[rgb(17_30_49_/_0.55)] px-3', dim && 'opacity-45')}
      style={{ left: COL[3], top: y, width: CW, height: EXIT_H, borderColor: 'rgba(126,160,214,0.35)' }}
    >
      <span className="flex items-baseline justify-between gap-2 leading-tight">
        <span className="text-[14.5px] font-semibold">{title}</span>
        {rate !== undefined && <span className="tnum text-[12.5px] text-mute"><span className="font-semibold text-ink">{fmtInt(rate)}</span> Aufträge/h</span>}
      </span>
      <span className="truncate text-[12px] leading-tight text-mute">{sub}{cutoff ? ` · nächster Cut-off ${cutoff}` : ''}</span>
    </div>
  );
}

function ZoneDetail({ zone, sim, view, live, onClose, onShow3D }: { zone: ZoneId; sim: SimState; view: ZoneView; live: boolean; onClose: () => void; onShow3D: (zone: ZoneId, assetId?: string) => void }) {
  const def = ZONE_BY_ID[zone];
  const unit = def.unit.replace('/h', '');
  const z = sim.zones[zone];
  const capacity = live ? z.effCapacity * def.unitFactor : view.u > 0.02 ? view.tp / view.u : def.capacity * def.unitFactor * view.af;
  const equipment = EQUIPMENT_BY_ZONE[zone];
  const incidents = live ? sim.incidents.filter((i) => i.zone === zone && i.resolvedAt === null && i.status !== 'resolved') : [];
  const stats: { label: string; value: string }[] = [
    { label: 'Auslastung', value: fmtPct(view.u * 100, 0) },
    { label: 'Durchsatz pro Stunde', value: `${fmtInt(view.tp)} ${unit}` },
    { label: 'Möglich pro Stunde', value: `${fmtInt(capacity)} ${unit}` },
    { label: 'Rückstau', value: `${fmtInt(view.q * def.unitFactor)} ${unit}` },
    ...(live ? [{ label: 'Personal (Ist von Plan)', value: `${fmtInt(z.staffActual)} von ${fmtInt(z.staffPlan)}` }] : []),
  ];
  return (
    <div className="flex shrink-0 flex-wrap gap-x-6 gap-y-3 border-t border-line bg-[rgb(13_23_40_/_0.9)] px-4 py-3" onClick={(e) => e.stopPropagation()}>
      <div className="flex w-[230px] shrink-0 flex-col gap-2">
        <div className="flex items-center gap-2">
          <span className="truncate text-[16px] font-semibold">{def.name}</span>
          <StatusTag status={view.st} />
          <button type="button" className="icon-btn ml-auto !size-7" onClick={onClose} aria-label="Details schließen" title="Details schließen"><X className="size-4" /></button>
        </div>
        <button type="button" className="btn btn-primary self-start" onClick={() => onShow3D(zone)}>
          <Box className="size-4" />Im 3D-Modell zeigen
        </button>
        {incidents.slice(0, 2).map((i) => (
          <button key={i.id} type="button" onClick={() => onShow3D(zone, i.assetId)} className="row-hover -mx-1 flex items-center gap-1.5 rounded-md px-1 py-0.5 text-left text-[12.5px]" title="Betroffene Anlage im 3D-Modell zeigen">
            {i.planned ? <Wrench className="size-3.5 shrink-0 text-maint" aria-hidden /> : <TriangleAlert className="size-3.5 shrink-0" style={{ color: STATUS_COLOR[i.priority === 'critical' || i.priority === 'high' ? 'critical' : 'warn'] }} aria-hidden />}
            <span className="truncate">{i.title}</span>
          </button>
        ))}
      </div>
      <dl className="grid min-w-[300px] flex-1 grid-cols-[repeat(auto-fill,minmax(150px,1fr))] content-start gap-x-4 gap-y-2">
        {stats.map((s) => (
          <div key={s.label}>
            <dt className="label">{s.label}</dt>
            <dd className="tnum text-[16px] font-semibold">{s.value}</dd>
          </div>
        ))}
      </dl>
      <div className="min-w-[280px] flex-1">
        <div className="label mb-1">Auslastung der Anlagen in diesem Bereich</div>
        {live ? (
          <ul className="grid grid-cols-[repeat(auto-fill,minmax(210px,1fr))] gap-x-4 gap-y-1.5">
            {equipment.map((e) => {
              const a = sim.assets[e.id];
              if (!a) return null;
              return (
                <li key={e.id}>
                  <button type="button" className="row-hover -mx-1 block w-[calc(100%+8px)] rounded-md px-1 py-0.5 text-left" onClick={() => onShow3D(zone, e.id)} title="Anlage im 3D-Modell zeigen">
                    <Meter value={a.utilization} height={5} color={utilColor(a.utilization)} label={<span className="flex items-center gap-1.5"><span className="size-2 shrink-0 rounded-full" style={{ background: STATUS_COLOR[a.status] }} />{e.name}</span>} right={fmtPct(a.utilization * 100, 0)} />
                  </button>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="text-[13px] text-mute">Im Rückblick werden nur die Werte des Bereichs gezeigt. Für die Anlagen auf „Live“ wechseln.</p>
        )}
      </div>
    </div>
  );
}
