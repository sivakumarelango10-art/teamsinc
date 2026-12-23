import React from 'react';
import { RefreshCw, Home, Sparkles } from 'lucide-react';
import { StatusPage } from '../../pages/common/StatusPage';
import { reportPageError } from '../../utils/errorReporter';
import { isChunkLoadError } from '../../utils/lazyWithRetry';

class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null, reference: null };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  componentDidCatch(error, errorInfo) {
    console.error('TeamSinc Uncaught Application Error:', error, errorInfo);
    if (!isChunkLoadError(error)) reportPageError(error).then((reference) => this.setState({ reference }));
  }

  handleReload = () => {
    try {
      if (typeof window !== 'undefined' && window.sessionStorage) {
        Object.keys(sessionStorage).forEach((key) => {
          if (key.startsWith('teamsync_reload_') || key.startsWith('teamsync_preload_')) {
            sessionStorage.removeItem(key);
          }
        });
      }
    } catch {
      // Storage is blocked, so there are no markers.
    }

    window.location.reload();
  };

  handleGoHome = () => {
    window.location.href = '/';
  };

  render() {
    if (this.state.hasError) {
      const isChunk = isChunkLoadError(this.state.error);

      if (isChunk) {
        return (
          <div className="min-h-screen bg-black text-white flex flex-col items-center justify-center p-6 text-center animate-fadeIn">
            <div className="w-16 h-16 rounded-2xl bg-blue-500/10 border border-blue-500/20 flex items-center justify-center text-blue-400 mb-6 shadow-xl">
              <Sparkles className="w-8 h-8" />
            </div>

            <h1 className="text-xl md:text-2xl font-black tracking-tight mb-2">
              New Update Available
            </h1>
            <p className="text-xs md:text-sm text-neutral-400 max-w-md mb-6 leading-relaxed">
              TeamSync has been updated with new features and improvements. Please reload to activate the latest release.
            </p>

            <div className="flex items-center gap-3">
              <button
                onClick={this.handleReload}
                className="px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-always-white font-bold text-xs flex items-center gap-2 transition cursor-pointer shadow-lg shadow-blue-500/20"
              >
                <RefreshCw className="w-4 h-4" />
                Reload TeamSync
              </button>
              <button
                onClick={this.handleGoHome}
                className="px-5 py-2.5 rounded-xl bg-neutral-900 hover:bg-neutral-800 border border-neutral-700 text-neutral-200 font-semibold text-xs flex items-center gap-2 transition cursor-pointer"
              >
                <Home className="w-4 h-4" />
                Go to Home
              </button>
            </div>
          </div>
        );
      }

      return <StatusPage kind="failed" reference={this.state.reference} />;
    }

    return this.props.children;
  }
}

export default ErrorBoundary;
