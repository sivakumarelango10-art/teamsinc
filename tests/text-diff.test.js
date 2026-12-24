import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { diffLines, shortenDiff } from '../src/utils/textDiff.js';
import { tokenizeInline } from '../src/utils/markdownParser.js';
import { readHours, showHours } from '../src/utils/calendarDays.js';

const short = (a, b) => diffLines(a, b).map(({ type, text }) => `${{ same: ' ', added: '+', removed: '-' }[type]}${text}`);

describe('Text comparison', () => {
  it('shows added, removed and equal lines', () => {
    assert.deepEqual(short('a\nb\nc', 'a\nx\nc'), [' a', '-b', '+x', ' c']);
    assert.deepEqual(short('a', 'a\nb'), [' a', '+b']);
    assert.deepEqual(short('a\nb\nb', 'b\nb\nc'), ['-a', ' b', ' b', '+c']);
    assert.deepEqual(short('same', 'same'), [' same']);
  });
  it('leaves out what is far from a change', () => {
    assert.deepEqual(shortenDiff(diffLines('1\n2\n3\n4\n5', '1\n2\n3\n4\n6'), 1).map(({ type, count }) => count || type), [3, 'same', 'removed', 'added']);
  });
});

describe('Links and pictures in texts', () => {
  const typesOf = (text) => tokenizeInline(text).map(({ type }) => type);
  it('opens pages of the app and never another site through a path', () => {
    assert.deepEqual(typesOf('[a](/knowledge?article=1-2)'), ['link']);
    for (const href of ['//evil.test', '/\\evil.test', 'javascript:alert(1)', '/settings', '/admin/tasks']) assert.ok(typesOf(`[a](${href})`).every((type) => type === 'text'), href);
  });
  it('shows only pictures of the workspace', () => {
    assert.deepEqual(tokenizeInline('![Plan](file:11111111-1111-4111-8111-111111111111)'), [{ type: 'image', text: 'Plan', fileId: '11111111-1111-4111-8111-111111111111' }]);
    assert.ok(!typesOf('![x](https://track.test/pixel.png)').includes('image'));
  });
});

describe('Hours', () => {
  it('reads the usual ways to write time', () => {
    for (const [text, seconds] of [['1:30', 5400], ['1.5', 5400], ['1,5', 5400], ['1h 30m', 5400], ['90 min', 5400], ['45m', 2700], ['2 h', 7200], ['', null], ['abc', null], ['1:75', null]]) assert.equal(readHours(text), seconds, text);
    assert.equal(showHours(5400), '1:30');
  });
});
