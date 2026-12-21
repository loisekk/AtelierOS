import React from 'react';
import { createManualDatabaseBackup, isTauriDesktop } from '../platform/desktopBridge';

interface State {
  hasError: boolean;
  message: string;
}

export class AppErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  public state: State = {
    hasError: false,
    message: '',
  };

  public static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      message: error?.message || 'Unexpected rendering error',
    };
  }

  public componentDidCatch(error: Error): void {
    console.error('[AtelierOS] Unhandled UI exception caught by boundary:', error);
    if (isTauriDesktop()) {
      void createManualDatabaseBackup('ui_error_boundary').catch(() => {});
    }
  }

  private handleReload = (): void => {
    window.location.reload();
  };

  public render(): React.ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div
        role="alert"
        className="w-screen h-screen flex items-center justify-center p-6"
        style={{
          background: '#141110',
          color: '#F5EDE4',
          fontFamily: "'JetBrains Mono', ui-monospace, monospace",
        }}
      >
        <div
          className="max-w-lg w-full rounded-2xl p-7 border"
          style={{
            background: '#1C1715',
            borderColor: 'rgba(212, 98, 43, 0.35)',
            boxShadow: '0 24px 64px rgba(0, 0, 0, 0.65)',
          }}
        >
          <div className="flex items-center gap-3 mb-4">
            <div
              className="w-10 h-10 rounded-xl flex items-center justify-center"
              style={{ background: 'linear-gradient(135deg, #D4622B, #7C3AED)' }}
            >
              <i className="fa-solid fa-brain text-white text-lg" />
            </div>
            <div>
              <h1 className="text-base font-bold m-0">AtelierOS Recovery Mode</h1>
              <p className="text-xs opacity-70 m-0">Your workspace database was preserved automatically.</p>
            </div>
          </div>

          <p
            className="text-xs font-mono p-3 rounded-lg mb-5 break-words"
            style={{ background: 'rgba(0, 0, 0, 0.35)', color: '#FCA5A5' }}
          >
            {this.state.message}
          </p>

          <button
            type="button"
            onClick={this.handleReload}
            className="px-4 py-2.5 rounded-lg text-xs font-semibold text-white cursor-pointer border-0"
            style={{ background: '#D4622B' }}
          >
            Reload AtelierOS
          </button>
        </div>
      </div>
    );
  }
}
