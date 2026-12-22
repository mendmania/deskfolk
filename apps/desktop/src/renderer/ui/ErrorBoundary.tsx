import { Component, type ErrorInfo, type ReactNode } from 'react';

interface State {
  error: Error | null;
}

/**
 * Last line of defence for the interface. Work lives in the database in the
 * trusted process, so a display failure loses nothing: say so, and offer to
 * reload the view.
 */
export class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  override state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[deskfolk] interface error', error, info.componentStack);
  }

  override render(): ReactNode {
    if (!this.state.error) return this.props.children;
    return (
      <div className="flex h-full items-center justify-center bg-paper p-10" role="alert">
        <div className="max-w-[520px]">
          <h1 className="text-2xl font-semibold">This screen could not be shown</h1>
          <p className="mt-2 text-lg leading-relaxed text-muted">Your work is safe: everything is saved on this computer as you go. Reload the view to continue.</p>
          <p className="mt-3 rounded-sm border border-line bg-sunken px-3 py-2 font-mono text-sm text-muted">{this.state.error.message}</p>
          <button type="button" onClick={() => window.location.reload()} className="mt-4 h-9 rounded-sm border border-ink/70 bg-accent px-3.5 font-medium text-accent-ink shadow-pixel">
            Reload the view
          </button>
        </div>
      </div>
    );
  }
}
