/**
 * Qualitätsprüfung der Retouren: Gesamtansicht der Prüfplätze, der Prüfbogen einer Retoure,
 * das Prüfprotokoll und die Auswertung der Befunde (DEMO-Daten).
 * Geprüft wird von Menschen; die Prüfregel leitet aus ihrem Befund nur das Ergebnis ab.
 * Die Ansicht zeigt keine Namen und keine Leistung einzelner Plätze, nur Werte über alle Plätze.
 */
import { useMemo, useState, type ReactNode } from 'react';
import { ArrowRight, Check, ClipboardCheck, ListChecks, PackageSearch, ScrollText, ShieldCheck, Users } from 'lucide-react';
import { RankBars } from '../charts';
import { Badge, Empty, Panel, Segmented, Stat, cx } from '../ui';
import {
  GRADE_LABEL, QC_OTHER_STAFF, QC_STATION_COUNT, averageDefectRate, conspicuousArticles, evaluateChecks, findingStats,
  FINDING_LABEL, qcAverageRate, qcInspections, qcProtocol, qcStaffed, recordOf, type QcChecks, type QcGrade, type QcInspection, type QcItem,
} from '../../domain/returnsQc';
import { ZONE_BY_ID } from '../../data/layout';
import { C, CHANNEL_COLOR } from '../../lib/colors';
import { fmtInt, fmtPct, fmtShare, fmtTime } from '../../lib/format';
import { shiftAt } from '../../sim/demand';
import { useNexus } from '../../store/useNexus';
import { Cell, useTwinLinks } from '../../pages/shared-ops';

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

/** Eine angehaltene oder abgeschlossene Nachprüfung des Leitstands. */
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

  const inspections = useMemo(() => qcInspections(sim), [sim]);
  const protocol = useMemo(() => qcProtocol(sim, inspections, manual, 10), [sim, inspections, manual]);
  const findings = useMemo(() => findingStats(sim), [sim]);
  const articles = useMemo(() => conspicuousArticles(sim), [sim]);

  const resting = shiftAt(sim.now).id === 0;
  const r = sim.returns;
  const staffed = qcStaffed(sim);
  const avgRate = qcAverageRate(sim);
  const avgDefect = averageDefectRate(sim);
  const hasData = r.processedToday >= 1;

  // Gewählte Retoure; fällt ihr Prüfplatz weg, gilt die erste Retoure in Prüfung.
  const current = inspections.find((x) => x.slot === selected) ?? inspections[0] ?? null;
  const slot = current?.slot ?? selected;
  const held = rechecks[slot];
  // Eine abgeschlossene Nachprüfung gilt nur, solange dieselbe Retoure noch in Prüfung ist.
  const recheck = held && (!held.done || held.item.id === current?.item.id) ? held : null;
  const item = recheck?.item ?? current?.item ?? null;
  const checks = recheck?.checks ?? current?.item.checks ?? null;
  const decision = item && checks ? evaluateChecks(checks, item.article, item.reorder) : null;
  const editing = !!recheck && !recheck.done;

  const setCheck = (patch: Partial<QcChecks>) => {
    if (!item || !checks) return;
    const next = { ...checks, ...patch };
    setRechecks((all) => {
      const rest = { ...all };
      if (sameChecks(next, item.checks)) delete rest[slot];
      else rest[slot] = { item, checks: next, done: false };
      return rest;
    });
  };
  const discard = () => setRechecks((all) => { const rest = { ...all }; delete rest[slot]; return rest; });
  const complete = () => {
    if (!recheck) return;
    completeQc(recordOf(recheck.item, recheck.checks, sim.now, true));
    setRechecks((all) => ({ ...all, [slot]: { ...recheck, done: true } }));
  };

  const openTarget = () => {
    if (!decision) return;
    if (decision.grade === 'S') goAsset('rt-block');
    else if (decision.grade === 'B') goAsset('rt-qc');
    else goZone(decision.zone);
  };

  return (
    <div className="scroll-y grid flex-1 auto-rows-max grid-cols-12 gap-3">
      {/* Prüfplätze: Gesamtansicht */}
      <Cell className="col-span-12">
        <Panel
          title="Prüfplätze" icon={<Users />} hint="Gesamtansicht über alle Plätze"
          action={<button type="button" className="btn !h-[26px] !px-2 text-[12.5px]" onClick={() => goAsset('rt-qc')}>In der 3D-Ansicht zeigen</button>}
        >
          <div className="grid grid-cols-2 gap-x-4 gap-y-3 min-[1100px]:grid-cols-4">
            <Stat
              label="Prüfplätze besetzt" value={`${staffed} von ${QC_STATION_COUNT}`}
              sub={resting ? 'Betriebsruhe bis 06:00 Uhr' : staffed < QC_STATION_COUNT ? 'Personal fehlt im Retourenbereich' : `dazu ${QC_OTHER_STAFF} an Annahme und Sperrlager`}
            />
            <Stat label="Prüfleistung gesamt" value={fmtInt(sim.zones.returns.throughput)} unit="Retouren/h" sub={`Ø ${fmtInt(avgRate)} je besetztem Prüfplatz`} />
            <Stat label="Prüfzeit je Retoure Ø" value={avgRate > 0 ? fmtInt(3600 / avgRate) : '–'} unit={avgRate > 0 ? 's' : undefined} sub="Auspacken, prüfen, einstufen" />
            <Stat label="Beanstandet heute" value={fmtPct(100 - r.gradeA)} sub={`B-Ware ${fmtPct(r.gradeB)}, Sperrlager ${fmtPct(r.blocked)}`} />
          </div>

          <div className="label mt-3.5 mb-1.5">Gerade in Prüfung</div>
          {inspections.length === 0 ? (
            <p className="text-[13.5px] text-mute">
              {resting ? 'Betriebsruhe: Die Prüfplätze sind ab 06:00 Uhr wieder besetzt.' : 'Kein Prüfplatz ist besetzt. Im Retourenbereich fehlt Personal.'}
            </p>
          ) : (
            <ul className="grid grid-cols-2 gap-2 min-[900px]:grid-cols-5">
              {inspections.map((x) => (
                <InspectionCard key={x.slot} inspection={x} active={x.slot === slot} recheck={!!rechecks[x.slot] && !rechecks[x.slot].done} onSelect={() => setSelected(x.slot)} />
              ))}
            </ul>
          )}

          <p className="mt-3 flex items-start gap-1.5 text-[12.5px] leading-snug text-mute">
            <ShieldCheck className="mt-px size-4 shrink-0" aria-hidden />
            Ohne Personenbezug: Die Ansicht zeigt keine Namen und keine Leistung einzelner Prüfplätze. Ausgewertet wird nur über alle Plätze.
          </p>
        </Panel>
      </Cell>

      {/* Prüfbogen der gewählten Retoure */}
      <Cell className="col-span-12 min-[1100px]:col-span-5">
        <Panel title="Prüfbogen" icon={<ClipboardCheck />} hint="so halten die Mitarbeitenden den Befund fest" bodyClassName="flex flex-col gap-3">
          {!item || !checks || !decision ? (
            <p className="text-[13.5px] leading-snug text-mute">
              {resting
                ? 'Betriebsruhe: Die Prüfplätze sind ab 06:00 Uhr wieder besetzt.'
                : 'Zurzeit ist keine Retoure in Prüfung. Sobald im Retourenbereich wieder Personal eingesetzt ist, wird hier geprüft.'}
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
        <Panel title="Prüfprotokoll" icon={<ScrollText />} hint="zuletzt abgeschlossene Prüfungen, ohne Platz und Person" bodyClassName="overflow-x-auto px-0 pb-1">
          {protocol.length === 0 ? (
            <Empty>{resting ? 'Betriebsruhe: In dieser Zeit wird nicht geprüft.' : 'In dieser Schicht ist noch keine Prüfung abgeschlossen.'}</Empty>
          ) : (
            <table className="tbl">
              <thead>
                <tr>
                  <th className="pl-4">Zeit</th>
                  <th>Artikel</th>
                  <th>Ergebnis</th>
                  <th>Befund</th>
                  <th className="pr-4">Ziel</th>
                </tr>
              </thead>
              <tbody>
                {protocol.map((p) => (
                  <tr key={`${p.id}-${p.manual ? 'm' : 's'}`}>
                    <td className="tnum pl-4 text-mute">{fmtTime(p.t)}</td>
                    <td className="font-medium">{p.article}</td>
                    <td>
                      <GradeTag grade={p.grade} />
                      {p.manual && <span className="ml-2"><Badge color={C.primary}>Nachprüfung</Badge></span>}
                    </td>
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

function InspectionCard({ inspection: x, active, recheck, onSelect }: { inspection: QcInspection; active: boolean; recheck: boolean; onSelect: () => void }) {
  return (
    <li>
      <button
        type="button" onClick={onSelect} aria-pressed={active} title="Prüfbogen dieser Retoure zeigen"
        className={cx(
          'block h-full w-full rounded-lg border px-2.5 py-2 text-left transition-colors',
          active ? 'border-primary bg-[rgb(35_137_255_/_0.12)]' : 'border-line bg-raise/40 hover:border-line2',
        )}
      >
        <div className="truncate text-[13.5px] font-semibold">{x.item.article.name}</div>
        <div className="label tnum mt-0.5 flex items-baseline justify-between gap-2">
          <span className="truncate">{x.item.id}</span>
          {recheck && <span className="shrink-0 !text-primary">Nachprüfung</span>}
        </div>
        <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-[rgb(237_237_237_/_0.084)]" role="progressbar" aria-label="Fortschritt der Prüfung" aria-valuenow={Math.round(x.progress * 100)} aria-valuemin={0} aria-valuemax={100}>
          <div className="h-full rounded-full" style={{ width: `${x.progress * 100}%`, background: CHANNEL_COLOR.returns }} />
        </div>
      </button>
    </li>
  );
}
