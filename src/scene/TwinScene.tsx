/** Die komplette 3D-Szene des Digital Twin. */
import { useMemo } from 'react';
import { ZONES } from '../data/layout';
import { currentFlowFrame, useNexus } from '../store/useNexus';
import { CameraRig } from './CameraRig';
import { FlowLayer } from './FlowLayer';
import { Site } from './Site';
import { LabelsContext, LiveContext, Zone, ZoneViewsContext } from './Zone';

export function TwinScene({ showFlow, onTraceProgress }: { showFlow: boolean; onTraceProgress?: (p: number) => void }) {
  const sim = useNexus((s) => s.sim);
  const flow = useNexus((s) => s.flow);
  const scenario = useNexus((s) => s.scenario);
  const showLabels = useNexus((s) => s.showLabels);
  const zoneSelected = useNexus((s) => s.selection.level !== 'site');
  const frame = useMemo(() => currentFlowFrame({ sim, flow, scenario }), [sim, flow, scenario]);

  return (
    <>
      <color attach="background" args={['#0d0d0f']} />
      <fog attach="fog" args={['#0d0d0f', 230, 620]} />
      <hemisphereLight args={['#e2e4ea', '#111113', 1.15]} />
      <directionalLight position={[-70, 140, 60]} intensity={2.1} color="#ffffff" />
      <directionalLight position={[90, 60, -80]} intensity={0.7} color="#aab4c4" />
      <CameraRig />
      <Site dimmed={zoneSelected} />
      <ZoneViewsContext.Provider value={frame.zones}>
        <LabelsContext.Provider value={showLabels}>
          <LiveContext.Provider value={frame.live}>
            {ZONES.map((z) => <Zone key={z.id} def={z} />)}
          </LiveContext.Provider>
        </LabelsContext.Provider>
      </ZoneViewsContext.Provider>
      {showFlow && <FlowLayer views={frame.zones} filters={flow.filters} trace={flow.trace} onTraceProgress={onTraceProgress} dimmed={false} />}
    </>
  );
}
