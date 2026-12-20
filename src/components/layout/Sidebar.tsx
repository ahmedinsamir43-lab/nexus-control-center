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
      <g strokeLinejoin="round" fill="none" stroke="#9a9aa0" strokeWidth="1">
        <polygon points="20,44 80,30 140,44 80,58" opacity="0.5" />
        <polygon points="34,38 34,26 80,15 80,27" />
        <polygon points="80,27 80,15 126,26 126,38" />
        <polygon points="34,26 80,15 126,26 80,37" fill="#232325" />
        <polygon points="92,19 92,8 108,12 108,23" />
        <polygon points="92,8 100,6 116,10 108,12" fill="#232325" />
        <polygon points="108,12 116,10 116,21 108,23" />
        <path d="M40 40l40 9 40-9" stroke="#2389ff" strokeWidth="1.2" />
      </g>
    </svg>
  );
}

export function Sidebar() {
  const view = useNexus((s) => s.view);
  const setView = useNexus((s) => s.setView);
  const faults = useNexus((s) => openFaultCount(s.sim));
  return (
    <nav className="flex w-[208px] shrink-0 flex-col border-r border-line bg-black/20 py-3 max-[1280px]:w-[60px]" aria-label="Hauptnavigation">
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
                  'relative flex h-9 items-center gap-2.5 rounded-lg px-3 text-[14px] transition-colors',
                  active ? 'bg-raise font-medium text-ink shadow-[inset_0_1px_0_rgb(255_255_255_/_0.08)]' : 'text-mute hover:bg-[rgb(237_237_237_/_0.05)] hover:text-ink',
                )}
              >
                <Icon className={cx('size-[18px] shrink-0', active ? 'text-primary' : 'text-dim')} strokeWidth={1.5} aria-hidden />
                <span className="truncate max-[1280px]:hidden">{label}</span>
                {v === 'incidents' && faults > 0 && (
                  <span className="tnum ml-auto flex items-center gap-1.5 text-[12px] text-mute max-[1280px]:absolute max-[1280px]:right-1 max-[1280px]:top-0.5" aria-label={`${faults} aktive Störungen`}>
                    <span className="size-1.5 rounded-full bg-danger" aria-hidden />{faults}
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
