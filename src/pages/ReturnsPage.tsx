import { useMemo } from 'react';
import { ChartColumn, ChevronRight, Cog, ScanSearch, Warehouse, Workflow } from 'lucide-react';
import { BarChart, RankBars, Ring, StackBar } from '../components/charts';
import { QcBoard } from '../components/returns/QcBoard';
import { Meter, PageHeader, Panel, Segmented, Stat, StatusTag, utilColor } from '../components/ui';
import { LANES, NODE_BY_ID, RETURNS_PROCESS } from '../data/flows';
import { ZONE_BY_ID } from '../data/layout';
import { equipmentRows } from '../domain/selectors';
import { C, CHANNEL_COLOR } from '../lib/colors';
import { fmt1, fmtDuration, fmtInt, fmtPct, fmtShare } from '../lib/format';
import { useNexus } from '../store/useNexus';
import { Cell, Fill, KpiTile, rowLink, useTwinLinks } from './shared-ops';

/** Retourenrouten mit ihrem Ziel (Lagerbereich oder Sperrlager). */
const RETURN_LANES = LANES.map((lane, index) => ({ lane, index }))
  .filter(({ lane }) => lane.cls === 'returns')
  .map(({ lane, index }) => {
    const dest = NODE_BY_ID[lane.nodes[lane.nodes.length - 1]];
    const blocked = dest.zone === 'returns';
    return { lane, index, dest, blocked, name: blocked ? dest.label : ZONE_BY_ID[dest.zone].name };
  })
  .sort((a, b) => b.lane.share - a.lane.share);

/** Zuletzt verarbeitete Rate einer Route an ihrer letzten Stufe (Einheiten/h). */
const laneRate = (laneOut: number[][], index: number, stages: number): number => laneOut[index]?.[stages - 1] ?? 0;

export default function ReturnsPage() {
  const sim = useNexus((s) => s.sim);
  const { goZone, goAsset } = useTwinLinks();
  const tab = useNexus((s) => s.returnsTab);
  const setTab = useNexus((s) => s.setReturnsTab);

  const r = sim.returns;
  const zone = sim.zones.returns;
  const open = Math.max(0, r.receivedToday - r.processedToday);
  const inflow = sim.history[sim.history.length - 1]?.returnsIn ?? 0;
  const currentHour = new Date(sim.now).getHours();

  const hourly = useMemo(
    () => sim.hours.map((h) => ({ label: String(h.hour).padStart(2, '0'), values: [h.returns] })),
    [sim.hours],
  );

  const grades = useMemo(() => [
    { label: 'A-Ware', text: 'direkt wiederverkaufbar', value: r.gradeA, color: CHANNEL_COLOR.returns },
    { label: 'B-Ware', text: 'Aufbereitung oder Zweitvermarktung', value: r.gradeB, color: C.cyan },
    { label: 'Sperrlager', text: 'gesperrt bis zur Klärung', value: r.blocked, color: C.dim },
  ], [r.gradeA, r.gradeB, r.blocked]);

  const assets = useMemo(() => equipmentRows(sim, 'returns'), [sim]);

  const restock = useMemo(
    () => RETURN_LANES.map(({ lane, index, name, blocked }) => ({
      key: lane.id, label: name, value: lane.share, color: blocked ? C.dim : CHANNEL_COLOR.returns,
      note: `${fmtInt(laneRate(sim.laneOut, index, lane.zones.length))} Retouren/h`,
    })),
    [sim.laneOut],
  );

  const restockTotals = useMemo(() => {
    const sum = (blocked: boolean, pick: (x: (typeof RETURN_LANES)[number]) => number) =>
      RETURN_LANES.filter((x) => x.blocked === blocked).reduce((a, x) => a + pick(x), 0);
    const rate = (x: (typeof RETURN_LANES)[number]) => laneRate(sim.laneOut, x.index, x.lane.zones.length);
    return {
      stockShare: sum(false, (x) => x.lane.share), stockRate: sum(false, rate),
      blockedShare: sum(true, (x) => x.lane.share), blockedRate: sum(true, rate),
    };
  }, [sim.laneOut]);

  const openTarget = (key: string) => {
    const target = RETURN_LANES.find((x) => x.lane.id === key);
    if (!target) return;
    if (target.blocked && target.dest.equipment) goAsset(target.dest.equipment);
    else goZone(target.dest.zone);
  };

  return (
    <div className="flex h-full flex-col gap-3 p-3">
      <PageHeader title="Retouren" subtitle="Retoureneingang, Qualitätsprüfung und Wiedereinlagerung in den Bestand">
        <Segmented
          ariaLabel="Ansicht der Retourenseite" value={tab} onChange={setTab}
          options={[{ value: 'overview', label: 'Überblick' }, { value: 'qc', label: 'Qualitätsprüfung', title: 'Gesamtansicht der Prüfplätze, Prüfbogen, Protokoll und Befunde' }]}
        />
      </PageHeader>

      {tab === 'qc' ? <QcBoard /> : (
      <div className="scroll-y grid flex-1 grid-cols-12 gap-3 min-[1100px]:grid-rows-[auto_auto_minmax(560px,1fr)]">
        {/* Kennzahlen */}
        <div className="col-span-12 grid grid-cols-4 gap-3 min-[1600px]:grid-cols-7">
          <KpiTile>
            <Stat label="Retoureneingänge heute" value={fmtInt(r.receivedToday)} sub={`${fmtInt(r.processedToday)} bearbeitet`} />
          </KpiTile>
          <KpiTile>
            <Stat label="Eingang pro Stunde" value={fmtInt(inflow)} unit="Retouren/h" sub={`Bearbeitung ${fmtInt(zone.throughput)} Retouren/h`} />
          </KpiTile>
          <KpiTile status={zone.status}>
            <Stat label="Offene Retouren" value={fmtInt(open)} sub="eingegangen, noch nicht bearbeitet" />
          </KpiTile>
          <KpiTile>
            <Stat label="Bearbeitungszeit Ø" value={fmt1(r.processingH)} unit="h" sub="Annahme bis Prüfabschluss" />
          </KpiTile>
          <KpiTile className="flex items-center justify-between gap-2">
            <Stat label="Wiederverkaufsquote" value={fmtPct(r.resaleRate)} sub="Anteil A-Ware" />
            <Ring value={r.resaleRate / 100} color={CHANNEL_COLOR.returns} size={48} thickness={6} />
          </KpiTile>
          <KpiTile>
            <Stat label="Wiedereinlagerungszeit" value={fmtInt(r.restockMin)} unit="min" sub="Prüfabschluss bis Lagerplatz" />
          </KpiTile>
          <KpiTile className="col-span-2 min-[1600px]:col-span-1">
            <Stat label="Re-Order-Matching" value={fmtPct(r.reorderMatch)} sub="Retouren mit offener Nachbestellung" />
          </KpiTile>
        </div>

        {/* Retourenprozess */}
        <Cell className="col-span-12">
          <Panel title="Retourenprozess" icon={<Workflow />} hint="Auslastung und Status der Bereiche, Klick öffnet die 3D-Ansicht">
            <ol className="flex items-stretch gap-1.5">
              {RETURNS_PROCESS.map((step, i) => {
                const dwell = NODE_BY_ID[step.node]?.dwellMin ?? 0;
                return (
                  <li key={step.step} className="flex min-w-0 flex-1 items-stretch gap-1.5">
                    <div className="min-w-0 flex-1 rounded-lg border border-line bg-raise/40 px-2 py-2">
                      <div className="flex items-baseline gap-2 px-1.5">
                        <span className="tnum grid size-[18px] shrink-0 place-items-center self-center rounded-full bg-line text-[11.5px] font-semibold text-mute">{i + 1}</span>
                        <span className="min-w-0 flex-1 text-[13.5px] font-semibold leading-snug">{step.step}</span>
                        {dwell > 0 && <span className="label shrink-0 max-[1599px]:hidden">typ. {fmtDuration(dwell)}</span>}
                      </div>
                      <ul className="mt-1.5">
                        {step.zones.map((id) => {
                          const z = sim.zones[id];
                          return (
                            <li key={id}>
                              <button
                                type="button" onClick={() => goZone(id)} title={`${ZONE_BY_ID[id].name} in der 3D-Ansicht zeigen`}
                                className="row-hover flex w-full flex-wrap items-center gap-x-2 gap-y-0.5 rounded-md px-1.5 py-1 text-left text-[13px]"
                              >
                                <span>{ZONE_BY_ID[id].name}</span>
                                <span className="ml-auto flex items-center gap-2.5">
                                  <span className="tnum text-mute">{fmtShare(z.utilization)}</span>
                                  <StatusTag status={z.status} />
                                </span>
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                    {i < RETURNS_PROCESS.length - 1 && <ChevronRight className="size-4 shrink-0 self-center text-dim" aria-hidden />}
                  </li>
                );
              })}
            </ol>
          </Panel>
        </Cell>

        {/* Linke Spalte: Eingang und Anlagen */}
        <div className="col-span-12 flex min-h-0 flex-col gap-3 min-[1100px]:col-span-7">
          <Panel
            title="Retoureneingang pro Stunde" icon={<ChartColumn />} hint="Retouren je Stunde, laufende Stunde hervorgehoben"
            className="min-h-[230px] flex-1" bodyClassName="flex flex-col"
          >
            <Fill min={150}>
              {(h) => (
                <BarChart
                  height={h} data={hourly} highlight={currentHour} format={(v) => `${fmtInt(v)} Retouren`}
                  series={[{ name: 'Retoureneingang', color: CHANNEL_COLOR.returns }]}
                />
              )}
            </Fill>
          </Panel>

          <Panel
            title="Anlagen im Retourenbereich" icon={<Cog />} hint={`${fmtInt(assets.length)} Anlagen, Durchsatz in ${ZONE_BY_ID.returns.unit}`}
            className="shrink-0" bodyClassName="overflow-x-auto px-0 pb-1"
          >
            <table className="tbl">
              <thead>
                <tr>
                  <th className="pl-4">Anlage</th>
                  <th>Auslastung</th>
                  <th className="num">Durchsatz</th>
                  <th className="num">Rückstau</th>
                  <th className="num">Verfügbarkeit</th>
                  <th className="pr-4">Status</th>
                </tr>
              </thead>
              <tbody>
                {assets.map((a) => (
                  <tr key={a.def.id} {...rowLink(() => goAsset(a.def.id), `${a.def.name} in der 3D-Ansicht zeigen`)}>
                    <td className="pl-4 font-medium">{a.def.name}</td>
                    <td className="w-[30%]">
                      <div className="flex items-center gap-2">
                        <div className="min-w-16 flex-1"><Meter value={a.utilization} color={utilColor(a.utilization)} /></div>
                        <span className="tnum w-10 text-right">{fmtShare(a.utilization)}</span>
                      </div>
                    </td>
                    <td className="num">{fmtInt(a.throughput)}</td>
                    <td className="num">{fmtInt(a.backlog)}</td>
                    <td className="num">{fmtPct(a.availability)}</td>
                    <td className="pr-4"><StatusTag status={a.status} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Panel>
        </div>

        {/* Rechte Spalte: Qualität und Wiedereinlagerung */}
        <div className="col-span-12 flex min-h-0 flex-col gap-3 min-[1100px]:col-span-5">
          <Panel
            title="Qualitätsprüfung" icon={<ScanSearch />} hint="Ergebnis der geprüften Retouren"
            action={<button type="button" className="btn !h-[26px] !px-2 text-[12.5px]" onClick={() => setTab('qc')}>Prüfung ansehen</button>}
            className="min-h-[250px] flex-1" bodyClassName="flex flex-col justify-between gap-3"
          >
            <div className="grid grid-cols-2 gap-3">
              <Stat label="Geprüft heute" value={fmtInt(r.processedToday)} unit="Retouren" />
              <Stat label="Prüfleistung aktuell" value={fmtInt(zone.throughput)} unit="Retouren/h" />
            </div>
            <StackBar height={16} segments={grades} />
            <ul className="divide-y divide-line">
              {grades.map((g) => (
                <li key={g.label} className="flex items-center gap-2.5 py-2 text-[13px]">
                  <span className="size-2.5 shrink-0 rounded-full" style={{ background: g.color }} aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className="font-medium">{g.label}</span>
                    <span className="label ml-2">{g.text}</span>
                  </span>
                  <span className="tnum shrink-0 text-mute">≈ {fmtInt((r.processedToday * g.value) / 100)} heute</span>
                  <span className="tnum w-14 shrink-0 text-right font-semibold">{fmtPct(g.value)}</span>
                </li>
              ))}
            </ul>
          </Panel>

          <Panel
            title="Wiedereinlagerung" icon={<Warehouse />} hint="Ziel der Retouren, Anteil am Volumen"
            className="min-h-[280px] flex-1" bodyClassName="flex flex-col justify-between gap-3"
          >
            <div className="grid grid-cols-2 gap-3">
              <Stat label="Zurück in den Bestand" value={fmtShare(restockTotals.stockShare)} sub={`${fmtInt(restockTotals.stockRate)} Retouren/h`} />
              <Stat label="Ins Sperrlager" value={fmtShare(restockTotals.blockedShare)} sub={`${fmtInt(restockTotals.blockedRate)} Retouren/h, B-Ware und Sperrware`} />
            </div>
            <RankBars rows={restock} format={(v) => fmtShare(v)} onSelect={openTarget} />
          </Panel>
        </div>
      </div>
      )}
    </div>
  );
}
