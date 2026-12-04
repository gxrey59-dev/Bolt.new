import { lazy, Suspense, useEffect, useState } from 'react';
import ErrorBoundary from '@/components/ErrorBoundary';

const Overlay = lazy(() => import('./PowerStation').then(module => ({ default: module.PowerOverlay })));

export default function PowerOverlayHost({ publicPractice = false }: { publicPractice?: boolean }) {
  const [requested, setRequested] = useState(false);
  useEffect(() => {
    const open = () => setRequested(true);
    window.addEventListener('rise:open-xmen', open);
    return () => window.removeEventListener('rise:open-xmen', open);
  }, []);
  return requested ? <ErrorBoundary label="X-Men powers">
    <Suspense fallback={<p role="status">Loading X-Men powers…</p>}>
      <Overlay publicPractice={publicPractice} initiallyOpen />
    </Suspense>
  </ErrorBoundary> : null;
}
