import { useState } from 'react';
import { CalendarDays, Clock, Compass, Maximize, Minimize, Pause, Play, Users } from 'lucide-react';
import { SITE } from '../../data/layout';
import { fmtDate, fmtTime } from '../../lib/format';
import { openFaultCount } from '../../domain/selectors';
import { shiftAt } from '../../sim/demand';
import { useNexus, type Speed } from '../../store/useNexus';
import { Segmented, StatusDot } from '../ui';
import { Logo } from './Logo';

export function Header() {
  const now = useNexus((s) => s.sim.now);
  const running = useNexus((s) => s.running);
  const speed = useNexus((s) => s.speed);
  const faults = useNexus((s) => openFaultCount(s.sim));
  const worst = useNexus((s) => (Object.values(s.sim.zones).some((z) => z.status === 'critical') ? 'critical' : faults > 0 ? 'warn' : 'ok'));
  const setRunning = useNexus((s) => s.setRunning);
  const setSpeed = useNexus((s) => s.setSpeed);
  const setTour = useNexus((s) => s.setTour);
  const [full, setFull] = useState(false);
  const shift = shiftAt(now);
  const pad = (h: number) => `${String(h).padStart(2, '0')}:00`;

  const toggleFullscreen = async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
      setFull(Boolean(document.fullscreenElement));
    } catch {
      /* Vollbild ist in manchen eingebetteten Umgebungen gesperrt. */
    }
  };

  return (
    <header className="flex h-[60px] shrink-0 items-center gap-4 border-b border-line bg-[rgb(7_13_24_/_0.7)] px-4 backdrop-blur">
      <div className="flex items-center gap-2.5">
        <Logo size={40} />
        <span className="text-[24px] font-semibold tracking-[0.02em]">NEXUS</span>
      </div>
      <div className="h-8 w-px bg-line2" />
      <div className="min-w-0 leading-tight">
        <div className="truncate text-[17px] font-medium">Intralogistics Control Center</div>
        <div className="label truncate">{SITE.name}</div>
      </div>

      <div className="ml-auto flex items-center gap-x-4 text-[14px]">
        <span className="flex items-center gap-2" title="Die Anwendung läuft mit simulierten Demo-Daten, nicht mit realen Betriebsdaten.">
          <StatusDot status={running ? 'ok' : 'maintenance'} pulse={false} />
          <span className="font-medium">{running ? 'Live' : 'Pausiert'}</span>
          <span className="rounded-md border border-line2 px-1.5 py-px text-[12px] font-medium text-mute">Demo-Daten</span>
        </span>
        <span className="hidden h-5 w-px bg-line2 lg:block" />
        <span className="hidden items-center gap-1.5 lg:flex"><CalendarDays className="size-[17px] text-mute" />{fmtDate(now)}</span>
        <span className="tnum flex items-center gap-1.5" title="Uhrzeit der Simulation (Demo). Der Standort arbeitet im Zweischichtbetrieb von 06:00 bis 22:00 Uhr; außerhalb dieser Zeit startet die Demo acht Stunden früher in der Spätschicht."><Clock className="size-[17px] text-mute" />{fmtTime(now)}</span>
        <span className="hidden h-5 w-px bg-line2 xl:block" />
        <span className="hidden items-center gap-1.5 xl:flex"><Users className="size-[17px] text-mute" />{shift.name} ({pad(shift.from)} – {pad(shift.to)})</span>
        <span className="hidden h-5 w-px bg-line2 xl:block" />
        <span className="hidden items-center gap-2 xl:flex" title="Gesamtstatus aller Bereiche">
          <StatusDot status={worst} pulse />
          {worst === 'ok' ? 'Systeme normal' : `${faults} ${faults === 1 ? 'Störung' : 'Störungen'} aktiv`}
        </span>
        <button type="button" className="btn" onClick={() => setTour(0)} title="Rundgang: der Leitstand in fünf Schritten erklärt" aria-label="Rundgang starten">
          <Compass className="size-4" aria-hidden />
          <span className="hidden 2xl:inline">Rundgang</span>
        </button>
        <div className="flex items-center gap-1.5" title="Geschwindigkeit der Demo-Simulation">
          <button type="button" className="icon-btn" aria-label={running ? 'Simulation pausieren' : 'Simulation fortsetzen'} onClick={() => setRunning(!running)}>
            {running ? <Pause className="size-4" /> : <Play className="size-4" />}
          </button>
          <Segmented<`${Speed}`>
            size="sm"
            ariaLabel="Simulationsgeschwindigkeit"
            value={`${speed}`}
            onChange={(v) => setSpeed(Number(v) as Speed)}
            options={[
              { value: '1', label: '1×', title: 'Echtzeit' },
              { value: '10', label: '10×', title: '10-fache Geschwindigkeit' },
              { value: '60', label: '60×', title: '1 Sekunde = 1 Minute' },
            ]}
          />
        </div>
        <button type="button" className="icon-btn" onClick={toggleFullscreen} aria-label="Vollbild umschalten" title="Vollbild">
          {full ? <Minimize className="size-[18px]" /> : <Maximize className="size-[18px]" />}
        </button>
      </div>
    </header>
  );
}
