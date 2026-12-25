import React from 'react';
import { StatusPage } from '../../pages/common/StatusPage';
import { reportPageError } from '../../utils/errorReporter';
import { forgetReloads, isChunkLoadError } from '../../utils/lazyWithRetry';

const reload = () => {
  forgetReloads();
  window.location.reload();
};

class ErrorBoundary extends React.Component {
  state = { error: null, reference: null };

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, errorInfo) {
    console.error('TeamSinc Uncaught Application Error:', error, errorInfo);
    if (!isChunkLoadError(error)) reportPageError(error).then((reference) => this.setState({ reference }));
  }

  render() {
    const { error, reference } = this.state;
    if (!error) return this.props.children;
    return <StatusPage kind={isChunkLoadError(error) ? 'updated' : 'failed'} reference={reference} onRetry={reload} />;
  }
}

export default ErrorBoundary;
