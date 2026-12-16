'use strict';
// Test WebSocket: dwóch graczy łączy się kolejką, dostaje mecz i wykonuje akcje.
const test = require('node:test');
const assert = require('node:assert/strict');
const WebSocket = require('ws');
const { server } = require('../server/index');

const DECK = {
  name: 'Test', faction: 'neutral', school: 'fire', orb: 's_f2',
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

test('two clients: queue, match, mulligan, error on wrong action', async () => {
  await new Promise(r => server.listen(0, r));
  const port = server.address().port;
  const a = await client(port);
  const b = await client(port);
  try {
    a.send({ t: 'hello', name: 'Ala' });
    b.send({ t: 'hello', name: 'Ola' });
    const wa = await a.next(m => m.t === 'welcome');
    const wb = await b.next(m => m.t === 'welcome');
    assert.ok(wa.token && wb.token);

    a.send({ t: 'queue', deck: DECK });
    b.send({ t: 'queue', deck: DECK });
    const ma = await a.next(m => m.t === 'match');
    const mb = await b.next(m => m.t === 'match');
    assert.notEqual(ma.seat, mb.seat);
    assert.equal(ma.view.phase, 'mulligan');

    // zła akcja: przeciwnik wysyła "end" w mulliganie
    const loser = ma.seat === 0 ? b : a;
    loser.send({ t: 'action', action: { type: 'end' } });
    const err = await loser.next(m => m.t === 'error');
    assert.ok(err.msg);

    // obaj zachowują ręce
    a.send({ t: 'action', action: { type: 'keep' } });
    b.send({ t: 'action', action: { type: 'keep' } });
    const sa = await a.next(m => m.t === 'state' && m.view.phase === 'play');
    assert.equal(sa.view.active, 0);
    assert.ok(sa.view.me.hand.length >= 4);

    // rozłączenie przez poddanie kończy mecz
    a.send({ t: 'action', action: { type: 'surrender' } });
    const oa = await a.next(m => m.t === 'over');
    const ob = await b.next(m => m.t === 'over');
    assert.equal(oa.winner, 1 - ma.seat);
    assert.equal(ob.winner, oa.winner);
  } finally {
    a.close();
    b.close();
    server.close();
  }
});

test('room code: create and join, invalid deck is rejected', async () => {
  await new Promise(r => server.listen(0, r));
  const port = server.address().port;
  const host = await client(port);
  const guest = await client(port);
  try {
    host.send({ t: 'hello', name: 'Host' });
    guest.send({ t: 'hello', name: 'Guest' });
    await host.next(m => m.t === 'welcome');
    await guest.next(m => m.t === 'welcome');

    guest.send({ t: 'queue', deck: { ...DECK, cards: ['n_imp'] } });
    const bad = await guest.next(m => m.t === 'error');
    assert.match(bad.msg, /20/);

    host.send({ t: 'createRoom', deck: DECK });
    const room = await host.next(m => m.t === 'room');
    guest.send({ t: 'joinRoom', code: room.code, deck: DECK });
    const mg = await guest.next(m => m.t === 'match');
    const mh = await host.next(m => m.t === 'match');
    assert.notEqual(mg.seat, mh.seat);
    host.send({ t: 'action', action: { type: 'surrender' } });
    await host.next(m => m.t === 'over');
  } finally {
    host.close();
    guest.close();
    server.close();
  }
});

test('bot match: starts, bot keeps hand and plays its turns', async () => {
  await new Promise(r => server.listen(0, r));
  const port = server.address().port;
  const h = await client(port);
  try {
    h.send({ t: 'hello', name: 'Ala' });
    await h.next(m => m.t === 'welcome');
    h.send({ t: 'bot', deck: DECK, level: 'easy' });
    const m = await h.next(m => m.t === 'match');
    assert.equal(m.opp.bot, true);
    h.send({ t: 'action', action: { type: 'keep' } });
    // po wymianie bot ma swoje tury – czekamy, aż tura wróci do nas albo bot coś zagra
    const st = await h.next(m => m.t === 'state' && m.view.phase === 'play' && m.view.turnNo >= 1);
    assert.ok(st.view.opp.hand >= 0);
    if (st.view.active !== m.seat) {
      const next = await h.next(m => m.t === "state" && m.view.active === m.view.you, 5000).catch(() => null);
      assert.ok(next, 'bot ended its turn and handed it back');
    }
    h.send({ t: 'action', action: { type: 'surrender' } });
    await h.next(m => m.t === 'over');
  } finally {
    h.close();
    server.close();
  }
});

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

test('reconnect while the old socket is still open: the new socket keeps receiving the match', async () => {
  await new Promise(r => server.listen(0, r));
  const port = server.address().port;
  const a = await client(port);
  const b = await client(port);
  let a2 = null;
  try {
    a.send({ t: 'hello', name: 'Ala' });
    b.send({ t: 'hello', name: 'Ola' });
    const wa = await a.next(m => m.t === 'welcome');
    await b.next(m => m.t === 'welcome');
    a.send({ t: 'queue', deck: DECK });
    b.send({ t: 'queue', deck: DECK });
    await a.next(m => m.t === 'match');
    await b.next(m => m.t === 'match');

    // odświeżenie strony: nowe gniazdo, stare jeszcze otwarte
    a2 = await client(port);
    a2.send({ t: 'hello', token: wa.token });
    await a2.next(m => m.t === 'welcome' && m.back === true);
    await a2.next(m => m.t === 'match');
    await sleep(200);                       // stare gniazdo zamyka się po stronie serwera

    a2.send({ t: 'action', action: { type: 'keep' } });
    b.send({ t: 'action', action: { type: 'keep' } });
    const st = await a2.next(m => m.t === 'state' && m.view.phase === 'play', 3000);
    assert.ok(st, 'nowe gniazdo dostaje stan gry');
  } finally {
    a.close();
    if (a2) a2.close();
    b.close();
    server.close();
  }
});

test('malformed messages from a client get an error, not a crash', async () => {
  await new Promise(r => server.listen(0, r));
  const port = server.address().port;
  const a = await client(port);
  try {
    a.send({ t: 'hello', name: 'Ala' });
    await a.next(m => m.t === 'welcome');
    a.send({ t: 'queue', deck: null });
    const e1 = await a.next(m => m.t === 'error');
    assert.doesNotMatch(e1.msg, /Wewnętrzny/, 'zła talia to błąd reguł');
    a.send({ t: 'bot', deck: DECK, level: 'easy' });
    const m = await a.next(m => m.t === 'match');
    a.send({ t: 'action', action: { type: 'play', h: 'x' } });
    const e2 = await a.next(m => m.t === 'error');
    assert.doesNotMatch(e2.msg, /Wewnętrzny/);
    a.send({ t: 'action', action: { type: 'gyRevive', gy: 'length', row: 2 } });
    const e3 = await a.next(m => m.t === 'error');
    assert.doesNotMatch(e3.msg, /Wewnętrzny/);
    a.send({ t: 'action', action: { type: 'surrender' } });
    await a.next(m => m.t === 'over');
    assert.ok(m);
  } finally {
    a.close();
    server.close();
  }
});

test('split or steal after a match: one steals, the other splits', async () => {
  await new Promise(r => server.listen(0, r));
  const port = server.address().port;
  const a = await client(port);
  const b = await client(port);
  try {
    a.send({ t: 'hello', name: 'Ala' });
    b.send({ t: 'hello', name: 'Ola' });
    await a.next(m => m.t === 'welcome');
    await b.next(m => m.t === 'welcome');
    a.send({ t: 'queue', deck: DECK });
    b.send({ t: 'queue', deck: DECK });
    await a.next(m => m.t === 'match');
    await b.next(m => m.t === 'match');
    a.send({ t: 'action', action: { type: 'surrender' } });
    const sa = await a.next(m => m.t === 'sos');
    const sb = await b.next(m => m.t === 'sos');
    assert.equal(sa.id, sb.id);
    assert.equal(sa.pot, 20);
    a.send({ t: 'sosPick', id: sa.id, pick: 'steal' });
    b.send({ t: 'sosPick', id: sb.id, pick: 'split' });
    const ra = await a.next(m => m.t === 'sosResult');
    const rb = await b.next(m => m.t === 'sosResult');
    assert.equal(ra.gold, 20);
    assert.equal(rb.gold, 0);
    assert.equal(ra.mine, 'steal');
    assert.equal(rb.theirs, 'steal');
  } finally {
    a.close();
    b.close();
    server.close();
  }
});
