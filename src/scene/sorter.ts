/**
 * Maße und Wege des Versandsorters (Liniensorter).
 *
 * Prinzip: Pakete kommen vom Abförderer der Verpackung, fahren über ein Steigband auf die
 * Sorterebene, werden gescannt und laufen hintereinander die gerade Linie entlang. An ihrer
 * Endstelle werden sie seitlich ausgeschleust und rutschen über ein Schrägband nach unten:
 * entweder direkt auf ein Teleskopband ins Tor oder in einen Rollbehälter. Filialware läuft
 * bis zum Linienende und von dort zur Filialbereitstellung; nicht lesbare Pakete gehen kurz
 * vorher zur Klärstelle. Es gibt keinen Umlauf.
 */
import type { Vec3 } from '../domain/types';

export const SORTER = {
  /** x-Position der Sorterlinie; sie läuft in +z. */
  x: 42,
  zStart: -5,
  zEnd: 12.5,
  /** Höhe der Bandoberfläche auf der Sorterebene und am Boden. */
  y: 3,
  floorY: 1,
  /** Zuführung: eben ab `infeedX`, Steigband von `rampX0` bis `rampX1`. */
  infeedX: 33.4,
  rampX0: 35,
  rampX1: 40.4,
  scannerZ: -3.6,
  /** Schrägbänder nach Osten: Kopf an der Linie, Fuß vor den Endstellen. */
  chuteX0: 42.9,
  chuteX1: 52.4,
  /** z-Positionen der Endstellen; `direct` führt per Teleskopband direkt in ein Tor. */
  chutes: [
    { z: -2, direct: true }, { z: 0, direct: false }, { z: 2, direct: false }, { z: 4, direct: true },
    { z: 6, direct: false }, { z: 8, direct: false }, { z: 10, direct: true },
  ],
  /** Rollbehälter der Endstellen ohne Direktverladung. */
  cageX: 54.7,
  /** Ende des Teleskopbands im Tor. */
  gateX: 59.4,
  /** Klärstelle: Rutsche nach Westen kurz vor dem Linienende. */
  clearZ: 11.3,
  clearX: 38.9,
  /** Filialband: fällt vom Linienende bis `storeZ1` auf Bodenhöhe und endet bei `storeZ2`. */
  storeZ1: 18,
  storeZ2: 19.8,
} as const;

export type SorterDest = { kind: 'chute'; index: number } | { kind: 'store' } | { kind: 'clear' };

/** Weg eines Pakets als Linienzug auf der Bandoberfläche. */
export function sorterRoute(dest: SorterDest): Vec3[] {
  const S = SORTER;
  const head: Vec3[] = [
    [S.infeedX, S.floorY, S.zStart], [S.rampX0, S.floorY, S.zStart], [S.rampX1, S.y, S.zStart], [S.x, S.y, S.zStart],
  ];
  if (dest.kind === 'store') return [...head, [S.x, S.y, S.zEnd], [S.x, S.floorY, S.storeZ1], [S.x, S.floorY, S.storeZ2]];
  if (dest.kind === 'clear') return [...head, [S.x, S.y, S.clearZ], [S.x - 0.9, S.y, S.clearZ], [S.clearX, S.floorY, S.clearZ], [S.clearX - 0.7, S.floorY, S.clearZ]];
  const c = S.chutes[dest.index];
  return [...head, [S.x, S.y, c.z], [S.chuteX0, S.y, c.z], [S.chuteX1, S.floorY, c.z], [c.direct ? S.gateX : S.cageX - 0.9, S.floorY, c.z]];
}

/** Länge des längsten Wegs – Takt für die Paketabstände. */
export const SORTER_MAX_ROUTE = Math.max(
  ...[...SORTER.chutes.map((_, index) => ({ kind: 'chute', index }) as SorterDest), { kind: 'store' } as SorterDest, { kind: 'clear' } as SorterDest]
    .map((d) => {
      const r = sorterRoute(d);
      return r.slice(1).reduce((a, p, i) => a + Math.hypot(p[0] - r[i][0], p[1] - r[i][1], p[2] - r[i][2]), 0);
    }),
);
