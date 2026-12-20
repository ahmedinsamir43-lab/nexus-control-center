/**
 * Schicht & Kapazität – Personal, Produktivität und Auslastung je Bereich.
 * Personal lässt sich zwischen Bereichen umsetzen; die Simulation rechnet die Kapazität sofort nach.
 * Alle Werte stammen aus der Simulation (Demo-Daten).
 */
import { useMemo, useState, type ReactNode } from 'react';
import { ArrowLeftRight, ArrowRight, ChartLine, Gauge, TriangleAlert, Undo2, UserPlus, Users } from 'lucide-react';
import { LineChart } from '../components/charts';
import { Badge, Delta, Empty, Legend, Meter, PageHeader, Panel, Stat, StatusDot, StatusTag, utilColor } from '../components/ui';
import { ZONES, ZONE_BY_ID } from '../data/layout';
import { activeIncidents, backlogs, shiftPerformance, staffRows, staffTotals, type StaffRow } from '../domain/selectors';
import type { SimState, ZoneId } from '../domain/types';
import { C } from '../lib/colors';
import { fmtDuration, fmtInt, fmtPct, fmtShare, fmtSigned, fmtTime } from '../lib/format';
import { useSize } from '../lib/useSize';
import { shiftAt, shiftEnd, shiftStart } from '../sim/demand';
import { useNexus } from '../store/useNexus';

interface Move {
  id: number;
  t: number;
  from: ZoneId;
  to: ZoneId;
}

const hourLabel = (h: number) => `${String(h).padStart(2, '0')}:00`;

/**
 * Wirksame Kapazität eines Bereichs bei gegebener Besetzung, in seiner Anzeigeeinheit je Stunde.
 * Gleiche Formel wie in der Simulation: Der personalabhängige Anteil skaliert mit Ist/Plan (max. 112 %).
 */
function capacityWith(sim: SimState, zone: ZoneId, staff: number): number {
  const def = ZONE_BY_ID[zone];
  const factor = 1 - def.staffSensitivity + def.staffSensitivity * Math.min(1.12, staff / def.staffPlan);
  return def.capacity * sim.zones[zone].availFactor * factor * def.unitFactor;
}

/** Kapazitätsänderung, wenn sich die Besetzung um `delta` Personen ändert. */
const capacityDelta = (sim: SimState, zone: ZoneId, delta: number) =>
  capacityWith(sim, zone, sim.zones[zone].staffActual + delta) - capacityWith(sim, zone, sim.zones[zone].staffActual);

/**
 * Bereich, aus dem eine Person kommen kann: nicht überlastet, personalgeführt
 * (staffSensitivity > 0,5), mehr als eine Person besetzt – davon der mit der niedrigsten Auslastung.
 */
function donorFor(rows: StaffRow[], target: ZoneId): StaffRow | null {
  const candidates = rows
    .filter((r) => r.zone !== target && !r.overloaded && r.actual > 1 && ZONE_BY_ID[r.zone].staffSensitivity > 0.5)
    .sort((a, b) => a.utilization - b.utilization);
  return candidates[0] ?? null;
}

function initialPair(): { from: ZoneId; to: ZoneId } {
  const rows = staffRows(useNexus.getState().sim);
  const to = [...rows].sort((a, b) => b.utilization - a.utilization)[0].zone;
  const from = donorFor(rows, to)?.zone ?? rows.find((r) => r.zone !== to)!.zone;
  return { from, to };
}

function Kpi({ children }: { children: ReactNode }) {
  return <div className="min-w-0 2xl:border-l 2xl:border-line 2xl:pl-4 2xl:first:border-0 2xl:first:pl-0">{children}</div>;
}

export default function WorkforcePage() {
  const sim = useNexus((s) => s.sim);
  const moveStaff = useNexus((s) => s.moveStaff);
  const selectZone = useNexus((s) => s.selectZone);
  const selectIncident = useNexus((s) => s.selectIncident);
  const setView = useNexus((s) => s.setView);

  const [pair, setPair] = useState(initialPair);
  const [moves, setMoves] = useState<Move[]>([]);

  const rows = useMemo(() => staffRows(sim), [sim]);
  const totals = useMemo(() => staffTotals(sim), [sim]);
  const shift = shiftAt(sim.now);
  const end = shiftEnd(sim.now);
  const start = shiftStart(sim.now);
  const performance = useMemo(() => shiftPerformance(sim, start), [sim, start]);
  const utilization = useMemo(() => rows.reduce((a, r) => a + r.utilization * r.actual, 0) / Math.max(1, rows.reduce((a, r) => a + r.actual, 0)), [rows]);
  const overloaded = useMemo(() => rows.filter((r) => r.overloaded).sort((a, b) => b.utilization - a.utilization), [rows]);

  /** Bereiche mit der höchsten Auslastung – gezeigt, solange nichts überlastet ist. */
  const watchlist = useMemo(() => [...rows].sort((a, b) => b.utilization - a.utilization).slice(0, 4), [rows]);

  const overloadInfo = useMemo(() => {
    const backlogByZone = Object.fromEntries(backlogs(sim).map((b) => [b.zone, b]));
    const incidents = activeIncidents(sim);
    return overloaded.map((r) => {
      const def = ZONE_BY_ID[r.zone];
      const queued = Object.values(sim.zones[r.zone].queue).reduce((a, b) => a + b, 0);
      return {
        row: r,
        backlog: queued > 1 ? backlogByZone[r.zone] : undefined,
        incident: incidents.find((i) => i.zone === r.zone),
        donor: donorFor(rows, r.zone),
        staffDriven: def.staffSensitivity > 0.5,
        gain: capacityDelta(sim, r.zone, 1),
        unit: def.unit,
      };
    });
  }, [sim, rows, overloaded]);

  const trend = useMemo(() => {
    const snaps = sim.history.filter((h) => h.t >= start);
    return { labels: snaps.map((h) => fmtTime(h.t)), plan: snaps.map((h) => h.plan), actual: snaps.map((h) => h.throughput) };
  }, [sim.history, start]);
  const [trendRef, trendSize] = useSize<HTMLDivElement>();

  const canMove = (from: ZoneId, to: ZoneId) => from !== to && sim.zones[from].staffActual > 1;
  const doMove = (from: ZoneId, to: ZoneId) => {
    if (!canMove(from, to)) return;
    moveStaff(from, to);
    setMoves((m) => [{ id: (m[0]?.id ?? 0) + 1, t: sim.now, from, to }, ...m].slice(0, 4));
  };
  const lastMove = moves[0];
  const undoLast = () => {
    if (!lastMove || !canMove(lastMove.to, lastMove.from)) return;
    moveStaff(lastMove.to, lastMove.from);
    setMoves((m) => m.slice(1));
  };
  const openZone = (zone: ZoneId) => {
    selectZone(zone);
    setView('twin');
  };

  const formHint =
    pair.from === pair.to ? 'Quelle und Ziel müssen verschiedene Bereiche sein.'
      : sim.zones[pair.from].staffActual <= 1 ? `${ZONE_BY_ID[pair.from].name} ist nur noch mit einer Person besetzt und kann niemanden abgeben.`
        : null;
  const remainingMin = (end - sim.now) / 60_000;
  const staffDelta = totals.actual - totals.plan;
  const overloadedNames =
    overloaded.length === 0 ? 'alle Bereiche unter 94 % Auslastung'
      : overloaded.length <= 2 ? overloaded.map((r) => r.name).join(', ')
        : `${overloaded[0].name}, ${overloaded[1].name} und ${overloaded.length - 2} ${overloaded.length - 2 === 1 ? 'weiterer' : 'weitere'}`;
  const performancePct = performance.plan > 0 ? (performance.actual / performance.plan) * 100 : 100;

  return (
    <div className="flex h-full flex-col gap-3 p-3">
      <PageHeader title="Schicht & Kapazität" subtitle="Personal, Produktivität und Auslastung der Arbeitsbereiche in der laufenden Schicht" />

      <div className="scroll-y flex-1">
        <div className="flex flex-col gap-3 2xl:h-full 2xl:min-h-[840px]">
          {/* Kennzahlen */}
          <Panel className="shrink-0" bodyClassName="grid grid-cols-3 gap-x-4 gap-y-3 2xl:grid-cols-6">
            <Kpi>
              <Stat label="Aktuelle Schicht" value={shift.name} sub={shift.id === 0 ? `Zweischichtbetrieb · nächste Schicht ab ${hourLabel(shift.to)} Uhr` : `${hourLabel(shift.from)} – ${hourLabel(shift.to)} Uhr · Zweischichtbetrieb`} />
            </Kpi>
            <Kpi>
              <Stat label="Schichtende" value={fmtTime(end)} unit="Uhr" sub={`noch ${fmtDuration(remainingMin)}`} />
            </Kpi>
            <Kpi>
              <Stat
                label="Personal Ist / Plan"
                value={`${fmtInt(totals.actual)} / ${fmtInt(totals.plan)}`}
                delta={<Delta value={staffDelta} unit="" digits={0} />}
                sub={staffDelta === 0 ? 'Besetzung nach Plan' : `${fmtInt(Math.abs(staffDelta))} ${Math.abs(staffDelta) === 1 ? 'Person' : 'Personen'} ${staffDelta > 0 ? 'über' : 'unter'} Plan`}
              />
            </Kpi>
            <Kpi>
              <Stat
                label="Schichtleistung"
                value={fmtPct(performancePct)}
                unit="vom Plan"
                sub={`${fmtInt(performance.actual)} von ${fmtInt(performance.plan)} Aufträgen erledigt`}
              />
            </Kpi>
            <Kpi>
              <Stat label="Kapazitätsauslastung" value={fmtShare(utilization, 1)} sub={`personalgewichtet über ${rows.length} Bereiche`} />
            </Kpi>
            <Kpi>
              <Stat
                label="Überlastete Bereiche"
                value={<span className={overloaded.length > 0 ? 'text-warn' : undefined}>{fmtInt(overloaded.length)}</span>}
                unit={`von ${rows.length}`}
                sub={overloadedNames}
              />
            </Kpi>
          </Panel>

          <div className="grid gap-3 2xl:min-h-0 2xl:flex-1 2xl:grid-cols-12">
            <div className="flex min-w-0 flex-col gap-3 2xl:col-span-8 2xl:min-h-0">
              {/* Bereiche */}
              <Panel title="Arbeitsbereiche" icon={<Users />} hint="Besetzung, Produktivität je Mitarbeiterstunde, Auslastung" className="shrink-0">
                <div className="-mx-1 overflow-x-auto">
                  <table className="tbl">
                    <thead>
                      <tr>
                        <th>Bereich</th>
                        <th className="num">Personal Ist / Plan</th>
                        <th className="num">Abweichung</th>
                        <th className="num">Produktivität</th>
                        <th>Auslastung</th>
                        <th>Status</th>
                        <th>Verstärken</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((r) => {
                        const donor = donorFor(rows, r.zone);
                        return (
                          <tr key={r.zone}>
                            <td>
                              <button type="button" className="font-medium hover:text-primary" title={`${r.name} im 3D-Lager öffnen`} onClick={() => openZone(r.zone)}>
                                {r.name}
                              </button>
                            </td>
                            <td className="num">{fmtInt(r.actual)} / {fmtInt(r.plan)}</td>
                            <td className="num"><Delta value={r.actual - r.plan} unit="" digits={0} /></td>
                            <td className="num">{fmtInt(r.productivity)} <span className="text-mute">{r.unit}</span></td>
                            <td>
                              <div className="flex items-center gap-2">
                                <div className="w-28 shrink-0"><Meter value={r.utilization} color={utilColor(r.utilization)} target={0.94} /></div>
                                <span className="tnum w-10 text-right">{fmtShare(r.utilization)}</span>
                              </div>
                            </td>
                            <td>
                              <span className="flex items-center gap-2">
                                <StatusTag status={r.status} />
                                {r.overloaded && <Badge color={r.status === 'critical' ? C.danger : C.warn}>überlastet</Badge>}
                              </span>
                            </td>
                            <td>
                              <button
                                type="button"
                                className="btn h-[26px]! px-2!"
                                disabled={!donor}
                                title={donor
                                  ? `Eine Person aus ${donor.name} (Auslastung ${fmtShare(donor.utilization)}) nach ${r.name} umsetzen`
                                  : 'Kein Bereich mit freier Personalkapazität verfügbar'}
                                onClick={() => donor && doMove(donor.zone, r.zone)}
                              >
                                <UserPlus className="size-3.5" aria-hidden />
                                {donor ? `+1 aus ${donor.name}` : 'keine Quelle'}
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </Panel>

              {/* Schichtverlauf */}
              <Panel
                title="Schichtverlauf"
                icon={<ChartLine />}
                hint={`erledigte Aufträge je Stunde seit ${fmtTime(start)} Uhr`}
                className="h-[270px] 2xl:h-auto 2xl:min-h-[200px] 2xl:flex-1"
                action={<Legend items={[{ label: 'Ist', color: C.primary }, { label: 'Plan', color: C.mute, dashed: true }]} />}
              >
                <div ref={trendRef} className="h-full">
                  {trend.actual.length > 1 ? (
                    <LineChart
                      height={Math.max(140, Math.floor(trendSize.height))}
                      series={[
                        { name: 'Plan', color: C.mute, data: trend.plan, dashed: true },
                        { name: 'Ist', color: C.primary, data: trend.actual, area: true },
                      ]}
                      labels={trend.labels}
                      format={(v) => `${fmtInt(v)} Aufträge/h`}
                    />
                  ) : (
                    <Empty>Die Schicht hat gerade begonnen. Der Verlauf erscheint nach den ersten Minuten.</Empty>
                  )}
                </div>
              </Panel>
            </div>

            <div className="grid min-w-0 grid-cols-3 gap-3 2xl:col-span-4 2xl:flex 2xl:min-h-0 2xl:flex-col">
              {/* Personal umsetzen */}
              <Panel title="Personal umsetzen" icon={<ArrowLeftRight />} className="2xl:shrink-0">
                <div className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-2 2xl:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
                  <label className="min-w-0">
                    <span className="label mb-1 block">Von Bereich</span>
                    <select className="input w-full" value={pair.from} onChange={(e) => setPair({ ...pair, from: e.target.value as ZoneId })}>
                      {ZONES.map((z) => (
                        <option key={z.id} value={z.id}>{z.name} ({sim.zones[z.id].staffActual})</option>
                      ))}
                    </select>
                  </label>
                  <button type="button" className="icon-btn shrink-0 border-line2!" title="Quelle und Ziel tauschen" aria-label="Quelle und Ziel tauschen" onClick={() => setPair({ from: pair.to, to: pair.from })}>
                    <ArrowLeftRight className="size-4" />
                  </button>
                  <label className="col-span-2 min-w-0 2xl:col-span-1">
                    <span className="label mb-1 block">Nach Bereich</span>
                    <select className="input w-full" value={pair.to} onChange={(e) => setPair({ ...pair, to: e.target.value as ZoneId })}>
                      {ZONES.map((z) => (
                        <option key={z.id} value={z.id}>{z.name} ({sim.zones[z.id].staffActual})</option>
                      ))}
                    </select>
                  </label>
                </div>

                <div className="mt-2.5 rounded-lg border border-line bg-[rgb(15_15_16_/_0.5)] px-3 py-2 text-[13px]">
                  {formHint ? (
                    <span className="text-mute">{formHint}</span>
                  ) : (
                    <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-0.5">
                      <dt className="truncate text-mute">Kapazität {ZONE_BY_ID[pair.to].name}</dt>
                      <dd className="tnum text-right font-semibold">{fmtSigned(capacityDelta(sim, pair.to, 1), 0)} {ZONE_BY_ID[pair.to].unit}</dd>
                      <dt className="truncate text-mute">Kapazität {ZONE_BY_ID[pair.from].name}</dt>
                      <dd className="tnum text-right font-semibold">{fmtSigned(capacityDelta(sim, pair.from, -1), 0)} {ZONE_BY_ID[pair.from].unit}</dd>
                    </dl>
                  )}
                </div>

                <div className="mt-2.5 flex flex-wrap items-center gap-2">
                  <button type="button" className="btn btn-primary" disabled={!canMove(pair.from, pair.to)} onClick={() => doMove(pair.from, pair.to)}>
                    <UserPlus className="size-4" aria-hidden /> 1 Person umsetzen
                  </button>
                  <button type="button" className="btn" disabled={!lastMove || !canMove(lastMove.to, lastMove.from)} onClick={undoLast} title="Letzte Umsetzung zurücknehmen">
                    <Undo2 className="size-4" aria-hidden /> Rückgängig
                  </button>
                </div>

                <p className="label mt-2.5 leading-snug">
                  Die Umsetzung ändert die Kapazität beider Bereiche sofort, je nachdem wie stark sie am Personal hängen. Auslastung und Rückstau folgen in den nächsten Sekunden.
                </p>

                {moves.length > 0 && (
                  <ul className="mt-2 space-y-0.5 border-t border-line pt-2 text-[13px]">
                    {moves.map((m) => (
                      <li key={m.id} className="flex items-center gap-1.5">
                        <span className="tnum text-mute">{fmtTime(m.t)}</span>
                        <span className="truncate">{ZONE_BY_ID[m.from].name}</span>
                        <ArrowRight className="size-3.5 shrink-0 text-mute" aria-label="nach" />
                        <span className="truncate">{ZONE_BY_ID[m.to].name}</span>
                        <span className="ml-auto shrink-0 text-mute">1 Person</span>
                      </li>
                    ))}
                  </ul>
                )}
              </Panel>

              {/* Überlastete Bereiche */}
              <Panel
                title="Überlastete Arbeitsbereiche"
                icon={<TriangleAlert />}
                hint={overloaded.length ? `${overloaded.length}` : undefined}
                className="2xl:min-h-[150px] 2xl:flex-1"
                bodyClassName="scroll-y"
              >
                {overloadInfo.length === 0 ? (
                  <div>
                    <StatusTag status="ok" label="Kein Bereich überlastet" />
                    <p className="label mt-1 leading-snug">Alle Bereiche liegen unter 94 % Auslastung und ohne kritischen Rückstau.</p>
                    <div className="label mt-3 mb-1 border-t border-line pt-2.5">Geringste Kapazitätsreserve</div>
                    <div className="space-y-0.5">
                      {watchlist.map((r) => (
                        <button
                          key={r.zone}
                          type="button"
                          className="row-hover -mx-1.5 block w-[calc(100%+12px)] rounded-md px-1.5 py-1 text-left"
                          title={`${r.name} im 3D-Lager öffnen`}
                          onClick={() => openZone(r.zone)}
                        >
                          <Meter
                            value={r.utilization}
                            color={utilColor(r.utilization)}
                            target={0.94}
                            label={r.name}
                            right={<><span>Reserve {fmtShare(Math.max(0, 1 - r.utilization))}</span> <span className="font-semibold text-ink">{fmtShare(r.utilization)}</span></>}
                          />
                        </button>
                      ))}
                    </div>
                  </div>
                ) : (
                  <ul className="space-y-2">
                    {overloadInfo.map(({ row: r, backlog, incident, donor, staffDriven, gain, unit }) => (
                      <li key={r.zone} className="rounded-lg border border-line bg-[rgb(15_15_16_/_0.5)] px-3 py-2">
                        <div className="flex items-center gap-2">
                          <StatusDot status={r.status === 'ok' ? 'warn' : r.status} />
                          <button type="button" className="truncate text-[14px] font-semibold hover:text-primary" title={`${r.name} im 3D-Lager öffnen`} onClick={() => openZone(r.zone)}>
                            {r.name}
                          </button>
                          <span className="tnum ml-auto shrink-0 text-[13px] text-mute">Personal {fmtInt(r.actual)} / {fmtInt(r.plan)}</span>
                        </div>
                        <p className="mt-1 text-[13px] leading-snug">
                          <span className="text-mute">Auslastung</span> <span className="tnum font-semibold">{fmtShare(r.utilization)}</span>
                          {backlog && (
                            <>
                              <span className="text-mute"> · Rückstau</span> <span className="tnum font-semibold">{fmtInt(backlog.backlog)} {backlog.unit}</span>
                              <span className="text-mute">, Abbau in ca. {fmtDuration(backlog.delayMin)}</span>
                            </>
                          )}
                        </p>
                        {incident && (
                          <p className="mt-0.5 truncate text-[13px]" title={incident.title}>
                            <span className="text-mute">{incident.planned ? 'Wartung:' : 'Aktive Störung:'}</span> {incident.title}
                          </p>
                        )}
                        <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1.5 border-t border-line pt-1.5 text-[13px]">
                          <span className="min-w-0 flex-1 basis-40 leading-snug">
                            {!staffDriven
                              ? 'Engpass ist technisch bedingt. Zusätzliches Personal wirkt hier kaum, Störung vorrangig beheben.'
                              : donor
                                ? `Empfehlung: 1 Person aus ${donor.name} umsetzen (dort ${fmtShare(donor.utilization)} Auslastung), Kapazität ${fmtSigned(gain, 0)} ${unit}.`
                                : 'Kein Bereich mit freier Personalkapazität verfügbar.'}
                          </span>
                          {staffDriven && donor && (
                            <button type="button" className="btn h-[26px]! px-2!" onClick={() => doMove(donor.zone, r.zone)}>
                              <UserPlus className="size-3.5" aria-hidden /> Umsetzen
                            </button>
                          )}
                          {incident && (
                            <button type="button" className="btn h-[26px]! px-2!" onClick={() => { selectIncident(incident.id); setView('incidents'); }}>
                              Störung öffnen
                            </button>
                          )}
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </Panel>

              {/* Produktivität */}
              <Panel title="Produktivität je Bereich" icon={<Gauge />} hint="in % der Nennleistung" className="2xl:shrink-0">
                <div className="grid grid-cols-1 gap-x-5 gap-y-1 2xl:grid-cols-2">
                  {rows.map((r) => {
                    const def = ZONE_BY_ID[r.zone];
                    const nominal = (def.capacity * def.unitFactor) / def.staffPlan;
                    const share = nominal > 0 ? r.productivity / nominal : 0;
                    return (
                      <button
                        key={r.zone}
                        type="button"
                        className="row-hover -mx-1.5 rounded-md px-1.5 py-1 text-left"
                        title={`${r.name}: ${fmtInt(r.productivity)} ${r.unit} je Mitarbeiterstunde, Nennleistung ${fmtInt(nominal)} ${r.unit}`}
                        onClick={() => openZone(r.zone)}
                      >
                        <Meter
                          value={share / 1.2}
                          target={1 / 1.2}
                          label={r.name}
                          right={<><span>{fmtInt(r.productivity)} {r.unit}</span> <span className="font-semibold text-ink">{fmtShare(share)}</span></>}
                        />
                      </button>
                    );
                  })}
                </div>
                <p className="label mt-2 leading-snug">Werte je Mitarbeiterstunde in der Einheit des Bereichs, Marke = Nennleistung (100 %).</p>
              </Panel>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
