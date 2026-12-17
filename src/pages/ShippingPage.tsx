import { useMemo } from 'react';
import { ArrowRight, CalendarClock, ChartLine, Store, Timer, TriangleAlert } from 'lucide-react';
import { BarChart, LineChart } from '../components/charts';
import { Badge, Delta, Empty, Legend, Meter, PageHeader, Panel, PriorityBadge, Stat, StatusTag, cx } from '../components/ui';
import { ZONE_BY_ID } from '../data/layout';
import { activeIncidents, atRiskShipments, kpiDelta, kpiSeries, readyParcels, tourViews, type TourView } from '../domain/selectors';
import type { Incident, Status } from '../domain/types';
import { C, CHANNEL_COLOR, STATUS_COLOR } from '../lib/colors';
import { fmtDuration, fmtInt, fmtPct, fmtShare, fmtTime } from '../lib/format';
import { formatDayMinute } from '../sim/demand';
import { useNexus } from '../store/useNexus';
import { Cell, Dot, Fill, KpiTile, RiskTag, rowLink, snapshotLabels, useTwinLinks } from './shared-ops';

type Channel = 'online' | 'store';

const CHANNEL_LABEL: Record<Channel, string> = { online: 'Online', store: 'Filiale' };
const CUTOFF_TITLE: Record<Channel, string> = { online: 'Online · Paketdienst', store: 'Filiale · Tour' };
const SHIPPING_ZONES: Incident['zone'][] = ['picking', 'packing', 'shipping'];
const BACKLOG_WINDOW = 120;

/** Störung trifft den Versand: Auftragsfluss betroffen und Bereich liegt auf dem Weg zur Rampe. */
const hitsShipping = (i: Incident) =>
  SHIPPING_ZONES.includes(i.zone) && i.affectedFlows.some((f) => f === 'online' || f === 'store');

function CutoffCard({ channel, tour }: { channel: Channel; tour: TourView | undefined }) {
  if (!tour) {
    return <div className="rounded-lg border border-line bg-raise/40"><Empty>Keine offene Tour für {CHANNEL_LABEL[channel]}.</Empty></div>;
  }
  const risk = tour.risk === 'departed' ? 'ok' : tour.risk;
  return (
    <div className="flex min-w-0 flex-col justify-between gap-2.5 rounded-lg border border-line bg-raise/40 px-3.5 py-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[13.5px] font-semibold"><Dot color={CHANNEL_COLOR[channel]}>{CUTOFF_TITLE[channel]}</Dot></span>
        <RiskTag risk={risk} />
      </div>
      <div className="flex items-end justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-baseline gap-1.5">
            <span className="value-xl tnum">{formatDayMinute(tour.cutoffMin)}</span>
            <span className="label">Uhr</span>
          </div>
          <div className="label mt-1">{tour.name} · {tour.carrier}</div>
        </div>
        <div className="shrink-0 text-right">
          <div className="label">Cut-off in</div>
          <div className="value-lg tnum">{fmtDuration(tour.minutesLeft)}</div>
          <div className="label mt-1">Tor {tour.gate} · Abholung {formatDayMinute(tour.pickupMin)}</div>
        </div>
      </div>
      <Meter
        value={tour.progress} color={CHANNEL_COLOR[channel]} height={7}
        label={`Bereitgestellt ${fmtShare(tour.progress)}`}
        right={`${fmtInt(tour.staged)} / ${fmtInt(tour.planned)} Aufträge`}
      />
      <div className="label">
        {tour.gap >= 0.5
          ? <>Prognose: <span className="font-semibold text-ink">{fmtInt(tour.gap)} Aufträge</span> voraussichtlich nicht rechtzeitig</>
          : <>Prognose: Planmenge bis Cut-off erreichbar, noch {fmtInt(tour.remaining)} Aufträge offen</>}
      </div>
    </div>
  );
}

export default function ShippingPage() {
  const sim = useNexus((s) => s.sim);
  const selectIncident = useNexus((s) => s.selectIncident);
  const setView = useNexus((s) => s.setView);
  const { goZone } = useTwinLinks();

  const tours = useMemo(() => tourViews(sim), [sim]);
  const next = useMemo(() => ({
    online: tours.find((t) => !t.departed && t.channel === 'online'),
    store: tours.find((t) => !t.departed && t.channel === 'store'),
  }), [tours]);

  const head = useMemo(() => {
    const departed = sim.tours.filter((t) => t.departed);
    const planned = departed.reduce((a, t) => a + t.planned, 0);
    const missed = departed.reduce((a, t) => a + t.missed, 0);
    const ship = sim.zones.shipping;
    const pack = sim.zones.packing;
    return {
      ready: readyParcels(sim),
      backlogDelta: kpiDelta(sim, 'shipBacklog', 60).abs,
      shipments: ship.throughput * ZONE_BY_ID.shipping.unitFactor,
      shipUtil: ship.utilization,
      parcels: pack.throughput * ZONE_BY_ID.packing.unitFactor,
      packUtil: pack.utilization,
      atRisk: atRiskShipments(sim),
      departed: departed.length,
      missed,
      fulfilment: planned > 0 ? 1 - missed / planned : null,
    };
  }, [sim]);

  const storeBars = useMemo(
    () => sim.tours
      .filter((t) => t.channel === 'store')
      .sort((a, b) => a.cutoffMin - b.cutoffMin)
      .map((t) => ({ label: `${t.name.split(' ').pop() ?? t.name} ${formatDayMinute(t.cutoffMin)}`, values: [t.planned, t.staged] })),
    [sim.tours],
  );

  const backlog = useMemo(() => ({
    data: kpiSeries(sim, 'shipBacklog', BACKLOG_WINDOW),
    labels: snapshotLabels(sim.history.slice(-BACKLOG_WINDOW)),
  }), [sim]);

  const incidents = useMemo(() => activeIncidents(sim).filter(hitsShipping), [sim]);
  const worst: Status = incidents.some((i) => !i.planned && (i.priority === 'critical' || i.priority === 'high'))
    ? 'critical' : incidents.some((i) => !i.planned) ? 'warn' : incidents.length ? 'maintenance' : 'ok';

  const openIncident = (id: string) => { selectIncident(id); setView('incidents'); };
  const openShipping = () => goZone('shipping');

  return (
    <div className="flex h-full flex-col gap-3 p-3">
      <PageHeader title="Versand" subtitle="Cut-offs, Tourenplan und Versandleistung für Paketdienst und Filialbelieferung">
        {incidents.length > 0 && (
          <button
            type="button" className="btn" onClick={() => openIncident(incidents[0].id)}
            title={`Dringendste Störung öffnen: ${incidents[0].title} (${incidents[0].assetName})`}
          >
            <TriangleAlert className="size-[15px]" style={{ color: STATUS_COLOR[worst] }} aria-hidden />
            {incidents.length === 1 ? '1 Störung betrifft den Versand' : `${fmtInt(incidents.length)} Störungen betreffen den Versand`}
          </button>
        )}
      </PageHeader>

      <div className="scroll-y grid flex-1 grid-cols-12 gap-3 min-[1600px]:grid-rows-[auto_minmax(452px,1fr)_minmax(250px,1fr)]">
        {/* Kennzahlen */}
        <div className="col-span-12 grid grid-cols-4 gap-3 min-[1600px]:grid-cols-7">
          <KpiTile>
            <Stat label="Versandbereite Pakete" value={fmtInt(head.ready)} sub="auf offenen Touren bereitgestellt" />
          </KpiTile>
          <KpiTile>
            <Stat
              label="Versandrückstand" value={fmtInt(sim.shipBacklog)} unit="Aufträge"
              delta={<Delta value={head.backlogDelta} unit="" digits={0} goodWhen="down" />} sub="Veränderung in 60 min"
            />
          </KpiTile>
          <KpiTile>
            <Stat label="Sendungen pro Stunde" value={fmtInt(head.shipments)} sub={`Auslastung Versand ${fmtShare(head.shipUtil)}`} />
          </KpiTile>
          <KpiTile>
            <Stat label="Packleistung" value={fmtInt(head.parcels)} unit="Pakete/h" sub={`Auslastung Verpackung ${fmtShare(head.packUtil)}`} />
          </KpiTile>
          <KpiTile>
            <Stat label="Versandfehlerquote" value={fmtPct(sim.kpis.shipErrorRate, 2)} sub="Anteil fehlerhafter Sendungen" />
          </KpiTile>
          <KpiTile status={head.atRisk >= 0.5 ? 'warn' : 'ok'}>
            <Stat label="Gefährdete Sendungen" value={fmtInt(head.atRisk)} unit="Aufträge" sub="voraussichtlich nach Cut-off fertig" />
          </KpiTile>
          <KpiTile className="col-span-2 min-[1600px]:col-span-1">
            <Stat
              label="Cut-off-Erfüllung heute" value={head.fulfilment === null ? '–' : fmtPct(head.fulfilment * 100)}
              sub={head.fulfilment === null
                ? 'noch keine Tour abgefahren'
                : `${fmtInt(head.departed)} Touren, ${fmtInt(head.missed)} Aufträge verpasst`}
            />
          </KpiTile>
        </div>

        {/* Nächster Cut-off */}
        <Cell className="col-span-12 min-[1600px]:col-span-3">
          <Panel title="Nächster Cut-off" icon={<Timer />} hint="je Kanal" bodyClassName="grid grid-cols-2 gap-3 min-[1600px]:grid-cols-1">
            <CutoffCard channel="online" tour={next.online} />
            <CutoffCard channel="store" tour={next.store} />
          </Panel>
        </Cell>

        {/* Tourenplan */}
        <Panel
          title="Tourenplan" icon={<CalendarClock />} hint={`${fmtInt(tours.length)} Touren, Mengen in Aufträgen`}
          className="col-span-12 min-h-[452px] min-[1600px]:col-span-9" bodyClassName="flex flex-col px-0 pb-0"
        >
          <div className="min-h-0 flex-1 overflow-auto rounded-b-(--radius-panel)">
            <table className="tbl">
              <thead>
                <tr>
                  <th className="pl-4">Tour</th>
                  <th>Dienstleister</th>
                  <th>Kanal</th>
                  <th>Tor</th>
                  <th className="num">Cut-off</th>
                  <th className="num">Abholung</th>
                  <th className="num">Plan</th>
                  <th className="num">Bereitgestellt</th>
                  <th>Fortschritt</th>
                  <th className="num">Prognose / Lücke</th>
                  <th className="pr-4">Status</th>
                </tr>
              </thead>
              <tbody>
                {tours.map((t) => {
                  const active = next[t.channel]?.id === t.id;
                  return (
                    <tr key={t.id} {...rowLink(openShipping, 'Versand in der 3D-Ansicht zeigen')} className={cx('clickable', t.departed && 'text-mute')}>
                      <td className={cx('pl-4 font-medium', !t.departed && 'text-ink')}>{t.name}</td>
                      <td>{t.carrier}</td>
                      <td><Dot color={CHANNEL_COLOR[t.channel]}>{CHANNEL_LABEL[t.channel]}</Dot></td>
                      <td className="tnum">{t.gate}</td>
                      <td className="num">{formatDayMinute(t.cutoffMin)}</td>
                      <td className="num">{formatDayMinute(t.pickupMin)}</td>
                      <td className="num">{fmtInt(t.planned)}</td>
                      <td className="num">{fmtInt(t.staged)}</td>
                      <td className="w-[19%]">
                        <div className="flex items-center gap-2">
                          <div className="min-w-20 flex-1"><Meter value={t.progress} color={t.departed ? C.dim : CHANNEL_COLOR[t.channel]} /></div>
                          <span className="tnum w-10 text-right">{fmtShare(t.progress)}</span>
                        </div>
                      </td>
                      <td className="num">
                        {t.departed
                          ? t.missed > 0 ? `${fmtInt(t.missed)} verpasst` : 'vollständig'
                          : !active ? <span className="text-mute" title="Bereitstellung beginnt nach dem vorherigen Cut-off des Kanals">–</span>
                            : t.gap >= 0.5 ? `Lücke ${fmtInt(t.gap)}` : 'erreichbar'}
                      </td>
                      <td className="pr-4">
                        {t.risk === 'departed'
                          ? <Badge color={C.mute}>Abgefahren</Badge>
                          : <RiskTag risk={t.risk} />}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Panel>

        {/* Störungen mit Versandbezug */}
        <Panel
          title="Störungen mit Auswirkung auf den Versand" icon={<TriangleAlert />}
          hint={incidents.length ? `${fmtInt(incidents.length)} aktiv` : undefined}
          className={cx(
            'col-span-12 min-h-[200px] min-[1100px]:col-span-4 min-[1600px]:col-span-3',
            worst === 'critical' && 'border-danger/55', worst === 'warn' && 'border-warn/55',
          )}
          bodyClassName="flex flex-col"
        >
          {incidents.length === 0 ? (
            <div className="grid flex-1 place-items-center text-center">
              <div>
                <StatusTag status="ok" label="Keine aktive Störung" />
                <p className="label mt-1">Kommissionierung, Verpackung und Versand laufen ohne Einschränkung.</p>
              </div>
            </div>
          ) : (
            <ul className="scroll-y -mr-2 flex-1 space-y-2 pr-2">
              {incidents.map((inc) => (
                <li key={inc.id} className="rounded-lg border border-line bg-raise/40 px-3 py-2.5">
                  <div className="flex items-start gap-2.5">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <PriorityBadge priority={inc.priority} planned={inc.planned} />
                        <span className="text-[13.5px] font-semibold leading-snug">{inc.title}</span>
                      </div>
                      <div className="label mt-1 leading-snug">{inc.assetName} · {ZONE_BY_ID[inc.zone].name}</div>
                    </div>
                    <button type="button" className="btn shrink-0" onClick={() => openIncident(inc.id)}>
                      Störung öffnen <ArrowRight className="size-3.5" aria-hidden />
                    </button>
                  </div>
                  <div className="mt-2 flex flex-wrap gap-x-4 gap-y-0.5 border-t border-line pt-2 text-[13px]">
                    <span><span className="text-mute">Betroffene Aufträge</span> <span className="tnum font-semibold">{fmtInt(inc.affectedOrders)}</span></span>
                    <span><span className="text-mute">Kapazität</span> <span className="tnum font-semibold">−{fmtShare(inc.impact)}</span></span>
                    <span><span className="text-mute">Behebung ca.</span> <span className="tnum font-semibold">{fmtTime(inc.eta)}</span></span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        {/* Filialbelieferung */}
        <Panel
          title="Filialbelieferung Plan / Ist" icon={<Store />} hint="Aufträge je Tour"
          className="col-span-12 min-h-[240px] min-[1100px]:col-span-4" bodyClassName="flex flex-col gap-2"
        >
          <Legend items={[{ label: 'Plan', color: C.mute }, { label: 'Bereitgestellt', color: CHANNEL_COLOR.store }]} />
          <Fill min={150}>
            {(h) => (
              <BarChart
                height={h} data={storeBars} format={(v) => `${fmtInt(v)} Aufträge`}
                series={[{ name: 'Plan', color: C.mute }, { name: 'Bereitgestellt', color: CHANNEL_COLOR.store }]}
              />
            )}
          </Fill>
        </Panel>

        {/* Verlauf Versandrückstand */}
        <Panel
          title="Verlauf Versandrückstand" icon={<ChartLine />} hint={`Aufträge, letzte ${fmtDuration(BACKLOG_WINDOW)}`}
          className="col-span-12 min-h-[240px] min-[1100px]:col-span-4 min-[1600px]:col-span-5" bodyClassName="flex flex-col"
        >
          <Fill min={150}>
            {(h) => (
              <LineChart
                height={h} labels={backlog.labels} yMin={0} format={(v) => `${fmtInt(v)} Aufträge`}
                series={[{ name: 'Versandrückstand', color: C.primary, data: backlog.data, area: true }]}
              />
            )}
          </Fill>
        </Panel>
      </div>
    </div>
  );
}
