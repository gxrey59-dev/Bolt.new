import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import './terminal-nav.css';

type Props<T extends string> = {
  tabs: { id: T; label: string; icon: LucideIcon }[];
  active: string;
  status?: ReactNode;
  onSelect: (id: T) => void;
  onSignOut?: () => void;
};

export default function TerminalNav<T extends string>({ tabs, active, onSelect, onSignOut, status }: Props<T>) {
  return <nav id="workspace-index" className="pit-nav" aria-label="Workspace">
    <div className="pit-heading">
      <div><p>RISE / OPERATOR WORKSPACE</p><h1>Pit Lane</h1></div>
      <div className="pit-nav-meta"><a className="pit-play" href="#play" aria-current={active === 'play' ? 'page' : undefined}>Strategy Table</a><span>{tabs.length} sections</span>{onSignOut && <button onClick={onSignOut}>Sign out</button>}</div>
    </div>
    {status}
    <div className="pit-grid">
      {tabs.map(({ id, label, icon: Icon }) => <button type="button" key={id} onClick={() => onSelect(id)}
        aria-current={active === id ? 'page' : undefined}><Icon size={16} aria-hidden="true" />{label}</button>)}
    </div>
  </nav>;
}
