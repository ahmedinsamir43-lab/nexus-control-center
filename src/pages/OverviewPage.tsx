/**
 * Hauptdashboard: KPI-Leiste, 3D-Lagerübersicht mit Materialfluss, Störungen/Systemstatus
 * und vier Fachpanels. Jedes Element führt per Klick in die passende Detailansicht.
 */
import { useMemo, useState, type ReactNode } from 'react';
import {
  ArrowRight, ChevronRight, CircleCheck, ClipboardList, Clock, Cog, Gauge, Info, OctagonAlert, Timer, TriangleAlert, Truck, Undo2, Users,
} from 'lucide-react';
import { BarChart, Donut, LineChart, Ring, Sparkline } from '../components/charts';
import { TwinView } from '../components/twin/TwinView';
import { Delta, Empty, Meter, Panel, PriorityBadge, Segmented, StatusDot, cx, utilColor } from '../components/ui';
import { ZONE_BY_ID } from '../data/layout';
import {
  activeIncidents, backlogs, criticalAssets, kpiDelta, kpiSeries, nextTour, ordersVsPlan, readyParcels, staffTotals, systemStatus,
} from '../domain/selectors';
import type { Incident, Status } from '../domain/types';
import { C, CHANNEL_COLOR, STATUS_COLOR } from '../lib/colors';
import { fmt1, fmtDuration, fmtInt, fmtPct, fmtTime } from '../lib/format';
import { formatDayMinute, shiftAt, shiftEnd } from '../sim/demand';
import { useNexus, type View } from '../store/useNexus';

/* ---------- KPI-Karte ---------- */

function KpiCard({
  icon, label, value, delta, deltaNote, series, status, onClick,
}: {
  icon: ReactNode;
  label: string;
  value: string;
  delta: ReactNode;
  deltaNote: string;
  series: number[];
  status: Status;
  onClick: () => void;
}) {
  const statusText = status === 'ok' ? 'im Soll' : status === 'warn' ? 'beobachten' : 'kritisch';
  return (
    <button type="button" onClick={onClick} className="panel group flex min-w-0 flex-col px-4 py-3 text-left transition-colors hover:border-line2 max-[1500px]:px-3 max-[1500px]:py-2.5" title={`${label} – Details öffnen`}>
      <div className="flex items-center gap-2 text-[15px] font-medium max-[1500px]:text-[13.5px]">
        <span className="shrink-0 text-mute [&>svg]:size-[19px] max-[1500px]:[&>svg]:size-[17px]">{icon}</span>
        <span className="min-w-0 flex-1 truncate">{label}</span>
        <span className="flex shrink-0 items-center gap-1.5 text-[12px] font-normal text-mute" title={statusText}>
          <StatusDot status={status} pulse size={8} /><span className="max-[1500px]:sr-only">{statusText}</span>
        </span>
      </div>
      <div className="mt-1.5 flex items-end gap-2">
        <div className="min-w-0">
          <div className="value-xl">{value}</div>
          <div className="mt-1 flex items-center gap-1.5 whitespace-nowrap">{delta}<span className="label">{deltaNote}</span></div>
        </div>
        <Sparkline data={series} color={STATUS_COLOR[status] === C.ok ? C.primary : STATUS_COLOR[status]} height={46} className="ml-auto w-[42%] min-w-[60px] max-[1500px]:w-[34%]" />
      </div>
    </button>
  );
}

/* ---------- Rechte Spalte ---------- */

function IncidentItem({ i, selected, onSelect }: { i: Incident; selected: boolean; onSelect: () => void }) {
  const Icon = i.planned ? Info : i.priority === 'critical' || i.priority === 'high' ? OctagonAlert : TriangleAlert;
  const color = i.planned ? C.primary : i.priority === 'critical' || i.priority === 'high' ? C.danger : C.warn;
  return (
    <button type="button" onClick={onSelect} className={cx('row-hover flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left', selected && 'bg-[rgb(35_137_255_/_0.14)]')} title="Im 3D-Modell anzeigen">
      <Icon className="size-6 shrink-0" style={{ color }} aria-hidden />
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium">{i.title}</span>
        <span className="label tnum block truncate">seit {fmtTime(i.ts)} Uhr · {i.planned ? `geplant bis ${fmtTime(i.eta)} Uhr` : `Kapazität −${Math.round(i.impact * 100)} % · ${fmtInt(i.affectedOrders)} Aufträge`}</span>
      </span>
      <PriorityBadge priority={i.priority} planned={i.planned} />
    </button>
  );
}

function PanelLink({ to, children = 'Details' }: { to: View; children?: ReactNode }) {
  const setView = useNexus((s) => s.setView);
  return (
    <button type="button" onClick={() => setView(to)} className="flex items-center gap-1 text-[13px] text-mute hover:text-ink">
      {children}<ArrowRight className="size-3.5" aria-hidden />
    </button>
  );
}

export default function OverviewPage() {
  const sim = useNexus((s) => s.sim);
  const setView = useNexus((s) => s.setView);
  const selectIncident = useNexus((s) => s.selectIncident);
  const selectedIncident = useNexus((s) => s.selectedIncident);
  const selectAsset = useNexus((s) => s.selectAsset);
  const selectZone = useNexus((s) => s.selectZone);
  const [sideTab, setSideTab] = useState<'assets' | 'backlog'>('assets');

  const k = sim.kpis;
  const d = useMemo(() => ({
    throughput: kpiDelta(sim, 'throughput'), sla: kpiDelta(sim, 'sla'), availability: kpiDelta(sim, 'availability'), open: kpiDelta(sim, 'openOrders'),
    intake: sim.history.slice(-60).map((h) => h.demand.online + h.demand.store + h.demand.returns),
    sThroughput: kpiSeries(sim, 'throughput'), sSla: kpiSeries(sim, 'sla'), sAvail: kpiSeries(sim, 'availability'), sOpen: kpiSeries(sim, 'openOrders'),
  }), [sim]);
  const incidents = useMemo(() => activeIncidents(sim), [sim]);
  const systems = useMemo(() => systemStatus(sim), [sim]);
  const critical = useMemo(() => criticalAssets(sim, 5), [sim]);
  const jams = useMemo(() => backlogs(sim).slice(0, 5), [sim]);
  const tour = useMemo(() => nextTour(sim, 'online'), [sim]);
  const staff = useMemo(() => staffTotals(sim), [sim]);

  const planRatio = k.planThroughput > 0 ? k.throughput / k.planThroughput : 1;
  const st = {
    throughput: (planRatio >= 0.97 ? 'ok' : planRatio >= 0.9 ? 'warn' : 'critical') as Status,
    sla: (k.sla >= 97 ? 'ok' : k.sla >= 95 ? 'warn' : 'critical') as Status,
    availability: (k.availability >= 98 ? 'ok' : k.availability >= 96 ? 'warn' : 'critical') as Status,
    open: (k.openOrders < 14500 ? 'ok' : k.openOrders < 17000 ? 'warn' : 'critical') as Status,
  };

  // Auftragslage nach Kanal
  const channel = [
    { label: 'Online', value: sim.received.online, color: CHANNEL_COLOR.online },
    { label: 'Filialen', value: sim.received.store, color: CHANNEL_COLOR.store },
    { label: 'Retouren', value: sim.received.returns, color: CHANNEL_COLOR.returns },
  ];
  const channelTotal = channel.reduce((a, c) => a + c.value, 0) || 1;
  const hist = useMemo(() => sim.history.filter((_, i) => i % 10 === 0), [sim.history]);
  const histLabels = hist.map((h) => fmtTime(h.t));

  const hourNow = new Date(sim.now).getHours();
  const returnBars = sim.hours.slice(Math.max(0, hourNow - 9), hourNow + 1).map((h) => ({ label: `${String(h.hour).padStart(2, '0')}`, values: [h.returns] }));
  const returnsOpen = sim.returns.receivedToday - sim.returns.processedToday;
  const shipWarn = sim.shipBacklog > 900 ? 'critical' : sim.shipBacklog > 450 ? 'warn' : 'ok';

  return (
    <div className="scroll-y flex h-full flex-col gap-3 p-3">
      {/* KPI-Leiste */}
      <div className="grid shrink-0 grid-cols-5 gap-3 max-[1100px]:grid-cols-3">
        <KpiCard icon={<ClipboardList />} label="Aufträge heute" value={fmtInt(k.ordersToday)} delta={<Delta value={ordersVsPlan(sim)} />} deltaNote="ggü. Plan" series={d.intake} status="ok" onClick={() => setView('orders')} />
        <KpiCard icon={<Gauge />} label="Durchsatz Aufträge/h" value={fmtInt(k.throughput)} delta={<Delta value={d.throughput.pct} />} deltaNote="ggü. Vorstunde" series={d.sThroughput} status={st.throughput} onClick={() => setView('analytics')} />
        <KpiCard icon={<CircleCheck />} label="SLA termingerecht" value={fmtPct(k.sla)} delta={<Delta value={d.sla.abs} unit="Pkt." />} deltaNote="ggü. Vorstunde" series={d.sSla} status={st.sla} onClick={() => setView('shipping')} />
        <KpiCard icon={<Cog />} label="Anlagenverfügbarkeit" value={fmtPct(k.availability)} delta={<Delta value={d.availability.abs} unit="Pkt." />} deltaNote="ggü. Vorstunde" series={d.sAvail} status={st.availability} onClick={() => setView('automation')} />
        <KpiCard icon={<Truck />} label="Offene Aufträge" value={fmtInt(k.openOrders)} delta={<Delta value={d.open.pct} goodWhen="down" />} deltaNote="ggü. Vorstunde" series={d.sOpen} status={st.open} onClick={() => setView('orders')} />
      </div>

      {/* 3D-Lager + rechte Spalte */}
      <div className="flex min-h-[300px] flex-1 gap-3">
        <TwinView title="Lagerübersicht – Materialfluss in Echtzeit" className="min-w-0 flex-1" />
        <div className="scroll-y flex min-h-0 w-[340px] shrink-0 flex-col gap-3 max-[1500px]:w-[300px]">
          <Panel title="Aktive Störungen" icon={<TriangleAlert style={{ color: incidents.some((i) => !i.planned) ? C.danger : undefined }} />} action={<PanelLink to="incidents">Alle anzeigen</PanelLink>} bodyClassName="!px-2 scroll-y" className="max-h-[42%] shrink-0">
            {incidents.length === 0 ? <Empty>Keine aktiven Störungen.</Empty> : (
              <ul>{incidents.map((i) => <li key={i.id}><IncidentItem i={i} selected={selectedIncident === i.id} onSelect={() => selectIncident(i.id)} /></li>)}</ul>
            )}
          </Panel>
          <Panel title="Systemstatus" icon={<CircleCheck style={{ color: systems.every((s) => s.status === 'ok') ? C.ok : C.warn }} />} hint="Verfügbarkeit" className="shrink-0">
            <ul className="space-y-1.5">
              {systems.map((s) => (
                <li key={s.system} className="flex items-center gap-3 text-[13.5px]">
                  <StatusDot status={s.status} pulse size={8} />
                  <span className="w-[104px] shrink-0 truncate">{s.label}</span>
                  <span className="min-w-0 flex-1"><Meter value={(s.availability - 80) / 20} color={STATUS_COLOR[s.status === 'maintenance' ? 'ok' : s.status]} height={5} /></span>
                  <span className="tnum w-12 shrink-0 text-right text-mute">{fmtPct(s.availability, 0)}</span>
                </li>
              ))}
            </ul>
          </Panel>
          <Panel
            title={sideTab === 'assets' ? 'Kritische Anlagen' : 'Rückstaus'}
            action={<Segmented size="sm" ariaLabel="Liste wählen" value={sideTab} onChange={setSideTab} options={[{ value: 'assets', label: 'Anlagen' }, { value: 'backlog', label: 'Rückstaus' }]} />}
            bodyClassName="!px-2 scroll-y"
            className="min-h-[120px] flex-1"
          >
            {sideTab === 'assets' ? (
              critical.length === 0 ? <Empty>Alle Anlagen im Normalbetrieb.</Empty> : (
                <ul>
                  {critical.map((r) => (
                    <li key={r.def.id}>
                      <button type="button" onClick={() => selectAsset(r.def.id)} className="row-hover flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left" title="Im 3D-Modell anzeigen">
                        <StatusDot status={r.status} pulse />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[13.5px] font-medium">{r.def.name}</span>
                          <span className="label block truncate">{ZONE_BY_ID[r.def.zone].name} · Rückstau {fmtInt(r.backlog)}</span>
                        </span>
                        <span className="tnum shrink-0 text-[13px]" style={{ color: utilColor(r.utilization) === C.primary ? C.mute : utilColor(r.utilization) }}>{fmtPct(r.utilization * 100, 0)}</span>
                        <ChevronRight className="size-4 shrink-0 text-dim" aria-hidden />
                      </button>
                    </li>
                  ))}
                </ul>
              )
            ) : (
              <ul>
                {jams.map((j) => (
                  <li key={j.zone}>
                    <button type="button" onClick={() => selectZone(j.zone)} className="row-hover flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left" title="Im 3D-Modell anzeigen">
                      <StatusDot status={j.status} pulse />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13.5px] font-medium">{j.name}</span>
                        <span className="label tnum block truncate">{fmtInt(j.backlog)} {j.unit}</span>
                      </span>
                      <span className="tnum shrink-0 text-[13px] text-mute">{fmtDuration(j.delayMin)}</span>
                      <ChevronRight className="size-4 shrink-0 text-dim" aria-hidden />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </div>
      </div>

      {/* Fachpanels */}
      <div className="grid shrink-0 grid-cols-[1.15fr_1.25fr_1.35fr_1.1fr] gap-3 max-[1280px]:grid-cols-2">
        <Panel title="Auftragslage nach Kanal" action={<PanelLink to="orders" />}>
          <div className="flex items-center gap-4">
            <Donut size={108} thickness={12} segments={channel}>
              <div>
                <div className="text-[19px] font-semibold leading-none">{fmtInt(channelTotal)}</div>
                <div className="label mt-0.5 text-[11.5px]">Aufträge<br />heute</div>
              </div>
            </Donut>
            <ul className="min-w-0 flex-1 space-y-1.5 text-[14px]">
              {channel.map((c) => (
                <li key={c.label} className="flex items-center gap-2">
                  <span className="size-3 shrink-0 rounded-full" style={{ background: c.color }} />
                  <span className="min-w-0 flex-1 truncate">{c.label}</span>
                  <span className="tnum font-semibold">{fmtPct((c.value / channelTotal) * 100, 0)}</span>
                </li>
              ))}
            </ul>
          </div>
          <LineChart
            height={84}
            yTicks={2}
            labels={histLabels}
            format={(v) => `${fmtInt(v)}/h`}
            series={[
              { name: 'Online', color: CHANNEL_COLOR.online, data: hist.map((h) => h.demand.online) },
              { name: 'Filialen', color: CHANNEL_COLOR.store, data: hist.map((h) => h.demand.store) },
              { name: 'Retouren', color: CHANNEL_COLOR.returns, data: hist.map((h) => h.demand.returns) },
            ]}
          />
        </Panel>

        <Panel title="Versand & Cut-off" icon={<Truck />} action={<PanelLink to="shipping" />}>
          {tour && (
            <div className="flex h-full flex-col gap-2.5">
              <div className="flex items-end justify-between gap-3">
                <div>
                  <div className="label">Nächster Cut-off (B2C) · {tour.name}</div>
                  <div className="value-lg mt-0.5">{formatDayMinute(tour.cutoffMin)} Uhr</div>
                </div>
                <div className="flex items-center gap-1.5 pb-0.5 text-[15px] font-semibold" style={{ color: tour.risk === 'ok' ? C.ink : STATUS_COLOR[tour.risk === 'critical' ? 'critical' : 'warn'] }}>
                  <Timer className="size-[18px]" aria-hidden />in {fmtDuration(tour.minutesLeft)}
                </div>
              </div>
              <Meter value={tour.progress} color={tour.risk === 'ok' ? C.primary : STATUS_COLOR[tour.risk === 'critical' ? 'critical' : 'warn']} height={7} right={`${fmtInt(tour.staged)} von ${fmtInt(tour.planned)} Aufträgen bereit`} label={tour.risk === 'ok' ? 'im Plan' : tour.risk === 'warn' ? 'gefährdet' : 'kritisch'} />
              <div className="flex items-end justify-between gap-3">
                <div>
                  <div className="label">Versandbereit</div>
                  <div className="value-lg mt-0.5">{fmtInt(readyParcels(sim))} <span className="text-[15px] font-medium text-mute">Pakete</span></div>
                </div>
                <div className="pb-0.5 text-right">
                  <div className="label">Versandrate</div>
                  <div className="tnum text-[15px] font-semibold">{fmtInt(sim.zones.shipping.throughput * ZONE_BY_ID.shipping.unitFactor)} <span className="font-medium text-mute">Sdg./h</span></div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setView('shipping')}
                className="mt-auto flex items-center gap-3 rounded-lg border px-3 py-2 text-left transition-colors hover:bg-[rgb(126_160_214_/_0.06)]"
                style={{ borderColor: shipWarn === 'ok' ? 'var(--color-line2)' : `${STATUS_COLOR[shipWarn]}88`, background: shipWarn === 'ok' ? undefined : `${STATUS_COLOR[shipWarn]}14` }}
              >
                <TriangleAlert className="size-6 shrink-0" style={{ color: shipWarn === 'ok' ? C.mute : STATUS_COLOR[shipWarn] }} aria-hidden />
                <span className="min-w-0 flex-1 leading-tight">
                  <span className="label block">Versandrückstand</span>
                  <span className="tnum text-[16px] font-semibold">{fmtInt(sim.shipBacklog)} Aufträge</span>
                </span>
                <ChevronRight className="size-5 shrink-0 text-mute" aria-hidden />
              </button>
            </div>
          )}
        </Panel>

        <Panel title="Retouren" icon={<Undo2 />} action={<PanelLink to="returns" />}>
          <div className="flex h-full gap-4">
            <div className="flex min-w-0 flex-1 flex-col gap-2">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <div className="label">Retouren heute</div>
                  <div className="value-lg mt-0.5">{fmtInt(sim.returns.receivedToday)}</div>
                  <div className="label tnum">{fmtInt(returnsOpen)} offen</div>
                </div>
                <div>
                  <div className="label">Bearbeitungszeit Ø</div>
                  <div className="value-lg mt-0.5">{fmt1(sim.returns.processingH)} h</div>
                  <div className="label tnum">Wiedereinlagerung {fmtInt(sim.returns.restockMin)} min</div>
                </div>
              </div>
              <div className="min-h-0 flex-1">
                <div className="label">Eingang je Stunde</div>
                <BarChart height={92} data={returnBars} series={[{ name: 'Retouren', color: CHANNEL_COLOR.returns }]} highlight={returnBars.length - 1} />
              </div>
            </div>
            <div className="flex shrink-0 flex-col items-center justify-center gap-1.5">
              <Ring value={sim.returns.resaleRate / 100} color={CHANNEL_COLOR.returns} size={96}>
                <span className="text-[19px] font-semibold">{fmtPct(sim.returns.resaleRate, 0)}</span>
              </Ring>
              <span className="label text-center leading-tight">wieder<br />verfügbar</span>
            </div>
          </div>
        </Panel>

        <Panel title="Schicht & Kapazität" icon={<Users />} action={<PanelLink to="workforce" />}>
          <div className="flex h-full flex-col gap-2.5">
            <div>
              <div className="label">Personal (Ist / Plan)</div>
              <div className="mt-0.5 flex items-baseline gap-2.5">
                <span className="value-lg">{staff.actual} / {staff.plan}</span>
                <Delta value={((staff.actual - staff.plan) / staff.plan) * 100} />
              </div>
            </div>
            {(['picking', 'packing', 'shipping'] as const).map((z) => (
              <Meter key={z} value={sim.zones[z].utilization} color={utilColor(sim.zones[z].utilization)} height={7} label={ZONE_BY_ID[z].name} right={fmtPct(sim.zones[z].utilization * 100, 0)} />
            ))}
            <div className="mt-auto flex items-center gap-2 text-[13.5px] text-mute">
              <Clock className="size-[17px]" aria-hidden />{shiftAt(sim.now).id === 0 ? 'Betriebsruhe bis' : 'Schichtende'} {fmtTime(shiftEnd(sim.now))} Uhr · noch {fmtDuration((shiftEnd(sim.now) - sim.now) / 60000)}
            </div>
          </div>
        </Panel>
      </div>
    </div>
  );
}
