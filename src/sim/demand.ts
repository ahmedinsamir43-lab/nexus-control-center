/**
 * Nachfrageprofil und Tourenplan der Demo-Simulation.
 * Alle Zahlen sind fiktiv und so gewählt, dass sich am frühen Nachmittag
 * rund 48.000 Aufträge und 4.850 Aufträge/h ergeben.
 */
import type { FlowClass, Tour } from '../domain/types';

/** Relative Last je Stunde des Tages (1,0 = Tagesspitze). */
const PROFILE = [
  0.28, 0.22, 0.2, 0.2, 0.24, 0.4, 0.58, 0.72, 0.83, 1.0, 1.03, 1.04,
  1.0, 1.0, 1.0, 1.0, 0.97, 0.93, 0.88, 0.8, 0.7, 0.55, 0.42, 0.34,
];

/** Spitzenwerte je Flussklasse in deren eigener Einheit pro Stunde. */
export const DEMAND_PEAK: Record<FlowClass, number> = {
  online: 2520,
  store: 1845,
  returns: 485,
  inbound: 1200,
  transfer: 300,
};

/** Wareneingang läuft dem Auftragseingang voraus, Retouren kommen mit dem Paketdienst am Vormittag. */
const PHASE_H: Record<FlowClass, number> = { online: 0, store: 0.5, returns: 1.5, inbound: 2.5, transfer: 0 };

export function profileAt(hour: number): number {
  const h = ((hour % 24) + 24) % 24;
  const i = Math.floor(h);
  const f = h - i;
  return PROFILE[i] * (1 - f) + PROFILE[(i + 1) % 24] * f;
}

export const hourOf = (ms: number): number => {
  const d = new Date(ms);
  return d.getHours() + d.getMinutes() / 60 + d.getSeconds() / 3600;
};

export const minuteOfDay = (ms: number): number => {
  const d = new Date(ms);
  return d.getHours() * 60 + d.getMinutes() + d.getSeconds() / 60;
};

export const startOfDay = (ms: number): number => {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};

export const dayKeyOf = (ms: number): string => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
};

/** Planrate einer Flussklasse zur Uhrzeit `hour` (Einheiten/h). */
export function planRate(cls: FlowClass, hour: number): number {
  const p = cls === 'transfer' ? 0.55 + 0.45 * profileAt(hour) : profileAt(hour + PHASE_H[cls]);
  return DEMAND_PEAK[cls] * p;
}

/** Planmenge einer Flussklasse zwischen zwei Uhrzeiten (Stunden, darf über Mitternacht laufen). */
export function planVolume(cls: FlowClass, fromHour: number, toHour: number): number {
  let to = toHour;
  if (to < fromHour) to += 24;
  const steps = Math.max(1, Math.round((to - fromHour) * 12));
  const dt = (to - fromHour) / steps;
  let sum = 0;
  for (let i = 0; i < steps; i++) sum += planRate(cls, fromHour + (i + 0.5) * dt) * dt;
  return sum;
}

export const SHIFTS = [
  { id: 1, name: 'Frühschicht', from: 6, to: 14 },
  { id: 2, name: 'Spätschicht', from: 14, to: 22 },
  { id: 3, name: 'Nachtschicht', from: 22, to: 6 },
];

export function shiftAt(ms: number) {
  const h = new Date(ms).getHours();
  return h >= 6 && h < 14 ? SHIFTS[0] : h >= 14 && h < 22 ? SHIFTS[1] : SHIFTS[2];
}

/** Zeitpunkt des nächsten Schichtendes. */
export function shiftEnd(ms: number): number {
  const s = shiftAt(ms);
  const d = new Date(ms);
  d.setMinutes(0, 0, 0);
  d.setHours(s.to);
  if (d.getTime() <= ms) d.setDate(d.getDate() + 1);
  return d.getTime();
}

export function shiftStart(ms: number): number {
  return shiftEnd(ms) - 8 * 3600_000;
}

type TourDef = Omit<Tour, 'planned' | 'staged' | 'departed' | 'missed'>;

/** Fiktive Touren. Cut-off und Abholung als Minute des Tages. */
const TOUR_DEFS: TourDef[] = [
  { id: 'b2c-0500', name: 'Paket Nachtlauf', carrier: 'ParcelOne', channel: 'online', cutoffMin: 300, pickupMin: 330, gate: 'WA-1' },
  { id: 'b2c-1000', name: 'Paket Vormittag', carrier: 'ParcelOne', channel: 'online', cutoffMin: 600, pickupMin: 630, gate: 'WA-2' },
  { id: 'b2c-1300', name: 'Paket Mittag', carrier: 'EuroParcel', channel: 'online', cutoffMin: 780, pickupMin: 810, gate: 'WA-1' },
  { id: 'b2c-1600', name: 'Paket Express', carrier: 'ParcelOne', channel: 'online', cutoffMin: 960, pickupMin: 990, gate: 'WA-2' },
  { id: 'b2c-1900', name: 'Paket Abend', carrier: 'EuroParcel', channel: 'online', cutoffMin: 1140, pickupMin: 1170, gate: 'WA-3' },
  { id: 'b2c-2200', name: 'Paket Spätabholung', carrier: 'ParcelOne', channel: 'online', cutoffMin: 1320, pickupMin: 1350, gate: 'WA-1' },
  { id: 'b2b-0530', name: 'Filialtour Süd', carrier: 'NordLog Fleet', channel: 'store', cutoffMin: 330, pickupMin: 360, gate: 'WA-4' },
  { id: 'b2b-1100', name: 'Filialtour West', carrier: 'NordLog Fleet', channel: 'store', cutoffMin: 660, pickupMin: 690, gate: 'WA-5' },
  { id: 'b2b-1700', name: 'Filialtour Nord', carrier: 'NordLog Fleet', channel: 'store', cutoffMin: 1020, pickupMin: 1050, gate: 'WA-6' },
  { id: 'b2b-2030', name: 'Filialtour Ost', carrier: 'CityCargo', channel: 'store', cutoffMin: 1230, pickupMin: 1260, gate: 'WA-4' },
];

/** Vorlauf zwischen Auftragsfreigabe und Versandbereitschaft in Stunden. */
const LEAD_H = 0.7;

/** Touren mit Planmengen: jede Tour nimmt das Volumen seit dem vorherigen Cut-off ihres Kanals auf. */
export function buildTours(): Tour[] {
  return TOUR_DEFS.map((t) => {
    const same = TOUR_DEFS.filter((x) => x.channel === t.channel).sort((a, b) => a.cutoffMin - b.cutoffMin);
    const idx = same.findIndex((x) => x.id === t.id);
    const prev = same[(idx - 1 + same.length) % same.length];
    const planned = planVolume(t.channel, prev.cutoffMin / 60 - LEAD_H, t.cutoffMin / 60 - LEAD_H);
    return { ...t, planned: Math.round(planned), staged: 0, departed: false, missed: 0 };
  });
}

/** Minuten bis zur Tagesminute `target`, immer vorwärts gerechnet. */
export const minutesUntil = (nowMs: number, targetMin: number): number => {
  let d = targetMin - minuteOfDay(nowMs);
  if (d < 0) d += 1440;
  return d;
};

export const formatDayMinute = (min: number): string => {
  const m = ((Math.round(min) % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
};
