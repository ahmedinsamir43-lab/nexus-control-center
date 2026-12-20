import { useLayoutEffect, useMemo, useRef, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import type { BoxItem } from './geometry';

const dummy = new THREE.Object3D();
const color = new THREE.Color();

/** Schaltet Raycasting für rein dekorative Objekte ab (spart Rechenzeit bei jeder Mausbewegung). */
export const noRaycast: THREE.Object3D['raycast'] = () => null;

const UNIT_BOX = new THREE.BoxGeometry(1, 1, 1);

/**
 * Viele Quader in einem Draw Call. `tint` (0..1) dunkelt die ganze Gruppe ab –
 * damit treten nicht ausgewählte Bereiche dezent zurück.
 */
export function Boxes({
  items, tint = 1, basic = false, roughness = 0.74, metalness = 0.12, geometry = UNIT_BOX,
}: {
  items: BoxItem[];
  tint?: number;
  basic?: boolean;
  roughness?: number;
  metalness?: number;
  geometry?: THREE.BufferGeometry;
}) {
  const ref = useRef<THREE.InstancedMesh>(null);
  useLayoutEffect(() => {
    const m = ref.current;
    if (!m) return;
    items.forEach((it, i) => {
      dummy.position.set(it.p[0], it.p[1], it.p[2]);
      dummy.scale.set(it.s[0], it.s[1], it.s[2]);
      dummy.rotation.set(it.rx ?? 0, it.ry ?? 0, it.rz ?? 0);
      dummy.updateMatrix();
      m.setMatrixAt(i, dummy.matrix);
      m.setColorAt(i, color.set(it.c));
    });
    m.instanceMatrix.needsUpdate = true;
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
  }, [items]);
  const tintColor = useMemo(() => new THREE.Color(tint, tint, tint), [tint]);
  if (!items.length) return null;
  return (
    <instancedMesh key={items.length} ref={ref} args={[geometry, undefined, items.length]} frustumCulled={false} raycast={noRaycast}>
      {basic ? (
        <meshBasicMaterial color={tintColor} toneMapped={false} />
      ) : (
        <meshStandardMaterial color={tintColor} roughness={roughness} metalness={metalness} />
      )}
    </instancedMesh>
  );
}

export const CONE = new THREE.ConeGeometry(0.5, 1, 7);

/** Rechteck als Linienzug in der Bodenebene. */
export const rectPoints = (x0: number, x1: number, z0: number, z1: number, y: number): [number, number, number][] => [
  [x0, y, z0], [x1, y, z0], [x1, y, z1], [x0, y, z1], [x0, y, z0],
];

/** Klick von Kamerafahrt unterscheiden: nur werten, wenn die Maus kaum bewegt wurde. */
export const isClick = (e: { delta: number }) => e.delta < 6;

export const setCursor = (pointer: boolean) => {
  document.body.style.cursor = pointer ? 'pointer' : '';
};

/* ---------- HTML-Label im 3D-Raum ---------- */

const _labelPos = new THREE.Vector3();

/**
 * Überlappungsfreie Beschriftungen: Jede Beschriftung meldet ihre Bildschirmlage an.
 * Eine Beschriftung mit niedrigerem Rang weicht denen mit höherem Rang aus – nach oben, unten oder zur Seite,
 * je nachdem, wo der nächste freie Platz innerhalb der Ansicht liegt (Stand des vorigen Bildes – eine
 * Bildverzögerung ist nicht sichtbar). Rang: Ebene, dann Nähe zur Kamera.
 */
interface LabelBox { x: number; y: number; w: number; h: number; rank: number; id: number; visible: boolean }
const labelBoxes = new Map<HTMLElement, Map<number, LabelBox>>();
let labelSeq = 0;
const GAP = 3;
const MAX_SHIFT_Y = 120;
const MAX_SHIFT_X = 260;

function avoidOverlap(own: LabelBox, others: Iterable<LabelBox>, rawX: number, rawY: number, viewW: number, viewH: number): { x: number; y: number } {
  const higher: LabelBox[] = [];
  for (const o of others) {
    if (o.visible && o.id !== own.id && (o.rank > own.rank || (o.rank === own.rank && o.id < own.id))) higher.push(o);
  }
  /** Verdeckte Fläche durch höherrangige Beschriftungen an dieser Stelle (0 = frei). */
  const covered = (x: number, y: number) => {
    let a = 0;
    for (const o of higher) {
      const ox = (o.w + own.w) / 2 + GAP - Math.abs(o.x - x);
      const oy = (o.h + own.h) / 2 + GAP - Math.abs(o.y - y);
      if (ox > 0.5 && oy > 0.5) a += ox * oy;
    }
    return a;
  };
  const rawCover = covered(rawX, rawY);
  if (rawCover === 0) return { x: rawX, y: rawY };
  // Ausweichen nur innerhalb der Ansicht – sonst würde die Beschriftung am Rand abgeschnitten.
  const inside = (x: number, y: number) => x - own.w / 2 >= 0 && x + own.w / 2 <= viewW && y - own.h / 2 >= 0 && y + own.h / 2 <= viewH;
  // Bewertung: zuerst möglichst wenig verdeckt, dann möglichst nah an der eigentlichen Stelle.
  let best = { x: rawX, y: rawY };
  let bestScore = rawCover * 4;
  const consider = (x: number, y: number) => {
    if (Math.abs(x - rawX) > MAX_SHIFT_X || Math.abs(y - rawY) > MAX_SHIFT_Y || !inside(x, y)) return;
    const score = covered(x, y) * 4 + Math.hypot(x - rawX, y - rawY);
    if (score < bestScore) { best = { x, y }; bestScore = score; }
  };
  // Kandidaten: über, unter, neben und schräg neben jeder höherrangigen Beschriftung.
  for (const o of higher) {
    const dy = (o.h + own.h) / 2 + GAP;
    const dx = (o.w + own.w) / 2 + GAP;
    consider(rawX, o.y - dy);
    consider(rawX, o.y + dy);
    consider(o.x - dx, rawY);
    consider(o.x + dx, rawY);
    consider(o.x - dx, o.y - dy);
    consider(o.x + dx, o.y - dy);
    consider(o.x - dx, o.y + dy);
    consider(o.x + dx, o.y + dy);
  }
  return best;
}

/**
 * Schlanker Ersatz für drei/Html: rendert React-Inhalt als DOM-Element über dem Canvas und
 * führt ihn pro Frame der projizierten 3D-Position nach. Der DOM-Root wird zeitversetzt
 * abgebaut, damit React 19 beim Entfernen eines Labels keinen synchronen Unmount meldet.
 */
export function Label3D({ position, z = 20, children }: { position: [number, number, number]; z?: number; children: ReactNode }) {
  const anchor = useRef<THREE.Group>(null);
  const el = useRef<HTMLDivElement | null>(null);
  const root = useRef<Root | null>(null);
  const box = useRef<LabelBox>({ x: 0, y: 0, w: 0, h: 0, rank: 0, id: ++labelSeq, visible: false });
  const gl = useThree((s) => s.gl);

  useLayoutEffect(() => {
    const parent = gl.domElement.parentElement;
    if (!parent) return;
    const div = document.createElement('div');
    div.style.cssText = 'position:absolute;left:0;top:0;display:none;will-change:transform;';
    parent.appendChild(div);
    const r = createRoot(div);
    el.current = div;
    root.current = r;
    let boxes = labelBoxes.get(parent);
    if (!boxes) labelBoxes.set(parent, (boxes = new Map()));
    const own = box.current;
    boxes.set(own.id, own);
    return () => {
      el.current = null;
      root.current = null;
      boxes.delete(own.id);
      if (!boxes.size) labelBoxes.delete(parent);
      div.remove();
      setTimeout(() => r.unmount(), 0);
    };
  }, [gl]);

  useLayoutEffect(() => {
    root.current?.render(<>{children}</>);
  });

  useFrame(({ camera, size }) => {
    const div = el.current;
    const a = anchor.current;
    if (!div || !a) return;
    a.getWorldPosition(_labelPos);
    const dist = _labelPos.distanceTo(camera.position);
    _labelPos.project(camera);
    const visible = _labelPos.z > -1 && _labelPos.z < 1 && Math.abs(_labelPos.x) < 1.15 && Math.abs(_labelPos.y) < 1.15;
    const own = box.current;
    if (!visible) {
      own.visible = false;
      if (div.style.display !== 'none') div.style.display = 'none';
      return;
    }
    const rawX = (_labelPos.x * 0.5 + 0.5) * size.width;
    const rawY = (-_labelPos.y * 0.5 + 0.5) * size.height;
    if (div.style.display !== 'block') div.style.display = 'block';
    own.rank = z * 1000 + Math.max(0, 999 - Math.round(dist));
    own.w = div.offsetWidth;
    own.h = div.offsetHeight;
    const boxes = div.parentElement ? labelBoxes.get(div.parentElement) : undefined;
    const { x, y } = boxes ? avoidOverlap(own, boxes.values(), rawX, rawY, size.width, size.height) : { x: rawX, y: rawY };
    own.x = x;
    own.y = y;
    own.visible = own.w > 0;
    div.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) translate(-50%, -50%)`;
    div.style.zIndex = String(own.rank);
  });

  return <group ref={anchor} position={position} />;
}
