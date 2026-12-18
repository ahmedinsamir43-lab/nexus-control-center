/**
 * Nachfrageprofil, Schichtmodell und Tourenplan der Demo-Simulation.
 * Der Standort arbeitet im Zweischichtbetrieb: Frühschicht 06–14 Uhr, Spätschicht 14–22 Uhr,
 * nachts ruht der Betrieb. Online-Bestellungen gehen rund um die Uhr ein und werden morgens
 * abgearbeitet. Alle Zahlen sind fiktiv.
 */
import type { FlowClass, Tour } from '../domain/types';

/** Betriebsprofil: relative Bearbeitungslast je Stunde (1,0 = Tagesspitze); 22–6 Uhr Betriebsruhe. */
const PROFILE = [
  0, 0, 0, 0, 0, 0, 0.9, 0.97, 1.0, 1.03, 1.04, 1.04,
  1.0, 1.0, 1.0, 1.0, 0.97, 0.94, 0.9, 0.84, 0.76, 0.62, 0, 0,
];

/** Eingang der Online-Bestellungen je Stunde (rund um die Uhr, 1,0 = Spitze). */
const INTAKE = [
  0.28, 0.22, 0.2, 0.2, 0.24, 0.4, 0.58, 0.72, 0.83, 1.0, 1.03, 1.04,
  1.0, 1.0, 1.0, 1.0, 0.97, 0.93, 0.88, 0.8, 0.7, 0.55, 0.42, 0.34,
];

/* ---------- Schichtmodell ---------- */

export const OPEN_HOUR = 6;
export const CLOSE_HOUR = 22;

export const SHIFTS = [
  { id: 1, name: 'Frühschicht', from: 6, to: 14 },
  { id: 2, name: 'Spätschicht', from: 14, to: 22 },
];
/** Zwischen Spätschicht und Frühschicht ruht der Betrieb. */
export const REST = { id: 0, name: 'Betriebsruhe', from: 22, to: 6 };
export type ShiftDef = { id: number; name: string; from: number; to: number };

/** true zwischen 06:00 und 22:00 Uhr – nur dann wird gearbeitet. */
export const isOperatingHour = (hour: number): boolean => {
  const h = ((hour % 24) + 24) % 24;
  return h >= OPEN_HOUR && h < CLOSE_HOUR;
};
export const isOperating = (ms: number): boolean => isOperatingHour(new Date(ms).getHours());

/**
 * Startzeit der Demo: Fällt die echte Uhrzeit in die Betriebsruhe (22–6 Uhr), beginnt die Demo
 * acht Stunden früher in der Spätschicht – sonst stünde der Betrieb beim Öffnen still.
 */
export const demoStartTime = (wallMs: number): number => (isOperating(wallMs) ? wallMs : wallMs - 8 * 3600_000);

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

const interp = (table: number[], hour: number): number => {
  const h = ((hour % 24) + 24) % 24;
  const i = Math.floor(h);
  const f = h - i;
  return table[i] * (1 - f) + table[(i + 1) % 24] * f;
};

/** Bearbeitungslast zur Uhrzeit; außerhalb der Betriebszeit 0. */
export function profileAt(hour: number): number {
  return isOperatingHour(hour) ? interp(PROFILE, hour) : 0;
}

const sumOf = (f: (h: number) => number) => Array.from({ length: 24 * 12 }, (_, i) => f((i + 0.5) / 12)).reduce((a, b) => a + b, 0) / 12;
/** Skaliert den Bestelleingang so, dass er über den Tag der geplanten Bearbeitung entspricht. */
const INTAKE_SCALE = sumOf(profileAt) / sumOf((h) => interp(INTAKE, h));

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

/** Geplante Bearbeitungsrate einer Flussklasse zur Uhrzeit `hour` (Einheiten/h); in der Betriebsruhe 0. */
export function planRate(cls: FlowClass, hour: number): number {
  if (!isOperatingHour(hour)) return 0;
  const p = cls === 'transfer' ? 0.55 + 0.45 * profileAt(hour) : profileAt(hour + PHASE_H[cls]);
  return DEMAND_PEAK[cls] * p;
}

/** Eingang neuer Online-Bestellungen (rund um die Uhr, Aufträge/h). */
export function intakeRate(hour: number): number {
  return DEMAND_PEAK.online * interp(INTAKE, hour) * INTAKE_SCALE;
}

/** Eingangsmenge der Online-Bestellungen zwischen zwei Uhrzeiten (Stunden, darf über Mitternacht laufen). */
export function intakeVolume(fromHour: number, toHour: number): number {
  let to = toHour;
  if (to < fromHour) to += 24;
  const steps = Math.max(1, Math.round((to - fromHour) * 12));
  const dt = (to - fromHour) / steps;
  let sum = 0;
  for (let i = 0; i < steps; i++) sum += intakeRate(fromHour + (i + 0.5) * dt) * dt;
  return sum;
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

/** Schicht zum Zeitpunkt – oder die Betriebsruhe (id 0) zwischen 22 und 6 Uhr. */
export function shiftAt(ms: number): ShiftDef {
  const h = new Date(ms).getHours();
  return h >= 6 && h < 14 ? SHIFTS[0] : h >= 14 && h < 22 ? SHIFTS[1] : REST;
}

/** Ende des laufenden Abschnitts (Schicht oder Betriebsruhe; jeder dauert acht Stunden). */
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

/** Ende der nächsten Arbeitsschicht – zu diesem Zeitpunkt entsteht der nächste Schichtbericht. */
export function nextShiftEnd(ms: number): number {
  return shiftAt(ms).id === 0 ? shiftEnd(ms) + 8 * 3600_000 : shiftEnd(ms);
}

/** Die letzten `n` abgeschlossenen Arbeitsschichten vor dem laufenden Abschnitt, neueste zuerst. */
export function previousShifts(ms: number, n: number): { shift: ShiftDef; from: number; to: number }[] {
  const out: { shift: ShiftDef; from: number; to: number }[] = [];
  let to = shiftStart(ms);
  while (out.length < n) {
    const from = to - 8 * 3600_000;
    const shift = shiftAt(from);
    if (shift.id !== 0) out.push({ shift, from, to });
    to = from;
  }
  return out;
}

type TourDef = Omit<Tour, 'planned' | 'staged' | 'departed' | 'missed'>;

/** Fiktive Touren. Cut-off und Abholung als Minute des Tages. */
const TOUR_DEFS: TourDef[] = [
  { id: 'b2c-0800', name: 'Paket Frühlauf', carrier: 'ParcelOne', channel: 'online', cutoffMin: 480, pickupMin: 510, gate: 'WA-1' },
  { id: 'b2c-1000', name: 'Paket Vormittag', carrier: 'ParcelOne', channel: 'online', cutoffMin: 600, pickupMin: 630, gate: 'WA-2' },
  { id: 'b2c-1300', name: 'Paket Mittag', carrier: 'EuroParcel', channel: 'online', cutoffMin: 780, pickupMin: 810, gate: 'WA-1' },
  { id: 'b2c-1600', name: 'Paket Express', carrier: 'ParcelOne', channel: 'online', cutoffMin: 960, pickupMin: 990, gate: 'WA-2' },
  { id: 'b2c-1900', name: 'Paket Abend', carrier: 'EuroParcel', channel: 'online', cutoffMin: 1140, pickupMin: 1170, gate: 'WA-3' },
  { id: 'b2c-2130', name: 'Paket Spätabholung', carrier: 'ParcelOne', channel: 'online', cutoffMin: 1290, pickupMin: 1320, gate: 'WA-1' },
  { id: 'b2b-0800', name: 'Filialtour Süd', carrier: 'NordLog Fleet', channel: 'store', cutoffMin: 480, pickupMin: 510, gate: 'WA-4' },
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
