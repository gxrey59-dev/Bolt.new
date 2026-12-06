import { Component, type ErrorInfo, type ReactNode } from 'react';
import { TriangleAlert } from 'lucide-react';

interface Props {
  children: ReactNode;
  label?: string;
  resetKey?: string;
  reloadScreen?: string;
}

interface State { failed: boolean; resetKey?: string; }

export default class ErrorBoundary extends Component<Props, State> {
  state: State = { failed: false, resetKey: this.props.resetKey };

  static getDerivedStateFromProps(props: Props, state: State): Partial<State> | null {
    return props.resetKey !== state.resetKey ? { failed: false, resetKey: props.resetKey } : null;
  }

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Panel crashed', this.props.label, error, info.componentStack);
  }

  render() {
    const { children, label = 'This panel', reloadScreen } = this.props;
    if (!this.state.failed) return children;
    const buttonClass = 'rounded-lg border border-zinc-700 px-4 py-2 text-xs font-semibold text-zinc-200 hover:bg-zinc-800';
    return (
      <div role="alert" className="rounded-2xl border border-red-500/30 bg-red-500/5 p-6 text-center">
        <TriangleAlert aria-hidden="true" className="mx-auto mb-3 h-8 w-8 text-red-400" />
        <h2 className="mb-1 text-sm font-semibold text-red-300">{label} could not load</h2>
        <p className="text-xs text-zinc-400">Rebuild this view to try again. If the problem persists, reload the app.</p>
        <div className="mt-4 flex flex-wrap justify-center gap-2">
          <button type="button" onClick={() => this.setState({ failed: false })} className={buttonClass}>
            Rebuild view
          </button>
          <button type="button" onClick={() => {
            // A rejected lazy import stays cached for this document.
            if (reloadScreen) window.history.replaceState(window.history.state, '', '#' + reloadScreen);
            window.location.reload();
          }} className={buttonClass}>
            Reload app
          </button>
        </div>
      </div>
    );
  }
}
