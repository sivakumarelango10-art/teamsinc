import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { StaticRouter } from 'react-router-dom';
import LegalPages from '../legal/LegalPages';
import PublicPage from './PublicPage';

/** The HTML of a public page, for the build. */
export const render = ({ path, needsApp }) => renderToStaticMarkup(
  <StaticRouter location={path}>{needsApp ? <LegalPages page={path.slice(1)} /> : <PublicPage path={path} />}</StaticRouter>
);
