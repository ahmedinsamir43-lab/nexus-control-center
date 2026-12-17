import { useMemo, useState } from 'react';
import { ChartNoAxesColumn, ClipboardList, GitCompareArrows, ListFilter, TrendingUp } from 'lucide-react';
import { BarChart, LineChart, RankBars } from '../components/charts';
import { Delta, Empty, Legend, Meter, PageHeader, Panel, Segmented, Stat } from '../components/ui';
import { ageBuckets, criticalOrderEstimate, kpiDelta, ordersInProcess, ordersVsPlan } from '../domain/selectors';
import type { OrderRow } from '../domain/types';
import { C, CHANNEL_COLOR } from '../lib/colors';
import { fmtDuration, fmtInt, fmtPct, fmtShare, fmtTime } from '../lib/format';
import { useNexus } from '../store/useNexus';
import { Cell, Dot, Fill, KeyValue, KpiTile, RISK_RANK, RiskTag, fmtDue, rowLink, snapshotLabels, useTwinLinks } from './shared-ops';

type Channel = 'online' | 'store';
type OrderFilter = 'all' | 'critical' | 'online' | 'store';
type Span = '120' | '240' | '480';

const CHANNELS: { id: Channel; title: string; short: string }[] = [
  { id: 'online', title: 'Online / B2C', short: 'Online' },
  { id: 'store', title: 'Filialen / B2B', short: 'Filiale' },
];

const PRIORITIES: { id: OrderRow['priority']; channel: Channel }[] = [
  { id: 'Express', channel: 'online' },
  { id: 'Standard', channel: 'online' },
  { id: 'Filiale', channel: 'store' },
  { id: 'Nachschub', channel: 'store' },
];

export default function OrdersPage() {
  const sim = useNexus((s) => s.sim);
  const { goZone } = useTwinLinks();
  const [filter, setFilter] = useState<OrderFilter>('all');
  const [span, setSpan] = useState<Span>('240');

  const k = sim.kpis;
  const sample = sim.orders.length;

  const head = useMemo(() => ({
    vsPlan: ordersVsPlan(sim),
    openDelta: kpiDelta(sim, 'openOrders', 60).abs,
    inProcess: ordersInProcess(sim),
    criticalEstimate: criticalOrderEstimate(sim),
    criticalSample: sim.orders.filter((o) => o.risk === 'critical').length,
  }), [sim]);

  const demand = useMemo(() => {
    const snaps = sim.history.slice(-Number(span));
    return {
      labels: snapshotLabels(snaps),
      series: [
        { name: 'Online', color: CHANNEL_COLOR.online, data: snaps.map((h) => h.demand.online) },
        { name: 'Filiale', color: CHANNEL_COLOR.store, data: snaps.map((h) => h.demand.store) },
        { name: 'Retouren', color: CHANNEL_COLOR.returns, data: snaps.map((h) => h.demand.returns) },
      ],
      last: snaps[snaps.length - 1]?.demand,
    };
  }, [sim.history, span]);

  const ages = useMemo(() => ageBuckets(sim).map((b) => ({ label: b.label, values: [b.value] })), [sim]);

  const priorities = useMemo(
    () => PRIORITIES.map((p) => {
      const count = sim.orders.filter((o) => o.priority === p.id).length;
      return { key: p.id, label: p.id, value: count, color: CHANNEL_COLOR[p.channel], note: fmtShare(count / Math.max(1, sample)) };
    }),
    [sim.orders, sample],
  );

  const counts = useMemo(() => ({
    all: sim.orders.length,
    critical: sim.orders.filter((o) => o.risk === 'critical').length,
    online: sim.orders.filter((o) => o.channel === 'online').length,
    store: sim.orders.filter((o) => o.channel === 'store').length,
  }), [sim.orders]);

  const rows = useMemo(
    () => sim.orders
      .filter((o) => filter === 'all' || (filter === 'critical' ? o.risk === 'critical' : o.channel === filter))
      .sort((a, b) => RISK_RANK[a.risk] - RISK_RANK[b.risk] || a.dueMin - b.dueMin || a.id.localeCompare(b.id)),
    [sim.orders, filter],
  );

  return (
    <div className="flex h-full flex-col gap-3 p-3">
      <PageHeader title="Aufträge" subtitle="Auftragseingang, Rückstand und verfolgte Aufträge nach Kanal" />

      <div className="scroll-y grid flex-1 grid-cols-12 gap-3 min-[1600px]:grid-rows-[auto_minmax(250px,4fr)_minmax(400px,8fr)]">
        {/* Kennzahlen */}
        <div className="col-span-12 grid grid-cols-3 gap-3 min-[1100px]:grid-cols-6">
          <KpiTile>
            <Stat label="Aufträge heute" value={fmtInt(k.ordersToday)} delta={<Delta value={head.vsPlan} />} sub="gegenüber Plan bis jetzt" />
          </KpiTile>
          <KpiTile>
            <Stat
              label="Offene Aufträge" value={fmtInt(k.openOrders)}
              delta={<Delta value={head.openDelta} unit="" digits={0} goodWhen="down" />} sub="Veränderung in 60 min"
            />
          </KpiTile>
          <KpiTile>
            <Stat
              label="Aufträge in Bearbeitung" value={fmtInt(head.inProcess)}
              sub={`${fmtShare(head.inProcess / Math.max(1, k.openOrders))} der offenen Aufträge`}
            />
          </KpiTile>
          <KpiTile status={head.criticalSample > 0 ? 'critical' : 'ok'}>
            <Stat
              label="Kritische Aufträge" value={fmtInt(head.criticalEstimate)}
              sub={`Hochrechnung (${fmtInt(head.criticalSample)} von ${fmtInt(sample)})`}
            />
          </KpiTile>
          <KpiTile>
            <Stat label="Durchlaufzeit" value={fmtInt(k.leadTimeMin)} unit="min" sub={`Ø je Auftrag (${fmtDuration(k.leadTimeMin)})`} />
          </KpiTile>
          <KpiTile>
            <Stat label="First Pass Yield" value={fmtPct(k.firstPassYield)} sub={`Nacharbeit ${fmtPct(k.reworkRate)}`} />
          </KpiTile>
        </div>

        {/* Kanalvergleich */}
        <Cell className="col-span-12 min-[1100px]:col-span-5">
          <Panel title="Online / B2C gegen Filialen / B2B" icon={<GitCompareArrows />} hint="in Aufträgen" bodyClassName="grid grid-cols-2 gap-3">
            {CHANNELS.map((ch) => {
              const received = sim.received[ch.id];
              const done = sim.completed[ch.id];
              return (
                <div key={ch.id} className="flex min-w-0 flex-col justify-between gap-3 rounded-lg border border-line bg-raise/40 px-3.5 py-3">
                  <div className="text-[13.5px] font-semibold"><Dot color={CHANNEL_COLOR[ch.id]}>{ch.title}</Dot></div>
                  <Stat label="Eingang heute" value={fmtInt(received)} size="xl" />
                  <Meter
                    value={done / Math.max(1, received)} color={CHANNEL_COLOR[ch.id]}
                    label="Erledigt" right={`${fmtInt(done)} · ${fmtShare(done / Math.max(1, received), 1)}`}
                  />
                  <div className="space-y-1.5 border-t border-line pt-2.5">
                    <KeyValue label="Auftragsvorrat">{fmtInt(sim.pool[ch.id])}</KeyValue>
                    <KeyValue label="Versandrate aktuell">{fmtInt(sim.shipRate[ch.id])} /h</KeyValue>
                  </div>
                </div>
              );
            })}
          </Panel>
        </Cell>

        {/* Auftragseingang über die Zeit */}
        <Panel
          title="Auftragseingang nach Kanal" icon={<TrendingUp />} hint="Eingang pro Stunde"
          className="col-span-12 min-h-[250px] min-[1100px]:col-span-7" bodyClassName="flex flex-col gap-2"
          action={
            <Segmented<Span>
              size="sm" ariaLabel="Zeitraum" value={span} onChange={setSpan}
              options={[{ value: '120', label: '2 h' }, { value: '240', label: '4 h' }, { value: '480', label: '8 h' }]}
            />
          }
        >
          <Legend
            items={demand.series.map((s, i) => ({
              label: s.name, color: s.color,
              value: demand.last ? fmtInt([demand.last.online, demand.last.store, demand.last.returns][i]) : undefined,
            }))}
          />
          <Fill min={150}>
            {(h) => <LineChart height={h} series={demand.series} labels={demand.labels} yMin={0} format={(v) => `${fmtInt(v)} /h`} />}
          </Fill>
        </Panel>

        {/* Verfolgte Aufträge */}
        <Panel
          title="Verfolgte Aufträge (Stichprobe)" icon={<ClipboardList />}
          hint={`${fmtInt(sample)} verfolgte von ${fmtInt(k.openOrders)} offenen Aufträgen`}
          className="order-last col-span-12 min-h-[420px] min-[1600px]:order-none min-[1600px]:col-span-9" bodyClassName="flex flex-col px-0 pb-0"
          action={
            <Segmented<OrderFilter>
              size="sm" ariaLabel="Aufträge filtern" value={filter} onChange={setFilter}
              options={[
                { value: 'all', label: `Alle ${counts.all}` },
                { value: 'critical', label: `Kritisch ${counts.critical}` },
                { value: 'online', label: `Online ${counts.online}` },
                { value: 'store', label: `Filiale ${counts.store}` },
              ]}
            />
          }
        >
          <div className="min-h-0 flex-1 overflow-auto rounded-b-(--radius-panel)">
            {rows.length === 0 ? (
              <Empty>Kein verfolgter Auftrag entspricht diesem Filter.</Empty>
            ) : (
              <table className="tbl">
                <thead>
                  <tr>
                    <th className="pl-4">Auftrag</th>
                    <th>Kanal</th>
                    <th>Priorität</th>
                    <th className="num">Positionen</th>
                    <th className="num">Artikel</th>
                    <th className="num">Alter</th>
                    <th>Station</th>
                    <th className="num">Restdauer</th>
                    <th className="num">Fällig in</th>
                    <th className="pr-4">Risiko</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((o) => {
                    const zone = o.zone;
                    return (
                      <tr key={o.id} {...(zone ? rowLink(() => goZone(zone), `${o.stage} in der 3D-Ansicht zeigen`) : {})}>
                        <td className="tnum pl-4 font-medium">{o.id}</td>
                        <td><Dot color={CHANNEL_COLOR[o.channel]}>{o.channel === 'online' ? 'Online' : 'Filiale'}</Dot></td>
                        <td className={o.priority === 'Express' ? 'font-semibold' : undefined}>{o.priority}</td>
                        <td className="num">{fmtInt(o.lines)}</td>
                        <td className="num">{fmtInt(o.items)}</td>
                        <td className="num">{fmtDuration(o.ageMin)}</td>
                        <td className={zone ? undefined : 'text-mute'}>{o.stage}</td>
                        <td className="num">{fmtDuration(o.etaMin)}</td>
                        <td className="num">
                          {fmtDue(o.dueMin)} <span className="text-mute">· {fmtTime(o.dueAt)}</span>
                        </td>
                        <td className="pr-4"><RiskTag risk={o.risk} /></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </Panel>

        {/* Rückstand und Priorität */}
        <div className="col-span-12 grid grid-cols-1 gap-3 min-[1100px]:grid-cols-2 min-[1600px]:col-span-3 min-[1600px]:flex min-[1600px]:min-h-0 min-[1600px]:flex-col">
          {/* Rückstand nach Alter */}
          <Panel
            title="Rückstand nach Alter" icon={<ChartNoAxesColumn />} hint="offene Aufträge"
            className="min-h-[230px] min-[1600px]:flex-1" bodyClassName="flex flex-col"
          >
            <Fill min={150}>
              {(h) => <BarChart height={h} data={ages} series={[{ name: 'Offene Aufträge', color: C.primary }]} />}
            </Fill>
          </Panel>

          {/* Auftragspriorität */}
          <Panel
            title="Auftragspriorität" icon={<ListFilter />} hint={`Stichprobe, ${fmtInt(sample)} Aufträge`}
            className="min-[1600px]:shrink-0" bodyClassName="flex flex-col justify-between gap-3"
          >
            <RankBars rows={priorities} />
            <Legend
              className="border-t border-line pt-2.5"
              items={CHANNELS.map((ch) => ({ label: ch.short, color: CHANNEL_COLOR[ch.id], value: fmtInt(counts[ch.id]) }))}
            />
          </Panel>
        </div>
      </div>
    </div>
  );
}
