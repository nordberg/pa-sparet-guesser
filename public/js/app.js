import { rpc, select, deadlineFor, formatDate, formatCountdown, normalizeCity, score, esc, registerSW } from './common.js';

registerSW();

const $ = (id) => document.getElementById(id);
const form = $('guess-form');
const msg = $('form-msg');

let state = { currentRound: null, rounds: [], guesses: [], seasonEnded: false };
let timer;

const LS_NAME = 'ps:name';
const LS_REVEALED = 'ps:revealed';
const ownKey = (date, name) => `ps:guess:${date}:${name.trim().toLowerCase()}`;

function lsGet(k) { try { return localStorage.getItem(k); } catch { return null; } }
function lsSet(k, v) { try { localStorage.setItem(k, v); } catch { /* ignore */ } }

// Episodes whose results the player has chosen to reveal. Past episodes stay
// hidden by default so nobody gets last week's destinations spoiled while
// guessing this week's.
function revealedDates() {
  try {
    const raw = JSON.parse(lsGet(LS_REVEALED) || '[]');
    return new Set(Array.isArray(raw) ? raw.filter((d) => typeof d === 'string') : []);
  } catch {
    return new Set();
  }
}

function setRevealed(date, reveal) {
  const dates = revealedDates();
  if (reveal) dates.add(date); else dates.delete(date);
  lsSet(LS_REVEALED, JSON.stringify([...dates]));
}

async function load() {
  try {
    const [currentRound, rounds, guesses, seasonEnded] = await Promise.all([
      rpc('current_round_date'),
      select('rounds', 'select=*'),
      rpc('list_guesses'),
      rpc('is_season_ended').catch(() => false),
    ]);
    state = { currentRound, rounds, guesses, seasonEnded: Boolean(seasonEnded) };
    render();
  } catch (e) {
    $('this-week').innerHTML = `<span class="error">Kunde inte ladda: ${esc(e.message)}</span>`;
    $('leaderboard').innerHTML = '';
    $('history').innerHTML = '';
  }
}

function render() {
  renderHeader();
  renderGuessLock();
  renderThisWeek();
  renderLeaderboard();
  renderHistory();
  renderPlayersList();
  prefillOwn();
}

function renderHeader() {
  clearInterval(timer);
  if (state.seasonEnded) {
    $('countdown-label').textContent = 'Säsongen är avslutad';
    $('round-date').textContent = 'Tack för den här säsongen!';
    $('countdown').textContent = '🏆 Slutställning';
    return;
  }
  const d = state.currentRound;
  $('countdown-label').textContent = 'Nästa avgång';
  $('round-date').textContent = `${formatDate(d)} kl. 20:00`;
  const deadline = deadlineFor(d);
  const tick = () => {
    const left = deadline - Date.now();
    $('countdown').textContent = formatCountdown(left);
    if (left <= 0) { clearInterval(timer); setTimeout(load, 2000); }
  };
  tick();
  timer = setInterval(tick, 1000);
}

function renderGuessLock() {
  const locked = state.seasonEnded;
  $('season-closed').hidden = !locked;
  form.hidden = locked;
  $('guess-hint').hidden = locked;
  $('week-card').hidden = locked;
  $('guess-card').classList.toggle('is-locked', locked);
}

function renderThisWeek() {
  const mine = (lsGet(LS_NAME) || '').trim().toLowerCase();
  const list = state.guesses.filter((g) => g.air_date === state.currentRound);
  if (!list.length) {
    $('this-week').innerHTML = '<span class="muted">Ingen har stämplat sin biljett än. Bli först!</span>';
    return;
  }
  $('this-week').innerHTML = list.map((g) => {
    const isMe = g.player.trim().toLowerCase() === mine;
    const own = isMe ? JSON.parse(lsGet(ownKey(g.air_date, g.player)) || 'null') : null;
    const detail = own ? `<small>${esc(own.city1)} · ${esc(own.city2)} · ${esc(own.city3)}</small>` : '<small>förseglad ✉️</small>';
    return `<span class="chip${isMe ? ' me' : ''}"><b>${esc(g.player)}</b>${detail}</span>`;
  }).join('');
}

function answersFor(date) {
  const r = state.rounds.find((x) => x.air_date === date);
  if (!r || !(r.answer1 || r.answer2 || r.answer3)) return null;
  return [r.answer1, r.answer2, r.answer3];
}

function usedCitiesThisSeason() {
  const used = new Set();
  for (const r of state.rounds) {
    if (r.air_date >= state.currentRound) continue;
    for (const a of [r.answer1, r.answer2, r.answer3]) {
      const n = normalizeCity(a);
      if (n) used.add(n);
    }
  }
  return used;
}

function findUsedCities(cities) {
  const used = usedCitiesThisSeason();
  const seen = new Set();
  const hits = [];
  for (const raw of cities) {
    const city = raw.trim();
    const norm = normalizeCity(city);
    if (!norm || !used.has(norm) || seen.has(norm)) continue;
    seen.add(norm);
    hits.push(city);
  }
  return hits;
}

function formatListSv(items) {
  if (items.length <= 1) return items[0] || '';
  return `${items.slice(0, -1).join(', ')} och ${items[items.length - 1]}`;
}

function renderLeaderboard() {
  const ended = state.seasonEnded;
  $('board-card').classList.toggle('final-standing', ended);
  $('board-title').textContent = ended ? '🏆 Slutställning' : 'Topplista';
  $('board-hint').textContent = ended
    ? 'Slutresultat för säsongen. 1 poäng per rätt stad.'
    : '1 poäng per rätt stad. Ordningen spelar ingen roll.';

  const table = new Map();
  for (const g of state.guesses) {
    if (g.sealed) continue;
    const ans = answersFor(g.air_date);
    if (!ans) continue;
    const key = g.player.trim().toLowerCase();
    const row = table.get(key) || { name: g.player, points: 0, rounds: 0, best: 0 };
    const s = score(g, ans);
    row.points += s.total;
    row.rounds += 1;
    row.best = Math.max(row.best, s.total);
    table.set(key, row);
  }
  const rows = [...table.values()].sort((a, b) => b.points - a.points || b.best - a.best || a.name.localeCompare(b.name, 'sv'));
  const podium = $('final-podium');
  if (!rows.length) {
    podium.hidden = true;
    podium.innerHTML = '';
    $('leaderboard').innerHTML = '<span class="muted">Inga poäng än. Vänta tills första facit är inne.</span>';
    return;
  }

  if (ended) {
    const topScore = rows[0].points;
    const winners = rows.filter((r) => r.points === topScore);
    const label = winners.length > 1 ? 'Delad vinst' : 'Säsongens vinnare';
    const names = winners.map((w) => esc(w.name)).join(' & ');
    podium.hidden = false;
    podium.innerHTML = `<div class="winner-banner">
      <div class="winner-label">${label}</div>
      <div class="winner-names">🥇 ${names}</div>
      <div class="winner-score">${topScore} poäng</div>
    </div>`;
  } else {
    podium.hidden = true;
    podium.innerHTML = '';
  }

  const medal = ['🥇', '🥈', '🥉'];
  let rank = 0, prev = null;
  $('leaderboard').innerHTML = `<table class="board">
    <thead><tr><th></th><th>Namn</th><th class="num">Poäng</th><th class="num">Bästa</th><th class="num">Omg.</th></tr></thead>
    <tbody>${rows.map((r, i) => {
      if (r.points !== prev) { rank = i; prev = r.points; }
      return `<tr><td>${medal[rank] || rank + 1}</td><td>${esc(r.name)}</td><td class="num"><b>${r.points}</b></td><td class="num">${r.best}</td><td class="num">${r.rounds}</td></tr>`;
    }).join('')}</tbody></table>`;
}

function renderSpoiler(date) {
  return `<article class="card round spoiler-card">
    <h3>${esc(formatDate(date))}</h3>
    <div class="spoiler">
      <p><span class="spoiler-icon" aria-hidden="true">🙈</span> Resultatet från det här avsnittet är dolt så att du kan gissa vidare utan spoilers.</p>
      <button type="button" class="btn secondary" data-reveal="${date}" aria-label="Visa resultatet för ${esc(formatDate(date))}">Jag har sett avsnittet – visa resultat</button>
    </div>
  </article>`;
}

function renderHistory() {
  const dates = new Set([
    ...state.guesses.filter((g) => !g.sealed).map((g) => g.air_date),
    ...state.rounds.filter((r) => r.air_date < state.currentRound).map((r) => r.air_date),
  ]);
  const sorted = [...dates].sort().reverse();
  if (!sorted.length) {
    $('history').innerHTML = '<div class="card"><span class="muted">Inga avgångar än. Det här blir historiskt.</span></div>';
    return;
  }
  const revealed = revealedDates();
  $('history').innerHTML = sorted.map((date) => {
    const ans = answersFor(date);
    const gs = state.guesses.filter((g) => g.air_date === date && !g.sealed);
    // Nothing to spoil yet, so there is no reason to hide anything.
    if (!ans && !gs.length) {
      return `<article class="card round">
        <h3>${esc(formatDate(date))}</h3>
        <p class="muted">Ingen gissade den här veckan och facit är inte inlagt än.</p>
      </article>`;
    }
    // Keep the result out of the DOM completely until the player opts in.
    if (!revealed.has(date)) return renderSpoiler(date);
    const scored = gs.map((g) => ({ g, s: ans ? score(g, ans) : null }))
      .sort((a, b) => (b.s?.total ?? 0) - (a.s?.total ?? 0));
    const top = scored.length && scored[0].s?.total ? scored[0].s.total : 0;
    const answerHtml = ans
      ? `<ol class="answers">${ans.map((a) => `<li>${esc(a || '?')}</li>`).join('')}</ol>`
      : '<p class="muted">Facit är inte inlagt än.</p>';
    const rows = scored.map(({ g, s }) => {
      const cls = (i) => (!s ? '' : s.perCity[i] ? 'hit' : 'miss');
      const crown = s && top > 0 && s.total === top ? ' 👑' : '';
      return `<tr>
        <td><b>${esc(g.player)}</b>${crown}</td>
        <td class="${cls(0)}">${esc(g.city1)}</td>
        <td class="${cls(1)}">${esc(g.city2)}</td>
        <td class="${cls(2)}">${esc(g.city3)}</td>
        <td class="num">${s ? `<b>${s.total}</b>` : '–'}</td>
      </tr>`;
    }).join('');
    return `<article class="card round">
      <div class="round-head">
        <h3>${esc(formatDate(date))}</h3>
        <button type="button" class="link hide-results" data-conceal="${date}">Dölj resultat</button>
      </div>
      ${answerHtml}
      ${gs.length ? `<div class="scroll"><table class="guesses">
        <thead><tr><th>Namn</th><th>1</th><th>2</th><th>3</th><th class="num">P</th></tr></thead>
        <tbody>${rows}</tbody></table></div>` : '<p class="muted">Ingen gissade den här veckan.</p>'}
    </article>`;
  }).join('');
}

$('history').addEventListener('click', (e) => {
  const reveal = e.target.closest('[data-reveal]');
  const conceal = e.target.closest('[data-conceal]');
  if (reveal) {
    setRevealed(reveal.dataset.reveal, true);
    renderHistory();
  } else if (conceal) {
    setRevealed(conceal.dataset.conceal, false);
    renderHistory();
  }
});

function renderPlayersList() {
  const names = [...new Map(state.guesses.map((g) => [g.player.trim().toLowerCase(), g.player])).values()];
  $('players').innerHTML = names.map((n) => `<option value="${esc(n)}">`).join('');
}

function prefillOwn() {
  const nameInput = form.elements.player;
  if (!nameInput.value) nameInput.value = lsGet(LS_NAME) || '';
  fillCitiesFor(nameInput.value);
}

function fillCitiesFor(name) {
  if (!name || !state.currentRound) return;
  const own = JSON.parse(lsGet(ownKey(state.currentRound, name)) || 'null');
  if (own) {
    form.elements.city1.value = own.city1;
    form.elements.city2.value = own.city2;
    form.elements.city3.value = own.city3;
    $('submit-btn').textContent = 'Uppdatera biljetten';
  } else {
    $('submit-btn').textContent = 'Stämpla biljetten';
  }
}

form.elements.player.addEventListener('change', (e) => fillCitiesFor(e.target.value));

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (state.seasonEnded) {
    msg.className = 'msg error';
    msg.textContent = 'Säsongen är avslutad. Det går inte att gissa just nu.';
    return;
  }
  const f = Object.fromEntries(new FormData(form));
  const repeated = findUsedCities([f.city1, f.city2, f.city3]);
  if (repeated.length) {
    const list = formatListSv(repeated);
    const text = repeated.length === 1
      ? `${list} har redan varit med i ett avsnitt den här säsongen.`
      : `${list} har redan varit med i avsnitt den här säsongen.`;
    if (!confirm(`Obs! ${text}\n\nVill du skicka in din gissning ändå?`)) {
      msg.className = 'msg warn';
      msg.textContent = `⚠️ ${text} Ändra staden eller skicka in igen om du vill gissa ändå.`;
      return;
    }
  }
  const btn = $('submit-btn');
  btn.disabled = true;
  msg.className = 'msg';
  msg.textContent = 'Stämplar…';
  try {
    const date = await rpc('submit_guess', {
      p_player: f.player.trim(),
      p_city1: f.city1.trim(),
      p_city2: f.city2.trim(),
      p_city3: f.city3.trim(),
    });
    lsSet(LS_NAME, f.player.trim());
    lsSet(ownKey(date, f.player), JSON.stringify({ city1: f.city1.trim(), city2: f.city2.trim(), city3: f.city3.trim() }));
    msg.className = 'msg ok';
    msg.textContent = `Biljetten är stämplad för ${formatDate(date)}. Lycka till! 🎫`;
    await load();
  } catch (err) {
    msg.className = 'msg error';
    msg.textContent = err.message;
  } finally {
    btn.disabled = false;
  }
});

document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });

load();
