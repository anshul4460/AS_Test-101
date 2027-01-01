import test from 'node:test';
import assert from 'node:assert/strict';
import { identicalPairs, winningGroups, typeOf, isWild, MAX_PLAYERS } from '../public/rules.js';
import { newGame, draw, discard, declare, view } from '../public/game.js';
import { takeFrom, finishTurn } from '../public/bot.js';
import { Room } from '../public/room.js';
import { cards, hand, randomWin } from './helpers.js';

const seeded = (seed) => () => (seed = (seed * 16807) % 2147483647) / 2147483647;

test('computer players finish games with only legal moves and never declare wrongly', () => {
  const rnd = seeded(11);
  for (let n = 2; n <= MAX_PLAYERS; n++) {
    for (let game = 0; game < 4; game++) {
      const g = newGame({ seats: Array.from({ length: n }, (_, i) => `p${i}`), rnd });
      for (let turn = 0; !g.over; turn++) {
        assert.ok(turn < 40 * n, `a ${n}-player game did not finish`);
        const p = g.turn;
        const from = takeFrom(view(g, p));
        assert.equal(draw(g, p, from).ok, true);
        const taken = from === 'open' ? g.drawn : null;
        const move = finishTurn(view(g, p));
        if (!move.declare && taken !== null) assert.notEqual(typeOf(move.discard), typeOf(taken), 'handed the open card straight back');
        if (move.declare) assert.equal(declare(g, p, move.declare.finish, move.declare.groups).won, true);
        else assert.equal(discard(g, p, move.discard).ok, true);
      }
      assert.notEqual(g.over.by, 'last', 'nobody went out on a wrong declaration');
    }
  }
});

test('a computer player sees every win its last card completes', () => {
  const rnd = seeded(5);
  for (let i = 0; i < 300; i++) {
    const win = randomWin(rnd);
    let extra;
    do extra = Math.floor(rnd() * 156); while (win.all.includes(extra) || extra === win.cut);
    const move = finishTurn({ hand: [...win.all, extra], cut: win.cut, drawn: extra, log: [], turn: 'me' });
    assert.ok(move.declare, `missed a win, hand ${i}`);
    const kept = [...win.all, extra].filter((c) => c !== move.declare.finish);
    assert.deepEqual(move.declare.groups.flat().sort((a, b) => a - b), [...kept].sort((a, b) => a - b));
    assert.ok(winningGroups(kept, win.cut) || identicalPairs(kept) >= 8);
  }
});

test('a computer player declares on eight identical pairs', () => {
  const mine = cards('AS AS 4H 4H 9D 9D JC JC 2C 2C 6S 6S QH QH 3D 3D KC 8H 5C 10S AD 7D');
  const move = finishTurn({ hand: mine, cut: cards('9S')[0], drawn: mine.at(-1), log: [], turn: 'me' });
  assert.ok(move.declare);
  assert.ok(identicalPairs(mine.filter((c) => c !== move.declare.finish)) >= 8);
});

test('a computer player takes a joker or a card that fits, and leaves one that does not', () => {
  const { all } = hand('4S 5S 6S', '10H JH QH', '2D 3D', 'KC KC', '7D 9C QS 2H 5D 6H 10D AH 3C 6C JS');
  const cut = cards('8H')[0];
  const take = (top) => takeFrom({ hand: all, cut, openTop: top });
  assert.equal(take(cards('8D')[0]), 'open', 'every Eight is a joker');
  assert.equal(take(cards('4D')[0]), 'open', 'makes 2-3-4 of diamonds');
  assert.equal(take(cards('9S')[0]), 'stock');
  assert.equal(take(null), 'stock');
});

test('a computer player throws a card that leads nowhere, never a joker or a finished sequence', () => {
  const { all, groups } = hand('4S 5S 6S', '9H 10H JH', 'AD 2D 3D', '8C 8D 7H', '5C 6C', 'KH KS', '9S 9C 2H JD QC AS');
  const cut = cards('8H')[0];
  const move = finishTurn({ hand: all, cut, drawn: all.at(-1), log: [], turn: 'me' });
  assert.ok(move.discard !== undefined);
  assert.ok(!isWild(move.discard, cut));
  assert.ok(!groups.slice(0, 3).flat().includes(move.discard));
});

test('a computer player does not hand straight back the open card it took', () => {
  const mine = cards('4S 5S 6S 9H 10H JH AD 2D 3D 5C 6C KH KS 9S 9C 2H JD QC AS 4C 7S QD');
  const cut = cards('8H')[0];
  const plain = finishTurn({ hand: mine, cut, drawn: mine[0], log: [], turn: 'me' }).discard;
  const move = finishTurn({ hand: mine, cut, drawn: plain, log: [{ p: 'me', act: 'took', card: plain }], turn: 'me' });
  assert.notEqual(typeOf(move.discard), typeOf(plain));
});

/* ---------- at a table ---------- */
function table() {
  let id = 0;
  const sent = [];
  const room = new Room({ code: 'TEST', send: (to, msg) => sent.push([to, msg]), rnd: seeded(13), newId: () => `p${++id}` });
  const host = room.join({ name: 'Anshul' }).player;
  const say = (m, who = host) => { sent.length = 0; room.handle(who.id, m); return sent.filter(([to]) => to === who.id).map(([, msg]) => msg); };
  return { room, host, say, sent };
}

test('the host fills up to six seats with computer players and can take them away', () => {
  const { room, host, say } = table();
  const friend = room.join({ name: 'Meera' }).player;
  assert.match(say({ t: 'addbot' }, friend)[0].msg, /Only Anshul/);
  for (let i = 0; i < 4; i++) say({ t: 'addbot' });
  assert.deepEqual(room.players.map((p) => p.name), ['Anshul', 'Meera', 'Bot 1', 'Bot 2', 'Bot 3', 'Bot 4']);
  assert.match(say({ t: 'addbot' })[0].msg, /full/);
  assert.match(room.join({ name: 'Ravi' }).error, /remove a computer player/);
  const bot2 = room.players.find((p) => p.name === 'Bot 2');
  const state = say({ t: 'remove', id: bot2.id }).at(-1);
  assert.deepEqual(state.players.map((p) => !!p.bot), [false, false, true, true, true]);
  say({ t: 'addbot' });
  assert.equal(room.players.at(-1).name, 'Bot 2');
  assert.equal(room.players.at(-1).id, bot2.id, 'its points carry on');
  assert.equal(room.hostId, host.id);
});

test('a person cannot pick up the points of a removed computer player by using its name', () => {
  const { room, say } = table();
  say({ t: 'addbot' });
  const bot = room.players[1];
  say({ t: 'remove', id: bot.id });
  assert.notEqual(room.join({ name: 'Bot 1' }).player.id, bot.id);
});

test('computer players take a card, then throw one, and play the game out', () => {
  const { room, host, say } = table();
  for (let i = 0; i < 3; i++) say({ t: 'addbot' });
  say({ t: 'start' });
  const g = room.game;
  const play = () => { const card = g.hands[host.id][0]; if (g.drawn === null) say({ t: 'draw', from: 'stock' }); say({ t: 'discard', card: g.drawn ?? card }); };
  if (g.turn === host.id) play();
  const first = g.turn;
  assert.notEqual(first, host.id);
  room.tick(500);
  assert.equal(g.drawn, null, 'it waits a moment');
  room.tick(500);
  assert.notEqual(g.drawn, null, 'then takes a card');
  assert.equal(g.turn, first);
  room.tick(500);
  room.tick(500);
  assert.notEqual(g.turn, first, 'then throws');
  for (let i = 0; i < 2000 && !g.over; i++) {
    if (g.turn === host.id) play();
    room.tick(500);
  }
  assert.ok(g.over, 'someone won');
  assert.notEqual(g.over.winner, host.id);
  assert.ok(Object.keys(room.ledger).length, 'points are booked');
});

test('computer players wait while no person is connected, and never become host', () => {
  const { room, host, say } = table();
  say({ t: 'addbot' });
  say({ t: 'start' });
  room.setOnline(host.id, false);
  const before = JSON.stringify(view(room.game, host.id));
  for (let i = 0; i < 400; i++) room.tick(500);
  assert.equal(JSON.stringify(view(room.game, host.id)), before);
  assert.equal(room.hostId, host.id);
  room.setOnline(host.id, true);
  say({ t: 'end' });
  say({ t: 'leave' });
  assert.equal(room.hostId, null);
  assert.equal(room.join({ name: 'Anshul' }).player.id, room.hostId);
});

test('messages and voice notes are never sent to computer players', () => {
  const { room, say, sent } = table();
  say({ t: 'addbot' });
  say({ t: 'say', text: 'Hello' });
  say({ t: 'voice', audio: new Uint8Array(4000) });
  assert.ok(sent.every(([to]) => to !== room.players[1].id));
});
