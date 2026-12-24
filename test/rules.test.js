import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classify, checkWin, winningGroups, pullPure, pureCount, bestArrangement, valuePoints, points, isWild, addToLedger, netScore, roundTotal, isPure, HAND,
} from '../public/rules.js';
import { card, cards, hand, randomWin } from './helpers.js';


const CUT = card('7H', 2); // jokers: every 7, plus 8♥ (Paplu Up) and 6♥ (Paplu Down); 7♥ is the Paplu

test('group kinds follow the agreed rules', () => {
  const kind = (s) => classify(cards(s), CUT);
  assert.equal(kind('9C 9C 9C'), 'tunnela');
  assert.equal(kind('AS 2S 3S'), 'pure');
  assert.equal(kind('QH KH AH'), 'pure');
  assert.equal(kind('KH AH 2H'), 'none');           // K-A-2 is not a run
  assert.equal(kind('5C 6C 7C'), 'pure');           // a wild card in its own place stays pure
  assert.equal(kind('2C 3C 7D'), 'run');            // joker completes it
  assert.equal(kind('KS KD 7S'), 'set');            // set with a joker
  assert.equal(kind('KS KD KS'), 'none');           // a set cannot repeat a suit
  assert.equal(kind('KS KD KC KH'), 'set');
  assert.equal(kind('KS KD KC KH 7C'), 'none');     // no sets of five
  assert.equal(kind('2C 4C 7D'), 'run');
  assert.equal(kind('2C 5C 7D'), 'none');
  assert.equal(kind('2C 3D 4C'), 'none');
  assert.equal(kind('4S 5S'), 'none');
  assert.ok(isPure('tunnela') && isPure('pure') && !isPure('run'));
});

const WIN = ['AS 2S 3S', '10H JH QH', '4D 5D 6D', '9C 9C 9C', 'KS KD 7S', '8H 8C 8D', '2C 3C 7D'];

test('a hand with 3 or more pure sequences and everything grouped wins', () => {
  const h = hand(...WIN);
  assert.equal(h.all.length, HAND);
  assert.deepEqual(checkWin(h.all, h.groups, CUT), { ok: true, by: 'sequences' });
  assert.equal(bestArrangement(h.all, CUT).points, 0);
});

test('only two pure sequences is a wrong declaration', () => {
  const h = hand('AS 2S 3S', '10H JH QH', '4D 5D 7C', '9C 9S 9D', 'KS KD 7S', '8H 8C 8D', '2C 3C 7D');
  const res = checkWin(h.all, h.groups, CUT);
  assert.equal(res.ok, false);
  assert.match(res.why, /3 pure/);
});

test('one card left over is a wrong declaration', () => {
  const h = hand('AS 2S 3S', '10H JH QH', '4D 5D 6D', '9C 9C 9C', 'KS KD 7S', '8H 8C 8D', '2C 3C', '4H');
  assert.equal(checkWin(h.all, h.groups, CUT).ok, false);
});

test('8 identical pairs win whatever the other 5 cards are', () => {
  const h = cards('2S 2S 4H 4H 6D 6D 9C 9C JS JS QD QD KH KH AC AC 3S 5H 8D 10C QS');
  assert.equal(h.length, HAND);
  assert.deepEqual(checkWin(h, [h], CUT), { ok: true, by: 'pairs' });
  const seven = cards('2S 2S 4H 4H 6D 6D 9C 9C JS JS QD QD KH KH AC 3S 5H 8D 10C QS 4C');
  assert.equal(checkWin(seven, [seven], CUT).ok, false);
});

test('a losing hand without pure sequences counts every card, up to 130', () => {
  // every other rank, so no three cards of a suit run together
  const h = cards('KS KD KC KH JS JD JC JH 9S 9D 9C 9H 5S 5D 5C 5H 3S 3D 3C 3H AS');
  assert.equal(bestArrangement(h, CUT).points, 130);
});

test('with one pure sequence, only that sequence is free', () => {
  const h = cards('AS 2S 3S 6S 9S 2D 4D 6D 9D 2C 4C 6C 9C 2H 4H 9H 4D 4C 9S 9D 9C');
  const all = h.reduce((n, c) => n + points(c, CUT), 0);
  assert.equal(all, 122);
  assert.equal(bestArrangement(h, CUT).points, 122 - (10 + 2 + 3)); // only A-2-3 is free; sets don't help
});

test('with three pure sequences only loose cards count; jokers cost nothing', () => {
  const h = cards('AS 2S 3S 10H JH QH 4D 5D 6D KS KD KC 9C 2H 4S 6C 8S 10D JC 7D 7S');
  // the two spare jokers can finish groups: 9C and 2H etc. stay loose unless a joker helps
  const best = bestArrangement(h, CUT);
  assert.ok(best.points <= 2 + 4 + 6 + 8 + 10 + 10 + 9, String(best.points));
  assert.ok(best.loose.every((c) => isWild(c, CUT) || !best.groups.flat().includes(c)));
});

// Exhaustive search over every way of grouping a small hand, to check the fast solver.
function brute(h, cut) {
  const n = h.length;
  const kinds = new Array(1 << n);
  for (let m = 1; m < 1 << n; m++) {
    const g = h.filter((_, i) => (m >> i) & 1);
    kinds[m] = classify(g, cut);
  }
  const worth = (m) => h.reduce((s, c, i) => s + ((m >> i) & 1 ? points(c, cut) : 0), 0);
  const total = worth((1 << n) - 1);
  const memo = new Map();
  // returns Map(pureCount -> [best loose points, best points covered by pure groups])
  function go(mask) {
    if (!mask) return new Map([[0, [0, 0]]]);
    if (memo.has(mask)) return memo.get(mask);
    const out = new Map();
    const add = (k, loose, covered) => {
      const cur = out.get(k) || [Infinity, -Infinity];
      out.set(k, [Math.min(cur[0], loose), Math.max(cur[1], covered)]);
    };
    const low = mask & -mask;
    for (const [k, [loose, cov]] of go(mask ^ low)) add(k, loose + worth(low), cov);
    for (let sub = mask; sub; sub = (sub - 1) & mask) {
      if (!(sub & low) || kinds[sub] === 'none') continue;
      const pure = isPure(kinds[sub]);
      for (const [k, [loose, cov]] of go(mask ^ sub)) add(Math.min(3, k + (pure ? 1 : 0)), loose, cov + (pure ? worth(sub) : 0));
    }
    memo.set(mask, out);
    return out;
  }
  let best = total;
  for (const [k, [loose, cov]] of go((1 << n) - 1)) best = Math.min(best, k >= 3 ? loose : total - cov);
  return Math.min(130, best);
}

test('the fast solver matches exhaustive search on 1500 small hands', () => {
  let seed = 7;
  const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  for (let t = 0; t < 1500; t++) {
    const size = 9 + Math.floor(rnd() * 4);
    const suits = 1 + Math.floor(rnd() * 3);
    const span = 5 + Math.floor(rnd() * 9);
    const start = Math.floor(rnd() * (13 - span + 1));
    const h = [];
    while (h.length < size) {
      const id = Math.floor(rnd() * 3) * 52 + Math.floor(rnd() * suits) * 13 + start + Math.floor(rnd() * span);
      if (!h.includes(id)) h.push(id);
    }
    const cut = Math.floor(rnd() * 4) * 13 + start + Math.floor(rnd() * span);
    const fast = bestArrangement(h, cut);
    assert.equal(fast.points, brute(h, cut), `hand ${h} cut ${cut}`);
    assert.equal(fast.groups.flat().length + fast.loose.length, h.length);
    assert.ok(fast.groups.every((g) => classify(g, cut) !== 'none'), `bad group for ${h} cut ${cut}`);
  }
});

test('the solver stays quick on 21 cards', () => {
  let seed = 11;
  const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const t0 = Date.now();
  for (let t = 0; t < 60; t++) {
    const suits = t % 3 === 0 ? 1 : t % 3 === 1 ? 2 : 4; // one suit is the hardest case
    const h = [];
    while (h.length < HAND) {
      const id = Math.floor(rnd() * 3) * 52 + Math.floor(rnd() * suits) * 13 + Math.floor(rnd() * 13);
      if (!h.includes(id)) h.push(id);
    }
    bestArrangement(h, Math.floor(rnd() * 52));
  }
  assert.ok((Date.now() - t0) / 60 < 400, `average ${(Date.now() - t0) / 60} ms`);
});

test('Paplu Up and Paplu Down are jokers too, in the cut suit only', () => {
  const kind = (s) => classify(cards(s), CUT);
  for (const s of ['7S', '7H', '7C', '6H', '8H']) assert.ok(isWild(card(s), CUT), s);
  for (const s of ['6S', '8S', '6D', '8C', '5H', '9H']) assert.ok(!isWild(card(s), CUT), s);
  assert.equal(points(card('6H'), CUT), 0);
  assert.equal(points(card('8H'), CUT), 0);
  assert.equal(kind('2C 3C 8H'), 'run');            // Paplu Up fills a gap
  assert.equal(kind('KS KD 6H'), 'set');            // Paplu Down in a set
  assert.equal(kind('5H 6H 7H'), 'pure');           // in their own places the sequence stays pure
  assert.equal(kind('6H 7H 8H'), 'pure');           // so do the three value cards together
  assert.equal(kind('2C 3C 8S'), 'none');           // another suit's 8 is an ordinary card
});

test('a declaration may lean on Paplu Up and Paplu Down as jokers', () => {
  const held = cards('AS 2S 3S 10H JH QH 4D 5D 6D KS KD 8H 9C 9D 6H 2C 3C 8H QS QD 6H');
  const found = winningGroups(held, CUT);
  assert.ok(found);
  assert.deepEqual([...found.flat()].sort((a, b) => a - b), [...held].sort((a, b) => a - b));
  assert.ok(found.every((g) => classify(g, CUT) !== 'none') && pureCount(found, CUT) >= 3);
});

test('the three value cards in a row count as one of the pure sequences', () => {
  const held = cards('AS 2S 3S 10H JH QH 6H 7H 8H KS KD KC 9C 9D 9S 2C 2D 2H 4S 4D 4C');
  const found = winningGroups(held, CUT);
  assert.ok(found);
  assert.equal(pureCount(found, CUT), 3);
  // with an Ace cut they would be K-A-2, which is no sequence
  assert.equal(classify(cards('KH AH 2H'), card('AH', 2)), 'run');
});

test('a big heap of jokers is split into groups that are still valid', () => {
  const held = cards('AS 2S 3S 10H JH QH 7S 7S 7S 7D 7D 7D 7C 7C 7C 6H 6H 6H 8H 8H 8H');
  const found = winningGroups(held, CUT);
  assert.ok(found);
  assert.equal(found.flat().length, HAND);
  assert.ok(found.every((g) => g.length <= 13 && classify(g, CUT) !== 'none') && pureCount(found, CUT) >= 3);
});

test('value cards score per holding, and a marriage replaces the three separate cards', () => {
  const v = (s) => valuePoints(cards(s), CUT).points;
  assert.equal(v('8H'), 2);
  assert.equal(v('8H 8H'), 5);
  assert.equal(v('8H 8H 8H'), 10);
  assert.equal(v('7H'), 3);
  assert.equal(v('7H 7H'), 7);
  assert.equal(v('6H 6H 6H'), 10);
  assert.equal(v('6H 7H 8H'), 10);
  assert.equal(v('6H 7H 8H 8H'), 12);
  assert.equal(v('6H 6H 7H 7H 8H 8H'), 30);
  assert.equal(v('8S 6D 7C'), 0);
});

test('value cards wrap around the Ace and King', () => {
  assert.equal(valuePoints(cards('AS QS'), card('KS', 1)).points, 2 + 2);
  assert.equal(valuePoints(cards('2S KS'), card('AS', 1)).points, 2 + 2);
});

test('the grid nets amounts both ways, as in the agreed example', () => {
  const ledger = addToLedger({}, [
    { from: 'B', to: 'A', pts: 24 }, { from: 'C', to: 'A', pts: 96 },
    { from: 'A', to: 'B', pts: 2 }, { from: 'C', to: 'B', pts: 2 },
  ]);
  assert.equal(ledger.B.A, 22);
  assert.equal(ledger.C.A, 96);
  assert.equal(ledger.C.B, 2);
  assert.equal(netScore(ledger, 'A'), 118);
  assert.equal(netScore(ledger, 'B'), -20);
  assert.equal(netScore(ledger, 'C'), -98);
});

test('a long pure run counts once for every 3 cards in it', () => {
  const h = hand('AS 2S 3S 4S 5S 6S 7S 8S 9S', 'KS KD 7C', '8H 8C 8D', '10H JH QH', '2C 3C 7D');
  assert.deepEqual(checkWin(h.all, h.groups, CUT), { ok: true, by: 'sequences' });
  const short = hand('AS 2S 3S 4S 5S', 'KS KD 7C', '8H 8C 8D', '10H JH QH', '2C 3C 7D', '6D 6C 6H', '9C 9D');
  assert.equal(checkWin(short.all, short.groups, CUT).ok, false);
});

const sound = (groups, held, cut) => {
  assert.deepEqual([...groups.flat()].sort((a, b) => a - b), [...held].sort((a, b) => a - b), 'uses every card once');
  assert.ok(groups.every((g) => classify(g, cut) !== 'none'), 'every group is valid');
  assert.ok(pureCount(groups, cut) >= 3, 'three pure sequences');
};

test('seven pure sequences lumped together by suit still win', () => {
  const cut = card('8H', 2);
  const held = cards('2S 3S 4S 8S 9S 10S 5H 6H 7H JH QH KH 2D 3D 4D 9C 10C JC QC KC AC');
  const found = winningGroups(held, cut);
  sound(found, held, cut);
  assert.equal(pureCount(found, cut), 7);
});

test('every winning hand is recognised, however it is grouped', () => {
  let seed = 11;
  const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  for (let i = 0; i < 1500; i++) {
    const { cut, groups, all } = randomWin(rnd);
    assert.ok(checkWin(all, groups, cut).ok, `generated hand ${i} should win as grouped`);
    const found = winningGroups(all, cut);
    assert.ok(found, `hand ${i} not recognised: ${all.join(',')} cut ${cut}`);
    sound(found, all, cut);
  }
});

test('a hand that cannot make three pure sequences, or leaves a card over, does not win', () => {
  const two = cards('AS 2S 3S 4D 5D 6D KS KD 7S 8H 8C 8D 2C 3C 7D QS QH QC 10D 10C 10S');
  assert.equal(winningGroups(two, CUT), null);
  const stray = cards('AS 2S 3S 10H JH QH 4D 5D 6D 9C 9C 9C 8H 8C 8D KS KD KH 2C 4H 9D');
  assert.equal(winningGroups(stray, CUT), null);
});

test('finished pure sequences are found inside a suit block, as many as there are', () => {
  const names = (held) => { const [found, left] = pullPure(cards(held), CUT); return [found.map((g) => g.length), left.length]; };
  assert.deepEqual(names('3S 4S 5S 9S 10S JS KS'), [[3, 3], 1]);
  assert.deepEqual(names('3S 4S 5S 5S 6S 7S'), [[3, 3], 0]);       // the two 5s make two sequences
  assert.deepEqual(names('3S 4S 5S 6S 8S'), [[4], 1]);             // a longer run stays together
  assert.deepEqual(names('QS KS AS 2S'), [[3], 1]);                // A after K, not around it
  assert.deepEqual(names('4S 5S 6S 7S'), [[3], 1]);                // the joker 7 on the end is left free
  assert.deepEqual(names('5S 6S 7S'), [[3], 0]);                   // unless the sequence needs it
  assert.deepEqual(names('9C 9C 9C 2D'), [[3], 1]);
});

test('totals round to the nearest 10, with a 5 going down', () => {
  const cases = [[0, 0], [4, 0], [5, 0], [6, 10], [10, 10], [14, 10], [15, 10], [16, 20], [99, 100], [125, 120], [126, 130], [130, 130]];
  for (const [n, want] of cases) {
    assert.ok(Object.is(roundTotal(n), want), `${n} gives ${roundTotal(n)}`);
    if (n) assert.ok(Object.is(roundTotal(-n), want ? -want : 0), `${-n} gives ${roundTotal(-n)}`);
  }
});
