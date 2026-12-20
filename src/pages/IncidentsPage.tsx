/**
 * Störungen – Störungsmanagement.
 * Links die Störungsliste, in der Mitte das Detail mit Bedienaktionen, rechts die 3D-Ansicht
 * der betroffenen Anlage und die Wirkungskette auf nachgelagerte Prozesse.
 * Alle Werte stammen aus der Simulation (Demo-Daten).
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Check, ChevronDown, ClipboardList, Cuboid, GitBranch, Hand, ListFilter, Megaphone } from 'lucide-react';
import { TwinView } from '../components/twin/TwinView';
import { Chip, Empty, IncidentStatusBadge, PageHeader, Panel, PriorityBadge, Segmented, Stat, StatusDot, cx } from '../components/ui';
import { FLOW_LABEL } from '../data/flows';
import { ZONE_BY_ID } from '../data/layout';
import { STATUS_LABEL, activeIncidents, impactChain } from '../domain/selectors';
import type { Incident, Priority } from '../domain/types';
import { C, CHANNEL_COLOR, PRIORITY_COLOR } from '../lib/colors';
import { fmt1, fmtDateTime, fmtDuration, fmtInt, fmtTime } from '../lib/format';
import { PRIORITY_LABEL, PRIORITY_RANK, isActive } from '../sim/incidents';
import { useNexus } from '../store/useNexus';

type StatusFilter = 'active' | 'all' | 'resolved';
/** Filtergruppen der Liste: die vier Prioritäten und geplante Wartungen (Info). */
type Group = Priority | 'planned';

const PRIORITIES: Priority[] = ['critical', 'high', 'medium', 'low'];
const GROUPS: { key: Group; label: string; color: string }[] = [
  ...PRIORITIES.map((p) => ({ key: p, label: PRIORITY_LABEL[p], color: PRIORITY_COLOR[p] })),
  { key: 'planned', label: 'Info', color: C.primary },
];
const ALL_GROUPS: Record<Group, boolean> = { critical: true, high: true, medium: true, low: true, planned: true };

const groupOf = (i: Incident): Group => (i.planned ? 'planned' : i.priority);
const minutesBetween = (from: number, to: number) => Math.max(0, (to - from) / 60_000);

/** Aktive zuerst nach Priorität, dann nach Zeit; behobene dahinter, zuletzt behobene oben. */
function sortIncidents(list: Incident[]): Incident[] {
  return [...list].sort((a, b) => {
    const activeA = isActive(a);
    const activeB = isActive(b);
    if (activeA !== activeB) return activeA ? -1 : 1;
    if (activeA) return PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] || b.ts - a.ts;
    return (b.resolvedAt ?? b.ts) - (a.resolvedAt ?? a.ts);
  });
}

function Kpi({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx('min-w-0 xl:border-l xl:border-line xl:pl-4 xl:first:border-0 xl:first:pl-0', className)}>{children}</div>;
}

function Field({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return (
    <div className={cx('min-w-0', className)}>
      <dt className="label">{label}</dt>
      <dd className="mt-0.5 text-[13.5px] leading-snug">{children}</dd>
    </div>
  );
}

/** Auswirkungskachel: auf schmalen Spalten als Zeile (Text links, Wert rechts), sonst als Kachel. */
function Impact({ label, value, sub }: { label: string; value: ReactNode; sub: ReactNode }) {
  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 rounded-lg border border-line bg-[rgb(15_15_16_/_0.5)] px-3 py-2 2xl:block">
      <div className="label truncate">{label}</div>
      <div className="tnum row-span-2 whitespace-nowrap text-[18px] font-semibold leading-tight 2xl:mt-0.5">{value}</div>
      <div className="label truncate 2xl:mt-0.5">{sub}</div>
    </div>
  );
}

export default function IncidentsPage() {
  const sim = useNexus((s) => s.sim);
  const selectedId = useNexus((s) => s.selectedIncident);
  const selectIncident = useNexus((s) => s.selectIncident);
  const acknowledgeIncident = useNexus((s) => s.acknowledgeIncident);
  const escalateIncident = useNexus((s) => s.escalateIncident);
  const resolveIncident = useNexus((s) => s.resolveIncident);
  const selectAsset = useNexus((s) => s.selectAsset);
  const selectZone = useNexus((s) => s.selectZone);
  const setView = useNexus((s) => s.setView);

  const [statusFilter, setStatusFilter] = useState<StatusFilter>('active');
  const [groups, setGroups] = useState(ALL_GROUPS);
  /** ID der Störung, für die „Als behoben markieren" gerade bestätigt werden soll. */
  const [confirmId, setConfirmId] = useState<string | null>(null);

  // Beim Öffnen einmalig die wichtigste aktive Störung auswählen, falls noch keine gewählt ist.
  const initialised = useRef(false);
  useEffect(() => {
    if (initialised.current) return;
    initialised.current = true;
    const st = useNexus.getState();
    if (st.selectedIncident !== null) return;
    const top = activeIncidents(st.sim)[0];
    if (top) st.selectIncident(top.id);
  }, []);

  const incidents = sim.incidents;
  const stats = useMemo(() => {
    const active = incidents.filter(isActive);
    const faults = active.filter((i) => !i.planned);
    return {
      faults: faults.length,
      planned: active.length - faults.length,
      byPriority: Object.fromEntries(PRIORITIES.map((p) => [p, faults.filter((i) => i.priority === p).length])) as Record<Priority, number>,
      affectedOrders: active.reduce((a, i) => a + i.affectedOrders, 0),
      resolved: incidents.length - active.length,
    };
  }, [incidents]);

  const list = useMemo(
    () =>
      sortIncidents(
        incidents.filter((i) => (statusFilter === 'all' || (statusFilter === 'active') === isActive(i)) && groups[groupOf(i)]),
      ),
    [incidents, statusFilter, groups],
  );

  const incident = useMemo(() => incidents.find((i) => i.id === selectedId) ?? null, [incidents, selectedId]);
  const chain = useMemo(() => (incident && isActive(incident) ? impactChain(sim, incident) : []), [sim, incident]);

  const open3d = (assetId: string) => {
    selectAsset(assetId);
    setView('twin');
  };

  const active = incident ? isActive(incident) : false;
  const confirming = incident !== null && confirmId === incident.id && active;

  return (
    <div className="flex h-full flex-col gap-3 p-3">
      <PageHeader title="Störungen" subtitle="Störungsmanagement: Meldungen, Auswirkungen auf den Materialfluss und Maßnahmen" />

      <div className="scroll-y flex-1">
        <div className="flex flex-col gap-3 xl:h-full xl:min-h-[920px]">
          {/* Lagebild */}
          <Panel className="shrink-0" bodyClassName="grid grid-cols-5 gap-x-4 gap-y-3 xl:grid-cols-[1.25fr_repeat(4,0.8fr)_1.1fr_1fr_1fr_1.35fr]">
            <Kpi>
              <Stat
                label="Aktive Störungen"
                value={<span className={stats.faults > 0 ? 'text-warn' : undefined}>{fmtInt(stats.faults)}</span>}
                sub={`${fmtInt(stats.resolved)} behoben im Verlauf`}
              />
            </Kpi>
            {PRIORITIES.map((p) => (
              <Kpi key={p}>
                <Stat
                  label={<span className="inline-flex items-center gap-1.5"><span className="size-2 rounded-full" style={{ background: PRIORITY_COLOR[p] }} />{PRIORITY_LABEL[p]}</span>}
                  value={fmtInt(stats.byPriority[p])}
                />
              </Kpi>
            ))}
            <Kpi>
              <Stat label="Geplante Wartungen" value={fmtInt(stats.planned)} sub="aktiv, als Info" />
            </Kpi>
            <Kpi>
              <Stat label="MTTR" value={fmtInt(sim.kpis.mttrMin)} unit="min" sub="Reparaturdauer" />
            </Kpi>
            <Kpi>
              <Stat label="MTBF" value={fmt1(sim.kpis.mtbfH)} unit="h" sub="Störungsabstand" />
            </Kpi>
            <Kpi>
              <Stat label="Betroffene Aufträge" value={fmtInt(stats.affectedOrders)} unit="Aufträge" sub="alle aktiven Störungen" />
            </Kpi>
          </Panel>

          <div data-tour="incidents" className="grid gap-3 xl:min-h-0 xl:flex-1 xl:grid-cols-[320px_minmax(0,1fr)_minmax(0,1fr)] 2xl:grid-cols-[424px_minmax(0,1.2fr)_minmax(0,1fr)]">
            {/* Störungsliste */}
            <Panel
              title="Störungsliste"
              icon={<ListFilter />}
              className="h-[460px] xl:h-auto"
              bodyClassName="flex flex-col"
              action={
                <Segmented<StatusFilter>
                  size="sm"
                  ariaLabel="Störungen nach Status filtern"
                  value={statusFilter}
                  onChange={setStatusFilter}
                  options={[{ value: 'active', label: 'Aktiv' }, { value: 'all', label: 'Alle' }, { value: 'resolved', label: 'Behoben' }]}
                />
              }
            >
              <div className="mb-2 flex shrink-0 flex-wrap gap-1.5" role="group" aria-label="Störungen nach Priorität filtern">
                {GROUPS.map((g) => (
                  <Chip
                    key={g.key}
                    active={groups[g.key]}
                    color={g.color}
                    title={g.key === 'planned' ? 'Geplante Wartungen ein- oder ausblenden' : `Priorität ${g.label} ein- oder ausblenden`}
                    onClick={() => setGroups({ ...groups, [g.key]: !groups[g.key] })}
                  >
                    {g.label}
                  </Chip>
                ))}
              </div>
              {list.length === 0 ? (
                <Empty>
                  {statusFilter === 'active' ? 'Keine aktive Störung in dieser Auswahl.' : 'Keine Störung in dieser Auswahl.'}
                </Empty>
              ) : (
                <ul className="scroll-y -mx-2 flex-1 space-y-1 px-2">
                  {list.map((i) => {
                    const selected = i.id === selectedId;
                    const resolved = !isActive(i);
                    return (
                      <li key={i.id}>
                        <button
                          type="button"
                          aria-pressed={selected}
                          onClick={() => selectIncident(i.id)}
                          className={cx(
                            'block w-full rounded-lg border px-2.5 py-2 text-left transition-colors',
                            selected ? 'border-primary bg-[rgb(35_137_255_/_0.12)]' : 'border-line hover:border-line2 hover:bg-[rgb(237_237_237_/_0.036)]',
                            resolved && !selected && 'opacity-75',
                          )}
                        >
                          <div className="flex items-center gap-2">
                            <PriorityBadge priority={i.priority} planned={i.planned} />
                            <span className="min-w-0 flex-1 truncate text-[14px] font-semibold">{i.title}</span>
                          </div>
                          <div className="mt-1 truncate text-[13px]">{i.assetName}</div>
                          <div className="mt-1 flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                            <span className="label whitespace-nowrap">
                              {ZONE_BY_ID[i.zone].name} ·{' '}
                              {resolved && i.resolvedAt !== null
                                ? `${fmtTime(i.ts)} – ${fmtTime(i.resolvedAt)} (${fmtDuration(minutesBetween(i.ts, i.resolvedAt))})`
                                : `seit ${fmtTime(i.ts)} (${fmtDuration(minutesBetween(i.ts, sim.now))})`}
                            </span>
                            <IncidentStatusBadge status={i.status} />
                          </div>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </Panel>

            {/* Detail */}
            <Panel
              title="Störungsdetail"
              icon={<ClipboardList />}
              hint={incident?.id}
              className="min-h-[420px] xl:min-h-0"
              bodyClassName="flex flex-col"
            >
              {!incident ? (
                <Empty>Keine Störung ausgewählt. Eine Meldung in der Liste anklicken, um Details und Maßnahmen zu sehen.</Empty>
              ) : (
                <>
                  <div className="scroll-y -mr-2 flex-1 pr-2">
                    <h3 className="text-[17px] font-semibold leading-snug">{incident.title}</h3>
                    <p className="mt-1 text-[13.5px] leading-snug text-mute">{incident.description}</p>

                    <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2.5 border-t border-line pt-3 2xl:grid-cols-4">
                      <Field label="Störungs-ID"><span className="tnum">{incident.id}</span></Field>
                      <Field label="Erfasst">
                        <span className="tnum whitespace-nowrap">{fmtDateTime(incident.ts)} Uhr</span>{' '}
                        <span className="whitespace-nowrap text-mute">vor {fmtDuration(minutesBetween(incident.ts, sim.now))}</span>
                      </Field>
                      <Field label="Priorität"><PriorityBadge priority={incident.priority} planned={incident.planned} /></Field>
                      <Field label="Status"><IncidentStatusBadge status={incident.status} /></Field>
                      <Field label="Anlage" className="col-span-2">{incident.assetName}</Field>
                      <Field label="Lagerbereich">{ZONE_BY_ID[incident.zone].name}</Field>
                      <Field label="Verantwortlicher Bereich">{incident.owner}</Field>
                      <Field label="Betroffene Materialflüsse" className="col-span-full">
                        <span className="flex flex-wrap gap-1.5">
                          {incident.affectedFlows.map((f) => (
                            <span key={f} className="inline-flex h-6 items-center gap-1.5 rounded-full border border-line2 px-2 text-[12.5px]">
                              <span className="size-2 rounded-full" style={{ background: CHANNEL_COLOR[f] }} aria-hidden />
                              {FLOW_LABEL[f]}
                            </span>
                          ))}
                        </span>
                      </Field>
                    </dl>

                    <div className="label mt-3 mb-1.5">Geschätzte Auswirkungen</div>
                    <div className="grid grid-cols-1 gap-2 2xl:grid-cols-3">
                      <Impact
                        label={`Kapazität ${ZONE_BY_ID[incident.zone].name}`}
                        value={`−${fmtInt(incident.impact * 100)} %`}
                        sub={active ? 'solange die Störung besteht' : 'während der Störung'}
                      />
                      <Impact label="Betroffene Aufträge" value={fmtInt(incident.affectedOrders)} sub={active ? 'verzögert oder im Rückstau' : 'bis zur Behebung'} />
                      {active ? (
                        <Impact
                          label="Voraussichtlich behoben"
                          value={`${fmtTime(incident.eta)} Uhr`}
                          sub={incident.eta > sim.now ? `Restdauer ${fmtDuration(minutesBetween(sim.now, incident.eta))}` : 'Behebung steht unmittelbar bevor'}
                        />
                      ) : (
                        <Impact
                          label="Behoben"
                          value={`${fmtTime(incident.resolvedAt ?? incident.eta)} Uhr`}
                          sub={`Dauer ${fmtDuration(minutesBetween(incident.ts, incident.resolvedAt ?? incident.eta))}`}
                        />
                      )}
                    </div>

                    <div className="label mt-3 mb-1.5">Protokoll</div>
                    <ol className="space-y-1.5 text-[13px]">
                      {[...incident.log].reverse().map((entry, idx) => (
                        <li key={`${entry.ts}-${idx}`} className="flex gap-2.5 leading-snug">
                          <span className="tnum shrink-0 text-mute">{fmtTime(entry.ts)}</span>
                          <span>{entry.text}</span>
                        </li>
                      ))}
                    </ol>
                  </div>

                  {/* Aktionen */}
                  <div className="mt-3 flex shrink-0 flex-wrap items-center gap-2 border-t border-line pt-3">
                    <button
                      type="button"
                      className="btn btn-primary"
                      disabled={incident.status !== 'new'}
                      title={incident.status === 'new' ? 'Störung übernehmen und an den Bereitschaftsdienst disponieren' : 'Die Störung ist bereits übernommen'}
                      onClick={() => acknowledgeIncident(incident.id)}
                    >
                      <Hand className="size-4" aria-hidden /> Übernehmen
                    </button>
                    <button
                      type="button"
                      className="btn btn-danger"
                      disabled={!active || incident.status === 'escalated'}
                      title={incident.status === 'escalated' ? 'Die Störung ist bereits eskaliert' : 'An die Betriebsleitung eskalieren, zweites Technikerteam anfordern'}
                      onClick={() => escalateIncident(incident.id)}
                    >
                      <Megaphone className="size-4" aria-hidden /> Eskalieren
                    </button>
                    {confirming ? (
                      <>
                        <button type="button" className="btn btn-on" onClick={() => { resolveIncident(incident.id); setConfirmId(null); }}>
                          Wirklich beheben?
                        </button>
                        <button type="button" className="btn" onClick={() => setConfirmId(null)}>
                          Abbrechen
                        </button>
                      </>
                    ) : (
                      <button type="button" className="btn" disabled={!active} onClick={() => setConfirmId(incident.id)}>
                        <Check className="size-4" aria-hidden /> Als behoben markieren
                      </button>
                    )}
                    <button type="button" className="btn ml-auto" onClick={() => open3d(incident.assetId)}>
                      <Cuboid className="size-4" aria-hidden /> Im 3D-Lager öffnen
                    </button>
                  </div>
                </>
              )}
            </Panel>

            {/* 3D-Ansicht + Wirkungskette */}
            <div className="flex min-w-0 flex-col gap-3 xl:min-h-0">
              <div className="h-[320px] min-h-[300px] xl:h-auto xl:flex-[4]">
                <TwinView toolbar="compact" showFlow={false} className="h-full" />
              </div>
              <Panel
                title="Wirkungskette"
                icon={<GitBranch />}
                hint={incident && active ? 'Auswirkung auf nachgelagerte Prozesse' : undefined}
                className="max-xl:max-h-[420px] xl:min-h-0 xl:flex-[5]"
                bodyClassName="scroll-y"
              >
                {!incident ? (
                  <Empty>Keine Störung ausgewählt.</Empty>
                ) : !active ? (
                  <Empty>Die Störung ist behoben. Es besteht keine aktive Wirkung auf nachgelagerte Prozesse mehr.</Empty>
                ) : (
                  <ol>
                    {chain.map((step, idx) => {
                      const last = idx === chain.length - 1;
                      return (
                        <li key={`${step.zone}-${idx}`} className="relative pl-7">
                          {!last && <span className="absolute top-[22px] bottom-[-2px] left-[8.5px] w-px bg-line2" aria-hidden />}
                          {!last && <ChevronDown className="absolute bottom-[-7px] left-[2px] size-[14px] text-mute" aria-hidden />}
                          <span className="absolute top-[11px] left-1"><StatusDot status={step.severity} /></span>
                          <button
                            type="button"
                            className="row-hover -ml-1.5 block w-[calc(100%+6px)] rounded-md px-1.5 py-1.5 text-left"
                            title={`${ZONE_BY_ID[step.zone].name} in der 3D-Ansicht zeigen`}
                            onClick={() => selectZone(step.zone)}
                          >
                            <span className="flex items-baseline gap-2">
                              <span className="min-w-0 flex-1 truncate text-[13.5px] font-semibold">{step.title}</span>
                              <span className="label shrink-0">{STATUS_LABEL[step.severity]}</span>
                            </span>
                            <span className="mt-0.5 block text-[13px] leading-snug text-mute">{step.text}</span>
                          </button>
                          {!last && <span className="block h-1.5" aria-hidden />}
                        </li>
                      );
                    })}
                  </ol>
                )}
              </Panel>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
