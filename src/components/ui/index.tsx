/**
 * NEXUS UI-Bausteine. Jede Seite setzt sich aus diesen Komponenten zusammen,
 * damit Abstände, Typografie und Statusdarstellung überall gleich bleiben.
 */
import type { ReactNode } from 'react';
import { ArrowDown, ArrowRight, ArrowUp, CircleAlert, CircleCheck, Info, OctagonAlert, Wrench } from 'lucide-react';
import type { IncidentStatus, Priority, Status } from '../../domain/types';
import { C, PRIORITY_COLOR, STATUS_COLOR } from '../../lib/colors';
import { fmt1, fmtInt } from '../../lib/format';
import { PRIORITY_LABEL, STATUS_LABEL as INCIDENT_STATUS_LABEL } from '../../sim/incidents';
import { STATUS_LABEL } from '../../domain/selectors';

export const cx = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(' ');

/* ---------- Panel ---------- */

export function Panel({
  title, icon, action, children, className, bodyClassName, hint,
}: {
  title?: ReactNode;
  icon?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
  /** Kleine Ergänzung hinter dem Titel, z. B. Zeitraum oder Einheit. */
  hint?: ReactNode;
}) {
  return (
    <section className={cx('panel flex min-h-0 min-w-0 flex-col', className)}>
      {title && (
        <header className="flex shrink-0 items-center gap-2 px-4 pt-4 pb-2">
          {icon && <span className="text-dim [&>svg]:size-4 [&>svg]:stroke-[1.5]">{icon}</span>}
          <h2 className="truncate text-[15px] font-medium">{title}</h2>
          {hint && <span className="label truncate">{hint}</span>}
          {action && <div className="ml-auto flex shrink-0 items-center gap-1.5">{action}</div>}
        </header>
      )}
      <div className={cx('min-h-0 flex-1 px-4 pb-4', !title && 'pt-4', bodyClassName)}>{children}</div>
    </section>
  );
}

/* ---------- Status ---------- */

export function StatusDot({ status, pulse, size = 9 }: { status: Status; pulse?: boolean; size?: number }) {
  const color = STATUS_COLOR[status];
  return (
    <span
      className={cx('inline-block shrink-0 rounded-full', pulse && status === 'critical' && 'pulse')}
      style={{ width: size, height: size, background: color }}
      aria-hidden
    />
  );
}

const STATUS_ICON: Record<Status, typeof CircleCheck> = { ok: CircleCheck, warn: CircleAlert, critical: OctagonAlert, maintenance: Wrench };

/** Status immer mit Symbol + Text, nie nur über Farbe. */
export function StatusTag({ status, label }: { status: Status; label?: string }) {
  const Icon = STATUS_ICON[status];
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-[13px]" style={{ color: STATUS_COLOR[status] }}>
      <Icon className="size-[15px]" aria-hidden />
      <span className="text-ink">{label ?? STATUS_LABEL[status]}</span>
    </span>
  );
}

export function Badge({ children, color = C.mute, solid }: { children: ReactNode; color?: string; solid?: boolean }) {
  return (
    <span
      className="inline-flex h-5 items-center whitespace-nowrap rounded-[5px] px-1.5 text-[12px] font-medium"
      style={solid ? { background: color, color: '#141415' } : { background: `${color}1f`, color }}
    >
      {children}
    </span>
  );
}

export const PriorityBadge = ({ priority, planned }: { priority: Priority; planned?: boolean }) =>
  planned ? <Badge color={C.primary}>Info</Badge> : <Badge color={PRIORITY_COLOR[priority]} solid={priority === 'critical'}>{PRIORITY_LABEL[priority]}</Badge>;

const INCIDENT_STATUS_COLOR: Record<IncidentStatus, string> = { new: C.cyan, in_progress: C.primary, escalated: C.danger, resolved: C.ok };
export const IncidentStatusBadge = ({ status }: { status: IncidentStatus }) => (
  <Badge color={INCIDENT_STATUS_COLOR[status]}>{INCIDENT_STATUS_LABEL[status]}</Badge>
);

export function DemoTag({ className }: { className?: string }) {
  return (
    <span className={cx('inline-flex h-[22px] items-center gap-1 rounded-md border border-line2 px-2 text-[12px] font-medium text-mute', className)} title="Alle Werte stammen aus einer Simulation und sind keine realen Betriebsdaten.">
      <Info className="size-3.5" aria-hidden /> Demo-Daten
    </span>
  );
}

/* ---------- Kennzahlen ---------- */

/**
 * Veränderung gegenüber dem Vergleichszeitraum.
 * `goodWhen` legt fest, ob ein Anstieg gut (grün) oder schlecht (rot) ist.
 */
export function Delta({
  value, unit = '%', goodWhen = 'up', digits = 1, className,
}: {
  value: number;
  unit?: string;
  goodWhen?: 'up' | 'down' | 'neutral';
  digits?: 0 | 1;
  className?: string;
}) {
  const flat = Math.abs(value) < (digits === 0 ? 0.5 : 0.05);
  const good = goodWhen === 'neutral' || flat ? null : (value > 0) === (goodWhen === 'up');
  const color = good === null ? C.mute : good ? C.ok : C.danger;
  const Icon = flat ? ArrowRight : value > 0 ? ArrowUp : ArrowDown;
  const abs = digits === 0 ? fmtInt(Math.abs(value)) : fmt1(Math.abs(value));
  return (
    <span className={cx('tnum inline-flex items-center gap-0.5 whitespace-nowrap text-[13px]', className)} style={{ color }}>
      <Icon className="size-[14px]" aria-hidden />
      {flat ? '±' : value > 0 ? '+' : '−'}{abs}{unit ? ` ${unit}` : ''}
    </span>
  );
}

/** Kompakte Kennzahl: Beschriftung, Wert, optional Einheit, Veränderung und Unterzeile. */
export function Stat({
  label, value, unit, delta, sub, className, size = 'lg',
}: {
  label: ReactNode;
  value: ReactNode;
  unit?: string;
  delta?: ReactNode;
  sub?: ReactNode;
  className?: string;
  size?: 'lg' | 'xl' | 'md';
}) {
  return (
    <div className={cx('min-w-0', className)}>
      <div className="label truncate">{label}</div>
      <div className="mt-0.5 flex items-baseline gap-1.5">
        <span className={cx(size === 'xl' ? 'value-xl' : size === 'lg' ? 'value-lg' : 'text-[17px] font-semibold', 'truncate')}>{value}</span>
        {unit && <span className="label">{unit}</span>}
        {delta}
      </div>
      {sub && <div className="label mt-0.5 truncate">{sub}</div>}
    </div>
  );
}

/** Horizontale Auslastungsanzeige mit Beschriftung links und Wert rechts. */
export function Meter({
  value, label, right, color, height = 6, target,
}: {
  /** 0..1 */
  value: number;
  label?: ReactNode;
  right?: ReactNode;
  color?: string;
  height?: number;
  /** Optionale Zielmarke 0..1. */
  target?: number;
}) {
  const v = Math.min(1, Math.max(0, value));
  return (
    <div className="min-w-0">
      {(label || right) && (
        <div className="mb-1 flex items-baseline justify-between gap-2 text-[13px]">
          <span className="truncate text-ink">{label}</span>
          <span className="tnum shrink-0 text-mute">{right}</span>
        </div>
      )}
      <div className="relative w-full overflow-hidden rounded-full bg-[rgb(237_237_237_/_0.084)]" style={{ height }} role="meter" aria-valuenow={Math.round(v * 100)} aria-valuemin={0} aria-valuemax={100}>
        <div className="h-full rounded-full transition-[width] duration-500" style={{ width: `${v * 100}%`, background: color ?? C.primary }} />
        {target !== undefined && <div className="absolute top-0 h-full w-0.5 bg-ink/70" style={{ left: `${target * 100}%` }} />}
      </div>
    </div>
  );
}

/** Farbe einer Auslastung: bis 90 % neutral, darüber orange, ab 97 % rot – Farbe trägt nur die Ausnahme. */
export const utilColor = (u: number) => (u >= 0.97 ? C.danger : u >= 0.9 ? C.warn : '#9a9aa0');

/* ---------- Bedienelemente ---------- */

export function Segmented<T extends string>({
  options, value, onChange, size = 'md', ariaLabel,
}: {
  options: { value: T; label: ReactNode; title?: string }[];
  value: T;
  onChange: (v: T) => void;
  size?: 'sm' | 'md';
  ariaLabel?: string;
}) {
  return (
    <div className="inline-flex rounded-lg border border-line bg-black/25 p-0.5" role="group" aria-label={ariaLabel}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          title={o.title}
          aria-pressed={o.value === value}
          onClick={() => onChange(o.value)}
          className={cx(
            'inline-flex items-center gap-1.5 whitespace-nowrap rounded-md transition-colors',
            size === 'sm' ? 'h-6 px-2 text-[12px]' : 'h-7 px-2.5 text-[13px]',
            // Auswahl als Flächenstufe mit feiner Oberkante – das Blau bleibt Auswahl in Navigation und Diagrammen vorbehalten.
            o.value === value ? 'bg-raise font-medium text-ink shadow-[inset_0_1px_0_rgb(255_255_255_/_0.08)]' : 'text-mute hover:text-ink',
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Chip({ active, color, children, onClick, title }: { active: boolean; color?: string; children: ReactNode; onClick: () => void; title?: string }) {
  return (
    <button
      type="button"
      title={title}
      aria-pressed={active}
      onClick={onClick}
      className={cx(
        'inline-flex h-7 items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 text-[13px] font-medium transition-colors',
        active ? 'border-line2 bg-raise text-ink' : 'border-line text-dim hover:text-mute',
      )}
    >
      {color && <span className="size-2.5 rounded-full" style={{ background: active ? color : 'transparent', boxShadow: `inset 0 0 0 1.5px ${color}` }} />}
      {children}
    </button>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="grid h-full min-h-16 place-items-center px-4 text-center text-[13px] text-mute">{children}</div>;
}

/** Legende für Diagramme mit mehreren Serien. */
export function Legend({ items, className }: { items: { label: string; color: string; value?: ReactNode; dashed?: boolean }[]; className?: string }) {
  return (
    <ul className={cx('flex flex-wrap gap-x-4 gap-y-1 text-[13px]', className)}>
      {items.map((it) => (
        <li key={it.label} className="flex items-center gap-1.5">
          <span className="inline-block h-0.5 w-3.5 rounded-full" style={it.dashed ? { backgroundImage: `linear-gradient(90deg, ${it.color} 60%, transparent 0)`, backgroundSize: '5px 2px' } : { background: it.color, height: 3 }} />
          <span className="text-mute">{it.label}</span>
          {it.value !== undefined && <span className="tnum font-semibold text-ink">{it.value}</span>}
        </li>
      ))}
    </ul>
  );
}

/** Kopfzeile einer Detailseite. */
export function PageHeader({ title, subtitle, children }: { title: string; subtitle?: string; children?: ReactNode }) {
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2">
      <div className="min-w-0">
        <h1 className="text-[24px] font-medium leading-tight">{title}</h1>
        {subtitle && <p className="label">{subtitle}</p>}
      </div>
      <div className="ml-auto flex items-center gap-2">{children}<DemoTag /></div>
    </div>
  );
}
