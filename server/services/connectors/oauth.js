/**
 * Signing in at another service (OAuth 2.0 with PKCE). TeamSinc never sees the password. The browser only carries a one-time
 * code, and only the server can turn it into access.
 */
import crypto from 'node:crypto';
import { getServerEnv } from '../../env.js';
import { httpError } from '../../utils/httpError.js';
import { safeFetch } from '../../utils/safeFetch.js';

const GOOGLE = 'https://www.googleapis.com/auth/';
const google = {
  name: 'Google', idName: 'GOOGLE_CLIENT_ID', secretName: 'GOOGLE_CLIENT_SECRET',
  signInUrl: 'https://accounts.google.com/o/oauth2/v2/auth', tokenUrl: 'https://oauth2.googleapis.com/token',
  // Without `prompt` Google gives the lasting access only the first time.
  extra: { access_type: 'offline', prompt: 'consent' }, always: ['openid', 'email'],
  revoke: (_client, tokens) => safeFetch('https://oauth2.googleapis.com/revoke', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: String(new URLSearchParams({ token: tokens.refresh || tokens.access })) }),
  /** This token comes straight from Google over HTTPS, so its content can be read without checking the signature. */
  account: async (_api, answer) => { try { return JSON.parse(Buffer.from(answer.id_token.split('.')[1], 'base64url')).email || ''; } catch { return ''; } }
};
const githubApp = {
  name: 'GitHub', idName: 'GITHUB_APP_CLIENT_ID', secretName: 'GITHUB_APP_CLIENT_SECRET',
  signInUrl: 'https://github.com/login/oauth/authorize', tokenUrl: 'https://github.com/login/oauth/access_token', extra: {}, always: [],
  revoke: ({ id, secret }, tokens) => safeFetch(`https://api.github.com/applications/${id}/grant`, { method: 'DELETE', headers: { Authorization: `Basic ${Buffer.from(`${id}:${secret}`).toString('base64')}`, Accept: 'application/vnd.github+json', 'Content-Type': 'application/json' }, body: JSON.stringify({ access_token: tokens.access }) }),
  account: async (api) => (await api.get('https://api.github.com/user')).login
};

/** The least that each right needs. GitHub fixes the rights in the settings of the GitHub App instead. */
export const PROVIDERS = {
  gmail: { family: google, scopes: { read: [`${GOOGLE}gmail.readonly`], write: [`${GOOGLE}gmail.compose`] } },
  calendar: { family: google, scopes: { read: [`${GOOGLE}calendar.calendarlist.readonly`, `${GOOGLE}calendar.events.readonly`], write: [`${GOOGLE}calendar.events.owned`] } },
  drive: { family: google, scopes: { read: [`${GOOGLE}drive.readonly`] } },
  github: { family: githubApp, scopes: { read: [], write: [] } }
};

const clientOf = ({ idName, secretName }) => ({ id: getServerEnv(idName), secret: getServerEnv(secretName) });
export const isSetUp = (provider) => { const { id, secret } = clientOf(PROVIDERS[provider].family); return Boolean(id && secret); };
export const settingsOf = (provider) => { const { idName, secretName } = PROVIDERS[provider].family; return [idName, secretName]; };
/** The same address has to be entered at Google and GitHub. */
export const returnAddress = () => `${(getServerEnv('APP_URL') || 'https://team.sincommunity.in').replace(/\/$/, '')}/integrations/callback`;

export const hashOf = (value) => crypto.createHash('sha256').update(value).digest('base64url');
export const randomText = () => crypto.randomBytes(32).toString('base64url');

export function signInAddress(provider, { state, verifier, rights }) {
  const { family, scopes } = PROVIDERS[provider];
  const wanted = [...family.always, ...rights.flatMap((right) => scopes[right])];
  return `${family.signInUrl}?${new URLSearchParams({ client_id: clientOf(family).id, redirect_uri: returnAddress(), response_type: 'code', state, code_challenge: hashOf(verifier), code_challenge_method: 'S256', ...(wanted.length && { scope: wanted.join(' ') }), ...family.extra })}`;
}

/** Access that is gone for good, so that the person has to connect again. */
export const isLost = (err) => err.code === 'ACCESS_LOST';
const lost = (name) => Object.assign(httpError(409, `${name} does not accept the connection any more. Connect it again on the page Integrations.`), { code: 'ACCESS_LOST' });

async function askForTokens({ family }, values) {
  const { id, secret } = clientOf(family);
  if (!id || !secret) throw httpError(503, `${family.name} is not set up on the server yet.`);
  const response = await safeFetch(family.tokenUrl, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' }, body: String(new URLSearchParams({ client_id: id, client_secret: secret, ...values })) });
  const answer = await response.json().catch(() => ({}));
  // GitHub answers a refused request with status 200.
  if (['invalid_grant', 'bad_verification_code', 'bad_refresh_token', 'unauthorized_client'].includes(answer.error)) throw lost(family.name);
  if (!response.ok || !answer.access_token) throw httpError(response.status === 429 || response.status >= 500 ? 503 : 502, `${family.name} did not complete the sign-in${typeof answer.error === 'string' ? ` (${answer.error.slice(0, 60)})` : ''}.`);
  return answer;
}
const toTokens = (answer, before = {}) => ({ tokens: { access: answer.access_token, refresh: answer.refresh_token || before.refresh || null }, expiresAt: answer.expires_in ? new Date(Date.now() + answer.expires_in * 1000) : null });

export async function tradeCode(provider, code, verifier) {
  const { family, scopes } = PROVIDERS[provider];
  const answer = await askForTokens(PROVIDERS[provider], { grant_type: 'authorization_code', code, redirect_uri: returnAddress(), code_verifier: verifier });
  const granted = String(answer.scope || '').split(/[ ,]+/);
  return { ...toTokens(answer), answer, account: family.account, grants: (right) => scopes[right].every((scope) => granted.includes(scope)) };
}
export async function refresh(provider, tokens) {
  if (!tokens.refresh) throw lost(PROVIDERS[provider].family.name);
  return toTokens(await askForTokens(PROVIDERS[provider], { grant_type: 'refresh_token', refresh_token: tokens.refresh }), tokens);
}
export async function revoke(provider, tokens) {
  const { family } = PROVIDERS[provider];
  const response = await family.revoke(clientOf(family), tokens);
  await response.body?.cancel();
  // 400 and 404 mean that the access was gone already.
  return response.ok || [400, 404, 422].includes(response.status);
}
export const isSameFamily = (a, b) => PROVIDERS[a].family === PROVIDERS[b].family;
export const familyName = (provider) => PROVIDERS[provider].family.name;

/** Calls with the access of one connection. `getToken(isRefused)` gives the access, and a new one after it was refused. */
export function openApi(provider, getToken) {
  const name = familyName(provider);
  async function call(method, url, { json, maxBytes = 2_000_000 } = {}, isSecond = false) {
    const response = await safeFetch(url, {
      method, maxBytes, timeoutMs: 15_000, body: json === undefined ? undefined : JSON.stringify(json),
      headers: { Authorization: `Bearer ${await getToken(isSecond)}`, Accept: provider === 'github' ? 'application/vnd.github+json' : 'application/json', ...(provider === 'github' && { 'X-GitHub-Api-Version': '2022-11-28' }), ...(json !== undefined && { 'Content-Type': 'application/json' }) }
    });
    if (response.ok) return response;
    if (response.status === 401 && !isSecond) { await response.body?.cancel(); return call(method, url, { json, maxBytes }, true); }
    const answer = await response.json().catch(() => ({}));
    const reason = String(answer.error?.message || answer.message || '').replace(/\s+/g, ' ').slice(0, 200);
    if (response.status === 401) throw lost(name);
    const isTooMuch = response.status === 429 || /rate ?limit/i.test(reason);
    if (isTooMuch || response.status >= 500) throw Object.assign(httpError(503, `${name} has too much to do at the moment. Please try again later.`), { isRefused: isTooMuch });
    throw Object.assign(httpError(response.status === 404 || response.status === 410 ? 404 : 409, response.status === 404 || response.status === 410 ? `${name} does not find this any more, or your account may not see it.` : `${name} refused this${reason ? `: ${reason}` : '.'}`), { status: response.status, isRefused: true });
  }
  const read = async (response) => (response.status === 204 ? {} : response.json());
  return {
    get: async (url, options) => read(await call('GET', url, options)), text: async (url, options) => (await call('GET', url, options)).text(),
    post: async (url, json) => read(await call('POST', url, { json })), patch: async (url, json) => read(await call('PATCH', url, { json })), delete: async (url) => read(await call('DELETE', url))
  };
}
