/**
 * Kontextpanel zur Auswahl im 3D-Modell: Standort → Bereich → Anlage → Komponente.
 * Zeigt nur die Kennzahlen, die zur aktuellen Ebene gehören.
 */
import { useMemo } from 'react';
import { ChevronRight, TriangleAlert } from 'lucide-react';
import { ASSET_BY_ID, EQUIPMENT_BY_ID, EQUIPMENT_BY_ZONE, SYSTEM_LABEL, ZONES, ZONE_BY_ID } from '../../data/layout';
import { FLOW_LABEL, FLOW_UNIT } from '../../data/flows';
import type { FlowClass, ZoneId } from '../../domain/types';
import { GRADE_LABEL, QC_STATION_COUNT, findingStats, qcStaffed, type QcGrade } from '../../domain/returnsQc';
import { CHANNEL_COLOR, C } from '../../lib/colors';
import { fmt1, fmtDateTime, fmtInt, fmtPct, fmtShare } from '../../lib/format';
import { useNexus } from '../../store/useNexus';
import { LineChart, StackBar } from '../charts';
import { Meter, PriorityBadge, Stat, StatusDot, StatusTag, cx, utilColor } from '../ui';

const CLASSES: FlowClass[] = ['inbound', 'online', 'store', 'returns', 'transfer'];

function Row({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick} className="row-hover flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left">
      {children}
      <ChevronRight className="size-4 shrink-0 text-dim" aria-hidden />
    </button>
  );
}

function SiteDetail() {
  const zones = useNexus((s) => s.sim.zones);
  const selectZone = useNexus((s) => s.selectZone);
  return (
    <div className="flex h-full min-h-0 flex-col">
      <p className="label mb-2 shrink-0">Zehn Lagerbereiche. Ein Klick wählt den Bereich im Modell aus, ein Doppelklick im Modell zoomt hinein.</p>
      <ul className="scroll-y -mx-2 flex-1 space-y-0.5">
        {ZONES.map((z) => {
          const st = zones[z.id];
          return (
            <li key={z.id}>
              <Row onClick={() => selectZone(z.id)}>
                <StatusDot status={st.status} pulse />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{z.name}</span>
                  <span className="label tnum block truncate">{fmtInt(st.throughput * z.unitFactor)} {z.unit}</span>
                </span>
                <span className="w-24 shrink-0"><Meter value={st.utilization} color={utilColor(st.utilization)} right={fmtPct(st.utilization * 100, 0)} /></span>
              </Row>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function IncidentNote({ assetIds }: { assetIds: string[] }) {
  const incidents = useNexus((s) => s.sim.incidents);
  const selectIncident = useNexus((s) => s.selectIncident);
  const setView = useNexus((s) => s.setView);
  const list = incidents.filter((i) => i.status !== 'resolved' && (assetIds.includes(i.assetId) || assetIds.includes(i.equipmentId)));
  if (!list.length) return null;
  return (
    <ul className="space-y-1.5">
      {list.map((i) => (
        <li key={i.id}>
          <button
            type="button"
            onClick={() => { selectIncident(i.id); setView('incidents'); }}
            className="flex w-full items-start gap-2 rounded-lg border px-2.5 py-2 text-left hover:bg-[rgb(237_237_237_/_0.036)]"
            style={{ borderColor: i.planned ? 'var(--color-line2)' : 'rgb(240 68 82 / 0.5)' }}
          >
            <TriangleAlert className="mt-0.5 size-4 shrink-0" style={{ color: i.planned ? C.maint : C.danger }} aria-hidden />
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-2"><span className="truncate font-medium">{i.title}</span><PriorityBadge priority={i.priority} planned={i.planned} /></span>
              <span className="label block">{i.id} · Kapazität −{Math.round(i.impact * 100)} % · {fmtInt(i.affectedOrders)} Aufträge betroffen</span>
            </span>
            <ChevronRight className="mt-0.5 size-4 shrink-0 text-dim" aria-hidden />
          </button>
        </li>
      ))}
    </ul>
  );
}

function ZoneDetail({ zone }: { zone: ZoneId }) {
  const z = useNexus((s) => s.sim.zones[zone]);
  const assets = useNexus((s) => s.sim.assets);
  const history = useNexus((s) => s.sim.history);
  const select = useNexus((s) => s.select);
  const def = ZONE_BY_ID[zone];
  const series = useMemo(() => history.slice(-60).map((h) => h.zones[zone].u * 100), [history, zone]);
  const labels = useMemo(() => history.slice(-60).map((h) => new Date(h.t).toTimeString().slice(0, 5)), [history]);
  const queued = CLASSES.filter((c) => z.rate[c] > 0.5 || z.queue[c] > 0.5);
  return (
    <div className="scroll-y -mr-2 flex h-full flex-col gap-3 pr-2">
      <p className="label">{def.description}</p>
      <div className="grid grid-cols-2 gap-x-4 gap-y-3">
        <Stat label="Durchsatz" value={fmtInt(z.throughput * def.unitFactor)} unit={def.unit} size="md" />
        <Stat label="Auslastung" value={fmtPct(z.utilization * 100, 0)} size="md" sub={`Kapazität ${fmtInt(z.effCapacity * def.unitFactor)} ${def.unit}`} />
        <Stat label="Rückstau" value={fmtInt(z.backlog * def.unitFactor)} unit={def.unit.replace('/h', '')} size="md" />
        <Stat label="Personal Ist / Plan" value={`${z.staffActual} / ${z.staffPlan}`} size="md" />
      </div>
      <IncidentNote assetIds={EQUIPMENT_BY_ZONE[zone].map((e) => e.id)} />
      <div>
        <div className="label mb-1">Materialflüsse durch den Bereich</div>
        <ul className="space-y-1 text-[13px]">
          {queued.map((c) => (
            <li key={c} className="flex items-center gap-2">
              <span className="size-2.5 shrink-0 rounded-full" style={{ background: CHANNEL_COLOR[c] }} />
              <span className="min-w-0 flex-1 truncate">{FLOW_LABEL[c]}</span>
              <span className="tnum text-mute">{fmtInt(z.rate[c])} {FLOW_UNIT[c]}/h</span>
              <span className={cx('tnum w-24 text-right', z.queue[c] > 1 ? 'text-ink' : 'text-dim')}>{z.queue[c] > 1 ? `${fmtInt(z.queue[c])} im Stau` : 'kein Stau'}</span>
            </li>
          ))}
        </ul>
      </div>
      <div>
        <div className="label">Auslastung, letzte 60 Minuten</div>
        <LineChart height={110} series={[{ name: 'Auslastung', color: C.primary, data: series, area: true }]} labels={labels} format={(v) => fmtPct(v, 0)} yMin={0} yMax={100} yTicks={2} />
      </div>
      <div>
        <div className="label mb-1">Anlagen im Bereich</div>
        <ul className="-mx-2 space-y-0.5">
          {EQUIPMENT_BY_ZONE[zone].map((e) => {
            const a = assets[e.id];
            return (
              <li key={e.id}>
                <Row onClick={() => select({ level: 'equipment', zone, equipment: e.id })}>
                  <StatusDot status={a.status} pulse />
                  <span className="min-w-0 flex-1 truncate">{e.name}</span>
                  <span className="tnum shrink-0 text-mute">{fmtPct(a.utilization * 100, 0)}</span>
                </Row>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}

/** Farben der Einstufung – dieselben wie auf der Retourenseite und an den Behältern im 3D-Modell. */
const GRADE_COLOR: Record<QcGrade, string> = { A: CHANNEL_COLOR.returns, B: C.cyan, S: C.dim };

/**
 * Qualitätsbefunde im 3D-Modell: Ergebnis der Prüfung und die Befunde des Tages.
 * An der Qualitätsprüfung alle Befunde, am Sperrlager nur die Sperrgründe. Ohne Personenbezug.
 */
function QualityNote({ blockedOnly }: { blockedOnly: boolean }) {
  const sim = useNexus((s) => s.sim);
  const setView = useNexus((s) => s.setView);
  const setReturnsTab = useNexus((s) => s.setReturnsTab);
  const r = sim.returns;
  const findings = useMemo(() => findingStats(sim).filter((f) => !blockedOnly || f.blocking), [sim, blockedOnly]);
  const grades = [
    { grade: 'A' as const, value: r.gradeA }, { grade: 'B' as const, value: r.gradeB }, { grade: 'S' as const, value: r.blocked },
  ];
  const max = Math.max(1, ...findings.map((f) => f.count));
  const blockedToday = (r.processedToday * r.blocked) / 100;
  return (
    <div className="rounded-lg border border-line bg-raise/40 px-3 py-2.5">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-[13.5px] font-semibold">{blockedOnly ? 'Sperrgründe heute' : 'Qualitätsbefunde heute'}</span>
        <span className="label">{blockedOnly ? `≈ ${fmtInt(blockedToday)} gesperrt` : `${qcStaffed(sim)} von ${QC_STATION_COUNT} Plätzen besetzt`}</span>
      </div>
      {!blockedOnly && (
        <>
          <div className="mt-2"><StackBar height={10} segments={grades.map((g) => ({ label: GRADE_LABEL[g.grade], value: g.value, color: GRADE_COLOR[g.grade] }))} /></div>
          <ul className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-[12.5px]">
            {grades.map((g) => (
              <li key={g.grade} className="flex items-center gap-1.5">
                <span className="size-2.5 rounded-full" style={{ background: GRADE_COLOR[g.grade] }} aria-hidden />
                <span className="text-mute">{GRADE_LABEL[g.grade]}</span>
                <span className="tnum font-semibold">{fmtPct(g.value)}</span>
              </li>
            ))}
          </ul>
        </>
      )}
      {r.processedToday < 1 ? (
        <p className="mt-2 text-[13px] text-mute">Heute ist noch keine Retoure geprüft.</p>
      ) : (
        <ul className="mt-2 space-y-1.5">
          {findings.map((f) => (
            <li key={f.key}>
              <div className="flex items-baseline justify-between gap-2 text-[13px]">
                <span className="truncate">{f.label}{!blockedOnly && <span className="label ml-1.5">{fmtShare(f.share)}</span>}</span>
                <span className="tnum shrink-0 font-semibold">{fmtInt(f.count)}</span>
              </div>
              <div className="mt-0.5 h-1 w-full rounded-full bg-[rgb(237_237_237_/_0.084)]">
                <div className="h-full rounded-full" style={{ width: `${(f.count / max) * 100}%`, background: f.blocking ? GRADE_COLOR.S : GRADE_COLOR.B }} />
              </div>
            </li>
          ))}
        </ul>
      )}
      <button type="button" className="btn mt-2.5 !h-[26px] !px-2 text-[12.5px]" onClick={() => { setReturnsTab('qc'); setView('returns'); }}>
        Qualitätsprüfung öffnen
      </button>
    </div>
  );
}

function AssetDetail({ assetId }: { assetId: string }) {
  const ref = ASSET_BY_ID[assetId];
  const a = useNexus((s) => s.sim.assets[assetId]);
  const assets = useNexus((s) => s.sim.assets);
  const now = useNexus((s) => s.sim.now);
  const select = useNexus((s) => s.select);
  const zone = ZONE_BY_ID[ref.zone];
  const e = ref.equipment;
  const history = a.history.map((v) => v * 100);
  const labels = history.map((_, i) => new Date(now - (history.length - 1 - i) * 60_000).toTimeString().slice(0, 5));
  const unitBase = zone.unit.replace('/h', '');
  return (
    <div className="scroll-y -mr-2 flex h-full flex-col gap-3 pr-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <StatusTag status={a.status} />
        <span className="label">{zone.name} · {SYSTEM_LABEL[e.system]}{ref.component ? ` · ${e.name}` : ''}</span>
      </div>
      <div className="grid grid-cols-2 gap-x-4 gap-y-3">
        <div className="col-span-2"><Meter value={a.utilization} color={utilColor(a.utilization)} label="Auslastung" right={fmtPct(a.utilization * 100, 0)} height={7} /></div>
        <Stat label="Durchsatz" value={fmtInt(a.throughput)} unit={zone.unit} size="md" />
        <Stat label="Verfügbarkeit" value={fmtPct(a.availability, 1)} size="md" sub="rollierend" />
        <Stat label="Aktueller Rückstau" value={fmtInt(a.backlog * zone.unitFactor)} unit={unitBase} size="md" />
        <Stat label="Letzte Wartung" value={fmtDateTime(a.lastMaintenance)} size="md" sub={`vor ${fmt1((now - a.lastMaintenance) / 86_400_000)} Tagen`} />
      </div>
      {(e.id === 'rt-qc' || e.id === 'rt-block') && <QualityNote blockedOnly={e.id === 'rt-block'} />}
      <div>
        <div className="label mb-1">Störungsstatus</div>
        {a.incidentId || (ref.component === null && e.components.some((c) => assets[c.id].incidentId))
          ? <IncidentNote assetIds={[assetId]} />
          : <p className="text-[13px] text-mute">Keine aktive Störung.</p>}
      </div>
      <div>
        <div className="label">Auslastungsverlauf{history.length ? `, letzte ${history.length} Minuten` : ''}</div>
        {history.length > 1
          ? <LineChart height={120} series={[{ name: 'Auslastung', color: C.primary, data: history, area: true }]} labels={labels} format={(v) => fmtPct(v, 0)} yMin={0} yMax={100} yTicks={2} />
          : <p className="py-3 text-[13px] text-mute">Der Verlauf baut sich in den nächsten Minuten auf.</p>}
      </div>
      {!ref.component && e.components.length > 0 && (
        <div>
          <div className="label mb-1">Komponenten</div>
          <ul className="-mx-2 space-y-0.5">
            {e.components.map((c) => (
              <li key={c.id}>
                <Row onClick={() => select({ level: 'component', zone: ref.zone, equipment: e.id, component: c.id })}>
                  <StatusDot status={assets[c.id].status} pulse />
                  <span className="min-w-0 flex-1 truncate">{c.name}</span>
                  <span className="tnum shrink-0 text-mute">{fmtPct(assets[c.id].utilization * 100, 0)}</span>
                </Row>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/** Titel des Panels passend zur Auswahl. */
export function useSelectionTitle(): string {
  const sel = useNexus((s) => s.selection);
  if (sel.level === 'site') return 'Lagerbereiche';
  if (sel.level === 'zone') return ZONE_BY_ID[sel.zone].name;
  if (sel.level === 'equipment') return EQUIPMENT_BY_ID[sel.equipment].name;
  return ASSET_BY_ID[sel.component].name;
}

export function DetailPanel() {
  const sel = useNexus((s) => s.selection);
  if (sel.level === 'site') return <SiteDetail />;
  if (sel.level === 'zone') return <ZoneDetail zone={sel.zone} />;
  return <AssetDetail key={sel.level === 'equipment' ? sel.equipment : sel.component} assetId={sel.level === 'equipment' ? sel.equipment : sel.component} />;
}
