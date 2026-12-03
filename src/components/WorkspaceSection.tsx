import { useEffect, useRef, useState, Suspense, type ReactNode } from 'react';
import { ChevronUp, type LucideIcon } from 'lucide-react';
import ErrorBoundary from './ErrorBoundary';
import { PanelVisible } from '@/lib/useVisibilityPolling';

interface Props {
  id: string;
  label: string;
  icon: LucideIcon;
  selected: boolean;
  children: ReactNode;
}

export function WorkspaceSection({ id, label, icon: Icon, selected, children }: Props) {
  const section = useRef<HTMLElement>(null);
  const [near, setNear] = useState(false);
  const [visited, setVisited] = useState(selected);
  useEffect(() => {
    const element = section.current;
    if (!element) return;
    const observer = new IntersectionObserver(([entry]) => {
      setNear(entry.isIntersecting);
      if (entry.isIntersecting) setVisited(true);
    }, { rootMargin: '200px 0px' });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return <section ref={section} id={'section-' + id} className="mega-section" aria-labelledby={'title-' + id}>
    <div className="mega-section-bar">
      <h2 id={'title-' + id}><Icon size={17} aria-hidden="true" />{label}</h2>
      <a href="#workspace-index" aria-label={label + ' — back to all sections'}><ChevronUp size={16} />All sections</a>
    </div>
    <div className="mega-section-body">
      <PanelVisible.Provider value={near}>
        <ErrorBoundary><Suspense fallback={<p role="status">Loading {label}…</p>}>
          {(visited || selected) && children}
        </Suspense></ErrorBoundary>
      </PanelVisible.Provider>
    </div>
  </section>;
}
