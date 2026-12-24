import { isWild } from '../public/rules.js';

// card('7H') or card('7H', 1) for the second deck's copy
const R = { A: 1, J: 11, Q: 12, K: 13 };
export function card(s, deck = 0) {
  const suit = 'SHDC'.indexOf(s.at(-1));
  const rank = R[s.slice(0, -1)] || Number(s.slice(0, -1));
  return deck * 52 + suit * 13 + rank - 1;
}
export function cards(text) {
  const seen = {};
  return text.trim().split(/\s+/).map((s) => { seen[s] = (seen[s] ?? -1) + 1; return card(s, seen[s]); });
}
export const hand = (...groups) => {
  const all = cards(groups.join(' '));
  let at = 0;
  return { all, groups: groups.map((g) => all.slice(at, (at += g.trim().split(/\s+/).length))) };
};

// A random hand that wins: at least three pure sequences, everything else grouped, jokers included.
export function randomWin(rnd) {
  const int = (n) => Math.floor(rnd() * n);
  for (;;) {
    const cut = int(52);
    const wildRank = (cut % 13) + 1;
    const jokerTypes = [...Array(52).keys()].filter((t) => isWild(t, cut));
    const used = new Array(52).fill(0);
    used[cut] = 1; // the cut card itself is out of play
    const groups = [];
    let size = 0;
    const take = (types) => types.map((t) => (used[t] < 3 ? used[t]++ * 52 + t : null));
    for (let tries = 0; size < 21 && tries < 200; tries++) {
      const before = [...used];
      const pure = groups.length < 3;
      const kind = pure ? int(5) === 0 ? 'triple' : 'pure' : ['pure', 'triple', 'run', 'run', 'set', 'set', 'jokers'][int(7)];
      const s = int(4);
      const jokers = () => { const open = jokerTypes.filter((t) => used[t] < 3); return open.length ? open[int(open.length)] : null; };
      let group;
      if (kind === 'triple') { const t = int(52); group = take([t, t, t]); }
      else if (kind === 'jokers') group = [jokers(), jokers(), jokers()].map((t) => (t === null ? null : take([t])[0]));
      else if (kind === 'set') {
        const r = int(13);
        const len = 3 + int(2);
        const natural = [0, 1, 2, 3].sort(() => rnd() - 0.5).slice(0, 1 + int(len)).map((x) => x * 13 + r);
        if (r + 1 === wildRank) group = [null];
        else { group = take(natural); while (group.length < len) { const t = jokers(); group.push(t === null ? null : take([t])[0]); } }
      } else {
        const len = 3 + int(kind === 'pure' ? 4 : 3);
        const lo = 1 + int(15 - len);
        const types = Array.from({ length: len }, (_, i) => s * 13 + ((lo + i) === 14 ? 1 : lo + i) - 1);
        const holes = kind === 'run' ? [...types.keys()].sort(() => rnd() - 0.5).slice(0, 1 + int(2)) : [];
        group = types.map((t, i) => { if (!holes.includes(i)) return take([t])[0]; const j = jokers(); return j === null ? null : take([j])[0]; });
      }
      const left = 21 - size - group.length;
      if (group.includes(null) || left < 0 || left === 1 || left === 2) { used.splice(0, 52, ...before); continue; }
      groups.push(group);
      size += group.length;
    }
    if (size === 21) return { cut, groups, all: groups.flat() };
  }
}
