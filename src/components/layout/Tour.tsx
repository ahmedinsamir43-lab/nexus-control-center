/**
 * Rundgang für Besucher: fünf Schritte, je ein kurzer Text. Jeder Schritt öffnet die passende
 * Ansicht und hebt die gemeinte Stelle hervor. Die Anwendung bleibt dabei bedienbar.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Compass, X } from 'lucide-react';
import { useNexus, type View } from '../../store/useNexus';

interface TourStep {
  view: View;
  /** Wert des Attributs `data-tour` an der hervorgehobenen Stelle. */
  target: string;
  title: string;
  text: string;
}

export const TOUR_STEPS: TourStep[] = [
  {
    view: 'overview', target: 'lagebild', title: 'Lagebild',
    text: 'Hier steht in einem Satz, wie der Betrieb gerade läuft, und daneben die wichtigste Maßnahme. Der Knopf führt sie aus oder öffnet die betroffene Stelle. Alle Zahlen sind simulierte Demo-Daten.',
  },
  {
    view: 'overview', target: 'twin', title: '3D-Modell des Lagers',
    text: 'Das Lager als 3D-Modell mit laufendem Materialfluss. Ein Klick wählt einen Bereich aus, ein Doppelklick zoomt hinein bis zur einzelnen Anlage. Die Linien zeigen den Fluss: grün normal, gelb erhöhte Auslastung, rot blockiert.',
  },
  {
    view: 'flow', target: 'chains', title: 'Materialfluss',
    text: 'Die Prozessketten zeigen jede Station von der Anlieferung bis zum Versand mit ihrer Auslastung. Der Engpass ist markiert. Ein Klick auf eine Station öffnet den Bereich im 3D-Modell.',
  },
  {
    view: 'incidents', target: 'incidents', title: 'Störungen',
    text: 'Jede Störung steht hier mit Priorität, Auswirkung auf den Materialfluss und betroffenen Aufträgen. Sie lässt sich übernehmen, eskalieren und als behoben melden.',
  },
  {
    view: 'reports', target: 'report', title: 'Schichtbericht',
    text: 'Zum Ende der Früh- und der Spätschicht erstellt der Leitstand den Bericht automatisch: Kennzahlen Soll/Ist, Störungen und Übergabe. Er lässt sich als PDF speichern. Tipp: Mit 60× oben rechts läuft die Demo im Zeitraffer.',
  },
];

const SEEN_KEY = 'nexus.tourSeen';
const CARD_W = 380;
const GAP = 14;

const seen = (): boolean => {
  try { return localStorage.getItem(SEEN_KEY) === '1'; } catch { return true; }
};
const markSeen = (): void => {
  try { localStorage.setItem(SEEN_KEY, '1'); } catch { /* Speicher gesperrt */ }
};

interface Box { left: number; top: number; width: number; height: number }

/** Sichtbarer Teil der Zielstelle, mit etwas Rand und auf das Fenster begrenzt. */
function boxOf(el: Element): Box | null {
  const r = el.getBoundingClientRect();
  const pad = 6;
  const left = Math.max(pad, r.left - pad);
  const top = Math.max(pad, r.top - pad);
  const right = Math.min(window.innerWidth - pad, r.right + pad);
  const bottom = Math.min(window.innerHeight - pad, r.bottom + pad);
  if (right - left < 40 || bottom - top < 40) return null;
  return { left, top, width: right - left, height: bottom - top };
}

const sameBox = (a: Box | null, b: Box | null): boolean =>
  a === b || (!!a && !!b && Math.abs(a.left - b.left) < 1 && Math.abs(a.top - b.top) < 1 && Math.abs(a.width - b.width) < 1 && Math.abs(a.height - b.height) < 1);

export function Tour() {
  const step = useNexus((s) => s.tour);
  const setTour = useNexus((s) => s.setTour);
  const setView = useNexus((s) => s.setView);
  const [box, setBox] = useState<Box | null>(null);
  const [cardH, setCardH] = useState(200);
  const cardRef = useRef<HTMLDivElement>(null);
  const nextRef = useRef<HTMLButtonElement>(null);
  const def = step === null ? null : TOUR_STEPS[step];

  // Ansicht des Schritts öffnen und die Zielstelle verfolgen (Seiten laden nach, Layouts ändern sich).
  useEffect(() => {
    if (!def) return;
    markSeen();
    setView(def.view);
    setBox(null);
    let scrolled = false;
    const measure = () => {
      const el = document.querySelector(`[data-tour="${def.target}"]`);
      if (!el) return;
      if (!scrolled) {
        scrolled = true;
        el.scrollIntoView({ block: el.getBoundingClientRect().height < window.innerHeight * 0.7 ? 'center' : 'start' });
      }
      const next = boxOf(el);
      setBox((prev) => (sameBox(prev, next) ? prev : next));
    };
    measure();
    const id = window.setInterval(measure, 200);
    window.addEventListener('resize', measure);
    return () => {
      window.clearInterval(id);
      window.removeEventListener('resize', measure);
    };
  }, [def, setView]);

  useLayoutEffect(() => {
    if (cardRef.current) setCardH(cardRef.current.offsetHeight);
  }, [step, box]);

  useEffect(() => {
    if (step !== null) nextRef.current?.focus({ preventScroll: true });
  }, [step]);

  // Esc beendet den Rundgang, ohne dass die 3D-Ansicht dabei eine Ebene zurückgeht.
  useEffect(() => {
    if (step === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      setTour(null);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [step, setTour]);

  if (step === null || !def) return <TourInvite />;

  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const clampX = (x: number) => Math.min(Math.max(GAP, x), vw - CARD_W - GAP);
  let pos: { left: number; top: number };
  if (!box) pos = { left: clampX((vw - CARD_W) / 2), top: Math.max(GAP, vh - cardH - 28) };
  else if (box.top + box.height + GAP + cardH <= vh - GAP) pos = { left: clampX(box.left), top: box.top + box.height + GAP };
  else if (box.top - GAP - cardH >= GAP) pos = { left: clampX(box.left), top: box.top - GAP - cardH };
  else pos = { left: clampX(box.left + box.width - CARD_W - 20), top: Math.max(GAP, box.top + box.height - cardH - 20) };

  const last = step === TOUR_STEPS.length - 1;

  return (
    <>
      {box && (
        <div
          aria-hidden
          className="pointer-events-none fixed z-[70] rounded-[16px] transition-all duration-200"
          style={{ ...box, boxShadow: '0 0 0 9999px rgb(3 8 16 / 0.62)', outline: '2px solid var(--color-primary)' }}
        />
      )}
      <div
        ref={cardRef}
        role="dialog"
        aria-label={`Rundgang, Schritt ${step + 1} von ${TOUR_STEPS.length}: ${def.title}`}
        className="fixed z-[71] rounded-xl border border-line2 bg-card px-4 py-3.5 shadow-2xl transition-[left,top] duration-200"
        style={{ ...pos, width: CARD_W }}
      >
        <div className="flex items-center gap-2">
          <Compass className="size-4 shrink-0 text-primary" aria-hidden />
          <span className="label tnum flex-1">Rundgang · Schritt {step + 1} von {TOUR_STEPS.length}</span>
          <button type="button" className="icon-btn -mr-1.5 -mt-1" onClick={() => setTour(null)} aria-label="Rundgang beenden" title="Rundgang beenden (Esc)">
            <X className="size-4" aria-hidden />
          </button>
        </div>
        <h2 className="mt-1 text-[17px] font-semibold">{def.title}</h2>
        <p className="mt-1 text-[13.5px] leading-relaxed text-mute">{def.text}</p>
        <div className="mt-3 flex items-center gap-2">
          <span className="flex flex-1 gap-1.5" aria-hidden>
            {TOUR_STEPS.map((s, i) => <span key={s.target} className={`h-1.5 rounded-full ${i === step ? 'w-5 bg-primary' : 'w-1.5 bg-line2'}`} />)}
          </span>
          {step > 0 && (
            <button type="button" className="btn" onClick={() => setTour(step - 1)}>
              <ArrowLeft className="size-3.5" aria-hidden /> Zurück
            </button>
          )}
          <button ref={nextRef} type="button" className="btn btn-primary" onClick={() => setTour(last ? null : step + 1)}>
            {last ? 'Fertig' : <>Weiter <ArrowRight className="size-3.5" aria-hidden /></>}
          </button>
        </div>
      </div>
    </>
  );
}

/** Einladung beim ersten Besuch; verschwindet von selbst und kommt nicht wieder. */
function TourInvite() {
  const setTour = useNexus((s) => s.setTour);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (seen()) return;
    const show = window.setTimeout(() => setOpen(true), 1800);
    const hide = window.setTimeout(() => { setOpen(false); markSeen(); }, 26_000);
    return () => {
      window.clearTimeout(show);
      window.clearTimeout(hide);
    };
  }, []);
  if (!open) return null;
  const close = () => { setOpen(false); markSeen(); };
  return (
    <div role="status" className="glass fixed bottom-4 left-1/2 z-[60] flex w-[min(460px,calc(100vw-32px))] -translate-x-1/2 items-center gap-3 rounded-xl px-4 py-3 shadow-2xl">
      <Compass className="size-5 shrink-0 text-primary" aria-hidden />
      <div className="min-w-0 flex-1 text-[13.5px] leading-snug">
        <span className="font-semibold">Neu hier?</span> Der Rundgang erklärt den Leitstand in fünf Schritten.
      </div>
      <button type="button" className="btn btn-primary" onClick={() => { close(); setTour(0); }}>Rundgang starten</button>
      <button type="button" className="icon-btn" onClick={close} aria-label="Hinweis schließen"><X className="size-4" aria-hidden /></button>
    </div>
  );
}
