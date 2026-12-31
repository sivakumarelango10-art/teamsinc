import React from 'react';
import { IS_DEMO } from '../../utils/demo';

/** Nobody should take the demo for the real workspace. */
export const DemoBar = () => (IS_DEMO
  ? <p className="border-b border-neutral-800 bg-neutral-900 px-4 py-2 text-center text-xs text-neutral-200">Demo workspace. The people are invented and everything is reset every night.</p>
  : null);
