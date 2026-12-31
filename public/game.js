// One game (deal to declaration). No timers or network here, so it can be tested directly.
import {
  HAND, DECK_SIZE, WRONG_PENALTY, DROP_PENALTY, cardScore, checkWin, winningGroups, bestArrangement, valuePoints,
} from './rules.js';

export function shuffle(a, rnd = Math.random) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// seats: player ids in table order. dealer: index into seats. deck is for tests and the preview only.
export function newGame({ seats, dealer = 0, rnd = Math.random, deck }) {
  const cards = deck ? [...deck] : shuffle([...Array(DECK_SIZE).keys()], rnd);
  const g = { seats: [...seats], dealer, rnd, hands: {}, out: {}, drawn: null, turnNo: 1, over: null, transfers: [], dropped: [], log: [], lastThrow: null };
  for (const p of seats) g.hands[p] = cards.splice(0, HAND);
  g.cut = cards.shift(); // stays face up on the table, out of play
  g.open = [cards.shift()];
  g.stock = cards;
  g.turn = seats[(dealer + 1) % seats.length];
  return g;
}

export const stillIn = (g) => g.seats.filter((p) => !g.out[p]);
const no = (error) => ({ error });

function nextTurn(g) {
  const at = g.seats.indexOf(g.turn);
  for (let k = 1; k <= g.seats.length; k++) {
    const p = g.seats[(at + k) % g.seats.length];
    if (!g.out[p]) {
      g.turn = p;
      g.drawn = null;
      g.turnNo++;
      return;
    }
  }
}

function canAct(g, p) {
  if (g.over) return 'This game has ended.';
  if (g.turn !== p) return "It isn't your turn.";
  return null;
}

export function draw(g, p, from) {
  const why = canAct(g, p);
  if (why) return no(why);
  if (g.drawn !== null) return no('You already have a new card. Throw one now.');
  if (from === 'open') {
    if (!g.open.length) return no('The open pile is empty.');
    g.drawn = g.open.pop();
    g.log.push({ p, act: 'took', card: g.drawn });
  } else {
    if (!g.stock.length) {
      const top = g.open.pop();
      g.stock = shuffle(g.open, g.rnd);
      g.open = top === undefined ? [] : [top];
    }
    g.drawn = g.stock.pop();
    g.log.push({ p, act: 'drew' });
  }
  g.hands[p].push(g.drawn);
  return { ok: true };
}

export function discard(g, p, card) {
  const why = canAct(g, p);
  if (why) return no(why);
  if (g.drawn === null) return no('Take a card first.');
  const at = g.hands[p].indexOf(card);
  if (at < 0) return no("That card isn't in your hand.");
  g.hands[p].splice(at, 1);
  g.open.push(card);
  g.lastThrow = { card, by: p };
  g.log.push({ p, act: 'threw', card });
  nextTurn(g);
  return { ok: true };
}

export function declare(g, p, finish, groups) {
  const why = canAct(g, p);
  if (why) return no(why);
  if (g.drawn === null) return no('Take a card first.');
  if (!g.hands[p].includes(finish)) return no("That card isn't in your hand.");
  if (!Array.isArray(groups) || !groups.every((x) => Array.isArray(x) && x.every(Number.isInteger))) return no('Bad groups.');
  const hand = g.hands[p].filter((c) => c !== finish);
  const used = groups.flat();
  if (used.length !== hand.length || new Set(used).size !== used.length || !used.every((c) => hand.includes(c))) {
    return no('Your groups are out of date. Try again.');
  }
  let res = checkWin(hand, groups, g.cut);
  let shown = groups;
  if (!res.ok) {
    // the cards decide, not how they were grouped on screen
    const found = winningGroups(hand, g.cut);
    if (found) { res = { ok: true, by: 'sequences' }; shown = found; }
  }
  if (res.ok) {
    g.hands[p] = hand;
    g.open.push(finish);
    g.lastThrow = { card: finish, by: p };
    g.log.push({ p, act: 'declared' });
    finishGame(g, p, res.by, shown);
    return { ok: true, won: true };
  }
  for (const q of stillIn(g)) if (q !== p) g.transfers.push({ from: p, to: q, pts: WRONG_PENALTY, why: 'wrong' });
  g.log.push({ p, act: 'wrong' });
  leave(g, p, 'wrong');
  return { ok: true, won: false, why: 'No way of grouping these cards makes a winning hand.' };
}

// A player leaves the game: their cards go back into the deck.
function leave(g, p, reason) {
  g.out[p] = reason;
  g.stock.push(...g.hands[p]);
  g.hands[p] = [];
  shuffle(g.stock, g.rnd);
  const rest = stillIn(g);
  if (rest.length === 1) finishGame(g, rest[0], 'last');
  else if (g.turn === p) nextTurn(g);
}

// The host calls the game off: no winner, and nothing from it is scored, penalties included.
export function abandon(g, by) {
  if (g.over) return no('This game has ended.');
  g.transfers = [];
  g.over = { winner: null, by: 'ended', endedBy: by, players: {} };
  return { ok: true };
}

export function dropOffline(g, p) {
  if (g.over || g.out[p] || !g.hands[p]) return;
  g.dropped.push(p);
  g.log.push({ p, act: 'dropped' });
  leave(g, p, 'offline');
}

function finishGame(g, winner, by, declared) {
  const inGame = stillIn(g);
  const players = {};
  for (const p of inGame) {
    let hand = g.hands[p];
    if (p === g.turn && g.drawn !== null && hand.length > HAND) hand = hand.filter((c) => c !== g.drawn);
    const value = valuePoints(hand, g.cut);
    if (p === winner && declared) players[p] = { cards: 0, value, groups: declared, loose: [] };
    else {
      const best = bestArrangement(hand, g.cut);
      players[p] = { cards: p === winner ? 0 : best.points, value, groups: best.groups, loose: best.loose };
    }
  }
  for (const p of inGame) if (p !== winner) g.transfers.push({ from: p, to: winner, pts: cardScore(players[p].cards), why: 'cards' });
  // Every other player pays each holder of value cards, a player dropped for being offline included.
  for (const holder of inGame) {
    const pts = players[holder].value.points;
    if (pts) for (const p of [...inGame, ...g.dropped]) if (p !== holder) g.transfers.push({ from: p, to: holder, pts, why: 'value' });
  }
  for (const p of g.dropped) g.transfers.push({ from: p, to: winner, pts: DROP_PENALTY, why: 'offline' });
  g.over = { winner, by, players };
}

// What one player is allowed to see.
export function view(g, p) {
  return {
    cut: g.cut,
    openTop: g.open.length ? g.open[g.open.length - 1] : null,
    stockCount: g.stock.length,
    seats: g.seats,
    dealer: g.seats[g.dealer],
    turn: g.turn,
    turnNo: g.turnNo,
    hasDrawn: g.drawn !== null,
    drawn: g.turn === p ? g.drawn : null,
    hand: g.hands[p] ? [...g.hands[p]] : null,
    counts: Object.fromEntries(g.seats.map((q) => [q, g.hands[q].length])),
    out: { ...g.out },
    lastThrow: g.lastThrow,
    log: g.log.slice(-5),
    over: g.over ? { ...g.over, transfers: g.transfers } : null,
  };
}
