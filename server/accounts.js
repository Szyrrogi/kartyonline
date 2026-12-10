// Konta graczy: login + hasło (scrypt), znajomi, zaproszenia do znajomych, awatar (karta).
// Dane trzymane w pliku JSON (data/users.json, albo USERS_FILE). Bez zewnętrznej bazy.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const CARDS = require('../shared/cards.json');
const RANK = require('./ranking');

const LOGIN_RE = /^[\p{L}\p{N}_]{3,20}$/u;
const MAX_TOKENS = 5;          // ile równoczesnych "zapamiętanych" logowań na konto
const CARD_BY_ID = new Map(CARDS.map(c => [c.id, c]));

let file = null;
let data = null;

function filePath() { return process.env.USERS_FILE || path.join(__dirname, '..', 'data', 'users.json'); }
function load() {
  const f = filePath();
  if (data && file === f) return data;
  file = f;
  try { data = JSON.parse(fs.readFileSync(f, 'utf8')); } catch { data = null; }
  if (!data || typeof data !== 'object') data = {};
  if (!data.users) data.users = {};
  return data;
}
function save() {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 1), 'utf8');
  fs.renameSync(tmp, file);
}
const keyOf = (login) => String(login).normalize('NFC').toLowerCase();
const same = (a, b) => keyOf(a) === keyOf(b);
const hasLogin = (arr, login) => arr.some(x => same(x, login));
const dropLogin = (arr, login) => arr.filter(x => !same(x, login));

function findUser(login) {
  if (typeof login !== 'string') return null;
  return load().users[keyOf(login)] || null;
}

function hashPassword(password, salt) {
  return crypto.scryptSync(password, salt, 32).toString('hex');
}

function register(login, password) {
  const name = String(login || '').normalize('NFC').trim();
  if (!LOGIN_RE.test(name)) return { error: 'Nazwa: 3–20 liter, cyfr lub _' };
  if (typeof password !== 'string' || password.length < 4 || password.length > 100) return { error: 'Hasło: 4–100 znaków' };
  if (findUser(name)) return { error: 'Ta nazwa jest zajęta' };
  const salt = crypto.randomBytes(16).toString('hex');
  const user = { login: name, salt, hash: hashPassword(password, salt), avatar: null, friends: [], inReq: [], outReq: [], tokens: [] };
  load().users[keyOf(name)] = user;
  save();
  return { user };
}

function login(name, password) {
  const u = findUser(name);
  if (!u || typeof password !== 'string') return { error: 'Zła nazwa lub hasło' };
  const a = Buffer.from(hashPassword(password, u.salt), 'hex');
  const b = Buffer.from(u.hash, 'hex');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return { error: 'Zła nazwa lub hasło' };
  return { user: u };
}

// Token zapamiętanego logowania (trzymany w przeglądarce).
function issueToken(user) {
  const token = crypto.randomBytes(24).toString('hex');
  user.tokens = [...user.tokens, token].slice(-MAX_TOKENS);
  save();
  return token;
}
function byToken(token) {
  if (typeof token !== 'string' || !token) return null;
  for (const u of Object.values(load().users)) if (u.tokens.includes(token)) return u;
  return null;
}
function revokeToken(token) {
  const u = byToken(token);
  if (!u) return;
  u.tokens = u.tokens.filter(t => t !== token);
  save();
}

// Ranking: LP i liczba gier rankingowych (dla starych kont brak pól = start).
function ratingOf(u) {
  return { lp: typeof u.lp === 'number' ? u.lp : RANK.START_LP, games: u.rankedGames || 0 };
}
// Rozlicza mecz rankingowy między dwoma kontami. Zwraca nowe LP, zmianę i liczbę gier każdego.
function recordRanked(a, b, aWon) {
  const ra = ratingOf(a), rb = ratingOf(b);
  const da = RANK.lpChange(ra.lp, ra.games, rb.lp, aWon);
  const db = RANK.lpChange(rb.lp, rb.games, ra.lp, !aWon);
  a.lp = RANK.applyLp(ra.lp, da); a.rankedGames = ra.games + 1;
  b.lp = RANK.applyLp(rb.lp, db); b.rankedGames = rb.games + 1;
  save();
  const side = (u, before) => ({ lp: u.lp, delta: u.lp - before.lp, games: u.rankedGames, win: null });
  return { a: { ...side(a, ra), win: aWon }, b: { ...side(b, rb), win: !aWon } };
}
// Top graczy rankingowych: tylko login, LP i liczba gier (bez haseł i tokenów).
function topRanked(n = 20) {
  return Object.values(load().users)
    .filter(u => (u.rankedGames || 0) > 0)
    .map(u => ({ login: u.login, lp: ratingOf(u).lp, games: u.rankedGames }))
    .sort((x, y) => y.lp - x.lp || x.login.localeCompare(y.login))
    .slice(0, n);
}

function setAvatar(user, cardId) {
  if (cardId == null) user.avatar = null;
  else {
    const c = CARD_BY_ID.get(String(cardId));
    if (!c || c.hidden) return { error: 'Nie ma takiej karty' };
    user.avatar = c.id;
  }
  save();
  return { ok: true };
}

// Zaproszenie: jeśli druga strona już wysłała swoje, od razu zostają znajomymi.
function sendRequest(me, toLogin) {
  const to = findUser(toLogin);
  if (!to) return { error: 'Nie ma takiego gracza' };
  if (same(to.login, me.login)) return { error: 'Nie możesz dodać siebie' };
  if (hasLogin(me.friends, to.login)) return { error: 'Już jesteście znajomymi' };
  if (hasLogin(me.inReq, to.login)) { befriend(me, to); return { done: 'accepted' }; }
  if (hasLogin(me.outReq, to.login)) return { error: 'Zaproszenie już wysłane' };
  me.outReq = [...me.outReq, to.login];
  to.inReq = [...to.inReq, me.login];
  save();
  return { done: 'sent' };
}
function befriend(a, b) {
  a.friends = [...dropLogin(a.friends, b.login), b.login];
  b.friends = [...dropLogin(b.friends, a.login), a.login];
  a.inReq = dropLogin(a.inReq, b.login); a.outReq = dropLogin(a.outReq, b.login);
  b.inReq = dropLogin(b.inReq, a.login); b.outReq = dropLogin(b.outReq, a.login);
  save();
}
function answerRequest(me, fromLogin, accept) {
  const from = findUser(fromLogin);
  if (!from || !hasLogin(me.inReq, from.login)) return { error: 'Brak takiego zaproszenia' };
  if (accept) befriend(me, from);
  else {
    me.inReq = dropLogin(me.inReq, from.login);
    from.outReq = dropLogin(from.outReq, me.login);
    save();
  }
  return { ok: true, accepted: !!accept };
}
function removeFriend(me, otherLogin) {
  const other = findUser(otherLogin);
  if (!other) return { error: 'Nie ma takiego gracza' };
  me.friends = dropLogin(me.friends, other.login);
  other.friends = dropLogin(other.friends, me.login);
  me.inReq = dropLogin(me.inReq, other.login); me.outReq = dropLogin(me.outReq, other.login);
  other.inReq = dropLogin(other.inReq, me.login); other.outReq = dropLogin(other.outReq, me.login);
  save();
  return { ok: true };
}

module.exports = {
  LOGIN_RE, findUser, register, login, issueToken, byToken, revokeToken, setAvatar,
  sendRequest, answerRequest, removeFriend, same, ratingOf, recordRanked, topRanked,
};
