/**
 * Ein Lagerbereich als eigenes, anklickbares 3D-Objekt – mit seinen Anlagen und Komponenten.
 * Drilldown: Bereich → Anlage → Komponente. Das jeweils ausgewählte Objekt lässt Klicks
 * zu seinen Kindern durch, alles Nicht-Ausgewählte wird abgedunkelt.
 */
import { createContext, memo, useContext, useMemo, useRef, useState } from 'react';
import { useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import { Line } from '@react-three/drei';
import * as THREE from 'three';
import { EQUIPMENT_BY_ZONE, SITE, ZONE_BY_ID } from '../data/layout';
import type { ZoneView } from '../domain/selectors';
import type { ComponentDef, EquipmentDef, Status, ZoneDef, ZoneId } from '../domain/types';
import { C, STATUS_COLOR } from '../lib/colors';
import { utilColor } from '../components/ui';
import { fmtInt } from '../lib/format';
import { useNexus } from '../store/useNexus';
import { Agvs, BeltParcels, Crane, Forklifts, Garments, Robots, SorterParcels } from './Animated';
import { SC, buildEquipment } from './geometry';
import { Boxes, Label3D, isClick, noRaycast, rectPoints, setCursor } from './primitives';

export const ZoneViewsContext = createContext<Record<ZoneId, ZoneView> | null>(null);
export const LabelsContext = createContext(true);
/** false im Replay: dann zeigt die Szene keine Live-Störungen an Anlagen. */
export const LiveContext = createContext(true);

const DIM_ZONE = 0.36;
const DIM_EQUIPMENT = 0.6;

/** Anlagen, bei denen eine Auslastung aussagekräftig ist (nicht bei Regalen und dem Lagergrid selbst). */
const UTIL_EQUIPMENT = new Set<EquipmentDef['kind']>(['dock', 'conveyor', 'scanner', 'sorter', 'robots', 'ports', 'aisle', 'rail', 'vehicle', 'station', 'agv']);
const UTIL_COMPONENT = new Set<ComponentDef['kind']>(['drive', 'scanner', 'port', 'robot', 'lift', 'crane', 'buffer', 'gate', 'workplace']);

function UtilLine({ util, compact }: { util: number; compact?: boolean }) {
  const pct = Math.round(util * 100);
  return (
    <span className="mt-0.5 flex items-center gap-1.5 whitespace-nowrap pl-[15px] text-[12px] text-mute">
      <span className="relative block h-[5px] w-9 shrink-0 overflow-hidden rounded-full bg-[rgb(237_237_237_/_0.132)]" aria-hidden>
        <span className="absolute inset-y-0 left-0 rounded-full" style={{ width: `${pct}%`, background: utilColor(util) }} />
      </span>
      <span className="tnum">{compact ? `${pct} %` : `Auslastung ${pct} %`}</span>
    </span>
  );
}

function Chip({ status, title, sub, onClick, faded, strong, util, compact }: { status: Status; title: string; sub?: string; onClick?: () => void; faded?: boolean; strong?: boolean; util?: number; compact?: boolean }) {
  return (
    <button
      type="button"
      onClick={(e) => { e.stopPropagation(); onClick?.(); }}
      className="glass block cursor-pointer rounded-lg px-2.5 py-1 text-left leading-tight shadow-lg transition-opacity"
      style={{ opacity: faded ? 0.55 : 1, borderColor: strong ? C.cyan : status !== 'ok' ? `${STATUS_COLOR[status]}aa` : undefined }}
    >
      <span className="flex items-center gap-1.5 whitespace-nowrap text-[13px] font-semibold text-ink">
        <span className={status === 'critical' ? 'pulse' : ''} style={{ width: 9, height: 9, borderRadius: 9, background: STATUS_COLOR[status], boxShadow: `0 0 0 3px ${STATUS_COLOR[status]}33` }} />
        {title}
      </span>
      {sub && <span className="tnum block whitespace-nowrap pl-[15px] text-[12px] text-mute">{sub}</span>}
      {util !== undefined && <UtilLine util={util} compact={compact} />}
    </button>
  );
}

/* ---------- Komponenten-Marker ---------- */

function ComponentMarker({ c, selected, onSelect, showLabel }: { c: ComponentDef; selected: boolean; onSelect: () => void; showLabel: boolean }) {
  const status = useNexus((s) => s.sim.assets[c.id]?.status ?? 'ok');
  const live = useContext(LiveContext);
  const liveUtil = useNexus((s) => s.sim.assets[c.id]?.utilization);
  const util = live && UTIL_COMPONENT.has(c.kind) ? liveUtil : undefined;
  const compact = useThree((st) => st.size.height < 440 || st.size.width < 760);
  const gem = useRef<THREE.Mesh>(null);
  const [hover, setHover] = useState(false);
  useFrame(({ clock }) => {
    if (!gem.current) return;
    gem.current.position.y = 1.15 + Math.sin(clock.elapsedTime * 2 + c.pos[0]) * 0.08;
    gem.current.rotation.y = clock.elapsedTime * 0.9;
  });
  // Gestörte Komponenten bleiben auch ausgewählt in ihrer Statusfarbe (rot/orange) markiert.
  const color = status !== 'ok' ? STATUS_COLOR[status] : selected ? '#ffffff' : C.cyan;
  return (
    <group position={c.pos}>
      <mesh ref={gem} scale={selected || hover ? 1.35 : 1} raycast={noRaycast}>
        <octahedronGeometry args={[0.3, 0]} />
        <meshBasicMaterial color={color} toneMapped={false} />
      </mesh>
      <mesh position={[0, 0.55, 0]} raycast={noRaycast}>
        <boxGeometry args={[0.04, 1.1, 0.04]} />
        <meshBasicMaterial color={color} toneMapped={false} transparent opacity={0.7} />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.03, 0]} raycast={noRaycast}>
        <ringGeometry args={[0.42, selected ? 0.62 : 0.52, 28]} />
        <meshBasicMaterial color={color} toneMapped={false} side={THREE.DoubleSide} transparent opacity={0.9} />
      </mesh>
      {/* großzügige Trefferfläche */}
      <mesh
        position={[0, 0.7, 0]}
        onClick={(e) => { if (isClick(e)) { e.stopPropagation(); onSelect(); } }}
        onPointerOver={(e) => { e.stopPropagation(); setHover(true); setCursor(true); }}
        onPointerOut={() => { setHover(false); setCursor(false); }}
      >
        <sphereGeometry args={[0.85, 10, 8]} />
        <meshBasicMaterial transparent opacity={0} depthWrite={false} />
      </mesh>
      {(showLabel || hover || selected) && (
        <Label3D position={[0, 1.9, 0]} z={30}>
          <Chip status={status} title={c.name} onClick={onSelect} strong={selected} util={util} compact={compact} />
        </Label3D>
      )}
    </group>
  );
}

/* ---------- Anlage ---------- */

const EquipmentMesh = memo(function EquipmentMesh({ e, zoneActive, zoneTint }: { e: EquipmentDef; zoneActive: boolean; zoneTint: number }) {
  const selection = useNexus((s) => s.selection);
  const select = useNexus((s) => s.select);
  const live = useContext(LiveContext);
  const liveStatus = useNexus((s) => s.sim.assets[e.id]?.status ?? 'ok');
  const liveFaults = useNexus((s) => e.components.filter((c) => s.sim.assets[c.id]?.status !== 'ok').map((c) => c.id).join('|'));
  const status: Status = live ? liveStatus : 'ok';
  const faultedComponents = live ? liveFaults : '';
  // Auslastung an der Beschriftung – nur live (der Rückblick speichert keine Anlagenwerte) und nur, wo sie aussagekräftig ist.
  const liveUtil = useNexus((s) => s.sim.assets[e.id]?.utilization);
  const util = live && UTIL_EQUIPMENT.has(e.kind) ? liveUtil : undefined;
  const compact = useThree((st) => st.size.height < 440 || st.size.width < 760);
  const showLabels = useContext(LabelsContext);
  const [hover, setHover] = useState(false);
  const geo = useMemo(() => buildEquipment(e), [e]);
  const pulse = useRef<THREE.MeshBasicMaterial>(null);

  const isSelected = (selection.level === 'equipment' || selection.level === 'component') && selection.equipment === e.id;
  const otherSelected = zoneActive && (selection.level === 'equipment' || selection.level === 'component') && !isSelected;
  const selectedComponent = selection.level === 'component' && isSelected ? selection.component : null;
  const tint = otherSelected ? zoneTint * DIM_EQUIPMENT : zoneTint;
  const interactive = zoneActive && !isSelected;

  useFrame(({ clock }) => {
    if (pulse.current) pulse.current.opacity = status === 'critical' ? 0.1 + 0.1 * (0.5 + 0.5 * Math.sin(clock.elapsedTime * 4)) : 0.09;
  });

  const onSelectComponent = (id: string) => select({ level: 'component', zone: e.zone, equipment: e.id, component: id });
  const unitProps = { e, tint, interactive: isSelected, selectedComponent, onSelect: onSelectComponent };
  const handlers = interactive
    ? {
        onClick: (ev: ThreeEvent<MouseEvent>) => { if (isClick(ev)) { ev.stopPropagation(); select({ level: 'equipment', zone: e.zone, equipment: e.id }); } },
        onDoubleClick: (ev: ThreeEvent<MouseEvent>) => { ev.stopPropagation(); select({ level: 'equipment', zone: e.zone, equipment: e.id }, true); },
        onPointerOver: (ev: ThreeEvent<PointerEvent>) => { ev.stopPropagation(); setHover(true); setCursor(true); },
        onPointerOut: () => { setHover(false); setCursor(false); },
      }
    : { raycast: noRaycast };

  const box = useMemo<[number, number, number]>(() => [e.size[0] + 0.5, e.size[1] + 0.4, e.size[2] + 0.5], [e]);
  const frameGeo = useMemo(() => new THREE.EdgesGeometry(new THREE.BoxGeometry(...box)), [box]);
  const frame = isSelected ? C.cyan : status !== 'ok' ? STATUS_COLOR[status] : hover ? '#9fd0ff' : null;
  const moving = e.kind === 'robots' || e.kind === 'vehicle' || e.kind === 'agv';
  // Bewegte Einheiten (Roboter, Stapler, FTS) tragen ihren Marker selbst.
  const markers = e.components.filter((c) => !(moving && c.kind === 'robot') && c.kind !== 'crane');

  return (
    <group>
      <Boxes items={geo.boxes} tint={tint} />
      <Boxes items={geo.glow} tint={tint} basic />
      {e.kind === 'robots' && <Robots {...unitProps} />}
      {e.kind === 'aisle' && <Crane {...unitProps} />}
      {e.kind === 'rail' && <Garments e={e} tint={tint} />}
      {e.kind === 'vehicle' && <Forklifts {...unitProps} />}
      {e.kind === 'agv' && <Agvs {...unitProps} />}
      {e.kind === 'sorter' && <SorterParcels e={e} tint={tint} />}
      {(e.id.startsWith('pc-line') || e.id === 'pc-conv') && <BeltParcels e={e} tint={tint} />}

      <mesh position={e.pos} {...handlers}>
        <boxGeometry args={box} />
        <meshBasicMaterial transparent opacity={0} depthWrite={false} />
      </mesh>
      {frame && (
        <group position={e.pos}>
          {(status !== 'ok' || isSelected) && (
            <mesh raycast={noRaycast}>
              <boxGeometry args={box} />
              <meshBasicMaterial ref={pulse} color={status !== 'ok' ? STATUS_COLOR[status] : C.cyan} transparent opacity={0.09} depthWrite={false} toneMapped={false} />
            </mesh>
          )}
          <lineSegments geometry={frameGeo} raycast={noRaycast}>
            <lineBasicMaterial color={frame} toneMapped={false} />
          </lineSegments>
        </group>
      )}
      {/* Gestörte Komponenten bleiben auf jeder Zoomstufe sichtbar markiert. */}
      {!isSelected && faultedComponents && e.components.filter((c) => faultedComponents.split('|').includes(c.id) && !(moving && c.kind === 'robot') && c.kind !== 'crane').map((c) => (
        <FaultPin key={c.id} c={c} />
      ))}
      {isSelected && markers.map((c) => (
        <ComponentMarker key={c.id} c={c} selected={selectedComponent === c.id} onSelect={() => onSelectComponent(c.id)} showLabel={showLabels} />
      ))}
      {zoneActive && !isSelected && (showLabels || hover) && (
        <Label3D position={[e.pos[0], e.pos[1] + e.size[1] / 2 + 1.4, e.pos[2]]} z={20}>
          <Chip status={status} title={e.name} faded={otherSelected && !hover} onClick={() => select({ level: 'equipment', zone: e.zone, equipment: e.id })} util={util} compact={compact} />
        </Label3D>
      )}
    </group>
  );
});

function FaultPin({ c }: { c: ComponentDef }) {
  const status = useNexus((s) => s.sim.assets[c.id]?.status ?? 'ok');
  const ref = useRef<THREE.Mesh>(null);
  useFrame(({ clock }) => {
    if (!ref.current) return;
    const k = 1 + 0.25 * Math.sin(clock.elapsedTime * 5);
    ref.current.scale.setScalar(status === 'critical' ? k : 1);
  });
  return (
    <group position={c.pos}>
      <mesh ref={ref} position={[0, 1.6, 0]} raycast={noRaycast}>
        <octahedronGeometry args={[0.42, 0]} />
        <meshBasicMaterial color={STATUS_COLOR[status]} toneMapped={false} />
      </mesh>
      <mesh position={[0, 0.8, 0]} raycast={noRaycast}>
        <boxGeometry args={[0.05, 1.6, 0.05]} />
        <meshBasicMaterial color={STATUS_COLOR[status]} toneMapped={false} />
      </mesh>
    </group>
  );
}

/* ---------- Bereich ---------- */

export const Zone = memo(function Zone({ def }: { def: ZoneDef }) {
  const selection = useNexus((s) => s.selection);
  const select = useNexus((s) => s.select);
  const views = useContext(ZoneViewsContext);
  const showLabels = useContext(LabelsContext);
  // In kleinen Ansichten (Laptop, Störungsseite) nur der Bereichsname – sonst überdecken sich die Labels.
  const compact = useThree((st) => st.size.height < 440 || st.size.width < 760);
  const view = views?.[def.id];
  const status: Status = view?.st ?? 'ok';
  const [hover, setHover] = useState(false);
  const fill = useRef<THREE.MeshBasicMaterial>(null);

  const { x0, x1, z0, z1 } = def.rect;
  const w = x1 - x0;
  const d = z1 - z0;
  const cx = (x0 + x1) / 2;
  const cz = (z0 + z1) / 2;
  const selectedZone = selection.level === 'site' ? null : selection.zone;
  const active = selectedZone === def.id;
  const dimmed = selectedZone !== null && !active;
  const tint = dimmed ? DIM_ZONE : 1;

  useFrame(({ clock }) => {
    if (!fill.current) return;
    const base = status === 'critical' ? 0.16 : status === 'warn' ? 0.09 : hover ? 0.07 : 0;
    fill.current.opacity = (status === 'critical' ? base * (0.65 + 0.35 * Math.sin(clock.elapsedTime * 3.2)) : base) * (dimmed ? 0.5 : 1);
  });

  const outline = active ? C.cyan : status === 'critical' ? C.danger : status === 'warn' ? C.warn : hover ? '#7fc0ff' : '#737884';
  const walls = useMemo(() => {
    const items = [];
    const col = SC.steelDark;
    items.push({ p: [cx, 0.5, z0 + 0.12] as [number, number, number], s: [w, 1, 0.24] as [number, number, number], c: col });
    items.push({ p: [cx, 0.5, z1 - 0.12] as [number, number, number], s: [w, 1, 0.24] as [number, number, number], c: col });
    items.push({ p: [x0 + 0.12, 0.5, cz] as [number, number, number], s: [0.24, 1, d] as [number, number, number], c: col });
    items.push({ p: [x1 - 0.12, 0.5, cz] as [number, number, number], s: [0.24, 1, d] as [number, number, number], c: col });
    // Stützen an den Ecken bis zur Traufe
    for (const px of [x0 + 0.2, x1 - 0.2]) for (const pz of [z0 + 0.2, z1 - 0.2]) {
      items.push({ p: [px, def.height / 2, pz] as [number, number, number], s: [0.3, def.height, 0.3] as [number, number, number], c: SC.steel });
    }
    return items;
  }, [cx, cz, w, d, x0, x1, z0, z1, def.height]);

  const hull = useMemo(() => new THREE.EdgesGeometry(new THREE.BoxGeometry(w - 0.3, def.height, d - 0.3)), [w, d, def.height]);
  const northOuter = z0 === SITE.bounds.z0;
  const westOuter = x0 === SITE.bounds.x0;

  const handlers = !active
    ? {
        onClick: (e: ThreeEvent<MouseEvent>) => { if (isClick(e)) { e.stopPropagation(); select({ level: 'zone', zone: def.id }); } },
        onDoubleClick: (e: ThreeEvent<MouseEvent>) => { e.stopPropagation(); select({ level: 'zone', zone: def.id }, true); },
        onPointerOver: (e: ThreeEvent<PointerEvent>) => { e.stopPropagation(); setHover(true); setCursor(true); },
        onPointerOut: () => { setHover(false); setCursor(false); },
      }
    : { raycast: noRaycast };

  const sub = view ? `${fmtInt(view.tp)} ${def.unit} · ${Math.round(view.u * 100)} %` : undefined;

  return (
    <group>
      {/* Bodenplatte */}
      <mesh position={[cx, 0.02, cz]} rotation={[-Math.PI / 2, 0, 0]} raycast={noRaycast}>
        <planeGeometry args={[w, d]} />
        <meshStandardMaterial color={new THREE.Color(SC.floor).multiplyScalar(dimmed ? 0.55 : 1)} roughness={0.95} />
      </mesh>
      <mesh position={[cx, 0.035, cz]} rotation={[-Math.PI / 2, 0, 0]} raycast={noRaycast}>
        <planeGeometry args={[w - 0.6, d - 0.6]} />
        <meshBasicMaterial ref={fill} color={status === 'ok' ? '#3b8cff' : STATUS_COLOR[status]} transparent opacity={0} depthWrite={false} toneMapped={false} />
      </mesh>
      <Line points={rectPoints(x0 + 0.3, x1 - 0.3, z0 + 0.3, z1 - 0.3, 0.06)} color={outline} lineWidth={active ? 3 : status !== 'ok' ? 2.4 : 1.6} transparent opacity={dimmed ? 0.35 : 0.95} toneMapped={false} raycast={noRaycast} />
      <Boxes items={walls} tint={tint} />

      {/* Gebäudehülle als Cutaway: Rahmen überall, Glas nur an den hinteren Außenwänden */}
      <lineSegments geometry={hull} position={[cx, def.height / 2, cz]} raycast={noRaycast}>
        <lineBasicMaterial color={active ? C.cyan : '#6a6f79'} transparent opacity={dimmed ? 0.08 : active ? 0.5 : 0.2} toneMapped={false} />
      </lineSegments>
      {northOuter && (
        <mesh position={[cx, def.height / 2, z0 + 0.05]} raycast={noRaycast}>
          <planeGeometry args={[w, def.height]} />
          <meshStandardMaterial color="#aeb4c0" transparent opacity={dimmed ? 0.04 : 0.1} roughness={0.2} metalness={0.3} side={THREE.DoubleSide} depthWrite={false} />
        </mesh>
      )}
      {westOuter && (
        <mesh position={[x0 + 0.05, def.height / 2, cz]} rotation={[0, Math.PI / 2, 0]} raycast={noRaycast}>
          <planeGeometry args={[d, def.height]} />
          <meshStandardMaterial color="#aeb4c0" transparent opacity={dimmed ? 0.04 : 0.1} roughness={0.2} metalness={0.3} side={THREE.DoubleSide} depthWrite={false} />
        </mesh>
      )}

      {EQUIPMENT_BY_ZONE[def.id].map((e) => (
        <EquipmentMesh key={e.id} e={e} zoneActive={active} zoneTint={tint} />
      ))}

      {/* Trefferkörper des Bereichs – deaktiviert, sobald der Bereich ausgewählt ist */}
      <mesh position={[cx, def.height / 2, cz]} {...handlers}>
        <boxGeometry args={[w - 0.2, def.height, d - 0.2]} />
        <meshBasicMaterial transparent opacity={0} depthWrite={false} />
      </mesh>

      {!active && (showLabels || hover || status !== 'ok') && (
        <Label3D position={[cx, def.height + (def.height > 12 ? 1.5 : 2.5), cz]} z={20}>
          <Chip
            status={status}
            title={def.name}
            sub={dimmed || compact ? undefined : sub}
            faded={dimmed && !hover}
            onClick={() => select({ level: 'zone', zone: def.id })}
          />
        </Label3D>
      )}
    </group>
  );
});

export const zoneFocus = (id: ZoneId) => {
  const def = ZONE_BY_ID[id];
  const { x0, x1, z0, z1 } = def.rect;
  return { center: [(x0 + x1) / 2, def.height * 0.25, (z0 + z1) / 2] as [number, number, number], radius: Math.hypot(x1 - x0, z1 - z0) / 2 + def.height * 0.3 };
};
