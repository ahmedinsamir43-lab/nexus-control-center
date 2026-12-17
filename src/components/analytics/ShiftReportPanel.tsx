/**
 * Schichtbericht: auf Knopfdruck aus dem aktuellen Stand erzeugt, strukturiert dargestellt
 * und als Klartext kopierbar. Kein Download – der ist in der Zielumgebung gesperrt.
 */
import { useEffect, useRef, useState } from 'react';
import { Check, Copy, FileText, Info, Maximize2, Minimize2, X } from 'lucide-react';
import type { ShiftReport } from '../../ai/analytics';
import { fmtTime } from '../../lib/format';
import { Panel, cx } from '../ui';
import { EvidenceList } from './shared';

type CopyState = 'idle' | 'copied' | 'failed';

export function ShiftReportPanel({
  report, onGenerate, expanded, onToggleExpand, className,
}: {
  report: ShiftReport | null;
  onGenerate: () => void;
  expanded: boolean;
  onToggleExpand: () => void;
  className?: string;
}) {
  const [copy, setCopy] = useState<CopyState>('idle');
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => () => window.clearTimeout(timer.current), []);
  // Ein neu erzeugter Bericht setzt die Kopier-Rückmeldung zurück.
  useEffect(() => { setCopy('idle'); }, [report]);

  const copyText = async () => {
    if (!report) return;
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Zwischenablage nicht verfügbar');
      await navigator.clipboard.writeText(report.text);
      setCopy('copied');
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setCopy('idle'), 2500);
    } catch {
      // In eingebetteten Umgebungen ist die Zwischenablage oft gesperrt – dann den Text zum Markieren anbieten.
      setCopy('failed');
    }
  };

  return (
    <Panel
      title="Schichtbericht"
      icon={<FileText />}
      hint={report ? `erstellt ${fmtTime(report.generatedAt)} Uhr` : 'automatisch aus dem aktuellen Stand'}
      className={className}
      bodyClassName="flex flex-col gap-2"
      action={report && (
        <button type="button" className="icon-btn" onClick={onToggleExpand} title={expanded ? 'Verkleinern' : 'Vergrößern'} aria-label={expanded ? 'Bericht verkleinern' : 'Bericht vergrößern'}>
          {expanded ? <Minimize2 className="size-4" /> : <Maximize2 className="size-4" />}
        </button>
      )}
    >
      <div className="flex shrink-0 flex-wrap items-center gap-1.5">
        <button type="button" className="btn btn-primary" onClick={onGenerate}>
          <FileText className="size-3.5" aria-hidden /> {report ? 'Neu erzeugen' : 'Schichtbericht erzeugen'}
        </button>
        <button type="button" className="btn" onClick={() => void copyText()} disabled={!report}>
          {copy === 'copied' ? <Check className="size-3.5 text-ok" aria-hidden /> : <Copy className="size-3.5" aria-hidden />}
          {copy === 'copied' ? 'Kopiert' : 'Text kopieren'}
        </button>
      </div>

      {!report ? (
        <p className="text-[13px] leading-relaxed text-mute">
          Fasst die laufende Schicht zusammen: Leistung gegen Plan, SLA und Verfügbarkeit, Störungen mit MTTR, Rückstände,
          Versand und Cut-offs, Retouren, Personal sowie die offenen Punkte für die Übergabe.
        </p>
      ) : (
        <>
          {copy === 'failed' && (
            <div className={cx('flex min-h-0 flex-col gap-1.5', expanded ? 'h-64 shrink-0' : 'flex-1')}>
              <div className="flex shrink-0 items-start gap-2">
                <p className="min-w-0 flex-1 text-[12.5px] leading-snug text-mute">
                  Die Zwischenablage ist in dieser Umgebung gesperrt. Text im Feld markieren und mit Strg+C kopieren.
                </p>
                <button type="button" className="icon-btn -my-1 shrink-0" onClick={() => setCopy('idle')} title="Textfeld schließen" aria-label="Textfeld schließen">
                  <X className="size-4" />
                </button>
              </div>
              <textarea
                readOnly
                value={report.text}
                aria-label="Schichtbericht als Text"
                className="input block min-h-0 w-full flex-1 resize-none py-2 font-mono text-[12px] leading-snug"
                onFocus={(e) => e.currentTarget.select()}
              />
            </div>
          )}
          <div className={cx('scroll-y -mr-2 flex-1 pr-2', copy === 'failed' && !expanded && 'hidden')} tabIndex={0} aria-label="Schichtbericht">
            <div className="mb-2.5">
              <div className="text-[14.5px] font-semibold leading-snug">{report.title}</div>
              <div className="label">{report.subtitle}</div>
              <div className="mt-1.5 flex items-start gap-1.5 rounded-md border border-line2 px-2 py-1 text-[12px] leading-snug text-mute">
                <Info className="mt-px size-3.5 shrink-0" aria-hidden /> {report.demoNote}
              </div>
            </div>
            <div className={cx(expanded && 'columns-2 gap-8 min-[1900px]:columns-3')}>
              {report.sections.map((s) => (
                <section key={s.heading} className="mb-3 break-inside-avoid">
                  <h3 className="mb-1.5 border-b border-line pb-1 text-[13px] font-semibold">{s.heading}</h3>
                  {s.rows.length > 0 && <EvidenceList items={s.rows} />}
                  {s.bullets && (
                    <ul className="space-y-1.5 text-[12.5px] leading-snug">
                      {s.bullets.map((b, i) => (
                        <li key={i} className="flex gap-2">
                          <span className="mt-[7px] size-1 shrink-0 rounded-full bg-mute" aria-hidden />
                          <span className="min-w-0">{b}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              ))}
            </div>
          </div>
        </>
      )}
    </Panel>
  );
}
