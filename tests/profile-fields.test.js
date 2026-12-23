import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseHandle, parsePhone, profileLink } from '../src/utils/profileFields.js';

describe('Profile fields', () => {
  it('reads an account name from whatever people paste', () => {
    for (const input of ['ann.k', '@ann.k', 'https://www.instagram.com/ann.k/', 'instagram.com/ann.k?igsh=abc']) {
      assert.equal(parseHandle('instagram', input), 'ann.k', input);
    }
    assert.equal(parseHandle('github', 'https://github.com/ann-k'), 'ann-k');
    assert.equal(parseHandle('linkedin', 'https://in.linkedin.com/in/ann-k-123/'), 'ann-k-123');
    assert.equal(parseHandle('github', '  '), null);
  });

  it('refuses other sites, pages that are not a profile and scripts', () => {
    for (const input of ['https://evil.com/ann', 'javascript:alert(1)', 'https://github.com/ann/repo', 'github.com.evil.com/ann']) {
      assert.throws(() => parseHandle('github', input), /GitHub/, input);
    }
  });

  it('builds links only to the known sites', () => {
    assert.equal(profileLink('linkedin', 'ann-k'), 'https://www.linkedin.com/in/ann-k');
    assert.equal(profileLink('github', 'ann'), 'https://www.github.com/ann');
  });

  it('checks phone numbers', () => {
    assert.equal(parsePhone(' +91 98765 43210 '), '+91 98765 43210');
    assert.equal(parsePhone(''), null);
    assert.throws(() => parsePhone('call me'), /phone number/);
  });
});
