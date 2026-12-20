/**
 * Zentraler Store: Simulationszustand + UI-Zustand (Navigation, 3D-Auswahl, Materialfluss).
 * Geschäftslogik liegt in sim/ und domain/ – der Store ruft sie nur auf.
 */
import { create } from 'zustand';
import { ASSET_BY_ID, EQUIPMENT_BY_ID } from '../data/layout';
import { advance, buildScenario, createInitialState, crossedShiftEnd, moveStaff as moveStaffFn, mutate, simulatePastShifts, type Scenario } from '../sim/engine';
import { demoStartTime, shiftEnd } from '../sim/demand';
import { shiftReport, type ShiftReport } from '../ai/analytics';
import { acknowledge, escalate, resolve } from '../sim/incidents';
import { liveZoneViews, type ZoneView } from '../domain/selectors';
import type { QcRecord } from '../domain/returnsQc';
import type { FlowClass, Selection, SimState, Snapshot, TimeMode, ZoneId } from '../domain/types';

export type View =
  | 'overview' | 'twin' | 'flow' | 'orders' | 'automation' | 'shipping' | 'returns' | 'incidents' | 'workforce' | 'reports' | 'analytics';

/** Hash je Ansicht (nur einfache #namen sind beim Einbetten erlaubt). */
export const VIEW_HASH: Record<View, string> = {
  overview: 'uebersicht', twin: 'lager-3d', flow: 'materialfluss', orders: 'auftraege', automation: 'automation',
  shipping: 'versand', returns: 'retouren', incidents: 'stoerungen', workforce: 'schicht', reports: 'schichtbericht', analytics: 'analytics',
};
const viewFromHash = (): View => {
  const h = typeof location !== 'undefined' ? location.hash.replace('#', '') : '';
  return (Object.keys(VIEW_HASH) as View[]).find((v) => VIEW_HASH[v] === h) ?? 'overview';
};

/** Berichte der letzten sieben Tage (zwei Schichten je Tag). */
const REPORT_ARCHIVE_MAX = 14;
/** So viele Nachprüfungen des Leitstands bleiben im Prüfprotokoll. */
const QC_MANUAL_MAX = 20;

export type CameraCmd = { type: 'reset' | 'zoomIn' | 'zoomOut' | 'focus'; nonce: number };
export type Speed = 1 | 10 | 60;

export interface FlowUi {
  filters: Record<FlowClass, boolean>;
  timeMode: TimeMode;
  /** Position im Zeitfenster, 0..1. */
  cursor: number;
  playing: boolean;
  trace: { from: string; to: string } | null;
}

interface NexusStore {
  sim: SimState;
  running: boolean;
  speed: Speed;
  view: View;
  selection: Selection;
  /** Nahansicht nach Doppelklick. */
  closeUp: boolean;
  camera: CameraCmd;
  viewMode: '3d' | '2d';
  autoRotate: boolean;
  showLabels: boolean;
  showFlow: boolean;
  flow: FlowUi;
  selectedIncident: string | null;
  scenario: Scenario | null;
  /** Archiv der automatisch zum Schichtende erstellten Berichte, neueste zuerst. */
  reports: ShiftReport[];
  /** Hinweis auf einen soeben automatisch erstellten Bericht. */
  reportNotice: { id: string; title: string; at: number } | null;
  /** Gewählter Bericht auf der Berichtsseite: ID eines archivierten Berichts oder 'live'. */
  selectedReport: string;
  /** Aktueller Schritt des Rundgangs (0-basiert) oder null, wenn er nicht läuft. */
  tour: number | null;
  /** Reiter der Retourenseite. */
  returnsTab: 'overview' | 'qc';
  /** Vom Leitstand abgeschlossene Nachprüfungen von Retouren, neueste zuerst. */
  qcManual: QcRecord[];

  tick: (realSeconds: number) => void;
  setRunning: (v: boolean) => void;
  /** Archiv beim Start mit den beiden vorangegangenen Schichten füllen (einmalig). */
  initReports: () => void;
  selectReport: (id: string) => void;
  setTour: (step: number | null) => void;
  setReturnsTab: (tab: 'overview' | 'qc') => void;
  /** Nachprüfung ins Prüfprotokoll übernehmen. */
  completeQc: (record: QcRecord) => void;
  dismissReportNotice: () => void;
  setSpeed: (v: Speed) => void;
  setView: (v: View) => void;
  select: (sel: Selection, closeUp?: boolean) => void;
  selectZone: (zone: ZoneId, closeUp?: boolean) => void;
  /** Anlage oder Komponente anhand ihrer ID auswählen. */
  selectAsset: (assetId: string) => void;
  goUp: () => void;
  cameraCmd: (type: CameraCmd['type']) => void;
  setViewMode: (m: '3d' | '2d') => void;
  toggle: (key: 'autoRotate' | 'showLabels' | 'showFlow') => void;
  setFlow: (patch: Partial<FlowUi>) => void;
  toggleFilter: (cls: FlowClass) => void;
  /** Störung auswählen; die 3D-Ansicht fährt zur betroffenen Anlage. */
  selectIncident: (id: string | null) => void;
  acknowledgeIncident: (id: string) => void;
  escalateIncident: (id: string) => void;
  resolveIncident: (id: string) => void;
  moveStaff: (from: ZoneId, to: ZoneId) => void;
  ensureScenario: () => Scenario;
}

export const useNexus = create<NexusStore>((set, get) => ({
  sim: createInitialState(demoStartTime(Date.now())),
  running: true,
  speed: 1,
  view: viewFromHash(),
  selection: { level: 'site' },
  closeUp: false,
  camera: { type: 'reset', nonce: 0 },
  viewMode: '3d',
  autoRotate: false,
  showLabels: true,
  showFlow: true,
  flow: {
    filters: { inbound: true, online: true, store: true, returns: true, transfer: true },
    timeMode: 'live', cursor: 1, playing: false, trace: null,
  },
  selectedIncident: null,
  scenario: null,
  reports: [],
  reportNotice: null,
  selectedReport: 'live',
  tour: null,
  returnsTab: 'overview',
  qcManual: [],

  tick: (realSeconds) => {
    const { running, speed, sim } = get();
    if (!running) return;
    const next = advance(sim, realSeconds * speed);
    // Schichtende (14:00 und 22:00 Uhr): Bericht der abgeschlossenen Schicht automatisch erstellen und archivieren.
    const end = shiftEnd(sim.now);
    if (crossedShiftEnd(sim.now, next.now)) {
      const rep = shiftReport(next, { endedAt: end });
      set((st) => ({
        sim: next,
        reports: [rep, ...st.reports.filter((r) => r.id !== rep.id)].slice(0, REPORT_ARCHIVE_MAX),
        reportNotice: { id: rep.id, title: `${rep.title} · ${rep.subtitle}`, at: next.now },
      }));
      return;
    }
    set({ sim: next });
  },
  initReports: () => {
    if (get().reports.length) return;
    const past: ShiftReport[] = [];
    simulatePastShifts(get().sim.now, (s, endedAt) => past.unshift(shiftReport(s, { endedAt })));
    set((st) => ({ reports: [...st.reports, ...past.filter((p) => !st.reports.some((r) => r.id === p.id))].slice(0, REPORT_ARCHIVE_MAX) }));
  },
  selectReport: (selectedReport) => set({ selectedReport }),
  setTour: (tour) => set({ tour }),
  setReturnsTab: (returnsTab) => set({ returnsTab }),
  completeQc: (record) => set((st) => ({ qcManual: [record, ...st.qcManual.filter((r) => r.id !== record.id)].slice(0, QC_MANUAL_MAX) })),
  dismissReportNotice: () => set({ reportNotice: null }),
  setRunning: (running) => set({ running }),
  setSpeed: (speed) => set({ speed }),
  setView: (view) => {
    set({ view });
    if (typeof location !== 'undefined' && location.hash !== `#${VIEW_HASH[view]}`) {
      try { history.replaceState(null, '', `#${VIEW_HASH[view]}`); } catch { /* im Sandbox-Frame nicht erlaubt */ }
    }
  },
  select: (selection, closeUp = false) =>
    set((st) => ({ selection, closeUp, camera: { type: 'focus', nonce: st.camera.nonce + 1 } })),
  selectZone: (zone, closeUp = false) => get().select({ level: 'zone', zone }, closeUp),
  selectAsset: (assetId) => {
    const ref = ASSET_BY_ID[assetId];
    if (!ref) return;
    get().select(
      ref.component
        ? { level: 'component', zone: ref.zone, equipment: ref.equipment.id, component: ref.component.id }
        : { level: 'equipment', zone: ref.zone, equipment: ref.equipment.id },
    );
  },
  goUp: () => {
    const sel = get().selection;
    if (sel.level === 'component') get().select({ level: 'equipment', zone: sel.zone, equipment: sel.equipment });
    else if (sel.level === 'equipment') get().select({ level: 'zone', zone: sel.zone });
    else if (sel.level === 'zone') get().select({ level: 'site' });
  },
  cameraCmd: (type) => set((st) => ({ camera: { type, nonce: st.camera.nonce + 1 } })),
  setViewMode: (viewMode) => set((st) => ({ viewMode, camera: { type: 'focus', nonce: st.camera.nonce + 1 } })),
  toggle: (key) => set((st) => ({ [key]: !st[key] }) as Pick<NexusStore, typeof key>),
  setFlow: (patch) => set((st) => ({ flow: { ...st.flow, ...patch } })),
  toggleFilter: (cls) => set((st) => ({ flow: { ...st.flow, filters: { ...st.flow.filters, [cls]: !st.flow.filters[cls] } } })),
  selectIncident: (id) => {
    set({ selectedIncident: id });
    const inc = id ? get().sim.incidents.find((i) => i.id === id) : undefined;
    if (inc) get().selectAsset(inc.assetId);
  },
  acknowledgeIncident: (id) => set((st) => ({ sim: mutate(st.sim, (s) => acknowledge(s, id)) })),
  escalateIncident: (id) => set((st) => ({ sim: mutate(st.sim, (s) => escalate(s, id)) })),
  resolveIncident: (id) => set((st) => ({ sim: mutate(st.sim, (s) => resolve(s, id)) })),
  moveStaff: (from, to) => set((st) => ({ sim: mutate(st.sim, (s) => { moveStaffFn(s, from, to); }) })),
  ensureScenario: () => {
    let sc = get().scenario;
    if (!sc) {
      sc = buildScenario(get().sim.now);
      set({ scenario: sc });
    }
    return sc;
  },
}));

if (typeof window !== 'undefined') {
  window.addEventListener('hashchange', () => {
    const v = viewFromHash();
    if (v !== useNexus.getState().view) useNexus.setState({ view: v });
  });
}

/* ---------------------------------------------------------------- */
/* Zeitfenster der Materialflussansicht                               */
/* ---------------------------------------------------------------- */

const WINDOW_MIN: Record<Exclude<TimeMode, 'live' | 'sim'>, number> = { '15m': 15, '1h': 60, shift: 480 };

/** Schnappschüsse des gewählten Zeitfensters (leer im Live-Modus). */
export function windowSnapshots(sim: SimState, mode: TimeMode, scenario: Scenario | null): Snapshot[] {
  if (mode === 'live') return [];
  if (mode === 'sim') return scenario?.snapshots ?? [];
  return sim.history.slice(-WINDOW_MIN[mode]);
}

export interface FlowFrame {
  live: boolean;
  t: number;
  zones: Record<ZoneId, ZoneView>;
  snapshot: Snapshot | null;
}

/** Der Zustand, den die 3D-Materialflussansicht gerade zeigt – live oder aus dem Replay. */
export function currentFlowFrame(st: Pick<NexusStore, 'sim' | 'flow' | 'scenario'>): FlowFrame {
  const snaps = windowSnapshots(st.sim, st.flow.timeMode, st.scenario);
  if (!snaps.length) return { live: true, t: st.sim.now, zones: liveZoneViews(st.sim), snapshot: null };
  const snap = snaps[Math.round(st.flow.cursor * (snaps.length - 1))];
  return { live: false, t: snap.t, zones: snap.zones, snapshot: snap };
}

export const selectedZone = (sel: Selection): ZoneId | null => (sel.level === 'site' ? null : sel.zone);
export const selectedEquipment = (sel: Selection) =>
  sel.level === 'equipment' || sel.level === 'component' ? EQUIPMENT_BY_ID[sel.equipment] : null;

// Nur in der Entwicklung: Store für automatisierte Browsertests erreichbar machen.
if (import.meta.env.DEV && typeof window !== 'undefined') (window as unknown as { __nexus: typeof useNexus }).__nexus = useNexus;
