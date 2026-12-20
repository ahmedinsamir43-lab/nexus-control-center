/**
 * Eingebettete 3D-Ansicht des Digital Twin: Canvas, Werkzeugleiste, Breadcrumb, Legende.
 * Die Szene selbst (three.js) wird als eigener Chunk nachgeladen.
 */
import { Component, Suspense, lazy, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  Box, ChevronRight, Eye, EyeOff, House, Maximize, Minimize, MousePointerClick, Rotate3d, RotateCcw, Workflow, ZoomIn, ZoomOut, ArrowLeft,
} from 'lucide-react';
import { ASSET_BY_ID, EQUIPMENT_BY_ID, SITE, ZONE_BY_ID } from '../../data/layout';
import { FLOW_COLOR } from '../../lib/colors';
import { useNexus } from '../../store/useNexus';
import { Segmented, cx } from '../ui';

const TwinCanvas = lazy(() => import('../../scene/TwinCanvas'));

export interface TwinViewProps {
  /** 'full' zeigt alle Werkzeuge, 'compact' nur Zoom/Reset (für eingebettete Ansichten). */
  toolbar?: 'full' | 'compact';
  /** Materialflusspartikel anzeigen. Ohne Angabe gilt der Schalter in der Werkzeugleiste. */
  showFlow?: boolean;
  /** Breadcrumb-Navigation über der Szene. */
  breadcrumb?: boolean;
  title?: string;
  className?: string;
  /** Fortschritt der verfolgten Einheit (Materialflussverfolgung). */
  onTraceProgress?: (p: number) => void;
}

class SceneBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="grid h-full place-items-center p-6 text-center">
        <div>
          <p className="font-semibold">Die 3D-Ansicht konnte nicht gestartet werden.</p>
          <p className="label mt-1">Der Browser stellt kein WebGL bereit. Alle Kennzahlen und Listen funktionieren weiterhin.</p>
          <button type="button" className="btn mt-3" onClick={() => this.setState({ failed: false })}>Erneut versuchen</button>
        </div>
      </div>
    );
  }
}

function Breadcrumb() {
  const selection = useNexus((s) => s.selection);
  const select = useNexus((s) => s.select);
  const parts: { label: string; onClick: () => void }[] = [{ label: SITE.short, onClick: () => select({ level: 'site' }) }];
  if (selection.level !== 'site') {
    const zone = selection.zone;
    parts.push({ label: ZONE_BY_ID[zone].name, onClick: () => select({ level: 'zone', zone }) });
    if (selection.level !== 'zone') {
      const equipment = selection.equipment;
      parts.push({ label: EQUIPMENT_BY_ID[equipment].name, onClick: () => select({ level: 'equipment', zone, equipment }) });
      if (selection.level === 'component') parts.push({ label: ASSET_BY_ID[selection.component].name, onClick: () => undefined });
    }
  }
  return (
    <nav aria-label="Position im Lagermodell" className="glass flex h-8 max-w-full items-center gap-0.5 overflow-hidden rounded-lg px-1.5 text-[13px]">
      {parts.map((p, i) => {
        const last = i === parts.length - 1;
        return (
          <span key={i} className="flex min-w-0 items-center">
            {i > 0 && <ChevronRight className="size-3.5 shrink-0 text-dim" aria-hidden />}
            <button
              type="button"
              onClick={p.onClick}
              disabled={last}
              aria-current={last ? 'location' : undefined}
              className={cx('flex items-center gap-1 truncate rounded px-1.5 py-0.5', last ? 'cursor-default font-semibold text-ink' : 'text-mute hover:text-ink')}
            >
              {i === 0 && <House className="size-3.5 shrink-0" aria-hidden />}
              <span className="truncate">{p.label}</span>
            </button>
          </span>
        );
      })}
    </nav>
  );
}

const FLOW_LEGEND: [string, string][] = [
  [FLOW_COLOR.normal, 'Normal'], [FLOW_COLOR.active, 'Verfolgt'], [FLOW_COLOR.high, 'Erhöhte Auslastung'], [FLOW_COLOR.blocked, 'Blockiert'],
];

export function TwinView({ toolbar = 'full', showFlow, breadcrumb = true, title, className, onTraceProgress }: TwinViewProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const [full, setFull] = useState(false);
  const [maximized, setMaximized] = useState(false);
  const level = useNexus((s) => s.selection.level);
  const viewMode = useNexus((s) => s.viewMode);
  const autoRotate = useNexus((s) => s.autoRotate);
  const showLabels = useNexus((s) => s.showLabels);
  const flowToggle = useNexus((s) => s.showFlow);
  const cameraCmd = useNexus((s) => s.cameraCmd);
  const setViewMode = useNexus((s) => s.setViewMode);
  const toggle = useNexus((s) => s.toggle);
  const select = useNexus((s) => s.select);
  const goUp = useNexus((s) => s.goUp);
  const flowOn = showFlow ?? flowToggle;

  useEffect(() => {
    const onChange = () => setFull(document.fullscreenElement === rootRef.current);
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);

  // Vollbild über die Browser-API; wo sie gesperrt ist, füllt die Ansicht stattdessen das Fenster.
  const toggleFullscreen = async () => {
    if (maximized) return setMaximized(false);
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await rootRef.current?.requestFullscreen();
    } catch {
      setMaximized(true);
    }
  };
  const isFull = full || maximized;
  const compact = toolbar === 'compact';

  return (
    <div
      ref={rootRef}
      className={cx('relative min-h-0 overflow-hidden rounded-[12px] border border-line bg-[#0d0d0f]', maximized && 'fixed inset-0 z-50 rounded-none', className)}
      onContextMenu={(e) => e.preventDefault()}
    >
      <SceneBoundary>
        <Suspense fallback={<div className="grid h-full place-items-center text-mute">3D-Modell wird geladen …</div>}>
          <TwinCanvas showFlow={flowOn} onTraceProgress={onTraceProgress} />
        </Suspense>
      </SceneBoundary>

      {/* Kopfzeile: Titel + Breadcrumb links, Werkzeuge rechts */}
      <div className={cx('pointer-events-none absolute inset-x-0 top-0 flex items-start gap-2 p-2.5', compact && 'flex-wrap')}>
        <div className={cx('pointer-events-auto flex min-w-0 flex-col gap-1.5', compact && 'order-2 max-w-full basis-full items-start')}>
          {title && (
            <div className="flex items-center gap-2 px-1 text-[15px] font-semibold">
              <Box className="size-[18px] text-mute" aria-hidden />
              <span className="truncate">{title}</span>
            </div>
          )}
          {breadcrumb && (
            <div className="flex min-w-0 items-center gap-1.5">
              {level !== 'site' && (
                <button type="button" className="glass grid size-8 shrink-0 place-items-center rounded-lg text-mute hover:text-ink" onClick={goUp} title="Eine Ebene zurück (Esc)" aria-label="Eine Ebene zurück">
                  <ArrowLeft className="size-4" />
                </button>
              )}
              <Breadcrumb />
            </div>
          )}
        </div>
        <div className="pointer-events-auto ml-auto flex shrink-0 flex-wrap items-center justify-end gap-1.5">
          {!compact && (
            <Segmented
              size="sm"
              ariaLabel="Ansicht"
              value={viewMode}
              onChange={setViewMode}
              options={[{ value: '3d', label: '3D', title: 'Perspektivische Ansicht' }, { value: '2d', label: '2D', title: 'Draufsicht' }]}
            />
          )}
          <div className="glass flex items-center rounded-lg p-0.5">
            <button type="button" className="icon-btn !size-7" onClick={() => cameraCmd('zoomIn')} title="Hineinzoomen" aria-label="Hineinzoomen"><ZoomIn className="size-4" /></button>
            <button type="button" className="icon-btn !size-7" onClick={() => cameraCmd('zoomOut')} title="Herauszoomen" aria-label="Herauszoomen"><ZoomOut className="size-4" /></button>
            {!compact && (
              <button type="button" className={cx('icon-btn !size-7', autoRotate && '!text-cyan')} aria-pressed={autoRotate} onClick={() => toggle('autoRotate')} title="Automatisch drehen" aria-label="Automatisch drehen">
                <Rotate3d className="size-4" />
              </button>
            )}
            {!compact && (
              <button type="button" className={cx('icon-btn !size-7', showLabels && '!text-cyan')} aria-pressed={showLabels} onClick={() => toggle('showLabels')} title="Beschriftungen ein/aus" aria-label="Beschriftungen ein/aus">
                {showLabels ? <Eye className="size-4" /> : <EyeOff className="size-4" />}
              </button>
            )}
            {!compact && showFlow === undefined && (
              <button type="button" className={cx('icon-btn !size-7', flowToggle && '!text-cyan')} aria-pressed={flowToggle} onClick={() => toggle('showFlow')} title="Materialfluss ein/aus" aria-label="Materialfluss ein/aus">
                <Workflow className="size-4" />
              </button>
            )}
            <button type="button" className="icon-btn !size-7" onClick={() => cameraCmd('focus')} title="Kamera auf Auswahl zurücksetzen" aria-label="Kamera zurücksetzen"><RotateCcw className="size-4" /></button>
            <button type="button" className="icon-btn !size-7" onClick={toggleFullscreen} title={isFull ? 'Vollbild beenden' : 'Vollbild'} aria-label="Vollbild umschalten">
              {isFull ? <Minimize className="size-4" /> : <Maximize className="size-4" />}
            </button>
          </div>
          {level !== 'site' && (
            <button type="button" className="glass flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[13px] font-medium hover:text-cyan" title="Zurück zur Gesamtansicht" onClick={() => { select({ level: 'site' }); cameraCmd('reset'); }}>
              <House className="size-4" /> {compact ? <span className="sr-only">Gesamtansicht</span> : 'Gesamtansicht'}
            </button>
          )}
        </div>
      </div>

      {/* Fußzeile: Bedienhinweis links, Legende rechts */}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-end justify-between gap-2 p-2.5">
        {!compact ? (
          <div className="glass flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-[12.5px] leading-tight text-mute">
            <MousePointerClick className="size-[18px] shrink-0" aria-hidden />
            <span>Klick wählt aus · Doppelklick zoomt hinein<br />Ziehen dreht · Rechte Maustaste verschiebt · Mausrad zoomt</span>
          </div>
        ) : <span />}
        {flowOn && (
          <ul className="glass flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg px-2.5 py-1.5 text-[12.5px] text-mute" aria-label="Legende Materialfluss">
            {FLOW_LEGEND.map(([color, label]) => (
              <li key={label} className="flex items-center gap-1.5 whitespace-nowrap">
                <span className="h-[3px] w-4 rounded-full" style={{ background: color }} />{label}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
