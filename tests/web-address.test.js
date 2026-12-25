import assert from 'node:assert/strict';
import { test } from 'node:test';
import { webAddress } from '../src/utils/webAddress.js';

test('opens web addresses and files that are still in the browser', () => {
  for (const address of ['https://example.com/a.png?token=1', 'http://localhost:54321/file', 'blob:https://example.com/1234']) {
    assert.equal(webAddress(address), address);
  }
});

test('refuses everything else that somebody could store in a message', () => {
  for (const address of ['javascript:alert(1)', ' JaVaScRiPt:alert(1)', 'java\nscript:alert(1)', 'data:text/html,<script>alert(1)</script>', 'vbscript:x', '/admin/users', '//example.com', '', null, undefined, {}]) {
    assert.equal(webAddress(address), undefined, String(address));
  }
});
