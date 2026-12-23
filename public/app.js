// The phone screen. It only ever receives this player's own cards from the table.
import { HAND, RANKS, SUITS, rankOf, suitOf, isWild, valueKind, classify, pureCount, identicalPairs, netScore } from './rules.js';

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
let layout = null;         // size of the fan as last drawn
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
    v.append(mini(id, cut), el('span', '', label));
    return v;
  };
  const jokers = el('span', 'val joke');
  jokers.append(el('b', '', `★ ${RANKS[r]}`), el('span', '', `All ${RANKS[r]}s are jokers`));
  // the cut card is the tiplu of its own suit
  $('values').replaceChildren(item('Tiplu', make(r)), item('Paplu', make((r % 13) + 1)), item('Jhiplu', make(((r + 11) % 13) + 1)), jokers);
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
  node.className = `card${isRed(id) ? ' red' : ''}${kind ? ' value' : ''}${isWild(id, cut) ? ' wild' : ''}`;
  node.append(el('span', 'r', RANKS[rankOf(id)]), el('span', 's', suitMark(suitOf(id))));
  const wild = isWild(id, cut);
  if (wild || kind) {
    const tag = el('span', 'k');
    if (wild) tag.append(el('i', '', '★'));
    if (kind) tag.append(KIND[kind]);
    node.append(tag);
  }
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

// Where a held card would go if let go now. The preview and the drop both use this.
function aim(id, px, py) {
  const rest = arrange.map((x) => x.filter((c) => c !== id)).filter((x) => x.length);
  let near = null;
  for (const s of spots) {
    if (s.id === id) continue;
    const d = Math.hypot(s.cx - px, s.cy - py);
    if (!near || d < near.d) near = { ...s, d };
  }
  if (!near) return { groups: [[id]], near: null };
  // well away from the others: it starts a group of its own
  if (near.d > layout.cw * 1.35) return { groups: px < near.cx ? [[id], ...rest] : [...rest, [id]], near: null };
  let gi = rest.findIndex((x) => x.includes(near.id));
  const after = px > near.cx;
  let at = rest[gi].indexOf(near.id) + (after ? 1 : 0);
  // Between two groups it is unclear which one was meant, so take the one this card completes.
  const completes = (x) => !!x && classify([...x, id], S.game.cut) !== 'none';
  if (!completes(rest[gi])) {
    if (at === 0 && completes(rest[gi - 1])) { gi -= 1; at = rest[gi].length; }
    else if (at === rest[gi].length && completes(rest[gi + 1])) { gi += 1; at = 0; }
  }
  const groups = rest.map((x) => [...x]);
  groups[gi].splice(at, 0, id);
  return { groups, near, after };
}

// How the cards around the landing place grow and part: [steps away, size, sideways, outwards]
const SWELL = [[-1, 1.3, -0.5, 0.1], [1, 1.3, 0.5, 0.1], [-2, 1.12, -0.24, 0.04], [2, 1.12, 0.24, 0.04]];

// Puts each card at its resting place, except that while one is being moved the cards on
// either side of where it would land grow and make room.
function place() {
  if (!layout) return;
  const { W, cw, ch, R } = layout;
  const held = drag?.moved ? drag.id : null;
  const aimed = held !== null && !drag.throwing ? aim(held, drag.px, drag.py) : null;
  const order = aimed?.near ? aimed.groups.flat() : [];
  const at = order.indexOf(held);
  const swell = new Map();
  if (at >= 0) for (const [d, scale, side, out] of SWELL) if (order[at + d] !== undefined) swell.set(order[at + d], { scale, side, out });

  for (const s of spots) {
    const node = cardEls.get(s.id);
    if (!node) continue;
    const { scale = 1, side = 0, out = 0 } = swell.get(s.id) || {};
    const phi = s.phi + (side * cw) / R;
    const radius = R + out * ch + (picked.has(s.id) ? 14 : 0);
    const half = (scale * cw) / 2;
    const cx = clamp(W / 2 + radius * Math.sin(phi), half + 1, W - half - 1);
    const cy = s.hub - radius * Math.cos(phi);
    node.classList.toggle('near', scale > 1.2);
    node.style.zIndex = scale > 1 ? 100 + Math.round(scale * 10) : s.z;
    // a card under the finger stays there, even if news from the table redraws the hand
    if (s.id !== held) node.style.transform = `translate(${cx - cw / 2}px,${cy - ch / 2}px) rotate(${phi}rad) scale(${scale})`;
  }

  // a gold marker in the gap
  let caret = $('caret');
  if (at < 0) { caret?.remove(); return; }
  if (!caret) { caret = el('div'); caret.id = 'caret'; $('hand').append(caret); }
  const left = spots.find((s) => s.id === order[at - 1]), right = spots.find((s) => s.id === order[at + 1]);
  const near = aimed.near;
  const phi = left && right && left.row === right.row ? (left.phi + right.phi) / 2 : near.phi + ((aimed.after ? 0.45 : -0.45) * cw) / R;
  const hub = left && right && left.row === right.row ? left.hub : near.hub;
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
  const { W, cw, ch } = layout;
  const f = fingerAt(e);
  drag.px = f.x;
  drag.py = f.aimY;
  drag.throwing = canThrow() && inside(e, $('open'));
  drag.node.classList.add('dragging');
  // the held card floats above the finger, so the cards it is going between stay in view
  drag.node.style.transform = `translate(${clamp(f.x, cw * 0.62, W - cw * 0.62) - cw / 2}px,${f.y - ch * 1.6}px) scale(1.22)`;
  $('open').classList.toggle('over', drag.throwing);
  place();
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
  const f = fingerAt(e);
  arrange = aim(id, f.x, f.aimY).groups;
  saveArrange();
  drawHand();
}
$('hand').addEventListener('pointerup', drop);
$('hand').addEventListener('pointercancel', () => { drag?.node.classList.remove('dragging'); drag = null; $('open').classList.remove('over'); drawHand(); });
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
