/**
 * Lagebild: ein Satz zum Gesamtzustand und die wichtigste Maßnahme mit einem Knopf.
 * Steht oben auf „Analytics & KI“ und nutzt dieselben Empfehlungen wie die Liste darunter.
 */
import { useMemo, useState } from 'react';
import { ArrowRight, Check, CircleCheck, Moon, OctagonAlert, TriangleAlert, Undo2 } from 'lucide-react';
import { bottleneckForecast, recommendations, situation, type RecommendationAction } from '../../ai/analytics';
import type { Status } from '../../domain/types';
import { STATUS_COLOR } from '../../lib/colors';
import { useNexus } from '../../store/useNexus';
import { cx } from '../ui';
import { RecPriority, analysisKey, useRunAction } from './shared';

const STATUS_ICON: Record<Status, typeof CircleCheck> = { ok: CircleCheck, warn: TriangleAlert, critical: OctagonAlert, maintenance: Moon };

export function SituationCard({ className }: { className?: string }) {
  const sim = useNexus((s) => s.sim);
  const setView = useNexus((s) => s.setView);
  const onAnalytics = useNexus((s) => s.view === 'analytics');
  const runAction = useRunAction();
  const [done, setDone] = useState<{ text: string; ok: boolean; undo: RecommendationAction } | null>(null);

  // Die Prognose hinter den Empfehlungen kostet einige Millisekunden – deshalb gedrosselt neu rechnen.
  const key = analysisKey(sim);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const frozen = useMemo(() => sim, [key]);
  const s = useMemo(() => situation(frozen, recommendations(frozen, bottleneckForecast(frozen))), [frozen]);
  const Icon = STATUS_ICON[s.status];
  const color = STATUS_COLOR[s.status];
  const top = s.top;

  const run = () => {
    if (!top) return;
    const result = runAction(top.action);
    if (top.action?.kind === 'moveStaff') {
      setDone({ text: result.message, ok: result.ok, undo: result.ok ? { kind: 'moveStaff', from: top.action.to, to: top.action.from } : null });
    }
  };

  return (
    <section data-tour="lagebild" aria-label="Lagebild" className={cx('panel flex shrink-0 items-stretch gap-x-5 gap-y-3 px-4 py-3 max-[1100px]:flex-col', className)}>
      {/* Wie läuft es? */}
      <div className="flex min-w-0 flex-1 items-start gap-3">
        <Icon className="mt-0.5 size-7 shrink-0" style={{ color }} aria-hidden />
        <div className="min-w-0">
          <div className="label">Lagebild</div>
          <div className="text-[17px] font-semibold leading-snug">{s.headline}</div>
          <p className="mt-0.5 text-[13.5px] leading-snug text-mute">{s.detail}</p>
        </div>
      </div>

      <div className="w-px shrink-0 bg-line max-[1100px]:hidden" />

      {/* Was ist jetzt zu tun? */}
      <div className="flex min-w-0 flex-1 items-start gap-3">
        <div className="min-w-0 flex-1">
          <div className="label flex items-center gap-2">
            Wichtigste Maßnahme
            {top && <RecPriority priority={top.priority} />}
          </div>
          {top ? (
            <>
              <div className="text-[15.5px] font-semibold leading-snug">{top.title}</div>
              {done ? (
                <p className="mt-0.5 flex items-start gap-1.5 text-[13.5px] leading-snug" role="status">
                  <Check className={cx('mt-0.5 size-4 shrink-0', done.ok ? 'text-ok' : 'text-warn')} aria-hidden />
                  <span>{done.text}</span>
                </p>
              ) : (
                <p className="mt-0.5 line-clamp-2 text-[13.5px] leading-snug text-mute" title={top.reason}>{top.reason}</p>
              )}
            </>
          ) : (
            <>
              <div className="text-[15.5px] font-semibold leading-snug">Aktuell ist nichts zu tun.</div>
              <p className="mt-0.5 text-[13.5px] leading-snug text-mute">Keine Störung, kein Engpass und kein gefährdeter Cut-off, der ein Eingreifen verlangt.</p>
            </>
          )}
        </div>
        <div className="flex shrink-0 flex-col items-stretch gap-1.5">
          {top?.action && !done?.undo && (
            <button type="button" className="btn btn-primary justify-center" onClick={run}>
              {top.actionLabel ?? 'Anzeigen'}
              <ArrowRight className="size-3.5" aria-hidden />
            </button>
          )}
          {done?.undo && (
            <button
              type="button"
              className="btn justify-center"
              onClick={() => {
                const result = runAction(done.undo);
                setDone({ text: result.ok ? `Rückgängig gemacht. Besetzung wieder: ${result.staffing}.` : result.message, ok: result.ok, undo: null });
              }}
            >
              <Undo2 className="size-3.5" aria-hidden /> Rückgängig
            </button>
          )}
          {s.more > 0 && !onAnalytics && (
            <button type="button" className="btn justify-center" onClick={() => setView('analytics')} title="Alle Handlungsempfehlungen mit Datengrundlage öffnen">
              {s.more} weitere {s.more === 1 ? 'Empfehlung' : 'Empfehlungen'}
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
