import React from 'react';
import { Link } from 'react-router-dom';

export const LegalLinks = ({ className = '' }) => (
  <nav aria-label="Legal" className={`flex flex-wrap gap-x-5 gap-y-1 text-xs text-neutral-400 ${className}`}>
    {[['/terms', 'Terms'], ['/privacy', 'Privacy'], ['/cookies', 'Cookies']].map(([path, label]) => (
      <Link key={path} to={path} className="py-1 underline-offset-4 transition hover:text-white hover:underline">{label}</Link>
    ))}
  </nav>
);
