import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';
import { PUBLIC_PAGES, SINC, SITE } from '../src/pages/public/pageList.js';

const escapeHtml = (text) => text.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');

/** Only facts: no ratings, prices or addresses, because there are none. */
function structuredData({ path: pagePath, name, title, description }) {
  const url = SITE + pagePath;
  // The same ids as on the website of SINC, so that both sites speak of one organisation and one founder.
  const founder = { '@type': 'Person', '@id': `${SINC.founder.link}#person`, name: SINC.founder.name, jobTitle: 'Founder', url: SINC.founder.link };
  const organisation = { '@type': 'Organization', '@id': `${SINC.url}#organization`, name: SINC.name, alternateName: [SINC.fullName, 'SINC Community', 'sincommunity'], url: SINC.url, logo: SINC.logo, sameAs: SINC.profiles, founder: { '@id': founder['@id'] } };
  const creator = [{ '@id': founder['@id'] }, { '@id': organisation['@id'] }];
  const website = { '@type': 'WebSite', '@id': `${SITE}/#website`, name: 'TeamSinc', alternateName: ['Team SINC', 'SINC Workspace', 'team.sincommunity.in'], url: `${SITE}/`, inLanguage: 'en', publisher: { '@id': organisation['@id'] }, creator };
  const page = { '@type': pagePath === '/about' ? 'AboutPage' : 'WebPage', '@id': `${url}#page`, url, name: title, description, inLanguage: 'en', isPartOf: { '@id': website['@id'] } };
  const more = pagePath === '/' ? {
    '@type': 'SoftwareApplication', name: 'TeamSinc', image: `${SITE}/logo.png`, url: `${SITE}/`, applicationCategory: 'BusinessApplication', operatingSystem: 'Web browser', description, publisher: { '@id': organisation['@id'] }, creator
  } : {
    '@type': 'BreadcrumbList', itemListElement: [{ '@type': 'ListItem', position: 1, name: 'TeamSinc', item: `${SITE}/` }, { '@type': 'ListItem', position: 2, name, item: url }]
  };
  return JSON.stringify({ '@context': 'https://schema.org', '@graph': [organisation, founder, website, page, more] }).replaceAll('<', '\\u003c');
}

function headOf(page) {
  const [title, description, url] = [page.title, page.description, SITE + page.path].map(escapeHtml);
  return `<title>${title}</title>
    <meta name="description" content="${description}" />
    <link rel="canonical" href="${url}" />
    <meta property="og:type" content="website" />
    <meta property="og:site_name" content="TeamSinc" />
    <meta property="og:title" content="${title}" />
    <meta property="og:description" content="${description}" />
    <meta property="og:url" content="${url}" />
    <meta property="og:image" content="${SITE}/og-image.png" />
    <meta property="og:image:width" content="1200" />
    <meta property="og:image:height" content="630" />
    <meta property="og:image:alt" content="TeamSinc, the team workspace of SINC" />
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:title" content="${title}" />
    <meta name="twitter:description" content="${description}" />
    <meta name="twitter:image" content="${SITE}/og-image.png" />
    <script type="application/ld+json">${structuredData(page)}</script>${isDemo() ? '\n    <meta name="robots" content="noindex" />' : ''}`;
}

/** Search engines should only find the live site. */
const isDemo = () => process.env.VITE_DEMO === '1';

const replaceOnce = (html, pattern, text) => {
  if (!pattern.test(html)) throw new Error(`index.html has no ${pattern}`);
  return html.replace(pattern, () => text);
};

function pageHtml(appHtml, page, content) {
  let html = replaceOnce(appHtml, /<!-- app only -->[\s\S]*?<!-- \/app only -->/, headOf(page)); // the head comes first
  html = replaceOnce(html, /\s*<!-- app only -->[\s\S]*?<!-- \/app only -->/, '');
  html = replaceOnce(html, /(<div id="root"[^>]*>)<\/div>/, `<div id="root">${content}</div>`);
  if (page.needsApp) return html;
  // These pages are read, not used: no code of the app, only the way into it from the start page.
  html = html.replace(/\s*<script>[\s\S]*?<\/script>/g, '').replace(/\s*<script type="module"[^>]*><\/script>/g, '').replace(/\s*<link rel="(modulepreload|dns-prefetch)"[^>]*>/g, '').replace(/\s*<link rel="preconnect" href="[^"]*supabase[^"]*"[^>]*>/g, '').replace(' media="print"', '');
  return page.path === '/' ? replaceOnce(html, /<head>/, '<head>\n    <script src="/start.js"></script>') : html;
}

/** `appHtml` is the page of the app. Returns { fileName: html }, with the app itself as app.html. */
export async function buildPublicPages(appHtml, root = process.cwd()) {
  // Node loads the ES module of the router ('module-sync'), so Vite has to look at the same file.
  const server = await createServer({ configFile: false, root, plugins: [react()], logLevel: 'error', appType: 'custom', server: { middlewareMode: true, hmr: false, ws: false, watch: null }, optimizeDeps: { noDiscovery: true, include: [] }, ssr: { resolve: { externalConditions: ['node', 'module-sync'] } } });
  try {
    const { render } = await server.ssrLoadModule('/src/pages/public/prerender.jsx');
    return { 'app.html': appHtml, ...Object.fromEntries(PUBLIC_PAGES.map((page) => [page.file, pageHtml(appHtml, page, render(page))])) };
  } finally {
    await server.close();
  }
}

/** After the build: the page of the app moves to app.html, and every public page becomes a file of its own. */
export function publicPagesPlugin() {
  let config;
  return {
    name: 'teamsync-public-pages',
    configResolved(resolved) { config = resolved; },
    closeBundle: {
      order: 'post',
      sequential: true,
      async handler() {
        if (config.command !== 'build') return;
        const folder = path.resolve(config.root, config.build.outDir);
        const files = await buildPublicPages(await readFile(path.join(folder, 'index.html'), 'utf8'), config.root);
        await mkdir(folder, { recursive: true });
        await Promise.all(Object.entries(files).map(([name, html]) => writeFile(path.join(folder, name), html)));
        config.logger.info(`Public pages: ${PUBLIC_PAGES.map(({ file }) => file).join(', ')}`);
      }
    },
    // `npm run preview` answers like the hosting does.
    async configurePreviewServer(server) {
      const { rewrites } = JSON.parse(await readFile(path.resolve(config.root, 'vercel.json'), 'utf8'));
      server.middlewares.use((req, res, next) => {
        const [pathname, search = ''] = req.url.split('?');
        const match = rewrites.find(({ source, destination }) => destination.endsWith('.html') && new RegExp(`^${source}$`).test(pathname));
        if (match) req.url = `${match.destination}${search && `?${search}`}`;
        next();
      });
    }
  };
}
