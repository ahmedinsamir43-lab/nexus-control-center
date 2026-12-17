/**
 * Prozessketten unter dem 3D-Modell: Hauptprozess und Retourenprozess als nummerierte Stationen
 * mit Auslastung. Eine Station anklicken öffnet ihren Bereich im 3D-Modell.
 */
import { ArrowRight, CornerDownLeft, Workflow } from 'lucide-react';
import { useMemo } from 'react';
import { DemoTag, Meter, Panel, StatusTag, cx, utilColor } from '../ui';
import { MAIN_PROCESS, RETURNS_PROCESS } from '../../data/flows';
import { ZONE_BY_ID } from '../../data/layout';
import { STATUS_RANK, type ZoneView } from '../../domain/selectors';
import type { Status, ZoneId } from '../../domain/types';
import { fmtInt, fmtTime } from '../../lib/format';
import { useSize } from '../../lib/useSize';

type Steps = typeof MAIN_PROCESS;

const STATUS_ORDER: Status[] = ['ok', 'warn', 'critical', 'maintenance'];

interface ProcessChainsProps {
  views: Record<ZoneId, ZoneView>;
  live: boolean;
  time: number;
  /** Im 3D-Modell ausgewählter Bereich (wird hervorgehoben). */
  selected: ZoneId | null;
  onSelect: (zone: ZoneId) => void;
  onOpenBoard: () => void;
  className?: string;
}

export function ProcessChains({ views, live, time, selected, onSelect, onOpenBoard, className }: ProcessChainsProps) {
  const [ref, size] = useSize<HTMLDivElement>();
  // Fünf Stationen je Zeile; auf schmaleren Bildschirmen vier bzw. drei, damit die Namen ungetrennt lesbar bleiben.
  const cols = size.width === 0 || size.width >= 1100 ? 5 : size.width >= 860 ? 4 : 3;
  const bottleneck = useMemo(
    () => (Object.keys(views) as ZoneId[]).reduce((a, b) => (views[b].u > views[a].u ? b : a)),
    [views],
  );

  return (
    <Panel
      className={className}
      title="Prozessketten: Auslastung je Station"
      icon={<Workflow />}
      hint={live ? `Live · ${fmtTime(time)} Uhr` : `Rückblick · ${fmtTime(time)} Uhr`}
      action={
        <>
          <DemoTag />
          <button type="button" className="btn !h-[26px] !px-2 text-[12.5px]" onClick={onOpenBoard} title="Hauptprozess und Retourenprozess als großes Flussbild mit Durchsatz je Bereich">
            <Workflow className="size-4" aria-hidden /> Großes Flussbild
          </button>
        </>
      }
      bodyClassName="!px-0 flex flex-col gap-3"
    >
      <div ref={ref} className="flex flex-col gap-3">
        <Chain title="Hauptprozess" sub="von der Anlieferung bis zum Versand" steps={MAIN_PROCESS} cols={cols} views={views} bottleneck={bottleneck} selected={selected} onSelect={onSelect} />
        <Chain title="Retourenprozess" sub="von der Rücksendung bis zur Wiederverfügbarkeit" steps={RETURNS_PROCESS} cols={cols} views={views} bottleneck={bottleneck} selected={selected} onSelect={onSelect} />
      </div>

      {/* Legende */}
      <div className="mx-4 flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-line pt-2.5 text-[12.5px] text-mute">
        {STATUS_ORDER.map((st) => <StatusTag key={st} status={st} />)}
        <span className="flex items-center gap-1.5"><EngpassPill /> höchste Auslastung</span>
        <span className="basis-full">
          Prozent: Ist-Durchsatz im Verhältnis zur verfügbaren Kapazität des Bereichs. Der Balken wird ab 90 % gelb und ab 97 % rot.
          Lagerung und Wiederverfügbarkeit umfassen mehrere Lagerbereiche und zeigen den höchsten Wert.
          Station anklicken, um den Bereich im 3D-Modell mit der Auslastung jeder Anlage zu öffnen.
        </span>
      </div>
    </Panel>
  );
}

function EngpassPill() {
  return <span className="inline-flex h-[18px] items-center rounded-full bg-ink px-1.5 text-[10.5px] font-bold tracking-wide text-bg">ENGPASS</span>;
}

function Chain({ title, sub, steps, cols, views, bottleneck, selected, onSelect }: {
  title: string;
  sub: string;
  steps: Steps;
  cols: number;
  views: Record<ZoneId, ZoneView>;
  bottleneck: ZoneId;
  selected: ZoneId | null;
  onSelect: (zone: ZoneId) => void;
}) {
  // Engpass nur an der ersten Station des Bereichs markieren (mehrere Stationen können im selben Bereich liegen).
  const engpassIdx = steps.findIndex((s) => topZone(s.zones, views) === bottleneck);
  return (
    <section className="min-w-0">
      <h3 className="mb-1.5 px-4 text-[13.5px]">
        <span className="font-semibold text-ink">{title}</span>
        <span className="text-mute"> · {sub}</span>
      </h3>
      <ol className="grid gap-x-7 gap-y-3 px-8" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
        {steps.map((s, i) => {
          const top = topZone(s.zones, views);
          const util = views[top].u;
          const worst = s.zones.reduce<Status>((w, z) => (STATUS_RANK[views[z].st] < STATUS_RANK[w] ? views[z].st : w), 'ok');
          const multi = s.zones.length > 1;
          const isSel = selected !== null && s.zones.includes(selected);
          const rowStart = i % cols === 0;
          const rowEnd = i % cols === cols - 1 || i === steps.length - 1;
          const v = views[top];
          const tip = [
            `${i + 1}. ${s.step}: Auslastung ${fmtInt(util * 100)} %`,
            multi ? `Höchster Wert der Bereiche ${s.zones.map((z) => ZONE_BY_ID[z].name).join(', ')} (hier ${ZONE_BY_ID[top].name}).` : `Bereich ${ZONE_BY_ID[top].name}.`,
            `Rückstau ${fmtInt(v.q)}.`,
            'Klicken, um den Bereich im 3D-Modell zu öffnen.',
          ].join('\n');
          return (
            <li key={s.step} className="relative min-w-0">
              {i > 0 && (
                <ArrowRight className={cx('absolute top-1/2 size-4 -translate-y-1/2 text-dim', rowStart ? '-left-6' : '-left-[22px]')} aria-hidden />
              )}
              {rowEnd && i < steps.length - 1 && (
                <CornerDownLeft className="absolute -right-6 top-1/2 size-4 -translate-y-1/2 text-dim" aria-label="weiter in der nächsten Zeile" />
              )}
              <button
                type="button"
                onClick={() => onSelect(top)}
                title={tip}
                className={cx(
                  'relative flex h-full w-full flex-col gap-1.5 rounded-xl border bg-[rgb(255_255_255_/_0.025)] px-3 pb-2.5 pt-2 text-left transition-colors hover:bg-[rgb(255_255_255_/_0.06)]',
                  isSel ? 'border-cyan shadow-[0_0_0_1px_var(--color-cyan)]' : 'border-line',
                )}
                style={!isSel && worst !== 'ok' ? { borderColor: worst === 'critical' ? 'rgb(240 68 82 / 0.6)' : worst === 'warn' ? 'rgb(245 166 35 / 0.6)' : undefined } : undefined}
              >
                {i === engpassIdx && <span className="absolute -top-2.5 right-2.5"><EngpassPill /></span>}
                <span className="flex min-w-0 items-start gap-2">
                  <span className="tnum mt-px flex size-[18px] shrink-0 items-center justify-center rounded-full bg-raise text-[11px] font-semibold text-mute">{i + 1}</span>
                  <span lang="de" className="min-w-0 flex-1 text-[14.5px] font-semibold leading-tight [hyphens:auto] [overflow-wrap:anywhere]">{s.step}</span>
                </span>
                <span className="mt-auto flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
                  <span className="flex items-baseline gap-1.5">
                    <span className="tnum whitespace-nowrap text-[22px] font-semibold leading-none">{fmtInt(util * 100)}<span className="ml-0.5 text-[14px] font-medium text-mute"> %</span></span>
                    <span className="text-[12.5px] text-mute">Auslastung</span>
                  </span>
                  <StatusTag status={worst} />
                </span>
                <Meter value={util} color={utilColor(util)} height={5} />
              </button>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

const topZone = (zones: ZoneId[], views: Record<ZoneId, ZoneView>): ZoneId => zones.reduce((a, b) => (views[b].u > views[a].u ? b : a));
