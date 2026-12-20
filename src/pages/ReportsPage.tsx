/**
 * Schichtberichte: werden zum Ende der Früh- und der Spätschicht (14:00 und 22:00 Uhr) automatisch
 * aus der Simulation erstellt und archiviert. Die laufende Schicht ist jederzeit als Zwischenstand
 * abrufbar; in der Betriebsruhe gibt es keinen Zwischenstand. Kern jedes Berichts sind die Kennzahlen Soll/Ist mit Bewertung.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, CircleCheck, Copy, FileDown, FileText, History, OctagonAlert, Radio, TriangleAlert } from 'lucide-react';
import { KPI_TARGETS, shiftReport, type ReportKpi, type ShiftReport } from '../ai/analytics';
import { LineChart } from '../components/charts';
import { EvidenceList } from '../components/analytics/shared';
import { Logo } from '../components/layout/Logo';
import { Empty, Legend, PageHeader, Panel, cx } from '../components/ui';
import { SITE } from '../data/layout';
import type { Status } from '../domain/types';
import { C, STATUS_COLOR } from '../lib/colors';
import { fmtDate, fmtInt, fmtPct, fmtSigned, fmtTime } from '../lib/format';
import { dayKeyOf, nextShiftEnd, shiftAt, shiftEnd } from '../sim/demand';
import { useNexus } from '../store/useNexus';

const VERDICT_LABEL: Record<Status, string> = { ok: 'Alle Ziele erreicht', warn: 'Ziele knapp verfehlt', critical: 'Ziele deutlich verfehlt', maintenance: 'Alle Ziele erreicht' };
const KPI_STATUS: Record<Status, string> = { ok: 'Ziel erreicht', warn: 'knapp verfehlt', critical: 'deutlich verfehlt', maintenance: 'Ziel erreicht' };

function StatusIcon({ status, className }: { status: Status; className?: string }) {
  const Icon = status === 'critical' ? OctagonAlert : status === 'warn' ? TriangleAlert : CircleCheck;
  return <Icon className={cx('shrink-0', className)} style={{ color: STATUS_COLOR[status === 'maintenance' ? 'ok' : status] }} aria-hidden />;
}

/* ---------- Archivliste ---------- */

function ReportItem({ rep, selected, live, onSelect }: { rep: ShiftReport; selected: boolean; live?: boolean; onSelect: () => void }) {
  const orders = rep.kpis.find((k) => k.key === 'orders');
  const sla = rep.kpis.find((k) => k.key === 'sla');
  const missed = rep.kpis.filter((k) => k.status !== 'ok').length;
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-current={selected ? 'true' : undefined}
      className={cx('row-hover w-full rounded-lg border px-3 py-2.5 text-left', selected ? 'border-primary bg-[rgb(35_137_255_/_0.12)]' : 'border-line')}
    >
      <span className="flex items-center gap-2">
        {live ? <Radio className="size-4 shrink-0 text-cyan" aria-hidden /> : <StatusIcon status={rep.overall} className="size-4" />}
        <span className="min-w-0 flex-1 truncate font-semibold">{live ? 'Laufende Schicht' : rep.shiftName}</span>
        <span className="label tnum shrink-0">{fmtDate(rep.from)}</span>
      </span>
      <span className="label tnum mt-0.5 block pl-6">
        {live ? `${rep.shiftName} · Zwischenstand ${fmtTime(rep.generatedAt)} Uhr` : `${fmtTime(rep.from)}–${fmtTime(rep.to)} Uhr · erstellt ${fmtTime(rep.generatedAt)} Uhr`}
      </span>
      <span className="tnum mt-1 flex flex-wrap gap-x-3 pl-6 text-[12.5px]">
        {orders && <span><span className="text-mute">Plan</span> {fmtSigned(rep.summary.deviationPct)} %</span>}
        {sla && <span><span className="text-mute">SLA</span> {sla.display}</span>}
        <span><span className="text-mute">Störungen</span> {fmtInt(rep.summary.faults)}</span>
        <span style={{ color: missed ? STATUS_COLOR[rep.overall] : undefined }}>{missed ? `${missed} Ziel${missed === 1 ? '' : 'e'} verfehlt` : 'alle Ziele erreicht'}</span>
      </span>
    </button>
  );
}

/* ---------- Kennzahlen ---------- */

function KpiCard({ k }: { k: ReportKpi }) {
  return (
    <div className="rounded-lg border px-3 py-2.5" style={{ borderColor: k.status === 'ok' ? 'var(--color-line)' : `${STATUS_COLOR[k.status]}88`, background: k.status === 'ok' ? undefined : `${STATUS_COLOR[k.status]}10` }}>
      <div className="flex items-center gap-1.5">
        <span className="label min-w-0 flex-1 truncate" title={k.label}>{k.label}</span>
        <StatusIcon status={k.status} className="size-[15px]" />
      </div>
      <div className="tnum mt-1 text-[20px] font-semibold leading-tight">{k.display}</div>
      <div className="tnum mt-0.5 flex items-baseline justify-between gap-2 text-[12.5px]">
        <span className="text-mute">Ziel {k.targetDisplay}</span>
        <span className="shrink-0" style={{ color: k.status === 'ok' ? C.mute : STATUS_COLOR[k.status] }}>{KPI_STATUS[k.status]}</span>
      </div>
      {k.note && <div className="label mt-0.5 truncate" title={k.note}>{k.note}</div>}
    </div>
  );
}

/* ---------- Kopieren ---------- */

function CopyButton({ text }: { text: string }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  useEffect(() => setState('idle'), [text]);
  const copy = async () => {
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Zwischenablage nicht verfügbar');
      await navigator.clipboard.writeText(text);
      setState('copied');
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setState('idle'), 2500);
    } catch {
      setState('failed');
    }
  };
  return (
    <div className="flex flex-col items-end gap-1">
      <button type="button" className="btn" onClick={copy}>
        {state === 'copied' ? <Check className="size-3.5 text-ok" aria-hidden /> : <Copy className="size-3.5" aria-hidden />}
        {state === 'copied' ? 'Kopiert' : 'Als Text kopieren'}
      </button>
      {state === 'failed' && <span className="label">Kopieren nicht erlaubt – Text unten unter „Klartext“ markieren.</span>}
    </div>
  );
}

/* ---------- PDF / Druck ---------- */

const PRINT_MARK: Record<Status, string> = { ok: '●', warn: '▲', critical: '■', maintenance: '●' };

/**
 * Druckfassung des Berichts: ein helles A4-Dokument, das nur beim Drucken sichtbar ist
 * (siehe `.print-doc` in index.css). Der Leitstand selbst wird dabei ausgeblendet.
 */
function ReportPrint({ rep, live }: { rep: ShiftReport; live: boolean }) {
  const kpiSection = 'Kennzahlen Soll/Ist';
  const sections = rep.sections.filter((s) => s.heading !== kpiSection);
  const tables = sections.filter((s) => s.rows.length > 0);
  const lists = sections.filter((s) => s.bullets && !s.rows.length);
  return createPortal(
    <article className="print-doc">
      <header className="pd-head">
        <Logo size={34} glow={false} />
        <div>
          <div className="pd-brand">NEXUS</div>
          <div className="pd-sub">Intralogistics Control Center · {SITE.name}</div>
        </div>
        <div className="pd-kind">{live ? 'Zwischenstand, laufende Schicht' : 'Abgeschlossen · automatisch erstellt'}</div>
      </header>
      <h1>{rep.title}</h1>
      <p className="pd-meta">{rep.subtitle} · erstellt {fmtDate(rep.generatedAt)} {fmtTime(rep.generatedAt)} Uhr</p>
      <p className="pd-demo">{rep.demoNote}</p>

      <div className={`pd-verdict pd-${rep.overall}`}>
        <strong>{PRINT_MARK[rep.overall]} {VERDICT_LABEL[rep.overall]}</strong>
        <span>{rep.verdict}</span>
      </div>

      <h2>Kennzahlen Soll/Ist</h2>
      <table className="pd-table">
        <thead>
          <tr><th>Kennzahl</th><th className="pd-num">Ist</th><th className="pd-num">Ziel</th><th>Bewertung</th><th>Hinweis</th></tr>
        </thead>
        <tbody>
          {rep.kpis.map((k) => (
            <tr key={k.key}>
              <td>{k.label}</td>
              <td className="pd-num pd-strong">{k.display}</td>
              <td className="pd-num">{k.targetDisplay}</td>
              <td className={`pd-${k.status}`}>{PRINT_MARK[k.status]} {KPI_STATUS[k.status]}</td>
              <td className="pd-note">{k.note ?? ''}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <div className="pd-cols">
        {tables.map((s) => (
          <section key={s.heading}>
            <h2>{s.heading}</h2>
            <dl>
              {s.rows.map((r, i) => <div key={`${r.label}-${i}`}><dt>{r.label}</dt><dd>{r.value}</dd></div>)}
            </dl>
          </section>
        ))}
      </div>

      {lists.map((s) => (
        <section key={s.heading}>
          <h2>{s.heading}</h2>
          <ul>{s.bullets!.map((b, i) => <li key={i}>{b}</li>)}</ul>
        </section>
      ))}

      <footer className="pd-foot">
        NEXUS Intralogistics Control Center · {rep.title}, {rep.subtitle} · {rep.demoNote}
      </footer>
    </article>,
    document.body,
  );
}

function PdfButton({ rep }: { rep: ShiftReport }) {
  const print = () => {
    // Der Dokumenttitel wird im Druckdialog als Dateiname vorgeschlagen.
    const title = document.title;
    document.title = `NEXUS Schichtbericht ${rep.shiftName} ${dayKeyOf(rep.from)}`;
    const restore = () => {
      document.title = title;
      window.removeEventListener('afterprint', restore);
    };
    window.addEventListener('afterprint', restore);
    window.print();
  };
  return (
    <button type="button" className="btn" onClick={print} title="Öffnet den Druckdialog. Dort als Ziel „Als PDF speichern“ wählen.">
      <FileDown className="size-3.5" aria-hidden /> Als PDF speichern
    </button>
  );
}

/* ---------- Bericht ---------- */

function ReportView({ rep, live }: { rep: ShiftReport; live: boolean }) {
  const [showText, setShowText] = useState(false);
  const kpiSection = 'Kennzahlen Soll/Ist';
  const sections = rep.sections.filter((s) => s.heading !== kpiSection && s.heading !== 'Schicht und Zeitraum');
  const handover = sections.find((s) => s.bullets && !s.rows.length);
  const tables = sections.filter((s) => s !== handover);
  const labels = rep.series.map((p) => fmtTime(p.t));

  return (
    <div data-tour="report" className="flex min-w-0 flex-col gap-3">
      <ReportPrint rep={rep} live={live} />
      {/* Kopf */}
      <Panel bodyClassName="!pt-4 flex flex-col gap-3">
        <div className="flex flex-wrap items-start gap-x-6 gap-y-3">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <FileText className="size-5 text-mute" aria-hidden />
              <h2 className="text-[19px] font-semibold">{rep.title}</h2>
              <span className={cx('rounded-md border px-2 py-0.5 text-[12px] font-medium', live ? 'border-cyan/50 text-cyan' : 'border-line2 text-mute')}>
                {live ? 'Zwischenstand, laufende Schicht' : 'Abgeschlossen · automatisch erstellt'}
              </span>
            </div>
            <p className="label mt-1">
              {rep.subtitle} · erstellt {fmtDate(rep.generatedAt)} {fmtTime(rep.generatedAt)} Uhr{live ? ' · aktualisiert sich laufend' : ''} · {rep.demoNote}
            </p>
          </div>
          <div className="flex items-start gap-2">
            <PdfButton rep={rep} />
            <CopyButton text={rep.text} />
          </div>
        </div>
        <div className="flex items-start gap-3 rounded-lg border px-3 py-2.5" style={{ borderColor: `${STATUS_COLOR[rep.overall]}66`, background: `${STATUS_COLOR[rep.overall]}12` }}>
          <StatusIcon status={rep.overall} className="mt-0.5 size-5" />
          <div className="min-w-0">
            <div className="font-semibold">{VERDICT_LABEL[rep.overall]}</div>
            <p className="text-[13.5px] leading-snug text-mute">{rep.verdict}</p>
          </div>
        </div>
      </Panel>

      {/* Kennzahlen Soll/Ist */}
      <Panel title="Kennzahlen Soll/Ist" icon={<CircleCheck />} hint={`${rep.kpis.filter((k) => k.status === 'ok').length} von ${rep.kpis.length} im Ziel`}>
        <div className="grid grid-cols-4 gap-2.5 max-[1500px]:grid-cols-3">
          {rep.kpis.map((k) => <KpiCard key={k.key} k={k} />)}
        </div>
      </Panel>

      {/* Verlauf */}
      <div className="grid grid-cols-2 gap-3 max-[1500px]:grid-cols-1">
        <Panel title="Durchsatz Ist / Plan" hint="Aufträge/h, Mittel je 10 min">
          <Legend className="mb-1" items={[{ label: 'Ist', color: C.primary }, { label: 'Plan', color: C.mute, dashed: true }]} />
          {rep.series.length > 1
            ? <LineChart height={170} labels={labels} series={[{ name: 'Plan', color: C.mute, dashed: true, data: rep.series.map((p) => p.plan) }, { name: 'Ist', color: C.primary, area: true, data: rep.series.map((p) => p.throughput) }]} />
            : <Empty>Noch zu wenig Verlauf in dieser Schicht.</Empty>}
        </Panel>
        <Panel title="SLA-Termintreue" hint={`in %, Ziel ≥ ${fmtPct(KPI_TARGETS.sla.target)}`}>
          <Legend className="mb-1" items={[{ label: 'SLA', color: C.primary }, { label: 'Ziel', color: C.warn, dashed: true }]} />
          {rep.series.length > 1
            ? <LineChart height={170} labels={labels} yMin={94} yMax={100} yTicks={3} format={(v) => fmtPct(v)} series={[{ name: 'Ziel', color: C.warn, dashed: true, data: rep.series.map(() => KPI_TARGETS.sla.target) }, { name: 'SLA', color: C.primary, data: rep.series.map((p) => p.sla) }]} />
            : <Empty>Noch zu wenig Verlauf in dieser Schicht.</Empty>}
        </Panel>
      </div>

      {/* Inhalte */}
      <div className="grid grid-cols-3 gap-3 max-[1500px]:grid-cols-2">
        {tables.map((s) => (
          <Panel key={s.heading} title={s.heading}>
            <EvidenceList items={s.rows} />
          </Panel>
        ))}
        {handover && (
          <Panel title={handover.heading} className="col-span-full">
            <ul className="space-y-1.5 text-[13.5px] leading-snug">
              {handover.bullets!.map((b, i) => <li key={i} className="flex gap-2"><span className="mt-[7px] size-1.5 shrink-0 rounded-full bg-primary" />{b}</li>)}
            </ul>
          </Panel>
        )}
      </div>

      <Panel title="Klartext" hint="derselbe Bericht als Text, z. B. für E-Mail oder Übergabebuch" action={<button type="button" className="btn" onClick={() => setShowText((v) => !v)}>{showText ? 'Ausblenden' : 'Anzeigen'}</button>}>
        {showText
          ? <textarea readOnly value={rep.text} className="input h-72 w-full resize-y font-mono text-[12.5px] leading-snug" onFocus={(e) => e.currentTarget.select()} aria-label="Schichtbericht als Text" />
          : <p className="label">{rep.text.split('\n').length} Zeilen</p>}
      </Panel>
    </div>
  );
}

/* ---------- Schichtvergleich ---------- */

const COMPARE_KEYS = ['orders', 'sla', 'availability', 'cutoff', 'shipBacklog', 'faults', 'mttr'] as const;

function Comparison({ reports, onSelect }: { reports: ShiftReport[]; onSelect: (id: string) => void }) {
  if (reports.length < 2) return null;
  const labels: Record<string, string> = { orders: 'Ist / Plan', sla: 'SLA Ø', availability: 'Verfügb. Ø', cutoff: 'Cut-off', shipBacklog: 'Versandrückstand max.', faults: 'Störungen hoch/krit.', mttr: 'MTTR' };
  return (
    <Panel title="Schichtvergleich" icon={<History />} hint="Kennzahlen der archivierten Schichten">
      <div className="overflow-x-auto">
        <table className="tbl w-full">
          <thead>
            <tr>
              <th className="text-left">Schicht</th>
              {COMPARE_KEYS.map((k) => <th key={k} className="text-right">{labels[k]}</th>)}
            </tr>
          </thead>
          <tbody>
            {reports.map((r) => (
              <tr key={r.id} className="cursor-pointer" onClick={() => onSelect(r.id)} tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter') onSelect(r.id); }}>
                <td className="whitespace-nowrap">
                  <span className="flex items-center gap-1.5"><StatusIcon status={r.overall} className="size-3.5" />{r.shiftName}<span className="label">{fmtDate(r.from)}</span></span>
                </td>
                {COMPARE_KEYS.map((key) => {
                  const k = r.kpis.find((x) => x.key === key);
                  if (!k) return <td key={key} />;
                  const text = key === 'orders' ? `${fmtSigned(r.summary.deviationPct)} %` : k.display;
                  return <td key={key} className="tnum whitespace-nowrap text-right" style={{ color: k.status === 'ok' ? undefined : STATUS_COLOR[k.status] }}>{text}</td>;
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}

/* ---------- Seite ---------- */

export default function ReportsPage() {
  const sim = useNexus((s) => s.sim);
  const reports = useNexus((s) => s.reports);
  const selected = useNexus((s) => s.selectedReport);
  const selectReport = useNexus((s) => s.selectReport);
  const initReports = useNexus((s) => s.initReports);

  useEffect(() => { initReports(); }, [initReports]);

  // Zwischenstand der laufenden Schicht: alle 10 Simulationssekunden neu berechnet.
  const liveKey = Math.floor(sim.now / 10_000);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const live = useMemo(() => shiftReport(useNexus.getState().sim), [liveKey]);

  // In der Betriebsruhe läuft keine Schicht: dann steht der zuletzt archivierte Bericht im Vordergrund.
  const resting = shiftAt(sim.now).id === 0;
  const current = (selected === 'live' && !resting ? live : reports.find((r) => r.id === selected) ?? (resting ? reports[0] : undefined)) ?? live;
  const isLive = current === live;
  const next = nextShiftEnd(sim.now);

  return (
    <div className="flex h-full flex-col gap-3 p-3">
      <PageHeader title="Schichtberichte" subtitle="Automatisch zum Schichtende erstellt · Kennzahlen Soll/Ist, Störungen, Versand, Personal und Übergabe">
      </PageHeader>
      <div className="flex min-h-0 flex-1 gap-3">
        <div className="flex w-[330px] shrink-0 flex-col gap-3 max-[1500px]:w-[290px]">
          <Panel title="Berichte" icon={<FileText />} hint={`${reports.length} archiviert`} className="min-h-0 flex-1" bodyClassName="scroll-y flex flex-col gap-2">
            {resting ? (
              <div className="rounded-lg border border-dashed border-line2 px-3 py-2.5 text-[13px] text-mute">
                <span className="font-semibold text-ink">Betriebsruhe</span> bis {fmtTime(shiftEnd(sim.now))} Uhr – keine laufende Schicht.
              </div>
            ) : (
              <ReportItem rep={live} live selected={isLive} onSelect={() => selectReport('live')} />
            )}
            <div className="label mt-1 px-1">Abgeschlossene Schichten</div>
            {reports.length === 0 && <Empty>Archiv wird aufgebaut …</Empty>}
            {reports.map((r) => <ReportItem key={r.id} rep={r} selected={!isLive && current.id === r.id} onSelect={() => selectReport(r.id)} />)}
          </Panel>
          <div className="panel shrink-0 px-3.5 py-3 text-[12.5px] leading-snug text-mute">
            <div className="mb-1 flex items-center gap-1.5 font-semibold text-ink"><Radio className="size-4 text-cyan" aria-hidden /> Automatische Erstellung</div>
            Zum Ende der Frühschicht (14:00 Uhr) und der Spätschicht (22:00 Uhr) erstellt der Leitstand den Bericht ohne Zutun und legt ihn hier ab. Nachts ruht der Betrieb.
            Nächster Bericht: <span className="tnum text-ink">{fmtDate(next)} {fmtTime(next)} Uhr</span>. Mit 60× im Kopfbereich lässt sich der Wechsel beschleunigt beobachten.
          </div>
        </div>
        <div className="scroll-y min-w-0 flex-1">
          <div className="flex flex-col gap-3 pb-1">
            <ReportView rep={current} live={isLive} />
            <Comparison reports={reports} onSelect={selectReport} />
          </div>
        </div>
      </div>
    </div>
  );
}
