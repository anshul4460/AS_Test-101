// The computer player. It is given only what a person in its seat can see (view() in game.js):
// its own cards, the cut card, the open card and the last few moves. It never sees another
// hand or the deck. Used by the server and by the practice preview.
import { isWild, points, typeOf, rankOf, suitOf, classify, isPure, identicalPairs, winningGroups, pullPure, bestArrangement } from './rules.js';

const PAIRS_TO_WIN = 8;
const CHASE_PAIRS = 6; // with this many identical pairs in hand, go for eight

// how many pure sequences these cards can make, counted the way the rules count them
const pureIn = (cards, cut) => pullPure(cards, cut)[0].reduce((n, g) => n + Math.floor(g.length / 3), 0);

// cards that fit no group yet, jokers aside
const ungrouped = (cards, cut) => bestArrangement(cards, cut).loose.filter((c) => !isWild(c, cut));

// how far apart two ranks are, the Ace counting low or high
function gap(a, b) {
  const both = (r) => (r === 1 ? [1, 14] : [r]);
  return Math.min(...both(a).flatMap((x) => both(b).map((y) => Math.abs(x - y))));
}

// How good the chance is that a card with no group finds one, given the other such cards.
function hope(card, others, pure, cut) {
  const near = new Set();  // same suit, close enough to share a sequence
  const suits = new Set(); // same number in other suits, for a set
  let twins = 0;
  for (const o of others) {
    if (typeOf(o) === typeOf(card)) twins++;
    else if (suitOf(o) === suitOf(card)) { if (gap(rankOf(o), rankOf(card)) <= 2) near.add(rankOf(o)); }
    else if (rankOf(o) === rankOf(card)) suits.add(suitOf(o));
  }
  let score = Math.min(twins, 2) * 7;
  for (const r of near) score += gap(r, rankOf(card)) === 1 ? 10 : 6;
  score += suits.size * (pure >= 3 ? 6 : 2); // sets matter once the pure sequences are made
  return score - points(card, cut) / 3;      // between equals, let the costly card go
}

// The hand's cards from the one to throw first to the one to keep longest.
function throwOrder(cards, { groups, loose }, cut) {
  const pure = pureIn(cards, cut);
  const pairs = identicalPairs(cards) >= CHASE_PAIRS && pure < 3;
  const free = loose.filter((c) => !isWild(c, cut));
  const worth = new Map();
  for (const group of groups) {
    const needsPure = isPure(classify(group, cut));
    for (const card of group) {
      const rest = group.filter((c) => c !== card);
      const kind = classify(rest, cut);
      const spare = kind !== 'none' && (!needsPure || isPure(kind)) && Math.floor(rest.length / 3) === Math.floor(group.length / 3);
      worth.set(card, spare ? 60 : needsPure ? 200 : 150);
    }
  }
  for (const card of free) worth.set(card, hope(card, free.filter((c) => c !== card), pure, cut));
  for (const card of cards) {
    if (isWild(card, cut)) worth.set(card, 1000);
    else if (pairs && cards.some((c) => c !== card && typeOf(c) === typeOf(card))) worth.set(card, 500);
  }
  return [...cards].sort((a, b) => worth.get(a) - worth.get(b) || points(b, cut) - points(a, cut));
}

// identical pairs first, then whatever is left, so a win on pairs reads well in the results
function pairGroups(hand) {
  const left = [...hand].sort((a, b) => typeOf(a) - typeOf(b));
  const pairs = [], rest = [];
  while (left.length) {
    const card = left.shift();
    if (left.length && typeOf(left[0]) === typeOf(card)) pairs.push([card, left.shift()]);
    else rest.push(card);
  }
  return rest.length ? [...pairs, rest] : pairs;
}

// Is there a card to finish on that leaves a winning hand? `loosePoints` is what the best
// arrangement of all 22 cards leaves over: a winning finish card is worth at least that much,
// which rules most turns out without the longer search.
function winningThrow(cards, order, loosePoints, cut) {
  const pairs = identicalPairs(cards) >= PAIRS_TO_WIN;
  const sequences = loosePoints <= 10 && pureIn(cards, cut) >= 3;
  if (!pairs && !sequences) return null;
  const tried = new Set();
  for (const finish of order) {
    if (tried.has(typeOf(finish))) continue; // another copy of the same card changes nothing
    tried.add(typeOf(finish));
    const hand = cards.filter((c) => c !== finish);
    if (pairs && identicalPairs(hand) >= PAIRS_TO_WIN) return { finish, groups: pairGroups(hand) };
    if (!sequences || points(finish, cut) < loosePoints || pureIn(hand, cut) < 3) continue;
    const groups = winningGroups(hand, cut);
    if (groups) return { finish, groups };
  }
  return null;
}

// Where to take from at the start of a turn: 'open' or 'stock'.
export function takeFrom({ hand, cut, openTop }) {
  if (openTop === null) return 'stock';
  if (isWild(openTop, cut)) return 'open';
  const more = [...hand, openTop];
  const had = identicalPairs(hand);
  if (had >= CHASE_PAIRS && identicalPairs(more) > had) return 'open';
  // worth taking only if it goes straight into a group
  return ungrouped(more, cut).length <= ungrouped(hand, cut).length ? 'open' : 'stock';
}

// After taking a card: { declare: { finish, groups } } if the hand wins, else { discard: card }.
export function finishTurn({ hand, cut, drawn, log, turn }) {
  const best = bestArrangement(hand, cut);
  const order = throwOrder(hand, best, cut);
  const win = winningThrow(hand, order, best.points, cut);
  if (win) return { declare: win };
  // taking the open card and handing it straight back wastes the turn
  const took = log.findLast((e) => e.p === turn)?.act === 'took';
  const taken = took ? drawn : null;
  return { discard: order.find((c) => taken === null || typeOf(c) !== typeOf(taken)) ?? order[0] };
}
