/**
 * Gemeinsame Bausteine der operativen Detailseiten (Aufträge, Versand, Retouren).
 * Nur Darstellung und kleine reine Helfer – Fachlogik bleibt in domain/ und sim/.
 */
import { useCallback, type KeyboardEvent, type ReactNode } from 'react';
import { StatusTag, cx } from '../components/ui';
import type { Snapshot, Status, ZoneId } from '../domain/types';
import { STATUS_COLOR } from '../lib/colors';
import { fmtDuration, fmtTime } from '../lib/format';
import { useSize } from '../lib/useSize';
import { useNexus } from '../store/useNexus';

/** Sprung in die 3D-Ansicht auf einen Bereich oder eine Anlage. */
export function useTwinLinks() {
  const selectZone = useNexus((s) => s.selectZone);
  const selectAsset = useNexus((s) => s.selectAsset);
  const setView = useNexus((s) => s.setView);
  const goZone = useCallback((zone: ZoneId) => { selectZone(zone); setView('twin'); }, [selectZone, setView]);
  const goAsset = useCallback((assetId: string) => { selectAsset(assetId); setView('twin'); }, [selectAsset, setView]);
  return { goZone, goAsset };
}

/** Kennzahlenkachel: eine Zahl mit Beschriftung, optional mit Statuskante links. */
export function KpiTile({ children, status, className }: { children: ReactNode; status?: Status; className?: string }) {
  return (
    <div className={cx('panel relative min-w-0 overflow-hidden px-4 py-3', className)}>
      {status && status !== 'ok' && <span className="absolute inset-y-0 left-0 w-[3px]" style={{ background: STATUS_COLOR[status] }} aria-hidden />}
      {children}
    </div>
  );
}

/**
 * Füllt die verbleibende Höhe eines Flex-Panels und reicht sie an ein Diagramm weiter
 * (die Diagramme erwarten eine feste Höhe in Pixeln).
 */
export function Fill({ min = 140, children, className }: { min?: number; children: (height: number) => ReactNode; className?: string }) {
  const [ref, { height }] = useSize<HTMLDivElement>();
  return (
    <div ref={ref} className={cx('relative min-h-0 flex-1', className)} style={{ minHeight: min }}>
      <div className="absolute inset-0">{height > 0 && children(Math.floor(height))}</div>
    </div>
  );
}

/**
 * Rasterzelle für ein Panel, dessen Höhe sich nach dem Inhalt richtet.
 * Panels dürfen als Rasterelement unter ihre Inhaltshöhe schrumpfen; die Zelle verhindert das,
 * wenn der Seiteninhalt scrollt (Laptop), und lässt das Panel trotzdem die Zeilenhöhe füllen.
 */
export function Cell({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx('grid min-w-0', className)}>{children}</div>;
}

export type Risk = 'ok' | 'warn' | 'critical';
export const RISK_RANK: Record<Risk, number> = { critical: 0, warn: 1, ok: 2 };
export const RISK_LABEL: Record<Risk, string> = { ok: 'Im Plan', warn: 'Gefährdet', critical: 'Kritisch' };

export const RiskTag = ({ risk }: { risk: Risk }) => <StatusTag status={risk} label={RISK_LABEL[risk]} />;

/** Zeitbeschriftungen (HH:MM) für Diagramme aus Minuten-Schnappschüssen. */
export const snapshotLabels = (snaps: Snapshot[]): string[] => snaps.map((h) => fmtTime(h.t));

/** Restzeit bis zu einem Termin; negative Werte werden als überfällig ausgewiesen. */
export const fmtDue = (min: number): string => (min < 0 ? `überfällig ${fmtDuration(-min)}` : fmtDuration(min));

/** Eigenschaften für eine anklickbare Tabellenzeile (Maus und Tastatur). */
export function rowLink(onActivate: () => void, title: string) {
  return {
    className: 'clickable',
    tabIndex: 0,
    title,
    onClick: onActivate,
    onKeyDown: (e: KeyboardEvent<HTMLTableRowElement>) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        onActivate();
      }
    },
  };
}

/** Farbpunkt + Text für Kanäle und Kategorien. */
export function Dot({ color, children }: { color: string; children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
      <span className="size-2.5 shrink-0 rounded-full" style={{ background: color }} aria-hidden />
      {children}
    </span>
  );
}

/** Zeile „Beschriftung … Wert" für kompakte Detailblöcke. */
export function KeyValue({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 text-[13px]">
      <span className="truncate text-mute">{label}</span>
      <span className="tnum shrink-0 font-semibold">{children}</span>
    </div>
  );
}
