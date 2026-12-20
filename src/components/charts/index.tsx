/**
 * SVG-Diagramme des NEXUS Control Centers.
 * Regeln: eine Achse je Diagramm, dünne Marken, Haarlinien-Raster, Hover-Tooltip,
 * Text in Textfarbe (nie in Serienfarbe), Statusfarben nur für Status.
 */
import { useId, useMemo, useState, type ReactNode } from 'react';
import { C } from '../../lib/colors';
import { fmtCompact, fmtInt } from '../../lib/format';
import { useSize } from '../../lib/useSize';

export interface Series {
  name: string;
  color: string;
  data: number[];
  /** Gestrichelt für Plan- und Prognoselinien. */
  dashed?: boolean;
  area?: boolean;
}

const niceTicks = (min: number, max: number, count = 4): number[] => {
  if (max <= min) return [min];
  const raw = (max - min) / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
  const out: number[] = [];
  for (let v = Math.ceil(min / step) * step; v <= max + step * 0.001; v += step) out.push(Number(v.toFixed(6)));
  return out;
};

/* ---------- Sparkline ---------- */

export function Sparkline({ data, color = C.primary, height = 44, className }: { data: number[]; color?: string; height?: number; className?: string }) {
  const [ref, { width }] = useSize<HTMLDivElement>();
  const id = useId();
  const path = useMemo(() => {
    if (data.length < 2 || width < 4) return null;
    const min = Math.min(...data);
    const max = Math.max(...data);
    const span = max - min || 1;
    const pts = data.map((v, i) => [(i / (data.length - 1)) * width, 4 + (1 - (v - min) / span) * (height - 8)] as const);
    const line = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join('');
    return { line, area: `${line}L${width},${height}L0,${height}Z`, last: pts[pts.length - 1] };
  }, [data, width, height]);
  return (
    <div ref={ref} className={className} style={{ height }} aria-hidden>
      {path && (
        <svg width={width} height={height} className="block overflow-visible">
          <defs>
            <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0" stopColor={color} stopOpacity="0.28" />
              <stop offset="1" stopColor={color} stopOpacity="0" />
            </linearGradient>
          </defs>
          <path d={path.area} fill={`url(#${id})`} />
          <path d={path.line} fill="none" stroke={color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
          <circle cx={path.last[0]} cy={path.last[1]} r="3" fill={color} stroke={C.card} strokeWidth="2" />
        </svg>
      )}
    </div>
  );
}

/* ---------- Tooltip ---------- */

function Tip({ x, width, title, rows }: { x: number; width: number; title: ReactNode; rows: { label: string; color?: string; value: string }[] }) {
  const right = x > width * 0.6;
  return (
    <div
      className="glass pointer-events-none absolute top-1 z-10 rounded-lg px-2.5 py-1.5 text-[12.5px] shadow-xl"
      style={right ? { right: width - x + 10 } : { left: x + 10 }}
    >
      <div className="mb-0.5 whitespace-nowrap text-mute">{title}</div>
      {rows.map((r) => (
        <div key={r.label} className="flex items-center gap-2 whitespace-nowrap">
          {r.color && <span className="h-[3px] w-3 rounded-full" style={{ background: r.color }} />}
          <span className="text-mute">{r.label}</span>
          <span className="tnum ml-auto pl-3 font-semibold text-ink">{r.value}</span>
        </div>
      ))}
    </div>
  );
}

/* ---------- Liniendiagramm ---------- */

export interface Marker {
  /** Index auf der x-Achse. */
  index: number;
  label: string;
  color?: string;
}

export function LineChart({
  series, labels, height = 180, format = fmtInt, yMin, yMax, markers, cursor, onScrub, className, yTicks = 4, xTickEvery,
}: {
  series: Series[];
  /** Beschriftung je Datenpunkt (x-Achse und Tooltip). */
  labels: string[];
  height?: number;
  format?: (v: number) => string;
  yMin?: number;
  yMax?: number;
  markers?: Marker[];
  /** Feste Cursorposition (Index), z. B. für Replay. */
  cursor?: number;
  /** Klick/Ziehen im Diagramm meldet den Index – für Zeitregler. */
  onScrub?: (index: number) => void;
  className?: string;
  yTicks?: number;
  xTickEvery?: number;
}) {
  const [ref, { width }] = useSize<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const [drag, setDrag] = useState(false);
  const id = useId();
  const pad = { l: 46, r: 10, t: 8, b: 22 };
  const n = Math.max(...series.map((s) => s.data.length), 0);
  const all = series.flatMap((s) => s.data).filter((v) => Number.isFinite(v));
  const lo = yMin ?? (all.length ? Math.min(...all) : 0);
  const hi = yMax ?? (all.length ? Math.max(...all) : 1);
  const spread = hi - lo || Math.abs(hi) * 0.1 || 1;
  const y0 = yMin ?? lo - spread * 0.12;
  const y1 = yMax ?? hi + spread * 0.12;
  const iw = Math.max(1, width - pad.l - pad.r);
  const ih = Math.max(1, height - pad.t - pad.b);
  const X = (i: number) => pad.l + (n > 1 ? (i / (n - 1)) * iw : iw / 2);
  const Y = (v: number) => pad.t + (1 - (v - y0) / (y1 - y0)) * ih;
  const ticks = niceTicks(y0, y1, yTicks);
  const every = xTickEvery ?? Math.max(1, Math.ceil(n / Math.max(2, Math.floor(iw / 64))));
  const idxFromEvent = (clientX: number, el: Element) => {
    const r = el.getBoundingClientRect();
    return Math.round(Math.min(1, Math.max(0, (clientX - r.left - pad.l) / iw)) * (n - 1));
  };
  const shown = hover ?? cursor ?? null;

  return (
    <div ref={ref} className={`relative ${className ?? ''}`} style={{ height }}>
      {width > 40 && n > 1 && (
        <svg
          width={width}
          height={height}
          className="block"
          style={{ cursor: onScrub ? 'ew-resize' : 'crosshair', touchAction: 'none' }}
          onPointerMove={(e) => {
            const i = idxFromEvent(e.clientX, e.currentTarget);
            setHover(i);
            if (drag && onScrub) onScrub(i);
          }}
          onPointerLeave={() => { setHover(null); setDrag(false); }}
          onPointerDown={(e) => { if (onScrub) { setDrag(true); onScrub(idxFromEvent(e.clientX, e.currentTarget)); } }}
          onPointerUp={() => setDrag(false)}
          role="img"
          aria-label={`Liniendiagramm: ${series.map((s) => s.name).join(', ')}`}
        >
          <defs>
            {series.map((s, i) => s.area && (
              <linearGradient key={i} id={`${id}-${i}`} x1="0" x2="0" y1="0" y2="1">
                <stop offset="0" stopColor={s.color} stopOpacity="0.22" />
                <stop offset="1" stopColor={s.color} stopOpacity="0" />
              </linearGradient>
            ))}
          </defs>
          {ticks.map((t) => (
            <g key={t}>
              <line x1={pad.l} x2={width - pad.r} y1={Y(t)} y2={Y(t)} stroke={C.grid} strokeWidth="1" />
              <text x={pad.l - 8} y={Y(t) + 4} textAnchor="end" fontSize="11.5" fill={C.mute} style={{ fontVariantNumeric: 'tabular-nums' }}>{fmtCompact(t)}</text>
            </g>
          ))}
          <line x1={pad.l} x2={width - pad.r} y1={height - pad.b} y2={height - pad.b} stroke={C.axis} strokeWidth="1" />
          {labels.map((l, i) => (i % every === 0 && i < n ? (
            <text key={i} x={X(i)} y={height - 6} textAnchor={i === 0 ? 'start' : 'middle'} fontSize="11.5" fill={C.mute}>{l}</text>
          ) : null))}
          {markers?.map((m, k) => (
            <g key={k}>
              <line x1={X(m.index)} x2={X(m.index)} y1={pad.t} y2={height - pad.b} stroke={m.color ?? C.warn} strokeWidth="1" opacity="0.8" />
              <circle cx={X(m.index)} cy={pad.t + 3} r="3.5" fill={m.color ?? C.warn} stroke={C.card} strokeWidth="1.5"><title>{m.label}</title></circle>
            </g>
          ))}
          {series.map((s, si) => {
            const d = s.data.map((v, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)},${Y(v).toFixed(1)}`).join('');
            return (
              <g key={s.name}>
                {s.area && <path d={`${d}L${X(s.data.length - 1)},${height - pad.b}L${X(0)},${height - pad.b}Z`} fill={`url(#${id}-${si})`} />}
                <path d={d} fill="none" stroke={s.color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" strokeDasharray={s.dashed ? '5 4' : undefined} />
              </g>
            );
          })}
          {shown !== null && shown < n && (
            <g>
              <line x1={X(shown)} x2={X(shown)} y1={pad.t} y2={height - pad.b} stroke={C.ink} strokeWidth="1" opacity="0.45" />
              {series.map((s) => s.data[shown] !== undefined && (
                <circle key={s.name} cx={X(shown)} cy={Y(s.data[shown])} r="4" fill={s.color} stroke={C.card} strokeWidth="2" />
              ))}
            </g>
          )}
        </svg>
      )}
      {hover !== null && hover < n && (
        <Tip
          x={X(hover)}
          width={width}
          title={labels[hover] ?? ''}
          rows={series.filter((s) => s.data[hover] !== undefined).map((s) => ({ label: s.name, color: s.color, value: format(s.data[hover]) }))}
        />
      )}
    </div>
  );
}

/* ---------- Balkendiagramm ---------- */

export interface BarDatum {
  label: string;
  /** Ein Wert je Serie. */
  values: number[];
}

/** Teilt eine Beschriftung, die nicht in eine Zeile passt, an Leer- oder Bindestrich in zwei Zeilen. */
function wrapLabel(label: string, maxChars: number): string[] {
  if (label.length <= maxChars) return [label];
  const cuts = [...label.matchAll(/[ -]/g)].map((m) => m.index!);
  if (!cuts.length) return [label];
  const best = cuts.reduce((a, b) => (Math.abs(b - label.length / 2) < Math.abs(a - label.length / 2) ? b : a));
  const hyphen = label[best] === '-';
  return [label.slice(0, best + (hyphen ? 1 : 0)), label.slice(best + 1)];
}

export function BarChart({
  data, series, height = 180, format = fmtInt, axisFormat = fmtCompact, className, highlight, yMax, refLine, onSelect,
}: {
  data: BarDatum[];
  series: { name: string; color: string }[];
  height?: number;
  format?: (v: number) => string;
  /** Beschriftung der Y-Achse. */
  axisFormat?: (v: number) => string;
  className?: string;
  /** Index des hervorgehobenen Balkens (z. B. aktuelle Stunde). */
  highlight?: number;
  yMax?: number;
  /** Waagrechte Grenzlinie, z. B. eine Warnschwelle. */
  refLine?: { value: number; label: string; color?: string };
  /** Klick auf eine Balkengruppe. */
  onSelect?: (index: number) => void;
}) {
  const [ref, { width }] = useSize<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const charW = 6.4;
  const bandGuess = Math.max(1, width - 52) / Math.max(1, data.length);
  // Volle Namen; passen sie nicht in ihre Spalte, werden sie zweizeilig gesetzt (keine Abkürzungen).
  const twoLines = data.some((d) => d.label.length * charW > bandGuess - 6);
  const pad = { l: 46, r: 6, t: refLine ? 18 : 8, b: twoLines ? 36 : 22 };
  const max = yMax ?? Math.max(1, ...data.flatMap((d) => d.values), refLine?.value ?? 0) * 1.08;
  const iw = Math.max(1, width - pad.l - pad.r);
  const ih = Math.max(1, height - pad.t - pad.b);
  const band = iw / Math.max(1, data.length);
  const groupW = Math.min(band - 4, series.length * 16 + (series.length - 1) * 2);
  const barW = Math.max(2, (groupW - (series.length - 1) * 2) / series.length);
  const Y = (v: number) => pad.t + (1 - v / max) * ih;
  const maxChars = Math.max(4, Math.floor((band - 6) / charW));
  const lines = data.map((d) => wrapLabel(d.label, maxChars));
  const fits = lines.every((l) => l.every((x) => x.length * charW <= band - 2));
  const every = fits ? 1 : Math.max(1, Math.ceil(data.length / Math.max(2, Math.floor(iw / 44))));
  return (
    <div ref={ref} className={`relative ${className ?? ''}`} style={{ height }}>
      {width > 40 && (
        <svg width={width} height={height} className="block" role="img" aria-label={`Balkendiagramm: ${series.map((s) => s.name).join(', ')}`} onPointerLeave={() => setHover(null)}>
          {niceTicks(0, max, 4).map((t) => (
            <g key={t}>
              <line x1={pad.l} x2={width - pad.r} y1={Y(t)} y2={Y(t)} stroke={t === 0 ? C.axis : C.grid} strokeWidth="1" />
              <text x={pad.l - 8} y={Y(t) + 4} textAnchor="end" fontSize="11.5" fill={C.mute}>{axisFormat(t)}</text>
            </g>
          ))}
          {refLine && (
            <g>
              <line x1={pad.l} x2={width - pad.r} y1={Y(refLine.value)} y2={Y(refLine.value)} stroke={refLine.color ?? C.warn} strokeWidth="1.5" strokeDasharray="5 4" />
              <text x={width - pad.r} y={Y(refLine.value) - 5} textAnchor="end" fontSize="11.5" fill={C.mute}>{refLine.label}</text>
            </g>
          )}
          {data.map((d, i) => {
            const gx = pad.l + i * band + (band - groupW) / 2;
            const dim = highlight !== undefined && highlight !== i && hover === null;
            return (
              <g key={i} opacity={hover !== null && hover !== i ? 0.45 : dim ? 0.75 : 1}>
                {d.values.map((v, k) => {
                  const h = Math.max(0, height - pad.b - Y(v));
                  const r = Math.min(3, barW / 2, h);
                  const x = gx + k * (barW + 2);
                  const y = Y(v);
                  return <path key={k} d={`M${x},${y + h}V${y + r}q0,-${r} ${r},-${r}h${barW - 2 * r}q${r},0 ${r},${r}V${y + h}Z`} fill={series[k].color} />;
                })}
                {i % every === 0 && (
                  <text x={pad.l + i * band + band / 2} y={height - pad.b + 15} textAnchor="middle" fontSize="11.5" fill={highlight === i ? C.ink : C.mute}>
                    {lines[i].map((l, k) => <tspan key={k} x={pad.l + i * band + band / 2} dy={k ? 13 : 0}>{l}</tspan>)}
                  </text>
                )}
                <rect
                  x={pad.l + i * band} y={pad.t} width={band} height={ih + pad.b} fill="transparent"
                  onPointerEnter={() => setHover(i)}
                  onClick={onSelect ? () => onSelect(i) : undefined}
                  style={onSelect ? { cursor: 'pointer' } : undefined}
                />
              </g>
            );
          })}
        </svg>
      )}
      {hover !== null && data[hover] && (
        <Tip
          x={pad.l + hover * band + band / 2}
          width={width}
          title={data[hover].label}
          rows={series.map((s, k) => ({ label: s.name, color: s.color, value: format(data[hover].values[k]) }))}
        />
      )}
    </div>
  );
}

/* ---------- Ring / Donut ---------- */

export function Donut({
  segments, size = 120, thickness = 13, children,
}: {
  segments: { label: string; value: number; color: string }[];
  size?: number;
  thickness?: number;
  children?: ReactNode;
}) {
  const total = segments.reduce((a, s) => a + s.value, 0) || 1;
  const r = (size - thickness) / 2;
  const circ = 2 * Math.PI * r;
  const gap = segments.length > 1 ? 3 : 0;
  let offset = 0;
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <svg width={size} height={size} role="img" aria-label={segments.map((s) => `${s.label} ${Math.round((s.value / total) * 100)} %`).join(', ')}>
        <g transform={`rotate(-90 ${size / 2} ${size / 2})`}>
          <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="rgba(237,237,237,0.072)" strokeWidth={thickness} />
          {segments.map((s) => {
            const len = (s.value / total) * circ;
            const el = (
              <circle
                key={s.label} cx={size / 2} cy={size / 2} r={r} fill="none" stroke={s.color} strokeWidth={thickness}
                strokeDasharray={`${Math.max(0, len - gap)} ${circ - Math.max(0, len - gap)}`} strokeDashoffset={-offset}
              >
                <title>{`${s.label}: ${fmtInt(s.value)} (${Math.round((s.value / total) * 100)} %)`}</title>
              </circle>
            );
            offset += len;
            return el;
          })}
        </g>
      </svg>
      <div className="absolute inset-0 grid place-items-center text-center leading-tight">{children}</div>
    </div>
  );
}

/** Einzelwert als Ring (z. B. Wiederverkaufsquote). */
export function Ring({ value, color = C.ok, size = 96, thickness = 9, children }: { value: number; color?: string; size?: number; thickness?: number; children?: ReactNode }) {
  return (
    <Donut size={size} thickness={thickness} segments={[{ label: 'Wert', value, color }, { label: 'Rest', value: Math.max(0, 1 - value), color: 'transparent' }]}>
      {children}
    </Donut>
  );
}

/* ---------- Gestapelter Balken ---------- */

export function StackBar({ segments, height = 12 }: { segments: { label: string; value: number; color: string }[]; height?: number }) {
  const total = segments.reduce((a, s) => a + s.value, 0) || 1;
  return (
    <div className="flex w-full gap-0.5 overflow-hidden rounded-full" style={{ height }} role="img" aria-label={segments.map((s) => `${s.label} ${Math.round((s.value / total) * 100)} %`).join(', ')}>
      {segments.map((s) => (
        <div key={s.label} title={`${s.label}: ${Math.round((s.value / total) * 100)} %`} style={{ width: `${(s.value / total) * 100}%`, background: s.color }} />
      ))}
    </div>
  );
}

/** Horizontale Rangliste mit Balken – für Vergleiche über Bereiche oder Anlagen. */
export function RankBars({
  rows, format = fmtInt, color = C.primary, onSelect,
}: {
  rows: { key: string; label: string; value: number; color?: string; note?: string }[];
  format?: (v: number) => string;
  color?: string;
  onSelect?: (key: string) => void;
}) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <ul className="space-y-2">
      {rows.map((r) => (
        <li key={r.key}>
          <button type="button" disabled={!onSelect} onClick={() => onSelect?.(r.key)} className={`block w-full text-left ${onSelect ? 'row-hover -mx-1.5 rounded-md px-1.5 py-0.5' : 'cursor-default'}`}>
            <div className="mb-1 flex items-baseline justify-between gap-2 text-[13px]">
              <span className="truncate">{r.label}{r.note && <span className="label ml-1.5">{r.note}</span>}</span>
              <span className="tnum shrink-0 font-semibold">{format(r.value)}</span>
            </div>
            <div className="h-1.5 w-full rounded-full bg-[rgb(237_237_237_/_0.084)]">
              <div className="h-full rounded-full" style={{ width: `${(r.value / max) * 100}%`, background: r.color ?? color }} />
            </div>
          </button>
        </li>
      ))}
    </ul>
  );
}
