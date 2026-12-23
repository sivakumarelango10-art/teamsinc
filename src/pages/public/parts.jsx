import React from 'react';

export const LINK = 'text-white underline underline-offset-4';
export const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white';

export const Lead = ({ title, children }) => (
  <div className="max-w-2xl space-y-4">
    <h1 className="text-balance text-4xl font-semibold leading-[1.1] tracking-tight text-white sm:text-5xl">{title}</h1>
    <p className="text-lg leading-relaxed text-neutral-300">{children}</p>
  </div>
);

export const Heading = ({ id, children }) => <h2 id={id} className="scroll-mt-24 text-2xl font-semibold tracking-tight text-white">{children}</h2>;
