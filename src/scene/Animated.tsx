/**
 * Bewegte Anlagenteile: AutoStore-Roboter, Regalbediengeräte, Hängeware, Stapler, FTS, Pakete auf den Packbändern
 * und auf dem Versandsorter.
 * Jede Animation liest den Anlagenstatus direkt aus dem Store – eine gestörte Einheit bleibt stehen.
 */
import { useLayoutEffect, useMemo, useRef } from 'react';
import { useFrame, type ThreeEvent } from '@react-three/fiber';
import * as THREE from 'three';
import { EQUIPMENT } from '../data/layout';
import type { EquipmentDef, Status, Vec3 } from '../domain/types';
import { STATUS_COLOR } from '../lib/colors';
import { useNexus } from '../store/useNexus';
import { PACK_LINE, SC, prng, railLoops } from './geometry';
import { SORTER, SORTER_MAX_ROUTE, sorterRoute, type SorterDest } from './sorter';
import { isClick, noRaycast, setCursor } from './primitives';

const statusOf = (id: string): Status => useNexus.getState().sim.assets[id]?.status ?? 'ok';
const utilOf = (id: string): number => useNexus.getState().sim.assets[id]?.utilization ?? 0.8;
const stopped = (id: string) => {
  const s = statusOf(id);
  return s === 'critical' || s === 'maintenance';
};

const dummy = new THREE.Object3D();
const tmpColor = new THREE.Color();

interface UnitProps {
  e: EquipmentDef;
  tint: number;
  /** Einheiten sind anklickbar, sobald ihre Anlage ausgewählt ist. */
  interactive: boolean;
  selectedComponent: string | null;
  onSelect: (componentId: string) => void;
}

function unitHandlers(interactive: boolean, id: string, onSelect: (id: string) => void) {
  if (!interactive) return { raycast: noRaycast };
  return {
    onClick: (ev: ThreeEvent<MouseEvent>) => {
      if (!isClick(ev)) return;
      ev.stopPropagation();
      onSelect(id);
    },
    onPointerOver: (ev: ThreeEvent<PointerEvent>) => { ev.stopPropagation(); setCursor(true); },
    onPointerOut: () => setCursor(false),
  };
}

/** Statuslicht einer Einheit: Cyan im Normalbetrieb, sonst Statusfarbe. */
function Beacon({ id, y, selected }: { id: string; y: number; selected: boolean }) {
  const ref = useRef<THREE.MeshBasicMaterial>(null);
  useFrame(({ clock }) => {
    const m = ref.current;
    if (!m) return;
    const st = statusOf(id);
    m.color.set(selected ? '#ffffff' : st === 'ok' ? SC.glow : STATUS_COLOR[st]);
    m.opacity = st === 'critical' ? 0.55 + 0.45 * Math.sin(clock.elapsedTime * 6) : 1;
  });
  return (
    <mesh position={[0, y, 0]} raycast={noRaycast}>
      <boxGeometry args={[0.34, 0.12, 0.34]} />
      <meshBasicMaterial ref={ref} transparent toneMapped={false} />
    </mesh>
  );
}

/* ---------- AutoStore-Roboter ---------- */

export function Robots({ e, tint, interactive, selectedComponent, onSelect }: UnitProps) {
  const groups = useRef<(THREE.Group | null)[]>([]);
  const state = useMemo(
    () => e.components.map((c, i) => {
      const r = prng(100 + i * 17);
      return { home: c.pos, x: c.pos[0], z: c.pos[2], tx: c.pos[0], tz: c.pos[2], wait: r() * 2, r, axis: 0 };
    }),
    [e],
  );
  useFrame((_, dt) => {
    const d = Math.min(dt, 0.1);
    state.forEach((s, i) => {
      const g = groups.current[i];
      if (!g) return;
      const id = e.components[i].id;
      if (!stopped(id)) {
        if (s.wait > 0) s.wait -= d;
        else {
          const speed = 3.2;
          const dx = s.tx - s.x;
          const dz = s.tz - s.z;
          if (Math.abs(dx) > 0.02 && s.axis === 0) s.x += Math.sign(dx) * Math.min(Math.abs(dx), speed * d);
          else if (Math.abs(dz) > 0.02) { s.axis = 1; s.z += Math.sign(dz) * Math.min(Math.abs(dz), speed * d); }
          else {
            // Neues Ziel auf dem Raster rund um die Heimatzelle, kurze Pause für den Behälterhub.
            s.axis = 0;
            s.wait = 0.6 + s.r() * 1.6;
            s.tx = Math.round(s.home[0] + (s.r() - 0.5) * 9) + 0.5;
            s.tz = Math.round(s.home[2] + (s.r() - 0.5) * 7) + 0.5;
            s.tx = Math.min(e.pos[0] + e.size[0] / 2 - 0.5, Math.max(e.pos[0] - e.size[0] / 2 + 0.5, s.tx));
            s.tz = Math.min(e.pos[2] + e.size[2] / 2 - 0.5, Math.max(e.pos[2] - e.size[2] / 2 + 0.5, s.tz));
          }
        }
      }
      g.position.set(s.x, s.home[1], s.z);
    });
  });
  const body = useMemo(() => new THREE.Color(SC.robotBody).multiplyScalar(tint), [tint]);
  return (
    <>
      {e.components.map((c, i) => (
        <group key={c.id} ref={(g) => { groups.current[i] = g; }} position={c.pos}>
          <mesh {...unitHandlers(interactive, c.id, onSelect)}>
            <boxGeometry args={[0.86, 0.5, 0.86]} />
            <meshStandardMaterial color={body} roughness={0.5} metalness={0.2} />
          </mesh>
          <Beacon id={c.id} y={0.31} selected={selectedComponent === c.id} />
          {selectedComponent === c.id && (
            <mesh position={[0, -0.2, 0]} rotation={[-Math.PI / 2, 0, 0]} raycast={noRaycast}>
              <ringGeometry args={[0.9, 1.05, 32]} />
              <meshBasicMaterial color="#20c8e8" toneMapped={false} side={THREE.DoubleSide} />
            </mesh>
          )}
        </group>
      ))}
    </>
  );
}

/* ---------- Regalbediengerät im AKL ---------- */

export function Crane({ e, tint, interactive, selectedComponent, onSelect }: UnitProps) {
  const mast = useRef<THREE.Group>(null);
  const carriage = useRef<THREE.Group>(null);
  const crane = e.components.find((c) => c.kind === 'crane');
  const phase = useMemo(() => e.pos[0] * 0.7, [e]);
  const pos = useRef({ z: 0, y: 0, t: phase });
  useFrame((_, dt) => {
    if (!mast.current || !carriage.current || !crane) return;
    if (!stopped(crane.id)) pos.current.t += Math.min(dt, 0.1) * (0.5 + utilOf(e.id) * 0.5);
    const t = pos.current.t;
    mast.current.position.z = e.pos[2] + Math.sin(t * 0.42) * e.size[2] * 0.44;
    carriage.current.position.y = e.size[1] * (0.5 + Math.sin(t * 0.9 + 1.3) * 0.42);
  });
  if (!crane) return null;
  const steel = new THREE.Color(SC.steelLight).multiplyScalar(tint);
  return (
    <group ref={mast} position={[e.pos[0], 0, e.pos[2]]}>
      <mesh position={[0, e.size[1] / 2, 0]} {...unitHandlers(interactive, crane.id, onSelect)}>
        <boxGeometry args={[0.36, e.size[1], 0.7]} />
        <meshStandardMaterial color={steel} roughness={0.5} metalness={0.3} />
      </mesh>
      <mesh position={[0, 0.3, 0]} raycast={noRaycast}>
        <boxGeometry args={[0.9, 0.5, 2]} />
        <meshStandardMaterial color={steel} roughness={0.5} metalness={0.3} />
      </mesh>
      <group ref={carriage}>
        <mesh raycast={noRaycast}>
          <boxGeometry args={[2.3, 0.4, 0.9]} />
          <meshStandardMaterial color={new THREE.Color(SC.tote[1]).multiplyScalar(tint)} roughness={0.6} />
        </mesh>
        <Beacon id={crane.id} y={0.3} selected={selectedComponent === crane.id} />
      </group>
    </group>
  );
}

/* ---------- Hängeware auf Schienenschleifen ---------- */

export function Garments({ e, tint }: { e: EquipmentDef; tint: number }) {
  const ref = useRef<THREE.InstancedMesh>(null);
  const loops = useMemo(() => railLoops(e), [e]);
  const items = useMemo(() => {
    const r = prng(e.pos[0] * 13 + 5);
    const out: { loop: number; s: number; h: number; c: string }[] = [];
    loops.forEach((lp, li) => {
      const per = 2 * (lp.x1 - lp.x0 + lp.z1 - lp.z0);
      const spacing = e.id === 'hg-sorter' ? 1.1 : 0.62;
      const n = Math.floor(per / spacing);
      for (let i = 0; i < n; i++) {
        if (r() < 0.14) continue;
        out.push({ loop: li, s: (i / n) * per, h: 0.9 + r() * 0.5, c: SC.garment[Math.floor(r() * SC.garment.length)] });
      }
    });
    return out;
  }, [e, loops]);
  useLayoutEffect(() => {
    const m = ref.current;
    if (!m) return;
    items.forEach((it, i) => m.setColorAt(i, tmpColor.set(it.c)));
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
  }, [items]);
  const travel = useRef(0);
  useFrame((_, dt) => {
    const m = ref.current;
    if (!m) return;
    if (!stopped(e.id)) travel.current += Math.min(dt, 0.1) * (e.id === 'hg-sorter' ? 2.2 : 0.7) * (0.4 + utilOf(e.id));
    items.forEach((it, i) => {
      const lp = loops[it.loop];
      const w = lp.x1 - lp.x0;
      const d = lp.z1 - lp.z0;
      const per = 2 * (w + d);
      let s = (it.s + travel.current * (it.loop % 2 ? -1 : 1)) % per;
      if (s < 0) s += per;
      let x: number;
      let z: number;
      let alongX: boolean;
      if (s < w) { x = lp.x0 + s; z = lp.z0; alongX = true; }
      else if (s < w + d) { x = lp.x1; z = lp.z0 + (s - w); alongX = false; }
      else if (s < 2 * w + d) { x = lp.x1 - (s - w - d); z = lp.z1; alongX = true; }
      else { x = lp.x0; z = lp.z1 - (s - 2 * w - d); alongX = false; }
      dummy.position.set(x, lp.y - 0.12 - it.h / 2, z);
      dummy.scale.set(alongX ? 0.09 : 0.55, it.h, alongX ? 0.55 : 0.09);
      dummy.rotation.set(0, 0, 0);
      dummy.updateMatrix();
      m.setMatrixAt(i, dummy.matrix);
    });
    m.instanceMatrix.needsUpdate = true;
  });
  const tintColor = useMemo(() => new THREE.Color(tint, tint, tint), [tint]);
  return (
    <instancedMesh key={items.length} ref={ref} args={[undefined, undefined, items.length]} frustumCulled={false} raycast={noRaycast}>
      <boxGeometry />
      <meshStandardMaterial color={tintColor} roughness={0.85} />
    </instancedMesh>
  );
}

/* ---------- Stapler ---------- */

export function Forklifts({ e, tint, interactive, selectedComponent, onSelect }: UnitProps) {
  const groups = useRef<(THREE.Group | null)[]>([]);
  const t = useRef(e.components.map((_, i) => i * 2.1));
  useFrame((_, dt) => {
    e.components.forEach((c, i) => {
      const g = groups.current[i];
      if (!g) return;
      if (!stopped(c.id)) t.current[i] += Math.min(dt, 0.1) * 0.45;
      const phase = t.current[i];
      const off = Math.sin(phase) * 4.2;
      g.position.set(c.pos[0] + off, 0, c.pos[2] + Math.sin(phase * 0.5) * 0.6);
      g.rotation.y = Math.cos(phase) >= 0 ? 0 : Math.PI;
    });
  });
  const yellow = new THREE.Color('#c9a227').multiplyScalar(tint);
  const dark = new THREE.Color(SC.steelDark).multiplyScalar(tint);
  const load = new THREE.Color(SC.carton[0]).multiplyScalar(tint);
  return (
    <>
      {e.components.map((c, i) => (
        <group key={c.id} ref={(g) => { groups.current[i] = g; }} position={c.pos}>
          <mesh position={[0, 0.65, 0]} {...unitHandlers(interactive, c.id, onSelect)}>
            <boxGeometry args={[1.7, 0.9, 1.1]} />
            <meshStandardMaterial color={yellow} roughness={0.6} />
          </mesh>
          <mesh position={[-0.2, 1.5, 0]} raycast={noRaycast}>
            <boxGeometry args={[0.9, 0.9, 1]} />
            <meshStandardMaterial color={dark} roughness={0.6} />
          </mesh>
          <mesh position={[1, 1.2, 0]} raycast={noRaycast}>
            <boxGeometry args={[0.14, 2.4, 0.9]} />
            <meshStandardMaterial color={dark} roughness={0.5} metalness={0.3} />
          </mesh>
          <mesh position={[1.75, 0.75, 0]} raycast={noRaycast}>
            <boxGeometry args={[1.2, 1, 1.1]} />
            <meshStandardMaterial color={load} roughness={0.9} />
          </mesh>
          <Beacon id={c.id} y={2.02} selected={selectedComponent === c.id} />
        </group>
      ))}
    </>
  );
}

/* ---------- Fahrerlose Transportfahrzeuge ---------- */

/** Fahrkurs der FTS: durch die Gänge zwischen Einlagerung, Kommissionierung und Retouren. */
const AGV_PATH: [number, number][] = [[-37, 2], [-27, 2], [-27, 15], [7, 15], [7, 8]];
const AGV_LEN = AGV_PATH.slice(1).map((p, i) => Math.hypot(p[0] - AGV_PATH[i][0], p[1] - AGV_PATH[i][1]));
const AGV_TOTAL = AGV_LEN.reduce((a, c) => a + c, 0);

export function Agvs({ e, tint, interactive, selectedComponent, onSelect }: UnitProps) {
  const units = useMemo(() => e.components.filter((c) => c.kind === 'robot'), [e]);
  const groups = useRef<(THREE.Group | null)[]>([]);
  const t = useRef(units.map((_, i) => (i * AGV_TOTAL * 2) / units.length));
  useFrame((_, dt) => {
    units.forEach((c, i) => {
      const g = groups.current[i];
      if (!g) return;
      if (!stopped(c.id)) t.current[i] += Math.min(dt, 0.1) * 2.4;
      // Pendelfahrt: hin und zurück entlang des Kurses.
      let s = t.current[i] % (AGV_TOTAL * 2);
      const back = s > AGV_TOTAL;
      if (back) s = AGV_TOTAL * 2 - s;
      let k = 0;
      while (k < AGV_LEN.length - 1 && s > AGV_LEN[k]) { s -= AGV_LEN[k]; k++; }
      const a = AGV_PATH[k];
      const b2 = AGV_PATH[k + 1];
      const f = Math.min(1, s / AGV_LEN[k]);
      g.position.set(a[0] + (b2[0] - a[0]) * f, 0, a[1] + (b2[1] - a[1]) * f);
      g.rotation.y = Math.abs(b2[0] - a[0]) > Math.abs(b2[1] - a[1]) ? 0 : Math.PI / 2;
    });
  });
  const body = new THREE.Color('#4a4d55').multiplyScalar(tint);
  const load = new THREE.Color(SC.tote[0]).multiplyScalar(tint);
  return (
    <>
      {units.map((c, i) => (
        <group key={c.id} ref={(g) => { groups.current[i] = g; }} position={c.pos}>
          <mesh position={[0, 0.25, 0]} {...unitHandlers(interactive, c.id, onSelect)}>
            <boxGeometry args={[1.5, 0.36, 1]} />
            <meshStandardMaterial color={body} roughness={0.5} metalness={0.3} />
          </mesh>
          <mesh position={[0, 0.68, 0]} raycast={noRaycast}>
            <boxGeometry args={[0.9, 0.5, 0.7]} />
            <meshStandardMaterial color={load} roughness={0.7} />
          </mesh>
          <Beacon id={c.id} y={0.46} selected={selectedComponent === c.id} />
        </group>
      ))}
    </>
  );
}

/* ---------- Pakete auf dem Versandsorter ---------- */

interface ParcelRoute {
  pts: Vec3[];
  /** Kumulierte Länge bis zum Beginn jedes Abschnitts. */
  cum: number[];
  length: number;
}

function buildRoute(dest: SorterDest): ParcelRoute {
  const pts = sorterRoute(dest);
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1], pts[i][2] - pts[i - 1][2]));
  return { pts, cum, length: cum[cum.length - 1] };
}

/** Ziel je Paket: Direktverladung am häufigsten, dann Filialware, Rollbehälter und selten die Klärstelle. */
function pickDest(u: number): SorterDest {
  if (u < 0.04) return { kind: 'clear' };
  if (u < 0.32) return { kind: 'store' };
  const direct = SORTER.chutes.map((c, index) => ({ c, index })).filter((x) => x.c.direct);
  const cages = SORTER.chutes.map((c, index) => ({ c, index })).filter((x) => !x.c.direct);
  const v = (u - 0.32) / 0.68;
  if (v < 0.66) return { kind: 'chute', index: direct[Math.min(direct.length - 1, Math.floor((v / 0.66) * direct.length))].index };
  return { kind: 'chute', index: cages[Math.min(cages.length - 1, Math.floor(((v - 0.66) / 0.34) * cages.length))].index };
}

/**
 * Pakete laufen einmal über den Liniensorter: Zuführung, Steigband, Sorterlinie, dann seitlich
 * über das Schrägband ihrer Endstelle hinunter. Am Ende ihres Wegs verschwinden sie (im Auflieger,
 * im Rollbehälter, an der Klärstelle oder in der Filialbereitstellung) – es gibt keinen Umlauf.
 */
export function SorterParcels({ e, tint }: { e: EquipmentDef; tint: number }) {
  const ref = useRef<THREE.InstancedMesh>(null);
  const spacing = 1.45;
  const n = Math.floor(SORTER_MAX_ROUTE / spacing);
  const cycle = n * spacing;
  const parcels = useMemo(() => {
    const r = prng(99);
    return Array.from({ length: n }, () => ({
      route: buildRoute(pickDest(r())),
      size: [0.5 + r() * 0.35, 0.28 + r() * 0.3, 0.45 + r() * 0.3] as Vec3,
      // Lücken im Strom: nicht jeder Takt ist belegt.
      present: r() < 0.82,
    }));
  }, [n]);
  useLayoutEffect(() => {
    const m = ref.current;
    if (!m) return;
    parcels.forEach((_, i) => m.setColorAt(i, tmpColor.set(SC.carton[i % SC.carton.length])));
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
  }, [parcels]);
  const travel = useRef(0);
  useFrame((_, dt) => {
    const m = ref.current;
    if (!m) return;
    if (!stopped(e.id)) travel.current += Math.min(dt, 0.1) * 3.4 * (0.4 + utilOf(e.id) * 0.7);
    for (let i = 0; i < n; i++) {
      const p = parcels[i];
      const s = (travel.current + i * spacing) % cycle;
      if (!p.present || s >= p.route.length) {
        dummy.position.set(0, -50, 0);
        dummy.scale.set(0, 0, 0);
        dummy.rotation.set(0, 0, 0);
      } else {
        const { pts, cum } = p.route;
        let k = 0;
        while (k < cum.length - 2 && s >= cum[k + 1]) k++;
        const a = pts[k];
        const c = pts[k + 1];
        const t = (s - cum[k]) / (cum[k + 1] - cum[k]);
        const dx = c[0] - a[0];
        const dy = c[1] - a[1];
        const dz = c[2] - a[2];
        // Auf Schrägbändern liegt das Paket in der Bandneigung.
        const alongX = Math.abs(dx) >= Math.abs(dz);
        const slope = Math.abs(dy) > 0.01 ? Math.atan(dy / (alongX ? dx : dz)) : 0;
        const up = p.size[1] / 2 + 0.02;
        dummy.position.set(a[0] + dx * t, a[1] + dy * t + up * Math.cos(slope), a[2] + dz * t);
        dummy.scale.set(p.size[0], p.size[1], p.size[2]);
        dummy.rotation.set(alongX ? 0 : -slope, 0, alongX ? slope : 0);
      }
      dummy.updateMatrix();
      m.setMatrixAt(i, dummy.matrix);
    }
    m.instanceMatrix.needsUpdate = true;
  });
  const tintColor = useMemo(() => new THREE.Color(tint, tint, tint), [tint]);
  return (
    <instancedMesh key={n} ref={ref} args={[undefined, undefined, n]} frustumCulled={false} raycast={noRaycast}>
      <boxGeometry />
      <meshStandardMaterial color={tintColor} roughness={0.8} />
    </instancedMesh>
  );
}

/* ---------- Pakete auf den Packbändern und dem Abförderer ---------- */

/** Ein gerades Band, auf das an mehreren Stellen Pakete von der Seite aufgeschoben werden. */
interface BeltSpec {
  /** Anfang des Bands (Oberkante). */
  from: Vec3;
  /** Laufrichtung in x und z (Einheitsvektor). */
  dir: [number, number];
  length: number;
  /** Stellen entlang des Bands, an denen Pakete dazukommen (Abstand vom Anfang). */
  entries: number[];
  /** Seitlicher Versatz, aus dem ein Paket auf das Band geschoben wird (x, z). */
  side: [number, number];
  /** Bandgeschwindigkeit bei voller Auslastung. */
  speed: number;
}

/** Bänder der Verpackung: je Packlinie das Paketband, dazu der Abförderer, in den alle vier münden. */
function beltSpec(e: EquipmentDef): BeltSpec | null {
  const P = PACK_LINE;
  if (e.id.startsWith('pc-line')) {
    const x0 = P.desks[0];
    return {
      from: [x0, P.beltTop, e.pos[2] + P.beltDz], dir: [1, 0], length: P.outX + 0.5 - x0,
      entries: P.desks.map((x) => x + 0.35 - x0), side: [0, 0.45], speed: 1.5,
    };
  }
  if (e.id === 'pc-conv') {
    const z0 = e.pos[2] + e.size[2] / 2;
    const lines = EQUIPMENT.filter((x) => x.id.startsWith('pc-line')).map((x) => x.pos[2] + P.beltDz);
    return {
      from: [e.pos[0], P.beltTop, z0], dir: [0, -1], length: e.size[2],
      entries: lines.map((z) => z0 - z).sort((a, c) => a - c), side: [-0.7, 0], speed: 1.9,
    };
  }
  return null;
}

/**
 * Pakete laufen über das Band und verschwinden an seinem Ende (Übergabe an die nächste Strecke).
 * Jedes Paket kommt an einem Packplatz bzw. an einer Einmündung dazu – deshalb wird das Band zum
 * Ende hin voller. Steht die Anlage, bleiben die Pakete liegen.
 */
export function BeltParcels({ e, tint }: { e: EquipmentDef; tint: number }) {
  const ref = useRef<THREE.InstancedMesh>(null);
  const spec = useMemo(() => beltSpec(e), [e]);
  const spacing = 1.05;
  const n = spec ? Math.ceil(spec.length / spacing) : 0;
  const cycle = n * spacing;
  const parcels = useMemo(() => {
    if (!spec) return [];
    const r = prng([...e.id].reduce((a, ch) => a + ch.charCodeAt(0), 17));
    return Array.from({ length: n }, () => ({
      entry: spec.entries[Math.floor(r() * spec.entries.length)],
      size: [0.5 + r() * 0.18, 0.26 + r() * 0.22, 0.4 + r() * 0.08] as Vec3,
      present: r() < 0.86,
    }));
  }, [spec, n, e.id]);
  useLayoutEffect(() => {
    const m = ref.current;
    if (!m) return;
    parcels.forEach((_, i) => m.setColorAt(i, tmpColor.set(SC.carton[(i * 7) % SC.carton.length])));
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
  }, [parcels]);
  const travel = useRef(0);
  useFrame((_, dt) => {
    const m = ref.current;
    if (!m || !spec) return;
    if (!stopped(e.id)) travel.current += Math.min(dt, 0.1) * spec.speed * (0.4 + utilOf(e.id) * 0.7);
    const alongX = spec.dir[0] !== 0;
    for (let i = 0; i < n; i++) {
      const p = parcels[i];
      const s = (travel.current + i * spacing) % cycle;
      if (!p.present || s < p.entry || s > spec.length) {
        dummy.position.set(0, -50, 0);
        dummy.scale.set(0, 0, 0);
      } else {
        // Die ersten Zentimeter: Das Paket wird von der Seite auf das Band geschoben.
        const push = 1 - Math.min(1, (s - p.entry) / 0.5);
        dummy.position.set(
          spec.from[0] + spec.dir[0] * s + spec.side[0] * push,
          spec.from[1] + p.size[1] / 2 + 0.01,
          spec.from[2] + spec.dir[1] * s + spec.side[1] * push,
        );
        dummy.scale.set(alongX ? p.size[0] : p.size[2], p.size[1], alongX ? p.size[2] : p.size[0]);
      }
      dummy.rotation.set(0, 0, 0);
      dummy.updateMatrix();
      m.setMatrixAt(i, dummy.matrix);
    }
    m.instanceMatrix.needsUpdate = true;
  });
  const tintColor = useMemo(() => new THREE.Color(tint, tint, tint), [tint]);
  if (!spec) return null;
  return (
    <instancedMesh key={n} ref={ref} args={[undefined, undefined, n]} frustumCulled={false} raycast={noRaycast}>
      <boxGeometry />
      <meshStandardMaterial color={tintColor} roughness={0.8} />
    </instancedMesh>
  );
}
