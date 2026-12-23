import React from 'react';
import { SINC } from '../../pages/public/pageList';

export const SincLink = ({ children = 'SINC', className = 'text-white underline underline-offset-4' }) => <a href={SINC.link} className={className}>{children}</a>;

/** Says whose product this is. */
export const SincCredit = ({ className = '' }) => (
  <p className={`text-neutral-400 ${className}`}>TeamSinc is a product of <SincLink />, the {SINC.fullName}</p>
);
