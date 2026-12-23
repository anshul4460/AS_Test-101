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
