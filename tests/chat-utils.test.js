import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { findMentionQuery, getMentionedIds, linkMentions, matchPeople } from '../src/utils/mentions.js';
import { getRecorderOptions, toRecordingFile } from '../src/utils/mediaRecording.js';
import { tokenizeInline } from '../src/utils/markdownParser.js';

const ann = { id: 'a', full_name: 'Ann' };
const annLee = { id: 'l', full_name: 'Ann Lee' };
const people = [ann, annLee, { id: 'b', full_name: 'Ben (QA)' }];

describe('Mentions', () => {
  it('finds the name being typed at the caret', () => {
    assert.deepEqual(findMentionQuery('Hi @an', 6), { start: 3, query: 'an' });
    assert.deepEqual(findMentionQuery('@Ann L', 6), { start: 0, query: 'ann l' });
    assert.equal(findMentionQuery('mail me@example', 15), null);
    assert.equal(findMentionQuery('Hi @Ann Lee how', 15), null);
  });

  it('suggests by any part of the name', () => {
    assert.deepEqual(matchPeople(people, 'le').map((p) => p.id), ['l']);
    assert.deepEqual(matchPeople(people, 'ann ').map((p) => p.id), ['l']);
    assert.equal(matchPeople(people, '').length, 3);
  });

  it('recognises whole names only, longest first', () => {
    assert.deepEqual(getMentionedIds('@Ann Lee and @ben (qa), not @Anna or x@Ann', people), ['l', 'b']);
    assert.deepEqual(getMentionedIds('@Ann @Ann Lee @Ann', people), ['a', 'l']);
    assert.equal(linkMentions('Ask @Ann.', people), 'Ask [@Ann](/profile/a).');
    assert.equal(linkMentions('No one', []), 'No one');
  });
});

describe('Links in messages', () => {
  it('never turns a script address into a link', () => {
    for (const href of ['javascript:alert(1)', ' JavaScript:alert(1)', 'data:text/html,x', '//evil.test']) {
      assert.ok(tokenizeInline(`[x](${href})`).every((t) => t.type !== 'link'), href);
    }
    assert.equal(tokenizeInline('[x](https://a.test)')[0].type, 'link');
  });
});

describe('Recordings', () => {
  it('names the file after the format the browser really recorded', () => {
    const safari = getRecorderOptions('audio', (type) => type.startsWith('audio/mp4'));
    assert.match(safari.mimeType, /^audio\/mp4/);
    assert.deepEqual(getRecorderOptions('audio', () => false), {});
    const file = toRecordingFile([new Blob(['x'])], 'audio/mp4;codecs=mp4a.40.2', 'voice_note_1');
    assert.deepEqual([file.name, file.type], ['voice_note_1.mp4', 'audio/mp4']);
  });
});
