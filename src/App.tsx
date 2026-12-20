import { FileText } from 'lucide-react';
import { Component, Suspense, lazy, useEffect, type ReactNode } from 'react';
import { Header } from './components/layout/Header';
import { Sidebar } from './components/layout/Sidebar';
import { Tour } from './components/layout/Tour';
import { useNexus, type View } from './store/useNexus';

/** Jede Seite ist ein eigener Chunk – die 3D-Szene wird erst geladen, wenn sie gebraucht wird. */
const PAGES: Record<View, React.LazyExoticComponent<() => ReactNode>> = {
  overview: lazy(() => import('./pages/OverviewPage')),
  twin: lazy(() => import('./pages/TwinPage')),
  flow: lazy(() => import('./pages/FlowPage')),
  orders: lazy(() => import('./pages/OrdersPage')),
  automation: lazy(() => import('./pages/AutomationPage')),
  shipping: lazy(() => import('./pages/ShippingPage')),
  returns: lazy(() => import('./pages/ReturnsPage')),
  incidents: lazy(() => import('./pages/IncidentsPage')),
  workforce: lazy(() => import('./pages/WorkforcePage')),
  reports: lazy(() => import('./pages/ReportsPage')),
  analytics: lazy(() => import('./pages/AnalyticsPage')),
};

class ErrorBoundary extends Component<{ children: ReactNode; resetKey: string }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  componentDidUpdate(prev: { resetKey: string }) {
    if (prev.resetKey !== this.props.resetKey && this.state.error) this.setState({ error: null });
  }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="grid h-full place-items-center p-8">
        <div className="panel max-w-lg p-6">
          <h2 className="text-[17px] font-semibold">Diese Ansicht konnte nicht geladen werden</h2>
          <p className="label mt-2">{this.state.error.message}</p>
          <button type="button" className="btn btn-primary mt-4" onClick={() => this.setState({ error: null })}>Erneut versuchen</button>
        </div>
      </div>
    );
  }
}

export function App() {
  const view = useNexus((s) => s.view);
  const Page = PAGES[view];

  // Simulationstakt: einmal pro Sekunde, die Geschwindigkeit skaliert die simulierte Zeit.
  useEffect(() => {
    let last = performance.now();
    const id = window.setInterval(() => {
      const now = performance.now();
      const dt = Math.min(5, (now - last) / 1000);
      last = now;
      useNexus.getState().tick(dt);
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  // Archiv der Schichtberichte (zwei Vorschichten) kurz nach dem ersten Bild im Hintergrund aufbauen.
  useEffect(() => {
    const id = window.setTimeout(() => useNexus.getState().initReports(), 800);
    return () => window.clearTimeout(id);
  }, []);

  // Esc geht im 3D-Drilldown eine Ebene zurück.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (e.key === 'Escape' && tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT') useNexus.getState().goUp();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <div className="relative isolate flex h-full flex-col">
      <div className="app-backdrop" aria-hidden="true" />
      <Header />
      <div className="flex min-h-0 flex-1">
        <Sidebar />
        <main className="min-h-0 min-w-0 flex-1">
          <ErrorBoundary resetKey={view}>
            <Suspense fallback={<div className="grid h-full place-items-center text-mute">Ansicht wird geladen …</div>}>
              <Page />
            </Suspense>
          </ErrorBoundary>
        </main>
      </div>
      <ReportNotice />
      <Tour />
    </div>
  );
}

/** Hinweis unten rechts, sobald zum Schichtende automatisch ein Bericht erstellt wurde. */
function ReportNotice() {
  const notice = useNexus((s) => s.reportNotice);
  const dismiss = useNexus((s) => s.dismissReportNotice);
  const open = () => {
    const st = useNexus.getState();
    if (notice) st.selectReport(notice.id);
    st.setView('reports');
    dismiss();
  };
  useEffect(() => {
    if (!notice) return;
    const id = window.setTimeout(dismiss, 30_000);
    return () => window.clearTimeout(id);
  }, [notice, dismiss]);
  if (!notice) return null;
  return (
    <div role="status" className="glass fixed bottom-4 right-4 z-[60] flex max-w-[420px] items-start gap-3 rounded-xl px-4 py-3 shadow-2xl">
      <FileText className="mt-0.5 size-5 shrink-0 text-cyan" aria-hidden />
      <div className="min-w-0 flex-1">
        <div className="font-semibold">Schichtbericht automatisch erstellt</div>
        <div className="label mt-0.5">{notice.title}</div>
        <div className="mt-2 flex gap-2">
          <button type="button" className="btn btn-primary" onClick={open}>Bericht öffnen</button>
          <button type="button" className="btn" onClick={dismiss}>Schließen</button>
        </div>
      </div>
    </div>
  );
}
