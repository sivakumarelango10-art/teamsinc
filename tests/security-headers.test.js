import { it } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { LIVE_REF } from '../scripts/demo/workspace.js';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const headers = Object.fromEntries(JSON.parse(read('vercel.json')).headers.find(({ source }) => source === '/(.*)').headers.map(({ key, value }) => [key, value]));
const policy = Object.fromEntries(headers['Content-Security-Policy'].split('; ').map((rule) => [rule.split(' ')[0], rule.split(' ').slice(1)]));

it('allows exactly the inline script of index.html, and no other', () => {
  const scripts = [...read('index.html').matchAll(/<script>([\s\S]*?)<\/script>/g)].map(([, code]) => `'sha256-${createHash('sha256').update(code).digest('base64')}'`);
  assert.deepEqual(policy['script-src'], ["'self'", ...scripts]);
});

it('allows the fonts and the database of the app, and forbids embedding it', () => {
  const database = `https://${LIVE_REF}.supabase.co`;
  assert.ok(policy['connect-src'].includes(database) && policy['connect-src'].includes(database.replace('https', 'wss')));
  assert.ok(policy['style-src'].includes('https://fonts.googleapis.com') && policy['font-src'].includes('https://fonts.gstatic.com'));
  assert.deepEqual([policy['frame-ancestors'], policy['object-src'], policy['base-uri']], [["'none'"], ["'none'"], ["'self'"]]);
});
