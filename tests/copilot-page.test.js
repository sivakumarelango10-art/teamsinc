import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readAnswerStream } from '../src/api/copilotApi.js';
import { canUseCopilot, statusOf } from '../src/utils/aiKeys.js';
import { readAnswer, toTurn } from '../src/utils/copilotMessages.js';

describe('Answers that arrive step by step', () => {
  const read = async (chunks, init) => {
    const steps = [];
    const body = new ReadableStream({ start(controller) { chunks.forEach((chunk) => controller.enqueue(chunk)); controller.close(); } });
    return { answer: await readAnswerStream(new Response(body, init), (step) => steps.push(step.label)), steps };
  };

  it('reads lines that are cut anywhere, also inside a letter', async () => {
    const bytes = new TextEncoder().encode('{"type":"step","label":"Grüße"}\n{"type":"answer","text":"Fertig ✓"}\n');
    const { answer, steps } = await read([...bytes].map((byte) => Uint8Array.of(byte)));
    assert.deepEqual([steps, answer.text], [['Grüße'], 'Fertig ✓']);
  });

  it('says when it failed or ended too early', async () => {
    const send = (text) => new TextEncoder().encode(text);
    await assert.rejects(read([send('{"type":"error","status":429,"error":"Limit reached","requestId":"r1"}\n')]), (err) => err.message === 'Limit reached' && err.status === 429);
    await assert.rejects(read([send('{"type":"step","label":"People"}\n')]), /connection was lost/);
    await assert.rejects(read([send('{"error":"Add a key","code":"AI_SETUP_NEEDED"}')], { status: 409 }), (err) => err.code === 'AI_SETUP_NEEDED');
  });
});

describe('Messages of the Copilot chat', () => {
  it('reads only a plain yes or no as an answer to a card', () => {
    for (const text of ['yes', ' Yes. ', 'ok', 'go ahead', 'Confirm']) assert.equal(readAnswer(text), 'yes', text);
    for (const text of ['no', 'Cancel', "don't do it", 'never mind']) assert.equal(readAnswer(text), 'no', text);
    for (const text of ['yes but change the date', 'yes?', 'no idea who that is', 'not Ann, Ben', 'okay then what is late', '']) assert.equal(readAnswer(text), null, text);
  });

  it('tells the AI later what became of the cards', () => {
    assert.deepEqual(toTurn({ role: 'user', text: 'Briefing', sent: 'Give me a briefing' }), { role: 'user', text: 'Give me a briefing' });
    assert.equal(toTurn({ role: 'assistant', text: 'Ok', actions: [{ title: 'Message', card: { title: 'To Ann' }, status: 'cancelled' }] }).text, 'Ok\n[Message "To Ann" was cancelled]');
  });
});

describe('Whether the Copilot can answer', () => {
  const key = (status, isEnabled = true) => ({ status, isEnabled });
  it('needs the workspace AI or a key that was accepted', () => {
    const can = (inCopilot, ...keys) => canUseCopilot({ workspace: { inCopilot }, keys });
    assert.deepEqual([can(true), can(false), can(false, key('connected')), can(false, key('limited')), can(false, key('invalid')), can(false, key('denied')), can(false, key('connected', false))],
      [true, false, true, true, false, false, false]);
    assert.equal(statusOf(key('connected', false))[0], 'Switched off');
  });
});
