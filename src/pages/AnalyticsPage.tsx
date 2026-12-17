/**
 * Analytics & KI: Assistent links, rechts Empfehlungen, Engpassprognose, Plan-Ist-Vergleich,
 * Anomalien, Trends und Schichtbericht. Alle Aussagen stammen aus `ai/analytics` (Demo-Daten).
 */
import { useCallback, useMemo, useState } from 'react';
import {
  bottleneckForecast, detectAnomalies, planVsActual, recommendations, shiftReport, trends, type ShiftReport,
} from '../ai/analytics';
import { AssistantPanel } from '../components/analytics/AssistantPanel';
import { ShiftReportPanel } from '../components/analytics/ShiftReportPanel';
import { AnomaliesPanel, ForecastPanel, PlanActualPanel, RecommendationsPanel, TrendsPanel } from '../components/analytics/panels';
import { PageHeader } from '../components/ui';
import { ZONE_IDS } from '../data/layout';
import type { SimState } from '../domain/types';
import { isActive } from '../sim/incidents';
import { useNexus } from '../store/useNexus';

/**
 * Schlüssel für die gedrosselte Analyse: alle 15 Simulationssekunden, sofort bei geänderten
 * Störungen (inklusive Status) oder geändertem Personalstand.
 */
const analysisKey = (sim: SimState): string => [
  Math.floor(sim.now / 15_000),
  sim.incidents.filter(isActive).map((i) => `${i.id}:${i.status}`).join(','),
  ZONE_IDS.map((id) => sim.zones[id].staffActual).join('.'),
].join('|');

/** Breites Raster ab 1760 px Fensterbreite, darunter zweispaltig mit festen Panelhöhen und Scrollen. */
const WIDE = 'min-[1760px]:h-auto';

export default function AnalyticsPage() {
  const sim = useNexus((s) => s.sim);
  const key = analysisKey(sim);

  // Die Prognose kostet einige Millisekunden – sie und die darauf aufbauenden Listen rechnen
  // deshalb auf einem Stand, der nur mit dem Schlüssel wechselt (ruhigere Anzeige, weniger Last).
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const frozen = useMemo(() => sim, [key]);
  const fc = useMemo(() => bottleneckForecast(frozen), [frozen]);
  const recs = useMemo(() => recommendations(frozen, fc), [frozen, fc]);
  const anomalies = useMemo(() => detectAnomalies(frozen), [frozen]);

  // Günstige Auswertungen laufen mit jedem Simulationsschritt mit.
  const trendList = useMemo(() => trends(sim), [sim]);
  const planActual = useMemo(() => planVsActual(sim), [sim]);

  const [report, setReport] = useState<ShiftReport | null>(null);
  const [expanded, setExpanded] = useState(false);
  const generate = useCallback(() => setReport(shiftReport(useNexus.getState().sim)), []);
  const toggleExpand = useCallback(() => setExpanded((v) => !v), []);

  return (
    <div className="flex h-full flex-col gap-3 p-3">
      <PageHeader
        title="Analytics & KI"
        subtitle="Assistent, Handlungsempfehlungen, Prognose und Auswertungen aus dem aktuellen Stand des Leitstands"
      />
      <div className="flex min-h-0 flex-1 gap-3">
        <AssistantPanel className="h-full w-[36%] min-w-[360px] max-w-[660px] shrink-0" />

        <div className="relative min-h-0 min-w-0 flex-1">
          <div className="scroll-y h-full">
            <div className="grid grid-cols-2 gap-3 min-[1760px]:h-full min-[1760px]:min-h-[800px] min-[1760px]:grid-cols-6 min-[1760px]:grid-rows-3">
              <RecommendationsPanel items={recs} className={`col-span-2 h-[390px] min-[1760px]:col-span-3 min-[1760px]:row-span-2 ${WIDE}`} />
              <ForecastPanel fc={fc} className={`col-span-2 h-[320px] min-[1760px]:col-span-3 ${WIDE}`} />
              <PlanActualPanel data={planActual} now={sim.now} className={`col-span-2 h-[300px] min-[1760px]:col-span-3 ${WIDE}`} />
              <AnomaliesPanel items={anomalies} className={`col-span-1 h-[330px] min-[1760px]:col-span-2 ${WIDE}`} />
              <TrendsPanel items={trendList} className={`col-span-1 h-[330px] min-[1760px]:col-span-2 ${WIDE}`} />
              <ShiftReportPanel
                report={report}
                onGenerate={generate}
                expanded={false}
                onToggleExpand={toggleExpand}
                className={`col-span-2 h-[340px] min-[1760px]:col-span-2 ${WIDE}`}
              />
            </div>
          </div>
          {expanded && report && (
            <div className="absolute inset-0 z-20">
              <ShiftReportPanel report={report} onGenerate={generate} expanded onToggleExpand={toggleExpand} className="h-full bg-card" />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
