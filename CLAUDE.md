# Paplooed: notes for Claude Code

A 21-card Paplu game for 2 to 6 players, each on their own phone. Part of the owner's "Tech tools" project.

- Live game: https://paplooed.onrender.com (Render free web service, deploys `main` automatically)
- Rules as built: [RULES.md](RULES.md). Setup and file map: [README.md](README.md)
- Private practice preview: https://claude.ai/artifact/SccYAYT31A7rqv6mokLsM6 (its `index.html` is `public/preview.html`; update it when files in `public/` change)

## Working on it

- `npm install`, `npm test`, `npm start` (port 3000 unless `PORT` is set). No build step.
- `rules.js`, `game.js`, `room.js` and `voice.js` in `public/` are shared by the server and the browser.
- A new file in `public/` must also be added to `FILES` in `server.js`.
- Check screen changes on small phones (from 320x568) as well as larger ones.

## Before pushing

- A push to `main` restarts the live server. Open tables, points and voice notes are lost, so tell the owner first.
- For notes or docs only, put `[skip render]` in the commit message so nothing restarts.

## Where things stand (27 December 2026)

Live code: commit `593d795` (Paplu Up and Paplu Down are jokers, voice notes, reconnect fix). Voice notes and sounds have been tested only in a simulated phone browser.

The owner is checking the scoring and will say what to change, possibly by line number from the list below. Change no amounts until they do.

1. A, K, Q, J, 10 are 10 each; 2 to 9 count their number
2. Jokers are 0: every card of the cut number, plus Paplu Up and Paplu Down
3. Loser with fewer than 3 pure sequences: everything outside the pure ones counts
4. Loser with 3 or more: only cards outside every group count (pairs are not groups: Claude's choice)
5. Most a loser pays for cards: 130. The winner pays no card points

Value cards are in the cut suit. Anyone still in the game who holds them is paid by each other player (one / two / three held):

6. Paplu: 3 / 7
7. Paplu Up: 2 / 5 / 10
8. Paplu Down: 2 / 5 / 10
9. All three together: 10 (two of each: 30), instead of the separate points

Penalties and totals:

10. Wrong declaration: pay 200 to each other player
11. Dropped after 2.5 minutes offline: pay 130 to the winner (amount is Claude's choice)
12. A player who is out neither pays nor gets value points (Claude's choice)
13. Host ends a game midway: nothing is scored
14. The points grid nets what two players owe each other
15. Totals round to the nearest 10 (ending 1 to 5 down, 6 to 9 up); amounts inside the grid are not rounded (Claude's choice)

Amounts on lines 6 to 9 were accepted by the owner in the rules form.

### Known mismatch to fix with the next change

In the rules form the owner answered that players who dropped still pay value-card points. `finishGame` in `public/game.js` only charges players still in the game.
