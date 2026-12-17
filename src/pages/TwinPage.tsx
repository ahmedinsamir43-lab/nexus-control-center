/** 3D Lager: der Digital Twin in voller Größe mit Kontextpanel zur Auswahl. */
import { Boxes } from 'lucide-react';
import { DetailPanel, useSelectionTitle } from '../components/twin/DetailPanel';
import { TwinView } from '../components/twin/TwinView';
import { DemoTag, Panel } from '../components/ui';
import { useNexus } from '../store/useNexus';

const LEVEL_LABEL = { site: 'Ebene 1 · Gesamtlager', zone: 'Ebene 2 · Lagerbereich', equipment: 'Ebene 3 · Anlage', component: 'Ebene 4 · Komponente' };

export default function TwinPage() {
  const title = useSelectionTitle();
  const level = useNexus((s) => s.selection.level);
  return (
    <div className="flex h-full gap-3 p-3">
      <TwinView title="3D Lager – Digital Twin" className="min-w-0 flex-1" />
      <Panel title={title} icon={<Boxes />} action={<DemoTag />} className="w-[390px] shrink-0 max-[1500px]:w-[330px]" bodyClassName="flex flex-col">
        <div className="label mb-2 shrink-0">{LEVEL_LABEL[level]}</div>
        <div className="min-h-0 flex-1"><DetailPanel /></div>
      </Panel>
    </div>
  );
}
