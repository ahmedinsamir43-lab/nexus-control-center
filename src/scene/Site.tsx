/** Außenanlagen und Hallenboden: Grund, Straßen, Lkw, Bäume, Verwaltung, Fördertrassen. */
import { useMemo } from 'react';
import { Line } from '@react-three/drei';
import { SITE } from '../data/layout';
import { SC, buildSite, buildTrunkConveyors } from './geometry';
import { Boxes, CONE, noRaycast, rectPoints } from './primitives';

export function Site({ dimmed }: { dimmed: boolean }) {
  const site = useMemo(buildSite, []);
  const trunk = useMemo(buildTrunkConveyors, []);
  const foliage = useMemo(() => site.trees.filter((t) => t.c !== SC.trunk), [site]);
  const trunks = useMemo(() => site.trees.filter((t) => t.c === SC.trunk), [site]);
  const { x0, x1, z0, z1 } = SITE.bounds;
  const tint = dimmed ? 0.55 : 1;
  return (
    <group>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.02, 0]} raycast={noRaycast}>
        <planeGeometry args={[900, 900]} />
        <meshStandardMaterial color={SC.ground} roughness={1} />
      </mesh>
      <gridHelper args={[480, 96, '#13233d', '#0c1829']} position={[0, 0, 0]} raycast={noRaycast} />
      {/* Hallenboden */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[(x0 + x1) / 2, 0.012, (z0 + z1) / 2]} raycast={noRaycast}>
        <planeGeometry args={[x1 - x0 + 1.4, z1 - z0 + 1.4]} />
        <meshStandardMaterial color="#0a1524" roughness={0.9} />
      </mesh>
      <Line points={rectPoints(x0 - 0.7, x1 + 0.7, z0 - 0.7, z1 + 0.7, 0.03)} color="#2f5fa8" lineWidth={1.5} transparent opacity={0.8} raycast={noRaycast} />
      <Boxes items={site.ground} tint={tint} roughness={0.95} />
      <Boxes items={site.building} tint={tint} />
      <Boxes items={site.glow} tint={tint} basic />
      <Boxes items={site.trucks} tint={tint} roughness={0.55} />
      <Boxes items={trunks} tint={tint} />
      <Boxes items={foliage} tint={tint} geometry={CONE} roughness={0.95} />
      <Boxes items={trunk} tint={dimmed ? 0.6 : 1} />
    </group>
  );
}
