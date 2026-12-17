import type { FlowClass, FlowState, Priority, Status } from '../domain/types';

/** Farbtokens als Hex – für SVG-Diagramme und die 3D-Szene (CSS-Variablen gehen dort nicht). */
export const C = {
  bg: '#070d18', bg2: '#0d1728', card: '#111e31', raise: '#16263e',
  line: 'rgba(126,160,214,0.16)', grid: 'rgba(126,160,214,0.13)', axis: 'rgba(126,160,214,0.34)',
  primary: '#2389ff', cyan: '#20c8e8', ok: '#17c98b', warn: '#f5a623', danger: '#f04452', maint: '#6f8fc4',
  ink: '#f3f6fc', mute: '#91a0b7', dim: '#5f6f89',
};

export const STATUS_COLOR: Record<Status, string> = { ok: C.ok, warn: C.warn, critical: C.danger, maintenance: C.maint };
export const PRIORITY_COLOR: Record<Priority, string> = { critical: C.danger, high: '#ff7a59', medium: C.warn, low: C.maint };

/** Kanalfarben – feste Zuordnung, wird nie nach Rang neu vergeben. */
export const CHANNEL_COLOR: Record<FlowClass, string> = {
  online: '#2389ff', store: '#e24d8b', returns: '#9887ef', transfer: '#00a888', inbound: '#7f93b3',
};

/** Farblogik des Materialflusses: grün normal, blau aktiv verfolgt, orange erhöht, rot blockiert. */
export const FLOW_COLOR: Record<FlowState, string> = { normal: C.ok, active: C.primary, high: C.warn, blocked: C.danger };
