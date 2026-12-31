import { afterEach, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import react from '@vitejs/plugin-react';
import { createServer } from 'vite';
import { buildPublicPages } from '../build/publicPages.js';
import { supabaseHints } from '../build/supabaseHints.js';
import { appUrl } from '../server/utils/appUrl.js';

const NAMES = ['VITE_DEMO', 'VITE_DEMO_URL', 'APP_URL'];
const earlier = Object.fromEntries(NAMES.map((name) => [name, process.env[name]]));
afterEach(() => NAMES.forEach((name) => { if (earlier[name] === undefined) delete process.env[name]; else process.env[name] = earlier[name]; }));

/** The sign-in page as the browser gets it, built with these settings. */
async function signInPage(settings, location = '/login') {
  Object.assign(process.env, { VITE_DEMO: '', VITE_DEMO_URL: '' }, settings);
  const server = await createServer({ configFile: false, plugins: [react()], logLevel: 'error', appType: 'custom', server: { middlewareMode: true, hmr: false, ws: false, watch: null }, optimizeDeps: { noDiscovery: true, include: [] }, ssr: { resolve: { externalConditions: ['node', 'module-sync'] } } });
  try {
    const { default: Login } = await server.ssrLoadModule('/src/pages/auth/Login.jsx');
    const { AuthContext } = await server.ssrLoadModule('/src/context/AuthContext.jsx');
    const { createElement: h } = await import('react');
    const { renderToStaticMarkup } = await import('react-dom/server');
    const { StaticRouter } = await import('react-router-dom');
    return renderToStaticMarkup(h(StaticRouter, { location }, h(AuthContext.Provider, { value: { error: '' } }, h(Login))));
  } finally {
    await server.close();
  }
}

describe('Sign-in page', () => {
  it('offers Google first in the live app, and nothing about a demo without the setting', async () => {
    const html = await signInPage({});
    assert.match(html, /<button[^>]*>[\s\S]*Continue with Google/);
    assert.match(html, /<a [^>]*href="\/login#password"[^>]*>Sign in with a password<\/a>/);
    assert.doesNotMatch(html, /type="password"|demo/i);
  });

  it('asks for a password in the live app only when somebody chose that, with a way back to Google', async () => {
    const html = await signInPage({}, '/login#password');
    assert.match(html, /type="email"/);
    assert.match(html, /type="password"[^>]*autoComplete="current-password"|autoComplete="current-password"[^>]*type="password"/i);
    assert.match(html, /<a [^>]*href="\/login"[^>]*>Use Google instead<\/a>/);
    assert.doesNotMatch(html, /Continue with Google|demo/i);
  });

  it('shows the way to the demo when its address is set, and only a safe address', async () => {
    assert.match(await signInPage({ VITE_DEMO_URL: 'https://demo.example.test' }), /<a href="https:\/\/demo\.example\.test\/login"[^>]*>Try the demo workspace<\/a>/);
    assert.doesNotMatch(await signInPage({ VITE_DEMO_URL: 'javascript:alert(1)' }), /demo/i);
  });

  it('asks for e-mail and password in the demo, not for Google, and says that the people are invented', async () => {
    const html = await signInPage({ VITE_DEMO: '1', VITE_DEMO_URL: 'https://demo.example.test' });
    assert.match(html, /type="email"[^>]*autoComplete="username"|autoComplete="username"[^>]*type="email"/i);
    assert.match(html, /type="password"/);
    assert.match(html, /The people are invented/);
    assert.doesNotMatch(html, /Google|Try the demo|Sign in with a password/);
  });
});

describe('Public pages of the demo', () => {
  const app = '<html><head><!-- app only --><title>x</title><!-- /app only --></head><body><div id="root"></div><!-- app only --><!-- /app only --></body></html>';
  let live;
  let demo;
  before(async () => {
    process.env.VITE_DEMO = '';
    live = await buildPublicPages(app);
    process.env.VITE_DEMO = '1';
    demo = await buildPublicPages(app);
  });

  it('are not found by search engines, unlike those of the live site', () => {
    for (const [file, html] of Object.entries(demo).filter(([name]) => name !== 'app.html')) assert.match(html, /<meta name="robots" content="noindex" \/>/, file);
    assert.doesNotMatch(live['index.html'], /noindex/);
  });

  it('start with a way to the sign-in that does not mention Google', () => {
    assert.match(demo['index.html'], /href="\/login"[^>]*>Sign in/);
    assert.doesNotMatch(demo['index.html'].split('<body>')[1], /Google/);
    for (const [file, html] of Object.entries(demo).filter(([name]) => name !== 'app.html')) assert.match(html, /The people are invented/, file);
    assert.doesNotMatch(Object.values(live).join(''), /The people are invented/);
    assert.match(live['index.html'], /Continue with Google/);
  });
});

describe('Addresses', () => {
  it('prepare the connection to the database of this deployment only', () => {
    assert.deepEqual(supabaseHints('https://abc.supabase.co/').map(({ attrs }) => [attrs.rel, attrs.href]), [['dns-prefetch', 'https://abc.supabase.co'], ['preconnect', 'https://abc.supabase.co']]);
    assert.deepEqual(supabaseHints(''), []);
    assert.deepEqual(supabaseHints('not an address'), []);
  });

  it('that the server writes into e-mails and calendars belong to this deployment', () => {
    process.env.APP_URL = 'https://demo.example.test/';
    assert.equal(appUrl(), 'https://demo.example.test');
    process.env.APP_URL = '';
    assert.match(appUrl(), /^https:\/\/[^/]+$/);
  });
});
