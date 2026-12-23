import { beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { cleanAddress } from '../src/utils/analytics.js';
import { CHOICE_VERSION, allowsAnalytics, needsChoice, readChoice, saveChoice, watchChoice } from '../src/utils/cookieChoice.js';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8').replaceAll('\r\n', '\n');

describe('Cookie choice', () => {
  let stored;
  const key = 'teamsync_cookie_choice';
  beforeEach(() => {
    stored = new Map();
    globalThis.localStorage = { getItem: (name) => stored.get(name) ?? null, setItem: (name, value) => stored.set(name, value) };
    Object.defineProperty(globalThis, 'navigator', { value: {}, configurable: true });
  });

  it('allows nothing optional until somebody agrees', () => {
    assert.deepEqual([needsChoice(), allowsAnalytics()], [true, false]);
    saveChoice({ analytics: false });
    assert.deepEqual([needsChoice(), allowsAnalytics()], [false, false]);
  });

  it('remembers what was chosen, when and for which version, and can be withdrawn', () => {
    const seen = [];
    const stop = watchChoice(() => seen.push(allowsAnalytics()));
    saveChoice({ analytics: true });
    const { version, analytics, decidedAt } = JSON.parse(stored.get(key));
    assert.deepEqual([version, analytics, Number.isNaN(Date.parse(decidedAt))], [CHOICE_VERSION, true, false]);
    saveChoice({ analytics: false });
    stop();
    saveChoice({ analytics: true });
    assert.deepEqual(seen, [true, false]);
  });

  it('asks again when the text changed or the entry is damaged', () => {
    for (const value of [JSON.stringify({ version: CHOICE_VERSION - 1, analytics: true }), 'broken', 'null', JSON.stringify({ version: CHOICE_VERSION, analytics: 'yes' })]) {
      stored.set(key, value);
      assert.deepEqual([readChoice(), allowsAnalytics()], [null, false], value);
    }
  });

  it('takes the privacy signal of the browser as a no, unless somebody agrees here', () => {
    navigator.globalPrivacyControl = true;
    assert.deepEqual([needsChoice(), allowsAnalytics()], [false, false]);
    saveChoice({ analytics: true });
    assert.equal(allowsAnalytics(), true);
  });

  it('works for the visit when storage is blocked', () => {
    globalThis.localStorage = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } };
    saveChoice({ analytics: false });
    assert.deepEqual([needsChoice(), allowsAnalytics()], [false, false]);
    saveChoice({ analytics: true });
    assert.equal(allowsAnalytics(), true);
  });
});

it('page statistics contain no person, search or token', () => {
  assert.equal(cleanAddress('https://team.test/profile/3c5e7bbd-1f3d-4a4b-9d8f-0d3a1f0a0001?tab=x#access_token=secret'), 'https://team.test/profile/[id]');
  assert.equal(cleanAddress('https://team.test/meetings'), 'https://team.test/meetings');
});

describe('Addresses of the site', () => {
  const hosting = JSON.parse(read('vercel.json'));
  const appRewrite = hosting.rewrites.find(({ destination }) => destination === '/index.html');
  const opensApp = (path) => new RegExp(`^${appRewrite.source}$`).test(path);

  it('open the app for every route it has, and answer 404 for everything else', () => {
    const routes = [...read('src/routes/AppRoutes.jsx').matchAll(/['"](\/[a-z][a-z-]*)(?:\/[^'"]*)?['"]/g)].map(([, path]) => path);
    assert.ok(routes.length > 15);
    for (const path of new Set(routes)) if (path !== '/404') assert.ok(opensApp(path) && opensApp(`${path}/x`), path);
    for (const path of ['/nonsense', '/wp-admin', '/assets/x.js', '/api/x', '/loginx', '/404', '/robots.txt']) assert.ok(!opensApp(path), path);
  });

  it('tell search engines about the public pages only', () => {
    const pages = [...read('public/sitemap.xml').matchAll(/<loc>https:\/\/team\.sincommunity\.in([^<]*)<\/loc>/g)].map(([, path]) => path);
    assert.deepEqual(pages.sort(), ['/cookies', '/login', '/privacy', '/terms']);
    assert.match(read('public/robots.txt'), /Sitemap: https:\/\/team\.sincommunity\.in\/sitemap\.xml/);
    const hidden = hosting.headers.find(({ headers }) => headers.some(({ key }) => key === 'X-Robots-Tag'));
    const isHidden = (path) => new RegExp(`^${hidden.source}$`).test(path);
    for (const path of ['/meetings', '/founder/users', '/profile/x', '/api/v1/ai/chat']) assert.ok(isHidden(path), path);
    for (const path of [...pages, '/']) assert.ok(!isHidden(path), path);
  });

  it('describe the site with files that exist and valid data', () => {
    const html = read('index.html');
    for (const [, file] of html.matchAll(/https:\/\/team\.sincommunity\.in(\/[^"]+\.png)/g)) assert.ok(existsSync(new URL(`../public${file}`, import.meta.url)), file);
    for (const name of ['og:title', 'og:description', 'og:image', 'og:url', 'twitter:card']) assert.ok(html.includes(`"${name}"`), name);
    const data = JSON.parse(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(html)[1]);
    assert.equal(data['@type'], 'WebApplication');
  });
});
