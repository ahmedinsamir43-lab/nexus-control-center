/**
 * Gemeinsame Bausteine der Analytics-Seite: Aktionen ausführen, Datengrundlage anzeigen,
 * Prioritäten kennzeichnen, Diagrammhöhe an die Panelhöhe anpassen.
 */
import { useCallback, type ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import type { Evidence, Recommendation, RecommendationAction } from '../../ai/analytics';
import { ZONE_BY_ID, ZONE_IDS } from '../../data/layout';
import type { SimState } from '../../domain/types';
import { C, PRIORITY_COLOR } from '../../lib/colors';
import { useSize } from '../../lib/useSize';
import { isActive } from '../../sim/incidents';
import { useNexus } from '../../store/useNexus';
import { Badge, cx } from '../ui';

/**
 * Schlüssel für die gedrosselte Analyse: alle 15 Simulationssekunden, sofort bei geänderten
 * Störungen (inklusive Status) oder geändertem Personalstand.
 */
export const analysisKey = (sim: SimState): string => [
  Math.floor(sim.now / 15_000),
  sim.incidents.filter(isActive).map((i) => `${i.id}:${i.status}`).join(','),
  ZONE_IDS.map((id) => sim.zones[id].staffActual).join('.'),
].join('|');

export interface ActionResult {
  ok: boolean;
  /** Kurze Rückmeldung für die Oberfläche; leer bei reinen Sprüngen in eine andere Ansicht. */
  message: string;
  /** Besetzung der beiden Bereiche nach einer Umsetzung. */
  staffing?: string;
}

/**
 * Führt eine Aktion aus einer Empfehlung oder Assistentenantwort wirklich aus:
 * Personal umsetzen im Store, Störung, Anlage oder Bereich in der passenden Ansicht öffnen.
 */
export function useRunAction(): (action: RecommendationAction) => ActionResult {
  const moveStaff = useNexus((s) => s.moveStaff);
  const selectIncident = useNexus((s) => s.selectIncident);
  const selectAsset = useNexus((s) => s.selectAsset);
  const selectZone = useNexus((s) => s.selectZone);
  const setView = useNexus((s) => s.setView);
  return useCallback((action) => {
    if (!action) return { ok: false, message: '' };
    switch (action.kind) {
      case 'moveStaff': {
        const before = useNexus.getState().sim.zones;
        const from = ZONE_BY_ID[action.from].name;
        const to = ZONE_BY_ID[action.to].name;
        if (before[action.from].staffActual <= 1) {
          return { ok: false, message: `Umsetzen nicht möglich: ${from} ist nur noch mit einer Person besetzt.` };
        }
        moveStaff(action.from, action.to);
        const after = useNexus.getState().sim.zones;
        const staffing = `${from} ${after[action.from].staffActual} von ${after[action.from].staffPlan}, ${to} ${after[action.to].staffActual} von ${after[action.to].staffPlan}`;
        return { ok: true, staffing, message: `Umgesetzt: eine Person von ${from} nach ${to}. Neue Besetzung: ${staffing}.` };
      }
      case 'openIncident':
        selectIncident(action.incidentId);
        setView('incidents');
        return { ok: true, message: '' };
      case 'openAsset':
        selectAsset(action.assetId);
        setView('twin');
        return { ok: true, message: '' };
      case 'openZone':
        selectZone(action.zone);
        setView('twin');
        return { ok: true, message: '' };
    }
  }, [moveStaff, selectIncident, selectAsset, selectZone, setView]);
}

/** Ab dieser Länge steht ein Wert unter seiner Beschriftung statt rechts daneben. */
const LONG_VALUE = 46;

/** Datengrundlage als Beschriftung/Wert-Liste. Lange Werte stehen linksbündig unter der Beschriftung. */
export function EvidenceList({ items, className }: { items: Evidence[]; className?: string }) {
  return (
    <dl className={cx('space-y-1 text-[12.5px] leading-snug', className)}>
      {items.map((e, i) => (e.value.length > LONG_VALUE ? (
        <div key={`${e.label}-${i}`}>
          <dt className="text-mute">{e.label}</dt>
          <dd className="tnum font-medium text-ink">{e.value}</dd>
        </div>
      ) : (
        <div key={`${e.label}-${i}`} className="flex items-baseline justify-between gap-3">
          <dt className="min-w-0 shrink text-mute">{e.label}</dt>
          <dd className="tnum max-w-[64%] text-right font-medium text-ink">{e.value}</dd>
        </div>
      )))}
    </dl>
  );
}

/** Aufklappbarer Block „Datengrundlage“. */
export function DataBasis({ items, defaultOpen = false, className }: { items: Evidence[]; defaultOpen?: boolean; className?: string }) {
  if (!items.length) return null;
  return (
    <details className={cx('group rounded-lg border border-line bg-bg2/60', className)} open={defaultOpen}>
      <summary className="flex cursor-pointer list-none items-center gap-1.5 px-2.5 py-1.5 text-[12.5px] font-medium text-mute hover:text-ink [&::-webkit-details-marker]:hidden">
        <ChevronRight className="size-3.5 shrink-0 transition-transform group-open:rotate-90" aria-hidden />
        Datengrundlage
        <span className="font-normal text-dim">{items.length} {items.length === 1 ? 'Wert' : 'Werte'}</span>
      </summary>
      <EvidenceList items={items} className="border-t border-line px-2.5 py-2" />
    </details>
  );
}

const PRIORITY_META: Record<Recommendation['priority'], { label: string; color: string; solid: boolean }> = {
  hoch: { label: 'Hoch', color: PRIORITY_COLOR.critical, solid: true },
  mittel: { label: 'Mittel', color: PRIORITY_COLOR.medium, solid: false },
  niedrig: { label: 'Niedrig', color: C.maint, solid: false },
};

export function RecPriority({ priority }: { priority: Recommendation['priority'] }) {
  const m = PRIORITY_META[priority];
  return <Badge color={m.color} solid={m.solid}>{m.label}</Badge>;
}

/** Füllt die verbleibende Höhe eines Flex-Panels und reicht sie an ein Diagramm weiter. */
export function Fill({ min = 120, children, className }: { min?: number; children: (height: number) => ReactNode; className?: string }) {
  const [ref, { height }] = useSize<HTMLDivElement>();
  return (
    <div ref={ref} className={cx('relative min-h-0 flex-1', className)} style={{ minHeight: min }}>
      <div className="absolute inset-0">{height > 0 && children(Math.floor(height))}</div>
    </div>
  );
}
