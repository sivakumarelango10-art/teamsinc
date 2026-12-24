/**
 * Calls an address that a person typed in. The server sits inside a network that others must not reach through it, so only
 * public addresses over HTTPS are called: the name is looked up, every address behind it is checked, and exactly that address is used.
 */
import { lookup as lookUpName } from 'node:dns';
import https from 'node:https';
import { BlockList, isIP } from 'node:net';
import { Readable } from 'node:stream';
import { httpError } from './httpError.js';

const blocked = new BlockList();
for (const [address, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16],
  ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4]
]) blocked.addSubnet(address, bits, 'ipv4');
// Of IPv6 only 2000::/3 is the public internet. Inside it these lead to other networks or carry an IPv4 address.
for (const [address, bits] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]]) blocked.addSubnet(address, bits, 'ipv6');
const publicV6 = new BlockList();
publicV6.addSubnet('2000::', 3, 'ipv6');

/** Whether an IP address belongs to the public internet. */
export function isPublicAddress(address) {
  const family = isIP(address);
  if (family === 4) return !blocked.check(address, 'ipv4');
  return family === 6 && publicV6.check(address, 'ipv6') && !blocked.check(address, 'ipv6');
}

const refuse = (message) => httpError(400, message);
/** Reads an address and refuses everything that is not a public website. The final check happens when the name is looked up. */
export function readPublicUrl(value) {
  if (typeof value !== 'string' || value.length > 2000 || !URL.canParse(value)) throw refuse('This address is not valid.');
  const url = new URL(value);
  const host = url.hostname.replace(/^\[|\]$|\.$/g, '');
  if (url.protocol !== 'https:') throw refuse('The address has to start with https://.');
  if (url.username || url.password) throw refuse('The address must not contain a name or password.');
  if (url.port && url.port !== '443' && url.port !== '8443') throw refuse('Only the usual ports of websites are allowed.');
  if (isIP(host) ? !isPublicAddress(host) : !host.includes('.') || /\.(local|internal|localhost|lan|home|corp|arpa|test|invalid)$/i.test(host)) throw refuse('This address does not belong to the public internet.');
  return url;
}

/** Looks a name up for the connection itself, so it cannot point somewhere else a moment later. */
export const checkedLookup = (lookUp = lookUpName) => (host, options, done) => lookUp(host, { ...options, all: true }, (err, found) => {
  if (err) return done(err);
  // One private address among several is reason enough: this is how such a check is tricked.
  if (!found.length || !found.every(({ address }) => isPublicAddress(address))) return done(Object.assign(refuse('This address does not belong to the public internet.'), { code: 'EBLOCKED' }));
  return options.all ? done(null, found) : done(null, found[0].address, found[0].family);
});

const TIMEOUT_MS = 10_000;
const MAX_BYTES = 1_000_000;
let transport = https;
let resolver = checkedLookup();
/** Tests answer without the network. */
export function setTestTransport({ request, lookup } = {}) { transport = request ? { request } : https; resolver = checkedLookup(lookup); }

/**
 * Like fetch, but only to public addresses, without following redirects, and with limits for time and size.
 * Also given to the MCP client, which reads the answer piece by piece.
 */
export async function safeFetch(input, { method = 'GET', headers = {}, body, signal, timeoutMs = TIMEOUT_MS, maxBytes = MAX_BYTES } = {}) {
  const url = readPublicUrl(String(input));
  const limit = AbortSignal.timeout(timeoutMs);
  return new Promise((resolve, reject) => {
    const fail = (err) => reject(err.statusCode ? err : httpError(503, limit.aborted ? `${url.hostname} did not answer in time.` : `${url.hostname} could not be reached.`));
    const request = transport.request(url, { method, headers: { 'User-Agent': 'TeamSinc', ...Object.fromEntries(new Headers(headers)) }, lookup: resolver, signal: signal ? AbortSignal.any([signal, limit]) : limit, agent: false }, (response) => {
      if (response.statusCode >= 300 && response.statusCode < 400 && response.statusCode !== 304) { response.destroy(); reject(refuse(`${url.hostname} sends the call on to another address. Enter the final address.`)); return; }
      if (Number(response.headers['content-length']) > maxBytes) { response.destroy(); reject(refuse(`The answer of ${url.hostname} is too long.`)); return; }
      let size = 0;
      async function* limited() { for await (const chunk of response) { size += chunk.length; if (size > maxBytes) throw refuse(`The answer of ${url.hostname} is too long.`); yield chunk; } }
      const answerHeaders = new Headers();
      for (const [key, value] of Object.entries(response.headers)) for (const one of [value].flat()) answerHeaders.append(key, one);
      const isEmpty = [204, 205, 304].includes(response.statusCode) || method === 'HEAD';
      if (isEmpty) response.resume();
      resolve(new Response(isEmpty ? null : Readable.toWeb(Readable.from(limited())), { status: response.statusCode, headers: answerHeaders }));
    });
    request.on('error', fail);
    if (body !== undefined && body !== null) request.write(typeof body === 'string' ? body : Buffer.from(body));
    request.end();
  });
}
