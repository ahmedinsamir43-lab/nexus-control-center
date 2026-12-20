/**
 * Prozedurale Geometrie des Lagers.
 * Jede Anlage wird aus einfachen Quadern zusammengesetzt, die pro Anlage in EINEM
 * InstancedMesh landen – so bleibt die Szene auch mit mehreren tausend Teilen flüssig.
 */
import { AS_PORTS } from '../data/layout';
import { EDGE_LIST, NODE_BY_ID } from '../data/flows';
import type { EquipmentDef, Vec3 } from '../domain/types';
import { SORTER } from './sorter';

export interface BoxItem {
  p: Vec3;
  s: Vec3;
  c: string;
  /** Drehung um die Hochachse (rad). */
  ry?: number;
  /** Neigung um die x- bzw. z-Achse (rad), für Schrägbänder. */
  rx?: number;
  rz?: number;
}

/** Farbpalette der Szene – kühl und zurückhaltend, Statusfarben bleiben den Overlays vorbehalten. */
export const SC = {
  ground: '#07101d',
  road: '#101c2e',
  mark: '#2a3d5c',
  floor: '#0e1a2d',
  floorLine: '#1d3050',
  steelDark: '#22324a',
  steel: '#33496a',
  steelLight: '#5a7aa6',
  belt: '#131d2d',
  rack: '#2c64b4',
  beam: '#4f6f9c',
  bin: ['#3f5878', '#4a6690', '#35506f', '#5879a6', '#2f4866'],
  tote: ['#2b6cb0', '#3b82c4', '#1f5a99'],
  carton: ['#a58a63', '#8f7650', '#b79b72', '#7d6845'],
  garment: ['#c9d4e6', '#7f93b3', '#4f6c99', '#b7a6e6', '#d9b9c9', '#8fb7c9'],
  robotBody: '#d5deea',
  trailer: '#cfd8e6',
  cab: '#2389ff',
  machine: '#2a3d59',
  glow: '#20c8e8',
  glowBlue: '#2389ff',
  tree: ['#1c5a44', '#236b50', '#184d3b'],
  trunk: '#3a2f2a',
};

const b = (x: number, y: number, z: number, sx: number, sy: number, sz: number, c: string): BoxItem => ({ p: [x, y, z], s: [sx, sy, sz], c });

/** Deterministischer Zufall für wiederholbare Details. */
export function prng(seed: number) {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const seedOf = (id: string) => [...id].reduce((a, ch) => (a * 31 + ch.charCodeAt(0)) | 0, 7);
const pick = <T,>(arr: T[], r: () => number): T => arr[Math.floor(r() * arr.length)];

/** Achsparallele Förderstrecke von a nach b (x, z). */
export function conveyorLine(out: BoxItem[], a: [number, number], c: [number, number], opts: { w?: number; legs?: boolean; y?: number } = {}): void {
  const w = opts.w ?? 1.1;
  const y = opts.y ?? 0.78;
  const dx = c[0] - a[0];
  const dz = c[1] - a[1];
  const len = Math.hypot(dx, dz);
  if (len < 0.05) return;
  const alongX = Math.abs(dx) >= Math.abs(dz);
  const cx = (a[0] + c[0]) / 2;
  const cz = (a[1] + c[1]) / 2;
  const L = len + w * 0.5;
  out.push(b(cx, y, cz, alongX ? L : w, 0.2, alongX ? w : L, SC.steel));
  out.push(b(cx, y + 0.12, cz, alongX ? L : w * 0.78, 0.05, alongX ? w * 0.78 : L, SC.belt));
  if (opts.legs !== false) {
    const n = Math.max(2, Math.round(len / 3.2));
    for (let i = 0; i < n; i++) {
      const t = n === 1 ? 0.5 : i / (n - 1);
      out.push(b(a[0] + dx * t, y / 2 - 0.05, a[1] + dz * t, alongX ? 0.12 : w * 0.8, y - 0.1, alongX ? w * 0.8 : 0.12, SC.steelDark));
    }
  }
}

/**
 * Schrägband zwischen zwei Punkten (Bandoberfläche), entlang x oder entlang z.
 * `rails` setzt Seitenwangen, `legs` Stützen bis zum Boden.
 */
export function inclineLine(out: BoxItem[], a: Vec3, c: Vec3, opts: { w?: number; rails?: boolean; legs?: number } = {}): void {
  const w = opts.w ?? 1.1;
  const alongX = Math.abs(c[0] - a[0]) >= Math.abs(c[2] - a[2]);
  const run = alongX ? c[0] - a[0] : c[2] - a[2];
  const rise = c[1] - a[1];
  const len = Math.hypot(run, rise);
  if (len < 0.05) return;
  const ang = Math.atan(rise / run);
  // Normale der Bandfläche (zeigt nach oben) in der Ebene aus Laufrichtung und Hochachse.
  const nu = -Math.sin(ang);
  const ny = Math.cos(ang);
  const mid: Vec3 = [(a[0] + c[0]) / 2, (a[1] + c[1]) / 2, (a[2] + c[2]) / 2];
  const at = (off: number, side = 0): Vec3 => (alongX
    ? [mid[0] + nu * off, mid[1] + ny * off, mid[2] + side]
    : [mid[0] + side, mid[1] + ny * off, mid[2] + nu * off]);
  const rot = alongX ? { rz: ang } : { rx: -ang };
  const size = (thick: number, width: number): Vec3 => (alongX ? [len, thick, width] : [width, thick, len]);
  out.push({ p: at(-0.13), s: size(0.2, w), c: SC.steel, ...rot });
  out.push({ p: at(-0.02), s: size(0.05, w * 0.8), c: SC.belt, ...rot });
  if (opts.rails !== false) {
    for (const side of [-1, 1]) out.push({ p: at(0.1, (side * w) / 2), s: size(0.34, 0.07), c: SC.steelLight, ...rot });
  }
  const legs = opts.legs ?? 2;
  for (let i = 0; i < legs; i++) {
    const t = (i + 1) / (legs + 1);
    const x = a[0] + (c[0] - a[0]) * t;
    const y = a[1] + (c[1] - a[1]) * t - 0.25;
    const z = a[2] + (c[2] - a[2]) * t;
    if (y < 0.3) continue;
    out.push(b(x, y / 2, z, alongX ? 0.14 : w * 0.8, y, alongX ? w * 0.8 : 0.14, SC.steelDark));
  }
}

/** Gemeinsame Maße der vier Packlinien und des Kartonaufrichters. */
const PACK_LINE = {
  /** Packplätze entlang der Linie (x). */
  desks: [15, 18, 21, 24, 27],
  /** Etikettierer. */
  labelX: 29.5,
  /** Westkante des Abförderers – hier mündet das Paketband. */
  outX: 31.9,
  /** Verteilband für Leerkartons am Kartonaufrichter. */
  cartonX: 11.9,
  cartonY: 1.7,
};

/** Behälter hinter den Prüfplätzen: Farbe der Einstufung (A-Ware, B-Ware, Sperrlager) und Füllhöhe. */
const QC_BINS: [string, number][] = [['#9887ef', 0.3], ['#20c8e8', 0.14], ['#5f6f89', 0.1]];

/** Arbeitsplatz mit Tisch, Ware und Bildschirm. Das Modell zeigt bewusst keine menschlichen Figuren. */
function workstation(out: BoxItem[], glow: BoxItem[], x: number, z: number, faceZ: number, r: () => number): void {
  out.push(b(x, 0.45, z, 1.4, 0.9, 0.8, SC.machine));
  out.push(b(x, 0.93, z, 1.5, 0.06, 0.9, SC.steelLight));
  out.push(b(x + 0.35, 1.12, z, 0.5, 0.32, 0.4, pick(SC.carton, r)));
  glow.push(b(x - 0.4, 1.35, z - faceZ * 0.3, 0.5, 0.36, 0.05, SC.glow));
  out.push(b(x - 0.4, 1.1, z - faceZ * 0.3, 0.06, 0.3, 0.06, SC.steelDark));
}

function rackRows(out: BoxItem[], e: EquipmentDef, r: () => number): void {
  const [cx, , cz] = e.pos;
  const [sx, sy, sz] = e.size;
  const alongZ = sz >= sx;
  const long = alongZ ? sz : sx;
  const short = alongZ ? sx : sz;
  const tall = sy >= 6;
  const depth = tall ? 2.3 : 0.9;
  const pitch = tall ? 4.4 : 1.75;
  const bay = tall ? 2.5 : 1.25;
  const levelH = tall ? 2 : 0.95;
  const rows = Math.max(1, Math.floor((short + (pitch - depth)) / pitch));
  const levels = Math.max(2, Math.floor(sy / levelH));
  const bays = Math.floor(long / bay);
  const loadColors = tall ? SC.carton : [...SC.bin, ...SC.tote, ...SC.carton];
  for (let i = 0; i < rows; i++) {
    const off = (i - (rows - 1) / 2) * pitch;
    const rx = alongZ ? cx + off : cx;
    const rz = alongZ ? cz : cz + off;
    // Ständer
    for (let k = 0; k <= bays; k += tall ? 1 : 2) {
      const t = -long / 2 + (k * long) / bays;
      out.push(b(alongZ ? rx : cx + t, sy / 2, alongZ ? cz + t : rz, alongZ ? depth : 0.1, sy, alongZ ? 0.1 : depth, SC.rack));
    }
    for (let l = 0; l < levels; l++) {
      const y = 0.15 + l * levelH;
      out.push(b(rx, y, rz, alongZ ? depth : long, 0.08, alongZ ? long : depth, SC.beam));
      for (let k = 0; k < bays; k++) {
        if (r() < (tall ? 0.16 : 0.1)) continue;
        const t = -long / 2 + (k + 0.5) * bay;
        const h = levelH * (0.45 + r() * 0.38);
        const w = bay * (0.72 + r() * 0.16);
        out.push(b(alongZ ? rx : cx + t, y + 0.04 + h / 2, alongZ ? cz + t : rz, alongZ ? depth * 0.86 : w, h, alongZ ? w : depth * 0.86, pick(loadColors, r)));
      }
    }
  }
}

export interface EquipmentGeometry {
  boxes: BoxItem[];
  /** Selbstleuchtende Teile (Bildschirme, Lichtleisten). */
  glow: BoxItem[];
}

/** Statische Geometrie einer Anlage. Bewegte Teile (Roboter, RBG, Stapler …) kommen aus Animated.tsx. */
export function buildEquipment(e: EquipmentDef): EquipmentGeometry {
  const boxes: BoxItem[] = [];
  const glow: BoxItem[] = [];
  const r = prng(seedOf(e.id));
  const [cx, cy, cz] = e.pos;
  const [sx, sy, sz] = e.size;
  const alongX = sx >= sz;

  switch (e.kind) {
    case 'conveyor': {
      if (e.id === 'we-tele') {
        for (const c of e.components) void c;
        const gates = [1, 9, 17, 25];
        for (const z of gates) conveyorLine(boxes, [-57.4, z], [-50.4, z], { w: 1.2 });
      } else if (alongX) conveyorLine(boxes, [cx - sx / 2, cz], [cx + sx / 2, cz], { w: Math.min(1.3, sz) });
      else conveyorLine(boxes, [cx, cz - sz / 2], [cx, cz + sz / 2], { w: Math.min(1.3, sx) });
      if (e.id === 'akl-pre') conveyorLine(boxes, [cx - sx / 2, cz + 1.2], [cx + sx / 2, cz + 1.2], { w: 0.9 });
      break;
    }
    case 'scanner': {
      conveyorLine(boxes, [cx - sx / 2, cz], [cx + sx / 2, cz], { w: 1.2 });
      for (const dx of [-0.7, 0.7]) {
        boxes.push(b(cx + dx, 1.4, cz - 1.05, 0.22, 2.8, 0.22, SC.steelLight), b(cx + dx, 1.4, cz + 1.05, 0.22, 2.8, 0.22, SC.steelLight));
        boxes.push(b(cx + dx, 2.8, cz, 0.3, 0.26, 2.4, SC.machine));
        glow.push(b(cx + dx, 2.62, cz, 0.08, 0.06, 1.9, SC.glow));
      }
      boxes.push(b(cx, 0.9, cz + 2.1, 1.1, 1.8, 0.7, SC.machine));
      glow.push(b(cx, 1.5, cz + 2.47, 0.6, 0.4, 0.04, SC.glow));
      break;
    }
    case 'dock': {
      const gatesAlongX = e.id === 'rt-recv';
      for (const c of e.components.filter((x) => x.kind === 'gate')) {
        const [gx, , gz] = c.pos;
        if (gatesAlongX) {
          boxes.push(b(gx, 1.9, 31.75, 3.6, 3.8, 0.3, SC.steelDark));
          glow.push(b(gx, 3.55, 31.55, 3.0, 0.1, 0.06, SC.glowBlue));
          boxes.push(b(gx, 0.08, 30.4, 2.8, 0.12, 1.8, SC.steel));
        } else {
          const wallX = gx < 0 ? -59.75 : 59.75;
          const inner = gx < 0 ? 1 : -1;
          boxes.push(b(wallX, 1.9, gz, 0.3, 3.8, 3.6, SC.steelDark));
          glow.push(b(wallX + inner * 0.2, 3.55, gz, 0.06, 0.1, 3.0, SC.glowBlue));
          boxes.push(b(wallX + inner * 1.2, 0.08, gz, 1.8, 0.12, 2.8, SC.steel));
          if (r() < 0.75) boxes.push(b(wallX + inner * 2.6, 0.75, gz + 1.9, 1.1, 1.4, 1.1, pick(SC.carton, r)));
        }
      }
      if (e.id === 'rt-recv') {
        conveyorLine(boxes, [-21, 29.4], [-13.5, 29.4], { w: 1 });
        for (const x of [-17.5, -15.2]) {
          boxes.push(b(x, 1.5, 29.4 - 0.75, 0.16, 3, 0.16, SC.steelLight), b(x, 1.5, 29.4 + 0.75, 0.16, 3, 0.16, SC.steelLight));
        }
        glow.push(b(-14, 2.4, 29.4, 0.08, 0.06, 1.3, SC.glow));
        for (let i = 0; i < 5; i++) boxes.push(b(-23.5 + r() * 2, 0.5 + (i % 2) * 0.9, 28 + r() * 1.5, 1, 0.9, 1, pick(SC.carton, r)));
      }
      break;
    }
    case 'sorter': {
      const S = SORTER;
      const top = S.y - 0.14;
      // Zuführung vom Abförderer der Verpackung, Steigband auf die Sorterebene
      conveyorLine(boxes, [S.infeedX, S.zStart], [S.rampX0, S.zStart], { w: 1.1, y: S.floorY - 0.14 });
      inclineLine(boxes, [S.rampX0, S.floorY, S.zStart], [S.rampX1, S.y, S.zStart], { w: 1.1, legs: 3 });
      conveyorLine(boxes, [S.rampX1, S.zStart], [S.x, S.zStart], { w: 1.2, y: top });
      // Sorterlinie: gerade Strecke mit Lamellen, Pakete laufen hintereinander in +z
      conveyorLine(boxes, [S.x, S.zStart], [S.x, S.zEnd], { w: 1.3, y: top });
      for (let z = S.zStart + 0.5; z < S.zEnd; z += 0.5) boxes.push(b(S.x, S.y - 0.005, z, 1.0, 0.02, 0.06, SC.steelDark));
      // Seitenwange im Westen durchgehend (Lücke an der Klärstelle), im Osten zwischen den Ausschleusungen
      boxes.push(b(S.x - 0.68, S.y + 0.12, (S.zStart + S.clearZ - 0.7) / 2, 0.07, 0.34, S.clearZ - 0.7 - S.zStart, SC.steelLight));
      const stops = [S.zStart + 0.7, ...S.chutes.map((c) => c.z), S.zEnd];
      for (let i = 0; i < stops.length - 1; i++) {
        const from = stops[i] + (i === 0 ? 0 : 0.6);
        const to = stops[i + 1] - (i === stops.length - 2 ? 0 : 0.6);
        if (to - from > 0.15) boxes.push(b(S.x + 0.68, S.y + 0.12, (from + to) / 2, 0.07, 0.34, to - from, SC.steelLight));
      }
      // Scannerbrücke über der Linie
      for (const dx of [-0.95, 0.95]) boxes.push(b(S.x + dx, S.y / 2 + 0.95, S.scannerZ, 0.18, S.y + 1.9, 0.18, SC.steelLight));
      boxes.push(b(S.x, S.y + 1.9, S.scannerZ, 2.2, 0.26, 1.2, SC.machine));
      glow.push(b(S.x, S.y + 1.74, S.scannerZ, 1.7, 0.06, 0.08, SC.glow));
      // Ausschleusungen: Schrägbänder nach Osten hinunter zu den Endstellen
      for (const c of S.chutes) {
        boxes.push(b((S.x + 0.65 + S.chuteX0) / 2, top, c.z, S.chuteX0 - S.x - 0.65, 0.2, 1.1, SC.steel));
        glow.push(b(S.x + 0.7, S.y + 0.04, c.z, 0.06, 0.05, 1.0, c.direct ? SC.glowBlue : SC.glow));
        inclineLine(boxes, [S.chuteX0, S.y, c.z], [S.chuteX1, S.floorY, c.z], { w: 1.1, legs: 2 });
        conveyorLine(boxes, [S.chuteX1, c.z], [S.chuteX1 + 0.7, c.z], { w: 1.1, y: S.floorY - 0.14, legs: false });
      }
      // Klärstelle: Rutsche nach Westen, Tisch mit Terminal für nicht lesbare Pakete
      boxes.push(b(S.x - 0.75, top, S.clearZ, 0.4, 0.2, 1.0, SC.steel));
      inclineLine(boxes, [S.x - 0.9, S.y, S.clearZ], [S.clearX, S.floorY, S.clearZ], { w: 1.0, legs: 1 });
      boxes.push(b(S.clearX - 0.9, S.floorY / 2 - 0.05, S.clearZ, 1.6, S.floorY - 0.1, 1.5, SC.machine), b(S.clearX - 0.9, S.floorY - 0.03, S.clearZ, 1.7, 0.06, 1.6, SC.steelLight));
      boxes.push(b(S.clearX - 1.2, S.floorY + 0.2, S.clearZ + 0.3, 0.5, 0.36, 0.4, pick(SC.carton, r)));
      glow.push(b(S.clearX - 1.3, S.floorY + 0.45, S.clearZ - 0.55, 0.5, 0.36, 0.05, SC.glow));
      // Linienende: Antrieb, dann Filialband hinunter zur Filialbereitstellung
      boxes.push(b(S.x + 0.95, S.y - 0.3, S.zEnd - 0.2, 0.5, 0.6, 0.8, SC.machine));
      inclineLine(boxes, [S.x, S.y, S.zEnd], [S.x, S.floorY, S.storeZ1], { w: 1.1, legs: 2 });
      conveyorLine(boxes, [S.x, S.storeZ1], [S.x, S.storeZ2], { w: 1.1, y: S.floorY - 0.14 });
      // Schaltschrank der Sortersteuerung
      boxes.push(b(S.x - 1.7, 1, 5, 0.8, 2, 1.6, SC.machine));
      glow.push(b(S.x - 2.12, 1.5, 5, 0.04, 0.5, 0.9, SC.glow));
      break;
    }
    case 'grid': {
      const nx = Math.round(sx);
      const nz = Math.round(sz);
      for (let i = 0; i < nx; i++) {
        for (let k = 0; k < nz; k++) {
          const h = r() < 0.12 ? sy * (0.55 + r() * 0.3) : sy * (0.93 + r() * 0.07);
          boxes.push(b(cx - sx / 2 + i + 0.5, h / 2, cz - sz / 2 + k + 0.5, 0.9, h, 0.9, pick(SC.bin, r)));
        }
      }
      const top = sy + 0.06;
      for (let i = 0; i <= nx; i += 1) boxes.push(b(cx - sx / 2 + i, top, cz, 0.07, 0.08, sz, SC.steelLight));
      for (let k = 0; k <= nz; k += 1) boxes.push(b(cx, top, cz - sz / 2 + k, sx, 0.08, 0.07, SC.steelLight));
      for (const px of [cx - sx / 2 - 0.25, cx + sx / 2 + 0.25]) {
        for (let k = 0; k <= 4; k++) boxes.push(b(px, sy / 2, cz - sz / 2 + (k * sz) / 4, 0.18, sy, 0.18, SC.steelLight));
      }
      // Wartungsplattform mit Steuerung
      boxes.push(b(cx - sx / 2 + 3, sy + 0.25, cz - sz / 2 - 0.9, 5, 0.12, 1.4, SC.steel));
      boxes.push(b(cx - sx / 2 + 1.2, sy + 1, cz - sz / 2 - 0.9, 1, 1.4, 0.7, SC.machine));
      glow.push(b(cx - sx / 2 + 1.2, sy + 1.2, cz - sz / 2 - 0.53, 0.6, 0.4, 0.04, SC.glow));
      break;
    }
    case 'robots':
      break;
    case 'ports': {
      for (const x of AS_PORTS) {
        boxes.push(b(x, 1.6, cz - 1.9, 1.5, 3.2, 1.6, SC.steel));
        boxes.push(b(x, 0.75, cz - 0.2, 1.9, 1.5, 1.8, SC.machine));
        boxes.push(b(x, 1.52, cz - 0.2, 1.3, 0.06, 1.1, SC.belt));
        boxes.push(b(x, 1.72, cz - 0.2, 0.8, 0.4, 0.56, pick(SC.tote, r)));
        glow.push(b(x + 0.75, 2.1, cz - 0.9, 0.5, 0.4, 0.05, SC.glow));
        boxes.push(b(x + 0.75, 1.75, cz - 0.9, 0.06, 0.5, 0.06, SC.steelDark));
      }
      break;
    }
    case 'aisle': {
      const levels = 13;
      const lh = sy / levels;
      for (const side of [-1, 1]) {
        const rx = cx + side * 1.95;
        for (let k = 0; k <= 5; k++) boxes.push(b(rx, sy / 2, cz - sz / 2 + (k * sz) / 5, 1.5, sy, 0.1, SC.rack));
        for (let l = 0; l < levels; l++) {
          const y = l * lh + lh * 0.5;
          const segs = 5;
          for (let k = 0; k < segs; k++) {
            if (r() < 0.06) continue;
            const z = cz - sz / 2 + ((k + 0.5) * sz) / segs;
            boxes.push(b(rx, y, z, 1.25, lh * 0.72, (sz / segs) * (0.86 + r() * 0.1), pick(SC.bin, r)));
          }
        }
      }
      boxes.push(b(cx, 0.06, cz, 0.5, 0.1, sz + 2, SC.steelDark));
      boxes.push(b(cx, sy + 0.1, cz, 0.3, 0.12, sz + 2, SC.steelDark));
      // Übergabeplätze in der Vorzone
      boxes.push(b(cx - 1.2, 0.7, cz + sz / 2 + 1.3, 1, 0.5, 1.6, SC.steel), b(cx + 1.2, 0.7, cz + sz / 2 + 1.3, 1, 0.5, 1.6, SC.steel));
      break;
    }
    case 'rail': {
      for (const lp of railLoops(e)) {
        const { x0, x1, z0, z1, y } = lp;
        boxes.push(b((x0 + x1) / 2, y, z0, x1 - x0, 0.14, 0.14, SC.steelLight), b((x0 + x1) / 2, y, z1, x1 - x0, 0.14, 0.14, SC.steelLight));
        boxes.push(b(x0, y, (z0 + z1) / 2, 0.14, 0.14, z1 - z0, SC.steelLight), b(x1, y, (z0 + z1) / 2, 0.14, 0.14, z1 - z0, SC.steelLight));
      }
      const outer = railLoops(e)[0];
      for (const px of [outer.x0, (outer.x0 + outer.x1) / 2, outer.x1]) {
        for (const pz of [outer.z0, outer.z1]) boxes.push(b(px, (outer.y + 0.6) / 2, pz, 0.16, outer.y + 0.6, 0.16, SC.steelDark));
      }
      boxes.push(b((outer.x0 + outer.x1) / 2, outer.y + 0.6, outer.z0, outer.x1 - outer.x0 + 0.4, 0.14, 0.14, SC.steelDark));
      boxes.push(b((outer.x0 + outer.x1) / 2, outer.y + 0.6, outer.z1, outer.x1 - outer.x0 + 0.4, 0.14, 0.14, SC.steelDark));
      break;
    }
    case 'rack':
      rackRows(boxes, e, r);
      break;
    case 'vehicle':
    case 'agv': {
      if (e.kind === 'agv') {
        boxes.push(b(-36, 0.9, 5.4, 2.4, 1.8, 0.7, SC.machine));
        glow.push(b(-36, 1.3, 5.02, 1.4, 0.3, 0.04, SC.glow));
        for (const x of [-39, -36]) for (const z of [0, 4]) boxes.push(b(x, 0.04, z, 1.6, 0.05, 1.6, SC.floorLine));
      }
      break;
    }
    case 'station': {
      if (e.id === 'pk-cons') {
        for (const dz of [-1.5, 0, 1.5]) {
          conveyorLine(boxes, [cx - sx / 2 + 0.6, cz + dz], [cx + sx / 2 - 0.6, cz + dz], { w: 0.9 });
          for (let i = 0; i < 9; i++) {
            if (r() < 0.3) continue;
            boxes.push(b(cx - sx / 2 + 1.2 + i * 1.3, 1.12, cz + dz, 0.8, 0.42, 0.58, pick(SC.tote, r)));
          }
        }
      } else if (e.id === 'sh-chutes') {
        const S = SORTER;
        for (const c of S.chutes) {
          if (c.direct) {
            // Teleskopband: Maschinenkörper, ausgefahrener Ausleger bis in den Auflieger am Tor
            boxes.push(b(55, 0.5, c.z, 3.4, 0.86, 1.3, SC.machine), b(55, S.floorY - 0.03, c.z, 3.4, 0.06, 1.0, SC.belt));
            boxes.push(b((56.7 + S.gateX) / 2, S.floorY - 0.14, c.z, S.gateX - 56.7, 0.18, 0.9, SC.steel), b((56.7 + S.gateX) / 2, S.floorY - 0.03, c.z, S.gateX - 56.7, 0.05, 0.7, SC.belt));
            glow.push(b(53.4, 0.55, c.z + 0.67, 0.5, 0.2, 0.04, SC.glowBlue));
          } else {
            // Rollbehälter an der Endstelle, ein voller steht zur Abholung bereit
            for (const [x, fill] of [[S.cageX, 0.5 + r() * 0.6], [S.cageX + 1.5, 1.3]] as const) {
              boxes.push(b(x, 0.12, c.z, 1.1, 0.14, 0.9, SC.steelDark));
              for (const dx of [-0.52, 0.52]) for (const dz of [-0.42, 0.42]) boxes.push(b(x + dx, 0.95, c.z + dz, 0.05, 1.6, 0.05, SC.steelLight));
              boxes.push(b(x + 0.52, 0.95, c.z, 0.04, 1.5, 0.84, SC.steel));
              boxes.push(b(x - 0.04, 0.2 + fill / 2, c.z, 0.9, fill, 0.74, pick(SC.carton, r)));
            }
          }
        }
      } else if (e.id === 'sh-stage') {
        for (let i = 0; i < 9; i++) {
          for (let k = 0; k < 5; k++) {
            if (r() < 0.22) continue;
            const h = 1.1 + r() * 0.7;
            boxes.push(b(cx - sx / 2 + 1 + i * 1.75, h / 2 + 0.1, cz - sz / 2 + 1 + k * 2, 1.2, h, 1.4, r() < 0.5 ? SC.steelLight : pick(SC.carton, r)));
          }
        }
      } else if (e.id === 'pc-carton') {
        for (const dz of [-4, 4]) {
          boxes.push(b(cx, 1.3, cz + dz, 2.2, 2.6, 3.4, SC.machine));
          boxes.push(b(cx, 2.75, cz + dz, 1.4, 0.3, 2.2, SC.steel));
          glow.push(b(cx + 1.12, 1.7, cz + dz, 0.04, 0.5, 0.9, SC.glow));
          for (let i = 0; i < 3; i++) boxes.push(b(cx + 0.2, 0.2 + i * 0.36, cz + dz * 0.3 + (dz > 0 ? -1 : 1) * 0.2, 1.2, 0.3, 1.6, pick(SC.carton, r)));
        }
        // Verteilband: bringt die aufgerichteten Kartons zu den Kartonbändern der vier Packlinien
        conveyorLine(boxes, [PACK_LINE.cartonX, -3.35], [PACK_LINE.cartonX, 10.05], { w: 0.55, y: PACK_LINE.cartonY });
        for (const side of [-0.28, 0.28]) boxes.push(b(PACK_LINE.cartonX + side, PACK_LINE.cartonY + 0.16, 3.35, 0.05, 0.1, 13.4, SC.steelLight));
        for (const dz of [-4, 4]) boxes.push(b(cx + 1.4, PACK_LINE.cartonY + 0.02, cz + dz, 0.6, 0.2, 0.55, SC.steel));
      } else if (e.id.startsWith('pc-line')) {
        // Packlinie: Unten läuft das Paketband durch bis zum Abförderer, oben bringt ein schmales Band
        // die Leerkartons vom Kartonaufrichter. Jeder Packplatz steht direkt am Band und schiebt das
        // fertige Paket über eine Rollenplatte darauf; vor dem Abförderer sitzt der Etikettierer.
        const P = PACK_LINE;
        const zBelt = cz - 0.55;
        const zCarton = cz - 0.75;
        conveyorLine(boxes, [cx - sx / 2, zBelt], [P.outX, zBelt], { w: 0.9 });
        for (const side of [-0.45, 0.45]) boxes.push(b((cx - sx / 2 + P.outX) / 2, 0.97, zBelt + side, P.outX - cx + sx / 2, 0.12, 0.06, SC.steelLight));
        conveyorLine(boxes, [P.cartonX, zCarton], [P.desks[P.desks.length - 1] + 0.6, zCarton], { w: 0.55, y: P.cartonY, legs: false });
        for (const side of [-0.28, 0.28]) boxes.push(b((P.cartonX + P.desks[P.desks.length - 1] + 0.6) / 2, P.cartonY + 0.16, zCarton + side, P.desks[P.desks.length - 1] + 0.6 - P.cartonX, 0.1, 0.05, SC.steelLight));
        for (let x = 13.5; x < 28; x += 3) {
          boxes.push(b(x, P.cartonY / 2, cz - 1.12, 0.1, P.cartonY, 0.1, SC.steelDark), b(x, P.cartonY - 0.14, cz - 0.95, 0.1, 0.08, 0.44, SC.steelDark));
        }
        for (let x = 12.6; x < 27.4; x += 1.9) {
          if (r() < 0.25) continue;
          boxes.push(b(x + r() * 0.5, P.cartonY + 0.27, zCarton, 0.42, 0.26, 0.34, '#c9b089'));
        }
        for (const x of P.desks) {
          workstation(boxes, glow, x, cz + 0.3, 1, r);
          boxes.push(b(x + 0.35, 0.94, cz - 0.1, 0.62, 0.05, 0.5, SC.steelLight));
        }
        // Fertige Pakete auf dem Band – nach Osten werden es mehr, weil jeder Platz dazukommt
        for (let x = 15.6; x < P.outX - 0.4; x += 0.95) {
          if (Math.abs(x - P.labelX) < 0.5 || r() > 0.25 + ((x - 15) / 17) * 0.55) continue;
          const h = 0.26 + r() * 0.2;
          boxes.push(b(x, 0.93 + h / 2, zBelt, 0.5 + r() * 0.16, h, 0.42, pick(SC.carton, r)));
        }
        // Etikettierer: Portal über dem Paketband
        for (const side of [-0.62, 0.62]) boxes.push(b(P.labelX, 0.95, zBelt + side, 0.14, 1.9, 0.14, SC.steelLight));
        boxes.push(b(P.labelX, 1.9, zBelt, 0.3, 0.16, 1.4, SC.machine), b(P.labelX, 1.6, zBelt, 0.5, 0.44, 0.6, SC.machine));
        glow.push(b(P.labelX - 0.26, 1.6, zBelt, 0.04, 0.26, 0.4, SC.glow));
      } else if (e.id === 'rt-qc') {
        // Zehn Prüfplätze an der Zuführlinie – bewusst ohne Figuren. Hinter jedem Tisch stehen drei
        // Behälter in den Farben der Einstufung: A-Ware, B-Ware und Sperrlager.
        conveyorLine(boxes, [cx - sx / 2, cz - sz * 0.22], [cx + sx / 2, cz - sz * 0.22], { w: 0.9 });
        for (let i = 0; i < 10; i++) {
          const x = cx - 9 + i * 2;
          const z = cz + 0.3;
          boxes.push(b(x, 0.45, z, 1.5, 0.9, 0.85, SC.machine), b(x, 0.93, z, 1.6, 0.06, 0.95, SC.steelLight));
          // Ware auf dem Prüftisch, Bildschirm mit dem Prüfbogen
          boxes.push(b(x + 0.35, 1.08, z, 0.5, 0.24, 0.4, pick(SC.carton, r)));
          boxes.push(b(x - 0.42, 1.1, z - 0.32, 0.06, 0.3, 0.06, SC.steelDark));
          glow.push(b(x - 0.42, 1.36, z - 0.32, 0.5, 0.34, 0.05, SC.glow));
          QC_BINS.forEach(([color, fill], k) => {
            const bx = x + (k - 1) * 0.52;
            boxes.push(b(bx, 0.3, z + 1.5, 0.46, 0.6, 0.6, SC.steelDark));
            glow.push(b(bx, 0.6 + fill / 2, z + 1.5, 0.38, fill, 0.52, color));
          });
        }
      } else {
        // Arbeitsplätze entlang einer Förderlinie
        const long = alongX ? sx : sz;
        const n = Math.max(2, Math.round(long / 2.6));
        if (alongX) conveyorLine(boxes, [cx - sx / 2, cz - sz * 0.22], [cx + sx / 2, cz - sz * 0.22], { w: 0.9 });
        else conveyorLine(boxes, [cx - sx * 0.22, cz - sz / 2], [cx - sx * 0.22, cz + sz / 2], { w: 0.9 });
        for (let i = 0; i < n; i++) {
          const t = -long / 2 + ((i + 0.5) * long) / n;
          if (alongX) workstation(boxes, glow, cx + t, cz + sz * 0.16, 1, r);
          else {
            const g: BoxItem[] = [];
            const w: BoxItem[] = [];
            workstation(w, g, 0, 0, 1, r);
            // um 90° gedreht einsetzen
            for (const it of w) boxes.push({ p: [cx + sx * 0.16 + it.p[2], it.p[1], cz + t - it.p[0]], s: [it.s[2], it.s[1], it.s[0]], c: it.c });
            for (const it of g) glow.push({ p: [cx + sx * 0.16 + it.p[2], it.p[1], cz + t - it.p[0]], s: [it.s[2], it.s[1], it.s[0]], c: it.c });
          }
        }
      }
      break;
    }
  }
  void cy;
  return { boxes, glow };
}

export interface RailLoop {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
  y: number;
}

/** Geschlossene Schienenschleifen einer Hängeförderanlage. */
export function railLoops(e: EquipmentDef): RailLoop[] {
  const [cx, cy, cz] = e.pos;
  const [sx, , sz] = e.size;
  const n = e.id === 'hg-sorter' ? 2 : 3;
  return Array.from({ length: n }, (_, i) => {
    const inset = i * (e.id === 'hg-sorter' ? 1.1 : 1.5);
    return { x0: cx - sx / 2 + inset, x1: cx + sx / 2 - inset, z0: cz - sz / 2 + inset, z1: cz + sz / 2 - inset, y: cy };
  });
}

/** Fördertrassen unter den Materialflusswegen (nur innerhalb des Gebäudes). */
export function buildTrunkConveyors(): BoxItem[] {
  const out: BoxItem[] = [];
  const seen = new Set<string>();
  for (const e of EDGE_LIST) {
    if (NODE_BY_ID[e.from].external || NODE_BY_ID[e.to].external) continue;
    for (let i = 1; i < e.pts.length; i++) {
      const a = e.pts[i - 1];
      const c = e.pts[i];
      const key = [a, c].map((p) => p.join(',')).sort().join('|');
      if (seen.has(key)) continue;
      seen.add(key);
      if (a[0] !== c[0] && a[1] !== c[1]) continue;
      conveyorLine(out, a, c, { w: 0.7, legs: false, y: 0.8 });
    }
  }
  return out;
}

export interface SiteGeometry {
  ground: BoxItem[];
  trucks: BoxItem[];
  trees: BoxItem[];
  building: BoxItem[];
  glow: BoxItem[];
}

/** Außenanlagen: Straßen, Höfe, Lkw, Bäume, Verwaltungsgebäude. */
export function buildSite(): SiteGeometry {
  const r = prng(4711);
  const ground: BoxItem[] = [];
  const trucks: BoxItem[] = [];
  const trees: BoxItem[] = [];
  const building: BoxItem[] = [];
  const glow: BoxItem[] = [];

  // Höfe und Ringstraße
  ground.push(b(-74, 0.01, 10, 26, 0.02, 60, SC.road), b(74, 0.01, 10, 26, 0.02, 60, SC.road), b(0, 0.01, 43, 176, 0.02, 20, SC.road));
  ground.push(b(0, 0.01, -44, 176, 0.02, 12, SC.road), b(-92, 0.01, 0, 10, 0.02, 108, SC.road), b(92, 0.01, 0, 10, 0.02, 108, SC.road));
  for (let x = -84; x <= 84; x += 8) ground.push(b(x, 0.03, 54, 3.4, 0.02, 0.16, SC.mark), b(x, 0.03, -44, 3.4, 0.02, 0.16, SC.mark));
  for (let z = -48; z <= 48; z += 8) ground.push(b(-92, 0.03, z, 0.16, 0.02, 3.4, SC.mark), b(92, 0.03, z, 0.16, 0.02, 3.4, SC.mark));
  // Stellplatzmarkierungen an den Toren
  for (const z of [1, 9, 17, 25]) ground.push(b(-67, 0.03, z - 1.9, 12, 0.02, 0.12, SC.mark), b(-67, 0.03, z + 1.9, 12, 0.02, 0.12, SC.mark));
  for (let i = 0; i < 6; i++) {
    const z = -2 + i * 6;
    ground.push(b(67, 0.03, z - 1.9, 12, 0.02, 0.12, SC.mark), b(67, 0.03, z + 1.9, 12, 0.02, 0.12, SC.mark));
  }

  const truck = (x: number, z: number, dir: 'W' | 'E' | 'S', long = 8.6) => {
    const cabColor = r() < 0.6 ? SC.cab : '#5b6f8f';
    if (dir === 'S') {
      trucks.push(b(x, 2.05, z + long / 2, 2.5, 2.9, long, SC.trailer), b(x, 1.35, z + long + 1.1, 2.4, 2.3, 1.9, cabColor));
      trucks.push(b(x, 0.45, z + long / 2, 2.3, 0.5, long * 0.9, '#1a2232'));
    } else {
      const sgn = dir === 'W' ? -1 : 1;
      trucks.push(b(x + (sgn * long) / 2, 2.05, z, long, 2.9, 2.5, SC.trailer), b(x + sgn * (long + 1.1), 1.35, z, 1.9, 2.3, 2.4, cabColor));
      trucks.push(b(x + (sgn * long) / 2, 0.45, z, long * 0.9, 0.5, 2.3, '#1a2232'));
    }
  };
  for (const z of [1, 9, 25]) truck(-60.6, z, 'W');
  for (const z of [-2, 4, 10, 22, 28]) truck(60.6, z, 'E');
  truck(-21, 32.6, 'S', 7);
  truck(-12, 46, 'E', 8.6);
  truck(40, 46, 'W', 8.6);
  // Abgestellte Auflieger
  for (let i = 0; i < 4; i++) trucks.push(b(-80, 2.05, -22 + i * 4.4, 8.6, 2.9, 2.5, SC.trailer), b(-80, 0.45, -22 + i * 4.4, 7.6, 0.5, 2.3, '#1a2232'));

  // Verwaltung
  building.push(b(74, 3.6, -22, 16, 7.2, 12, '#17263d'), b(74, 7.35, -22, 16.6, 0.3, 12.6, SC.steel));
  for (let l = 0; l < 3; l++) {
    glow.push(b(74, 1.7 + l * 2.2, -15.95, 14.4, 0.7, 0.05, '#3f6da8'), b(65.95, 1.7 + l * 2.2, -22, 0.05, 0.7, 10.4, '#3f6da8'));
  }
  // Pkw-Parkplatz
  ground.push(b(74, 0.012, -36, 22, 0.02, 9, '#0c1626'));
  for (let i = 0; i < 12; i++) {
    if (r() < 0.25) continue;
    trucks.push(b(64.5 + i * 1.75, 0.5, -36 + (i % 2 ? 1.6 : -1.6), 1.2, 0.8, 2.3, pick(['#8fa0b8', '#3d5273', '#c9d4e6', '#2b6cb0'], r)));
  }

  // Bäume am Rand
  const tree = (x: number, z: number) => {
    const h = 2.6 + r() * 2.4;
    trees.push({ p: [x, 0.6, z], s: [0.3, 1.2, 0.3], c: SC.trunk });
    trees.push({ p: [x, 1.2 + h / 2, z], s: [1.9 + r() * 0.9, h, 1.9 + r() * 0.9], c: pick(SC.tree, r), ry: r() * 1.5 });
  };
  for (let x = -104; x <= 104; x += 6.5) {
    tree(x + r() * 2, -54 - r() * 4);
    tree(x + r() * 2, 60 + r() * 4);
  }
  for (let z = -48; z <= 56; z += 6.5) {
    tree(-102 - r() * 4, z + r() * 2);
    tree(102 + r() * 4, z + r() * 2);
  }
  return { ground, trucks, trees, building, glow };
}
