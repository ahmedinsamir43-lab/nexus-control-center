/**
 * Materialfluss im 3D-Modell: Förderwege als Linien, Ware als bewegte Partikel.
 * Farbe und Tempo jeder Kante folgen dem Zustand ihres Zielbereichs:
 * grün normal · blau verfolgte Strecke · orange erhöhte Auslastung · rot blockiert.
 * In einer überlasteten Kante fahren die Partikel langsamer und laufen sichtbar auf.
 */
import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { Line } from '@react-three/drei';
import * as THREE from 'three';
import { EDGE_LIST, LANES, NODE_BY_ID, findRoute, laneEdges, type FlowEdge } from '../data/flows';
import { ZONE_BY_ID } from '../data/layout';
import type { ZoneView } from '../domain/selectors';
import type { FlowClass, FlowState, ZoneId } from '../domain/types';
import { FLOW_COLOR } from '../lib/colors';
import { DEMAND_PEAK } from '../sim/demand';
import { Label3D, noRaycast } from './primitives';
import { useNexus } from '../store/useNexus';

const Y = 1.12;
const EDGE_INDEX = new Map(EDGE_LIST.map((e, i) => [e.id, i]));
const SPEED: Record<FlowState, number> = { normal: 1, active: 1, high: 0.5, blocked: 0.1 };
const BASE_SPEED = 7;

/** Zustand einer Kante aus dem Zustand ihres Zielbereichs. */
export function edgeState(zone: ZoneId, views: Record<ZoneId, ZoneView>): FlowState {
  const v = views[zone];
  const cap = ZONE_BY_ID[zone].capacity * ZONE_BY_ID[zone].unitFactor;
  if (v.st === 'critical' || v.af < 0.72 || v.q > cap * 0.25) return 'blocked';
  if (v.st === 'warn' || v.u > 0.93 || v.q > cap * 0.06) return 'high';
  return 'normal';
}

interface LaneGeom {
  cls: FlowClass;
  /** Punkte der gesamten Route. */
  pts: THREE.Vector3[];
  /** Kumulierte Länge je Punkt. */
  cum: number[];
  /** Kantenindex je Segment. */
  segEdge: number[];
  total: number;
  count: number;
}

function buildLane(edges: FlowEdge[], cls: FlowClass, rate: number): LaneGeom {
  const pts: THREE.Vector3[] = [];
  const cum: number[] = [];
  const segEdge: number[] = [];
  let total = 0;
  for (const e of edges) {
    const idx = EDGE_INDEX.get(e.id)!;
    e.pts.forEach(([x, z], i) => {
      const p = new THREE.Vector3(x, Y, z);
      if (pts.length && i === 0) return;
      if (pts.length) {
        total += pts[pts.length - 1].distanceTo(p);
        segEdge.push(idx);
      }
      pts.push(p);
      cum.push(total);
    });
  }
  const weight = Math.min(1.25, Math.max(0.3, Math.sqrt(rate / 900)));
  return { cls, pts, cum, segEdge, total, count: Math.max(2, Math.min(70, Math.round((total / 2.4) * weight))) };
}

const LANE_GEOMS: LaneGeom[] = LANES.map((l) => buildLane(laneEdges(l), l.cls, DEMAND_PEAK[l.cls] * l.share));
const TOTAL_PARTICLES = LANE_GEOMS.reduce((a, l) => a + l.count, 0);

const dummy = new THREE.Object3D();
const color = new THREE.Color();
const STATE_COLORS: Record<FlowState, THREE.Color> = {
  normal: new THREE.Color(FLOW_COLOR.normal), active: new THREE.Color(FLOW_COLOR.active),
  high: new THREE.Color(FLOW_COLOR.high), blocked: new THREE.Color(FLOW_COLOR.blocked),
};

function Particles({ states, traced, filters }: { states: FlowState[]; traced: Set<number>; filters: Record<FlowClass, boolean> }) {
  const ref = useRef<THREE.InstancedMesh>(null);
  const particles = useMemo(() => {
    const out: { lane: number; s: number; seg: number }[] = [];
    LANE_GEOMS.forEach((g, li) => {
      for (let i = 0; i < g.count; i++) out.push({ lane: li, s: ((i + 0.37 * ((li * 7) % 5)) / g.count) * g.total % g.total, seg: 0 });
    });
    return out;
  }, []);
  const live = useRef({ states, traced, filters });
  live.current = { states, traced, filters };

  useLayoutEffect(() => {
    const m = ref.current;
    if (!m) return;
    for (let i = 0; i < TOTAL_PARTICLES; i++) m.setColorAt(i, color.set('#ffffff'));
  }, []);

  useFrame((_, dt) => {
    const m = ref.current;
    if (!m) return;
    const d = Math.min(dt, 0.1);
    const { states: st, traced: tr, filters: f } = live.current;
    for (let i = 0; i < particles.length; i++) {
      const p = particles[i];
      const g = LANE_GEOMS[p.lane];
      if (!f[g.cls]) {
        dummy.position.set(0, -50, 0);
        dummy.scale.setScalar(0.0001);
        dummy.updateMatrix();
        m.setMatrixAt(i, dummy.matrix);
        continue;
      }
      // Segment zur aktuellen Position finden (Partikel wandern vorwärts, daher günstig).
      if (p.seg >= g.segEdge.length || g.cum[p.seg] > p.s) p.seg = 0;
      while (p.seg < g.segEdge.length - 1 && g.cum[p.seg + 1] < p.s) p.seg++;
      const edge = g.segEdge[p.seg];
      const state = st[edge];
      p.s += BASE_SPEED * SPEED[state] * d;
      if (p.s >= g.total) { p.s -= g.total; p.seg = 0; }
      const a = g.pts[p.seg];
      const b = g.pts[p.seg + 1];
      const segLen = g.cum[p.seg + 1] - g.cum[p.seg] || 1;
      const t = Math.min(1, Math.max(0, (p.s - g.cum[p.seg]) / segLen));
      dummy.position.set(a.x + (b.x - a.x) * t, Y + 0.12, a.z + (b.z - a.z) * t);
      dummy.rotation.set(0, Math.atan2(b.x - a.x, b.z - a.z), 0);
      dummy.scale.set(0.52, 0.36, 0.78);
      dummy.updateMatrix();
      m.setMatrixAt(i, dummy.matrix);
      m.setColorAt(i, state === 'normal' && tr.has(edge) ? STATE_COLORS.active : STATE_COLORS[state]);
    }
    m.instanceMatrix.needsUpdate = true;
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
  });

  return (
    <instancedMesh ref={ref} args={[undefined, undefined, TOTAL_PARTICLES]} frustumCulled={false} raycast={noRaycast}>
      <boxGeometry />
      <meshBasicMaterial toneMapped={false} />
    </instancedMesh>
  );
}

/** Die verfolgte Einheit: fährt die gewählte Route ab und meldet ihre Position zurück. */
function TraceUnit({ edges, states, onProgress }: { edges: FlowEdge[]; states: FlowState[]; onProgress?: (p: number) => void }) {
  const ref = useRef<THREE.Group>(null);
  const geom = useMemo(() => buildLane(edges, 'online', 900), [edges]);
  const s = useRef(0);
  const seg = useRef(0);
  const live = useRef(states);
  live.current = states;
  const lastReport = useRef(-1);
  useEffect(() => { s.current = 0; seg.current = 0; }, [geom]);
  useFrame((_, dt) => {
    const g = ref.current;
    if (!g) return;
    if (seg.current >= geom.segEdge.length || geom.cum[seg.current] > s.current) seg.current = 0;
    while (seg.current < geom.segEdge.length - 1 && geom.cum[seg.current + 1] < s.current) seg.current++;
    const state = live.current[geom.segEdge[seg.current]];
    s.current += BASE_SPEED * 1.15 * SPEED[state] * Math.min(dt, 0.1);
    if (s.current >= geom.total) { s.current = 0; seg.current = 0; }
    const a = geom.pts[seg.current];
    const b = geom.pts[seg.current + 1];
    const len = geom.cum[seg.current + 1] - geom.cum[seg.current] || 1;
    const t = Math.min(1, Math.max(0, (s.current - geom.cum[seg.current]) / len));
    g.position.set(a.x + (b.x - a.x) * t, Y + 0.5, a.z + (b.z - a.z) * t);
    g.rotation.y += dt * 1.5;
    const prog = s.current / geom.total;
    if (onProgress && Math.abs(prog - lastReport.current) > 0.01) {
      lastReport.current = prog;
      onProgress(prog);
    }
  });
  return (
    <group ref={ref}>
      <mesh raycast={noRaycast}>
        <boxGeometry args={[1.1, 0.8, 1.1]} />
        <meshBasicMaterial color="#ffffff" toneMapped={false} />
      </mesh>
      <mesh raycast={noRaycast}>
        <boxGeometry args={[1.5, 1.2, 1.5]} />
        <meshBasicMaterial color={FLOW_COLOR.active} transparent opacity={0.35} depthWrite={false} toneMapped={false} />
      </mesh>
      <Label3D position={[0, 1.6, 0]} z={40}>
        <span className="glass pointer-events-none whitespace-nowrap rounded-md px-2 py-0.5 text-[12px] font-semibold text-ink">Verfolgte Einheit</span>
      </Label3D>
    </group>
  );
}

export interface FlowLayerProps {
  views: Record<ZoneId, ZoneView>;
  filters: Record<FlowClass, boolean>;
  trace: { from: string; to: string } | null;
  /** Fortschritt der verfolgten Einheit 0..1 (für das Seitenpanel). */
  onTraceProgress?: (p: number) => void;
  dimmed?: boolean;
}

export function FlowLayer({ views, filters, trace, onTraceProgress, dimmed }: FlowLayerProps) {
  const closeView = useNexus((s) => s.selection.level === 'equipment' || s.selection.level === 'component');
  const route = useMemo(() => (trace ? findRoute(trace.from, trace.to) : null), [trace]);
  const traced = useMemo(() => new Set(route ? route.edges.map((e) => EDGE_INDEX.get(e.id)!) : []), [route]);
  const stateKey = EDGE_LIST.map((e) => edgeState(e.zone, views)[0]).join('');
  const states = useMemo(() => EDGE_LIST.map((e) => edgeState(e.zone, views)), [stateKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const visibleEdges = useMemo(() => {
    const set = new Set<number>();
    LANES.forEach((l) => { if (filters[l.cls]) laneEdges(l).forEach((e) => set.add(EDGE_INDEX.get(e.id)!)); });
    return set;
  }, [filters]);

  return (
    <group>
      {EDGE_LIST.map((e, i) => {
        if (!visibleEdges.has(i) && !traced.has(i)) return null;
        const isTraced = traced.has(i);
        const st: FlowState = isTraced && states[i] === 'normal' ? 'active' : states[i];
        const pts = e.pts.map(([x, z]) => [x, Y - 0.08, z] as [number, number, number]);
        const faded = (route && !isTraced) || dimmed;
        return (
          <group key={e.id}>
            <Line points={pts} color={FLOW_COLOR[st]} lineWidth={isTraced ? 9 : 5} transparent opacity={faded ? 0.07 : 0.2} toneMapped={false} raycast={noRaycast} depthWrite={false} />
            <Line points={pts} color={FLOW_COLOR[st]} lineWidth={isTraced ? 3 : 1.6} transparent opacity={faded ? 0.3 : 0.95} toneMapped={false} raycast={noRaycast} />
          </group>
        );
      })}
      {/* In der Nahansicht einer Anlage verdecken die Flusseinheiten die Details – dort nur die Linien. */}
      {!closeView && <Particles states={states} traced={traced} filters={filters} />}
      {route && <TraceUnit edges={route.edges} states={states} onProgress={onTraceProgress} />}
      {route && route.nodes.map((id, i) => {
        const n = NODE_BY_ID[id];
        const end = i === 0 || i === route.nodes.length - 1;
        return (
          <mesh key={id} position={[n.pos[0], 0.1, n.pos[1]]} rotation={[-Math.PI / 2, 0, 0]} raycast={noRaycast}>
            <ringGeometry args={[end ? 1.1 : 0.7, end ? 1.5 : 0.95, 32]} />
            <meshBasicMaterial color={end ? '#ffffff' : FLOW_COLOR.active} toneMapped={false} side={THREE.DoubleSide} />
          </mesh>
        );
      })}
    </group>
  );
}
