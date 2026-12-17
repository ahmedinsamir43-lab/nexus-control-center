/**
 * Auslastung je Bereich im Schichtvergleich: Schichtmittel der laufenden Schicht gegen eine
 * abgeschlossene Schicht aus dem Berichtsarchiv, mit Warnschwelle.
 */
import { useMemo, useState } from 'react';
import { BarChart3 } from 'lucide-react';
import { currentShiftZoneUtil, type ShiftReport } from '../../ai/analytics';
import { ZONES } from '../../data/layout';
import type { SimState, ZoneId } from '../../domain/types';
import { C } from '../../lib/colors';
import { fmtPct, fmtTime } from '../../lib/format';
import { shiftAt, shiftStart } from '../../sim/demand';
import { BarChart } from '../charts';
import { Legend, Panel } from '../ui';

/** Zweite Serienfarbe aus der geprüften Diagrammpalette (Orange, gut von Blau unterscheidbar, auch bei Farbsehschwäche). */
const COMPARE_COLOR = '#e76624';
const WARN_AT = 90;

const dayMonth = new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: '2-digit' });
const shiftLabel = (name: string, from: number) => `${name} ${dayMonth.format(from)}`;

export function ShiftUtilChart({ sim, reports, selected, onSelect, className }: {
  sim: SimState;
  reports: ShiftReport[];
  selected: ZoneId | null;
  onSelect: (zone: ZoneId) => void;
  className?: string;
}) {
  const archive = useMemo(() => [...reports].filter((r) => r.final && r.zoneUtil).sort((a, b) => b.from - a.from), [reports]);
  const [compareId, setCompareId] = useState<string | null>(null);
  const compare = archive.find((r) => r.id === compareId) ?? archive[0] ?? null;
  const current = currentShiftZoneUtil(sim);
  const from = shiftStart(sim.now);
  const currentName = `${shiftLabel(shiftAt(sim.now).name, from)} (laufend)`;

  const series = [
    ...(compare ? [{ name: shiftLabel(compare.shiftName, compare.from), color: COMPARE_COLOR }] : []),
    { name: currentName, color: C.primary },
  ];
  const data = ZONES.map((z) => ({
    label: z.name,
    values: [...(compare ? [compare.zoneUtil[z.id] * 100] : []), current[z.id] * 100],
  }));
  const highlight = selected ? ZONES.findIndex((z) => z.id === selected) : undefined;

  return (
    <Panel
      title="Auslastung je Bereich im Schichtvergleich"
      hint="Schichtmittel in %"
      icon={<BarChart3 />}
      className={className}
      action={archive.length > 0 && (
        <label className="flex items-center gap-2 text-[12.5px] text-mute">
          Vergleichen mit
          <select className="input !h-7 !py-0 text-[12.5px]" value={compare?.id ?? ''} onChange={(e) => setCompareId(e.target.value)}>
            {archive.map((r) => <option key={r.id} value={r.id}>{shiftLabel(r.shiftName, r.from)}</option>)}
          </select>
        </label>
      )}
    >
      <Legend
        items={[
          ...series.map((s) => ({ label: s.name, color: s.color })),
          { label: `Warnschwelle ${WARN_AT} %`, color: C.warn, dashed: true },
        ]}
      />
      <BarChart
        className="mt-1.5"
        height={230}
        data={data}
        series={series}
        yMax={100}
        axisFormat={(v) => `${v} %`}
        format={(v) => fmtPct(v, 0)}
        refLine={{ value: WARN_AT, label: `Warnschwelle ${WARN_AT} %` }}
        highlight={highlight !== undefined && highlight >= 0 ? highlight : undefined}
        onSelect={(i) => onSelect(ZONES[i].id)}
      />
      <p className="label mt-1">
        Balken = durchschnittliche Auslastung des Bereichs über die Schicht. Die laufende Schicht zählt von {fmtTime(from)} Uhr bis jetzt
        {archive.length === 0 ? '; die Vergleichsschicht wird noch berechnet.' : '.'} Balken anklicken, um den Bereich im 3D-Modell zu öffnen.
      </p>
    </Panel>
  );
}
