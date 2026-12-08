import { Component, type ErrorInfo, type ReactNode } from 'react';
import { attemptChunkRecoveryReload, isChunkLoadError } from '../../utils/chunkRecovery';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = {
    hasError: false,
    error: null,
  };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('Unhandled application error:', error, errorInfo);
    if (isChunkLoadError(error)) {
      attemptChunkRecoveryReload();
    }
  }

  private handleReset = () => {
    this.setState({ hasError: false, error: null });
  };

  private handleReload = () => {
    attemptChunkRecoveryReload({ force: true });
  };

  private handleResetNavigation = () => {
    try {
      const url = new URL(window.location.href);
      url.searchParams.delete('character');
      url.searchParams.delete('readonly');
      url.searchParams.delete('party');
      window.history.replaceState({}, '', url.toString());
    } catch {
      // ignore URL errors
    }
    window.location.reload();
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const chunkError = isChunkLoadError(this.state.error);

    return (
      <div className="min-h-screen rev-canvas flex items-center justify-center p-4 font-sans">
        <div className="sheet-panel max-w-lg w-full p-6 sm:p-8 flex flex-col gap-5 shadow-2xl">
          <div className="flex flex-col gap-1.5 border-b rev-divider pb-4">
            <span
              className="text-xs font-bold uppercase tracking-[0.25em]"
              style={{ color: 'var(--rev-accent-text)' }}
            >
              {chunkError ? 'Update Available' : 'Application Error'}
            </span>
            <h1 className="text-2xl font-spectral font-bold" style={{ color: 'var(--rev-text-bright)' }}>
              {chunkError ? 'A new version was deployed' : 'Something went wrong'}
            </h1>
            <p className="text-sm leading-relaxed" style={{ color: 'var(--rev-text-muted)' }}>
              {chunkError
                ? 'This view referenced an older app bundle after a recent update. Reload to load the latest files.'
                : 'An unexpected error interrupted this view. Your saved characters and parties in the database are safe.'}
            </p>
          </div>

          {this.state.error?.message && (
            <div
              className="rev-inset p-3 text-xs font-mono break-words max-h-36 overflow-y-auto"
              style={{ color: 'var(--rev-neg-text)' }}
            >
              {this.state.error.message}
            </div>
          )}

          <div className="flex flex-col sm:flex-row gap-2.5">
            <button
              type="button"
              onClick={this.handleReset}
              className="flex-1 py-2.5 px-4 text-sm font-bold rev-btn-secondary"
            >
              Try Again
            </button>
            <button
              type="button"
              onClick={this.handleReload}
              className="flex-1 py-2.5 px-4 text-sm font-bold rev-btn-primary"
            >
              Reload App
            </button>
            <button
              type="button"
              onClick={this.handleResetNavigation}
              className="flex-1 py-2.5 px-4 text-sm font-bold rev-btn-secondary"
            >
              Return Home
            </button>
          </div>
        </div>
      </div>
    );
  }
}
