import { before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { buildPublicPages } from '../build/publicPages.js';
import { cleanAddress } from '../src/utils/analytics.js';
import { PUBLIC_PAGES, SITE } from '../src/pages/public/pageList.js';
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
  const appRewrite = hosting.rewrites.find(({ destination }) => destination === '/app.html');
  const opensApp = (path) => new RegExp(`^${appRewrite.source}$`).test(path);
  const publicPaths = PUBLIC_PAGES.map(({ path }) => path);

  it('open the app or a public page for every route, and answer 404 for everything else', () => {
    const routes = [...read('src/routes/AppRoutes.jsx').matchAll(/['"](\/[a-z][a-z-]*)(?:\/[^'"]*)?['"]/g)].map(([, path]) => path);
    assert.ok(routes.length > 15);
    for (const path of new Set(routes)) {
      if (path === '/404' || publicPaths.includes(path)) continue;
      assert.ok(opensApp(path) && opensApp(`${path}/x`), path);
    }
    for (const path of publicPaths.slice(1)) {
      assert.ok(!opensApp(path), path);
      assert.equal(hosting.rewrites.find(({ source }) => source === path)?.destination, `${path}.html`);
    }
    for (const path of ['/nonsense', '/wp-admin', '/assets/x.js', '/api/x', '/loginx', '/404', '/robots.txt', '/app.html']) assert.ok(!opensApp(path), path);
  });

  it('tell search engines about the public pages only', () => {
    const listed = [...read('public/sitemap.xml').matchAll(/<loc>https:\/\/team\.sincommunity\.in([^<]*)<\/loc>/g)].map(([, path]) => path);
    assert.deepEqual(listed, publicPaths);
    const hidden = hosting.headers.find(({ headers }) => headers.some(({ key }) => key === 'X-Robots-Tag'));
    const isHidden = (path) => new RegExp(`^${hidden.source}$`).test(path);
    for (const path of ['/meetings', '/founder/users', '/profile/x', '/chat', '/settings', '/login', '/app.html', '/features/x', '/api/v1/ai/chat']) assert.ok(isHidden(path), path);
    for (const path of publicPaths) assert.ok(!isHidden(path), path);
    for (const [, path] of read('public/llms.txt').matchAll(/https:\/\/team\.sincommunity\.in([^)\s]*)/g)) assert.ok(publicPaths.includes(path) || path === '', path);
  });

  it('let search crawlers in, keep training crawlers out, and close the API to all', () => {
    const groups = read('public/robots.txt').replace(/^#.*\n/gm, '').split(/\n\n+/).map((group) => ({
      agents: [...group.matchAll(/^User-agent: (.+)$/gm)].map(([, name]) => name), closed: [...group.matchAll(/^Disallow: (.+)$/gm)].map(([, path]) => path)
    })).filter(({ agents }) => agents.length);
    const closedFor = (name) => groups.find(({ agents }) => agents.includes(name))?.closed;
    for (const name of ['*', 'Googlebot', 'Bingbot', 'OAI-SearchBot', 'ChatGPT-User', 'Claude-SearchBot', 'Claude-User', 'PerplexityBot']) assert.deepEqual(closedFor(name), ['/api/'], name);
    for (const name of ['GPTBot', 'ClaudeBot', 'Google-Extended', 'CCBot']) assert.deepEqual(closedFor(name), ['/'], name);
    assert.match(read('public/robots.txt'), /^Sitemap: https:\/\/team\.sincommunity\.in\/sitemap\.xml$/m);
  });

  it('pass a visit that returns from Google, or of somebody signed in, on to the app', () => {
    const visit = (href, stored = {}) => {
      const moves = [];
      const { search, hash } = new URL(href, SITE);
      runInNewContext(read('public/start.js'), { location: { search, hash, replace: (to) => moves.push(to) }, localStorage: stored });
      return moves;
    };
    assert.deepEqual(visit('/#access_token=a&refresh_token=b'), ['/login#access_token=a&refresh_token=b']);
    assert.deepEqual(visit('/?code=abc'), ['/login?code=abc']);
    assert.deepEqual(visit('/?error=access_denied&error_description=x'), ['/login?error=access_denied&error_description=x']);
    assert.deepEqual(visit('/', { 'sb-abc-auth-token': '{}' }), ['/login']);
    assert.deepEqual(visit('/#day', { teamsync_theme: 'light' }), []);
    assert.deepEqual(visit('/?utm_source=x'), []);
  });
});

describe('Public pages', () => {
  let pages;
  before(async () => { pages = await buildPublicPages(read('index.html').replace('/src/main.jsx', '/assets/index-x.js')); });
  const one = (html, pattern) => {
    const found = [...html.matchAll(pattern)];
    assert.equal(found.length, 1, String(pattern));
    return found[0][1];
  };

  it('are complete without JavaScript: own title, description, address, one main heading and text', () => {
    const titles = new Set();
    for (const { path, file } of PUBLIC_PAGES) {
      const html = pages[file];
      titles.add(one(html, /<title>([^<]+)<\/title>/g));
      const description = one(html, /<meta name="description" content="([^"]+)"/g);
      assert.ok(description.length > 50 && description.length <= 165, `${path}: ${description.length}`);
      assert.equal(one(html, /<link rel="canonical" href="([^"]+)"/g), `${SITE}${path}`);
      assert.equal(one(html, /<meta property="og:url" content="([^"]+)"/g), `${SITE}${path}`);
      one(html, /<h1[^>]*>([\s\S]+?)<\/h1>/g);
      const text = html.replace(/<(script|style)[\s\S]*?<\/\1>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
      // The start page is only the sign-in screen. The About page explains everything.
      assert.ok(text.length > { '/': 250, '/about': 6000 }[path] || (!['/', '/about'].includes(path) && text.length > 900), `${path}: ${text.length}`);
      assert.doesNotMatch(html, /name="robots" content="noindex"/);
      for (const [, image] of html.matchAll(/https:\/\/team\.sincommunity\.in(\/[^"]+\.png)/g)) assert.ok(existsSync(new URL(`../public${image}`, import.meta.url)), image);
      for (const [, link] of html.matchAll(/<a [^>]*href="(\/[^"#]*)/g)) assert.ok(link === '/login' || PUBLIC_PAGES.some((page) => page.path === link), link);
    }
    assert.equal(titles.size, PUBLIC_PAGES.length);
  });

  it('describe themselves with valid data and nothing made up', () => {
    for (const { path, file } of PUBLIC_PAGES) {
      const graph = JSON.parse(one(pages[file], /<script type="application\/ld\+json">([\s\S]*?)<\/script>/g))['@graph'];
      const types = graph.map((entry) => entry['@type']);
      assert.ok(types.includes('Organization') && types.includes('WebSite'), path);
      assert.equal(types.includes('SoftwareApplication'), path === '/');
      assert.equal(types.includes('BreadcrumbList'), path !== '/');
      assert.doesNotMatch(JSON.stringify(graph), /aggregateRating|"review|"offers|telephone|\[Legal|\[Contact/i);
    }
  });

  it('say that TeamSinc is a product of SINC, to people and to search engines', () => {
    for (const { path, file, needsApp } of PUBLIC_PAGES) {
      const html = pages[file];
      const graph = JSON.parse(one(html, /<script type="application\/ld\+json">([\s\S]*?)<\/script>/g))['@graph'];
      const [organisation, website] = ['Organization', 'WebSite'].map((type) => graph.find((entry) => entry['@type'] === type));
      assert.deepEqual([organisation.name, organisation.url], ['SINC', 'https://www.sincommunity.in/'], path);
      assert.equal(website.publisher['@id'], organisation['@id']);
      assert.ok(website.name === 'TeamSinc' && website.alternateName.includes('SINC Workspace'));
      assert.match(html, /<a [^>]*href="https:\/\/sincommunity\.in"/, path);
      assert.doesNotMatch(html, /<a [^>]*href="https:\/\/web\.sincommunity\.in/, path);
      if (!needsApp) for (const text of [one(html, /<title>([^<]+)<\/title>/g), one(html, /<meta name="description" content="([^"]+)"/g)]) assert.match(text, /\bSINC\b/, path);
    }
    assert.match(one(pages['index.html'], /<h1[^>]*>([\s\S]+?)<\/h1>/g), /TeamSinc.*SINC/);
    assert.match(read('public/llms.txt'), /product of SINC/);
  });

  it('name the founder and who developed TeamSinc, to people and to search engines', () => {
    const profile = 'https://www.sincommunity.in/leadership/elango-s';
    for (const { path, file } of PUBLIC_PAGES) {
      const html = pages[file];
      const text = html.replace(/<(script|style)[\s\S]*?<\/\1>/g, '').replace(/<[^>]+>/g, '').replaceAll('&amp;', '&');
      // Everywhere except on the two sign-in screens, the start page and /login.
      assert.equal(/Founder: Elango S/.test(text), path !== '/', path);
      assert.equal(/Developed by Elango S and SINC/.test(text), path !== '/', path);
      assert.equal(html.includes(`<a href="${profile}"`), path !== '/', path);
      const graph = JSON.parse(one(html, /<script type="application\/ld\+json">([\s\S]*?)<\/script>/g))['@graph'];
      const find = (type) => graph.find((entry) => entry['@type'] === type);
      const person = find('Person');
      assert.deepEqual([person['@id'], person.name, person.jobTitle, person.url], [`${profile}#person`, 'Elango S', 'Founder', profile], path);
      assert.equal(find('Organization').founder['@id'], person['@id']);
      assert.deepEqual(find('WebSite').creator.map((entry) => entry['@id']), [person['@id'], find('Organization')['@id']]);
      if (path === '/') assert.deepEqual(find('SoftwareApplication').creator, find('WebSite').creator);
    }
    assert.match(read('public/llms.txt'), /Elango S/);
  });

  it('open with the sign-in screen of the app, whose button goes on to Google', () => {
    const html = pages['index.html'];
    assert.match(html, /Sign in to TeamSinc/);
    assert.match(html, /<a [^>]*href="\/login#google"[^>]*>[\s\S]*?Continue with Google/);
    for (const path of ['/about', '/features', '/help']) assert.match(html, new RegExp(`<a [^>]*href="${path}"`));
    assert.match(read('src/pages/auth/Login.jsx'), /<SignInScreen/);
  });

  it('explain the whole app on the About page, with pictures that exist, are described and may be found', () => {
    const hidden = JSON.parse(read('vercel.json')).headers.find(({ headers }) => headers.some(({ key }) => key === 'X-Robots-Tag'));
    const pictures = [...pages['about.html'].matchAll(/<img [^>]*src="(\/screens\/[^"]+)"[^>]*>/g)];
    assert.ok(pictures.length >= 9, String(pictures.length));
    for (const [tag] of pictures) assert.match(tag, /alt="[^"]{25,}"/);
    const used = new Set([...pages['about.html'].matchAll(/(\/screens\/[a-z-]+\.webp)/g)].map(([, path]) => path));
    for (const path of used) {
      assert.ok(existsSync(new URL(`../public${path}`, import.meta.url)), path);
      assert.ok(!new RegExp(`^${hidden.source}$`).test(path), path);
    }
    assert.deepEqual(readdirSync(new URL('../public/screens', import.meta.url)).map((name) => `/screens/${name}`).sort(), [...used].sort());
    for (const topic of ['Attendance', 'Daily plan', 'Tasks', 'Chat', 'Copilot', 'Projects', 'Bug reports', 'Meetings', 'Four roles', 'What stays private']) assert.ok(pages['about.html'].includes(topic), topic);
  });

  it('start without the code of the app, which stays hidden from search engines', () => {
    for (const { file, needsApp } of PUBLIC_PAGES) assert.equal(/type="module"/.test(pages[file]), Boolean(needsApp), file);
    assert.match(pages['index.html'], /<script src="\/start\.js"><\/script>/);
    assert.match(pages['app.html'], /name="robots" content="noindex"/);
    assert.match(pages['app.html'], /<div id="root"[^>]*><\/div>/);
    assert.match(pages['app.html'], /type="module"/);
  });

  it('show the start screen of the app before anything from outside has answered, and only in the app', () => {
    const app = pages['app.html'];
    assert.ok(app.indexOf('class="app-loader"') > 0);
    assert.ok(app.indexOf('class="app-loader"') < app.search(/<link [^>]*rel="stylesheet"/));
    // The browser waits with the code of the app for every stylesheet that counts for the screen.
    for (const { file, needsApp } of [{ file: 'app.html', needsApp: true }, ...PUBLIC_PAGES]) assert.equal(/<link [^>]*googleapis[^>]*media="print"/.test(pages[file]), Boolean(needsApp), file);
    // The empty root fills the window and would push the start screen out of it.
    assert.match(read('src/index.css'), /#root:empty { display: none; }/);
    for (const { file } of PUBLIC_PAGES) assert.doesNotMatch(pages[file], /class="app-loader"/, file);
  });

  it('do not name what is still missing in the legal details as if it were a fact', () => {
    for (const { file, needsApp } of PUBLIC_PAGES) if (!needsApp) assert.doesNotMatch(pages[file], /\[(Legal|Contact|Governing|How long)/, file);
  });
});
