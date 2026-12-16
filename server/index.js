// Serwer: statyczne pliki gry, WebSocket (kolejka, pokoje z kodem, mecze, timery).
// Bez kont – gracz podaje nazwę, a token w przeglądarce pozwala wrócić do meczu po odświeżeniu.
'use strict';
const http = require('http');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const { WebSocketServer } = require('ws');
const RULES = require('../shared/rules');
const CARDS = require('../shared/cards.json');
const STARTERS = require('../shared/starter-decks.json'); // talie startowe (dla gości)
const fs = require('fs');
const { newMatch, applyAction, view, DB } = require('./engine');
const { randomDeck, pickAction } = require('./bot');
const A = require('./accounts');

const PORT = Number(process.env.PORT) || 3000;
const TURN_MS = Number(process.env.TURN_MS) || 75_000;   // limit tury
const ORDER_MS = 30_000;                                   // czas na kolejność w ataku grupowym
const MULL_MS = 45_000;                                    // czas na wymianę kart
const RECONNECT_MS = 60_000;                               // ile czasu na powrót po rozłączeniu
const CHALLENGE_MS = 45_000;                               // ile czasu na odpowiedź na wyzwanie

const app = express();
// Grafiki kart mają w adresie ?v=<czas zmiany pliku>, więc przeglądarka może je trzymać bez końca:
// po podmianie grafiki zmienia się adres. Pozostałe obrazki (tła, ramki) – dzień.
app.use('/img/cards', express.static(path.join(__dirname, '..', 'public', 'img', 'cards'), { maxAge: '365d', immutable: true }));
app.use('/img', express.static(path.join(__dirname, '..', 'public', 'img'), { maxAge: '1d' }));
app.use(express.static(path.join(__dirname, '..', 'public')));
app.use('/shared', express.static(path.join(__dirname, '..', 'shared')));
app.get('/api/cards', (req, res) => res.json({ cards: CARDS, rules: RULES, starters: STARTERS }));
const ART_DIR = path.join(__dirname, '..', 'public', 'img', 'cards');
const normKey = (x) => String(x).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
// Wersja grafiki = skrót zawartości pliku (nie data, bo przy każdym wdrożeniu daty plików się zmieniają).
const ART_HASH = new Map();
function artVersion(f) {
  const file = path.join(ART_DIR, f);
  let st;
  try { st = fs.statSync(file); } catch { return '0'; }
  const sig = st.size + ':' + st.mtimeMs;
  const hit = ART_HASH.get(f);
  if (hit && hit.sig === sig) return hit.v;
  const v = crypto.createHash('md5').update(fs.readFileSync(file)).digest('hex').slice(0, 10);
  ART_HASH.set(f, { sig, v });
  return v;
}
// Grafika karty: plik w public/img/cards o nazwie równej id karty albo jej nazwie (png/jpg/webp/gif).
app.get('/api/cardart', (req, res) => {
  const map = {};
  let files = [];
  try { files = fs.readdirSync(ART_DIR); } catch { files = []; }
  for (const f of files) {
    const m = /^(.+).(png|jpe?g|webp|gif)$/i.exec(f);
    if (!m) continue;
    const key = normKey(m[1]);
    const url = '/img/cards/' + encodeURIComponent(f) + '?v=' + artVersion(f);
    for (const c of CARDS) {
      if (c.id === m[1] || normKey(c.name) === key || normKey(c.id) === key) map[c.id] = url;
    }
  }
  res.json(map);
});

app.get('/health', (req, res) => res.json({ ok: true, matches: matches.size, players: players.size }));
app.get('/api/ranking', (req, res) => res.json({ top: A.topRanked(20) }));

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });

const players = new Map(); // token -> gracz
const queue = [];          // gracze w kolejce do szybkiej gry
const rankedQueue = [];    // zalogowani gracze w kolejce rankingowej (tylko konta)
const rooms = new Map();   // kod pokoju -> gracz-host
const matches = new Map(); // id -> mecz

function send(ws, msg) {
  if (ws && ws.readyState === 1) ws.send(JSON.stringify(msg));
}

// ---------- konta, znajomi, obecność ----------
// Gracz online to ktoś z aktywnym gniazdem; może mieć kilka kart w pamięci o tym samym loginie.
// Zwraca gniazdo online o tym loginie; opcjonalny `pick` wybiera konkretne (np. to, które gra).
function playerOf(login, pick) {
  if (!login) return null;
  for (const p of players.values()) {
    if (p.ws && p.login && A.same(p.login, login) && (!pick || pick(p))) return p;
  }
  return null;
}
function friendsView(login) {
  const u = A.findUser(login);
  if (!u) return null;
  const friends = u.friends.map((f) => {
    const fu = A.findUser(f);
    const op = playerOf(f);
    const playing = playerOf(f, p => !!(p.match && !p.match.done));
    return { login: fu ? fu.login : f, avatar: fu ? fu.avatar : null, online: !!op, inMatch: !!playing };
  });
  return { t: 'friends', friends, inReq: u.inReq.slice(), outReq: u.outReq.slice() };
}
function pushFriends(login) {
  const view = friendsView(login);
  if (!view) return;
  for (const p of players.values()) if (p.ws && p.login && A.same(p.login, login)) send(p.ws, view);
}
// Zmiana obecności (połączenie, mecz, wyjście) – odświeżamy listy znajomych.
function presenceChanged(p) {
  if (!p || !p.login) return;
  const u = A.findUser(p.login);
  if (u) for (const f of u.friends) pushFriends(f);
}
function attachAccount(p, u) {
  const prev = p.login;
  p.login = u.login;
  p.avatar = u.avatar;
  p.name = u.login;
  if (prev) presenceChanged({ login: prev });
  presenceChanged(p);
}
function detachAccount(p) {
  const prev = p.login;
  p.login = null; p.avatar = null; p.name = 'Gracz';
  if (prev) presenceChanged({ login: prev });
}
// Widok dla podglądającego: perspektywa oglądanego znajomego razem z jego ręką (jak w Hearthstone).
// Ręka przeciwnika zostaje ukryta – view() podaje z niej tylko liczbę kart.
function spectatorView(st, seat) {
  return view(st, seat);
}
function stopWatching(p) {
  if (p.watching) p.watching.spectators.delete(p);
  p.watching = null;
}
function endChallenge(ch, msg) {
  clearTimeout(ch.timer);
  if (ch.from.outChal === ch) ch.from.outChal = null;
  if (ch.to.inChal === ch) ch.to.inChal = null;
  send(ch.from.ws, { t: 'challengeEnd', msg });
  send(ch.to.ws, { t: 'challengeEnd', msg });
}
// LP konta zalogowanego gracza (null dla gościa).
function lpOf(login) {
  const u = login ? A.findUser(login) : null;
  return u ? A.ratingOf(u).lp : null;
}
function cleanName(n) {
  const s = String(n || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 20);
  return s || 'Gracz';
}
function cleanDeck(d) {
  if (!d || typeof d !== 'object') return null;
  const deck = {
    name: String(d.name || 'Talia').slice(0, 30),
    faction: d.faction,
    school: d.school,
    cards: Array.isArray(d.cards) ? d.cards.map(String) : [],
    orb: d.orb == null ? null : String(d.orb),
  };
  const err = RULES.validateDeck(DB, deck);
  return err ? { error: err } : { deck };
}
// Gość gra wyłącznie taliami startowymi (porównanie: frakcja, szkoła, wieża i zestaw kart).
const deckKey = (d) => JSON.stringify([d.faction, d.school, d.orb || null, [...d.cards].sort()]);
const STARTER_KEYS = new Set(STARTERS.map(deckKey));
const isStarter = (d) => STARTER_KEYS.has(deckKey(d));
const GUEST_DECK_MSG = 'Gość może grać tylko taliami startowymi';
const EMOTES = ['hello', 'gg', 'wp', 'oops', 'threat', 'thanks', 'laugh', 'sorry'];
function broadcastEmote(m, seat, key) {
  for (const q of m.players) send(q.ws, { t: 'emote', seat, key });
}
const BOT_MS = 750;      // odstęp między ruchami bota (żeby było widać, co robi)
const BOT_ACTIONS_CAP = 60;
function startBotMatch(p, level, deck) {
  const bot = { token: 'bot', name: level === 'hard' ? 'Mistrz' : 'Trener', ws: null, deck: randomDeck(), match: null, seat: null, bot: true, level };
  startMatch(p, bot);
  const m = p.match;
  m.bot = { seat: bot.seat, level, actions: 0, turn: -1 };
  scheduleBot(m);
}
function scheduleBot(m) {
  clearTimeout(m.botTimer);
  if (!m.bot || m.done) return;
  const st = m.state;
  const seat = m.bot.seat;
  if (st.phase === 'over') return;
  const need = (st.phase === 'mulligan' && !st.players[seat].keep)
    || (st.pending && st.pending.seat === seat)
    || (st.phase === 'play' && st.active === seat && !st.pending);
  if (!need) return;
  m.botTimer = setTimeout(() => botStep(m), st.phase === 'mulligan' ? 500 : BOT_MS);
}
function botStep(m) {
  if (m.done || !m.bot) return;
  const st = m.state;
  const seat = m.bot.seat;
  if (m.bot.turn !== st.turnNo) { m.bot.turn = st.turnNo; m.bot.actions = 0; }
  let action = pickAction(st, seat, m.bot.level, Math.random);
  m.bot.actions++;
  if (m.bot.actions === 1 && Math.random() < 0.3) broadcastEmote(m, seat, EMOTES[Math.floor(Math.random() * EMOTES.length)]);
  if (!action || m.bot.actions > BOT_ACTIONS_CAP) action = { type: 'end' };
  const res = doAction(m, seat, action);
  if (!res.ok && action.type !== 'end') doAction(m, seat, { type: 'end' });
}

function roomCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let c;
  do {
    c = Array.from({ length: 5 }, () => alphabet[crypto.randomInt(alphabet.length)]).join('');
  } while (rooms.has(c));
  return c;
}

// ---------- mecze ----------
function startMatch(a, b, opts = {}) {
  if (Math.random() < 0.5) [a, b] = [b, a];          // losowo kto zaczyna (seat 0)
  const id = crypto.randomBytes(6).toString('hex');
  const seed = crypto.randomInt(1, 2 ** 31);
  const st = newMatch({
    decks: [
      { cards: a.deck.cards, orb: a.deck.orb, faction: a.deck.faction, school: a.deck.school },
      { cards: b.deck.cards, orb: b.deck.orb, faction: b.deck.faction, school: b.deck.school },
    ],
    names: [a.name, b.name],
    seed,
  });
  // Mecz rankingowy: loginy zapamiętane od razu (gracz może się wylogować w trakcie).
  const ranked = !!opts.ranked && !!a.login && !!b.login;
  const m = { id, players: [a, b], state: st, timerKey: '', timer: null, spectators: new Map(),
    ranked, logins: ranked ? [a.login, b.login] : null };
  matches.set(id, m);
  a.match = m; a.seat = 0;
  b.match = m; b.seat = 1;
  a.queued = false; b.queued = false;
  for (const p of [a, b]) {
    send(p.ws, { t: 'match', seat: p.seat, ranked, view: view(st, p.seat), opp: { name: m.players[1 - p.seat].name, faction: m.players[1 - p.seat].deck.faction, school: m.players[1 - p.seat].deck.school, bot: !!m.players[1 - p.seat].bot } });
  }
  for (const p of [a, b]) { stopWatching(p); presenceChanged(p); }
  scheduleTimer(m);
}

function broadcast(m, events) {
  for (const p of m.players) {
    send(p.ws, { t: 'state', view: view(m.state, p.seat), events: events || [] });
  }
  for (const [sp, seat] of m.spectators) send(sp.ws, { t: 'state', view: spectatorView(m.state, seat), events: events || [] });
}

// Split or steal po walce: pula 20 złota. Obaj dzielą = po 10; jeden kradnie = 20 dla niego;
// obaj kradną = nikt nic. Kto nie wybierze w czasie, ma automatycznie "dziel".
const SOS_POT = 20, SOS_MS = 15000;
function startSplitSteal(m) {
  if (!m.players.some(p => !p.bot)) return;
  const g = { id: crypto.randomBytes(6).toString('hex'), players: m.players, picks: [null, null], done: false };
  m.players.forEach((p, seat) => { if (p.bot) g.picks[seat] = Math.random() < 0.7 ? 'split' : 'steal'; });
  g.timer = setTimeout(() => resolveSplitSteal(g), SOS_MS);
  m.players.forEach((p, seat) => {
    if (p.bot) return;
    p.sos = g;
    send(p.ws, { t: 'sos', id: g.id, pot: SOS_POT, ms: SOS_MS, opp: m.players[1 - seat].name });
  });
}
function resolveSplitSteal(g) {
  if (g.done) return;
  g.done = true;
  clearTimeout(g.timer);
  const pk = g.picks.map(x => x || 'split');
  const gold = pk[0] === 'split' && pk[1] === 'split' ? [SOS_POT / 2, SOS_POT / 2]
    : pk[0] === 'steal' && pk[1] === 'steal' ? [0, 0]
    : pk.map(x => (x === 'steal' ? SOS_POT : 0));
  g.players.forEach((p, seat) => {
    if (p.sos === g) p.sos = null;
    if (!p.bot) send(p.ws, { t: 'sosResult', id: g.id, mine: pk[seat], theirs: pk[1 - seat], gold: gold[seat], auto: !g.picks[seat] });
  });
}

function finish(m) {
  if (m.done) return;
  m.done = true;
  clearTimeout(m.timer);
  clearTimeout(m.botTimer);
  for (const p of m.players) {
    send(p.ws, { t: 'over', winner: m.state.winner, you: p.seat, view: view(m.state, p.seat) });
    if (p.match === m) { p.match = null; p.seat = null; }
  }
  for (const [sp, seat] of m.spectators) {
    send(sp.ws, { t: 'over', winner: m.state.winner, you: seat, view: spectatorView(m.state, seat) });
    if (sp.watching === m) sp.watching = null;
  }
  m.spectators.clear();
  matches.delete(m.id);
  if (m.ranked && m.state.winner != null) settleRanked(m);
  startSplitSteal(m);
  for (const p of m.players) presenceChanged(p);
}

// Rozliczenie LP po meczu rankingowym; każdy gracz dostaje swoje LP i zmianę.
function settleRanked(m) {
  const ua = A.findUser(m.logins[0]), ub = A.findUser(m.logins[1]);
  if (!ua || !ub) return;
  const r = A.recordRanked(ua, ub, m.state.winner === 0);
  const sides = [r.a, r.b];
  m.players.forEach((p, seat) => {
    send(p.ws, { t: 'rating', lp: sides[seat].lp, delta: sides[seat].delta, games: sides[seat].games, win: sides[seat].win });
  });
}

// Akcja gracza (także automatyczna z timera).
function doAction(m, seat, action) {
  const res = applyAction(m.state, seat, action);
  if (!res.ok) return res;
  m.state = res.state;
  broadcast(m, res.events);
  if (m.state.phase === 'over') finish(m);
  else { scheduleTimer(m); scheduleBot(m); }
  return res;
}

// Timer ustawiany na nowo tylko gdy zmienia się etap gry (nie przy każdym ruchu gracza).
function scheduleTimer(m) {
  const st = m.state;
  if (m.done || st.phase === 'over') { clearTimeout(m.timer); return; }
  const key = [st.phase, st.turnNo, st.active, st.pending ? st.pending.kind : '', st.players.map(p => p.keep ? 1 : 0).join('')].join('|');
  if (key === m.timerKey) return;
  m.timerKey = key;
  clearTimeout(m.timer);
  if (st.phase === 'mulligan') {
    m.timer = setTimeout(() => {
      for (let s = 0; s < 2; s++) if (!m.state.players[s].keep) doAction(m, s, { type: 'keep' });
    }, MULL_MS);
  } else if (st.pending && st.pending.kind === 'order') {
    m.timer = setTimeout(() => {
      if (m.state.pending) doAction(m, m.state.pending.seat, { type: 'order', order: [...m.state.pending.defenders] });
    }, ORDER_MS);
  } else if (st.pending && st.pending.kind === 'elem') {
    m.timer = setTimeout(() => {
      const p = m.state.pending;
      if (!p || p.kind !== 'elem') return;
      doAction(m, p.seat, { type: 'pickTarget', uid: p.cands[0] });
    }, ORDER_MS);
  } else if (st.pending && st.pending.kind === 'sacrifice') {
    m.timer = setTimeout(() => {
      const p = m.state.pending;
      if (p && p.kind === 'sacrifice') doAction(m, p.seat, { type: 'pickTarget', uid: p.uid }); // brak wyboru: ginie przesuwana
    }, ORDER_MS);
  } else if (st.pending && st.pending.kind === 'peek') {
    m.timer = setTimeout(() => {
      const p = m.state.pending;
      if (p && p.kind === 'peek') doAction(m, p.seat, { type: 'peek', pick: 0 });
    }, ORDER_MS);
  } else if (st.pending && st.pending.kind === 'death') {
    m.timer = setTimeout(() => {
      const p = m.state.pending;
      if (!p || p.kind !== 'death') return;
      const t = Object.values(m.state.units).find(u => !DB[u.cid].tower);
      if (t) doAction(m, p.seat, { type: 'pickTarget', uid: t.uid });
    }, ORDER_MS);
  } else {
    m.timer = setTimeout(() => {
      if (m.state.phase === 'play' && !m.state.pending) doAction(m, m.state.active, { type: 'end' });
    }, TURN_MS);
  }
}

// ---------- połączenia ----------
function leaveQueues(p) {
  const i = queue.indexOf(p);
  if (i >= 0) queue.splice(i, 1);
  const r = rankedQueue.indexOf(p);
  if (r >= 0) rankedQueue.splice(r, 1);
  for (const [code, host] of rooms) if (host === p) rooms.delete(code);
  p.queued = false;
}

function tryPair() {
  while (queue.length >= 2) {
    const a = queue.shift(), b = queue.shift();
    startMatch(a, b);
  }
}
// Kolejka rankingowa: FIFO, ale nigdy ten sam konto sam ze sobą.
function tryPairRanked() {
  while (rankedQueue.length >= 2) {
    const a = rankedQueue[0];
    const j = rankedQueue.findIndex((q, i) => i > 0 && !A.same(q.login, a.login));
    if (j < 0) return;
    const b = rankedQueue.splice(j, 1)[0];
    rankedQueue.shift();
    startMatch(a, b, { ranked: true });
  }
}

wss.on('connection', (ws) => {
  let me = null;
  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(String(raw)); } catch { return send(ws, { t: 'error', msg: 'Zły format wiadomości' }); }
    try {
      handle(ws, msg, () => me, (p) => { me = p; });
    } catch (e) {
      console.error('Błąd obsługi wiadomości:', e);
      send(ws, { t: 'error', msg: 'Wewnętrzny błąd serwera' });
    }
  });
  ws.on('close', () => {
    // Gracz wrócił już innym gniazdem (hello z tym samym tokenem): to stare gniazdo nic nie zmienia.
    if (!me || me.ws !== ws) return;
    me.ws = null;
    leaveQueues(me);
    stopWatching(me);
    if (me.inChal) endChallenge(me.inChal, 'Gracz wyzwany się rozłączył');
    if (me.outChal) endChallenge(me.outChal, 'Wyzwący się rozłączył');
    presenceChanged(me);
    if (me.match) {
      const m = me.match;
      clearTimeout(me.dcTimer);
      me.dcTimer = setTimeout(() => {
        if (me.ws || m.done) return;
        // nie wrócił – przeciwnik wygrywa walkowerem
        m.state = { ...m.state, winner: 1 - me.seat, phase: 'over' };
        finish(m);
      }, RECONNECT_MS);
      for (const p of m.players) if (p !== me) send(p.ws, { t: 'opp_status', connected: false, msg: 'Przeciwnik się rozłączył – czeka 60 s' });
    }
  });
});

function handle(ws, msg, getMe, setMe) {
  if (!msg || typeof msg.t !== 'string') return send(ws, { t: 'error', msg: 'Brak typu wiadomości' });
  let p = getMe();

  if (msg.t === 'hello') {
    const old = typeof msg.token === 'string' ? players.get(msg.token) : null;
    if (old) {
      if (old.ws && old.ws !== ws) { try { old.ws.close(); } catch {} }
      old.ws = ws;
      setMe(old);
      clearTimeout(old.dcTimer);
      const au = A.byToken(msg.auth);
      if (au && !old.login) attachAccount(old, au);
      send(ws, { t: 'welcome', token: old.token, name: old.name, back: true, login: old.login, avatar: old.avatar, lp: lpOf(old.login) });
      if (old.login) send(ws, friendsView(old.login));
      presenceChanged(old);
      if (old.match) {
        const m = old.match;
        send(ws, { t: 'match', seat: old.seat, view: view(m.state, old.seat), opp: { name: m.players[1 - old.seat].name } });
        for (const q of m.players) if (q !== old) send(q.ws, { t: 'opp_status', connected: true, msg: 'Przeciwnik wrócił' });
      }
      return;
    }
    const token = crypto.randomBytes(16).toString('hex');
    p = { token, name: cleanName(msg.name), ws, deck: null, match: null, seat: null, queued: false, dcTimer: null,
      login: null, avatar: null, inChal: null, outChal: null, watching: null };
    players.set(token, p);
    setMe(p);
    const au = A.byToken(msg.auth);
    if (au) attachAccount(p, au);
    send(ws, { t: 'welcome', token, name: p.name, back: false, login: p.login, avatar: p.avatar, lp: lpOf(p.login) });
    if (p.login) send(ws, friendsView(p.login));
    return;
  }

  if (!p) return send(ws, { t: 'error', msg: 'Najpierw się przedstaw (hello)' });
  if (msg.t === 'rename') {
    if (p.login) return send(ws, { t: 'error', msg: 'Konto ma swoją nazwę' });
    p.name = cleanName(msg.name);
    return send(ws, { t: 'welcome', token: p.token, name: p.name, back: true, login: null, avatar: null });
  }

  // ---------- konto ----------
  if (msg.t === 'register' || msg.t === 'login') {
    const r = msg.t === 'register' ? A.register(msg.login, msg.password) : A.login(msg.login, msg.password);
    if (r.error) return send(ws, { t: 'error', msg: r.error });
    attachAccount(p, r.user);
    send(ws, { t: 'account', login: p.login, avatar: p.avatar, lp: lpOf(p.login), authToken: A.issueToken(r.user) });
    return send(ws, friendsView(p.login));
  }
  if (msg.t === 'logout') {
    A.revokeToken(msg.auth);
    leaveQueues(p);           // wylogowany nie zostaje w kolejce rankingowej
    detachAccount(p);
    return send(ws, { t: 'account', login: null, avatar: null, authToken: null });
  }
  if (msg.t === 'setAvatar') {
    if (!p.login) { p.avatar = msg.cardId ? String(msg.cardId) : null; return send(ws, { t: 'account', login: null, avatar: p.avatar }); }
    const u = A.findUser(p.login);
    const r = A.setAvatar(u, msg.cardId);
    if (r.error) return send(ws, { t: 'error', msg: r.error });
    p.avatar = u.avatar;
    send(ws, { t: 'account', login: p.login, avatar: p.avatar });
    presenceChanged(p);
    return;
  }

  // ---------- znajomi ----------
  if (msg.t === 'friendReq' || msg.t === 'friendAnswer' || msg.t === 'friendRemove') {
    if (!p.login) return send(ws, { t: 'error', msg: 'Zaloguj się, żeby mieć znajomych' });
    const me = A.findUser(p.login);
    let r;
    if (msg.t === 'friendReq') r = A.sendRequest(me, msg.login);
    else if (msg.t === 'friendAnswer') r = A.answerRequest(me, msg.login, !!msg.accept);
    else r = A.removeFriend(me, msg.login);
    if (r.error) return send(ws, { t: 'error', msg: r.error });
    pushFriends(me.login);
    const other = A.findUser(msg.login);
    if (other) pushFriends(other.login);
    const info = msg.t === 'friendReq'
      ? (r.done === 'accepted' ? `Jesteście teraz znajomymi` : 'Wysłano zaproszenie')
      : msg.t === 'friendRemove' ? 'Usunięto ze znajomych' : (r.accepted ? 'Przyjęto zaproszenie' : 'Odrzucono zaproszenie');
    return send(ws, { t: 'info', msg: info });
  }

  // ---------- wyzwania na pojedynek ----------
  if (msg.t === 'challenge') {
    if (p.match) return send(ws, { t: 'error', msg: 'Jesteś już w meczu' });
    if (p.outChal) return send(ws, { t: 'error', msg: 'Masz już wysłane wyzwanie' });
    // Konto wyzywa tylko znajomych; gość może wyzwać każdego zalogowanego gracza po nazwie konta.
    if (p.login) {
      const me = A.findUser(p.login);
      if (!me || !A.findUser(msg.to) || !me.friends.some(f => A.same(f, msg.to))) return send(ws, { t: 'error', msg: 'Wyzywać można tylko znajomych' });
    } else if (!A.findUser(msg.to)) return send(ws, { t: 'error', msg: 'Nie ma takiego gracza' });
    const target = playerOf(msg.to, p => !p.match && !p.inChal) || playerOf(msg.to);
    if (!target) return send(ws, { t: 'error', msg: 'Ten znajomy jest offline' });
    if (target.match) return send(ws, { t: 'error', msg: 'Ten znajomy jest w meczu' });
    if (target.inChal) return send(ws, { t: 'error', msg: 'Ten znajomy ma już wyzwanie' });
    const c = cleanDeck(msg.deck);
    if (!c || c.error) return send(ws, { t: 'error', msg: c ? c.error : 'Brak talii' });
    if (!p.login && !isStarter(c.deck)) return send(ws, { t: 'error', msg: GUEST_DECK_MSG });
    p.deck = c.deck;
    leaveQueues(p);
    const ch = { id: crypto.randomBytes(4).toString('hex'), from: p, to: target, deck: c.deck, timer: null };
    ch.timer = setTimeout(() => endChallenge(ch, `${target.login} nie odpowiedział na wyzwanie`), CHALLENGE_MS);
    p.outChal = ch; target.inChal = ch;
    send(target.ws, { t: 'challenge', id: ch.id, from: p.login || p.name, avatar: p.avatar, ms: CHALLENGE_MS });
    return send(ws, { t: 'challengeSent', id: ch.id, to: target.login, ms: CHALLENGE_MS });
  }
  if (msg.t === 'challengeReply') {
    const ch = p.inChal;
    if (!ch || ch.id !== msg.id) return send(ws, { t: 'error', msg: 'To wyzwanie jest już nieaktualne' });
    if (!msg.accept) return endChallenge(ch, `${p.login} odrzucił wyzwanie`);
    const c = cleanDeck(msg.deck);
    if (!c || c.error) return send(ws, { t: 'error', msg: c ? c.error : 'Brak talii' });
    if (!ch.from.ws || ch.from.match) return endChallenge(ch, 'Wyzywający nie jest już dostępny');
    if (p.match) return send(ws, { t: 'error', msg: 'Jesteś już w meczu' });
    clearTimeout(ch.timer);
    ch.from.outChal = null; p.inChal = null;
    p.deck = c.deck;
    ch.from.deck = ch.deck;
    leaveQueues(p); leaveQueues(ch.from);
    startMatch(ch.from, p);
    return;
  }
  if (msg.t === 'challengeCancel') {
    if (p.outChal) endChallenge(p.outChal, 'Wyzwanie anulowane');
    return;
  }

  // ---------- podgląd gry znajomego ----------
  if (msg.t === 'watch') {
    if (!p.login) return send(ws, { t: 'error', msg: 'Zaloguj się, żeby oglądać znajomych' });
    if (p.match) return send(ws, { t: 'error', msg: 'Jesteś w meczu' });
    const me = A.findUser(p.login);
    if (!me || !me.friends.some(f => A.same(f, msg.login))) return send(ws, { t: 'error', msg: 'Oglądać można tylko znajomych' });
    const target = playerOf(msg.login, p => !!(p.match && !p.match.done));
    if (!target) return send(ws, { t: 'error', msg: 'Ten znajomy teraz nie gra' });
    stopWatching(p);
    const m = target.match;
    m.spectators.set(p, target.seat);
    p.watching = m;
    return send(ws, { t: 'spectate', seat: target.seat, watched: target.login, view: spectatorView(m.state, target.seat),
      opp: { name: m.players[1 - target.seat].name, faction: m.players[1 - target.seat].deck.faction, school: m.players[1 - target.seat].deck.school, bot: !!m.players[1 - target.seat].bot } });
  }
  if (msg.t === 'unwatch') {
    stopWatching(p);
    return send(ws, { t: 'unwatched' });
  }

  if (msg.t === 'queue' || msg.t === 'createRoom' || msg.t === 'joinRoom') {
    if (p.match) return send(ws, { t: 'error', msg: 'Jesteś już w meczu' });
    if (msg.t === 'queue' && msg.ranked && !p.login) return send(ws, { t: 'error', msg: 'Gra rankingowa wymaga konta' });
    const c = cleanDeck(msg.deck);
    if (!c || c.error) return send(ws, { t: 'error', msg: c ? c.error : 'Brak talii' });
    if (!p.login && !isStarter(c.deck)) return send(ws, { t: 'error', msg: GUEST_DECK_MSG });
    p.deck = c.deck;
    leaveQueues(p);
    if (msg.t === 'queue' && msg.ranked) {
      rankedQueue.push(p);
      p.queued = true;
      send(ws, { t: 'queued', ranked: true });
      tryPairRanked();
    } else if (msg.t === 'queue') {
      queue.push(p);
      p.queued = true;
      send(ws, { t: 'queued' });
      tryPair();
    } else if (msg.t === 'createRoom') {
      const code = roomCode();
      rooms.set(code, p);
      send(ws, { t: 'room', code });
    } else {
      const code = String(msg.code || '').toUpperCase().trim();
      const host = rooms.get(code);
      if (!host) return send(ws, { t: 'error', msg: 'Nie ma pokoju o takim kodzie' });
      if (host === p) return send(ws, { t: 'error', msg: 'To Twój własny pokój' });
      rooms.delete(code);
      startMatch(host, p);
    }
    return;
  }

  if (msg.t === 'bot') {
    if (p.match) return send(ws, { t: 'error', msg: 'Jesteś już w meczu' });
    const c = cleanDeck(msg.deck);
    if (!c || c.error) return send(ws, { t: 'error', msg: c ? c.error : 'Brak talii' });
    if (!p.login && !isStarter(c.deck)) return send(ws, { t: 'error', msg: GUEST_DECK_MSG });
    p.deck = c.deck;
    leaveQueues(p);
    startBotMatch(p, msg.level === 'hard' ? 'hard' : 'easy', c.deck);
    return;
  }

  if (msg.t === 'emote') {
    const m = p.match;
    if (!m) return;
    const now = Date.now();
    if (p.lastEmote && now - p.lastEmote < 1200) return; // antyspam
    p.lastEmote = now;
    const key = String(msg.key || '').slice(0, 20);
    if (!EMOTES.includes(key)) return;
    broadcastEmote(m, p.seat, key);
    return;
  }

  if (msg.t === 'sosPick') {
    const g = p.sos;
    if (!g || g.done || g.id !== msg.id) return;
    const seat = g.players.indexOf(p);
    if (seat < 0 || g.picks[seat]) return;
    g.picks[seat] = msg.pick === 'steal' ? 'steal' : 'split';
    if (g.picks.every(Boolean)) resolveSplitSteal(g);
    return;
  }

  if (msg.t === 'cancel') {
    leaveQueues(p);
    return send(ws, { t: 'cancelled' });
  }

  if (msg.t === 'action') {
    const m = p.match;
    if (!m) return send(ws, { t: 'error', msg: 'Nie jesteś w meczu' });
    const res = doAction(m, p.seat, msg.action);
    if (!res.ok) send(ws, { t: 'error', msg: res.error });
    return;
  }

  send(ws, { t: 'error', msg: 'Nieznany typ wiadomości' });
}

// Porządki: stare, nieaktywne graczy bez meczu i bez połączenia.
setInterval(() => {
  for (const [token, p] of players) if (!p.ws && !p.match) players.delete(token);
}, 10 * 60_000).unref();

if (require.main === module) {
  server.listen(PORT, () => console.log(`Gra działa na http://localhost:${PORT}`));
}

module.exports = { server, startMatch, matches, rankedQueue };
