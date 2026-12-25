import React from 'react';
import { reportPageError } from '../../utils/errorReporter';
import { forgetReloads, isChunkLoadError } from '../../utils/lazyWithRetry';
import { RetryButton } from './ErrorState';

const reload = () => {
  if (navigator.onLine === false) return; // the browser would replace the app with its own error page
  forgetReloads();
  window.location.reload();
};

/** Around one page or a part of it: what fails inside does not take the menu and the rest of the app away. */
class ChunkErrorBoundary extends React.Component {
  state = { error: null, reference: null };

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, errorInfo) {
    console.error(`${this.props.routeName} could not be shown:`, error, errorInfo);
    if (!isChunkLoadError(error)) reportPageError(error).then((reference) => this.setState({ reference }));
  }

  render() {
    const { error, reference } = this.state;
    if (!error) return this.props.children;
    const [title, text] = !isChunkLoadError(error) ? ['This page stopped working', 'The problem was recorded. Load the page again; what you had saved is still there.']
      : navigator.onLine === false ? ['You are offline', 'This page has not been opened on this device yet. Try again when you are connected.']
        : ['There is a new version of TeamSinc', 'Load the page again to use it.'];
    return (
      <div role="alert" className="flex min-h-[50vh] flex-1 flex-col items-center justify-center p-6 text-center">
        <h1 className="text-lg font-bold text-white">{title}</h1>
        <p className="mt-2 max-w-sm text-xs leading-relaxed text-neutral-400">{text}</p>
        {reference && <p className="mt-2 text-xs text-neutral-400">Reference: <code className="select-all text-neutral-200">{reference}</code></p>}
        <div className="mt-5 flex flex-wrap justify-center gap-3">
          <RetryButton onRetry={reload} />
          <a href="/" className="rounded-xl border border-neutral-700 px-4 py-2.5 text-xs font-semibold text-white transition hover:bg-neutral-900">Go to the dashboard</a>
        </div>
      </div>
    );
  }
}

export default ChunkErrorBoundary;
