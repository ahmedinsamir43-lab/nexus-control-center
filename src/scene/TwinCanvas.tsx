import { Canvas } from '@react-three/fiber';
import { TwinScene } from './TwinScene';
import { setCursor } from './primitives';

/** WebGL-Canvas des Digital Twin (eigener Chunk, enthält three.js). */
export default function TwinCanvas({ showFlow, onTraceProgress }: { showFlow: boolean; onTraceProgress?: (p: number) => void }) {
  return (
    <Canvas
      dpr={[1, 1.75]}
      camera={{ fov: 32, near: 1, far: 1200, position: [80, 110, 150] }}
      gl={{ antialias: true, powerPreference: 'high-performance' }}
      style={{ isolation: 'isolate' }}
      onPointerLeave={() => setCursor(false)}
    >
      <TwinScene showFlow={showFlow} onTraceProgress={onTraceProgress} />
    </Canvas>
  );
}
