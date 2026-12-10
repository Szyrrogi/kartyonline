'use strict';
// Gra rankingowa: wzór LP, zapis wyników kont, kolejka tylko dla zalogowanych, LP po meczu.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const WebSocket = require('ws');

const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'kartyonline-rank-')), 'users.json');
process.env.USERS_FILE = tmp;
const RANK = require('../server/ranking');
const A = require('../server/accounts');
const { server, rankedQueue } = require('../server/index');

const DECK = {
  name: 'Test', faction: 'neutral', school: 'fire', orb: null,
  cards: ['n_imp', 'n_imp', 'n_imp', 'n_gargoyl', 'n_gargoyl', 'n_gargoyl', 'n_furiat', 'n_furiat', 'n_furiat',
    'n_kamikaze', 'n_kamikaze', 'n_sukup', 'n_sukup', 'n_sukup', 's_f1', 's_f1', 's_f6', 's_f6', 's_f7', 's_f7'],
};

function client(port) {
  const ws = new WebSocket(`ws://localhost:${port}/ws`);
  const inbox = [];
  const waiters = [];
  ws.on('message', (raw) => {
    const msg = JSON.parse(String(raw));
    const i = waiters.findIndex(w => w.pred(msg));
    if (i >= 0) waiters.splice(i, 1)[0].resolve(msg);
    else inbox.push(msg);
  });
  const next = (pred) => new Promise((resolve, reject) => {
    const j = inbox.findIndex(pred);
    if (j >= 0) return resolve(inbox.splice(j, 1)[0]);
    const t = setTimeout(() => reject(new Error('timeout')), 3000);
    waiters.push({ pred, resolve: (m) => { clearTimeout(t); resolve(m); } });
  });
  const send = (m) => ws.send(JSON.stringify(m));
  return new Promise((resolve) => ws.on('open', () => resolve({ ws, send, next, close: () => ws.close() })));
}

test('ranking: K maleje z liczbą gier, wygrana daje więcej niż przegrana traci', () => {
  assert.equal(RANK.kFactor(0), 40);
  assert.equal(RANK.kFactor(9), 40);
  assert.equal(RANK.kFactor(10), 25);
  assert.equal(RANK.kFactor(29), 25);
  assert.equal(RANK.kFactor(30), 15);
  assert.equal(RANK.kFactor(99), 15);
  assert.equal(RANK.kFactor(100), 10);

  // równe LP, pierwsze gry: ±20
  assert.equal(RANK.lpChange(800, 0, 800, true), 20);
  assert.equal(RANK.lpChange(800, 0, 800, false), -20);
  // po 100 grach ten sam mecz wart jest mniej (K = 10)
  assert.equal(RANK.lpChange(800, 100, 800, true), 5);
  // faworyt zdobywa mało, a wygrana z dużo mocniejszym daje dużo
  assert.equal(RANK.lpChange(1200, 0, 800, true), 4);
  assert.ok(RANK.lpChange(800, 0, 1200, true) > 30);
  // wygrana zawsze daje co najmniej +1, przegrana co najmniej −1
  assert.equal(RANK.lpChange(1600, 0, 800, true), 1);
  assert.equal(RANK.lpChange(800, 0, 1600, false), -1);   // przegrana z dużo słabszym: minimum −1
  assert.ok(RANK.lpChange(1600, 0, 800, false) <= -1);
});

test('ranking: LP nie spada poniżej zera', () => {
  assert.equal(RANK.applyLp(3, -10), 0);
  assert.equal(RANK.applyLp(800, 20), 820);
});

test('konto: zapis wyniku rankingowego i tabela wyników', () => {
  const a = A.register('Alfa', 'tajne1').user;
  const b = A.register('Bravo', 'tajne1').user;
  assert.equal(A.ratingOf(a).lp, RANK.START_LP);
  const r = A.recordRanked(a, b, true);
  assert.equal(r.a.lp, 820);
  assert.equal(r.a.delta, 20);
  assert.equal(r.a.win, true);
  assert.equal(r.b.lp, 780);
  assert.equal(r.b.delta, -20);
  assert.equal(r.b.win, false);
  assert.equal(a.rankedGames, 1);
  assert.equal(A.byToken('nieistnieje'), null);

  const top = A.topRanked(5);
  assert.deepEqual(top.map(x => x.login), ['Alfa', 'Bravo']);
  assert.deepEqual(Object.keys(top[0]).sort(), ['games', 'login', 'lp']);   // bez hasła i tokenów
});

test('gra rankingowa: tylko konta, dobór bez siebie, LP po poddaniu', async () => {
  await new Promise(r => server.listen(0, r));
  const port = server.address().port;
  const gost = await client(port), ala = await client(port), ola = await client(port);
  let ala2 = null;
  try {
    for (const c of [gost, ala, ola]) { c.send({ t: 'hello', name: 'x' }); await c.next(m => m.t === 'welcome'); }

    // gość nie wchodzi do kolejki rankingowej
    gost.send({ t: 'queue', deck: DECK, ranked: true });
    assert.match((await gost.next(m => m.t === 'error')).msg, /wymaga konta/);

    ala.send({ t: 'register', login: 'Ala', password: 'tajne1' });
    const accA = await ala.next(m => m.t === 'account');
    assert.equal(accA.lp, RANK.START_LP);
    ola.send({ t: 'register', login: 'Ola', password: 'tajne2' });
    await ola.next(m => m.t === 'account');

    ala.send({ t: 'queue', deck: DECK, ranked: true });
    assert.equal((await ala.next(m => m.t === 'queued')).ranked, true);
    // to samo konto w drugim oknie nie dostaje przeciwnika sam ze sobą
    ala2 = await client(port);
    ala2.send({ t: 'hello', name: 'x' }); await ala2.next(m => m.t === 'welcome');
    ala2.send({ t: 'login', login: 'ala', password: 'tajne1' });
    await ala2.next(m => m.t === 'account');
    ala2.send({ t: 'queue', deck: DECK, ranked: true });
    await ala2.next(m => m.t === 'queued');
    assert.equal(rankedQueue.length, 2);

    ola.send({ t: 'queue', deck: DECK, ranked: true });
    await ola.next(m => m.t === 'queued');
    const mA = await ala.next(m => m.t === 'match');
    const mO = await ola.next(m => m.t === 'match');
    assert.equal(mA.ranked, true);
    assert.deepEqual(rankedQueue.map(p => p.login), ['Ala'], 'drugie okno Ali dalej czeka');
    assert.notEqual(mA.seat, mO.seat);

    // Ala poddaje się: Ola wygrywa, obaj dostają swoje LP (oboje po 0 grach, LP 800)
    ala.send({ t: 'action', action: { type: 'surrender' } });
    const rA = await ala.next(m => m.t === 'rating');
    const rO = await ola.next(m => m.t === 'rating');
    assert.equal(rA.win, false);
    assert.equal(rA.delta, -20);
    assert.equal(rA.lp, 780);
    assert.equal(rO.win, true);
    assert.equal(rO.delta, 20);
    assert.equal(rO.lp, 820);

    // tabela wyników z endpointu
    const res = await fetch(`http://localhost:${port}/api/ranking`);
    const body = await res.json();
    const olaRow = body.top.find(x => x.login === 'Ola');
    assert.deepEqual(olaRow, { login: 'Ola', lp: 820, games: 1 });
  } finally {
    for (const c of [gost, ala, ola, ala2]) if (c) c.close();
    server.close();
  }
});
