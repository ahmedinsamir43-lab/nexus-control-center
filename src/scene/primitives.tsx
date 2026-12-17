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
      dummy.rotation.set(0, it.ry ?? 0, 0);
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
 * Schlanker Ersatz für drei/Html: rendert React-Inhalt als DOM-Element über dem Canvas und
 * führt ihn pro Frame der projizierten 3D-Position nach. Der DOM-Root wird zeitversetzt
 * abgebaut, damit React 19 beim Entfernen eines Labels keinen synchronen Unmount meldet.
 */
export function Label3D({ position, z = 20, children }: { position: [number, number, number]; z?: number; children: ReactNode }) {
  const anchor = useRef<THREE.Group>(null);
  const el = useRef<HTMLDivElement | null>(null);
  const root = useRef<Root | null>(null);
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
    return () => {
      el.current = null;
      root.current = null;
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
    if (!visible) {
      if (div.style.display !== 'none') div.style.display = 'none';
      return;
    }
    const x = (_labelPos.x * 0.5 + 0.5) * size.width;
    const y = (-_labelPos.y * 0.5 + 0.5) * size.height;
    div.style.display = 'block';
    div.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) translate(-50%, -50%)`;
    div.style.zIndex = String(z * 1000 + Math.max(0, 999 - Math.round(dist)));
  });

  return <group ref={anchor} position={position} />;
}
