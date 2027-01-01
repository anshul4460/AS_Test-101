# Paplooed

21-card Paplu for 2 to 6 players, each on their own phone. Rules: [RULES.md](RULES.md).

## Put it online (free)

The code is in this repository. You need a free [Render](https://render.com) account to run it.

**1. Run it on Render**

1. Sign up at [render.com](https://render.com) with your GitHub account.
2. In the [dashboard](https://dashboard.render.com), choose **New > Blueprint**.
3. **Connect** this repository, then choose **Deploy Blueprint**. The settings come from `render.yaml`.
4. Open the address Render gives you (it ends in `onrender.com`).

**2. Play**

Enter your name, **Create a table**, then **Copy invite link** and send it to your friends. Or choose **Play with computer** and add up to 5 computer players.

## Limits of the free plan

- The server sleeps after 15 minutes with no activity and takes about a minute to wake ([Render's notes](https://render.com/docs/free)).
- It keeps no files. When it sleeps, restarts or is updated, open tables and the points grid are lost.

## Run it on your own computer

Needs [Node.js](https://nodejs.org) 20 or newer.

```
npm install
npm start      # then open http://localhost:3000
npm test       # checks the rules
```

`http://localhost:3000/preview.html` is the practice table against 1 to 5 computer players.

## What is where

| File | What it does |
|---|---|
| `public/rules.js` | The rules: groups, winning, points |
| `public/game.js` | One game, from deal to declaration |
| `public/help.js` | The How to play guide shown in the game |
| `public/bot.js` | The computer player |
| `public/room.js` | A table: seats, points grid, chat, offline and computer players |
| `server.js` | Holds the deck, so no phone ever receives another player's cards during a game |
| `public/index.html`, `app.js`, `style.css` | The phone screen |
| `public/preview.html`, `preview.js` | The practice table |
| `test/` | Rule and table tests |
