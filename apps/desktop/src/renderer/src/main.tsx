import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App';
import { ProgressWindow } from './components/progress/ProgressWindow';
import './styles/index.css';

class ErrorBoundary extends React.Component<{ children: React.ReactNode }, { hasError: boolean; error: Error | null }> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, error: null };
  }
  static getDerivedStateFromError(error: Error) {
    return { hasError: true, error };
  }
  componentDidCatch(error: Error, errorInfo: any) {
    console.error('TurboGet Render Error:', error, errorInfo);
  }
  render() {
    if (this.state.hasError) {
      return (
        <div style={{ padding: 30, color: '#b00020', background: '#ffffff', height: '100vh', fontFamily: 'sans-serif' }}>
          <h2>Error al cargar la interfaz de TurboGet</h2>
          <pre style={{ background: '#f4f4f4', padding: 15, borderRadius: 6, color: '#222', overflowX: 'auto' }}>
            {this.state.error?.stack || this.state.error?.message}
          </pre>
          <button
            onClick={() => window.location.reload()}
            style={{ marginTop: 15, padding: '8px 16px', background: '#3b82f6', color: '#fff', border: 'none', borderRadius: 6, cursor: 'pointer' }}
          >
            Recargar
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

// The same page also serves each download's own progress window ("#progress=<id>").
const progressMatch = /^#progress=(.+)$/.exec(window.location.hash);
const progressId = progressMatch ? decodeURIComponent(progressMatch[1]) : null;

const rootElement = document.getElementById('root');
if (rootElement) {
  ReactDOM.createRoot(rootElement).render(
    <React.StrictMode>
      <ErrorBoundary>
        {progressId ? <ProgressWindow id={progressId} /> : <App />}
      </ErrorBoundary>
    </React.StrictMode>
  );
}
