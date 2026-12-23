import React from 'react';
import { SINC } from '../../pages/public/pageList';

export const SincLink = ({ children = 'SINC', className = 'text-white underline underline-offset-4' }) => <a href={SINC.link} className={className}>{children}</a>;

export const FounderLink = () => <a href={SINC.founder.link} className="text-white underline underline-offset-4">{SINC.founder.name}</a>;

/** Says whose product this is and who made it. */
export const SincCredit = ({ withFounder = true, className = '' }) => (
  <div className={`space-y-1.5 text-neutral-400 ${className}`}>
    <p>TeamSinc is a product of <SincLink />, the {SINC.fullName}</p>
    {withFounder && <p>Founder: <FounderLink />. Developed by {SINC.founder.name} and SINC</p>}
  </div>
);
