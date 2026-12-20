import type { FlowClass, FlowState, Priority, Status } from '../domain/types';

/** Farbtokens als Hex – für SVG-Diagramme und die 3D-Szene (CSS-Variablen gehen dort nicht). */
export const C = {
  bg: '#141415', bg2: '#0f0f10', card: '#1e1d1d', raise: '#2a2928',
  line: 'rgba(237,237,237,0.1)', grid: 'rgba(237,237,237,0.11)', axis: 'rgba(237,237,237,0.28)',
  primary: '#2389ff', cyan: '#20c8e8', ok: '#4cc38a', warn: '#e5a23d', danger: '#e5484d', maint: '#8a94a6',
  ink: '#ededed', mute: '#b4b4b8', dim: '#9a9aa0',
};

export const STATUS_COLOR: Record<Status, string> = { ok: C.ok, warn: C.warn, critical: C.danger, maintenance: C.maint };
export const PRIORITY_COLOR: Record<Priority, string> = { critical: C.danger, high: '#ff7a59', medium: C.warn, low: C.maint };

/** Kanalfarben – feste Zuordnung, wird nie nach Rang neu vergeben. */
export const CHANNEL_COLOR: Record<FlowClass, string> = {
  online: '#2389ff', store: '#e24d8b', returns: '#9887ef', transfer: '#00a888', inbound: '#7f93b3',
};

/** Farblogik des Materialflusses: grün normal, blau aktiv verfolgt, orange erhöht, rot blockiert. */
export const FLOW_COLOR: Record<FlowState, string> = { normal: C.ok, active: C.primary, high: C.warn, blocked: C.danger };
