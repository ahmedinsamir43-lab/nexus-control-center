/**
 * Qualitätsprüfung der Retouren: Prüfplätze mit ihren Mitarbeitenden, der Prüfbogen des
 * gewählten Platzes, das Prüfprotokoll und die Auswertung der Befunde (DEMO-Daten).
 * Geprüft wird von Menschen; die Prüfregel leitet aus ihrem Befund nur das Ergebnis ab.
 */
import { useMemo, useState, type ReactNode } from 'react';
import { ArrowRight, Check, ClipboardCheck, ListChecks, PackageSearch, ScrollText, Users } from 'lucide-react';
import { RankBars } from '../charts';
import { Badge, Empty, Panel, Segmented, Stat, cx } from '../ui';
import {
  GRADE_LABEL, QC_OTHER_STAFF, QC_STATION_COUNT, averageDefectRate, conspicuousArticles, evaluateChecks, findingStats,
  FINDING_LABEL, qcProtocol, qcStations, recordOf, type QcChecks, type QcGrade, type QcItem, type QcStation,
} from '../../domain/returnsQc';
import { ZONE_BY_ID } from '../../data/layout';
import { C, CHANNEL_COLOR } from '../../lib/colors';
import { fmtInt, fmtPct, fmtShare, fmtTime } from '../../lib/format';
import { shiftAt } from '../../sim/demand';
import { useNexus } from '../../store/useNexus';
import { Cell, rowLink, useTwinLinks } from '../../pages/shared-ops';

/** Farben der Einstufung – dieselben wie im Überblick der Retourenseite. */
const GRADE_COLOR: Record<QcGrade, string> = { A: CHANNEL_COLOR.returns, B: C.cyan, S: C.dim };

function GradeTag({ grade, strong }: { grade: QcGrade; strong?: boolean }) {
  return (
    <span className={cx('inline-flex items-center gap-1.5 whitespace-nowrap', strong && 'text-[17px] font-semibold')}>
      <span className={cx('shrink-0 rounded-full', strong ? 'size-3' : 'size-2.5')} style={{ background: GRADE_COLOR[grade] }} aria-hidden />
      {GRADE_LABEL[grade]}
    </span>
  );
}

/** Eine angehaltene oder abgeschlossene Nachprüfung des Leitstands an einem Prüfplatz. */
interface Recheck {
  item: QcItem;
  checks: QcChecks;
  done: boolean;
}

const sameChecks = (a: QcChecks, b: QcChecks): boolean =>
  a.match === b.match && a.tag === b.tag && a.condition === b.condition && a.hygiene === b.hygiene && a.packaging === b.packaging;

const YES_NO = [{ value: 'yes', label: 'Ja' }, { value: 'no', label: 'Nein' }] as const;

function CheckRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-1.5">
      <span className="text-[13.5px]">{label}</span>
      {children}
    </li>
  );
}

export function QcBoard() {
  const sim = useNexus((s) => s.sim);
  const manual = useNexus((s) => s.qcManual);
  const completeQc = useNexus((s) => s.completeQc);
  const { goZone, goAsset } = useTwinLinks();
  const [selected, setSelected] = useState(1);
  const [rechecks, setRechecks] = useState<Record<number, Recheck>>({});

  const stations = useMemo(() => qcStations(sim), [sim]);
  const protocol = useMemo(() => qcProtocol(sim, stations, manual, 10), [sim, stations, manual]);
  const findings = useMemo(() => findingStats(sim), [sim]);
  const articles = useMemo(() => conspicuousArticles(sim), [sim]);

  const resting = shiftAt(sim.now).id === 0;
  const r = sim.returns;
  const staffed = stations.filter((s) => s.staffed);
  const avgRate = staffed.length ? sim.zones.returns.throughput / staffed.length : 0;
  const avgDefect = averageDefectRate(sim);
  const hasData = r.processedToday >= 1;

  const station = stations[selected - 1];
  const held = rechecks[selected];
  // Eine abgeschlossene Nachprüfung gilt nur, solange dieselbe Retoure noch am Platz liegt.
  const recheck = held && (!held.done || held.item.id === station.item?.id) ? held : null;
  const item = recheck?.item ?? station.item;
  const checks = recheck?.checks ?? station.item?.checks ?? null;
  const decision = item && checks ? evaluateChecks(checks, item.article, item.reorder) : null;
  const editing = !!recheck && !recheck.done;

  const setCheck = (patch: Partial<QcChecks>) => {
    if (!item || !checks) return;
    const next = { ...checks, ...patch };
    setRechecks((all) => {
      const rest = { ...all };
      if (sameChecks(next, item.checks)) delete rest[selected];
      else rest[selected] = { item, checks: next, done: false };
      return rest;
    });
  };
  const discard = () => setRechecks((all) => { const rest = { ...all }; delete rest[selected]; return rest; });
  const complete = () => {
    if (!recheck) return;
    completeQc(recordOf(recheck.item, recheck.checks, station, sim.now, true));
    setRechecks((all) => ({ ...all, [selected]: { ...recheck, done: true } }));
  };

  const openTarget = () => {
    if (!decision) return;
    if (decision.grade === 'S') goAsset('rt-block');
    else if (decision.grade === 'B') goAsset('rt-qc');
    else goZone(decision.zone);
  };

  return (
    <div className="scroll-y grid flex-1 auto-rows-max grid-cols-12 gap-3">
      {/* Prüfplätze */}
      <Cell className="col-span-12">
        <Panel
          title="Prüfplätze" icon={<Users />} hint="Geprüft wird von Mitarbeitenden, Namen fiktiv"
          action={<button type="button" className="btn !h-[26px] !px-2 text-[12.5px]" onClick={() => goAsset('rt-qc')}>In der 3D-Ansicht zeigen</button>}
        >
          <div className="grid grid-cols-2 gap-x-4 gap-y-3 min-[1100px]:grid-cols-4">
            <Stat
              label="Prüfplätze besetzt" value={`${staffed.length} von ${QC_STATION_COUNT}`}
              sub={resting ? 'Betriebsruhe bis 06:00 Uhr' : staffed.length < QC_STATION_COUNT ? 'Personal fehlt im Retourenbereich' : `dazu ${QC_OTHER_STAFF} an Annahme und Sperrlager`}
            />
            <Stat label="Prüfleistung gesamt" value={fmtInt(sim.zones.returns.throughput)} unit="Retouren/h" sub={`Ø ${fmtInt(avgRate)} je besetztem Prüfplatz`} />
            <Stat label="Prüfzeit je Retoure Ø" value={avgRate > 0 ? fmtInt(3600 / avgRate) : '–'} unit={avgRate > 0 ? 's' : undefined} sub="Auspacken, prüfen, einstufen" />
            <Stat label="Beanstandet heute" value={fmtPct(100 - r.gradeA)} sub={`B-Ware ${fmtPct(r.gradeB)}, Sperrlager ${fmtPct(r.blocked)}`} />
          </div>

          <ul className="mt-3 grid grid-cols-2 gap-2 min-[900px]:grid-cols-5">
            {stations.map((s) => <StationCard key={s.no} station={s} active={s.no === selected} recheck={!!rechecks[s.no] && !rechecks[s.no].done} onSelect={() => setSelected(s.no)} />)}
          </ul>
        </Panel>
      </Cell>

      {/* Prüfbogen des gewählten Platzes */}
      <Cell className="col-span-12 min-[1100px]:col-span-5">
        <Panel
          title="Prüfbogen" icon={<ClipboardCheck />}
          hint={`Prüfplatz ${station.no}${station.name ? ` · ${station.name}` : ''}`}
          bodyClassName="flex flex-col gap-3"
        >
          {!item || !checks || !decision ? (
            <p className="text-[13.5px] leading-snug text-mute">
              {resting
                ? 'Betriebsruhe: Die Prüfplätze sind ab 06:00 Uhr wieder besetzt.'
                : `Prüfplatz ${station.no} ist unbesetzt. Sobald im Retourenbereich wieder genug Personal eingesetzt ist, wird hier geprüft.`}
            </p>
          ) : (
            <>
              <div>
                <div className="flex flex-wrap items-baseline gap-x-2">
                  <span className="text-[15px] font-semibold">{item.article.name}</span>
                  <span className="label tnum">{item.article.sku}{item.size && ` · Größe ${item.size}`}</span>
                </div>
                <div className="label mt-0.5 tnum">Retoure {item.id} · Rücksendegrund laut Kunde: {item.reason}</div>
                {item.reorder && <div className="mt-1.5"><Badge color={C.primary}>Offene Bestellung für diesen Artikel</Badge></div>}
              </div>

              <ul className="divide-y divide-line border-y border-line">
                <CheckRow label="Artikel stimmt mit dem Retourenschein">
                  <Segmented size="sm" ariaLabel="Artikel stimmt mit dem Retourenschein" options={[...YES_NO]} value={checks.match ? 'yes' : 'no'} onChange={(v) => setCheck({ match: v === 'yes' })} />
                </CheckRow>
                <CheckRow label="Etikett vorhanden">
                  <Segmented size="sm" ariaLabel="Etikett vorhanden" options={[...YES_NO]} value={checks.tag ? 'yes' : 'no'} onChange={(v) => setCheck({ tag: v === 'yes' })} />
                </CheckRow>
                <CheckRow label="Zustand">
                  <Segmented
                    size="sm" ariaLabel="Zustand" value={checks.condition} onChange={(v) => setCheck({ condition: v })}
                    options={[{ value: 'new', label: 'Neuwertig' }, { value: 'worn', label: 'Gebrauchsspuren' }, { value: 'damaged', label: 'Beschädigt' }]}
                  />
                </CheckRow>
                <CheckRow label="Geruch und Hygiene">
                  <Segmented
                    size="sm" ariaLabel="Geruch und Hygiene" value={checks.hygiene ? 'ok' : 'bad'} onChange={(v) => setCheck({ hygiene: v === 'ok' })}
                    options={[{ value: 'ok', label: 'In Ordnung' }, { value: 'bad', label: 'Auffällig' }]}
                  />
                </CheckRow>
                <CheckRow label="Verpackung">
                  <Segmented
                    size="sm" ariaLabel="Verpackung" value={checks.packaging} onChange={(v) => setCheck({ packaging: v })}
                    options={[{ value: 'original', label: 'Original' }, { value: 'damaged', label: 'Beschädigt' }, { value: 'missing', label: 'Fehlt' }]}
                  />
                </CheckRow>
              </ul>

              <div className="rounded-lg border border-line bg-raise/40 px-3 py-2.5" style={{ borderLeft: `3px solid ${GRADE_COLOR[decision.grade]}` }} aria-live="polite">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="label">Ergebnis nach Prüfregel</span>
                  <GradeTag grade={decision.grade} strong />
                </div>
                <p className="mt-1.5 text-[13.5px]">
                  <span className="text-mute">Befund: </span>
                  {decision.findings.length ? decision.findings.map((f) => FINDING_LABEL[f]).join(', ') : 'kein Befund'}
                </p>
                <p className="mt-1 text-[13.5px] leading-snug">{decision.next}</p>
                <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[13px]">
                  <span><span className="text-mute">Erstattung an den Kunden: </span><span className="font-semibold">{decision.refund}</span></span>
                  <button type="button" className="btn !h-[26px] !px-2 text-[12.5px]" onClick={openTarget} title="Ziel der Ware in der 3D-Ansicht zeigen">
                    {decision.target} <ArrowRight className="size-3.5" aria-hidden />
                  </button>
                </div>
              </div>

              {editing ? (
                <div className="flex flex-wrap items-center gap-2">
                  <p className="label min-w-0 flex-1 basis-52 leading-snug">Befund vom Leitstand geändert. Die Retoure bleibt hier stehen, bis die Nachprüfung abgeschlossen oder verworfen ist.</p>
                  <button type="button" className="btn" onClick={discard}>Verwerfen</button>
                  <button type="button" className="btn btn-primary" onClick={complete}>Nachprüfung abschließen</button>
                </div>
              ) : recheck?.done ? (
                <p className="flex items-center gap-1.5 text-[13px]"><Check className="size-4 shrink-0" style={{ color: C.ok }} aria-hidden />Nachprüfung abgeschlossen. Das Ergebnis steht im Prüfprotokoll.</p>
              ) : (
                <p className="label leading-snug">Der Befund kommt vom Prüfplatz. Wer einen Prüfpunkt ändert, startet eine Nachprüfung durch die Schichtleitung.</p>
              )}
            </>
          )}
        </Panel>
      </Cell>

      {/* Protokoll und Auswertung */}
      <div className="col-span-12 flex min-w-0 flex-col gap-3 min-[1100px]:col-span-7">
        <Panel title="Prüfprotokoll" icon={<ScrollText />} hint="zuletzt abgeschlossene Prüfungen aller Plätze" bodyClassName="overflow-x-auto px-0 pb-1">
          {protocol.length === 0 ? (
            <Empty>{resting ? 'Betriebsruhe: In dieser Zeit wird nicht geprüft.' : 'In dieser Schicht ist noch keine Prüfung abgeschlossen.'}</Empty>
          ) : (
            <table className="tbl">
              <thead>
                <tr>
                  <th className="pl-4">Zeit</th>
                  <th>Prüfplatz</th>
                  <th>Artikel</th>
                  <th>Ergebnis</th>
                  <th>Befund</th>
                  <th className="pr-4">Ziel</th>
                </tr>
              </thead>
              <tbody>
                {protocol.map((p) => (
                  <tr key={`${p.id}-${p.manual ? 'm' : 's'}`} {...rowLink(() => setSelected(p.station), `Prüfplatz ${p.station} auswählen`)}>
                    <td className="tnum pl-4 text-mute">{fmtTime(p.t)}</td>
                    <td>
                      {p.station}{p.name && <span className="label ml-1.5 max-[1499px]:hidden">{p.name}</span>}
                      {p.manual && <span className="ml-1.5"><Badge color={C.primary}>Nachprüfung</Badge></span>}
                    </td>
                    <td className="font-medium">{p.article}</td>
                    <td><GradeTag grade={p.grade} /></td>
                    <td className="!whitespace-normal text-mute">{p.findings.length ? p.findings.map((f) => FINDING_LABEL[f]).join(', ') : '–'}</td>
                    <td className="pr-4">{p.target}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Panel>

        <div className="grid grid-cols-1 gap-3 min-[900px]:grid-cols-2">
          <Panel title="Befunde heute" icon={<ListChecks />} hint="Anzahl und Anteil" bodyClassName="flex flex-col gap-3">
            {hasData ? (
              <>
                <RankBars
                  rows={findings.map((f) => ({ key: f.key, label: f.label, value: f.count, note: fmtShare(f.share), color: f.blocking ? GRADE_COLOR.S : GRADE_COLOR.B }))}
                />
                <ul className="flex flex-wrap gap-x-4 gap-y-1 text-[12.5px] text-mute">
                  <li className="flex items-center gap-1.5"><span className="size-2.5 rounded-full" style={{ background: GRADE_COLOR.B }} aria-hidden />aufbereitbar: B-Ware</li>
                  <li className="flex items-center gap-1.5"><span className="size-2.5 rounded-full" style={{ background: GRADE_COLOR.S }} aria-hidden />Sperrgrund: Sperrlager</li>
                </ul>
              </>
            ) : <Empty>Heute ist noch keine Retoure geprüft.</Empty>}
          </Panel>

          <Panel title="Auffällige Artikel" icon={<PackageSearch />} hint={`Ø beanstandet ${fmtShare(avgDefect)}`}>
            {articles.length === 0 ? (
              <Empty>{hasData ? 'Kein Artikel liegt deutlich über dem Durchschnitt.' : 'Heute ist noch keine Retoure geprüft.'}</Empty>
            ) : (
              <ul className="divide-y divide-line">
                {articles.map((a) => (
                  <li key={a.article.sku} className="py-2 first:pt-0 last:pb-0">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="min-w-0 truncate text-[13.5px] font-medium">{a.article.name}</span>
                      <span className="tnum shrink-0 text-[13.5px] font-semibold">{fmtShare(a.rate)} beanstandet</span>
                    </div>
                    <div className="label tnum">{a.article.sku} · {fmtInt(a.checked)} geprüft · {(a.rate / avgDefect).toLocaleString('de-DE', { maximumFractionDigits: 1 })}-fach über dem Durchschnitt</div>
                    <div className="mt-1 text-[13px] leading-snug">
                      <span className="text-mute">Häufigster Befund: </span>{FINDING_LABEL[a.top]}. {a.hint}
                    </div>
                    <button type="button" className="mt-1 text-[12.5px] text-primary hover:underline" onClick={() => goZone(a.article.storage)}>
                      Lagerbereich {ZONE_BY_ID[a.article.storage].name} zeigen
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </div>
      </div>
    </div>
  );
}

function StationCard({ station: s, active, recheck, onSelect }: { station: QcStation; active: boolean; recheck: boolean; onSelect: () => void }) {
  return (
    <li>
      <button
        type="button" onClick={onSelect} aria-pressed={active}
        title={s.staffed ? `Prüfbogen von Prüfplatz ${s.no} zeigen` : `Prüfplatz ${s.no} ist unbesetzt`}
        className={cx(
          'block h-full w-full rounded-lg border px-2.5 py-2 text-left transition-colors',
          active ? 'border-primary bg-[rgb(35_137_255_/_0.12)]' : s.staffed ? 'border-line bg-raise/40 hover:border-line2' : 'border-dashed border-line hover:border-line2',
        )}
      >
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-[13.5px] font-semibold">Prüfplatz {s.no}</span>
          {recheck ? <span className="label !text-primary">Nachprüfung</span> : <span className="label truncate">{s.name ?? 'unbesetzt'}</span>}
        </div>
        {s.staffed && s.item ? (
          <>
            <div className="mt-1 truncate text-[13px]">{s.item.article.name}</div>
            <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-[rgb(126_160_214_/_0.14)]" role="progressbar" aria-label="Fortschritt der laufenden Prüfung" aria-valuenow={Math.round(s.progress * 100)} aria-valuemin={0} aria-valuemax={100}>
              <div className="h-full rounded-full" style={{ width: `${s.progress * 100}%`, background: CHANNEL_COLOR.returns }} />
            </div>
            <div className="label mt-1.5 tnum truncate">{fmtInt(s.rate)}/h · {fmtInt(s.shiftCount)} in dieser Schicht</div>
          </>
        ) : (
          <div className="label mt-1 leading-snug">Hier wird gerade nicht geprüft.</div>
        )}
      </button>
    </li>
  );
}
