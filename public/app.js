// The phone screen. It only ever receives this player's own cards from the table.
import { HAND, MAX_PLAYERS, RANKS, SUITS, rankOf, suitOf, isWild, valueKind, classify, isPure, pureCount, identicalPairs, checkWin, winningGroups, pullPure, netScore, cardScore, WRONG_PENALTY, DROP_PENALTY } from './rules.js';
import { VOICE_RATE, VOICE_SECONDS, encodeVoice, toWav, pack, unpack } from './voice.js';
import { PAGES, EXAMPLE_CUT, cardId } from './help.js';

const PREVIEW = !!window.PAPLOOED_PREVIEW;
const EMOJI = ['👏', '😂', '😮', '😢', '🔥', '🤔'];
const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};
const store = {
  get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } },
  del(k) { try { localStorage.removeItem(k); } catch { /* private mode */ } },
};

let net = null;
let S = null;              // latest state from the table
let arrange = [];          // my cards as groups
let arrangeKey = '';
const picked = new Set();  // selected cards
let freshCard = null;
let sheet = '';
let shownResult = 0;
let changing = 0; // the finished game after which the host went back to the player list
let seenChat = null;
const sendTo = new Set();  // who my messages go to; empty means everyone
let rec = null;            // the voice note being recorded
let unheard = [];          // voice notes from others not yet played, oldest first
const clips = new Map();   // message number -> sound ready to play
let playing = 0;           // the number of the note being played
let plays = 0;             // counts presses of play, to tell an old failure from a new one
let wanted = 0;            // a note asked for again, to be played when it arrives
let clipRoom = '';
let spots = [];            // where each card sits, for dropping
let drag = null;           // the card being dragged
let layout = null;         // size of the fan as last drawn
const cardEls = new Map();
const HOLD_MS = 500;       // press this long on a card to pick up its whole group
let pin = ['left', 'right'].includes(store.get('paplooed:pin')) ? store.get('paplooed:pin') : 'off';
let hinted = !!store.get('paplooed:hint2');

const suitMark = (s) => `${SUITS[s]}\uFE0E`;
// The suits are drawn, not typed: phone fonts made them small and thin, and a spade looked much like a club.
const SHAPES = [ // spade, heart, diamond, club, in the order of SUITS; each fills a 24 by 24 box
  'M12 .8C17.9 5.8 23 9.6 23 14.4C23 17.5 20.7 19.6 17.9 19.6C16 19.6 14.3 18.7 13.4 17.2C13.5 19.9 14.5 21.8 16.3 23.2H7.7C9.5 21.8 10.5 19.9 10.6 17.2C9.7 18.7 8 19.6 6.1 19.6C3.3 19.6 1 17.5 1 14.4C1 9.6 6.1 5.8 12 .8Z',
  'M12 22.4C5.4 17.4 1 13.2 1 8.3C1 4.7 3.7 2 7.1 2C9.2 2 11 3.1 12 5C13 3.1 14.8 2 16.9 2C20.3 2 23 4.7 23 8.3C23 13.2 18.6 17.4 12 22.4Z',
  'M12 .6C14.7 5 17.8 8.8 21.4 12C17.8 15.2 14.7 19 12 23.4C9.3 19 6.2 15.2 2.6 12C6.2 8.8 9.3 5 12 .6Z',
  // three round leaves, the join between them, and the stem
  'M6.8 6.4a5.2 5.2 0 1 0 10.4 0a5.2 5.2 0 1 0-10.4 0ZM1 14.4a5.2 5.2 0 1 0 10.4 0a5.2 5.2 0 1 0-10.4 0ZM12.6 14.4a5.2 5.2 0 1 0 10.4 0a5.2 5.2 0 1 0-10.4 0ZM8.8 12.6a3.2 3.2 0 1 0 6.4 0a3.2 3.2 0 1 0-6.4 0ZM10.8 13C10.8 18.4 9.8 21.4 7.7 23.2H16.3C14.2 21.4 13.2 18.4 13.2 13Z',
];
function pip(s, cls = '') {
  const draw = (tag, attrs) => {
    const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
    return node;
  };
  const icon = draw('svg', { viewBox: '0 0 24 24', class: `pip ${cls}`, role: 'img', 'aria-label': SUITS[s] });
  icon.append(draw('path', { d: SHAPES[s] }));
  return icon;
}
// a line of text that names cards, with each suit drawn
const withPips = (text) => text.split(/([♠♥♦♣])\uFE0E/).map((part) => (SUITS.includes(part) ? pip(SUITS.indexOf(part), 'inline') : part));
const short = (id) => RANKS[rankOf(id)] + suitMark(suitOf(id));
const isRed = (id) => suitOf(id) === 1 || suitOf(id) === 2;
const nameOf = (id) => (S && id === S.you ? 'You' : S?.names[id] || 'Player');
// rules.js calls these tiplu (the cut's own number), paplu (one up) and jhiplu (one down).
// Players see Paplu, Paplu Up and Paplu Down.
const ARROW = { paplu: '▲', jhiplu: '▼' }; // Paplu Up and Paplu Down
const MANY = ['', 'Aces', 'Twos', 'Threes', 'Fours', 'Fives', 'Sixes', 'Sevens', 'Eights', 'Nines', 'Tens', 'Jacks', 'Queens', 'Kings'];

function mini(id, cut) {
  const c = el('span', `mini${isRed(id) ? ' red' : ''}${cut !== undefined && isWild(id, cut) ? ' joker' : ''}`);
  c.append(el('span', '', RANKS[rankOf(id)]), pip(suitOf(id)));
  return c;
}

let toastTimer;
function toast(text, ms = 3500) {
  $('toast').textContent = text;
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').hidden = true; }, ms);
}

function screen(name) {
  for (const id of ['home', 'lobby', 'table']) $(id).hidden = id !== name;
  placeNotes();
}
// Pop-ups sit over the players' names, so the open card and whose turn it is stay in view.
function placeNotes() {
  const root = document.documentElement.style;
  if ($('table').hidden) root.removeProperty('--note-top');
  else root.setProperty('--note-top', `${Math.round($('opps').getBoundingClientRect().top)}px`);
}

/* ---------- sounds ---------- */
let soundOn = store.get('paplooed:sound') !== false;
let audio = null;
// Phones only let a page make sound after it has been touched, so the first tap switches it on.
function wake() {
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!soundOn || !Ctx) return;
  audio ||= new Ctx();
  if (audio.state !== 'running') audio.resume().catch(() => {});
}
for (const type of ['pointerdown', 'touchend', 'click', 'keydown']) addEventListener(type, wake, true);
// coming back to the game after using another app
document.addEventListener('visibilitychange', () => { if (!document.hidden && audio && audio.state !== 'running') audio.resume().catch(() => {}); });

// Notes as [pitch, when], made here so there are no sound files to load.
const CHIMES = {
  turn: { notes: [[587.33, 0], [880, 0.16]], length: 0.9, volume: 0.22 },  // two soft rising notes
  chat: { notes: [[1046.5, 0], [1318.5, 0.09]], length: 0.35, volume: 0.14 }, // a short, lighter pair
};
function play(name, after = 0) {
  if (!soundOn || rec || audio?.state !== 'running') return; // not into an open mic
  const { notes, length, volume } = CHIMES[name];
  for (const [pitch, at] of notes) {
    for (const [partial, share] of [[1, 1], [2, 0.25]]) { // a faint octave on top makes it ring like a bell
      const start = audio.currentTime + after + at, end = start + length / partial;
      const osc = audio.createOscillator(), gain = audio.createGain();
      osc.frequency.value = pitch * partial;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(volume * share, start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, end);
      osc.connect(gain).connect(audio.destination);
      osc.start(start);
      osc.stop(end + 0.02);
    }
  }
}

let rung = '';             // the turn already chimed for
function turnNews() {
  if (!myTurn()) return false;
  const key = `${S.room}:${S.gameNo}:${S.game.turnNo}`;
  if (key === rung) return false;
  rung = key;
  play('turn');
  return true;
}

/* ---------- connection ---------- */
function socketNet(onMessage) {
  let ws, hello = null, wait = 500, retry = 0, elsewhere = false;
  let opened = 0, heard = 0, pinged = 0, asked = 0; // asked: since when something sent has gone unanswered
  let uploading = 0; // when a voice note went out, until the table says it has it
  const queue = [];
  // which screen this is and which of its connections, so the table can ignore one already given up on
  const screenId = Math.random().toString(36).slice(2);
  let line = 0;
  const put = (m) => {
    if (m.t === 'voice') { ws.send(pack({ t: 'voice', to: m.to }, m.audio)); uploading = Date.now(); }
    else ws.send(JSON.stringify(m.t === 'join' ? { ...m, screen: screenId, line } : m));
    asked ||= Date.now();
  };
  const open = () => {
    clearTimeout(retry);
    opened = Date.now();
    asked = 0;
    uploading = 0;
    line++;
    ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}`);
    ws.binaryType = 'arraybuffer';
    ws.onopen = () => {
      wait = 500;
      heard = Date.now();
      $('net').hidden = true;
      if (hello) put(hello);
      for (const m of queue.splice(0)) put(m);
    };
    ws.onmessage = (e) => {
      heard = Date.now();
      asked = 0;
      const m = typeof e.data === 'string' ? JSON.parse(e.data) : unpack(e.data);
      if (m?.t === 'sent' || (m?.t === 'error' && m.voice)) uploading = 0;
      if (m && m.t !== 'pong') onMessage(m);
    };
    ws.onclose = (e) => {
      if (e.code === 4000) { elsewhere = true; toast('Your seat was opened on another screen.', 8000); return; }
      $('net').hidden = !hello;
      retry = setTimeout(open, wait);
      wait = Math.min(wait * 2, 5000);
    };
  };
  // A phone that sleeps or changes network can leave a connection looking open while nothing gets
  // through, which freezes the screen. If something sent gets no answer, start a new connection.
  const restart = () => {
    if (uploading) toast('Your voice note may not have gone. Check Chat.', 6000);
    ws.onopen = ws.onmessage = ws.onclose = null;
    ws.close();
    $('net').hidden = !hello;
    open();
  };
  const ping = () => { pinged = Date.now(); put({ t: 'ping' }); };
  setInterval(() => {
    if (document.hidden || elsewhere) return;
    const now = Date.now();
    if (ws.readyState === 0 && now - opened > 20000) restart();
    else if (ws.readyState !== 1) return;
    // a voice note can take a while to go up on a slow network, so wait longer for that
    else if (asked && now - asked > (now - uploading < 30000 ? 30000 : 7000)) restart();
    else if ((hello || asked) && now - Math.max(heard, pinged) > 4000) ping();
  }, 1000);
  // back from another app, or back online: find out within 3 seconds whether the line still works
  const probe = () => {
    if (document.hidden || elsewhere || !hello || ws.readyState !== 1) return;
    ping();
    asked = Date.now() - 4000;
  };
  addEventListener('online', probe);
  addEventListener('pageshow', probe);
  document.addEventListener('visibilitychange', probe);
  open();
  return {
    send(m) { if (ws.readyState === 1) put(m); else queue.push(m); },
    rejoinWith(m) { hello = m; },
  };
}

function onMessage(m) {
  idle(); // the table has answered
  if (m.t === 'joined') {
    if (clipRoom !== m.room) { clipRoom = m.room; forgetVoice(); }
    const name = $('name').value.trim() || store.get('paplooed:name') || 'Player';
    store.set('paplooed:session', { room: m.room, token: m.token, name });
    net.rejoinWith({ t: 'join', room: m.room, token: m.token, name });
    history.replaceState(null, '', `?room=${m.room}`);
  } else if (m.t === 'state') {
    S = m;
    update();
  } else if (m.t === 'error') {
    toast(m.msg);
  } else if (m.t === 'clip') {
    gotClip(m);
  } else if (m.t === 'sent') {
    toast('Voice note sent.', 2000);
  } else if (m.t === 'notable') {
    store.del('paplooed:session');
    net.rejoinWith(null);
    forgetVoice();
    screen('home');
    toast(m.msg);
  }
}

/* ---------- my arrangement ---------- */
// Finished pure sequences first, each as its own group, then what is left by suit, jokers last.
function sorted(hand, cut) {
  const [pure, rest] = pullPure(hand, cut);
  const groups = [0, 1, 3, 2].map((s) => rest.filter((c) => suitOf(c) === s && !isWild(c, cut)).sort((a, b) => rankOf(a) - rankOf(b)));
  groups.push(rest.filter((c) => isWild(c, cut)));
  return [...pure, ...groups.filter((g) => g.length)];
}

const saveArrange = () => store.set('paplooed:cards', { key: arrangeKey, groups: arrange });

// "Keep pure": finished pure sequences stay at the start (left) or the end (right) of the hand.
function applyPin() {
  if (pin === 'off') return;
  const { cut } = S.game;
  const pure = [], other = [];
  for (const group of arrange) {
    const kind = classify(group, cut);
    if (isPure(kind)) pure.push(group);
    else if (kind === 'none') { // one finished inside a loose block comes out of it
      const [found, rest] = pullPure(group, cut);
      pure.push(...found);
      if (rest.length) other.push(found.length ? rest : group);
    } else other.push(group);
  }
  arrange = pin === 'left' ? [...pure, ...other] : [...other, ...pure];
}
// every change to the arrangement ends here
function settle() { applyPin(); saveArrange(); }

function drawPin() {
  $('pin').textContent = `Keep pure: ${pin}`;
  $('pin').setAttribute('aria-pressed', pin !== 'off');
}

function reconcile() {
  const g = S.game;
  const key = `${S.room}:${S.gameNo}`;
  if (!g.hand || !g.hand.length) { arrange = []; picked.clear(); return; }
  if (key !== arrangeKey) {
    arrangeKey = key;
    picked.clear();
    freshCard = null;
    const saved = store.get('paplooed:cards');
    // a saved arrangement is only reused if it is for these cards
    const same = saved?.key === key && saved.groups.flat().filter((c) => !g.hand.includes(c)).length <= 2;
    arrange = (PREVIEW && net.groups) || (same ? saved.groups : null) || sorted(g.hand, g.cut);
  }
  const mine = new Set(g.hand);
  arrange = arrange.map((x) => x.filter((c) => mine.has(c))).filter((x) => x.length);
  for (const c of [...picked]) if (!mine.has(c)) picked.delete(c);
  const have = new Set(arrange.flat());
  const added = g.hand.filter((c) => !have.has(c));
  if (added.length) arrange.push(added);
  freshCard = g.drawn;
  settle();
}

/* ---------- drawing the table ---------- */
function update() {
  const g = S.game;
  const chat = chatNews();
  if (!g || (g.over && changing === S.gameNo)) { if (chat) play('chat'); screen('lobby'); drawLobby(); return; }
  screen('table');
  reconcile();
  drawTable();
  const turn = turnNews();
  if (chat) play('chat', turn ? 1 : 0); // after the turn chime, not on top of it
  if (turn && sheet === 'help') toast('It’s your turn.'); // the guide covers the table
  if (!hinted && arrange.some((x) => x.length > 1)) {
    hinted = true;
    store.set('paplooed:hint2', true);
    toast('Tip: hold a card to move its group.', 6000);
  }
  if (g.over && shownResult !== S.gameNo && !rec) { shownResult = S.gameNo; showResults(); }
  else if (!g.over && sheet === 'results') closeSheet();
  else if (sheet === 'results') showResults();
  else if (sheet === 'grid') showGrid();
  else if (sheet === 'chat') { fillTo(); fillLog(); }
  else if (sheet === 'declare' && (g.turn !== S.you || !g.hasDrawn)) closeSheet();
}

const canStart = () => S.hostId === S.you || !S.players.find((p) => p.id === S.hostId)?.online;

function drawLobby() {
  $('code').textContent = S.room;
  const host = S.hostId === S.you;
  $('people').replaceChildren(...S.players.map((p) => {
    const li = el('li', p.online ? '' : 'off');
    const tags = [p.id === S.you && 'you', p.id === S.hostId && 'host', p.bot && 'computer', !p.online && 'offline'].filter(Boolean);
    li.append(el('b', '', p.name), el('small', '', tags.join(', ')));
    if ((p.bot || !p.online) && host) {
      const remove = button('Remove', () => net.send({ t: 'remove', id: p.id }), 'btn small');
      remove.setAttribute('aria-label', `Remove ${p.name}`);
      li.append(remove);
    }
    return li;
  }));
  const ready = S.players.filter((p) => p.online).length;
  $('addbot').hidden = !host;
  $('addbot').disabled = S.players.length >= MAX_PLAYERS;
  $('deal').hidden = !canStart();
  $('deal').disabled = ready < 2;
  $('lobbynote').textContent = ready < 2 ? `Send friends the link${host ? ', or add a computer player' : ''}.`
    : canStart() ? `${ready} players ready.` : `Waiting for ${nameOf(S.hostId)} to deal.`;
}

// nobody else at the table is a person
const alone = () => S.players.every((p) => p.id === S.you || p.bot);

const myTurn = () => !!S?.game && !S.game.over && S.game.turn === S.you && !S.game.out[S.you];

function drawValues() {
  const { cut } = S.game;
  const r = rankOf(cut), s = suitOf(cut);
  const make = (rank) => s * 13 + rank - 1;
  const item = (label, id) => {
    const v = el('span', 'val');
    v.append(mini(id, cut), el('span', '', label));
    return v;
  };
  const jokers = el('span', 'val joke');
  jokers.append(el('b', '', `★ ${RANKS[r]}`), el('span', '', `All ${MANY[r]}`));
  jokers.title = 'Jokers';
  // low to high, so that Paplu (the cut card's number, in its suit) sits between the other two
  $('values').replaceChildren(item('Paplu Down', make(((r + 11) % 13) + 1)), item('Paplu', make(r)), item('Paplu Up', make((r % 13) + 1)), jokers);
}

function lastMove() {
  const last = S.game.log[S.game.log.length - 1];
  if (!last) return '';
  const who = nameOf(last.p);
  if (last.act === 'took') return `${who} took ${short(last.card)}`;
  if (last.act === 'drew') return `${who} drew from the deck`;
  if (last.act === 'threw') return `${who} threw ${short(last.card)}`;
  if (last.act === 'wrong') return `${who} declared wrongly and ${who === 'You' ? 'are' : 'is'} out`;
  if (last.act === 'dropped') return `${who} went offline and ${who === 'You' ? 'were' : 'was'} dropped`;
  return `${who} declared`;
}

function drawTable() {
  const g = S.game;
  drawValues();
  $('endbtn').hidden = !!g.over || S.hostId !== S.you;

  // Play goes anticlockwise, so whoever plays after me sits on the right.
  const at = g.seats.indexOf(S.you);
  const others = at < 0 ? g.seats : [...g.seats.slice(at + 1), ...g.seats.slice(0, at)];
  $('opps').classList.toggle('crowded', others.length >= 4);
  $('opps').replaceChildren(...[...others].reverse().map((id) => {
    const p = S.players.find((x) => x.id === id);
    const box = el('div', `opp${g.turn === id && !g.over ? ' turn' : ''}${p?.online ? '' : ' off'}${g.out[id] ? ' out' : ''}`);
    box.append(el('b', '', nameOf(id)), el('span', '', g.out[id] ? 'out' : `${g.counts[id]} cards`));
    return box;
  }));

  const can = myTurn() && !g.hasDrawn;
  const back = el('span', 'card back');
  back.append(el('em', '', String(g.stockCount)));
  $('stock').replaceChildren(back, el('span', '', 'Deck'));
  $('stock').className = `pile${can ? ' can' : ''}`;
  $('stock').disabled = !can;

  const top = g.openTop === null ? el('span', 'empty') : cardFace(g.openTop, g.cut, el('span'));
  const thrown = g.lastThrow && g.lastThrow.card === g.openTop ? `${nameOf(g.lastThrow.by)} threw` : 'Open card';
  $('open').replaceChildren(top, el('span', '', thrown));
  $('open').className = `pile${can && g.openTop !== null ? ' can' : ''}`;
  $('open').disabled = !can || g.openTop === null;

  let line;
  if (g.over) line = g.over.winner ? `${nameOf(g.over.winner)} won this game` : 'Game ended, not scored';
  else if (!g.seats.includes(S.you)) line = 'You join from the next game';
  else if (g.out[S.you]) line = 'You are out of this game';
  else if (myTurn()) line = g.hasDrawn ? 'Throw a card, or declare' : 'Your turn: take a card';
  else line = `${nameOf(g.turn)}’s turn`;
  const move = el('small');
  move.append(...withPips(lastMove()));
  $('status').replaceChildren(document.createTextNode(line), move);
  $('status').classList.toggle('mine', myTurn());
  if (g.over) {
    const b = el('button', 'btn gold', 'See results');
    b.onclick = showResults;
    $('status').append(b);
  }
  placeNotes();
  drawHand();
}

function cardFace(id, cut, node) {
  const kind = valueKind(id, cut);
  const wild = isWild(id, cut); // every value card is a joker too
  node.className = `card${isRed(id) ? ' red' : ''}${kind ? ' value' : ''}${wild ? ' wild' : ''}`;
  node.append(el('span', 'r', RANKS[rankOf(id)]), pip(suitOf(id), 's'));
  if (wild) {
    const tag = el('span', 'k');
    const star = el('i', '', '★');
    if (ARROW[kind]) star.prepend(el('small', '', ARROW[kind])); // first, so it shows even in a tight fan
    tag.append(star);
    if (kind) tag.append(el('span', '', 'Pap'));
    node.append(tag);
  }
  return node;
}

function drawTally() {
  const g = S.game;
  const playing = arrange.length > 0;
  for (const id of ['pin', 'group', 'sort', 'throw', 'declare']) $(id).hidden = !playing;
  if (!playing) { $('tally').textContent = ''; return; }
  const kinds = arrange.map((x) => classify(x, g.cut));
  const pure = pureCount(arrange, g.cut);
  const loose = arrange.reduce((n, x, i) => n + (kinds[i] === 'none' ? x.length : 0), 0);
  const pairs = identicalPairs(g.hand);
  const dot = (kind) => el('i', kind);
  const item = (...parts) => { const span = el('span'); span.append(...parts); return span; }; // a key never parts from its label
  $('tally').replaceChildren(item(dot('pure'), `Pure ${pure}${pure >= 3 ? ' ✓' : ' of 3'}`), ' ',
    item(dot('run'), `Run/set ${kinds.filter((k) => k === 'run' || k === 'set').length}`), ' ',
    item(dot('loose'), `Loose ${loose}`), ...(pairs >= 5 ? [' ', item(`Pairs ${pairs} of 8`)] : []));
  $('group').disabled = picked.size === 0;
  const act = myTurn() && g.hasDrawn && picked.size === 1;
  $('throw').disabled = !act;
  $('declare').disabled = !act;
}

// The hand is a fan of arcs, one above another. A phone gets two or three arcs, whichever lets
// the rank be printed biggest, so a taller screen gets bigger cards.
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
const WIDEST = 88;   // the largest a card gets, in px
const GAP = 1.35;    // space between two groups, counted in card steps

function fanShape(W, H) {
  let best = null;
  for (let rows = 1; rows <= 3; rows++) {
    const steps = Math.ceil((HAND + 1) / rows) - 1 + (GAP - 1) * 2; // the fullest row, with two group gaps
    for (let cw = WIDEST; cw >= 34; cw -= 2) {
      for (const tall of [1.6, 1.52, 1.46, 1.4]) {   // taller cards and airier rows where there is height to spare
        for (const loose of [1.22, 1.14, 1.06, 1]) {
          const ch = Math.round(cw * tall);
          const rowGap = Math.round(ch * loose);
          for (let theta = 0.66; theta > 0.11; theta -= 0.03) {
            const cos = Math.cos(theta), sin = Math.sin(theta);
            const R = (W / 2 - 4 - (cw * cos + ch * sin) / 2) / sin;
            const need = 10 + ch / 2 + R * (1 - cos) + (rows - 1) * rowGap + (cw * sin + ch * cos) / 2 + 2;
            if (R <= 0 || need > H) continue;
            // readable size: the whole card, or only as much as the next card leaves showing
            const score = Math.min(cw, (2 * theta * R) / steps / 0.56) + Math.min(theta, 0.45) * 90 + theta * 8 + (tall - 1.4) * 30 + (loose - 1) * 25 - rows;
            if (!best || score > best.score) best = { rows, cw, ch, rowGap, theta, R, need, score };
          }
        }
      }
    }
  }
  return best || { rows: 2, cw: 34, ch: 48, rowGap: 45, theta: 0.16, R: (W / 2 - 21) / Math.sin(0.16), need: H };
}

// Shares the cards among the arcs, breaking between groups when one is close.
function splitRows(items, rows) {
  const most = Math.ceil((HAND + 1) / rows);
  const out = [];
  let start = 0;
  for (let r = 0; r < rows - 1; r++) {
    const target = start + Math.ceil((items.length - start) / (rows - r));
    const fits = (i) => items[i]?.gap && i - start <= most && items.length - i <= most * (rows - r - 1);
    const at = [0, -1, 1].map((d) => target + d).find(fits) ?? target;
    out.push(items.slice(start, at));
    start = at;
  }
  out.push(items.slice(start));
  return out;
}

function drawHand() {
  const area = $('hand');
  const g = S.game;
  drawTally();
  const items = [];
  arrange.forEach((group, gi) => {
    const kind = classify(group, g.cut);
    group.forEach((id, i) => items.push({ id, kind, gap: i === 0 && gi > 0 }));
  });
  for (const [id, node] of cardEls) if (!items.some((x) => x.id === id && node.dataset.cut === String(g.cut))) { node.remove(); cardEls.delete(id); }
  if (!items.length) { spots = []; $('caret')?.remove(); return; }

  const W = area.clientWidth, H = area.clientHeight;
  const { rows, cw, ch, rowGap, theta, R, need } = fanShape(W, H);
  area.style.setProperty('--cw', `${cw}px`);
  area.style.setProperty('--ch', `${ch}px`);
  layout = { W, cw, ch, R };
  const top = Math.max(0, (H - need) / 2) + 10 + ch / 2; // where the middle card of the first arc sits

  spots = [];
  let z = 0;
  splitRows(items, rows).forEach((row, r) => {
    let u = 0;
    const units = row.map((it, i) => { if (i) u += it.gap ? GAP : 1; return u; });
    const step = u ? Math.min((2 * theta) / u, (cw * 0.88) / R) : 0;
    const hub = top + r * rowGap + R; // height of the centre of this arc's circle
    row.forEach((it, i) => {
      const phi = step * (units[i] - u / 2);
      let node = cardEls.get(it.id);
      if (!node) {
        node = cardFace(it.id, g.cut, el('button'));
        node.append(el('span', 'stripe'));
        node.type = 'button';
        node.dataset.id = it.id;
        node.dataset.cut = g.cut;
        cardEls.set(it.id, node);
        area.append(node);
      }
      node.dataset.kind = it.kind;
      node.classList.toggle('sel', picked.has(it.id));
      node.classList.toggle('new', it.id === freshCard);
      node.setAttribute('aria-pressed', picked.has(it.id));
      node.setAttribute('aria-label', short(it.id));
      spots.push({ id: it.id, row: r, phi, hub, z: ++z, cx: W / 2 + R * Math.sin(phi), cy: hub - R * Math.cos(phi) });
    });
  });
  place();
}

// Where the held card, or whole set, would go if let go now. The preview and the drop both use this.
function aim(ids, px, py) {
  const rest = arrange.map((x) => x.filter((c) => !ids.includes(c))).filter((x) => x.length);
  let near = null;
  for (const s of spots) {
    if (ids.includes(s.id)) continue;
    const d = Math.hypot(s.cx - px, s.cy - py);
    if (!near || d < near.d) near = { ...s, d };
  }
  if (!near) return { groups: [[...ids]], near: null };
  // well away from the others: it starts a group of its own
  if (near.d > layout.cw * 1.35) return { groups: px < near.cx ? [[...ids], ...rest] : [...rest, [...ids]], near: null };
  let gi = rest.findIndex((x) => x.includes(near.id));
  let at = rest[gi].indexOf(near.id) + (px > near.cx ? 1 : 0);
  const groups = rest.map((x) => [...x]);
  const alone = (n) => { groups.splice(n, 0, [...ids]); return { groups, near }; };
  const front = at * 2 <= rest[gi].length; // nearer the start of that group than its end
  // a whole set goes between groups, never inside one
  if (ids.length > 1) return alone(front ? gi : gi + 1);
  const [id] = ids;
  const kind = (x) => classify(x, S.game.cut);
  const completes = (x) => !!x && kind([...x, id]) !== 'none';
  if (!completes(rest[gi])) {
    // Between two groups it is unclear which one was meant, so take the one this card completes.
    if (at === 0 && completes(rest[gi - 1])) { gi -= 1; at = rest[gi].length; }
    else if (at === rest[gi].length && completes(rest[gi + 1])) { gi += 1; at = 0; }
    else if (kind(rest[gi]) !== 'none') {
      // A finished group is left whole: the card goes beside it, into an unfinished neighbour or on its own.
      const next = front ? gi - 1 : gi + 1;
      if (!rest[next] || kind(rest[next]) !== 'none') return alone(front ? gi : gi + 1);
      gi = next;
      at = front ? rest[gi].length : 0;
    }
  }
  groups[gi].splice(at, 0, id);
  return { groups, near };
}

// How the cards around the landing place grow and part: [steps away, size, sideways, outwards]
const SWELL = [[-1, 1.3, -0.5, 0.1], [1, 1.3, 0.5, 0.1], [-2, 1.12, -0.24, 0.04], [2, 1.12, 0.24, 0.04]];

// Puts each card at its resting place, except that while one is being moved the cards on
// either side of where it would land grow and make room.
function place() {
  if (!layout) return;
  const { W, cw, ch, R } = layout;
  const held = drag?.moved ? drag.ids : [];
  const aimed = held.length && !drag.throwing ? aim(held, drag.px, drag.py) : null;
  const order = aimed?.near ? aimed.groups.flat() : [];
  const from = order.indexOf(held[0]), to = from + held.length - 1;
  const swell = new Map();
  if (from >= 0) {
    for (const [d, scale, side, out] of SWELL) {
      const id = order[(d < 0 ? from : to) + d];
      if (id !== undefined) swell.set(id, { scale, side, out });
    }
  }

  for (const s of spots) {
    const node = cardEls.get(s.id);
    if (!node) continue;
    const { scale = 1, side = 0, out = 0 } = swell.get(s.id) || {};
    const phi = s.phi + (side * cw) / R;
    const radius = R + out * ch + (picked.has(s.id) ? 14 : 0);
    const half = (scale * (cw * Math.cos(phi) + ch * Math.abs(Math.sin(phi)))) / 2; // the card is tilted
    const cx = clamp(W / 2 + radius * Math.sin(phi), half + 1, W - half - 1);
    const cy = s.hub - radius * Math.cos(phi);
    node.classList.toggle('near', scale > 1.2);
    // a card under the finger stays there, even if news from the table redraws the hand
    if (held.includes(s.id)) continue;
    node.style.zIndex = scale > 1 ? 100 + Math.round(scale * 10) : s.z;
    node.style.transform = `translate(${cx - cw / 2}px,${cy - ch / 2}px) rotate(${phi}rad) scale(${scale})`;
  }

  // a gold marker in the gap
  let caret = $('caret');
  if (from < 0) { caret?.remove(); return; }
  if (!caret) { caret = el('div'); caret.id = 'caret'; $('hand').append(caret); }
  const left = spots.find((s) => s.id === order[from - 1]), right = spots.find((s) => s.id === order[to + 1]);
  const half = (0.45 * cw) / R;
  let phi, hub;
  if (left && right && left.row === right.row) { phi = (left.phi + right.phi) / 2; hub = left.hub; }
  else if (right && (!left || right.row === aimed.near.row)) { phi = right.phi - half; hub = right.hub; }
  else { const by = left || aimed.near; phi = by.phi + half; hub = by.hub; }
  const r = R + 0.1 * ch;
  caret.style.height = `${ch * 1.2}px`;
  caret.style.transform = `translate(${W / 2 + r * Math.sin(phi) - 3}px,${hub - r * Math.cos(phi) - ch * 0.6}px) rotate(${phi}rad)`;
}

/* ---------- touching the cards ---------- */
const inside = (e, node) => {
  const b = node.getBoundingClientRect();
  return e.clientX >= b.left && e.clientX <= b.right && e.clientY >= b.top && e.clientY <= b.bottom;
};
const canThrow = () => myTurn() && S.game.hasDrawn;
// the finger's place in the hand area, aimed a little above the touch point
const fingerAt = (e) => {
  const box = $('hand').getBoundingClientRect();
  return { x: e.clientX - box.left, y: e.clientY - box.top, aimY: e.clientY - box.top - layout.ch * 0.15 };
};

// puts what is being held just above the finger and shows where it would land
function follow(e) {
  const { W, cw, ch } = layout;
  const f = fingerAt(e);
  drag.px = f.x;
  drag.py = f.aimY;
  const n = drag.ids.length;
  drag.throwing = n === 1 && canThrow() && inside(e, $('open'));
  const size = n === 1 ? 1.22 : 1.05;
  const step = n === 1 ? 0 : Math.min(cw * 0.5, (W - cw * size - 8) / (n - 1)); // a set stays readable, side by side
  const reach = (step * (n - 1) + cw * size) / 2 + 1;
  const mid = clamp(f.x, reach, Math.max(reach, W - reach));
  drag.ids.forEach((id, i) => {
    const node = cardEls.get(id);
    if (!node) return;
    node.classList.add('dragging');
    node.style.zIndex = 200 + i;
    node.style.transform = `translate(${mid + (i - (n - 1) / 2) * step - cw / 2}px,${f.y - ch * 1.6}px) scale(${size})`;
  });
  $('open').classList.toggle('over', drag.throwing);
  place();
}
function letGo() {
  clearTimeout(drag.hold);
  for (const id of drag.ids) cardEls.get(id)?.classList.remove('dragging');
  drag = null;
  $('open').classList.remove('over');
}

$('hand').addEventListener('pointerdown', (e) => {
  const node = e.target.closest('.card');
  if (!node || drag) return;
  e.preventDefault();
  node.setPointerCapture(e.pointerId);
  const id = Number(node.dataset.id);
  drag = { id, ids: [id], x: e.clientX, y: e.clientY, last: e, moved: false, pointer: e.pointerId };
  // holding still on a card picks up its whole group
  const set = arrange.find((x) => x.includes(id));
  if (set && set.length > 1) {
    drag.hold = setTimeout(() => {
      if (!drag) return;
      drag.ids = [...set];
      drag.moved = true;
      navigator.vibrate?.(20);
      follow(drag.last);
    }, HOLD_MS);
  }
});
$('hand').addEventListener('pointermove', (e) => {
  if (!drag || e.pointerId !== drag.pointer) return;
  drag.last = e;
  if (!drag.moved) {
    if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 9) return;
    clearTimeout(drag.hold); // moved before the hold was up: just this card
    drag.moved = true;
  }
  follow(e);
});
function drop(e) {
  if (!drag || e.pointerId !== drag.pointer) return;
  const { id, ids, moved } = drag;
  const still = Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 9;
  letGo();
  // a set that was lifted and put straight back stays where it was
  if ((ids.length > 1 && still) || !ids.every((c) => cardEls.has(c) && S.game?.hand?.includes(c))) { drawHand(); return; }
  if (!moved) {
    if (picked.has(id)) picked.delete(id); else picked.add(id);
    drawHand();
    return;
  }
  if (ids.length === 1 && canThrow() && inside(e, $('open'))) { throwCard(id); drawHand(); return; }
  const f = fingerAt(e);
  arrange = aim(ids, f.x, f.aimY).groups;
  const asDropped = JSON.stringify(arrange);
  settle();
  if (ids.length > 1 && JSON.stringify(arrange) !== asDropped) toast(`Pure sequences stay on the ${pin} while “Keep pure” is on.`);
  drawHand();
}
$('hand').addEventListener('pointerup', drop);
$('hand').addEventListener('pointercancel', () => { if (drag) { letGo(); drawHand(); } });
$('hand').addEventListener('contextmenu', (e) => e.preventDefault()); // a long press must not open a menu
$('hand').addEventListener('keydown', (e) => {
  const node = e.target.closest('.card');
  if (!node || (e.key !== 'Enter' && e.key !== ' ')) return;
  e.preventDefault();
  const id = Number(node.dataset.id);
  if (picked.has(id)) picked.delete(id); else picked.add(id);
  drawHand();
});

function throwCard(id) {
  picked.delete(id);
  net.send({ t: 'discard', card: id });
}

$('group').onclick = () => {
  const chosen = arrange.flat().filter((c) => picked.has(c));
  if (!chosen.length) return;
  const where = arrange.findIndex((x) => x.includes(chosen[0]));
  arrange = arrange.map((x) => x.filter((c) => !picked.has(c)));
  arrange.splice(where, 0, chosen);
  arrange = arrange.filter((x) => x.length);
  picked.clear();
  settle();
  drawHand();
  // say how to move it, the first few times
  const told = store.get('paplooed:grouped') || 0;
  if (chosen.length > 1 && told < 3) {
    store.set('paplooed:grouped', told + 1);
    toast('To move this group, press and hold one of its cards.');
  }
};
$('sort').onclick = () => { arrange = sorted(S.game.hand, S.game.cut); picked.clear(); settle(); drawHand(); };
$('pin').onclick = () => {
  pin = pin === 'off' ? 'left' : pin === 'left' ? 'right' : 'off';
  store.set('paplooed:pin', pin);
  drawPin();
  toast(pin === 'left' ? 'Pure sequences now stay at the start of your hand, on the left.'
    : pin === 'right' ? 'Pure sequences now stay at the end of your hand, on the right.' : 'Pure sequences stay where you put them.');
  settle();
  drawHand();
};
drawPin();
$('throw').onclick = () => { const [id] = picked; if (id !== undefined && canThrow()) throwCard(id); };
$('stock').onclick = () => net.send({ t: 'draw', from: 'stock' });
$('open').onclick = () => net.send({ t: 'draw', from: 'open' });

/* ---------- sheets ---------- */
let opener = null; // what to go back to when the sheet closes
function openSheet(kind, ...parts) {
  if (drag) { letGo(); drawHand(); } // the card being moved goes back, as the hand is about to be covered
  if (kind !== 'chat') dropRec();
  const redraw = sheet === kind; // the same sheet drawn again leaves the focus alone
  if (!sheet) opener = document.activeElement;
  sheet = kind;
  document.body.classList.add('sheet-open');
  document.body.classList.toggle('chatting', kind === 'chat'); // the chat lists the voice notes itself
  $('panel').replaceChildren(...parts);
  const title = $('panel').querySelector('h2');
  if (title) title.id = 'paneltitle';
  $('sheet').hidden = false;
  $('app').inert = true; // nothing behind the sheet can be reached
  if (!redraw) $('panel').focus({ preventScroll: true });
}
function closeSheet() {
  dropRec();
  sheet = '';
  $('sheet').hidden = true;
  $('app').inert = false;
  document.body.classList.remove('chatting', 'sheet-open');
  if (opener?.isConnected) opener.focus({ preventScroll: true });
  opener = null;
}
addEventListener('keydown', (e) => { if (e.key === 'Escape' && sheet && !rec) closeSheet(); });
const foot = (...buttons) => { const f = el('div', 'foot'); f.append(...buttons); return f; };
const button = (text, fn, cls = 'btn') => { const b = el('button', cls, text); b.type = 'button'; b.onclick = fn; return b; };
// a stray tap beside the sheet must not throw away a recording
$('sheet').addEventListener('click', (e) => { if (e.target === $('sheet') && !rec) closeSheet(); });

$('declare').onclick = () => {
  if (picked.size !== 1 || !canThrow()) return;
  const [finish] = picked;
  const groups = arrange.map((x) => x.filter((c) => c !== finish)).filter((x) => x.length);
  const kinds = groups.map((x) => classify(x, S.game.cut));
  const pure = pureCount(groups, S.game.cut);
  const loose = groups.reduce((n, x, i) => n + (kinds[i] === 'none' ? x.length : 0), 0);
  const rest = S.game.hand.filter((c) => c !== finish);
  const pairs = identicalPairs(rest);
  const wins = checkWin(rest, groups, S.game.cut).ok || !!winningGroups(rest, S.game.cut);
  const summary = pairs >= 8 ? `You hold ${pairs} identical pairs.`
    : wins ? 'Your cards make a winning hand.' : `Your groups: ${pure} pure, ${loose} cards not in a valid group.`;
  const declareNow = () => {
    closeSheet();
    picked.clear();
    net.send({ t: 'declare', finish, groups });
  };
  const ask = el('h2');
  ask.append(...withPips(`Throw ${short(finish)} and declare?`));
  openSheet('declare',
    ask,
    el('p', '', summary),
    ...(wins ? [] : [el('p', '', `A wrong declaration costs you ${WRONG_PENALTY} points to each other player, and you sit out the rest of the game.`)]),
    // the gold button is the choice that fits the cards
    foot(button('Not yet', closeSheet, wins ? 'btn' : 'btn gold'),
      button(wins ? 'Declare' : 'Declare anyway', declareNow, wins ? 'btn gold' : 'btn danger')));
};

function ledgerTable() {
  const ids = [...new Set([...S.players.map((p) => p.id), ...Object.keys(S.ledger)])];
  const table = el('table');
  const head = el('tr');
  // long names are cut short so that the grid stays narrow
  const name = (id) => { const th = el('th'); th.title = nameOf(id); th.append(el('span', 'nm', nameOf(id))); return th; };
  head.append(el('th', '', 'Gives ↓  to →'), ...ids.map(name));
  table.append(head);
  for (const from of ids) {
    const row = el('tr');
    row.append(name(from));
    for (const to of ids) {
      const n = from === to ? null : S.ledger[from]?.[to] || 0;
      row.append(el('td', n > 0 ? 'owe' : '', n === null ? '–' : n > 0 ? String(n) : ''));
    }
    table.append(row);
  }
  const total = el('tr', 'total');
  total.append(el('th', '', 'Total'), ...ids.map((id) => {
    const n = netScore(S.ledger, id);
    return el('th', n > 0 ? 'up' : n < 0 ? 'down' : '', n > 0 ? `+${n}` : String(n));
  }));
  table.append(total);
  const wrap = el('div', 'scroll');
  wrap.append(table);
  const box = el('div');
  box.append(wrap);
  return box;
}

function showGrid() {
  const buttons = [button('Close', closeSheet, 'btn gold')];
  if (!PREVIEW) buttons.unshift(button('Leave table', askLeave, 'btn aside'));
  openSheet('grid', el('h2', '', 'Points'), el('p', '', 'Updated when a game is won. Read across: the points each player gives.'), ledgerTable(), foot(...buttons));
}
$('gridbtn').onclick = showGrid;

$('endbtn').onclick = () => openSheet('end',
  el('h2', '', 'End this game?'),
  el('p', '', 'Nothing from it is scored, not even penalties. Earlier games stay on the points grid.'),
  foot(button('Keep playing', closeSheet, 'btn gold'), button('End game', () => { closeSheet(); net.send({ t: 'end' }); }, 'btn danger')));

function leaveTable() {
  net.send({ t: 'leave' });
  net.rejoinWith(null);
  store.del('paplooed:session');
  setTimeout(() => location.replace(location.pathname), 200);
}
function askLeave() {
  openSheet('leave', el('h2', '', 'Leave this table?'),
    el('p', '', S.game && !S.game.over
      ? alone() ? `The game waits for you. To come back, join with table code ${S.room}.`
        : `The app plays your turns for 2.5 minutes, then drops you and you give the winner ${DROP_PENALTY} points.`
      : 'You can join again with the table code.'),
    foot(button('Stay', closeSheet, 'btn gold'), button('Leave', leaveTable, 'btn danger')));
}
$('leave').onclick = () => (PREVIEW ? null : leaveTable());

function showResults() {
  const g = S.game;
  const r = g.over;
  if (!r) return;
  $('toast').hidden = true;
  const parts = r.by === 'ended'
    ? [el('h2', '', 'Game ended'), el('p', '', `${nameOf(r.endedBy)} ended this game, so nothing from it is scored.`)]
    : scoredParts(g, r);
  parts.push(el('h3', '', 'Points grid, all games'), ledgerTable());
  const next = canStart()
    ? button('Deal next game', () => { closeSheet(); net.send({ t: 'start' }); }, 'btn gold')
    : el('span', '', `Waiting for ${nameOf(S.hostId)} to deal`);
  const buttons = [button('See table', closeSheet), next];
  // between games the host can add or remove computer players
  if (S.hostId === S.you && !PREVIEW) buttons.splice(1, 0, button('Change players', () => { changing = S.gameNo; closeSheet(); update(); }));
  parts.push(foot(...buttons));
  const keep = sheet === 'results' ? $('panel').scrollTop : 0;
  openSheet('results', ...parts);
  $('panel').scrollTop = keep;
}

// who won, what everyone held and who pays whom
function scoredParts(g, r) {
  const how = r.by === 'pairs' ? '8 identical pairs' : r.by === 'last' ? 'last player standing' : 'sequences';
  const parts = [el('h2', '', r.winner === S.you ? 'You win!' : `${nameOf(r.winner)} wins`), el('p', '', `Won by ${how}.`)];
  for (const id of g.seats) {
    const who = el('div', id === r.winner ? 'who won' : 'who');
    const head = el('div', 'head');
    const p = r.players[id];
    const name = el('b', '', nameOf(id));
    if (id === r.winner) name.append(el('span', 'tag', 'Winner'));
    head.append(name,
      el('span', '', p ? `Card points ${p.cards ? `${p.cards} → ${cardScore(p.cards)}` : 0}, value ${p.value.points}` : g.out[id] === 'wrong' ? 'Wrong declaration' : 'Dropped, offline'));
    who.append(head);
    if (p) {
      const fan = el('div', 'fan');
      for (const group of p.groups) { const s = el('span'); s.append(...group.map((c) => mini(c, g.cut))); fan.append(s); }
      if (p.loose.length) { const s = el('span', 'loose'); s.append(...p.loose.map((c) => mini(c, g.cut))); fan.append(el('em', '', 'loose:'), s); }
      who.append(fan);
    }
    parts.push(who);
  }
  const pairs = new Map();
  for (const t of r.transfers) {
    if (!t.pts) continue;
    const key = `${t.from}>${t.to}`;
    const line = pairs.get(key) || { from: t.from, to: t.to, total: 0, why: [] };
    line.total += t.pts;
    line.why.push(`${t.why === 'wrong' ? 'wrong declaration' : t.why} ${t.pts}`);
    pairs.set(key, line);
  }
  const pays = el('ul', 'pays');
  for (const l of pairs.values()) {
    const line = el('li'), names = el('span', '', `${nameOf(l.from)} → ${nameOf(l.to)}`);
    names.append(el('small', '', l.why.join(', ')));
    line.append(names, el('b', '', String(l.total)));
    pays.append(line);
  }
  parts.push(el('h3', '', 'Points given this game'), pays);
  return parts;
}

const clock = (secs) => `0:${String(secs).padStart(2, '0')}`;
const whoLine = (c) => (c.to ? `${nameOf(c.id)} → ${c.to.map(nameOf).join(', ')}` : nameOf(c.id));
const chosen = () => (sendTo.size ? { to: [...sendTo] } : {});

function fillLog() {
  const log = $('log');
  if (!log) return;
  // rebuilt only when it changes, so that a move in the game never swaps a button under a finger
  const shown = JSON.stringify([S.chat.map((c) => [c.n, !!c.gone]), playing]);
  if (log.dataset.shown === shown) return;
  log.dataset.shown = shown;
  log.replaceChildren(...[...S.chat].reverse().map((c) => {
    if (!c.voice) return el('li', '', `${whoLine(c)}: ${c.text}`);
    const li = el('li', '', `${whoLine(c)}: 🎤 ${clock(c.voice)} `);
    if (c.gone && !clips.has(c.n)) li.append(el('em', '', '(no longer kept)'));
    else li.append(button(playing === c.n ? '■ Stop' : '▶ Play', () => playClip(c.n), 'btn small'));
    return li;
  }));
}

// who the next message goes to
function fillTo() {
  const box = $('to');
  if (!box) return;
  const had = sendTo.size;
  for (const id of sendTo) if (!S.players.some((p) => p.id === id)) sendTo.delete(id);
  if (had && !sendTo.size) toast('They left the table. Messages now go to everyone.');
  const shown = JSON.stringify([S.players.map((p) => [p.id, p.name, p.online]), [...sendTo]]);
  if (box.dataset.shown === shown) return;
  box.dataset.shown = shown;
  const chip = (text, on, fn) => {
    const b = button(text, fn, 'chip');
    b.setAttribute('aria-pressed', on);
    return b;
  };
  box.replaceChildren(el('span', '', 'To'),
    chip('Everyone', !sendTo.size, () => { sendTo.clear(); fillTo(); }),
    ...S.players.filter((p) => p.id !== S.you && !p.bot).map((p) => chip(p.online ? p.name : `${p.name} (away)`, sendTo.has(p.id), () => {
      if (sendTo.has(p.id)) sendTo.delete(p.id); else sendTo.add(p.id);
      fillTo();
    })));
}

function showChat() {
  const to = el('div', 'to');
  to.id = 'to';
  const row = el('div', 'emoji');
  row.append(...EMOJI.map((e) => button(e, () => { net.send({ t: 'say', emoji: e, ...chosen() }); closeSheet(); }, '')));
  const input = el('input');
  input.maxLength = 80;
  input.placeholder = 'Short message';
  input.setAttribute('aria-label', 'Short message');
  const send = () => { if (input.value.trim()) { net.send({ t: 'say', text: input.value, ...chosen() }); closeSheet(); } };
  input.onkeydown = (e) => { if (e.key === 'Enter') send(); };
  const line = el('div', 'row');
  line.style.marginTop = '10px';
  line.append(input, button('Send', send, 'btn gold'));
  const mic = el('div');
  mic.id = 'mic';
  const log = el('ul');
  log.id = 'log';
  dropRec(); // a sheet that is opened again starts afresh
  openSheet('chat', el('h2', '', 'Say something'), to, row, line, mic, log, foot(button('Close', closeSheet)));
  fillTo();
  drawMic();
  fillLog();
}
$('chatbtn').onclick = showChat;

/* ---------- voice notes: recording ---------- */
// The sound is taken straight from the mic as samples, not through the phone's own recorder,
// because phones record in formats that other phones cannot always play.
async function startRec() {
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!navigator.mediaDevices?.getUserMedia || !Ctx) { toast('This browser cannot record voice notes.'); return; }
  stopPlaying();
  const mine = { ac: new Ctx(), chunks: [], length: 0 }; // made during the tap, as phones require
  mine.rate = mine.ac.sampleRate;
  mine.ac.resume().catch(() => {});
  rec = mine;
  drawMic();
  try {
    mine.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    if (rec !== mine) { stopMic(mine); return; } // cancelled while the phone was asking
    const source = mine.ac.createMediaStreamSource(mine.stream);
    const soften = mine.ac.createBiquadFilter(); // takes off what 12 kHz cannot carry
    soften.type = 'lowpass';
    soften.frequency.value = VOICE_RATE * 0.42;
    const tap = mine.ac.createScriptProcessor(4096, 1, 1);
    const silent = mine.ac.createGain();
    silent.gain.value = 0;
    tap.onaudioprocess = (e) => {
      if (mine.done) return;
      const data = e.inputBuffer.getChannelData(0);
      mine.chunks.push(new Float32Array(data));
      mine.length += data.length;
      if (mine.length >= VOICE_SECONDS * mine.rate) stopMic(mine); // full: wait for Send
      showRecTime();
    };
    source.connect(soften).connect(tap).connect(silent).connect(mine.ac.destination);
    mine.nodes = [source, soften, tap, silent];
    mine.live = true;
    drawMic();
  } catch (err) {
    stopMic(mine);
    if (rec !== mine) return;
    rec = null;
    drawMic();
    toast(PREVIEW ? 'The mic does not work in this preview. Try it in the live game.'
      : err?.name === 'NotAllowedError' ? 'Allow the microphone to send a voice note.' : 'The microphone is not available here.', 5000);
  }
}

// lets go of the microphone; what was recorded stays
function stopMic(r) {
  if (r.done) return;
  r.done = true;
  if (r.nodes) r.nodes[2].onaudioprocess = null;
  r.stream?.getTracks().forEach((t) => t.stop());
  r.ac.close().catch(() => {});
  if (rec === r) showRecTime();
}

function dropRec() {
  if (!rec) return;
  const r = rec;
  rec = null;
  stopMic(r);
  drawMic();
}

function sendRec() {
  const r = rec;
  if (!r) return;
  rec = null;
  stopMic(r);
  const samples = new Float32Array(r.length);
  let at = 0, loudest = 0;
  for (const c of r.chunks) { samples.set(c, at); at += c.length; }
  for (const x of samples) if (Math.abs(x) > loudest) loudest = Math.abs(x);
  if (r.length < r.rate / 2) { drawMic(); toast('Too short. Speak, then tap Send.'); return; }
  if (loudest < 0.004) { drawMic(); toast('The microphone picked up no sound. Try again.', 5000); return; }
  net.send({ t: 'voice', audio: encodeVoice(samples, r.rate), ...chosen() });
  closeSheet();
  toast('Sending your voice note…', 8000);
}

// built once for each step, so that a button is never replaced under a finger
function drawMic() {
  const box = $('mic');
  if (!box) return;
  if (!rec) { box.replaceChildren(button('🎤 Record a voice note', startRec)); return; }
  const time = el('span');
  time.id = 'rectime';
  const send = button('Send', sendRec, 'btn gold');
  send.disabled = !rec.live;
  box.replaceChildren(time, button('Cancel', dropRec), send);
  showRecTime();
}

function showRecTime() {
  const time = $('rectime');
  if (!time || !rec) return;
  const secs = Math.min(VOICE_SECONDS, Math.floor(rec.length / rec.rate));
  time.textContent = !rec.live ? 'Waiting for the mic…'
    : rec.done ? `${clock(secs)} recorded` : `● ${clock(secs)} / ${clock(VOICE_SECONDS)}`;
  time.className = rec.live && !rec.done ? 'live' : '';
}
// switching to another app closes the mic
document.addEventListener('visibilitychange', () => { if (document.hidden && rec?.live) stopMic(rec); });

/* ---------- voice notes: playing ---------- */
const player = new Audio();
player.onended = () => {
  unheard = unheard.filter((c) => c.n !== playing);
  playing = 0;
  drawPill();
  fillLog();
};

function stopPlaying() {
  if (!playing) return;
  player.pause();
  player.onended();
}

function playClip(n) {
  if (playing === n) { stopPlaying(); return; }
  const url = clips.get(n);
  if (!url) { wanted = n; net.send({ t: 'clip', n }); return; } // not here yet, after a reload
  stopPlaying();
  playing = n;
  const press = ++plays;
  player.src = url;
  player.play().catch(() => { // a phone may want the tap to be fresh
    if (press !== plays || !playing) return;
    playing = 0;
    drawPill();
    fillLog();
    toast('Tap play once more.');
  });
  drawPill();
  fillLog();
}

function gotClip({ n, audio: note }) {
  if (clips.has(n)) return;
  clips.set(n, URL.createObjectURL(new Blob([toWav(note)], { type: 'audio/wav' })));
  for (const [old, url] of clips) {
    if (clips.size <= 8) break;
    URL.revokeObjectURL(url);
    clips.delete(old);
  }
  if (wanted === n) { wanted = 0; playClip(n); }
}

function forgetVoice() {
  stopPlaying();
  dropRec();
  for (const url of clips.values()) URL.revokeObjectURL(url);
  clips.clear();
  sendTo.clear();
  unheard = [];
  seenChat = null;
  drawPill();
}

// a button that stays on screen until the note has been heard or put aside
function drawPill() {
  const c = unheard[0];
  $('voicepill').hidden = !c;
  document.body.classList.toggle('hasvoice', !!c);
  if (!c) return;
  const more = unheard.length > 1 ? ` (+${unheard.length - 1})` : '';
  $('playvoice').textContent = playing === c.n ? `■ Playing ${nameOf(c.id)}…`
    : `▶ ${c.to ? 'Private voice' : 'Voice'} from ${nameOf(c.id)} · ${clock(c.voice)}${more}`;
}
$('playvoice').onclick = () => { if (unheard[0]) playClip(unheard[0].n); };
$('skipvoice').onclick = () => {
  if (playing === unheard[0]?.n) stopPlaying();
  else unheard.shift();
  drawPill();
};

// shows new messages from the others; true if there were any
function chatNews() {
  const fresh = seenChat === null ? [] : S.chat.filter((c) => c.n > seenChat && c.id !== S.you);
  for (const c of fresh) {
    if (c.voice) unheard.push(c);
    else toast(`${whoLine(c)}: ${c.text}`);
  }
  seenChat = S.chat.length ? S.chat[S.chat.length - 1].n : 0;
  unheard = unheard.filter((c) => clips.has(c.n) || !S.chat.find((x) => x.n === c.n)?.gone).slice(-5);
  drawPill();
  return fresh.length > 0;
}

function drawSound() {
  $('soundbtn').textContent = soundOn ? '🔔' : '🔕';
  $('soundbtn').setAttribute('aria-label', soundOn ? 'Sounds are on. Tap to mute.' : 'Sounds are off. Tap to turn on.');
}
$('soundbtn').onclick = () => {
  soundOn = !soundOn;
  store.set('paplooed:sound', soundOn);
  drawSound();
  toast(soundOn ? 'Sounds on' : 'Sounds off', 1500);
  if (soundOn) { wake(); audio?.resume().then(() => play('turn')); } // so you hear what it sounds like
};
drawSound();

/* ---------- how to play ---------- */
// the cards named in a help page, drawn as they look in play
function exampleCards(box) {
  const ids = box.dataset.cards.split(' ').map(cardId);
  box.className = 'exhand';
  box.setAttribute('role', 'img');
  box.setAttribute('aria-label', ids.map(short).join(' '));
  box.append(...ids.map((id) => {
    const card = cardFace(id, cardId(EXAMPLE_CUT), el('span'));
    if (box.dataset.kind) {
      card.dataset.kind = box.dataset.kind;
      card.append(el('span', 'stripe'));
    }
    return card;
  }));
}

let helpPage = 0; // opening it again goes back to the page last read
function showHelp() {
  const tabs = el('div', 'tabs');
  tabs.setAttribute('role', 'tablist');
  tabs.setAttribute('aria-label', 'How to play');
  const next = button('', () => {
    if (helpPage < PAGES.length - 1) return turnTo(helpPage + 1);
    helpPage = 0;
    closeSheet();
  }, 'btn gold');
  const pages = PAGES.map(({ id, title, html }, i) => {
    const tab = button(title, () => turnTo(i), 'chip');
    tab.id = `tab-${id}`;
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-controls', `page-${id}`);
    tabs.append(tab);
    const page = el('div', 'help');
    page.id = `page-${id}`;
    page.setAttribute('role', 'tabpanel');
    page.setAttribute('aria-labelledby', tab.id);
    page.innerHTML = html; // the app's own words, with nothing a player typed
    page.querySelectorAll('[data-cards]').forEach(exampleCards);
    return { tab, page };
  });
  function turnTo(n) {
    helpPage = n;
    pages.forEach(({ tab, page }, i) => {
      tab.setAttribute('aria-selected', i === n);
      tab.tabIndex = i === n ? 0 : -1;
      page.hidden = i !== n;
    });
    next.textContent = PAGES[n + 1] ? `Next: ${PAGES[n + 1].title}` : 'Got it';
    $('panel').scrollTop = 0;
  }
  tabs.onkeydown = (e) => { // the arrow keys move between tabs
    const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    turnTo((helpPage + step + PAGES.length) % PAGES.length);
    pages[helpPage].tab.focus();
  };
  openSheet('help', el('h2', '', 'How to play'), tabs, ...pages.map((p) => p.page), foot(button('Close', closeSheet), next));
  turnTo(helpPage);
}
for (const id of ['howhome', 'howlobby', 'helpbtn']) $(id).onclick = showHelp;

/* ---------- home and lobby ---------- */
// what is wrong is said beside the box it is about
const BOXES = { name: 'nameerr', joincode: 'codeerr' };
function complain(id, text) {
  $(BOXES[id]).textContent = text;
  $(BOXES[id]).hidden = false;
  $(id).setAttribute('aria-invalid', 'true');
  $(id).focus();
}
function clearErrors() {
  for (const [id, err] of Object.entries(BOXES)) { $(id).removeAttribute('aria-invalid'); $(err).hidden = true; }
}
// a button that has been pressed spins until the table answers
let waiting = null;
function idle() {
  if (!waiting) return;
  clearTimeout(waiting.timer);
  waiting.button.disabled = false;
  waiting.button.removeAttribute('aria-busy');
  waiting = null;
}
function enter(msg, from) {
  clearErrors();
  const name = $('name').value.trim();
  if (!name) { complain('name', 'Enter your name first.'); return; }
  store.set('paplooed:name', name);
  idle();
  from.disabled = true;
  from.setAttribute('aria-busy', 'true');
  waiting = { button: from, timer: setTimeout(idle, 8000) };
  net.send({ ...msg, name });
}
$('create').onclick = () => enter({ t: 'create' }, $('create'));
$('solo').onclick = () => enter({ t: 'create', computer: true }, $('solo'));
$('addbot').onclick = () => net.send({ t: 'addbot' });
$('join').onclick = () => {
  clearErrors();
  const room = $('joincode').value.trim().toUpperCase();
  if (room.length !== 6) { complain('joincode', 'A table code has 6 characters.'); return; }
  enter({ t: 'join', room }, $('join'));
};
for (const id of Object.keys(BOXES)) $(id).addEventListener('input', clearErrors);
// the keyboard's Go key does what the button beside the box would
$('name').addEventListener('keydown', (e) => { if (e.key === 'Enter') $($('joincode').value.trim() ? 'join' : 'create').click(); });
$('joincode').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('join').click(); });
// the three value cards for a cut of 7♥, drawn just like the ones in play
$('trio').replaceChildren(...[18, 19, 20].map((id) => cardFace(id, 19, el('span'))));
$('deal').onclick = () => net.send({ t: 'start' });
$('copy').onclick = () => {
  const link = `${location.origin}${location.pathname}?room=${S.room}`;
  const show = () => { $('linktext').textContent = link; $('linktext').hidden = false; toast('Press and hold the link to copy it.'); };
  if (!navigator.clipboard) return show();
  navigator.clipboard.writeText(link).then(() => toast('Link copied. Send it to your friends.'), show);
};

let lastSize = '';
new ResizeObserver(() => {
  const size = `${$('hand').clientWidth}x${$('hand').clientHeight}`;
  if (size !== lastSize && S?.game && !drag && $('hand').clientWidth) { lastSize = size; placeNotes(); drawHand(); }
}).observe($('hand'));

/* ---------- start ---------- */
if (PREVIEW) {
  const { previewNet } = await import('./preview.js');
  net = previewNet(onMessage);
} else {
  net = socketNet(onMessage);
  const wanted = new URLSearchParams(location.search).get('room')?.toUpperCase() || '';
  const saved = store.get('paplooed:session');
  $('name').value = store.get('paplooed:name') || '';
  $('joincode').value = wanted;
  if (wanted) { $('join').classList.add('gold'); $('create').classList.remove('gold'); }
  if (saved && (!wanted || wanted === saved.room)) {
    net.send({ t: 'join', room: saved.room, token: saved.token, name: saved.name });
  }
}
