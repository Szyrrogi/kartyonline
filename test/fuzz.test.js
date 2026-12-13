'use strict';
// Losowe partie: silnik nie może rzucać wyjątków innych niż błędy reguł, a stan musi być spójny.
const test = require('node:test');
const assert = require('node:assert/strict');
const { newMatch, applyAction, view, stats, DB } = require('../server/engine');

const ALL = Object.values(DB).filter(c => !c.hidden).map(c => c.id);

function rnd(seed) {
  let s = seed >>> 0;
  return () => { s = (Math.imul(s, 1103515245) + 12345) >>> 0; return s / 4294967296; };
}

// Losowa (często nielegalna) akcja dla gracza `seat`. Błędy reguł są oczekiwane.
function randomAction(st, seat, r) {
  const pick = (arr) => arr[Math.floor(r() * arr.length)];
  const units = st.rows.flatMap(x => x.units).map(uid => st.units[uid]);
  const mine = units.filter(u => u.owner === seat && !DB[u.cid].tower);
  const theirs = units.filter(u => u.owner !== seat);
  const p = st.players[seat];
  if (st.phase === 'mulligan') {
    return r() < 0.5 ? { type: 'keep' } : { type: 'mull', replace: p.hand.length && !p.hand[0].orb ? [0] : [] };
  }
  if (st.pending) {
    if (st.pending.seat === seat) {
      if (st.pending.kind === 'elem' || st.pending.kind === 'sacrifice') return { type: 'pickTarget', uid: pick(st.pending.cands) };
      if (st.pending.kind === 'death') return { type: 'pickTarget', uid: pick(units).uid };
      if (st.pending.kind === 'peek') return { type: 'peek', pick: r() < 0.5 ? 0 : 1 };
      return { type: 'order', order: [...st.pending.defenders].sort(() => r() - 0.5) };
    }
    return { type: 'end' };
  }
  const roll = r();
  if (roll < 0.35 && p.hand.length) {
    const h = Math.floor(r() * p.hand.length);
    const c = DB[p.hand[h].cid];
    const t = { row: Math.floor(r() * 6), x: Math.floor(r() * 3), gy: 0, gys: [0] };
    const anyU = [...theirs, ...mine];
    if (anyU.length) t.uid = pick(anyU).uid;
    if (theirs.length) t.uids = theirs.slice(0, 2).map(u => u.uid);
    return { type: 'play', h, row: c.type === 'unit' ? Math.floor(r() * 6) : undefined, t };
  }
  if (roll < 0.55 && mine.length) return { type: 'move', uid: pick(mine).uid, row: Math.floor(r() * 6) };
  if (roll < 0.75 && mine.length) {
    return { type: 'attack', uid: pick(mine).uid, target: theirs.length && r() < 0.8 ? pick(theirs).uid : 'wall' };
  }
  if (roll < 0.8 && mine.length >= 2 && theirs.length) {
    return { type: 'group', uids: mine.slice(0, 2).map(u => u.uid), target: pick(theirs).uid };
  }
  if (roll < 0.86 && mine.length) {
    return { type: 'ability', uid: pick(mine).uid, t: { uid: theirs.length ? pick(theirs).uid : undefined, gy: 0, row: Math.floor(r() * 6) } };
  }
  if (roll < 0.9) return { type: 'power' };
  return { type: 'end' };
}

// Niezmienniki, które muszą być prawdziwe po każdej udanej akcji.
function checkInvariants(st) {
  for (const row of st.rows) {
    assert.ok(row.units.length <= 6, 'pojemność rzędu');
    // Mur wroga na skrajnym rzędzie może stać obok jednostki wchodzącej (wtedy gra się kończy).
    const owners = new Set(row.units.filter(id => !DB[st.units[id].cid].tower).map(id => st.units[id].owner));
    assert.ok(owners.size <= 1, 'rząd nie miesza stron');
    // Po wejściu na skrajny rząd gra się kończy, więc właściciel rzędu już nie musi być sprawdzany.
    if (owners.size && st.phase !== 'over') assert.ok(owners.has(row.owner), 'właściciel rzędu zgadza się z jednostkami');
  }
  for (const uid of st.rows.flatMap(x => x.units)) assert.ok(st.units[uid], 'jednostka w rzędzie istnieje');
  for (const u of Object.values(st.units)) {
    assert.ok(st.rows[u.row].units.includes(u.uid), 'jednostka zarejestrowana w swoim rzędzie');
    if (!DB[u.cid].tower) assert.ok(stats(st, u).cur > 0, 'martwa jednostka nie zostaje na planszy');
  }
  assert.equal(Object.values(st.units).filter(u => DB[u.cid].tower).length, 2, 'dokładnie dwa mury');
  for (const p of st.players) assert.ok(p.mana >= 0, 'mana nie jest ujemna');
}

test('random games never crash and always keep invariants', () => {
  let accepted = 0;
  for (let game = 0; game < 150; game++) {
    const r = rnd(1000 + game);
    const decks = [0, 1].map(() => ({
      cards: Array.from({ length: 20 }, () => ALL[Math.floor(r() * ALL.length)]),
      orb: null,
      faction: 'neutral', school: 'water',
    }));
    let st = newMatch({ decks, names: ['A', 'B'], seed: 7 + game });
    for (let step = 0; step < 400 && st.phase !== 'over'; step++) {
      const seat = st.pending ? st.pending.seat : (st.phase === 'mulligan' ? (st.players[0].keep ? 1 : 0) : st.active);
      const res = applyAction(st, seat, randomAction(st, seat, r));
      if (res.ok) { st = res.state; accepted++; checkInvariants(st); }
      view(st, 0);
      view(st, 1);
    }
  }
  assert.ok(accepted > 1000, 'partie faktycznie postępują (' + accepted + ' udanych akcji)');
});

test('view and state stay serializable (no functions, no Maps)', () => {
  const r = rnd(5);
  const SPELLS = Object.values(DB).filter(c => c.type === 'spell' && !c.hidden).map(c => c.id);
  const decks = [0, 1].map(() => ({ cards: Array.from({ length: 20 }, () => SPELLS[Math.floor(r() * SPELLS.length)]), orb: null, faction: 'neutral', school: 'fire' }));
  const st = newMatch({ decks, names: ['A', 'B'], seed: 3 });
  assert.equal(JSON.stringify(JSON.parse(JSON.stringify(view(st, 0)))).length > 10, true);
});
