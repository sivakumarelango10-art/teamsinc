import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { runInNewContext } from 'node:vm';

const file = (path) => new URL(`../${path}`, import.meta.url);
const read = (path) => readFileSync(file(path), 'utf8');

describe('Web app manifest', () => {
  const manifest = () => JSON.parse(read('public/manifest.webmanifest'));
  const pngSize = (path) => { const data = readFileSync(file(path)); return `${data.readUInt32BE(16)}x${data.readUInt32BE(20)}`; };

  it('has what Windows and PWABuilder need, and every page links to it', () => {
    const { name, short_name: shortName, description, id, scope, display, icons } = manifest();
    assert.deepEqual([name, shortName, id, scope, display], ['TeamSinc', 'TeamSinc', '/', '/', 'standalone']);
    assert.ok(description.length > 40);
    for (const [sizes, purpose] of [['192x192', 'any'], ['512x512', 'any'], ['512x512', 'maskable']]) {
      assert.ok(icons.some((icon) => icon.sizes === sizes && icon.purpose === purpose && icon.type === 'image/png'), `${sizes} ${purpose}`);
    }
    const [head] = read('index.html').split('<!-- app only -->');
    assert.match(head, /<link rel="manifest" href="\/manifest\.webmanifest" \/>/);
    assert.match(head, /<meta name="theme-color" content="#000000" \/>/);
  });

  it('names pictures that exist, in their real size', () => {
    const { icons, shortcuts, screenshots } = manifest();
    for (const icon of [...icons, ...shortcuts.flatMap((shortcut) => shortcut.icons)]) assert.equal(pngSize(`public${icon.src}`), icon.sizes, icon.src);
    for (const { src, label } of screenshots) assert.ok(existsSync(file(`public${src}`)) && label, src);
  });

  it('starts in the app and not on the public page', () => {
    const { start_url: startUrl, shortcuts } = manifest();
    const app = JSON.parse(read('vercel.json')).rewrites.find(({ destination }) => destination === '/app.html');
    for (const url of [startUrl, ...shortcuts.map((shortcut) => shortcut.url)]) assert.match(url, new RegExp(`^${app.source}$`));
  });
});

/** Runs the real service worker with a pretend browser around it. */
function startServiceWorker({ isOnline = true, preload } = {}) {
  const handlers = {};
  const stored = new Map([['teamsinc-offline-v0', new Map()], ['of-another-program', new Map()]]);
  const shown = [];
  const caches = {
    open: async (name) => { if (!stored.has(name)) stored.set(name, new Map()); return { addAll: async (paths) => paths.forEach((path) => stored.get(name).set(path, `stored ${path}`)) }; },
    keys: async () => [...stored.keys()],
    delete: async (name) => stored.delete(name),
    match: async (path) => [...stored.values()].map((entries) => entries.get(path)).find(Boolean)
  };
  const self = {
    addEventListener: (type, handler) => { handlers[type] = handler; },
    skipWaiting: async () => {}, clients: { claim: async () => {}, matchAll: async () => [] },
    registration: { navigationPreload: { enable: async () => {} }, showNotification: async (title) => { shown.push(title); } },
    location: { origin: 'https://team.test' }
  };
  const fetch = async () => { if (!isOnline) throw new TypeError('Failed to fetch'); return 'from the network'; };
  runInNewContext(read('public/sw.js'), { self, caches, fetch, URL, console });
  const run = async (type, event = {}) => {
    const waiting = [];
    let answer;
    handlers[type]?.({ ...event, preloadResponse: Promise.resolve(preload), waitUntil: (promise) => waiting.push(promise), respondWith: (promise) => { answer = promise; } });
    await Promise.all(waiting);
    return answer;
  };
  return { run, stored, shown };
}

describe('Service worker', () => {
  const page = { request: { mode: 'navigate', method: 'GET', url: 'https://team.test/chat' } };

  it('stores the offline page and nothing else, and removes only its own older versions', async () => {
    const { run, stored } = startServiceWorker();
    await run('install');
    await run('activate');
    const names = [...stored.keys()];
    assert.equal(names.length, 2);
    assert.ok(names.includes('of-another-program') && !names.includes('teamsinc-offline-v0'));
    const files = [...stored.get(names.find((name) => name.startsWith('teamsinc-offline-'))).keys()];
    assert.deepEqual(files, ['/offline.html', '/favicon.png']);
    for (const path of files) assert.ok(existsSync(file(`public${path}`)), path);
  });

  it('shows the offline page only when a page cannot be reached', async () => {
    const offline = startServiceWorker({ isOnline: false });
    await offline.run('install');
    assert.equal(await offline.run('fetch', page), 'stored /offline.html');
    assert.equal(await startServiceWorker().run('fetch', page), 'from the network');
    assert.equal(await startServiceWorker({ isOnline: false, preload: 'loaded in advance' }).run('fetch', page), 'loaded in advance');
  });

  it('shows the picture of the offline page without a connection too', async () => {
    const picture = { request: { mode: 'no-cors', method: 'GET', url: 'https://team.test/favicon.png' } };
    const offline = startServiceWorker({ isOnline: false });
    await offline.run('install');
    assert.equal(await offline.run('fetch', picture), 'stored /favicon.png');
    assert.equal(await startServiceWorker().run('fetch', picture), 'from the network');
  });

  it('leaves data, sign-in and files alone, and keeps no page it has seen', async () => {
    const { run, stored } = startServiceWorker();
    await run('install');
    const before = JSON.stringify([...stored].map(([name, entries]) => [name, [...entries]]));
    for (const url of ['https://team.test/api/v1/tickets', 'https://project.supabase.co/auth/v1/token', 'https://project.supabase.co/rest/v1/messages', 'https://team.test/assets/index-1.js']) {
      assert.equal(await run('fetch', { request: { mode: 'cors', method: 'GET', url } }), undefined, url);
    }
    await run('fetch', page);
    assert.equal(JSON.stringify([...stored].map(([name, entries]) => [name, [...entries]])), before);
  });

  it('names the app as the app names itself', async () => {
    const { run, shown } = startServiceWorker();
    for (const data of [{ type: 'chat_message', senderName: 'Maya' }, { type: 'notification' }]) await run('push', { data: { json: () => data } });
    assert.deepEqual(shown, ['Maya · TeamSinc', 'TeamSinc']);
  });
});
