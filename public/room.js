// A table: seats, the running game, the points grid, chat and the offline rules.
// The server runs one of these per table; the preview runs one inside the browser.
import { MAX_PLAYERS, DROP_AFTER_MS, addToLedger } from './rules.js';
import { newGame, draw, discard, declare, dropOffline, abandon, stillIn, view } from './game.js';
import { takeFrom, finishTurn } from './bot.js';
import { VOICE_RATE, VOICE_MAX } from './voice.js';

export const EMOJI = ['👏', '😂', '😮', '😢', '🔥', '🤔'];
// how long into its turn a computer player takes a card, then throws, so people can follow
const BOT_TAKES_AT = 1000, BOT_THROWS_AT = 2000;
const clean = (s, max) => String(s ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);
export const CLIPS_KEPT = 5; // voice notes held for each table
const NOBODY = 'The player you chose is no longer at the table.';
// a message with no list of names is for everyone
const reads = (c, id) => !c.to || c.id === id || c.to.includes(id);

export class Room {
  constructor({ code, send, rnd = Math.random, newId, preview = false }) {
    Object.assign(this, { code, send, rnd, preview });
    this.newId = newId || (() => Math.random().toString(36).slice(2, 14));
    this.players = [];
    this.names = {};
    this.botIds = new Set();
    this.ledger = {};
    this.game = null;
    this.gameNo = 0;
    this.dealerId = null;
    this.hostId = null;
    this.chat = [];
    this.clips = new Map(); // voice notes, by message number
    this.turnMs = 0;
    this.turnNo = 0;
  }

  find(id) { return this.players.find((p) => p.id === id); }
  playing() { return !!this.game && !this.game.over; }

  join({ name, token, bot = false }) {
    let p = token && this.players.find((x) => x.token === token);
    if (!p) {
      const n = clean(name, 16);
      if (!n) return { error: 'Enter your name.' };
      // someone who pressed Leave and comes back under the same name gets their seat and points back
      p = this.players.find((x) => x.left && x.name === n);
      if (!p) {
        if (this.players.length >= MAX_PLAYERS) {
          const ask = this.players.some((x) => x.bot) ? ' Ask the host to remove a computer player.' : '';
          return { error: `This table is full (6 players).${ask}` };
        }
        // a name used before keeps its points, but never passes between a person and a computer player
        const gone = Object.keys(this.names).find((id) => this.names[id] === n && !this.find(id) && this.botIds.has(id) === bot);
        p = { id: gone || this.newId(), token: this.newId() + this.newId(), name: n, bot };
        if (bot) this.botIds.add(p.id);
        // two friends with the same name get a number
        for (let k = 2; !gone && Object.values(this.names).includes(p.name); k++) p.name = `${n.slice(0, 13)} ${k}`;
        this.players.push(p);
        this.names[p.id] = p.name;
      }
    }
    p.left = false;
    p.online = true;
    p.offlineMs = 0;
    if (!this.hostId && !p.bot) this.hostId = p.id;
    return { player: p };
  }

  // The host fills a seat with a computer player. One that joins mid-game is dealt in next time.
  addBot(by) {
    if (by !== this.hostId) return { error: `Only ${this.find(this.hostId)?.name || 'the host'} can add a computer player.` };
    const taken = new Set(this.players.map((p) => p.name));
    let n = 1;
    while (taken.has(`Bot ${n}`)) n++;
    const res = this.join({ name: `Bot ${n}`, bot: true });
    return res.error ? res : { ok: true };
  }

  setOnline(id, online) {
    const p = this.find(id);
    if (!p) return;
    p.online = online;
    if (online) p.offlineMs = 0;
  }

  handle(id, m) {
    const p = this.find(id);
    if (!p || !m) return;
    let res = { ok: true };
    const g = this.game;
    if (m.t === 'start') res = this.start(id, m);
    else if (m.t === 'draw' && g) res = draw(g, id, m.from === 'open' ? 'open' : 'stock');
    else if (m.t === 'discard' && g) res = discard(g, id, m.card);
    else if (m.t === 'declare' && g) res = declare(g, id, m.finish, m.groups);
    else if (m.t === 'end') res = this.end(id);
    else if (m.t === 'say') res = this.say(p, m);
    else if (m.t === 'voice') res = this.voice(p, m);
    else if (m.t === 'clip') { this.sendClip(p.id, m.n); return; }
    else if (m.t === 'remove') res = this.remove(id, m.id);
    else if (m.t === 'addbot') res = this.addBot(id);
    else if (m.t === 'leave') res = this.leave(p);
    else return;
    if (res.error) this.send(id, { t: 'error', msg: res.error, ...(m.t === 'voice' && { voice: true }) });
    else {
      if (m.t === 'declare' && !res.won) this.send(id, { t: 'error', msg: `Wrong declaration. ${res.why} You are out of this game.` });
      if (m.t === 'voice') this.send(id, { t: 'sent' });
      this.book();
      this.broadcast();
    }
  }

  start(id, m) {
    if (this.playing()) return { error: 'A game is already running.' };
    const host = this.find(this.hostId);
    if (id !== this.hostId && host?.online) return { error: `Only ${host.name} can start the game.` };
    const seats = this.players.filter((p) => p.online).map((p) => p.id);
    if (seats.length < 2) return { error: 'You need at least 2 players.' };
    // random first dealer, then it moves to the next seat
    const last = seats.indexOf(this.dealerId);
    let dealer = this.dealerId === null ? Math.floor(this.rnd() * seats.length) : (last + 1) % seats.length;
    let deck;
    if (this.preview && m.deck) { deck = m.deck; dealer = seats.length - 1; }
    this.dealerId = seats[dealer];
    this.game = newGame({ seats, dealer, rnd: this.rnd, deck });
    this.gameNo++;
    this.turnMs = 0;
    return { ok: true };
  }

  end(id) {
    if (!this.playing()) return { error: 'No game is running.' };
    if (id !== this.hostId) return { error: `Only ${this.find(this.hostId)?.name || 'the host'} can end the game.` };
    return abandon(this.game, id);
  }

  say(p, m) {
    const emoji = EMOJI.includes(m.emoji) ? m.emoji : null;
    const text = emoji || clean(m.text, 80);
    if (!text) return { error: 'Type a message first.' };
    const to = this.audience(p, m.to);
    if (to === false) return { error: NOBODY };
    this.post({ id: p.id, text }, to);
    return { ok: true };
  }

  // Who a message is for: null for everyone, or the chosen players. False if none of them is
  // here, so that something meant for one person never goes to the whole table instead.
  audience(p, to) {
    if (to === undefined || to === null) return null;
    const ids = Array.isArray(to) ? [...new Set(to)].filter((id) => id !== p.id && this.find(id)) : [];
    return ids.length ? ids : false;
  }

  post(message, to) {
    const c = { n: (this.chat.at(-1)?.n || 0) + 1, ...message, ...(to && { to }) };
    this.chat.push(c);
    while (this.chat.length > 20) this.clips.delete(this.chat.shift().n);
    return c;
  }

  voice(p, m) {
    if (!m.audio?.length || m.audio.length > VOICE_MAX) return { error: 'A voice note can be up to 20 seconds.' };
    const to = this.audience(p, m.to);
    if (to === false) return { error: NOBODY };
    const c = this.post({ id: p.id, voice: Math.max(1, Math.round(m.audio.length / VOICE_RATE)) }, to);
    this.clips.set(c.n, m.audio);
    while (this.clips.size > CLIPS_KEPT) this.forget(this.clips.keys().next().value);
    // the sound goes out ahead of the news of it, so it is there to play at once
    for (const q of this.players) if (q.online && !q.bot && q.id !== p.id && reads(c, q.id)) this.send(q.id, { t: 'clip', n: c.n, audio: m.audio });
    return { ok: true };
  }

  sendClip(id, n) {
    const c = this.chat.find((x) => x.n === n);
    const audio = c && reads(c, id) && this.clips.get(c.n);
    this.send(id, audio ? { t: 'clip', n, audio } : { t: 'error', msg: 'That voice note is no longer available.' });
  }

  forget(n) {
    this.clips.delete(n);
    const c = this.chat.find((x) => x.n === n);
    if (c) c.gone = true;
  }

  clipBytes() { return [...this.clips.values()].reduce((sum, a) => sum + a.length, 0); }
  dropClips() { for (const n of [...this.clips.keys()]) this.forget(n); }

  remove(by, id) {
    const p = this.find(id);
    if (by !== this.hostId || !p || (p.online && !p.bot)) return { error: 'Only the host can remove a computer player or someone who is offline.' };
    if (this.playing() && this.game.seats.includes(id)) return { error: 'Wait until this game ends.' };
    this.players = this.players.filter((x) => x !== p);
    return { ok: true };
  }

  // Leaving mid-game is the same as going offline: the app plays on, then drops the player.
  leave(p) {
    if (this.playing() && this.game.seats.includes(p.id)) Object.assign(p, { online: false, left: true });
    else this.players = this.players.filter((x) => x !== p);
    if (this.hostId === p.id) this.hostId = this.players.find((x) => x.online && !x.bot)?.id ?? null;
    return { ok: true };
  }

  book() {
    const g = this.game;
    if (g?.over && !g.booked) {
      addToLedger(this.ledger, g.transfers);
      g.booked = true;
      this.players = this.players.filter((p) => !p.left);
    }
  }

  // Called about twice a second. Plays for offline players and drops them after 2.5 minutes.
  tick(ms) {
    const host = this.find(this.hostId);
    if (host && !host.online) {
      const next = this.players.find((p) => p.online && !p.bot);
      host.hostAway = (host.hostAway || 0) + ms;
      if (next && host.hostAway > 60000) { this.hostId = next.id; this.broadcast(); }
    } else if (host) host.hostAway = 0;

    const g = this.game;
    if (!this.playing()) return;
    if (!this.players.some((p) => p.online && !p.bot)) return; // nobody watching: pause
    let changed = false;
    for (const id of stillIn(g)) {
      const p = this.find(id);
      if (p.online || g.over) continue;
      p.offlineMs += ms;
      if (p.offlineMs >= DROP_AFTER_MS) { dropOffline(g, id); changed = true; }
    }
    if (g.turnNo !== this.turnNo) { this.turnNo = g.turnNo; this.turnMs = 0; }
    this.turnMs += ms;
    const cur = this.find(g.turn);
    if (!g.over && cur?.bot) {
      if (this.botMove(g, cur.id)) changed = true;
    } else if (!g.over && cur && !cur.online && this.turnMs >= 4000) {
      if (g.drawn === null) draw(g, cur.id, 'stock');
      discard(g, cur.id, g.drawn);
      changed = true;
    }
    if (changed) { this.book(); this.broadcast(); }
  }

  // One half of a computer player's turn, when it is time for it. It is handed the same
  // view of the game as a person in that seat.
  botMove(g, id) {
    const taking = g.drawn === null;
    if (this.turnMs < (taking ? BOT_TAKES_AT : BOT_THROWS_AT)) return false;
    try {
      if (taking) return !!draw(g, id, takeFrom(view(g, id))).ok || !!draw(g, id, 'stock').ok;
      const move = finishTurn(view(g, id));
      const res = move.declare ? declare(g, id, move.declare.finish, move.declare.groups) : discard(g, id, move.discard);
      if (res.ok) return true;
    } catch (err) {
      console.error(err);
    }
    // a fault in the computer's thinking must not stop the game
    if (g.drawn === null) draw(g, id, 'stock');
    return !!discard(g, id, g.drawn).ok;
  }

  state(id) {
    return {
      t: 'state',
      room: this.code,
      you: id,
      hostId: this.hostId,
      gameNo: this.gameNo,
      players: this.players.map((p) => ({ id: p.id, name: p.name, online: !!p.online, ...(p.bot && { bot: true }) })),
      names: this.names,
      ledger: this.ledger,
      chat: this.chat.filter((c) => reads(c, id)),
      game: this.game ? view(this.game, id) : null,
    };
  }

  broadcast() {
    for (const p of this.players) if (p.online && !p.bot) this.send(p.id, this.state(p.id));
  }
}
