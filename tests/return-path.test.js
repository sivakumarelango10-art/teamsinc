import { beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { forgetWantedPath, readWantedPath, rememberWantedPath } from '../src/utils/wantedPath.js';

describe('The page somebody wanted before signing in', () => {
  const kept = new Map();
  beforeEach(() => {
    kept.clear();
    globalThis.sessionStorage = { getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, value), removeItem: (key) => kept.delete(key) };
  });

  it('is opened after the sign-in, with its search and its mark, and only once', () => {
    rememberWantedPath({ pathname: '/projects', search: '?project=7&tab=tasks', hash: '#top' });
    assert.equal(readWantedPath('MEMBER'), '/projects?project=7&tab=tasks#top');
    forgetWantedPath();
    assert.equal(readWantedPath('MEMBER'), '/member/dashboard');
  });

  it('is the dashboard when nothing was wanted', () => {
    rememberWantedPath(undefined);
    assert.equal(readWantedPath('ADMIN'), '/admin/dashboard');
  });

  it('is never the area of another role, for somebody else may sign in here', () => {
    rememberWantedPath({ pathname: '/founder/reports', search: '', hash: '' });
    assert.equal(readWantedPath('MEMBER'), '/member/dashboard');
    assert.equal(readWantedPath('FOUNDER'), '/founder/reports');
  });

  it('is never a page outside the app', () => {
    for (const path of ['//evil.example/x', '/\\evil.example', 'https://evil.example', 'javascript:alert(1)', '/login']) {
      sessionStorage.setItem('teamsync_wanted_path', path);
      assert.equal(readWantedPath('MEMBER'), '/member/dashboard', path);
    }
  });

  it('does not stop the sign-in when the storage is blocked', () => {
    globalThis.sessionStorage = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); }, removeItem() { throw new Error('blocked'); } };
    rememberWantedPath({ pathname: '/chat', search: '', hash: '' });
    assert.equal(readWantedPath('MEMBER'), '/member/dashboard');
    forgetWantedPath();
  });
});
