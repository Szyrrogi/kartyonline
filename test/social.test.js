'use strict';
// Konta, znajomi, wyzwania i podgląd gry znajomego (przez WebSocket).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const WebSocket = require('ws');

const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'kartyonline-')), 'users.json');
process.env.USERS_FILE = tmp;
const { server } = require('../server/index');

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

test('konta, znajomi, wyzwanie i podgląd gry znajomego', async () => {
  await new Promise(r => server.listen(0, r));
  const port = server.address().port;
  const ala = await client(port), ola = await client(port), mira = await client(port);
  try {
    for (const c of [ala, ola, mira]) { c.send({ t: 'hello', name: 'x' }); await c.next(m => m.t === 'welcome'); }

    // rejestracja i błędy logowania
    ala.send({ t: 'register', login: 'Ala', password: 'tajne1' });
    const accA = await ala.next(m => m.t === 'account');
    assert.equal(accA.login, 'Ala');
    assert.ok(accA.authToken);
    ala.send({ t: 'register', login: 'ala', password: 'tajne1' });
    assert.match((await ala.next(m => m.t === 'error')).msg, /zajęta/);
    ola.send({ t: 'login', login: 'Ola', password: 'zle' });
    assert.match((await ola.next(m => m.t === 'error')).msg, /Zła nazwa/);

    ola.send({ t: 'register', login: 'Ola', password: 'tajne2' });
    await ola.next(m => m.t === 'account');
    mira.send({ t: 'register', login: 'Mira', password: 'tajne3' });
    await mira.next(m => m.t === 'account');

    // znajomi: zaproszenie, przyjęcie
    ala.send({ t: 'friendReq', login: 'Ola' });
    assert.match((await ala.next(m => m.t === 'info')).msg, /zaproszenie/);
    const olaReq = await ola.next(m => m.t === 'friends' && m.inReq.length === 1);
    assert.deepEqual(olaReq.inReq, ['Ala']);
    ola.send({ t: 'friendAnswer', login: 'Ala', accept: true });
    const olaFr = await ola.next(m => m.t === 'friends' && m.friends.length === 1);
    assert.equal(olaFr.friends[0].login, 'Ala');
    assert.equal(olaFr.friends[0].online, true);

    // Mira nie jest znajomą Ali: nie może jej wyzwać ani oglądać
    mira.send({ t: 'challenge', to: 'Ala', deck: DECK });
    assert.match((await mira.next(m => m.t === 'error')).msg, /tylko znajomych/);

    // wyzwanie: Ala -> Ola, Ola akceptuje, startuje mecz
    ala.send({ t: 'challenge', to: 'Ola', deck: DECK });
    const ch = await ola.next(m => m.t === 'challenge');
    assert.equal(ch.from, 'Ala');
    ola.send({ t: 'challengeReply', id: ch.id, accept: true, deck: DECK });
    const mA = await ala.next(m => m.t === 'match');
    const mO = await ola.next(m => m.t === 'match');
    assert.notEqual(mA.seat, mO.seat);

    // Mira: Ala jest w meczu, więc Mira może ją oglądać po zaprzyjaźnieniu
    ala.send({ t: 'friendReq', login: 'Mira' });
    await ala.next(m => m.t === 'info');
    mira.send({ t: 'friendAnswer', login: 'Ala', accept: true });
    await mira.next(m => m.t === 'friends' && m.friends.length === 1);
    mira.send({ t: 'watch', login: 'Ala' });
    const sp = await mira.next(m => m.t === 'spectate');
    assert.equal(sp.watched, 'Ala');
    assert.equal(sp.seat, mA.seat);
    assert.ok(sp.view.me.hand.length > 0, 'ręka oglądanego znajomego jest widoczna');
    assert.equal(typeof sp.view.opp.hand, 'number', 'ręka przeciwnika zostaje ukryta (tylko liczba)');
    assert.equal(sp.view.phase, 'mulligan');

    // ruch Ali dociera do podglądającej
    ala.send({ t: 'action', action: { type: 'keep' } });
    const st = await mira.next(m => m.t === 'state');
    assert.ok(st.view.me.hand.length > 0);

    // wyjście z podglądu
    mira.send({ t: 'unwatch' });
    await mira.next(m => m.t === 'unwatched');
    mira.send({ t: 'watch', login: 'Ala' });
    await mira.next(m => m.t === 'spectate');
    mira.send({ t: 'unwatch' });
    await mira.next(m => m.t === 'unwatched');
  } finally {
    for (const c of [ala, ola, mira]) c.close();
    server.close();
  }
});

test('login z zapamiętanym tokenem po ponownym połączeniu', async () => {
  await new Promise(r => server.listen(0, r));
  const port = server.address().port;
  const c = await client(port);
  try {
    c.send({ t: 'hello', name: 'x' });
    await c.next(m => m.t === 'welcome');
    c.send({ t: 'register', login: 'Zofia', password: 'hasło1' });
    const acc = await c.next(m => m.t === 'account');
    c.close();

    const d = await client(port);
    d.send({ t: 'hello', name: 'x', auth: acc.authToken });
    const w = await d.next(m => m.t === 'welcome');
    assert.equal(w.login, 'Zofia');
    d.send({ t: 'logout', auth: acc.authToken });
    await d.next(m => m.t === 'account' && m.login === null);
    d.close();

    const e = await client(port);
    e.send({ t: 'hello', name: 'x', auth: acc.authToken });
    const w2 = await e.next(m => m.t === 'welcome');
    assert.equal(w2.login, null, 'po wylogowaniu token nie działa');
    e.close();
  } finally {
    server.close();
  }
});

test('wyzwanie: odrzucenie i anulowanie', async () => {
  await new Promise(r => server.listen(0, r));
  const port = server.address().port;
  const x = await client(port), y = await client(port);
  try {
    for (const c of [x, y]) { c.send({ t: 'hello', name: 'x' }); await c.next(m => m.t === 'welcome'); }
    x.send({ t: 'register', login: 'Kasia', password: 'hasło11' }); await x.next(m => m.t === 'account');
    y.send({ t: 'register', login: 'Piotr', password: 'hasło22' }); await y.next(m => m.t === 'account');
    x.send({ t: 'friendReq', login: 'Piotr' });
    y.send({ t: 'friendReq', login: 'Kasia' });
    await x.next(m => m.t === 'info');
    x.send({ t: 'friendRemove', login: 'Piotr' });
    await x.next(m => m.t === 'info' && /Usunięto/.test(m.msg));
    // zaprzyjaźnieni dopiero po ponownym zaproszeniu
    x.send({ t: 'friendReq', login: 'Piotr' });
    await x.next(m => m.t === 'info');
    y.send({ t: 'friendAnswer', login: 'Kasia', accept: true });
    await y.next(m => m.t === 'info');

    x.send({ t: 'challenge', to: 'Piotr', deck: DECK });
    const ch = await y.next(m => m.t === 'challenge');
    y.send({ t: 'challengeReply', id: ch.id, accept: false });
    assert.match((await x.next(m => m.t === 'challengeEnd')).msg, /odrzucił/);
    await y.next(m => m.t === 'challengeEnd');

    x.send({ t: 'challenge', to: 'Piotr', deck: DECK });
    await y.next(m => m.t === 'challenge');
    x.send({ t: 'challengeCancel' });
    assert.match((await y.next(m => m.t === 'challengeEnd')).msg, /anulowane/);
    // po anulowaniu można wyzwać ponownie
    x.send({ t: 'challenge', to: 'Piotr', deck: DECK });
    assert.ok(await y.next(m => m.t === 'challenge'));
  } finally {
    for (const c of [x, y]) c.close();
    server.close();
  }
});

test('gość: tylko talie startowe, wyzwanie po nazwie, bez znajomych', async () => {
  const STARTER = require('../shared/starter-decks.json')[0];
  await new Promise(r => server.listen(0, r));
  const port = server.address().port;
  const acc = await client(port), g = await client(port);
  try {
    acc.send({ t: 'hello', name: 'x' }); await acc.next(m => m.t === 'welcome');
    acc.send({ t: 'register', login: 'Tomek', password: 'hasło33' }); await acc.next(m => m.t === 'account');
    g.send({ t: 'hello', name: 'Gość' }); await g.next(m => m.t === 'welcome');

    g.send({ t: 'queue', deck: DECK });
    assert.match((await g.next(m => m.t === 'error')).msg, /tylko taliami startowymi/);
    g.send({ t: 'friendReq', login: 'Tomek' });
    assert.match((await g.next(m => m.t === 'error')).msg, /Zaloguj/);

    g.send({ t: 'challenge', to: 'Tomek', deck: DECK });
    assert.match((await g.next(m => m.t === 'error')).msg, /tylko taliami startowymi/);
    g.send({ t: 'challenge', to: 'Tomek', deck: STARTER });
    const ch = await acc.next(m => m.t === 'challenge');
    assert.equal(ch.from, 'Gość');
    acc.send({ t: 'challengeReply', id: ch.id, accept: false });
    await g.next(m => m.t === 'challengeEnd');
  } finally {
    for (const c of [acc, g]) c.close();
    server.close();
  }
});
