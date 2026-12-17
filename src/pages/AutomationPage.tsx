/**
 * Automation – Anlagenmonitoring.
 * Kennzahlen, Systemübersicht, AutoStore- und Fördertechnik-Detail sowie die Anlagentabelle
 * mit Auslastungsverlauf. Alle Werte stammen aus der Simulation (Demo-Daten).
 */
import { useMemo, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Activity, Bot, Boxes, Cuboid, Grid3x3, Shirt, Table2, Warehouse, Workflow } from 'lucide-react';
import { LineChart } from '../components/charts';
import { Chip, Delta, Empty, Meter, PageHeader, Panel, Segmented, Stat, StatusDot, StatusTag, cx, utilColor } from '../components/ui';
import { EQUIPMENT, EQUIPMENT_BY_ID, SYSTEM_LABEL, ZONE_BY_ID } from '../data/layout';
import { STATUS_LABEL, STATUS_RANK, equipmentRows, kpiDelta, systemStatus, type AssetRow } from '../domain/selectors';
import type { AssetState, ComponentDef, SystemGroup } from '../domain/types';
import { C } from '../lib/colors';
import { fmt1, fmtDateTime, fmtInt, fmtPct, fmtShare, fmtTime } from '../lib/format';
import { useSize } from '../lib/useSize';
import { selectedEquipment, useNexus } from '../store/useNexus';

type SystemFilter = 'all' | SystemGroup;

const SYSTEM_ICON: Record<SystemGroup, typeof Boxes> = {
  autostore: Grid3x3, conveyor: Workflow, hanging: Shirt, agv: Bot, akl: Warehouse, manual: Boxes,
};

const FILTER_OPTIONS: { value: SystemFilter; label: string }[] = [
  { value: 'all', label: 'Alle' },
  { value: 'autostore', label: 'AutoStore' },
  { value: 'conveyor', label: 'Fördertechnik' },
  { value: 'hanging', label: 'Hängeförderer' },
  { value: 'agv', label: 'FTS / AGV' },
  { value: 'akl', label: 'AKL' },
  { value: 'manual', label: 'Manuell' },
];

const mean = (values: number[]) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0);
const unitOf = (row: AssetRow) => row.unit.replace('/h', '');
/** Rückstau vor der Anlage in der Anzeigeeinheit ihres Bereichs. */
const backlogOf = (row: AssetRow) => row.backlog * ZONE_BY_ID[row.def.zone].unitFactor;
const isConspicuous = (row: AssetRow) => row.status !== 'ok';

const onEnter = (fn: () => void) => (e: KeyboardEvent) => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    fn();
  }
};

/** Die Anlage, deren Verlauf beim Öffnen der Seite gezeigt wird: Auswahl aus der 3D-Ansicht, sonst die auffälligste. */
function initialFocus(): string {
  const st = useNexus.getState();
  const picked = selectedEquipment(st.selection);
  if (picked) return picked.id;
  const rows = equipmentRows(st.sim).filter((r) => r.def.system !== 'manual');
  rows.sort((a, b) => STATUS_RANK[a.status] - STATUS_RANK[b.status] || b.utilization - a.utilization);
  return rows[0]?.def.id ?? EQUIPMENT[0].id;
}

function Kpi({ children }: { children: ReactNode }) {
  return <div className="min-w-0 2xl:border-l 2xl:border-line 2xl:pl-4 2xl:first:border-0 2xl:first:pl-0">{children}</div>;
}

export default function AutomationPage() {
  const sim = useNexus((s) => s.sim);
  const selectAsset = useNexus((s) => s.selectAsset);
  const setView = useNexus((s) => s.setView);

  const [system, setSystem] = useState<SystemFilter>('all');
  const [onlyIssues, setOnlyIssues] = useState(false);
  const [focusId, setFocusId] = useState<string>(initialFocus);

  const openInTwin = (assetId: string) => {
    selectAsset(assetId);
    setView('twin');
  };

  const allRows = useMemo(() => equipmentRows(sim), [sim]);
  const systems = useMemo(() => systemStatus(sim), [sim]);

  const kpi = useMemo(() => {
    const automated = allRows.filter((r) => r.def.system !== 'manual');
    return {
      utilization: mean(allRows.map((r) => r.utilization)),
      faults: allRows.filter((r) => r.status === 'critical' || r.status === 'warn').length,
      maintenance: allRows.filter((r) => r.status === 'maintenance').length,
      backlog: automated.reduce((a, r) => a + backlogOf(r), 0),
      automatedCount: automated.length,
      availabilityDelta: kpiDelta(sim, 'availability', 60).abs,
    };
  }, [allRows, sim]);

  const rows = useMemo(
    () =>
      allRows
        .filter((r) => (system === 'all' || r.def.system === system) && (!onlyIssues || isConspicuous(r)))
        .map((r, i) => ({ r, i }))
        .sort((a, b) => STATUS_RANK[a.r.status] - STATUS_RANK[b.r.status] || a.i - b.i)
        .map((x) => x.r),
    [allRows, system, onlyIssues],
  );

  const conveyors = useMemo(() => allRows.filter((r) => r.def.system === 'conveyor'), [allRows]);

  const autostore = useMemo(() => {
    const withState = (c: ComponentDef) => ({ def: c, st: sim.assets[c.id] });
    const robots = EQUIPMENT_BY_ID['as-robots'].components.map(withState);
    const ports = EQUIPMENT_BY_ID['as-ports'].components.map(withState);
    return {
      robots,
      ports,
      robotsReady: robots.filter((r) => r.st.status === 'ok').length,
      robotAvailability: mean(robots.map((r) => r.st.availability)),
      portUtilization: mean(ports.map((p) => p.st.utilization)),
      bins: sim.zones.autostore.throughput * ZONE_BY_ID.autostore.unitFactor,
      gridUtilization: sim.assets['as-grid'].utilization,
    };
  }, [sim]);

  const focusDef = EQUIPMENT_BY_ID[focusId] ?? EQUIPMENT[0];
  const focusState: AssetState = sim.assets[focusDef.id];
  const trend = useMemo(() => {
    const data = focusState.history.map((v) => v * 100);
    const n = data.length;
    const base = Math.floor(sim.now / 60_000) * 60_000;
    return {
      data,
      labels: data.map((_, i) => fmtTime(base - (n - 1 - i) * 60_000)),
      avg: mean(data),
      max: n ? Math.max(...data) : 0,
    };
  }, [focusState.history, sim.now]);
  const [trendRef, trendSize] = useSize<HTMLDivElement>();

  return (
    <div className="flex h-full flex-col gap-3 p-3">
      <PageHeader title="Automation" subtitle="Anlagenmonitoring: Verfügbarkeit, Auslastung, Durchsatz und Rückstau der Lager- und Fördersysteme" />

      <div className="scroll-y flex-1">
        <div className="flex flex-col gap-3 2xl:h-full 2xl:min-h-[820px]">
          {/* Kennzahlen */}
          <Panel className="shrink-0" bodyClassName="grid grid-cols-3 gap-x-4 gap-y-3 2xl:grid-cols-6">
            <Kpi>
              <Stat
                label="Anlagenverfügbarkeit"
                value={fmtPct(sim.kpis.availability)}
                delta={<Delta value={kpi.availabilityDelta} unit="Pp." />}
                sub="rollierend über die Schicht, Veränderung zu vor 1 h"
              />
            </Kpi>
            <Kpi>
              <Stat label="Technische Auslastung" value={fmtShare(kpi.utilization, 1)} sub={`Mittel über ${allRows.length} Anlagen`} />
            </Kpi>
            <Kpi>
              <Stat label="MTTR" value={fmtInt(sim.kpis.mttrMin)} unit="min" sub="mittlere Reparaturdauer" />
            </Kpi>
            <Kpi>
              <Stat label="MTBF" value={fmt1(sim.kpis.mtbfH)} unit="h" sub="mittlere Zeit zwischen Störungen" />
            </Kpi>
            <Kpi>
              <Stat
                label="Anlagen mit Störung"
                value={<span className={kpi.faults > 0 ? 'text-warn' : undefined}>{fmtInt(kpi.faults)}</span>}
                unit={`von ${allRows.length}`}
                sub={kpi.maintenance > 0 ? `zusätzlich ${kpi.maintenance} in geplanter Wartung` : 'keine geplante Wartung aktiv'}
              />
            </Kpi>
            <Kpi>
              <Stat
                label="Rückstau automatisierte Bereiche"
                value={fmtInt(kpi.backlog)}
                unit="Einheiten"
                sub={`wartend vor ${kpi.automatedCount} automatisierten Anlagen`}
              />
            </Kpi>
          </Panel>

          {/* Systeme */}
          <div className="grid shrink-0 grid-cols-5 gap-3">
            {systems.map((s) => {
              const Icon = SYSTEM_ICON[s.system];
              const active = system === s.system;
              return (
                <button
                  key={s.system}
                  type="button"
                  aria-pressed={active}
                  title={active ? 'Filter aufheben' : `Anlagentabelle auf ${s.label} filtern`}
                  onClick={() => setSystem(active ? 'all' : s.system)}
                  className={cx(
                    'panel min-w-0 px-4 py-3 text-left transition-colors hover:border-line2',
                    active && 'border-primary! bg-[rgb(35_137_255_/_0.1)]',
                  )}
                >
                  <div className="flex items-center gap-2">
                    <Icon className="size-[18px] shrink-0 text-mute" aria-hidden />
                    <span className="truncate text-[15px] font-semibold">{s.label}</span>
                    <span className="ml-auto shrink-0"><StatusTag status={s.status} /></span>
                  </div>
                  <div className="mt-2 flex items-baseline gap-1.5">
                    <span className="value-lg tnum">{fmtPct(s.availability)}</span>
                    <span className="label truncate">Verfügbarkeit</span>
                  </div>
                  <div className="mt-2">
                    <Meter value={s.utilization} color={utilColor(s.utilization)} label={<span className="text-mute">Auslastung</span>} right={<span className="text-ink">{fmtShare(s.utilization)}</span>} />
                  </div>
                  <div className="label mt-2 truncate">
                    {s.equipment} {s.equipment === 1 ? 'Anlage' : 'Anlagen'} · {s.faults === 0 ? 'keine Störung' : `${s.faults} mit Störung`}
                  </div>
                </button>
              );
            })}
          </div>

          <div className="grid gap-3 2xl:min-h-0 2xl:flex-1 2xl:grid-cols-12">
            {/* Anlagentabelle + Verlauf */}
            <div className="flex min-w-0 flex-col gap-3 2xl:col-span-8 2xl:min-h-0">
              <Panel
                title="Anlagen"
                icon={<Table2 />}
                hint={`${rows.length} von ${allRows.length}`}
                className="h-[430px] 2xl:h-auto 2xl:flex-1"
                bodyClassName="flex flex-col"
                action={
                  <>
                    <Chip active={onlyIssues} color={C.warn} onClick={() => setOnlyIssues(!onlyIssues)} title="Nur Anlagen mit Störung, Warnung oder Wartung anzeigen">
                      Nur Auffällige
                    </Chip>
                    <Segmented<SystemFilter> size="sm" ariaLabel="Anlagen nach System filtern" options={FILTER_OPTIONS} value={system} onChange={setSystem} />
                  </>
                }
              >
                {rows.length === 0 ? (
                  <Empty>
                    {onlyIssues ? 'Keine auffälligen Anlagen in dieser Auswahl. Alle Anlagen laufen im Normalbetrieb.' : 'Keine Anlagen in dieser Auswahl.'}
                  </Empty>
                ) : (
                  <div className="scroll-y -mx-1 flex-1 overflow-x-auto">
                    <table className="tbl">
                      <thead>
                        <tr>
                          <th>Anlage</th>
                          <th>Bereich</th>
                          <th>System</th>
                          <th>Status</th>
                          <th>Auslastung</th>
                          <th className="num">Durchsatz</th>
                          <th className="num">Verfügbarkeit</th>
                          <th className="num">Rückstau</th>
                          <th className="num">Letzte Wartung</th>
                        </tr>
                      </thead>
                      <tbody>
                        {rows.map((r) => {
                          const focused = r.def.id === focusDef.id;
                          return (
                            <tr
                              key={r.def.id}
                              className="clickable"
                              tabIndex={0}
                              aria-label={`${r.def.name} im 3D-Lager öffnen`}
                              onClick={() => openInTwin(r.def.id)}
                              onKeyDown={onEnter(() => openInTwin(r.def.id))}
                              onMouseEnter={() => setFocusId(r.def.id)}
                              onFocus={() => setFocusId(r.def.id)}
                            >
                              <td className={cx('font-medium', focused && 'shadow-[inset_2px_0_0_var(--color-primary)]')}>{r.def.name}</td>
                              <td className="text-mute">{ZONE_BY_ID[r.def.zone].name}</td>
                              <td className="text-mute">{SYSTEM_LABEL[r.def.system]}</td>
                              <td><StatusTag status={r.status} /></td>
                              <td>
                                <div className="flex items-center gap-2">
                                  <div className="w-24 shrink-0"><Meter value={r.utilization} color={utilColor(r.utilization)} /></div>
                                  <span className="tnum w-10 text-right">{fmtShare(r.utilization)}</span>
                                </div>
                              </td>
                              <td className="num">{fmtInt(r.throughput)} <span className="text-mute">{r.unit}</span></td>
                              <td className="num">{fmtPct(r.availability)}</td>
                              <td className="num">{fmtInt(backlogOf(r))} <span className="text-mute">{unitOf(r)}</span></td>
                              <td className="num text-mute">{fmtDateTime(sim.assets[r.def.id].lastMaintenance)}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </Panel>

              <Panel
                title="Auslastungsverlauf"
                icon={<Activity />}
                hint={`${focusDef.name} · ${ZONE_BY_ID[focusDef.zone].name} · Auslastung in %, letzte ${trend.data.length} min`}
                className="h-[230px] shrink-0 2xl:h-[224px]"
                bodyClassName="flex gap-4"
                action={
                  <button type="button" className="btn" onClick={() => openInTwin(focusDef.id)}>
                    <Cuboid className="size-4" aria-hidden /> Im 3D-Lager öffnen
                  </button>
                }
              >
                <div ref={trendRef} className="min-w-0 flex-1">
                  {trend.data.length > 1 ? (
                    <LineChart
                      height={Math.max(120, Math.floor(trendSize.height))}
                      series={[{ name: 'Auslastung', color: C.primary, data: trend.data, area: true }]}
                      labels={trend.labels}
                      yMin={0}
                      yMax={100}
                      format={(v) => fmtPct(v, 0)}
                    />
                  ) : (
                    <Empty>Für diese Anlage liegt noch kein Verlauf vor.</Empty>
                  )}
                </div>
                <div className="flex w-[150px] shrink-0 flex-col justify-between border-l border-line pl-4">
                  <Stat size="md" label="Aktuell" value={fmtShare(focusState.utilization)} sub={STATUS_LABEL[focusState.status]} />
                  <Stat size="md" label="Mittel" value={fmtPct(trend.avg, 0)} />
                  <Stat size="md" label="Maximum" value={fmtPct(trend.max, 0)} />
                </div>
              </Panel>
            </div>

            {/* Systemdetails */}
            <div className="grid min-w-0 grid-cols-2 gap-3 2xl:col-span-4 2xl:flex 2xl:min-h-0 2xl:flex-col">
              <Panel title="AutoStore" icon={<Grid3x3 />} hint="Roboter, Ports, Behälterdurchsatz" className="2xl:shrink-0">
                <div className="grid grid-cols-3 gap-3">
                  <Stat size="md" label="Roboterverfügbarkeit" value={fmtPct(autostore.robotAvailability)} sub={`${autostore.robotsReady} von ${autostore.robots.length} einsatzbereit`} />
                  <Stat size="md" label="Port-Auslastung" value={fmtShare(autostore.portUtilization)} sub={`Mittel über ${autostore.ports.length} Ports`} />
                  <Stat size="md" label="Behälterdurchsatz" value={fmtInt(autostore.bins)} unit="Behälter/h" sub={`Grid-Auslastung ${fmtShare(autostore.gridUtilization)}`} />
                </div>

                <div className="label mt-3 mb-1.5">Roboterflotte</div>
                <div className="grid grid-cols-5 gap-1.5">
                  {autostore.robots.map(({ def, st }) => (
                    <button
                      key={def.id}
                      type="button"
                      className="row-hover flex h-7 items-center justify-center gap-1.5 rounded-md border border-line text-[12.5px]"
                      title={`${def.name}: ${STATUS_LABEL[st.status]}, Verfügbarkeit ${fmtPct(st.availability)}`}
                      onClick={() => openInTwin(def.id)}
                    >
                      <StatusDot status={st.status} size={7} />
                      <span className="tnum">{def.name.replace('Roboter ', '')}</span>
                    </button>
                  ))}
                </div>

                <div className="label mt-3 mb-1.5">Ports</div>
                <div className="grid grid-cols-2 gap-x-4 gap-y-1">
                  {autostore.ports.map(({ def, st }) => (
                    <button
                      key={def.id}
                      type="button"
                      className="row-hover -mx-1.5 rounded-md px-1.5 py-1 text-left"
                      title={`${def.name}: ${STATUS_LABEL[st.status]}`}
                      onClick={() => openInTwin(def.id)}
                    >
                      <Meter
                        value={st.utilization}
                        color={utilColor(st.utilization)}
                        label={<span className="inline-flex items-center gap-2"><StatusDot status={st.status} size={7} />{def.name}</span>}
                        right={<span className="text-ink">{fmtShare(st.utilization)}</span>}
                      />
                    </button>
                  ))}
                </div>
              </Panel>

              <Panel title="Fördertechnik" icon={<Workflow />} hint="Durchsatz und Rückstau je Strecke" className="h-[340px] 2xl:h-auto 2xl:flex-1" bodyClassName="flex flex-col">
                <div className="scroll-y -mx-1 flex-1">
                  <table className="tbl">
                    <thead>
                      <tr>
                        <th>Förderstrecke</th>
                        <th className="num">Durchsatz</th>
                        <th className="num">Rückstau</th>
                      </tr>
                    </thead>
                    <tbody>
                      {conveyors.map((r) => (
                        <tr
                          key={r.def.id}
                          className="clickable"
                          tabIndex={0}
                          aria-label={`${r.def.name} im 3D-Lager öffnen`}
                          onClick={() => openInTwin(r.def.id)}
                          onKeyDown={onEnter(() => openInTwin(r.def.id))}
                          onMouseEnter={() => setFocusId(r.def.id)}
                          onFocus={() => setFocusId(r.def.id)}
                        >
                          <td>
                            <span className="flex items-center gap-2" title={`${STATUS_LABEL[r.status]} · ${ZONE_BY_ID[r.def.zone].name}`}>
                              <StatusDot status={r.status} size={7} />
                              <span className="truncate font-medium">{r.def.name}</span>
                              <span className="text-dim">{ZONE_BY_ID[r.def.zone].short}</span>
                            </span>
                          </td>
                          <td className="num">{fmtInt(r.throughput)} <span className="text-mute">{r.unit}</span></td>
                          <td className="num">{fmtInt(backlogOf(r))} <span className="text-mute">{unitOf(r)}</span></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Panel>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
