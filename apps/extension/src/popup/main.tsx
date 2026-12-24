import React from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';

class PopupErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean; message: string }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(err: Error) {
    return { hasError: true, message: err?.message || 'Unexpected extension UI error' };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="container">
          <header className="header">
            <div className="brand">
              <span className="logo">JS</span>
              <span>JobSpirit</span>
            </div>
          </header>
          <main className="content">
            <div className="card">
              <h2 className="card-title">Something went wrong</h2>
              <p className="muted">{this.state.message}</p>
              <button
                className="btn block"
                type="button"
                onClick={() => window.location.reload()}
              >
                Reload assistant
              </button>
            </div>
          </main>
        </div>
      );
    }
    return this.props.children;
  }
}

const rootEl = document.getElementById('root');
if (rootEl) {
  createRoot(rootEl).render(
    <PopupErrorBoundary>
      <App />
    </PopupErrorBoundary>,
  );
}
