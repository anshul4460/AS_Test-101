// The How to play pages must agree with the rules the game runs on.
import test from 'node:test';
import assert from 'node:assert/strict';
import { classify, isWild, valueKind, points, cardScore } from '../public/rules.js';
import { PAGES, EXAMPLE_CUT, cardId } from '../public/help.js';

const cut = cardId(EXAMPLE_CUT);
const html = PAGES.map((p) => p.html).join('');
const examples = [...html.matchAll(/data-cards="([^"]+)"(?: data-kind="(\w+)")?/g)]
  .map(([, names, kind]) => ({ names, kind, ids: names.split(' ').map(cardId) }));

test('each example group in How to play is the kind it is shown as', () => {
  const labelled = examples.filter((e) => e.kind);
  assert.deepEqual(labelled.map((e) => e.kind), ['pure', 'pure', 'tunnela', 'run', 'set']);
  for (const e of labelled) assert.equal(classify(e.ids, cut), e.kind, e.names);
});

test('the jokers and value cards shown belong to the example cut card', () => {
  for (const name of ['6H', '7H', '8H', '7S', '7D', '7C']) assert.ok(isWild(cardId(name), cut), name);
  assert.deepEqual(['6H', '7H', '8H'].map((name) => valueKind(cardId(name), cut)), ['jhiplu', 'tiplu', 'paplu']);
});

test('the worked example adds up', () => {
  const count = ['KS', 'QC', 'JD', '6S'].reduce((n, name) => n + points(cardId(name), cut), 0);
  assert.deepEqual([count, cardScore(count)], [36, 4]);
});
