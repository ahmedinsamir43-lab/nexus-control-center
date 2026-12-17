/**
 * Auswertungspanels der Analytics-Seite: Empfehlungen, Engpassprognose, Plan-Ist-Vergleich,
 * Anomalien und Trends. Reine Darstellung – die Zahlen kommen aus `ai/analytics`.
 */
import { useMemo, useRef, useState } from 'react';
import {
  ArrowDownRight, ArrowRight, ArrowUpRight, ChartColumn, ChartLine, Check, ListChecks, ScanSearch, TrendingUp, Undo2,
} from 'lucide-react';
import type {
  Anomaly, BottleneckForecast, PlanActual, Recommendation, RecommendationAction, Trend, ZoneForecast,
} from '../../ai/analytics';
import { ZONE_BY_ID } from '../../data/layout';
import type { ZoneId } from '../../domain/types';
import { C, CHANNEL_COLOR } from '../../lib/colors';
import { fmt1, fmtInt, fmtPct, fmtSigned, fmtTime } from '../../lib/format';
import { BarChart, LineChart, Sparkline } from '../charts';
import { Delta, Empty, Legend, Panel, Stat, StatusDot, cx } from '../ui';
import { DataBasis, Fill, RecPriority, useRunAction } from './shared';

/* ---------- Handlungsempfehlungen ---------- */

export function RecommendationsPanel({ items, className }: { items: Recommendation[]; className?: string }) {
  const runAction = useRunAction();
  const [last, setLast] = useState<{ text: string; ok: boolean; undo: RecommendationAction } | null>(null);
  const high = items.filter((r) => r.priority === 'hoch').length;

  const run = (r: Recommendation) => {
    const result = runAction(r.action);
    if (r.action?.kind === 'moveStaff') {
      setLast({ text: result.message, ok: result.ok, undo: result.ok ? { kind: 'moveStaff', from: r.action.to, to: r.action.from } : null });
    }
  };

  return (
    <Panel
      title="Handlungsempfehlungen"
      icon={<ListChecks />}
      hint={`${items.length} ${items.length === 1 ? 'Empfehlung' : 'Empfehlungen'}${high ? `, ${high} mit hoher Priorität` : ''}`}
      className={className}
      bodyClassName="flex flex-col gap-2"
    >
      <ul className="scroll-y -mr-2 flex-1 space-y-2 pr-2">
        {items.map((r, i) => (
          <li key={r.id} className="rounded-xl border border-line bg-bg2/50 px-3 py-2.5">
            <div className="flex items-start gap-2.5">
              <RecPriority priority={r.priority} />
              <h3 className="min-w-0 flex-1 text-[14px] font-semibold leading-snug">{r.title}</h3>
            </div>
            <p className="mt-1.5 text-[13px] leading-relaxed text-mute">{r.reason}</p>
            <div className="mt-2 flex items-start gap-2">
              <DataBasis items={r.evidence} defaultOpen={i === 0} className="min-w-0 flex-1" />
              {r.action && (
                <button type="button" className={cx('btn shrink-0', r.action.kind === 'moveStaff' && 'btn-primary')} onClick={() => run(r)}>
                  {r.actionLabel ?? 'Anzeigen'}
                  <ArrowRight className="size-3.5" aria-hidden />
                </button>
              )}
            </div>
          </li>
        ))}
      </ul>
      {last && (
        <div className="flex shrink-0 items-center gap-2 rounded-lg border border-line bg-bg2/60 px-2.5 py-1.5 text-[13px] leading-snug" role="status">
          <Check className={cx('size-4 shrink-0', last.ok ? 'text-ok' : 'text-warn')} aria-hidden />
          <span className="min-w-0 flex-1">{last.text}</span>
          {last.undo && (
            <button
              type="button"
              className="btn shrink-0"
              onClick={() => {
                const result = runAction(last.undo);
                setLast({ text: result.ok ? `Rückgängig gemacht. Besetzung wieder: ${result.staffing}.` : result.message, ok: result.ok, undo: null });
              }}
            >
              <Undo2 className="size-3.5" aria-hidden /> Rückgängig
            </button>
          )}
        </div>
      )}
    </Panel>
  );
}

/* ---------- Engpassprognose ---------- */

/**
 * Validierte Serienfarben in fester Reihenfolge (identisch mit den Kanalfarbwerten des
 * Designsystems). Bewusst keine Statusfarben – grün/orange/rot bleiben dem Status vorbehalten.
 */
const SERIES_COLORS = [C.primary, CHANNEL_COLOR.store, CHANNEL_COLOR.returns, CHANNEL_COLOR.transfer];
const SERIES_COUNT = SERIES_COLORS.length;

/**
 * Wählt die kritischsten Bereiche und hält ihre Farbe stabil: ein Bereich behält seinen
 * Farbplatz, solange er angezeigt wird, und fällt erst heraus, wenn er nicht mehr zu den
 * fünf kritischsten zählt (verhindert Flackern an der Grenze).
 */
function useStableSeries(ranked: ZoneForecast[]): { zone: ZoneForecast; color: string }[] {
  const slots = useRef<Map<ZoneId, number>>(new Map());
  const order = ranked.map((z) => z.zone).join('|');
  return useMemo(() => {
    const prev = slots.current;
    const keepable = new Set(ranked.slice(0, SERIES_COUNT + 1).map((z) => z.zone));
    const next = new Map<ZoneId, number>();
    for (const [zone, slot] of prev) if (keepable.has(zone)) next.set(zone, slot);
    for (const z of ranked) {
      if (next.size >= SERIES_COUNT) break;
      if (next.has(z.zone)) continue;
      const used = new Set(next.values());
      let slot = 0;
      while (used.has(slot)) slot++;
      next.set(z.zone, slot);
    }
    slots.current = next;
    return [...next.entries()]
      .sort((a, b) => a[1] - b[1])
      .flatMap(([zone, slot]) => {
        const z = ranked.find((x) => x.zone === zone);
        return z ? [{ zone: z, color: SERIES_COLORS[slot] }] : [];
      });
    // `order` fasst die Rangfolge zusammen; die Verläufe selbst hängen an `ranked`.
  }, [order, ranked]);
}

export function ForecastPanel({ fc, className }: { fc: BottleneckForecast; className?: string }) {
  const series = useStableSeries(fc.zones);
  const runAction = useRunAction();
  return (
    <Panel
      title="Engpassprognose"
      icon={<ChartLine />}
      hint={`Auslastung in %, nächste 2 h · Stand ${fmtTime(fc.times[0])} Uhr`}
      className={className}
      bodyClassName="flex flex-col gap-1.5"
    >
      <Legend items={series.map((s) => ({ label: s.zone.name, color: s.color, value: `max. ${fmtPct(s.zone.peakUtilization, 0)}` }))} className="shrink-0" />
      <Fill min={110}>
        {(h) => (
          <LineChart
            height={h}
            labels={fc.labels}
            yMin={0}
            yMax={100}
            yTicks={4}
            xTickEvery={5}
            format={(v) => fmtPct(v, 0)}
            series={series.map((s) => ({ name: s.zone.name, color: s.color, data: s.zone.utilization }))}
          />
        )}
      </Fill>
      <div className="flex shrink-0 items-start gap-2">
        <p className="min-w-0 flex-1 text-[13px] leading-snug">
          <span className="text-mute">{fc.constrained ? 'Größter Engpass: ' : ''}</span>
          {fc.constrained ? fc.text.replace('Größter Engpass: ', '') : fc.text}
          <span className="text-mute"> In zwei Stunden: {fmtInt(fc.end.throughput)} Aufträge/h bei Plan {fmtInt(fc.end.plan)}, {fmtInt(fc.end.openOrders)} offene Aufträge.</span>
        </p>
        <button type="button" className="btn shrink-0" onClick={() => runAction({ kind: 'openZone', zone: fc.worst.zone })} title={`${fc.worst.name} im 3D-Modell anzeigen`}>
          {fc.worst.name} <ArrowRight className="size-3.5" aria-hidden />
        </button>
      </div>
    </Panel>
  );
}

/* ---------- Plan-Ist-Vergleich ---------- */

const MAX_HOURS = 10;

export function PlanActualPanel({ data, now, className }: { data: PlanActual; now: number; className?: string }) {
  const rows = data.rows.slice(data.chartFrom).slice(-MAX_HOURS);
  const cur = data.rows[data.currentIndex];
  return (
    <Panel
      title="Plan-Ist-Vergleich"
      icon={<ChartColumn />}
      hint="erledigte Aufträge je Stunde"
      className={className}
      bodyClassName="flex flex-col gap-1.5"
      action={<Legend items={[{ label: 'Plan', color: C.mute }, { label: 'Ist', color: C.primary }]} />}
    >
      <div className="grid shrink-0 grid-cols-[auto_auto_auto] justify-start gap-x-7">
        <Stat
          size="md"
          label="Kumulierte Abweichung heute"
          value={fmtSigned(data.cumDeviation, 0)}
          unit="Aufträge"
          delta={<Delta value={data.cumDeviationPct} />}
        />
        <Stat size="md" label="Ist / Plan heute" value={`${fmtInt(data.cumActual)} / ${fmtInt(data.cumPlan)}`} />
        {cur && (
          <Stat
            size="md"
            label={`Laufende Stunde bis ${fmtTime(now)}`}
            value={`${fmtInt(cur.actual)} / ${fmtInt(cur.plan)}`}
            delta={<Delta value={cur.deviationPct} />}
          />
        )}
      </div>
      <Fill min={100}>
        {(h) => (
          <BarChart
            height={h}
            highlight={rows.length - 1}
            series={[{ name: 'Plan', color: C.mute }, { name: 'Ist', color: C.primary }]}
            data={rows.map((r) => ({ label: `${r.label} Uhr`, values: [r.plan, r.actual] }))}
          />
        )}
      </Fill>
    </Panel>
  );
}

/* ---------- Anomalien ---------- */

export function AnomaliesPanel({ items, className }: { items: Anomaly[]; className?: string }) {
  const runAction = useRunAction();
  const critical = items.filter((a) => a.severity === 'critical').length;
  return (
    <Panel
      title="Anomalien"
      icon={<ScanSearch />}
      hint={items.length ? `${items.length} aktiv${critical ? `, ${critical} kritisch` : ''}` : 'gegen Mittel der letzten 120 min'}
      className={className}
    >
      {items.length === 0 ? (
        <Empty>Keine Auffälligkeiten in den letzten 60 Minuten</Empty>
      ) : (
        <ul className="scroll-y -mr-2 h-full divide-y divide-line pr-2">
          {items.map((a) => (
            <li key={a.id} className="flex items-start gap-2.5 py-2 first:pt-0.5">
              <span className="mt-[5px]"><StatusDot status={a.severity} /></span>
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline gap-2">
                  <h3 className="min-w-0 flex-1 text-[13.5px] font-semibold leading-snug">{a.title}</h3>
                  <span className="label tnum shrink-0">{a.severity === 'critical' ? 'Kritisch' : 'Warnung'} · seit {fmtTime(a.since)}</span>
                </div>
                <p className="mt-0.5 text-[13px] leading-snug text-mute">{a.text}</p>
                <div className="mt-1.5 flex items-start gap-2">
                  <DataBasis items={a.evidence} className="min-w-0 flex-1" />
                  {a.zone && (
                    <button type="button" className="btn shrink-0" title={`${ZONE_BY_ID[a.zone].name} im 3D-Modell anzeigen`} onClick={() => runAction({ kind: 'openZone', zone: a.zone as ZoneId })}>
                      Bereich <ArrowRight className="size-3.5" aria-hidden />
                    </button>
                  )}
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

/* ---------- Trends ---------- */

const TREND_ICON = { steigend: ArrowUpRight, fallend: ArrowDownRight, stabil: ArrowRight } as const;

export function TrendsPanel({ items, className }: { items: Trend[]; className?: string }) {
  return (
    <Panel title="Trends" icon={<TrendingUp />} hint="letzte 60 min, Änderung je Stunde" className={className}>
      <ul className="scroll-y h-full divide-y divide-line">
        {items.map((t) => {
          const Icon = TREND_ICON[t.direction];
          const color = t.good === null ? C.mute : t.good ? C.ok : C.danger;
          const value = t.digits === 0 ? fmtInt(t.current) : fmt1(t.current);
          return (
            <li key={t.key} className="grid grid-cols-[minmax(0,1fr)_minmax(48px,84px)_auto] items-center gap-3 py-[5px] first:pt-0">
              <div className="min-w-0">
                <div className="label truncate leading-tight">{t.label}</div>
                <div className="tnum truncate text-[15px] font-semibold leading-tight">
                  {value} <span className="label font-normal">{t.unit}</span>
                </div>
              </div>
              <Sparkline data={t.series} height={28} color={C.primary} />
              <div className="min-w-[92px] text-right">
                <div className="inline-flex items-center gap-1 text-[13px] font-semibold" style={{ color }}>
                  <Icon className="size-4" aria-hidden />
                  <span className="text-ink">{t.direction}</span>
                </div>
                <div className="label tnum leading-tight">{fmtSigned(t.perHour, t.digits)}{t.unit === '%' ? ' Pkt.' : ''} je h</div>
              </div>
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}
