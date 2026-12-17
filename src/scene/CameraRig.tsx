/**
 * Kamerasteuerung: OrbitControls (drehen, verschieben, zoomen) plus weiche Kamerafahrten
 * zu Bereich, Anlage oder Komponente. Eine Nutzereingabe bricht die laufende Fahrt ab.
 */
import { useEffect, useLayoutEffect, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import * as THREE from 'three';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import { ASSET_BY_ID, EQUIPMENT_BY_ID, ZONE_BY_ID } from '../data/layout';
import type { Selection } from '../domain/types';
import { useNexus } from '../store/useNexus';
import { zoneFocus } from './Zone';

const DEFAULT_AZIMUTH = THREE.MathUtils.degToRad(27);
const POLAR = { site: 50, zone: 47, equipment: 52, component: 56 };
const MIN_DIST = 7;
const MAX_DIST = 340;

type Focus = { center: THREE.Vector3; half: [number, number, number]; level: keyof typeof POLAR; pad: number; min: number };

/** Mittelpunkt und halbe Ausdehnung des Objekts, das die Kamera vollständig zeigen soll. */
function focusOf(sel: Selection, closeUp: boolean): Focus {
  if (sel.level === 'site') {
    // Gebäude samt Rampen und Lkw-Stellplätzen
    return { center: new THREE.Vector3(1, 4, -1), half: [69, 6, 38], level: 'site', pad: 1.1, min: 60 };
  }
  if (sel.level === 'zone') {
    const z = ZONE_BY_ID[sel.zone];
    const f = zoneFocus(sel.zone);
    const { x0, x1, z0, z1 } = z.rect;
    return { center: new THREE.Vector3(...f.center), half: [(x1 - x0) / 2, z.height / 2, (z1 - z0) / 2], level: 'zone', pad: closeUp ? 0.98 : 1.5, min: 24 };
  }
  if (sel.level === 'equipment') {
    const e = EQUIPMENT_BY_ID[sel.equipment];
    return { center: new THREE.Vector3(e.pos[0], e.pos[1] * 0.6, e.pos[2]), half: [e.size[0] / 2, e.size[1] / 2, e.size[2] / 2], level: 'equipment', pad: closeUp ? 1.35 : 1.9, min: 16 };
  }
  const c = ASSET_BY_ID[sel.component].component!;
  return { center: new THREE.Vector3(...c.pos), half: [2.5, 1.5, 2.5], level: 'component', pad: 2.2, min: 24 };
}

const _fwd = new THREE.Vector3();
const _right = new THREE.Vector3();
const _up = new THREE.Vector3();
const _corner = new THREE.Vector3();

const _rel = new THREE.Vector3();
const SIGNS = [-1, 1] as const;

/**
 * Passt den Quader `half` um `boxCenter` bei gegebener Blickrichtung ins Bild ein. Wegen der
 * Perspektive erscheinen kameranahe Ecken größer – deshalb wird der Zielpunkt in wenigen
 * Schritten so verschoben, dass der Quader mittig sitzt, und der Abstand dazu neu bestimmt.
 */
function fitView(boxCenter: THREE.Vector3, half: [number, number, number], polar: number, az: number, fovDeg: number, aspect: number): { target: THREE.Vector3; dist: number } {
  _fwd.set(-Math.sin(polar) * Math.sin(az), -Math.cos(polar), -Math.sin(polar) * Math.cos(az));
  _right.crossVectors(_fwd, THREE.Object3D.DEFAULT_UP);
  if (_right.lengthSq() < 1e-6) _right.set(1, 0, 0);
  _right.normalize();
  _up.crossVectors(_right, _fwd).normalize();
  const tv = Math.tan(THREE.MathUtils.degToRad(fovDeg) / 2);
  const th = tv * Math.max(0.2, aspect);
  const target = boxCenter.clone();
  let dist = 1;
  for (let it = 0; it < 6; it++) {
    _rel.copy(boxCenter).sub(target);
    let d = 0;
    for (const sx of SIGNS) for (const sy of SIGNS) for (const sz of SIGNS) {
      _corner.set(sx * half[0], sy * half[1], sz * half[2]).add(_rel);
      const depth = _corner.dot(_fwd);
      d = Math.max(d, Math.abs(_corner.dot(_right)) / th - depth, Math.abs(_corner.dot(_up)) / tv - depth);
    }
    dist = d;
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const sx of SIGNS) for (const sy of SIGNS) for (const sz of SIGNS) {
      _corner.set(sx * half[0], sy * half[1], sz * half[2]).add(_rel);
      const w = d + _corner.dot(_fwd);
      const x = _corner.dot(_right) / (w * th);
      const y = _corner.dot(_up) / (w * tv);
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    }
    // Bildmitte des Quaders in die Bildmitte schieben
    target.addScaledVector(_right, ((x0 + x1) / 2) * d * th * 0.9).addScaledVector(_up, ((y0 + y1) / 2) * d * tv * 0.9);
  }
  return { target, dist };
}

export function CameraRig() {
  const controls = useRef<OrbitControlsImpl>(null);
  const camera = useThree((s) => s.camera);
  const aspect = useThree((s) => s.size.width / Math.max(1, s.size.height));
  const aspectRef = useRef(aspect);
  aspectRef.current = aspect;
  const cam = useNexus((s) => s.camera);
  const viewMode = useNexus((s) => s.viewMode);
  const autoRotate = useNexus((s) => s.autoRotate);
  const goal = useRef({ pos: new THREE.Vector3(), target: new THREE.Vector3(), active: false });

  const computeGoal = (type: 'reset' | 'zoomIn' | 'zoomOut' | 'focus') => {
    const c = controls.current;
    if (!c) return;
    const st = useNexus.getState();
    const offset = camera.position.clone().sub(c.target);
    if (type === 'zoomIn' || type === 'zoomOut') {
      const len = THREE.MathUtils.clamp(offset.length() * (type === 'zoomIn' ? 0.7 : 1.43), MIN_DIST, MAX_DIST);
      goal.current.target.copy(c.target);
      goal.current.pos.copy(c.target).add(offset.setLength(len));
      return;
    }
    const f = focusOf(st.selection, st.closeUp);
    const azimuth = type === 'reset' || offset.lengthSq() < 1 ? DEFAULT_AZIMUTH : Math.atan2(offset.x, offset.z);
    const polar = st.viewMode === '2d' ? 0.0015 : THREE.MathUtils.degToRad(POLAR[f.level]);
    const az = st.viewMode === '2d' ? 0 : azimuth;
    const fov = (camera as THREE.PerspectiveCamera).fov ?? 32;
    const fit = fitView(f.center, f.half, polar, az, fov, aspectRef.current);
    const dist = THREE.MathUtils.clamp(Math.max(f.min, fit.dist * f.pad), MIN_DIST, MAX_DIST);
    goal.current.target.copy(fit.target);
    goal.current.pos.set(
      fit.target.x + dist * Math.sin(polar) * Math.sin(az),
      fit.target.y + dist * Math.cos(polar),
      fit.target.z + dist * Math.sin(polar) * Math.cos(az),
    );
  };

  // Beim ersten Aufbau ohne Fahrt direkt auf die Zielposition springen.
  useLayoutEffect(() => {
    const c = controls.current;
    if (!c) return;
    camera.position.set(80, 110, 150);
    c.target.set(0, 0, 0);
    computeGoal('reset');
    camera.position.copy(goal.current.pos);
    c.target.copy(goal.current.target);
    c.update();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    computeGoal(cam.type);
    goal.current.active = true;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cam.nonce]);

  // Ändert sich das Seitenverhältnis (Vollbild, Fenstergröße), wird die Ansicht neu eingepasst.
  const lastAspect = useRef(aspect);
  useEffect(() => {
    if (Math.abs(aspect - lastAspect.current) / lastAspect.current < 0.03) return;
    lastAspect.current = aspect;
    computeGoal('focus');
    goal.current.active = true;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aspect]);

  useFrame((_, dt) => {
    const c = controls.current;
    if (!c) return;
    const g = goal.current;
    if (g.active) {
      const k = 1 - Math.exp(-Math.min(dt, 0.1) * 4.4);
      camera.position.lerp(g.pos, k);
      c.target.lerp(g.target, k);
      if (camera.position.distanceToSquared(g.pos) < 0.01 && c.target.distanceToSquared(g.target) < 0.01) g.active = false;
    }
    c.update();
  });

  return (
    <OrbitControls
      ref={controls}
      makeDefault
      enableDamping
      dampingFactor={0.14}
      minDistance={MIN_DIST}
      maxDistance={MAX_DIST}
      maxPolarAngle={THREE.MathUtils.degToRad(84)}
      enableRotate={viewMode === '3d'}
      autoRotate={autoRotate && viewMode === '3d'}
      autoRotateSpeed={0.55}
      zoomSpeed={0.9}
      mouseButtons={{ LEFT: viewMode === '3d' ? THREE.MOUSE.ROTATE : THREE.MOUSE.PAN, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN }}
      onStart={() => { goal.current.active = false; }}
    />
  );
}
