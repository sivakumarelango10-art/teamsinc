import { it } from 'node:test';
import assert from 'node:assert/strict';
import { isSignInAnswer, signInErrorOf } from '../src/utils/signInAddress.js';

it('keeps the sign-in to TeamSinc apart from the connection with a service', () => {
  const back = { pathname: '/integrations/callback', hash: '', search: '?state=s&error=access_denied' };
  assert.equal(isSignInAnswer(back, { error: 'access_denied' }), false);
  assert.equal(signInErrorOf(back), '');
  assert.equal(isSignInAnswer({ pathname: '/' }, { access_token: 'x' }), true);
  assert.equal(isSignInAnswer({ pathname: '/login' }, {}), false);
  assert.equal(signInErrorOf({ pathname: '/', hash: '#error=server_error', search: '' }), 'server_error');
  assert.equal(signInErrorOf({ pathname: '/login', hash: '', search: '?error=access_denied' }), 'access_denied');
});
