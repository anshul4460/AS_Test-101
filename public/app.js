// The phone screen. It only ever receives this player's own cards from the table.
import { RANKS, SUITS, rankOf, suitOf, isWild, valueKind, classify, pureCount, identicalPairs, netScore } from './rules.js';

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
let seenChat = null;
let spots = [];            // where each card sits, for dropping
let drag = null;           // the card being dragged
const cardEls = new Map();

const suitMark = (s) => `${SUITS[s]}\uFE0E`;
const short = (id) => RANKS[rankOf(id)] + suitMark(suitOf(id));
const isRed = (id) => suitOf(id) === 1 || suitOf(id) === 2;
const nameOf = (id) => (S && id === S.you ? 'You' : S?.names[id] || 'Player');
const KIND = { tiplu: 'Tip', paplu: 'Pap', jhiplu: 'Jhi' };

function mini(id, cut) {
  const c = el('span', `mini${isRed(id) ? ' red' : ''}${cut !== undefined && isWild(id, cut) ? ' joker' : ''}`);
  c.append(el('span', '', RANKS[rankOf(id)]), el('span', '', suitMark(suitOf(id))));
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
}

/* ---------- connection ---------- */
function socketNet(onMessage) {
  let ws, hello = null, wait = 500;
  const queue = [];
  const open = () => {
    ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}`);
    ws.onopen = () => {
      wait = 500;
      $('net').hidden = true;
      if (hello) ws.send(JSON.stringify(hello));
      for (const m of queue.splice(0)) ws.send(JSON.stringify(m));
    };
    ws.onmessage = (e) => onMessage(JSON.parse(e.data));
    ws.onclose = (e) => {
      if (e.code === 4000) { toast('Your seat was opened on another screen.', 8000); return; }
      $('net').hidden = !hello;
      setTimeout(open, wait);
      wait = Math.min(wait * 2, 5000);
    };
  };
  open();
  return {
    send(m) { if (ws.readyState === 1) ws.send(JSON.stringify(m)); else queue.push(m); },
    rejoinWith(m) { hello = m; },
  };
}

function onMessage(m) {
  if (m.t === 'joined') {
    const name = $('name').value.trim() || store.get('paplooed:name') || 'Player';
    store.set('paplooed:session', { room: m.room, token: m.token, name });
    net.rejoinWith({ t: 'join', room: m.room, token: m.token, name });
    history.replaceState(null, '', `?room=${m.room}`);
  } else if (m.t === 'state') {
    S = m;
    update();
  } else if (m.t === 'error') {
    toast(m.msg);
  } else if (m.t === 'notable') {
    store.del('paplooed:session');
    net.rejoinWith(null);
    screen('home');
    toast(m.msg);
  }
}

/* ---------- my arrangement ---------- */
function sorted(hand, cut) {
  const groups = [0, 1, 3, 2].map((s) => hand.filter((c) => suitOf(c) === s && !isWild(c, cut)).sort((a, b) => rankOf(a) - rankOf(b)));
  groups.push(hand.filter((c) => isWild(c, cut)));
  return groups.filter((g) => g.length);
}

const saveArrange = () => store.set('paplooed:cards', { key: arrangeKey, groups: arrange });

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
  saveArrange();
}

/* ---------- drawing the table ---------- */
function update() {
  const g = S.game;
  chatNews();
  if (!g) { screen('lobby'); drawLobby(); return; }
  screen('table');
  reconcile();
  drawTable();
  if (g.over && shownResult !== S.gameNo) { shownResult = S.gameNo; showResults(); }
  else if (!g.over && sheet === 'results') closeSheet();
  else if (sheet === 'results') showResults();
  else if (sheet === 'grid') showGrid();
  else if (sheet === 'chat') fillLog();
  else if (sheet === 'declare' && (g.turn !== S.you || !g.hasDrawn)) closeSheet();
}

const canStart = () => S.hostId === S.you || !S.players.find((p) => p.id === S.hostId)?.online;

function drawLobby() {
  $('code').textContent = S.room;
  $('people').replaceChildren(...S.players.map((p) => {
    const li = el('li', p.online ? '' : 'off', `${p.name}${p.id === S.you ? ' (you)' : ''}${p.id === S.hostId ? ' · host' : ''}${p.online ? '' : ' · offline'}`);
    if (!p.online && S.hostId === S.you) {
      const x = button('Remove', () => net.send({ t: 'remove', id: p.id }), 'btn small');
      li.append(' ', x);
    }
    return li;
  }));
  const ready = S.players.filter((p) => p.online).length;
  $('deal').hidden = !canStart();
  $('deal').disabled = ready < 2;
  $('lobbynote').textContent = ready < 2 ? 'Waiting for friends. Send them the link.'
    : canStart() ? `${ready} players ready.` : `Waiting for ${nameOf(S.hostId)} to deal.`;
}

const myTurn = () => !!S?.game && !S.game.over && S.game.turn === S.you && !S.game.out[S.you];

function drawValues() {
  const { cut } = S.game;
  const r = rankOf(cut), s = suitOf(cut);
  const make = (rank) => s * 13 + rank - 1;
  const item = (label, id) => {
    const v = el('span', 'val');
    v.append(el('span', '', label), mini(id, cut));
    return v;
  };
  // the cut card is the tiplu of its own suit
  $('values').replaceChildren(item('Tiplu', make(r)), item('Paplu', make((r % 13) + 1)), item('Jhiplu', make(((r + 11) % 13) + 1)),
    el('span', 'val joke', `All ${RANKS[r]}s are jokers`));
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

  // Play goes anticlockwise, so whoever plays after me sits on the right.
  const at = g.seats.indexOf(S.you);
  const others = at < 0 ? g.seats : [...g.seats.slice(at + 1), ...g.seats.slice(0, at)];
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
  if (g.over) line = `${nameOf(g.over.winner)} won this game`;
  else if (!g.seats.includes(S.you)) line = 'You join from the next game';
  else if (g.out[S.you]) line = 'You are out of this game';
  else if (myTurn()) line = g.hasDrawn ? 'Throw a card, or declare' : 'Your turn: take a card';
  else line = `${nameOf(g.turn)}'s turn`;
  $('status').replaceChildren(document.createTextNode(line), el('small', '', lastMove()));
  if (g.over) {
    const b = el('button', 'btn gold', 'See results');
    b.onclick = showResults;
    $('status').append(b);
  }
  drawHand();
}

function cardFace(id, cut, node) {
  const kind = valueKind(id, cut);
  node.className = `card${isRed(id) ? ' red' : ''}${kind ? ' value' : ''}`;
  node.append(el('span', 'r', RANKS[rankOf(id)]), el('span', 's', suitMark(suitOf(id))));
  const tag = [isWild(id, cut) ? '★' : '', KIND[kind] || ''].join(' ').trim();
  if (tag) node.append(el('span', 'k', tag));
  return node;
}

function drawTally() {
  const g = S.game;
  const playing = arrange.length > 0;
  for (const id of ['group', 'sort', 'throw', 'declare']) $(id).hidden = !playing;
  if (!playing) { $('tally').textContent = ''; return; }
  const kinds = arrange.map((x) => classify(x, g.cut));
  const pure = pureCount(arrange, g.cut);
  const loose = arrange.reduce((n, x, i) => n + (kinds[i] === 'none' ? x.length : 0), 0);
  const pairs = identicalPairs(g.hand);
  const dot = (v) => { const i = el('i'); i.style.background = `var(--${v})`; return i; };
  $('tally').replaceChildren(dot('pure'), `Pure ${pure}${pure >= 3 ? ' ✓' : ' of 3'}  `, dot('run'), `Run/set ${kinds.filter((k) => k === 'run' || k === 'set').length}  `,
    dot('loose'), `Loose ${loose}`, pairs >= 5 ? `  · Pairs ${pairs} of 8` : '');
  $('group').disabled = picked.size === 0;
  const act = myTurn() && g.hasDrawn && picked.size === 1;
  $('throw').disabled = !act;
  $('declare').disabled = !act;
}

// The hand is a fan: one arc on a wide screen, two arcs sharing a centre on an upright phone.
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));

// The roundest arc (and the largest card) that keeps every card inside the area.
function fanShape(W, H, two) {
  let cw = two ? clamp(Math.round(W * 0.128), 40, 52) : clamp(Math.round(H * 0.34), 40, 60);
  for (;;) {
    const ch = Math.round(cw * 1.42);
    const rowGap = two ? ch + 3 : 0;
    for (let theta = 1; theta >= 0.16; theta -= 0.02) {
      const cos = Math.cos(theta), sin = Math.sin(theta);
      const R = (W / 2 - 4 - (cw * cos + ch * sin) / 2) / sin;
      const need = 17 + ch / 2 + R * (1 - cos) + rowGap * cos + (cw * sin + ch * cos) / 2 + 2;
      if (need <= H && R - rowGap > cw) return { cw, ch, rowGap, theta, R };
    }
    if (cw <= 36) return { cw, ch, rowGap, theta: 0.16, R: (W / 2 - 4 - cw / 2) / Math.sin(0.16) };
    cw -= 2;
  }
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
  if (!items.length) return;

  const W = area.clientWidth, H = area.clientHeight;
  const two = W < 600 && items.length > 11;
  const { cw, ch, rowGap, theta, R } = fanShape(W, H, two);
  area.style.setProperty('--cw', `${cw}px`);
  area.style.setProperty('--ch', `${ch}px`);

  let rows = [items];
  if (two) {
    // the outer arc is longer, so it takes more cards; break between groups if one is near
    const share = Math.round((items.length * R) / (2 * R - rowGap));
    const at = [0, -1, 1, -2, 2].map((d) => share + d).find((i) => items[i]?.gap) ?? share;
    rows = [items.slice(0, at), items.slice(at)];
  }
  const cy0 = 17 + ch / 2 + R;

  spots = [];
  let z = 0;
  rows.forEach((row, r) => {
    let u = 0;
    const units = row.map((it, i) => { if (i) u += it.gap ? 1.55 : 1; return u; });
    const radius = R - r * rowGap;
    const step = u ? Math.min((2 * theta) / u, (cw * 0.84) / radius) : 0;
    row.forEach((it, i) => {
      const phi = step * (units[i] - u / 2);
      const x = W / 2 + radius * Math.sin(phi) - cw / 2;
      const y = cy0 - radius * Math.cos(phi) - ch / 2 - (picked.has(it.id) ? 14 : 0);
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
      node.style.zIndex = ++z;
      // a card under the finger stays there, even if news from the table redraws the hand
      if (!(drag?.moved && drag.id === it.id)) node.style.transform = `translate(${x}px,${y}px) rotate(${phi}rad)`;
      spots.push({ id: it.id, cx: x + cw / 2, cy: y + ch / 2, cw });
    });
  });
}

/* ---------- touching the cards ---------- */
const inside = (e, node) => {
  const b = node.getBoundingClientRect();
  return e.clientX >= b.left && e.clientX <= b.right && e.clientY >= b.top && e.clientY <= b.bottom;
};
const canThrow = () => myTurn() && S.game.hasDrawn;

$('hand').addEventListener('pointerdown', (e) => {
  const node = e.target.closest('.card');
  if (!node || drag) return;
  e.preventDefault();
  node.setPointerCapture(e.pointerId);
  drag = { id: Number(node.dataset.id), node, x: e.clientX, y: e.clientY, moved: false, pointer: e.pointerId };
});
$('hand').addEventListener('pointermove', (e) => {
  if (!drag || e.pointerId !== drag.pointer) return;
  if (!drag.moved && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 9) return;
  drag.moved = true;
  const box = $('hand').getBoundingClientRect();
  drag.node.classList.add('dragging');
  drag.node.style.transform = `translate(${e.clientX - box.left - drag.node.offsetWidth / 2}px,${e.clientY - box.top - drag.node.offsetHeight * 0.7}px)`;
  $('open').classList.toggle('over', canThrow() && inside(e, $('open')));
});
function drop(e) {
  if (!drag || e.pointerId !== drag.pointer) return;
  const { id, node, moved } = drag;
  drag = null;
  node.classList.remove('dragging');
  $('open').classList.remove('over');
  if (!cardEls.has(id) || !S.game?.hand?.includes(id)) { drawHand(); return; }
  if (!moved) {
    if (picked.has(id)) picked.delete(id); else picked.add(id);
    drawHand();
    return;
  }
  if (canThrow() && inside(e, $('open'))) { throwCard(id); drawHand(); return; }
  const box = $('hand').getBoundingClientRect();
  const px = e.clientX - box.left, py = e.clientY - box.top - node.offsetHeight * 0.2;
  let near = null;
  for (const s of spots) {
    if (s.id === id) continue;
    const d = Math.hypot(s.cx - px, s.cy - py);
    if (!near || d < near.d) near = { ...s, d };
  }
  arrange = arrange.map((x) => x.filter((c) => c !== id)).filter((x) => x.length);
  if (!near) arrange = [[id]];
  else if (near.d > near.cw * 1.35) {
    // dropped well away from the others: it starts a group of its own
    if (px < near.cx) arrange.unshift([id]); else arrange.push([id]);
  } else {
    let gi = arrange.findIndex((x) => x.includes(near.id));
    let at = arrange[gi].indexOf(near.id) + (px > near.cx ? 1 : 0);
    // Between two groups it is unclear which one was meant, so take the one this card completes.
    const completes = (x) => !!x && classify([...x, id], S.game.cut) !== 'none';
    if (!completes(arrange[gi])) {
      if (at === 0 && completes(arrange[gi - 1])) { gi -= 1; at = arrange[gi].length; }
      else if (at === arrange[gi].length && completes(arrange[gi + 1])) { gi += 1; at = 0; }
    }
    arrange[gi].splice(at, 0, id);
  }
  saveArrange();
  drawHand();
}
$('hand').addEventListener('pointerup', drop);
$('hand').addEventListener('pointercancel', () => { drag?.node.classList.remove('dragging'); drag = null; drawHand(); });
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
  saveArrange();
  drawHand();
};
$('sort').onclick = () => { arrange = sorted(S.game.hand, S.game.cut); picked.clear(); saveArrange(); drawHand(); };
$('throw').onclick = () => { const [id] = picked; if (id !== undefined && canThrow()) throwCard(id); };
$('stock').onclick = () => net.send({ t: 'draw', from: 'stock' });
$('open').onclick = () => net.send({ t: 'draw', from: 'open' });

/* ---------- sheets ---------- */
function openSheet(kind, ...parts) {
  sheet = kind;
  $('panel').replaceChildren(...parts);
  $('sheet').hidden = false;
}
function closeSheet() { sheet = ''; $('sheet').hidden = true; }
const foot = (...buttons) => { const f = el('div', 'foot'); f.append(...buttons); return f; };
const button = (text, fn, cls = 'btn') => { const b = el('button', cls, text); b.type = 'button'; b.onclick = fn; return b; };
$('sheet').addEventListener('click', (e) => { if (e.target === $('sheet')) closeSheet(); });

$('declare').onclick = () => {
  if (picked.size !== 1 || !canThrow()) return;
  const [finish] = picked;
  const groups = arrange.map((x) => x.filter((c) => c !== finish)).filter((x) => x.length);
  const kinds = groups.map((x) => classify(x, S.game.cut));
  const pure = pureCount(groups, S.game.cut);
  const loose = groups.reduce((n, x, i) => n + (kinds[i] === 'none' ? x.length : 0), 0);
  const pairs = identicalPairs(S.game.hand.filter((c) => c !== finish));
  const summary = pairs >= 8 ? `You hold ${pairs} identical pairs.` : `Your groups: ${pure} pure, ${loose} cards not in a valid group.`;
  openSheet('declare',
    el('h2', '', `Throw ${short(finish)} and declare?`),
    el('p', '', summary),
    el('p', '', 'A wrong declaration costs you 200 points to each other player, and you sit out the rest of the game.'),
    foot(button('Not yet', closeSheet), button('Declare', () => {
      closeSheet();
      picked.clear();
      net.send({ t: 'declare', finish, groups });
    }, 'btn gold')));
};

function ledgerTable() {
  const ids = [...new Set([...S.players.map((p) => p.id), ...Object.keys(S.ledger)])];
  const table = el('table');
  const head = el('tr');
  head.append(el('th', '', 'Owes ↓  to →'), ...ids.map((id) => el('th', '', nameOf(id))));
  table.append(head);
  for (const from of ids) {
    const row = el('tr');
    row.append(el('th', '', nameOf(from)));
    for (const to of ids) {
      const n = from === to ? null : S.ledger[from]?.[to] || 0;
      row.append(el('td', n > 0 ? 'owe' : '', n === null ? '–' : n > 0 ? String(n) : ''));
    }
    table.append(row);
  }
  const total = el('tr');
  total.append(el('th', '', 'Total'), ...ids.map((id) => { const n = netScore(S.ledger, id); return el('th', '', n > 0 ? `+${n}` : String(n)); }));
  table.append(total);
  const wrap = el('div', 'scroll');
  wrap.append(table);
  return wrap;
}

function showGrid() {
  const buttons = [button('Close', closeSheet, 'btn gold')];
  if (!PREVIEW) buttons.unshift(button('Leave table', askLeave, 'btn aside'));
  openSheet('grid', el('h2', '', 'Points'), el('p', '', 'Updated when a game ends. Read across: what each player owes.'), ledgerTable(), foot(...buttons));
}
$('gridbtn').onclick = showGrid;

function leaveTable() {
  net.send({ t: 'leave' });
  net.rejoinWith(null);
  store.del('paplooed:session');
  setTimeout(() => location.replace(location.pathname), 200);
}
function askLeave() {
  openSheet('leave', el('h2', '', 'Leave this table?'),
    el('p', '', S.game && !S.game.over ? 'The app plays your turns for 2.5 minutes, then drops you and you pay 130 points.' : 'You can join again with the table code.'),
    foot(button('Stay', closeSheet), button('Leave', leaveTable, 'btn gold')));
}
$('leave').onclick = () => (PREVIEW ? null : leaveTable());

function showResults() {
  const g = S.game;
  const r = g.over;
  if (!r) return;
  $('toast').hidden = true;
  const how = r.by === 'pairs' ? '8 identical pairs' : r.by === 'last' ? 'last player standing' : 'sequences';
  const parts = [el('h2', '', r.winner === S.you ? 'You win!' : `${nameOf(r.winner)} wins`), el('p', '', `Won by ${how}.`)];
  for (const id of g.seats) {
    const who = el('div', 'who');
    const head = el('div', 'head');
    const p = r.players[id];
    head.append(el('b', '', `${nameOf(id)}${id === r.winner ? ' · winner' : ''}`),
      el('span', '', p ? `Card points ${p.cards} · Value ${p.value.points}` : g.out[id] === 'wrong' ? 'Wrong declaration' : 'Dropped, offline'));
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
  parts.push(el('h3', '', 'This game'));
  for (const l of pairs.values()) parts.push(el('p', '', `${nameOf(l.from)} → ${nameOf(l.to)}: ${l.total} (${l.why.join(', ')})`));
  parts.push(el('h3', '', 'Points grid, all games'), ledgerTable());
  const next = canStart()
    ? button('Deal next game', () => { closeSheet(); net.send({ t: 'start' }); }, 'btn gold')
    : el('span', '', `Waiting for ${nameOf(S.hostId)} to deal`);
  parts.push(foot(button('See table', closeSheet), next));
  const keep = sheet === 'results' ? $('panel').scrollTop : 0;
  openSheet('results', ...parts);
  $('panel').scrollTop = keep;
}

function fillLog() {
  const log = $('log');
  if (log) log.replaceChildren(...[...S.chat].reverse().map((c) => el('li', '', `${nameOf(c.id)}: ${c.text}`)));
}
function showChat() {
  const row = el('div', 'emoji');
  row.append(...EMOJI.map((e) => button(e, () => { net.send({ t: 'say', emoji: e }); closeSheet(); }, '')));
  const input = el('input');
  input.maxLength = 80;
  input.placeholder = 'Short message';
  input.setAttribute('aria-label', 'Short message');
  const send = () => { if (input.value.trim()) { net.send({ t: 'say', text: input.value }); closeSheet(); } };
  input.onkeydown = (e) => { if (e.key === 'Enter') send(); };
  const line = el('div', 'row');
  line.style.marginTop = '10px';
  line.append(input, button('Send', send, 'btn gold'));
  const log = el('ul');
  log.id = 'log';
  openSheet('chat', el('h2', '', 'Say something'), row, line, log, foot(button('Close', closeSheet)));
  fillLog();
}
$('chatbtn').onclick = showChat;

function chatNews() {
  const last = S.chat.length ? S.chat[S.chat.length - 1].n : 0;
  if (seenChat !== null) for (const c of S.chat) if (c.n > seenChat && c.id !== S.you) toast(`${nameOf(c.id)}: ${c.text}`);
  seenChat = last;
}

/* ---------- home and lobby ---------- */
function enter(msg) {
  const name = $('name').value.trim();
  if (!name) { toast('Enter your name first.'); $('name').focus(); return; }
  store.set('paplooed:name', name);
  net.send({ ...msg, name });
}
$('create').onclick = () => enter({ t: 'create' });
$('join').onclick = () => {
  const room = $('joincode').value.trim().toUpperCase();
  if (room.length !== 6) { toast('A table code has 6 characters.'); return; }
  enter({ t: 'join', room });
};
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
  if (size !== lastSize && S?.game && !drag) { lastSize = size; drawHand(); }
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
  if (saved && (!wanted || wanted === saved.room)) {
    net.send({ t: 'join', room: saved.room, token: saved.token, name: saved.name });
  }
}
