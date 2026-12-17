/** Formatierung im deutschen Zahlen- und Zeitformat. */
const int = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 0 });
const dec1 = new Intl.NumberFormat('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const dec2 = new Intl.NumberFormat('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export const fmtInt = (v: number) => int.format(Math.round(v));
export const fmt1 = (v: number) => dec1.format(v);
export const fmt2 = (v: number) => dec2.format(v);
/** Prozentwert, der bereits in Prozent vorliegt (97.2 → „97,2 %"). */
export const fmtPct = (v: number, digits: 0 | 1 | 2 = 1) =>
  `${digits === 0 ? fmtInt(v) : digits === 1 ? fmt1(v) : fmt2(v)} %`;
/** Anteil 0..1 als Prozent. */
export const fmtShare = (v: number, digits: 0 | 1 = 0) => fmtPct(v * 100, digits);
export const fmtSigned = (v: number, digits: 0 | 1 = 1) => `${v > 0 ? '+' : v < 0 ? '−' : '±'}${digits === 0 ? fmtInt(Math.abs(v)) : fmt1(Math.abs(v))}`;

const time = new Intl.DateTimeFormat('de-DE', { hour: '2-digit', minute: '2-digit' });
const timeSec = new Intl.DateTimeFormat('de-DE', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const date = new Intl.DateTimeFormat('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' });
const dateTime = new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

export const fmtTime = (ms: number) => time.format(ms);
export const fmtTimeSec = (ms: number) => timeSec.format(ms);
export const fmtDate = (ms: number) => date.format(ms).replace(',', '');
export const fmtDateTime = (ms: number) => dateTime.format(ms).replace(',', '');

/** Dauer in Minuten als „1 h 23 min" bzw. „23 min". */
export function fmtDuration(min: number): string {
  const m = Math.max(0, Math.round(min));
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  return m % 60 === 0 ? `${h} h` : `${h} h ${m % 60} min`;
}

/** Kompakte Zahl für Achsen: 12.350 → „12,4 Tsd." */
export function fmtCompact(v: number): string {
  if (Math.abs(v) >= 10_000) return `${fmt1(v / 1000)} Tsd.`;
  return fmtInt(v);
}

export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
