// Runs a table inside the browser against computer players, to try the game without a server.
import { Room } from './room.js';

// three decks, so a second or third copy of a card gets the next number
function cards(text) {
  const R = { A: 1, J: 11, Q: 12, K: 13 };
  const seen = {};
  return text.split(' ').map((s) => {
    seen[s] = (seen[s] ?? -1) + 1;
    return seen[s] * 52 + 'SHDC'.indexOf(s.at(-1)) * 13 + (R[s.slice(0, -1)] || Number(s.slice(0, -1))) - 1;
  });
}

// You hold 20 cards of a winning hand plus Q♣; the missing Q♥ is on the open pile.
function nearWin(others) {
  const mine = cards('AS 2S 3S 10H JH 4D 5D 6D 9C 9C 9C KS KD 7S 8H 8C 8D 2C 3C 7D QC');
  const cut = 2 * 52 + 13 + 6; // 7♥
  const open = 13 + 11;        // Q♥
  const rest = [...Array(156).keys()].filter((c) => !mine.includes(c) && c !== cut && c !== open);
  for (let i = rest.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [rest[i], rest[j]] = [rest[j], rest[i]];
  }
  const groups = [mine.slice(0, 3), mine.slice(3, 5), mine.slice(5, 8), mine.slice(8, 11), mine.slice(11, 14), mine.slice(14, 17), mine.slice(17, 20), [mine[20]]];
  return { deck: [...mine, ...rest.splice(0, 21 * others), cut, open, ...rest], groups };
}

export function previewNet(onMessage) {
  let n = 0;
  let me = null;
  const room = new Room({
    code: 'PRACTICE',
    preview: true,
    newId: () => `p${++n}`,
    send: (to, msg) => { if (to === me) { const copy = msg.t === 'clip' ? msg : JSON.parse(JSON.stringify(msg)); queueMicrotask(() => onMessage(copy)); } },
  });
  me = room.join({ name: 'Player' }).player.id;
  // adds or removes computer players until there are this many; only between games
  const seatBots = (count) => {
    const bots = room.players.filter((p) => p.bot);
    for (const p of bots.slice(count)) room.remove(me, p.id);
    for (let k = bots.length; k < count; k++) room.addBot(me);
  };
  seatBots(2);
  setInterval(() => room.tick(500), 500);
  const KEPT = ['players', 'names', 'botIds', 'ledger', 'game', 'gameNo', 'dealerId', 'hostId', 'chat', 'turnMs', 'turnNo'];
  window.claude?.hot?.snapshot(() => Object.fromEntries(KEPT.map((k) => [k, k === 'botIds' ? [...room.botIds] : room[k]])));

  const net = {
    groups: null,
    send(m) { room.handle(me, m); },
    rejoinWith() {},
    deal(rigged) {
      room.game = null;
      seatBots(Number(rivals.value));
      const set = rigged ? nearWin(room.players.length - 1) : null;
      net.groups = set?.groups || null;
      room.handle(me, set ? { t: 'start', deck: set.deck } : { t: 'start' });
    },
  };

  const bar = document.createElement('div');
  bar.id = 'previewbar';
  const label = document.createElement('label');
  label.textContent = 'Bots ';
  const rivals = document.createElement('select');
  rivals.id = 'rivals';
  rivals.append(...[1, 2, 3, 4, 5].map((n) => new Option(n, n, n === 2, n === 2)));
  rivals.onchange = () => { document.getElementById('sheet').hidden = true; net.deal(false); };
  label.append(rivals);
  const make = (text, rigged, hint) => {
    const b = document.createElement('button');
    b.className = 'btn';
    b.textContent = text;
    b.onclick = () => {
      document.getElementById('sheet').hidden = true;
      net.deal(rigged);
      if (hint) { const t = document.getElementById('toast'); t.textContent = hint; t.hidden = false; setTimeout(() => { t.hidden = true; }, 9000); }
    };
    return b;
  };
  bar.append(label, make('New deal', false), make('Winning hand', true, 'Take the Q♥, then tap your Q♣ and Declare.'));
  document.getElementById('app').prepend(bar);

  let started = false;
  const start = (kept) => {
    if (kept?.game) {
      Object.assign(room, kept, { botIds: new Set(kept.botIds) });
      room.game.rnd = Math.random;
      n = Date.now(); // new ids must not repeat the kept ones
      rivals.value = String(Math.max(1, room.players.length - 1));
      room.broadcast();
    } else if (!started) net.deal(false);
    started = true;
  };
  queueMicrotask(() => (window.claude?.hot?.ready ? window.claude.hot.ready(start) : start(window.claude?.hot?.data)));
  setTimeout(() => { if (!started) start(); }, 1200); // deal anyway if nothing was handed back
  return net;
}
