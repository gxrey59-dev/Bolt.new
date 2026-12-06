import { lazy, Suspense, useEffect, useState } from 'react';
import ErrorBoundary from '@/components/ErrorBoundary';
import type { HedgePowerFamily } from '../hedgePowers/types';

const Overlay = lazy(() => import('./PowerStation').then(module => ({ default: module.PowerDialog })));
export type PowerView = 'xmen' | HedgePowerFamily;

export default function PowerOverlayHost({ publicPractice = false }: { publicPractice?: boolean }) {
  const [view, setView] = useState<PowerView | null>(null);
  useEffect(() => {
    const openRoster = () => setView('xmen');
    const openHedge = (event: Event) => {
      const family = event instanceof CustomEvent ? event.detail : null;
      setView(family === 'geometry' || family === 'maxwell' || family === 'glass' ? family : 'phantom');
    };
    const close = () => setView(null);
    window.addEventListener('rise:close-powers', close);
    window.addEventListener('rise:open-xmen', openRoster);
    window.addEventListener('rise:open-hedge-powers', openHedge);
    return () => {
      window.removeEventListener('rise:close-powers', close);
      window.removeEventListener('rise:open-xmen', openRoster);
      window.removeEventListener('rise:open-hedge-powers', openHedge);
    };
  }, []);
  if (view === null) return null;
  const label = view === 'xmen' ? 'X-Men powers' : 'Hedge powers';
  return <ErrorBoundary label={label} resetKey={view}>
    <Suspense fallback={<p role="status">Loading {label}…</p>}>
      <Overlay publicPractice={publicPractice} view={view} close={() => setView(null)} />
    </Suspense>
  </ErrorBoundary>;
}
