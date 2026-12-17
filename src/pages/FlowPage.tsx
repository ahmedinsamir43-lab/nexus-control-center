/**
 * Material Flow: Warenfluss durch das Distributionszentrum verfolgen –
 * Filter je Flussart, Zeitregler (live / Rückblick / historische Simulation) und Streckenverfolgung.
 */
import { useEffect, useMemo, useState } from 'react';
import { ArrowRight, ChevronRight, History, Pause, Play, Route as RouteIcon, Workflow, X } from 'lucide-react';
import { LineChart } from '../components/charts';
import { TwinView } from '../components/twin/TwinView';
import { Chip, DemoTag, Legend, Panel, Segmented, StatusDot, cx } from '../components/ui';
import { FLOW_LABEL, MAIN_PROCESS, NODE_BY_ID, RETURNS_PROCESS, TRACE_NODES, findRoute } from '../data/flows';
import { ZONE_BY_ID } from '../data/layout';
import { STATUS_RANK, type ZoneView } from '../domain/selectors';
import type { FlowClass, FlowState, Status, TimeMode, ZoneId } from '../domain/types';
import { C, CHANNEL_COLOR, FLOW_COLOR } from '../lib/colors';
import { fmtDateTime, fmtDuration, fmtInt, fmtPct, fmtTime } from '../lib/format';
import { edgeState } from '../scene/FlowLayer';
import { currentFlowFrame, useNexus, windowSnapshots } from '../store/useNexus';

const FILTERS: FlowClass[] = ['online', 'store', 'returns', 'transfer', 'inbound'];
const TIME_OPTIONS: { value: TimeMode; label: string; title: string }[] = [
  { value: 'live', label: 'Live', title: 'Aktueller Zustand' },
  { value: '15m', label: '15 min', title: 'Letzte 15 Minuten' },
  { value: '1h', label: '1 h', title: 'Letzte Stunde' },
  { value: 'shift', label: 'Schicht', title: 'Letzte Schicht (8 Stunden)' },
  { value: 'sim', label: 'Simulation', title: 'Historische Simulation' },
];
const STATE_LABEL: Record<FlowState, string> = { normal: 'läuft normal', active: 'läuft normal', high: 'verzögert', blocked: 'blockiert' };
const STATE_STATUS: Record<FlowState, Status> = { normal: 'ok', active: 'ok', high: 'warn', blocked: 'critical' };

/** Verweildauer an einer Station inklusive Rückstau (Minuten). */
function dwellMin(nodeId: string, views: Record<ZoneId, ZoneView>): { base: number; wait: number } {
  const n = NODE_BY_ID[nodeId];
  const v = views[n.zone];
  const overload = n.dwellMin * 3 * Math.max(0, v.u - 0.9);
  const queue = v.tp > 1 ? Math.min(240, (v.q / v.tp) * 60) : 0;
  return { base: n.dwellMin, wait: n.dwellMin > 0 ? overload + queue * 0.6 : 0 };
}

function ProcessChain({ title, steps, views, onSelect }: { title: string; steps: typeof MAIN_PROCESS; views: Record<ZoneId, ZoneView>; onSelect: (zone: ZoneId) => void }) {
  return (
    <div className="min-w-0">
      <div className="label mb-1">{title} · Auslastung je Station</div>
      <ol className="flex items-stretch gap-1 overflow-x-auto pb-1">
        {steps.map((s, i) => {
          const worst = s.zones.reduce<Status>((w, z) => (STATUS_RANK[views[z].st] < STATUS_RANK[w] ? views[z].st : w), 'ok');
          const util = Math.max(...s.zones.map((z) => views[z].u));
          return (
            <li key={s.step} className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                onClick={() => onSelect(NODE_BY_ID[s.node].zone)}
                className="row-hover flex h-full flex-col rounded-lg border border-line px-2.5 py-1 text-left"
                style={{ borderColor: worst === 'ok' ? undefined : worst === 'critical' ? 'rgb(240 68 82 / 0.6)' : 'rgb(245 166 35 / 0.6)' }}
                title={`${s.step}: Auslastung ${fmtPct(util * 100, 0)} – im 3D-Modell anzeigen`}
              >
                <span className="flex items-center gap-1.5 whitespace-nowrap text-[13px] font-medium"><StatusDot status={worst} pulse size={8} />{s.step}</span>
                <span className="label tnum whitespace-nowrap pl-[14px]">{fmtPct(util * 100, 0)}</span>
              </button>
              {i < steps.length - 1 && <ArrowRight className="size-3.5 shrink-0 text-dim" aria-hidden />}
            </li>
          );
        })}
      </ol>
    </div>
  );
}

export default function FlowPage() {
  const sim = useNexus((s) => s.sim);
  const flow = useNexus((s) => s.flow);
  const scenario = useNexus((s) => s.scenario);
  const setFlow = useNexus((s) => s.setFlow);
  const toggleFilter = useNexus((s) => s.toggleFilter);
  const ensureScenario = useNexus((s) => s.ensureScenario);
  const selectZone = useNexus((s) => s.selectZone);
  const selectAsset = useNexus((s) => s.selectAsset);
  const [from, setFrom] = useState('we');
  const [to, setTo] = useState('ship');
  const [progress, setProgress] = useState(0);

  const frame = useMemo(() => currentFlowFrame({ sim, flow, scenario }), [sim, flow, scenario]);
  const snaps = useMemo(() => windowSnapshots(sim, flow.timeMode, scenario), [sim, flow.timeMode, scenario]);
  const cursorIdx = snaps.length ? Math.round(flow.cursor * (snaps.length - 1)) : 0;

  // Beim Verlassen der Seite zurück in den Live-Modus – die anderen Ansichten zeigen immer den aktuellen Zustand.
  useEffect(() => () => useNexus.getState().setFlow({ timeMode: 'live', playing: false, cursor: 1, trace: null }), []);

  // Wiedergabe im Rückblick
  useEffect(() => {
    if (!flow.playing || snaps.length < 2) return;
    const id = window.setInterval(() => {
      const st = useNexus.getState().flow;
      const next = st.cursor + 1 / (snaps.length - 1);
      if (next >= 1) useNexus.getState().setFlow({ cursor: 1, playing: false });
      else useNexus.getState().setFlow({ cursor: next });
    }, snaps.length > 200 ? 90 : 350);
    return () => window.clearInterval(id);
  }, [flow.playing, snaps.length]);

  const setMode = (mode: TimeMode) => {
    if (mode === 'sim') ensureScenario();
    setFlow({ timeMode: mode, cursor: mode === 'live' ? 1 : 0, playing: mode !== 'live' });
  };

  const route = useMemo(() => (flow.trace ? findRoute(flow.trace.from, flow.trace.to) : null), [flow.trace]);
  const candidate = useMemo(() => findRoute(from, to), [from, to]);

  const routeInfo = useMemo(() => {
    if (!route) return null;
    let total = 0;
    const lengths = route.edges.map((e) => e.length);
    const sum = lengths.reduce((a, b) => a + b, 0) || 1;
    let acc = 0;
    const rows = route.nodes.map((id, i) => {
      const d = dwellMin(id, frame.zones);
      const edge = route.edges[i - 1];
      const st: FlowState = edge ? edgeState(edge.zone, frame.zones) : 'normal';
      const travel = edge ? (edge.length * 2) / 0.5 / 60 / (st === 'blocked' ? 0.1 : st === 'high' ? 0.5 : 1) : 0;
      if (edge) acc += edge.length;
      total += travel + d.base + d.wait;
      return { id, node: NODE_BY_ID[id], travel, ...d, state: st, at: acc / sum, eta: total };
    });
    return { rows, total };
  }, [route, frame.zones]);

  const current = useMemo(() => {
    if (!routeInfo || routeInfo.rows.length < 2) return null;
    const idx = Math.max(1, routeInfo.rows.findIndex((r) => r.at >= progress));
    return { fromRow: routeInfo.rows[idx - 1], toRow: routeInfo.rows[idx] };
  }, [routeInfo, progress]);

  const chartLabels = snaps.map((s) => fmtTime(s.t));
  const markers = flow.timeMode === 'sim' && scenario
    ? scenario.events.map((ev) => ({ index: Math.max(0, snaps.findIndex((s) => s.t >= ev.t)), label: ev.label, color: C.danger }))
    : flow.timeMode !== 'live'
      ? sim.incidents.filter((i) => !i.planned && snaps.length && i.ts >= snaps[0].t).map((i) => ({ index: Math.max(0, snaps.findIndex((s) => s.t >= i.ts)), label: `${i.title} (${fmtTime(i.ts)})`, color: C.warn }))
      : [];

  const blocked = (Object.keys(frame.zones) as ZoneId[]).filter((z) => edgeState(z, frame.zones) !== 'normal');

  return (
    <div className="flex h-full gap-3 p-3">
      <div className="flex min-w-0 flex-1 flex-col gap-3">
        <TwinView title="Material Flow – Warenfluss im Distributionszentrum" showFlow className="min-h-0 flex-1" onTraceProgress={setProgress} />
        <Panel className="shrink-0" bodyClassName="!pt-3 flex flex-col gap-2.5">
          <ProcessChain title="Hauptprozess" steps={MAIN_PROCESS} views={frame.zones} onSelect={selectZone} />
          <ProcessChain title="Retourenprozess" steps={RETURNS_PROCESS} views={frame.zones} onSelect={selectZone} />
        </Panel>
      </div>

      <div className="scroll-y flex w-[400px] shrink-0 flex-col gap-3 max-[1500px]:w-[340px]">
        <Panel title="Zeitraum" icon={<History />} action={<DemoTag />} className="shrink-0">
          <Segmented ariaLabel="Zeitraum" size="sm" value={flow.timeMode} onChange={setMode} options={TIME_OPTIONS} />
          {flow.timeMode === 'live' ? (
            <p className="label mt-2.5">Die Ansicht zeigt den aktuellen Zustand ({fmtTime(sim.now)} Uhr). Für einen Rückblick ein Zeitfenster wählen.</p>
          ) : (
            <div className="mt-2.5">
              {flow.timeMode === 'sim' && scenario && (
                <p className="mb-2 text-[13px] leading-snug"><span className="font-semibold">{scenario.title}.</span> <span className="text-mute">{scenario.description}</span></p>
              )}
              <div className="flex items-center gap-2">
                <button type="button" className="btn !px-2" onClick={() => setFlow({ playing: !flow.playing, cursor: flow.cursor >= 1 ? 0 : flow.cursor })} aria-label={flow.playing ? 'Wiedergabe anhalten' : 'Wiedergabe starten'}>
                  {flow.playing ? <Pause className="size-4" /> : <Play className="size-4" />}
                </button>
                <input
                  type="range" min={0} max={Math.max(1, snaps.length - 1)} step={1} value={cursorIdx} aria-label="Zeitpunkt"
                  onChange={(e) => setFlow({ cursor: Number(e.target.value) / Math.max(1, snaps.length - 1), playing: false })}
                  className="min-w-0 flex-1 accent-[#2389ff]"
                />
                <span className="tnum w-[88px] shrink-0 text-right text-[13px] font-semibold">{frame.snapshot ? fmtDateTime(frame.snapshot.t) : ''}</span>
              </div>
              {snaps.length > 1 && (
                <>
                  <LineChart
                    className="mt-1" height={118} yTicks={2} labels={chartLabels} cursor={cursorIdx} markers={markers}
                    onScrub={(i) => setFlow({ cursor: i / (snaps.length - 1), playing: false })}
                    format={(v) => `${fmtInt(v)}/h`}
                    series={[
                      { name: 'Plan', color: C.mute, data: snaps.map((s) => s.plan), dashed: true },
                      { name: 'Durchsatz', color: C.primary, data: snaps.map((s) => s.throughput), area: true },
                    ]}
                  />
                  <Legend className="mt-1" items={[{ label: 'Durchsatz', color: C.primary, value: frame.snapshot ? `${fmtInt(frame.snapshot.throughput)}/h` : undefined }, { label: 'Plan', color: C.mute, dashed: true }, { label: 'Versandrückstand', color: 'transparent', value: frame.snapshot ? fmtInt(frame.snapshot.shipBacklog) : undefined }]} />
                </>
              )}
            </div>
          )}
        </Panel>

        <Panel title="Materialflüsse" icon={<Workflow />} className="shrink-0">
          <div className="flex flex-wrap gap-1.5">
            {FILTERS.map((c) => <Chip key={c} active={flow.filters[c]} color={CHANNEL_COLOR[c]} onClick={() => toggleFilter(c)}>{FLOW_LABEL[c]}</Chip>)}
          </div>
          <div className="mt-2.5 border-t border-line pt-2.5">
            {blocked.length === 0 ? (
              <p className="flex items-center gap-2 text-[13px]"><StatusDot status="ok" />Alle Strecken laufen normal.</p>
            ) : (
              <ul className="space-y-1">
                {blocked.map((z) => {
                  const st = edgeState(z, frame.zones);
                  return (
                    <li key={z}>
                      <button type="button" onClick={() => selectZone(z)} className="row-hover -mx-1.5 flex w-[calc(100%+12px)] items-center gap-2 rounded-md px-1.5 py-1 text-left text-[13px]">
                        <span className="h-[3px] w-4 shrink-0 rounded-full" style={{ background: FLOW_COLOR[st] }} />
                        <span className="min-w-0 flex-1 truncate">Zulauf {ZONE_BY_ID[z].name}</span>
                        <span className="text-mute">{st === 'blocked' ? 'blockiert' : 'erhöhte Auslastung'}</span>
                        <span className="tnum w-14 text-right">{fmtInt(frame.zones[z].q)}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </Panel>

        <Panel title="Streckenverfolgung" icon={<RouteIcon />} className="min-h-[220px] flex-1" bodyClassName="flex flex-col">
          <div className="grid shrink-0 grid-cols-[1fr_auto_1fr] items-end gap-2">
            <label className="min-w-0">
              <span className="label">Start</span>
              <select className="input mt-0.5 w-full" value={from} onChange={(e) => setFrom(e.target.value)}>
                {TRACE_NODES.map((n) => <option key={n.id} value={n.id}>{n.label}</option>)}
              </select>
            </label>
            <ArrowRight className="mb-2 size-4 text-dim" aria-hidden />
            <label className="min-w-0">
              <span className="label">Ziel</span>
              <select className="input mt-0.5 w-full" value={to} onChange={(e) => setTo(e.target.value)}>
                {[...TRACE_NODES, NODE_BY_ID.ship, NODE_BY_ID.ship_s].map((n) => <option key={n.id} value={n.id}>{n.label}</option>)}
              </select>
            </label>
          </div>
          <div className="mt-2 flex shrink-0 items-center gap-2">
            <button type="button" className="btn btn-primary" disabled={!candidate} onClick={() => { setProgress(0); setFlow({ trace: { from, to } }); }}>
              <RouteIcon className="size-4" />Materialfluss anzeigen
            </button>
            {flow.trace && <button type="button" className="btn" onClick={() => setFlow({ trace: null })}><X className="size-4" />Zurücksetzen</button>}
          </div>
          {!candidate && <p className="mt-2 shrink-0 text-[13px] text-warn">Zwischen diesen Stationen gibt es keinen Förderweg in dieser Richtung.</p>}

          {routeInfo && current ? (
            <div className="mt-3 flex min-h-0 flex-1 flex-col">
              <div className="shrink-0 rounded-lg border border-line2 bg-[rgb(35_137_255_/_0.08)] px-3 py-2">
                <div className="label">Status der verfolgten Einheit</div>
                <div className="mt-0.5 flex items-center gap-2 text-[14px] font-semibold">
                  <StatusDot status={STATE_STATUS[current.toRow.state]} pulse />
                  <span className="truncate">{current.fromRow.node.step} → {current.toRow.node.step}</span>
                </div>
                <div className="label">Transport {STATE_LABEL[current.toRow.state]} · Gesamtdauer der Strecke ca. {fmtDuration(routeInfo.total)}</div>
              </div>
              <ol className="scroll-y -mx-2 mt-2 flex-1">
                {routeInfo.rows.map((r, i) => {
                  const passed = progress >= r.at && i < routeInfo.rows.length - 1;
                  const st = frame.zones[r.node.zone].st;
                  return (
                    <li key={r.id}>
                      <button
                        type="button"
                        onClick={() => (r.node.equipment ? selectAsset(r.node.equipment) : selectZone(r.node.zone))}
                        className={cx('row-hover flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left', current.toRow.id === r.id && 'bg-[rgb(35_137_255_/_0.12)]')}
                        title="Station im 3D-Modell anzeigen"
                      >
                        <span className={cx('grid size-5 shrink-0 place-items-center rounded-full border text-[11px] font-semibold', passed ? 'border-primary bg-primary text-white' : 'border-line2 text-mute')}>{i + 1}</span>
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center gap-1.5 truncate text-[13.5px] font-medium"><StatusDot status={st} size={7} />{r.node.label}</span>
                          <span className="label tnum block truncate">
                            {r.node.external ? 'außerhalb des Lagers' : `Verweilzeit ${fmtDuration(r.base)}${r.wait >= 1 ? ` + ${fmtDuration(r.wait)} Rückstau` : ''}`}
                          </span>
                        </span>
                        <span className="tnum shrink-0 text-[12.5px] text-mute">+{fmtDuration(r.eta)}</span>
                        <ChevronRight className="size-4 shrink-0 text-dim" aria-hidden />
                      </button>
                    </li>
                  );
                })}
              </ol>
            </div>
          ) : (
            <p className="label mt-3">Start und Ziel wählen und den Materialfluss anzeigen. Die Strecke wird im Modell blau hervorgehoben, eine verfolgte Einheit fährt sie ab. Stationen in der Liste lassen sich anklicken.</p>
          )}
        </Panel>
      </div>
    </div>
  );
}
