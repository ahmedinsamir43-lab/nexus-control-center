import { Bot, Boxes, ClipboardList, Cog, FileText, LayoutGrid, TriangleAlert, Truck, Undo2, Users, Workflow } from 'lucide-react';
import { SITE } from '../../data/layout';
import { openFaultCount } from '../../domain/selectors';
import { VIEW_HASH, useNexus, type View } from '../../store/useNexus';
import { cx } from '../ui';

const NAV: { view: View; label: string; icon: typeof Boxes }[] = [
  { view: 'overview', label: 'Übersicht', icon: LayoutGrid },
  { view: 'twin', label: '3D Lager', icon: Boxes },
  { view: 'flow', label: 'Materialfluss', icon: Workflow },
  { view: 'orders', label: 'Aufträge', icon: ClipboardList },
  { view: 'automation', label: 'Automation', icon: Cog },
  { view: 'shipping', label: 'Versand', icon: Truck },
  { view: 'returns', label: 'Retouren', icon: Undo2 },
  { view: 'incidents', label: 'Störungen', icon: TriangleAlert },
  { view: 'workforce', label: 'Schicht & Kapazität', icon: Users },
  { view: 'reports', label: 'Schichtberichte', icon: FileText },
  { view: 'analytics', label: 'Analytics & KI', icon: Bot },
];

/** Kleine isometrische Skizze des Campus für die Standortkarte. */
function SiteSketch() {
  return (
    <svg viewBox="0 0 160 70" className="block w-full" aria-hidden>
      <defs>
        <linearGradient id="sk-sky" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="#12233c" /><stop offset="1" stopColor="#0a1424" />
        </linearGradient>
      </defs>
      <rect width="160" height="70" rx="8" fill="url(#sk-sky)" />
      <g strokeLinejoin="round">
        <polygon points="20,44 80,30 140,44 80,58" fill="#0e1a2c" stroke="#27436d" />
        <polygon points="34,38 34,26 80,15 80,27" fill="#1c3558" />
        <polygon points="80,27 80,15 126,26 126,38" fill="#16294a" />
        <polygon points="34,26 80,15 126,26 80,37" fill="#2a4f84" />
        <polygon points="92,19 92,8 108,12 108,23" fill="#1f3c66" />
        <polygon points="92,8 100,6 116,10 108,12" fill="#3466a8" />
        <polygon points="108,12 116,10 116,21 108,23" fill="#19335a" />
        <path d="M40 40l40 9 40-9" stroke="#20c8e8" strokeWidth="1.2" fill="none" opacity="0.9" />
        <path d="M52 33l28 6 30-7" stroke="#17c98b" strokeWidth="1.2" fill="none" opacity="0.9" />
      </g>
    </svg>
  );
}

export function Sidebar() {
  const view = useNexus((s) => s.view);
  const setView = useNexus((s) => s.setView);
  const faults = useNexus((s) => openFaultCount(s.sim));
  return (
    <nav className="flex w-[196px] shrink-0 flex-col border-r border-line bg-[rgb(7_13_24_/_0.55)] py-3 max-[1280px]:w-[60px]" aria-label="Hauptnavigation">
      <ul className="space-y-0.5 px-2">
        {NAV.map(({ view: v, label, icon: Icon }) => {
          const active = v === view;
          return (
            <li key={v}>
              <a
                href={`#${VIEW_HASH[v]}`}
                onClick={(e) => { e.preventDefault(); setView(v); }}
                aria-current={active ? 'page' : undefined}
                title={label}
                className={cx(
                  'relative flex h-10 items-center gap-3 rounded-lg px-3 text-[14.5px] font-medium transition-colors',
                  active ? 'bg-[rgb(35_137_255_/_0.2)] text-ink' : 'text-mute hover:bg-[rgb(126_160_214_/_0.08)] hover:text-ink',
                )}
              >
                {active && <span className="absolute -left-2 top-1.5 h-7 w-[3px] rounded-r bg-primary" />}
                <Icon className="size-[19px] shrink-0" aria-hidden />
                <span className="truncate max-[1280px]:hidden">{label}</span>
                {v === 'incidents' && faults > 0 && (
                  <span className="ml-auto grid h-5 min-w-5 place-items-center rounded-full bg-danger px-1 text-[12px] font-semibold text-white max-[1280px]:absolute max-[1280px]:right-0.5 max-[1280px]:top-0.5" aria-label={`${faults} aktive Störungen`}>
                    {faults}
                  </span>
                )}
              </a>
            </li>
          );
        })}
      </ul>
      <div className="mt-auto px-3 max-[1280px]:hidden">
        <div className="overflow-hidden rounded-lg border border-line"><SiteSketch /></div>
        <p className="mt-2 text-[13px] leading-snug">{SITE.name}</p>
        <p className="label mt-1 leading-snug">Fiktiver Standort. Alle Kennzahlen sind simulierte Demo-Daten.</p>
      </div>
    </nav>
  );
}
