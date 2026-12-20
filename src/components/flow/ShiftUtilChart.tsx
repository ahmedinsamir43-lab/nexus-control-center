/**
 * Auslastung je Bereich mit zwei Ansichten:
 * - Schichtvergleich: Schichtmittel der laufenden Schicht gegen eine abgeschlossene Schicht aus dem Berichtsarchiv.
 * - Monatsansicht: Monatsmittel je Bereich, getrennt nach Frühschicht und Spätschicht (Zweischichtbetrieb).
 * Beide mit Warnschwelle; ein Klick auf einen Balken öffnet den Bereich im 3D-Modell.
 */
import { useMemo, useState } from 'react';
import { BarChart3, ChevronRight, Users } from 'lucide-react';
import {
  currentShiftZoneUtil, monthShiftUtil, monthStartOf, shiftStaffProposal, type MonthUtil, type ShiftReport, type ShiftStaffing,
} from '../../ai/analytics';
import { ZONES, ZONE_BY_ID, ZONE_IDS } from '../../data/layout';
import type { SimState, ZoneId } from '../../domain/types';
import { C } from '../../lib/colors';
import { fmtPct, fmtSigned, fmtTime } from '../../lib/format';
import { SHIFTS, shiftAt, shiftEnd, shiftStart } from '../../sim/demand';
import { BarChart } from '../charts';
import { Legend, Panel, Segmented } from '../ui';

/** Zweite Serienfarbe aus der geprüften Diagrammpalette (Orange, gut von Blau unterscheidbar, auch bei Farbsehschwäche). */
const SECOND_COLOR = '#e76624';
const WARN_AT = 90;
const MONTHS_BACK = 6;

type Mode = 'shift' | 'month';
const MODE_OPTIONS: { value: Mode; label: string; title: string }[] = [
  { value: 'shift', label: 'Schichtvergleich', title: 'Laufende Schicht gegen eine abgeschlossene Schicht' },
  { value: 'month', label: 'Monatsansicht', title: 'Monatsmittel je Bereich für Früh- und Spätschicht' },
];

const dayMonth = new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: '2-digit' });
const monthLabel = new Intl.DateTimeFormat('de-DE', { month: 'long', year: 'numeric' });
const shiftLabel = (name: string, from: number) => `${name} ${dayMonth.format(from)}`;
const hh = (h: number) => String(h).padStart(2, '0');

export function ShiftUtilChart({ sim, reports, selected, onSelect, className }: {
  sim: SimState;
  reports: ShiftReport[];
  selected: ZoneId | null;
  onSelect: (zone: ZoneId) => void;
  className?: string;
}) {
  const [mode, setMode] = useState<Mode>('shift');
  const archive = useMemo(() => [...reports].filter((r) => r.final && r.zoneUtil).sort((a, b) => b.from - a.from), [reports]);
  const highlight = selected ? ZONES.findIndex((z) => z.id === selected) : -1;

  return (
    <Panel
      title="Auslastung je Bereich"
      hint={mode === 'shift' ? 'Schichtmittel in %' : 'Monatsmittel in %'}
      icon={<BarChart3 />}
      className={className}
      action={<Segmented ariaLabel="Ansicht" size="sm" value={mode} onChange={setMode} options={MODE_OPTIONS} />}
    >
      {mode === 'shift'
        ? <ShiftView sim={sim} archive={archive} highlight={highlight} onSelect={onSelect} />
        : <MonthView sim={sim} reports={reports} highlight={highlight} onSelect={onSelect} />}
    </Panel>
  );
}

/* ---------- Schichtvergleich ---------- */

function ShiftView({ sim, archive, highlight, onSelect }: { sim: SimState; archive: ShiftReport[]; highlight: number; onSelect: (zone: ZoneId) => void }) {
  const [compareId, setCompareId] = useState<string | null>(null);
  // In der Betriebsruhe läuft keine Schicht: dann steht die zuletzt beendete Schicht an ihrer Stelle.
  const resting = shiftAt(sim.now).id === 0;
  const latest = resting ? archive[0] ?? null : null;
  const options = resting ? archive.slice(1) : archive;
  const compare = options.find((r) => r.id === compareId) ?? options[0] ?? null;
  const from = shiftStart(sim.now);
  const currentVals = resting ? latest?.zoneUtil ?? null : currentShiftZoneUtil(sim);
  const currentName = resting
    ? (latest ? shiftLabel(latest.shiftName, latest.from) : 'Zuletzt beendete Schicht')
    : `${shiftLabel(shiftAt(sim.now).name, from)} (laufend)`;

  const series = [
    ...(compare ? [{ name: shiftLabel(compare.shiftName, compare.from), color: SECOND_COLOR }] : []),
    ...(currentVals ? [{ name: currentName, color: C.primary }] : []),
  ];
  const data = ZONES.map((z) => ({
    label: z.name,
    values: [...(compare ? [compare.zoneUtil[z.id] * 100] : []), ...(currentVals ? [currentVals[z.id] * 100] : [])],
  }));

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5">
        <Legend items={[...series.map((s) => ({ label: s.name, color: s.color })), { label: `Warnschwelle ${WARN_AT} %`, color: C.warn, dashed: true }]} />
        {options.length > 0 && (
          <label className="flex items-center gap-2 text-[12.5px] text-mute">
            Vergleichen mit
            <select className="input !h-7 !py-0 text-[12.5px]" value={compare?.id ?? ''} onChange={(e) => setCompareId(e.target.value)}>
              {options.map((r) => <option key={r.id} value={r.id}>{shiftLabel(r.shiftName, r.from)}</option>)}
            </select>
          </label>
        )}
      </div>
      <Chart data={data} series={series} highlight={highlight} onSelect={onSelect} />
      <p className="label mt-1">
        Balken = durchschnittliche Auslastung des Bereichs über die Schicht.{' '}
        {resting
          ? `Betriebsruhe bis ${fmtTime(shiftEnd(sim.now))} Uhr – gezeigt wird die zuletzt beendete Schicht.`
          : `Die laufende Schicht zählt von ${fmtTime(from)} Uhr bis jetzt${archive.length === 0 ? '; die Vergleichsschicht wird noch berechnet' : ''}.`}
        {' '}Balken anklicken, um den Bereich im 3D-Modell zu öffnen.
      </p>
    </>
  );
}

/* ---------- Monatsansicht ---------- */

function MonthView({ sim, reports, highlight, onSelect }: { sim: SimState; reports: ShiftReport[]; highlight: number; onSelect: (zone: ZoneId) => void }) {
  const thisMonth = monthStartOf(sim.now);
  const months = useMemo(() => Array.from({ length: MONTHS_BACK }, (_, i) => monthStartOf(thisMonth, -i)), [thisMonth]);
  const [picked, setPicked] = useState<number | null>(null);
  const monthStart = picked !== null && months.includes(picked) ? picked : months[0];
  // Neu rechnen, sobald eine Schicht endet – ein stündlicher Schlüssel genügt.
  const hourKey = Math.floor(sim.now / 3_600_000);
  const m = useMemo(
    () => monthShiftUtil(monthStart, hourKey * 3_600_000 + 3_599_999, reports),
    [monthStart, hourKey, reports],
  );
  const [early, late] = SHIFTS;
  const series = [
    { name: `${early.name} (${hh(early.from)}–${hh(early.to)} Uhr)`, color: SECOND_COLOR },
    { name: `${late.name} (${hh(late.from)}–${hh(late.to)} Uhr)`, color: C.primary },
  ];
  const data = ZONES.map((z) => ({ label: z.name, values: [m.early[z.id] * 100, m.late[z.id] * 100] }));

  // Kernaussagen für den schnellen Blick
  const empty = m.earlyCount + m.lateCount === 0;
  const peak = ZONE_IDS.flatMap((z) => [{ z, shift: early.name, u: m.early[z] }, { z, shift: late.name, u: m.late[z] }]).reduce((a, b) => (b.u > a.u ? b : a));
  const gap = (ZONE_IDS.reduce((a, z) => a + m.early[z] - m.late[z], 0) / ZONE_IDS.length) * 100;
  const lastDay = new Date(m.through - 1);
  const range = `1. bis ${lastDay.getDate()}.${lastDay.getMonth() + 1}.`;

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5">
        <Legend items={[...series.map((s) => ({ label: s.name, color: s.color })), { label: `Warnschwelle ${WARN_AT} %`, color: C.warn, dashed: true }]} />
        <label className="flex items-center gap-2 text-[12.5px] text-mute">
          Monat
          <select className="input !h-7 !py-0 text-[12.5px]" value={monthStart} onChange={(e) => setPicked(Number(e.target.value))}>
            {months.map((ms, i) => <option key={ms} value={ms}>{monthLabel.format(ms)}{i === 0 ? ' (bis heute)' : ''}</option>)}
          </select>
        </label>
      </div>
      {empty ? (
        <p className="py-10 text-center text-[13px] text-mute">In diesem Monat ist noch keine Schicht beendet.</p>
      ) : (
        <>
          <p className="mt-1.5 text-[13px] leading-snug">
            <span className="font-semibold">Höchstes Monatsmittel:</span> {ZONE_BY_ID[peak.z].name} in der {peak.shift} mit {fmtPct(peak.u * 100, 0)}.{' '}
            {Math.abs(gap) >= 3
              ? <>Die {gap > 0 ? early.name : late.name} liegt im Mittel <span className="tnum">{Math.round(Math.abs(gap))}</span> Prozentpunkte über der {gap > 0 ? late.name : early.name}{gap > 0 ? ', weil sie die Online-Bestellungen der Nacht abarbeitet' : ''}.</>
              : 'Früh- und Spätschicht sind im Mittel etwa gleich ausgelastet.'}
          </p>
          <Chart data={data} series={series} highlight={highlight} onSelect={onSelect} />
          <StaffProposalBox m={m} />
        </>
      )}
      <p className="label mt-1.5">
        Balken = Monatsmittel der Auslastung des Bereichs über alle Frühschichten bzw. alle Spätschichten des Monats.{' '}
        {m.label}: {empty ? 'noch keine beendete Schicht' : `${range}, ${m.earlyCount} Früh- und ${m.lateCount} Spätschichten`}
        {m.current && shiftAt(sim.now).id !== 0 ? '; die laufende Schicht ist nicht enthalten' : ''}. Zweischichtbetrieb, nachts ruht der Betrieb.
        {' '}Balken anklicken, um den Bereich im 3D-Modell zu öffnen.
      </p>
    </>
  );
}

/* ---------- Besetzungsvorschlag ---------- */

function StaffCells({ plan, s }: { plan: number; s: ShiftStaffing }) {
  const changed = s.delta !== 0;
  return (
    <>
      <td className="num">
        {changed ? <>{plan} → <span className="font-semibold text-ink">{s.staff}</span> <span className="text-mute">({fmtSigned(s.delta, 0)})</span></> : <span className="text-mute">{plan}</span>}
      </td>
      <td className="num">
        {changed ? <>{fmtPct(s.util * 100, 0)} → <span className="font-semibold text-ink">{fmtPct(s.utilAfter * 100, 0)}</span></> : <span className="text-mute">{fmtPct(s.util * 100, 0)}</span>}
      </td>
    </>
  );
}

/** Rechenvorschlag: Besetzung je Bereich und Schicht so, dass das Schichtmittel bei rund 80 % liegt. */
function StaffProposalBox({ m }: { m: MonthUtil }) {
  const p = useMemo(() => shiftStaffProposal(m), [m]);
  const [early, late] = SHIFTS;
  const part = (name: string, delta: number) => (delta === 0 ? `${name} unverändert` : `${name} ${fmtSigned(delta, 0)}`);
  const target = fmtPct(p.target * 100, 0);
  const moved = Math.min(Math.max(0, p.early.delta), Math.max(0, -p.late.delta));

  return (
    <details className="group mt-2 rounded-lg border border-line bg-bg2/50">
      <summary className="flex cursor-pointer list-none items-start gap-2 px-3 py-2 [&::-webkit-details-marker]:hidden">
        <Users className="mt-0.5 size-4 shrink-0 text-mute" aria-hidden />
        <span className="min-w-0 flex-1 text-[13px] leading-snug">
          <span className="font-semibold">Besetzungsvorschlag für rund {target} Auslastung:</span>{' '}
          {p.early.delta === 0 && p.late.delta === 0
            ? 'Die Planbesetzung passt in beiden Schichten.'
            : <>{part(early.name, p.early.delta)}, {part(late.name, p.late.delta)} Mitarbeitende.{moved > 0 ? ` ${moved === 1 ? 'Eine Person könnte' : `${moved} Mitarbeitende könnten`} aus der ${late.name} in die ${early.name} wechseln.` : ''}</>}
        </span>
        <span className="flex shrink-0 items-center gap-1 text-[12.5px] text-mute group-hover:text-ink">
          Je Bereich
          <ChevronRight className="size-3.5 transition-transform group-open:rotate-90" aria-hidden />
        </span>
      </summary>
      <div className="overflow-x-auto border-t border-line px-1 pb-1">
        <table className="tbl">
          <thead>
            <tr>
              <th rowSpan={2} className="align-bottom">Bereich</th>
              <th colSpan={2} className="!border-b-0 !pb-0 text-right"><span style={{ color: SECOND_COLOR }}>■</span> {early.name}</th>
              <th colSpan={2} className="!border-b-0 !pb-0 text-right"><span style={{ color: C.primary }}>■</span> {late.name}</th>
            </tr>
            <tr>
              <th className="!text-right">Besetzung</th>
              <th className="!text-right">Auslastung</th>
              <th className="!text-right">Besetzung</th>
              <th className="!text-right">Auslastung</th>
            </tr>
          </thead>
          <tbody>
            {p.rows.map((r) => (
              <tr key={r.zone}>
                <td>
                  {r.name}
                  {!r.adjustable && <span className="label ml-1.5" title="Automatisierter Bereich: mehr oder weniger Personal ändert die Kapazität kaum.">automatisiert</span>}
                </td>
                <StaffCells plan={r.plan} s={r.early} />
                <StaffCells plan={r.plan} s={r.late} />
              </tr>
            ))}
            <tr className="font-semibold">
              <td className="!border-b-0">Gesamt</td>
              <td className="num !border-b-0">{p.early.plan} → {p.early.staff} <span className="font-normal text-mute">({fmtSigned(p.early.delta, 0)})</span></td>
              <td className="num !border-b-0">{fmtPct(p.early.util * 100, 0)} → {fmtPct(p.early.utilAfter * 100, 0)}</td>
              <td className="num !border-b-0">{p.late.plan} → {p.late.staff} <span className="font-normal text-mute">({fmtSigned(p.late.delta, 0)})</span></td>
              <td className="num !border-b-0">{fmtPct(p.late.util * 100, 0)} → {fmtPct(p.late.utilAfter * 100, 0)}</td>
            </tr>
          </tbody>
        </table>
        <p className="label px-2.5 pb-1.5 pt-1">
          Rechenvorschlag aus dem Monatsmittel {m.label} (Demo-Daten): Bereiche zwischen 75 und 85 % bleiben unverändert, sonst so viele Mitarbeitende, dass rund {target} erreicht werden.
          Grenzen: mindestens 60 % und höchstens 112 % der Planbesetzung. Automatisierte Bereiche bleiben wie geplant.
        </p>
      </div>
    </details>
  );
}

/* ---------- gemeinsames Balkendiagramm ---------- */

function Chart({ data, series, highlight, onSelect }: {
  data: { label: string; values: number[] }[];
  series: { name: string; color: string }[];
  highlight: number;
  onSelect: (zone: ZoneId) => void;
}) {
  return (
    <BarChart
      className="mt-1.5"
      height={230}
      data={data}
      series={series}
      yMax={100}
      axisFormat={(v) => `${v} %`}
      format={(v) => fmtPct(v, 0)}
      refLine={{ value: WARN_AT, label: `Warnschwelle ${WARN_AT} %` }}
      highlight={highlight >= 0 ? highlight : undefined}
      onSelect={(i) => onSelect(ZONES[i].id)}
    />
  );
}
