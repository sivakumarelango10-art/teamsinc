import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';
import { checkedLookup, isPublicAddress, readPublicUrl, safeFetch, setTestTransport } from '../server/utils/safeFetch.js';

const pretend = (status, body, headers = {}, seen = []) => ({ request: (url, options, answer) => {
  const request = new EventEmitter();
  request.write = (text) => seen.push(String(text));
  request.end = () => queueMicrotask(() => answer(Object.assign(Readable.from([Buffer.from(body)]), { statusCode: status, headers })));
  seen.push(`${options.method} ${url}`);
  return request;
} });

describe('Calls to addresses that people type in', () => {
  afterEach(() => setTestTransport());
  it('knows which addresses are public', () => {
    for (const address of ['8.8.8.8', '1.1.1.1', '2606:4700:4700::1111']) assert.equal(isPublicAddress(address), true, address);
    for (const address of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '100.100.100.200', '0.0.0.0', '224.0.0.1', '255.255.255.255', '::1', '::', 'fe80::1', 'fd00::1', '::ffff:127.0.0.1', '::ffff:8.8.8.8', '64:ff9b::7f00:1', '2002:7f00:1::', '2001:db8::1', 'nonsense', '']) assert.equal(isPublicAddress(address), false, address);
  });
  it('refuses addresses that are not public websites', () => {
    for (const url of ['http://example.com', 'ftp://example.com', 'file:///etc/passwd', 'https://localhost', 'https://localhost.', 'https://127.0.0.1', 'https://2130706433', 'https://0x7f.1', 'https://[::1]/', 'https://[::ffff:7f00:1]/', 'https://user:pass@example.com', 'https://example.com:22', 'https://db.internal', 'https://printer.local', 'https://intranet', 'javascript:alert(1)', '', null]) {
      assert.throws(() => readPublicUrl(url), (err) => err.statusCode === 400, String(url));
    }
    assert.equal(readPublicUrl('https://api.example.com/v1?a=b').hostname, 'api.example.com');
  });
  it('checks what a name points to, for the connection itself', async () => {
    const ask = (found) => new Promise((resolve) => { checkedLookup((_host, _options, done) => done(null, found))('example.com', { all: true }, (err, list) => resolve(err || list)); });
    assert.equal((await ask([{ address: '93.184.216.34', family: 4 }])).length, 1);
    assert.match((await ask([{ address: '93.184.216.34', family: 4 }, { address: '10.0.0.5', family: 4 }])).message, /public internet/);
    setTestTransport({ lookup: (_host, _options, done) => done(null, [{ address: '169.254.169.254', family: 4 }]) });
    await assert.rejects(safeFetch('https://rebind.example.com'), /public internet/);
  });
  it('follows no redirect and reads no endless answer', async () => {
    setTestTransport(pretend(302, '', { location: 'https://169.254.169.254/' }));
    await assert.rejects(safeFetch('https://example.com'), /another address/);
    setTestTransport(pretend(200, 'x'.repeat(200)));
    await assert.rejects((await safeFetch('https://example.com', { maxBytes: 100 })).text(), /too long/);
    const seen = [];
    setTestTransport(pretend(200, '{"id":7}', { 'content-type': 'application/json' }, seen));
    assert.deepEqual(await (await safeFetch('https://example.com/a', { method: 'POST', body: 'hello' })).json(), { id: 7 });
    assert.deepEqual(seen, ['POST https://example.com/a', 'hello']);
  });
});
