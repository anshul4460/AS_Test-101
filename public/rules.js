// The agreed Paplu rules. Used by the server (authoritative) and the browser (group colours).
// A card is a number 0..155: three decks of 52. Rank 1 is the Ace; suits are 0 ♠, 1 ♥, 2 ♦, 3 ♣.
export const HAND = 21;
export const DECK_SIZE = 156;
export const CAP = 130;            // most card points anyone loses in one game
export const WRONG_PENALTY = 200;  // wrong declaration: paid to EACH other player still in
export const DROP_PENALTY = 130;   // offline too long: paid to the winner
export const DROP_AFTER_MS = 150000;
export const RANKS = ['', 'A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
export const SUITS = ['♠', '♥', '♦', '♣'];

export const rankOf = (id) => (id % 13) + 1;
export const suitOf = (id) => Math.floor(id / 13) % 4;
export const typeOf = (id) => id % 52; // rank and suit, ignoring which deck
export const cardName = (id) => RANKS[rankOf(id)] + SUITS[suitOf(id)];

// Every card with the cut card's rank is a joker.
export const isWild = (id, cut) => rankOf(id) === rankOf(cut);
const faceValue = (rank) => (rank === 1 || rank >= 10 ? 10 : rank);
export const points = (id, cut) => (isWild(id, cut) ? 0 : faceValue(rankOf(id)));

// Value cards share the cut card's suit. Ranks wrap: after King comes Ace.
export function valueKind(id, cut) {
  if (suitOf(id) !== suitOf(cut)) return null;
  const r = rankOf(id), c = rankOf(cut);
  if (r === c) return 'tiplu';
  if (r === (c % 13) + 1) return 'paplu';
  if (r === ((c + 11) % 13) + 1) return 'jhiplu';
  return null;
}

/* ---------- groups ---------- */

// Distinct ranks forming an unbroken run; Ace is low (A-2-3) or high (Q-K-A), never both.
function unbroken(ranks) {
  const ok = (list) => [...list].sort((a, b) => a - b).every((r, i, s) => i === 0 || r === s[i - 1] + 1);
  return ok(ranks) || (ranks.includes(1) && ok(ranks.map((r) => (r === 1 ? 14 : r))));
}

// Can these ranks all sit inside one run of n cards (jokers fill the rest)?
function fitsRun(ranks, n) {
  if (!ranks.length) return true;
  const ok = (list) => Math.max(...list) - Math.min(...list) < n;
  return ok(ranks) || (ranks.includes(1) && ok(ranks.map((r) => (r === 1 ? 14 : r))));
}

// 'tunnela' | 'pure' | 'run' | 'set' | 'none'
export function classify(cards, cut) {
  const n = cards.length;
  if (n < 3 || n > 13) return 'none';
  if (n === 3 && cards.every((c) => typeOf(c) === typeOf(cards[0]))) return 'tunnela';
  const sameSuit = cards.every((c) => suitOf(c) === suitOf(cards[0]));
  if (sameSuit && new Set(cards.map(rankOf)).size === n && unbroken(cards.map(rankOf))) return 'pure';
  const natural = cards.filter((c) => !isWild(c, cut));
  const ranks = natural.map(rankOf);
  if (natural.every((c) => suitOf(c) === suitOf(natural[0])) && new Set(ranks).size === ranks.length && fitsRun(ranks, n)) return 'run';
  if (n <= 4 && natural.every((c) => rankOf(c) === rankOf(natural[0])) && new Set(natural.map(suitOf)).size === natural.length) return 'set';
  return 'none';
}

export const isPure = (kind) => kind === 'pure' || kind === 'tunnela';

// How many pure sequences the groups hold. A long run counts once for every 3 cards in it,
// so nobody pays for not splitting 6 in a row into two groups.
export const pureCount = (groups, cut) => groups.reduce((n, g) => n + (isPure(classify(g, cut)) ? Math.floor(g.length / 3) : 0), 0);

export function identicalPairs(hand) {
  const count = new Map();
  for (const id of hand) count.set(typeOf(id), (count.get(typeOf(id)) || 0) + 1);
  let pairs = 0;
  for (const n of count.values()) pairs += Math.floor(n / 2);
  return pairs;
}

// Is this a winning hand as the player has grouped it?
export function checkWin(hand, groups, cut) {
  if (hand.length !== HAND) return { ok: false, why: 'A hand has 21 cards.' };
  if (identicalPairs(hand) >= 8) return { ok: true, by: 'pairs' };
  const used = groups.flat();
  const mine = new Set(hand);
  if (used.length !== HAND || new Set(used).size !== HAND || !used.every((c) => mine.has(c))) {
    return { ok: false, why: 'The groups must use every card once.' };
  }
  const kinds = groups.map((g) => classify(g, cut));
  if (kinds.includes('none')) return { ok: false, why: 'Some cards are not in a valid group.' };
  if (pureCount(groups, cut) < 3) return { ok: false, why: 'Fewer than 3 pure sequences.' };
  return { ok: true, by: 'sequences' };
}

/* ---------- best arrangement for a losing hand ---------- */
// Fewer than 3 pure sequences: everything outside the pure ones counts.
// 3 or more: only cards left out of every valid group count. The app picks whichever is lower.
export function bestArrangement(hand, cut) {
  const have = new Array(52).fill(0);
  for (const id of hand) have[typeOf(id)]++;
  const wildRank = rankOf(cut);
  const wildType = (t) => (t % 13) + 1 === wildRank;
  const value = (t) => (wildType(t) ? 0 : faceValue((t % 13) + 1));

  const pure = []; // candidate pure groups, as lists of card types
  for (let t = 0; t < 52; t++) if (have[t] >= 3) pure.push([t, t, t]);
  for (let s = 0; s < 4; s++) {
    for (let len = 3; len <= 5; len++) {
      for (let lo = 1; lo + len - 1 <= 14; lo++) {
        const g = [];
        for (let r = lo; r < lo + len; r++) g.push(s * 13 + (r === 14 ? 1 : r) - 1);
        if (g.every((t) => have[t])) pure.push(g);
      }
    }
  }
  const take = (g) => {
    for (let i = 0; i < g.length; i++) {
      if (!have[g[i]]) { for (let k = 0; k < i; k++) have[g[k]]++; return false; }
      have[g[i]]--;
    }
    return true;
  };
  const put = (g) => g.forEach((t) => have[t]++);
  const worth = (g) => g.reduce((sum, t) => sum + value(t), 0);

  // Lowest points left loose, grouping cards of `c` with `j` jokers into any valid groups.
  const memo = new Map();
  function solve(c, j) {
    let t = 0;
    while (t < 52 && !c[t]) t++;
    if (t === 52) return { pts: 0, groups: [] };
    const key = c.join('') + j;
    const known = memo.get(key);
    if (known) return known;
    c[t]--;
    const skip = solve(c, j);
    c[t]++;
    let best = { pts: skip.pts + value(t), groups: skip.groups };
    const tryGroup = (members, k) => {
      for (const m of members) c[m]--;
      const rest = solve(c, j - k);
      for (const m of members) c[m]++;
      if (rest.pts < best.pts) best = { pts: rest.pts, groups: [{ members, k }, ...rest.groups] };
    };
    const r = (t % 13) + 1, s = Math.floor(t / 13);
    if (c[t] >= 3) tryGroup([t, t, t], 0);
    const others = [0, 1, 2, 3].filter((x) => x !== s).map((x) => x * 13 + r - 1).filter((o) => c[o]);
    for (let mask = 0; mask < 1 << others.length; mask++) {
      const members = [t, ...others.filter((_, i) => (mask >> i) & 1)];
      for (let k = Math.max(0, 3 - members.length); k <= Math.min(j, 4 - members.length); k++) tryGroup(members, k);
    }
    for (const pos of r === 1 ? [1, 14] : [r]) {
      for (let len = 3; len <= 5; len++) {
        for (let lo = Math.max(1, pos - len + 1); lo <= Math.min(pos, 15 - len); lo++) {
          const slots = [];
          for (let q = lo; q < lo + len; q++) if (q !== pos) slots.push(s * 13 + (q === 14 ? 1 : q) - 1);
          const fill = (i, members, k) => {
            if (i === slots.length) { tryGroup(members, k); return; }
            if (c[slots[i]]) fill(i + 1, [...members, slots[i]], k);
            if (k < j) fill(i + 1, members, k + 1);
          };
          fill(0, [t], 0);
        }
      }
    }
    memo.set(key, best);
    return best;
  }

  const total = hand.reduce((sum, id) => sum + points(id, cut), 0);
  let few = { pts: total, pure: [] };      // at most two pure sequences
  let full = null;                         // three or more
  for (let a = 0; a < pure.length; a++) {
    if (!take(pure[a])) continue;
    const one = total - worth(pure[a]);
    if (one < few.pts) few = { pts: one, pure: [pure[a]] };
    for (let b = a; b < pure.length; b++) {
      if (!take(pure[b])) continue;
      const two = one - worth(pure[b]);
      if (two < few.pts) few = { pts: two, pure: [pure[a], pure[b]] };
      for (let d = b; d < pure.length && !(full && full.pts === 0); d++) {
        if (!take(pure[d])) continue;
        const c = have.map((n, t) => (wildType(t) ? 0 : n));
        const jokers = have.reduce((n, count, t) => n + (wildType(t) ? count : 0), 0);
        const rest = solve(c, jokers);
        if (!full || rest.pts < full.pts) full = { pts: rest.pts, pure: [pure[a], pure[b], pure[d]], rest: rest.groups };
        put(pure[d]);
      }
      put(pure[b]);
    }
    put(pure[a]);
  }

  const pick = full && full.pts <= few.pts ? full : few;
  const pool = [...hand];
  const grab = (test) => pool.splice(pool.findIndex(test), 1)[0];
  const groups = pick.pure.map((g) => g.map((t) => grab((id) => typeOf(id) === t)));
  for (const { members, k } of pick.rest || []) {
    const g = members.map((t) => grab((id) => typeOf(id) === t));
    for (let i = 0; i < k; i++) g.push(grab((id) => isWild(id, cut)));
    groups.push(g);
  }
  return { points: Math.min(CAP, pick.pts), groups, loose: pool };
}

/* ---------- value cards, settlement, the who-owes-whom grid ---------- */
const TABLE = { marriage: [0, 10, 30], tiplu: [0, 3, 7], paplu: [0, 2, 5, 10], jhiplu: [0, 2, 5, 10] };

export function valuePoints(hand, cut) {
  const n = { tiplu: 0, paplu: 0, jhiplu: 0 };
  for (const id of hand) {
    const kind = valueKind(id, cut);
    if (kind) n[kind]++;
  }
  const marriages = Math.min(n.tiplu, n.paplu, n.jhiplu); // scores in place of the three cards
  const pts = TABLE.marriage[marriages] + TABLE.tiplu[n.tiplu - marriages] +
    TABLE.paplu[n.paplu - marriages] + TABLE.jhiplu[n.jhiplu - marriages];
  return { ...n, marriages, points: pts };
}

// ledger[a][b] = what a owes b, net (negative means b owes a).
export function addToLedger(ledger, transfers) {
  for (const { from, to, pts } of transfers) {
    if (!pts) continue;
    (ledger[from] ||= {})[to] = ((ledger[from] || {})[to] || 0) + pts;
    (ledger[to] ||= {})[from] = ((ledger[to] || {})[from] || 0) - pts;
  }
  return ledger;
}

export const netScore = (ledger, p) => -Object.values(ledger[p] || {}).reduce((a, b) => a + b, 0);
