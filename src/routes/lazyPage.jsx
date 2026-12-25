import React, { Suspense } from 'react';
import ChunkErrorBoundary from '../components/common/ChunkErrorBoundary';
import { RouteLoader } from '../components/common/loading';
import { lazyWithRetry } from '../utils/lazyWithRetry';

/** A page whose code is loaded when it is opened. While it loads, or when it fails, the menu around it stays. */
export function lazyPage(load, name) {
  const Page = lazyWithRetry(load, name);
  return function LazyPage(props) {
    return <ChunkErrorBoundary routeName={name}><Suspense fallback={<RouteLoader />}><Page {...props} /></Suspense></ChunkErrorBoundary>;
  };
}
