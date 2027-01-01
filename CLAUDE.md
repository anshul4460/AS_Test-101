# Paplooed: notes for Claude Code

A 21-card Paplu game for 2 to 6 players, each on their own phone. Part of the owner's "Tech tools" project.

- Live game: https://paplooed.onrender.com (Render free web service, deploys `main` automatically)
- Rules as built: [RULES.md](RULES.md). Setup and file map: [README.md](README.md)
- Private practice preview: https://claude.ai/artifact/SccYAYT31A7rqv6mokLsM6 (its `index.html` is `public/preview.html`; update it when files in `public/` change)

## Working on it

- `npm install`, `npm test`, `npm start` (port 3000 unless `PORT` is set). No build step.
- `rules.js`, `game.js`, `room.js`, `bot.js` and `voice.js` in `public/` are shared by the server and the browser.
- The computer player (`bot.js`) is given only `view()` of the game, never another hand or the deck. Keep it that way.
- A new file in `public/` must also be added to `FILES` in `server.js`.
- The in-game How to play guide is `public/help.js`. When a rule or score changes, update it and `RULES.md`. It reads most amounts from `rules.js`; the card values, rounding and offline rules are written out in words. `test/help.test.js` checks its examples.
- Check screen changes on small phones (from 320x568) as well as larger ones.

## Design

Checked against [Web Interface Guidelines](https://github.com/vercel-labs/web-interface-guidelines) (Vercel, MIT) and the [frontend-design skill](https://github.com/anthropics/skills/tree/main/skills/frontend-design) (Anthropic, Apache 2.0).

Keep: all 21 cards in a semicircle that can be rearranged, with the neighbours growing while a card is moved; large card faces; the value cards and the last thrown card always in view (owner's requirements); pop-ups sit over the opponents' names for that reason.

## Before pushing

- A push to `main` restarts the live server. Open tables, points and voice notes are lost, so tell the owner first.
- For notes or docs only, put `[skip render]` in the commit message so nothing restarts.
- After a deploy, look at the live page itself. On 1 January Render marked a deploy successful while the old version was still served 5 minutes later; an empty commit redeploy fixed it (cause not known).
- The Claude cloud browser cannot open WebSockets, so it loads the home screen but cannot open a table. Test live play in another browser.

## Where things stand (1 January 2027)

Live from 1 January: computer players (owner asked for 2 to 6 player games against the computer). The practice preview has them too. Names (Bot 1), one difficulty level and the Change players button after a game were Claude's choices. In test games a computer-only table finishes in about 4 to 6 turns each, so an easier level may be wanted.

Live code: put live on 31 December are the How to play guide, points wording in place of pay and owe, and the joker label spelled out ("All Sevens"), on top of the design refresh of 27 December, Paplu Up and Paplu Down as jokers, voice notes and the reconnect fix. Voice notes and sounds have been tested only in a simulated phone browser.

Also live from 31 December, later that evening: card points score a tenth, the wrong-declaration penalty is 20, the offline drop is 13 and totals are no longer rounded.

Live from 1 January: the suits are drawn shapes (`SHAPES` in `public/app.js`), bigger than the old text symbols, and the open card's joker mark sits bottom-right. Earlier that evening the live server returned 502 for a while; redeploying with an empty commit fixed it (cause not known).

Play Store: the steps were explained to the owner on 29 December; the owner said to hold that work for now.

The owner may ask for more scoring changes, possibly by line number from the list below. Change no other amounts unless they do.

1. A, K, Q, J, 10 are 10 each; 2 to 9 count their number
2. Jokers are 0: every card of the cut number, plus Paplu Up and Paplu Down
3. Loser with fewer than 3 pure sequences: everything outside the pure ones counts
4. Loser with 3 or more: only cards outside every group count (pairs are not groups: Claude's choice)
5. The card count is capped at 130, then scores a tenth, a 5 rounding down (owner, 31 December): 13 at most. The winner gives no card points

Value cards are in the cut suit. Anyone still in the game who holds them is paid by each other player (one / two / three held):

6. Paplu: 3 / 7
7. Paplu Up: 2 / 5 / 10
8. Paplu Down: 2 / 5 / 10
9. All three together: 10 (two of each: 30), instead of the separate points

Penalties and totals:

10. Wrong declaration: give 20 to each other player (owner, 31 December)
11. Dropped after 2.5 minutes offline: give 13 to the winner (Claude's choice: the card maximum)
12. A player dropped for being offline still pays value points but gets none (owner's answer in the rules form). A wrong declarer neither pays nor gets them (Claude's choice)
13. Host ends a game midway: nothing is scored
14. The points grid nets what two players owe each other
15. Totals are the exact sums, no longer rounded to 10 (Claude's reading of the owner's answer of 31 December)

Amounts on lines 6 to 9 were accepted by the owner in the rules form.
