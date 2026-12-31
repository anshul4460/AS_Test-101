import test from 'node:test';
import assert from 'node:assert/strict';
import { newGame, draw, discard, declare, dropOffline, stillIn, view } from '../public/game.js';
import { Room } from '../public/room.js';
import { bestArrangement, cardScore, checkWin, netScore } from '../public/rules.js';
import { card, cards } from './helpers.js';

const seeded = (s) => () => (s = (s * 48271) % 2147483647) / 2147483647;

// Seat 0 holds 20 cards of a winning hand plus a spare; the missing card is on the open pile.
function riggedGame(seats, dealer = seats.length - 1) {
  const mine = cards('AS 2S 3S 10H JH 4D 5D 6D 9C 9C 9C KS KD 7S 8H 8C 8D 2C 3C 7D QC');
  const cut = card('7H', 2);
  const open = card('QH');
  const rest = [...Array(156).keys()].filter((c) => ![...mine, cut, open].includes(c));
  const deck = [...mine];
  for (let i = 1; i < seats.length; i++) deck.push(...rest.splice(0, 21));
  deck.push(cut, open, ...rest);
  return newGame({ seats, dealer, deck, rnd: seeded(3) });
}
const finalGroups = () => {
  const mine = cards('AS 2S 3S 10H JH 4D 5D 6D 9C 9C 9C KS KD 7S 8H 8C 8D 2C 3C 7D QC');
  const qh = card('QH');
  const g = [mine.slice(0, 3), [...mine.slice(3, 5), qh]];
  for (let i = 5; i < 20; i += 3) g.push(mine.slice(i, i + 3));
  return { groups: g, spare: mine[20] };
};

test('the deal: 21 cards each, a cut card, an open card, the rest to draw', () => {
  const g = newGame({ seats: ['a', 'b', 'c', 'd', 'e', 'f'], rnd: seeded(5) });
  for (const p of g.seats) assert.equal(g.hands[p].length, 21);
  assert.equal(g.stock.length, 156 - 126 - 2);
  assert.equal(new Set([...g.stock, ...g.open, g.cut, ...Object.values(g.hands).flat()]).size, 156);
  assert.equal(g.turn, 'b'); // the player after the dealer
});

test('turns: only the right player, one card in and one out, and you may throw it straight back', () => {
  const g = newGame({ seats: ['a', 'b'], rnd: seeded(9) });
  assert.ok(draw(g, 'a', 'stock').error);
  assert.ok(discard(g, 'b', g.hands.b[0]).error);
  const top = g.open[0];
  assert.ok(draw(g, 'b', 'open').ok);
  assert.ok(draw(g, 'b', 'stock').error);
  assert.ok(discard(g, 'b', top).ok);
  assert.equal(g.turn, 'a');
  assert.equal(view(g, 'b').lastThrow.by, 'b');
  assert.equal(view(g, 'a').hand.length, 21);
  assert.ok(!('hands' in view(g, 'a')), 'a view never carries other hands');
});

test('a correct declaration ends the game and settles cards and value cards', () => {
  const g = riggedGame(['a', 'b', 'c']);
  assert.equal(g.turn, 'a');
  draw(g, 'a', 'open');
  const { groups, spare } = finalGroups();
  assert.deepEqual(declare(g, 'a', spare, groups), { ok: true, won: true });
  assert.equal(g.over.winner, 'a');
  assert.equal(g.over.players.a.value.points, 2); // one paplu (8♥)
  for (const p of ['b', 'c']) {
    const cardsPaid = g.transfers.find((t) => t.from === p && t.why === 'cards');
    assert.equal(cardsPaid.to, 'a');
    assert.equal(cardsPaid.pts, cardScore(bestArrangement(g.hands[p], g.cut).points));
    assert.ok(g.transfers.some((t) => t.from === p && t.to === 'a' && t.why === 'value' && t.pts === 2));
  }
  assert.ok(draw(g, 'b', 'stock').error);
});

test('a player dropped for being offline still pays value points but receives none', () => {
  const g = riggedGame(['a', 'b', 'c']);
  dropOffline(g, 'b');
  draw(g, 'a', 'open');
  const { groups, spare } = finalGroups();
  assert.equal(declare(g, 'a', spare, groups).won, true);
  assert.ok(g.transfers.some((t) => t.from === 'b' && t.to === 'a' && t.why === 'value' && t.pts === 2));
  assert.ok(g.transfers.some((t) => t.from === 'b' && t.why === 'offline' && t.pts === 13));
  assert.ok(!g.transfers.some((t) => t.to === 'b'));
});

test('a wrong declaration gives 20 points to each other player; cards go back and play goes on', () => {
  const g = newGame({ seats: ['a', 'b', 'c'], rnd: seeded(21) });
  const p = g.turn;
  draw(g, p, 'stock');
  const res = declare(g, p, g.hands[p][0], [g.hands[p].slice(1)]);
  assert.equal(res.won, false);
  assert.deepEqual(g.transfers.map((t) => t.pts), [20, 20]);
  assert.equal(g.out[p], 'wrong');
  assert.equal(g.hands[p].length, 0);
  assert.equal(stillIn(g).length, 2);
  assert.notEqual(g.turn, p);
  assert.equal(new Set([...g.stock, ...g.open, g.cut, ...Object.values(g.hands).flat()]).size, 156);
});

test('if everyone else is out, the last player wins', () => {
  const g = newGame({ seats: ['a', 'b'], rnd: seeded(2) });
  const p = g.turn;
  draw(g, p, 'stock');
  declare(g, p, g.hands[p][0], [g.hands[p].slice(1)]);
  assert.equal(g.over.by, 'last');
  assert.equal(g.transfers.filter((t) => t.why === 'wrong').length, 1);
});

function table(n = 3) {
  const sent = [];
  let id = 0;
  const room = new Room({ code: 'TEST', send: (to, msg) => sent.push([to, msg]), rnd: seeded(13), newId: () => `p${++id}` });
  const players = Array.from({ length: n }, (_, i) => room.join({ name: `P${i}` }).player);
  return { room, players, sent };
}

test('offline players are played for, then dropped after 2.5 minutes and charged 13', () => {
  const { room, players } = table(3);
  room.handle(players[0].id, { t: 'start' });
  const away = room.game.turn;
  room.setOnline(away, false);
  for (let i = 0; i < 10; i++) room.tick(500);
  assert.notEqual(room.game.turn, away, 'the app takes their turn');
  assert.equal(room.game.hands[away].length, 21);
  for (let i = 0; i < 300; i++) room.tick(500);
  assert.equal(room.game.out[away], 'offline');
  assert.equal(room.game.over, null);
});

test('nothing happens while nobody is connected', () => {
  const { room, players } = table(2);
  room.handle(players[0].id, { t: 'start' });
  players.forEach((p) => room.setOnline(p.id, false));
  for (let i = 0; i < 1000; i++) room.tick(500);
  assert.equal(room.game.over, null);
});

test('rejoining with the same token returns the same seat; a seventh player is refused', () => {
  const { room, players } = table(6);
  assert.ok(room.join({ name: 'late' }).error);
  room.setOnline(players[2].id, false);
  assert.equal(room.join({ name: 'x', token: players[2].token }).player.id, players[2].id);
});

test('late joiners wait for the next game and the grid adds up over games', () => {
  const { room, players } = table(2);
  room.handle(players[0].id, { t: 'start' });
  const late = room.join({ name: 'Late' }).player;
  assert.equal(room.state(late.id).game.hand, null);
  for (let k = 0; k < 2; k++) {
    const g = room.game;
    const p = g.turn;
    room.handle(p, { t: 'draw', from: 'stock' });
    room.handle(p, { t: 'declare', finish: g.hands[p][0], groups: [g.hands[p].slice(1)] });
    while (!room.game.over) {
      const q = room.game.turn;
      room.handle(q, { t: 'draw', from: 'stock' });
      room.handle(q, { t: 'declare', finish: room.game.hands[q][0], groups: [room.game.hands[q].slice(1)] });
    }
    if (k === 0) room.handle(players[0].id, { t: 'start' });
  }
  assert.equal(room.game.seats.length, 3);
  const sum = [...players, late].reduce((n, p) => n + netScore(room.ledger, p.id), 0);
  assert.equal(sum, 0);
});

test('400 random games keep all 156 cards and balanced points', () => {
  const rnd = seeded(99);
  for (let t = 0; t < 400; t++) {
    const seats = 'abcdef'.slice(0, 2 + Math.floor(rnd() * 5)).split('');
    const g = newGame({ seats, dealer: Math.floor(rnd() * seats.length), rnd });
    for (let turn = 0; turn < 150 && !g.over; turn++) {
      const p = g.turn;
      assert.ok(draw(g, p, rnd() < 0.3 && g.open.length ? 'open' : 'stock').ok);
      const roll = rnd();
      if (roll < 0.01) declare(g, p, g.hands[p][0], [g.hands[p].slice(1)]);
      else if (roll < 0.015) dropOffline(g, p);
      else assert.ok(discard(g, p, g.hands[p][Math.floor(rnd() * g.hands[p].length)]).ok);
      const all = [...g.stock, ...g.open, g.cut, ...Object.values(g.hands).flat()];
      assert.equal(all.length, 156);
      assert.equal(new Set(all).size, 156);
    }
  }
});

test('leaving the lobby frees the seat; leaving mid-game counts as going offline', () => {
  const { room, players } = table(3);
  room.handle(players[2].id, { t: 'leave' });
  assert.equal(room.players.length, 2);
  room.handle(players[0].id, { t: 'start' });
  room.handle(players[0].id, { t: 'leave' });
  assert.equal(room.players.length, 2);
  assert.equal(room.hostId, players[1].id);
  for (let i = 0; i < 320; i++) room.tick(500);
  assert.equal(room.game.over.winner, players[1].id);
  assert.equal(room.ledger[players[0].id][players[1].id] >= 13, true);
  assert.equal(room.players.length, 1, 'a player who left is cleared once the game ends');
});

test('coming back under the same name after leaving keeps the seat and the points', () => {
  const { room, players } = table(3);
  room.ledger = { [players[2].id]: { [players[0].id]: 40 }, [players[0].id]: { [players[2].id]: -40 } };
  room.handle(players[2].id, { t: 'leave' });
  const back = room.join({ name: players[2].name }).player;
  assert.equal(back.id, players[2].id);
  assert.equal(back.name, 'P2');
  room.handle(players[0].id, { t: 'start' });
  room.handle(players[1].id, { t: 'leave' }); // by mistake, mid-game
  const again = room.join({ name: 'P1' }).player;
  assert.equal(again.id, players[1].id);
  assert.equal(room.players.length, 3);
  assert.equal(room.join({ name: 'P0' }).player.name, 'P0 2', 'a second person with a seated name is numbered');
});

test('declaring with more than three pure sequences wins even when they are grouped by suit', () => {
  const mine = cards('2S 3S 4S 8S 9S 10S 5H 6H 7H JH QH KH 2D 3D 4D 9C 10C JC QC KC AC');
  const cut = card('8H', 2);
  const open = card('5C', 2);
  const rest = [...Array(156).keys()].filter((c) => ![...mine, cut, open].includes(c));
  const deck = [...mine, ...rest.splice(0, 21), cut, open, ...rest];
  const g = newGame({ seats: ['a', 'b'], dealer: 1, deck, rnd: seeded(3) });
  draw(g, 'a', 'open');
  const bySuit = [mine.slice(0, 6), mine.slice(6, 12), mine.slice(12, 15), mine.slice(15)];
  assert.deepEqual(declare(g, 'a', open, bySuit), { ok: true, won: true });
  assert.equal(g.over.winner, 'a');
  assert.equal(g.over.players.a.groups.length, 7);
  assert.ok(!g.transfers.some((t) => t.why === 'wrong'));
});

test('the host can end a game midway and nothing from it is scored, penalties included', () => {
  const { room, players, sent } = table(3);
  const [host, b, c] = players;
  room.ledger = { [b.id]: { [host.id]: 40 }, [host.id]: { [b.id]: -40 } };
  const before = structuredClone(room.ledger);
  assert.equal(room.hostId, host.id);
  room.handle(host.id, { t: 'start' });
  const p = room.game.turn; // one wrong declaration first, which would cost 20 each
  room.handle(p, { t: 'draw', from: 'stock' });
  room.handle(p, { t: 'declare', finish: room.game.hands[p][0], groups: [room.game.hands[p].slice(1)] });
  assert.ok(room.game.transfers.length);
  room.handle(c.id, { t: 'end' });
  assert.equal(room.game.over, null, 'only the host can end it');
  assert.match(sent.filter(([to]) => to === c.id).map(([, m]) => m.msg).filter(Boolean).at(-1), /Only P0 can end/);
  room.handle(host.id, { t: 'end' });
  assert.equal(room.game.over.by, 'ended');
  assert.equal(room.game.over.winner, null);
  assert.deepEqual(room.ledger, before);
  assert.deepEqual(room.state(b.id).game.over.transfers, []);
  for (let i = 0; i < 20; i++) room.tick(500);
  assert.deepEqual(room.ledger, before);
  room.handle(host.id, { t: 'start' });
  assert.equal(room.game.over, null, 'the next game can be dealt');
  assert.equal(room.gameNo, 2);
});

test('ending a game also frees the seat of someone who had left it', () => {
  const { room, players } = table(3);
  room.handle(players[0].id, { t: 'start' });
  room.handle(players[2].id, { t: 'leave' });
  room.handle(players[0].id, { t: 'end' });
  assert.equal(room.players.length, 2);
  assert.deepEqual(room.ledger, {});
  room.handle(players[0].id, { t: 'end' });
  assert.equal(room.gameNo, 1, 'ending twice does nothing');
});
