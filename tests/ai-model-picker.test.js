import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { factsOf, filtersFor, findModels, priceText, sortsFor } from '../src/utils/aiModels.js';

const model = (id, more) => ({ id, label: id, description: null, created: null, expires: null, context: null, maxOutput: null, inputs: null, tools: null, structured: null, reasoning: null, price: null, modes: ['normal'], ...more });
const cheap = model('maker/mini', { created: '2026-01-01', context: 100000, price: { input: 0.1, output: 0.4 }, inputs: ['text', 'image'], tools: true });
const big = model('maker/big', { label: 'Big Coder', created: '2026-11-01', context: 1000000, price: { input: 3, output: 15 }, inputs: ['text'], tools: false, reasoning: true });
const silent = model('maker/silent');
const all = [silent, big, cheap];
const ids = (options) => findModels(all, options).map(({ id }) => id.slice(6));

describe('Choosing a model', () => {
  it('searches names and ids, and combines filters', () => {
    assert.deepEqual(ids({ search: 'big MAKER' }), ['big']);
    assert.deepEqual(ids({ filters: ['tools'] }), ['mini']);
    assert.deepEqual(ids({ filters: ['vision', 'budget'] }), ['mini']);
    assert.deepEqual(ids({ filters: ['long'] }), ['big']);
    assert.deepEqual(ids({ filters: ['coding'] }), ['big']);
    assert.deepEqual(ids({ filters: ['vision', 'coding'] }), []);
  });

  it('never counts something the provider did not say, and puts it last', () => {
    assert.deepEqual(ids({ sort: 'latest' }), ['big', 'mini', 'silent']);
    assert.deepEqual(ids({ sort: 'price' }), ['mini', 'big', 'silent']);
    assert.deepEqual(ids({ sort: 'context' }), ['big', 'mini', 'silent']);
    assert.deepEqual(ids({ recommended: 'maker/mini' })[0], 'mini');
    assert.equal(factsOf(silent), '');
    assert.equal(factsOf(cheap), '100K context, $0.1 in, $0.4 out per million tokens, reads image, from 2026-01-01');
    assert.equal(priceText({ input: 0, output: 0 }), 'free');
  });

  it('offers only filters and orders the provider gives facts for', () => {
    assert.deepEqual(filtersFor([silent]), []);
    assert.deepEqual(sortsFor([silent]).map(({ id }) => id), ['recommended', 'name']);
    assert.deepEqual(filtersFor(all).map(({ id }) => id), ['tools', 'reasoning', 'vision', 'long', 'budget', 'fast', 'coding']);
  });
});
