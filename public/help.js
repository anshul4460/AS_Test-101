// The How to play pages. Cards are written like 4S or 10H and drawn as they look in play,
// with 7♥ as the example cut card. Amounts come from rules.js, so they follow the scoring.
// Change the words here whenever a rule changes.
import { TABLE, CAP, WRONG_PENALTY, DROP_PENALTY, DROP_AFTER_MS, cardScore } from './rules.js';

export const EXAMPLE_CUT = '7H';
const FACES = { A: 1, J: 11, Q: 12, K: 13 };
export const cardId = (text) => 'SHDC'.indexOf(text.at(-1)) * 13 + (FACES[text.slice(0, -1)] || Number(text.slice(0, -1))) - 1;

// some cards, the kind of group they make (which sets the colour of their line), and a caption
const show = (cards, kind, caption) =>
  `<figure><div data-cards="${cards}"${kind ? ` data-kind="${kind}"` : ''}></div><figcaption>${caption}</figcaption></figure>`;
const bonus = (name, row) => `<tr><th scope="row">${name}</th>${[1, 2, 3].map((n) => `<td>${row[n] ?? '–'}</td>`).join('')}</tr>`;
const minutes = DROP_AFTER_MS / 60000;

export const PAGES = [
  {
    id: 'basics',
    title: 'Basics',
    html: `
<p><b>Goal:</b> sort your 21 cards into groups and declare before anyone else.</p>
<ul>
  <li>2 to 6 players, 21 cards each, from 3 packs. The Joker cards that come in a pack are left out.</li>
  <li>Play goes anticlockwise: the player after you sits on your right.</li>
  <li>No friends free? Choose <b>Play with computer</b>, then <b>Add computer player</b> for up to 5. They see only their own cards.</li>
</ul>
<h3>Your turn</h3>
<ol>
  <li><b>Take</b> one card: the open card, or a hidden one from the <b>Deck</b>.</li>
  <li><b>Throw</b> one card: tap it, then <b>Throw</b>, or drag it onto the open card. It may be the one you just took.</li>
</ol>
<p class="note">If the Deck runs out, the thrown cards are shuffled into a new one.</p>
<h3>Jokers and value cards</h3>
<p>After the deal one card is turned up, the <b>cut card</b>. It stays out of play. Say it is 7♥:</p>
<div class="exrow">
  ${show('6H', '', 'Paplu Down')}
  ${show('7H', '', 'Paplu')}
  ${show('8H', '', 'Paplu Up')}
  ${show('7S 7D 7C', '', 'The other Sevens')}
</div>
<p>All of these are <b>jokers</b>: they can stand in for any card. The three Paplus are also <b>value cards</b>, which earn bonus points.</p>
<p class="note">Paplu Down and Up are one below and one above the cut card, in its suit. After King comes Ace.</p>`,
  },
  {
    id: 'groups',
    title: 'Groups',
    html: `
<p>A group is 3 or more cards. The line along the top of a card shows what kind it is in.</p>
<h3>Pure sequence <small>green line</small></h3>
<p>3 or more in a row, same suit, with no joker filling a gap. You need <b>3</b> of these to win by groups.</p>
<div class="exrow">
  ${show('4S 5S 6S', 'pure', 'In a row')}
  ${show('5D 6D 7D', 'pure', '7♦ sits as itself')}
  ${show('JC JC JC', 'tunnela', 'Same card 3 times (tunnela)')}
</div>
<p class="note">Ace goes low (A-2-3) or high (Q-K-A), never K-A-2.</p>
<h3>Sequence with a joker <small>striped blue</small></h3>
<p>In a row, same suit, with jokers filling the gaps.</p>
<div class="exrow">${show('9D 7C JD', 'run', '7♣ stands in for 10♦')}</div>
<h3>Set <small>striped blue</small></h3>
<p>3 or 4 of one number, all different suits. Jokers can fill in.</p>
<div class="exrow">${show('KS KH KD', 'set', 'Three Kings')}</div>
<p class="note">A thin grey line means the card is not in a group yet.</p>
<h3>Arranging your cards</h3>
<ul>
  <li><b>Drag</b> a card to move it. <b>Hold</b> a card to move its whole group.</li>
  <li>Tap cards, then <b>Group</b>. <b>Sort</b> arranges everything for you.</li>
  <li><b>Keep pure</b> holds finished pure sequences at the left or right end.</li>
</ul>`,
  },
  {
    id: 'winning',
    title: 'Winning',
    html: `
<p>After taking a card, tap the one you will throw, then <b>Declare</b>.</p>
<p>You win with <b>either</b> of these:</p>
<div class="way"><b>A. Groups.</b> All 21 cards in groups, at least <b>3 of them pure sequences</b>. More is fine, and 6 in a row counts as 2.</div>
<div class="way"><b>B. Pairs.</b> <b>8 pairs</b> of identical cards, such as two 9♠. The other 5 cards can be anything.
  <div class="exrow">${show('9S 9S', '', 'One pair')}</div>
</div>
<p>The app checks every way of grouping your cards, so how you laid them out doesn’t matter.</p>
<div class="way risk"><b>Wrong declaration:</b> you give ${WRONG_PENALTY} points to each other player, sit out the rest of that game and score nothing else from it. If only one player is left, they win.</div>
<p><b>Tip:</b> build your 3 pure sequences first. Until you have them, your other groups still count against you.</p>
<p class="note">The host can end a game midway. Nothing from it is scored.</p>`,
  },
  {
    id: 'points',
    title: 'Points',
    html: `
<h3>Card points</h3>
<p>When someone wins, each other player counts their own cards:</p>
<table>
  <tr><th scope="row">A, K, Q, J, 10</th><td>10 each</td></tr>
  <tr><th scope="row">2 to 9</th><td>their number</td></tr>
  <tr><th scope="row">Jokers</th><td>0</td></tr>
</table>
<ul>
  <li><b>Fewer than 3 pure sequences:</b> every card outside your pure ones counts.</li>
  <li><b>3 or more:</b> only cards outside every group count.</li>
</ul>
<p>Divide that count by 10 and give the winner that many points. A 5 rounds down and 6 rounds up: 35 is 3 points, 36 is 4. The most is <b>${cardScore(CAP)}</b>.</p>
<p class="note">The app groups your cards the cheapest way for you.</p>
<h3>Value card bonus</h3>
<p>Whoever holds these at the end, win or lose, gets points from <b>each</b> other player.</p>
<table>
  <tr><th scope="col">How many you hold</th><th scope="col">1</th><th scope="col">2</th><th scope="col">3</th></tr>
  ${bonus('Paplu (7♥)', TABLE.tiplu)}
  ${bonus('Paplu Up (8♥)', TABLE.paplu)}
  ${bonus('Paplu Down (6♥)', TABLE.jhiplu)}
</table>
<p class="note">Nobody can hold 3 Paplu: one of the three 7♥ is the cut card, out of play.</p>
<p>One of each together is a <b>marriage</b>: ${TABLE.marriage[1]} points, or ${TABLE.marriage[2]} for two marriages, in place of the separate points.</p>
<h3>Example</h3>
<p>Meera wins. Ravi has 3 pure sequences, with K♠, Q♣, J♦ and 6♠ outside any group. That counts 36, so he gives her <b>${cardScore(36)}</b> points. He also holds a Paplu, so she gives him <b>${TABLE.tiplu[1]}</b>. On balance Ravi gives Meera <b>${cardScore(36) - TABLE.tiplu[1]}</b>.</p>
<h3>Going offline</h3>
<p>The app plays your turns; come back in time and you carry on. After ${minutes} minutes you are dropped: you give <b>${DROP_PENALTY}</b> points to the winner, and still give value points but get none. Leaving mid-game counts the same.</p>
<h3>Totals</h3>
<p>The <b>Points</b> button shows who gives points to whom, and each player’s total. Points only, no money.</p>`,
  },
];
