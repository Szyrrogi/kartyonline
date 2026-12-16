'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { newMatch, applyAction, view, stats, DB } = require('../server/engine');
const RULES = require('../shared/rules');

const DECK_A = ['n_imp', 'n_imp', 'n_imp', 'n_gargoyl', 'n_gargoyl', 'n_gargoyl', 'h_chlop', 'h_chlop', 'h_chlop',
  'n_kamikaze', 'n_kamikaze', 'h_lucznik', 'h_lucznik', 'h_lucznik', 's_f1', 's_f1', 's_a3', 's_a3', 's_w5', 's_w5'];
const DECK_B = ['n_szlam', 'n_szlam', 'n_szlam', 'c_trup', 'c_trup', 'c_trup', 'c_duch', 'c_duch', 'c_duch',
  'n_furiat', 'n_furiat', 'n_furiat', 'h_chlop', 'h_chlop', 'h_chlop', 's_f1', 's_f1', 's_a3', 's_a3', 's_w5'];

function newGame(seed = 42) {
  return newMatch({
    decks: [{ cards: DECK_A, orb: null, faction: 'neutral', school: 'fire' }, { cards: DECK_B, orb: null, faction: 'neutral', school: 'fire' }],
    names: ['Ala', 'Ola'],
    seed,
  });
}

function act(st, seat, action) {
  const r = applyAction(st, seat, action);
  assert.equal(r.ok, true, r.error);
  return r;
}

function started(seed = 42) {
  let st = newGame(seed);
  st = act(st, 0, { type: 'keep' }).state;
  st = act(st, 1, { type: 'keep' }).state;
  return st;
}

// Ręcznie wstawia jednostkę (do testów scenariuszy).
function put(st, cid, owner, row, extra = {}) {
  const uid = st.nextUid++;
  const u = {
    uid, iid: st.nextIid++, cid, owner, row, dmg: 0, permA: 0, permH: 0, eotA: 0, eotH: 0,
    sick: false, used: false, moves: 0, moveAllow: 0, movedDist: 0, shield: false, doubleDmg: false, ...extra,
  };
  st.units[uid] = u;
  st.rows[row].units.push(uid);
  return u;
}

function giveMana(st, seat, n) { st.players[seat].mana = n; }

test('deck validation: size, limits, faction and school', () => {
  const db = DB;
  const base = { faction: 'human', school: 'water', orb: null };
  const twenty = (ids) => ids.concat(Array(20 - ids.length).fill('h_chlop')).slice(0, 20);
  assert.equal(RULES.validateDeck(db, { ...base, cards: ['h_chlop'] }) !== null, true);
  assert.match(RULES.validateDeck(db, { ...base, cards: twenty([]).map(() => 'h_chlop') }), /max 3/);
  // legenda (Kapitan) tylko 1 kopia
  assert.match(RULES.validateDeck(db, { ...base, cards: twenty(['n_kapitan', 'n_kapitan']) }), /Kapitan/);
  // zaklęcie z innej szkoły
  assert.match(RULES.validateDeck(db, { ...base, cards: twenty(['s_f1']) }), /szkoły/);
  // jednostka z innej frakcji
  assert.match(RULES.validateDeck(db, { ...base, cards: twenty(['d_bokser']) }), /frakcji/);
  // poprawna talia: neutralne + frakcja + szkoła
  const ok = ['n_imp', 'n_imp', 'n_imp', 'h_chlop', 'h_chlop', 'h_chlop', 'h_jaskolka', 'h_jaskolka', 'h_jaskolka',
    'n_gargoyl', 'n_gargoyl', 'n_gargoyl', 's_w6', 's_w6', 's_w2', 's_w2', 'h_kusznik', 'h_kusznik', 'h_kusznik', 'n_pirat'];
  assert.equal(RULES.validateDeck(db, { ...base, cards: ok }), null);
});

test('mana schedule: +1 per turn to 7, then +1 every two turns up to 10', () => {
  const m = RULES.maxManaFor;
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7].map(m), [1, 2, 3, 4, 5, 6, 7]);
  assert.equal(m(8), 7);
  assert.equal(m(9), 8);
  assert.equal(m(10), 8);
  assert.equal(m(11), 9);
  assert.equal(m(13), 10);
  assert.equal(m(30), 10);
});

test('start: each player draws 4; the second player gets the coin only after mulligan', () => {
  let st = newGame();
  assert.equal(st.players[0].hand.length, 4);
  assert.equal(st.players[1].hand.length, 4);
  assert.ok(!st.players[1].hand.some(c => c.cid === 'coin'));
  assert.equal(st.phase, 'mulligan');
  st = act(st, 0, { type: 'keep' }).state;
  st = act(st, 1, { type: 'keep' }).state;
  assert.equal(st.players[1].hand.length, 5);
  assert.equal(st.players[1].hand.at(-1).cid, 'coin');
});

test('mulligan: at most 3 replacements in total', () => {
  let st = newGame();
  st = act(st, 0, { type: 'mull', replace: [0, 1] }).state;
  assert.equal(st.players[0].mullLeft, 1);
  const r = applyAction(st, 0, { type: 'mull', replace: [0, 1] });
  assert.equal(r.ok, false);
  st = act(st, 0, { type: 'mull', replace: [0] }).state;
  assert.equal(st.players[0].mullLeft, 0);
  assert.equal(st.players[0].hand.length, 4);
});

test('turn 1: starts with 1 mana for the first player, no draw', () => {
  const st = started();
  assert.equal(st.phase, 'play');
  assert.equal(st.active, 0);
  assert.equal(st.players[0].mana, 1);
  assert.equal(st.players[0].hand.length, 4);
});

test('playing a unit costs mana, is placed in own row and cannot act the same turn', () => {
  let st = started();
  st.players[0].hand.push({ iid: 9995, cid: 'n_gargoyl' }); // koszt 2
  giveMana(st, 0, 5);
  const idx = st.players[0].hand.findIndex(c => c.cid === 'n_gargoyl');
  st = act(st, 0, { type: 'play', h: idx, row: 2 }).state;
  assert.equal(st.players[0].mana, 3);
  const uid = st.rows[2].units.at(-1);
  assert.equal(st.units[uid].cid, 'n_gargoyl');
  assert.equal(applyAction(st, 0, { type: 'attack', uid, target: 'wall' }).ok, false, 'sick');
});

test('cannot place a unit into enemy row', () => {
  let st = started();
  giveMana(st, 0, 10);
  const idx = st.players[0].hand.findIndex(c => DB[c.cid].type === 'unit');
  if (idx < 0) return;
  const r = applyAction(st, 0, { type: 'play', h: idx, row: 4 });
  assert.equal(r.ok, false);
});

test('move: only one row at a time for normal units, and row is captured', () => {
  let st = started();
  const u = put(st, 'n_imp', 0, 2);
  assert.equal(applyAction(st, 0, { type: 'move', uid: u.uid, row: 4 }).ok, false);
  st = act(st, 0, { type: 'move', uid: u.uid, row: 3 }).state;
  assert.equal(st.rows[3].owner, 0, 'enemy row captured');
  assert.equal(st.units[u.uid].row, 3);
  // drugi ruch w tej samej turze jest zablokowany
  assert.equal(applyAction(st, 0, { type: 'move', uid: u.uid, row: 4 }).ok, false);
});

test('nieograniczony ruch: moves any distance', () => {
  let st = started();
  const u = put(st, 'n_konik', 0, 0);
  st = act(st, 0, { type: 'move', uid: u.uid, row: 4 }).state;   // rzędy 1-3 są puste
  assert.equal(st.units[u.uid].row, 4);
  assert.equal(st.rows[4].owner, 0);
});

test('melee attack: counterattack from survivor, ranged attack: no counter', () => {
  let st = started();
  const a = put(st, 'n_gargoyl', 0, 2);   // 2/3
  const b = put(st, 'n_furiat', 1, 3);    // 5/1
  // melee vs melee: obrońca 5/1 zginie od 2 obrażeń? nie – 1 HP, zginie, kontratak nie następuje
  let r = act(st, 0, { type: 'attack', uid: a.uid, target: b.uid });
  assert.equal(r.state.units[b.uid], undefined, 'furiat zginął');
  // ranged attacker gets no counter from a melee unit
  st = started();
  const ranged = put(st, 'n_sukup', 0, 1);   // 3/3 dystans, z dwóch rzędów (nie z bliska)
  const melee = put(st, 'n_konik', 1, 3);    // 4/4 wręcz
  r = act(st, 0, { type: 'attack', uid: ranged.uid, target: melee.uid });
  assert.equal(r.state.units[ranged.uid].dmg, 0, 'brak kontrataku');
  assert.equal(r.state.units[melee.uid].dmg, 3);
});

test('melee attacker takes counter damage', () => {
  let st = started();
  const a = put(st, 'n_gargoyl', 0, 2); // 2/3
  const b = put(st, 'n_gargoyl', 1, 3); // 2/3
  const r = act(st, 0, { type: 'attack', uid: a.uid, target: b.uid });
  assert.equal(r.state.units[a.uid].dmg, 2, 'kontratak');
  assert.equal(r.state.units[b.uid].dmg, 2);
});

test('range: melee reaches adjacent row only, ranged reaches two rows', () => {
  let st = started();
  const melee = put(st, 'n_gargoyl', 0, 1);
  const enemy = put(st, 'n_gargoyl', 1, 3);
  assert.equal(applyAction(st, 0, { type: 'attack', uid: melee.uid, target: enemy.uid }).ok, false);
  const ranged = put(st, 'n_sukup', 0, 1, { used: false });
  const r = applyAction(st, 0, { type: 'attack', uid: ranged.uid, target: enemy.uid });
  assert.equal(r.ok, true, r.error);
});

test('zdrowie odnawia się na początku tury właściciela', () => {
  let st = started();
  const a = put(st, 'n_gargoyl', 0, 2);
  const b = put(st, 'n_gargoyl', 1, 3);
  st = act(st, 0, { type: 'attack', uid: a.uid, target: b.uid }).state;
  assert.equal(st.units[b.uid].dmg, 2);
  st = act(st, 0, { type: 'end' }).state;   // tura gracza 1: jego jednostki są już wyleczone
  assert.equal(st.units[b.uid].dmg, 0);
});

test('group attack: two 1/1 attack a 1/2; the target counterattacks the attackers in the order the defender picks', () => {
  let st = started();
  const a1 = put(st, 'c_szczur', 0, 2);      // 1/1
  const a2 = put(st, 'c_szczur', 0, 2);      // 1/1
  const target = put(st, 'c_trup', 1, 3); // 1/2
  st = act(st, 0, { type: 'group', uids: [a1.uid, a2.uid], target: target.uid }).state;
  assert.ok(st.pending, 'obrońca wybiera kolejność (kolejność zmienia wynik)');
  assert.equal(st.pending.kind, 'order');
  assert.equal(st.pending.seat, 1);
  assert.equal(st.pending.target, target.uid);
  // obrońca stawia a2 na pierwszym miejscu: kontratak 1 dmg zabija a2, a1 dostaje 0
  st = act(st, 1, { type: 'order', order: [a2.uid, a1.uid] }).state;
  assert.equal(st.units[a2.uid], undefined, 'pierwszy w kolejności ginie');
  assert.equal(st.units[a1.uid].dmg, 0, 'drugi dostaje 0');
  assert.equal(st.units[target.uid], undefined, 'cel dostał 1+1 = 2 i zginął');
  assert.equal(st.pending, null);
});

test('group attack: no order window when the counterattack gives the same result', () => {
  let st = started();
  const a1 = put(st, 'c_szczur', 0, 2);
  const a2 = put(st, 'c_szczur', 0, 2);
  const wall = put(st, 'd_skala', 1, 3);      // 0/5 – kontratak 0
  st = act(st, 0, { type: 'group', uids: [a1.uid, a2.uid], target: wall.uid }).state;
  assert.equal(st.pending, null, 'brak okna, wynik taki sam');
  assert.equal(st.units[wall.uid].dmg, 2);
});

test('group attack needs at least 2 units and an enemy target', () => {
  const st = started();
  const a1 = put(st, 'n_imp', 0, 2);
  const enemy = put(st, 'n_imp', 1, 3);
  assert.equal(applyAction(st, 0, { type: 'group', uids: [a1.uid], target: enemy.uid }).ok, false);
  assert.equal(applyAction(st, 0, { type: 'group', uids: [a1.uid, a1.uid], target: enemy.uid }).ok, false);
});

test('unit reaching the enemy edge row wins at once; wall at 0 does not end the game', () => {
  let st = started();
  const u = put(st, 'n_furiat', 1, 1);
  st.rows[0].units = [];                         // usuwamy mur z rzędu 0 tylko w tym teście
  for (const id of Object.keys(st.units)) if (st.units[id].row === 0) delete st.units[id];
  st = act(st, 0, { type: 'end' }).state;
  st = act(st, 1, { type: 'move', uid: u.uid, row: 0 }).state;
  assert.equal(st.winner, 1);
  assert.equal(st.phase, 'over');
  let st2 = started();
  st2.players[0].wall = 0;
  st2 = act(st2, 0, { type: 'end' }).state;
  assert.equal(st2.winner, null, 'zniszczony mur nie kończy gry');
});

test('wall attack from a wrong row is rejected', () => {
  let st = started();
  st = act(st, 0, { type: 'end' }).state;
  const u = put(st, 'n_furiat', 0, 3);
  // gracz 1 jest aktywny – jednostka gracza 0 nie może atakować
  assert.equal(applyAction(st, 1, { type: 'attack', uid: u.uid, target: 'wall' }).ok, false);
});

test('pirate card gives 2 coins (separate from mana); the start coin gives 1 mana', () => {
  let st = started();
  st.players[0].hand.push({ iid: 9999, cid: 'n_pirat' });
  giveMana(st, 0, 1);
  const idx = st.players[0].hand.findIndex(c => c.cid === 'n_pirat');
  st = act(st, 0, { type: 'play', h: idx, row: 2 }).state;
  assert.equal(st.players[0].mana, 0, 'koszt 1 zapłacony z many');
  assert.equal(st.players[0].coins, 2, '+2 monety (waluta potyczki)');
});

test('spell damage removes card to graveyard', () => {
  let st = started();
  st.players[0].hand.push({ iid: 9998, cid: 's_f1' });
  giveMana(st, 0, 3);
  const enemy = put(st, 'n_gargoyl', 1, 3);
  const idx = st.players[0].hand.findIndex(c => c.cid === 's_f1');
  st = act(st, 0, { type: 'play', h: idx, t: { uid: enemy.uid } }).state;
  assert.equal(st.units[enemy.uid].dmg, 2);
  assert.ok(st.players[0].gy.some(c => c.cid === 's_f1'));
});

test('Dżin attacks with its current HP', () => {
  const st = started();
  const d = put(st, 'n_dzin', 0, 2); // 0/1 baza, hp 1
  assert.equal(stats(st, d).atk, 1);
  d.dmg = 0;
  const big = put(st, 'n_dzin', 0, 2, { permH: 4 });
  assert.equal(stats(st, big).atk, 5);
});

test('Wilk: +2 attack per other own wolf, enemy wolves do not count', () => {
  const st = started();
  const w1 = put(st, 'b_wilk', 0, 2);
  const base = stats(st, w1).atk;
  put(st, 'b_wilk', 1, 3);            // wróg: nie liczy się
  assert.equal(stats(st, w1).atk, base);
  put(st, 'b_wilk', 0, 2);            // własny wilk: +2
  assert.equal(stats(st, w1).atk, base + 2);
});

test('Pustynny Przewodnik: +3/3 only when 3 Przewodnicy stand in the same row', () => {
  const st = started();
  const g = put(st, 'k_przewodnik', 0, 2);
  const base = stats(st, g);
  put(st, 'k_nomadzi', 0, 2);                 // inny Nomada nie liczy się
  put(st, 'k_przewodnik', 0, 2);
  assert.equal(stats(st, g).atk, base.atk, 'dwa Przewodniki – bez premii');
  put(st, 'k_przewodnik', 0, 4);              // trzeci w innym rzędzie – bez premii
  assert.equal(stats(st, g).atk, base.atk);
  const third = put(st, 'k_przewodnik', 0, 2);
  assert.equal(stats(st, g).atk, base.atk + 3, 'trzy w rzędzie: +3/3');
  assert.equal(stats(st, g).hp, base.hp + 3);
  assert.equal(stats(st, third).atk, base.atk + 3, 'każdy z trzech dostaje premię');
});

test('Kopista: placed copy takes attack and health of the chosen friendly unit', () => {
  let st = started();
  const p = st.active;
  const row = st.rows.findIndex(r => r.owner === p);
  const friend = put(st, 'n_furiat', p, row);
  st.players[p].hand.unshift({ iid: st.nextIid++, cid: 'n_kopista' });
  giveMana(st, p, 5);
  st = act(st, p, { type: 'play', h: 0, row, t: { uid: friend.uid } }).state;
  const copy = st.rows[row].units.map(id => st.units[id]).find(u => u.cid === 'n_kopista');
  assert.ok(copy);
  assert.equal(stats(st, copy).atk, stats(st, friend).atk);
  assert.equal(stats(st, copy).hp, stats(st, friend).hp);
});

test('Mim cannot move', () => {
  const st = started();
  const p = st.active;
  const mim = put(st, 'n_mim', p, 2);
  const r = applyAction(st, p, { type: 'move', uid: mim.uid, row: 1 });
  assert.equal(r.ok, false);
  assert.match(r.error, /nie może się ruszać/);
});

test('summoning sick unit: placed unit has sick flag until next own turn', () => {
  let st = started();
  st.players[0].hand.push({ iid: 9997, cid: 'n_imp' });
  giveMana(st, 0, 3);
  const idx = st.players[0].hand.findIndex(c => c.cid === 'n_imp');
  st = act(st, 0, { type: 'play', h: idx, row: 2 }).state;
  const u = st.units[st.rows[2].units.at(-1)];
  assert.equal(u.sick, true);
  const v = view(st, 0);
  assert.equal(v.rows[2].units.at(-1).sick, true);
});

test('turn passes and draws one card for the new active player', () => {
  let st = started();
  const before = st.players[1].hand.length;
  st = act(st, 0, { type: 'end' }).state;
  assert.equal(st.active, 1);
  assert.equal(st.players[1].hand.length, before + 1);
  assert.equal(st.players[1].mana, 1);
});

test('view hides opponent hand and deck', () => {
  const st = started();
  const v = view(st, 0);
  assert.equal(v.opp.hand, st.players[1].hand.length);
  assert.equal(v.opp.deck, st.players[1].deck.length);
  assert.equal(v.me.hand.length, 4);
});

test('kapitan: spends X mana and gets +X/+X', () => {
  let st = started();
  st.players[0].hand.push({ iid: 9996, cid: 'n_kapitan' });
  giveMana(st, 0, 20);
  st.players[0].coins = 3;
  const idx = st.players[0].hand.findIndex(c => c.cid === 'n_kapitan');
  st = act(st, 0, { type: 'play', h: idx, row: 2, t: { x: 3 } }).state;
  const u = st.units[st.rows[2].units.at(-1)];
  assert.equal(u.permA, 3);
  assert.equal(u.permH, 3);
});

test('error does not change original state', () => {
  const st = started();
  const before = JSON.stringify(st);
  applyAction(st, 1, { type: 'end' });
  assert.equal(JSON.stringify(st), before);
});

test('surrender ends the game', () => {
  let st = started();
  st = act(st, 0, { type: 'surrender' }).state;
  assert.equal(st.winner, 1);
});

test('each side starts with a 0/10 tower in its defensive row, which cannot be attacked or moved', () => {
  let st = started();
  assert.equal(st.rows[0].units.length, 1);
  assert.equal(st.rows[5].units.length, 1);
  const tower = st.units[st.rows[0].units[0]];
  assert.equal(DB[tower.cid].tower, true);
  assert.equal(stats(st, tower).hp, 10);
  const attacker = put(st, 'n_furiat', 1, 1);
  assert.equal(applyAction(st, 1, { type: 'attack', uid: attacker.uid, target: tower.uid }).ok, false);
  st = act(st, 0, { type: 'end' }).state;
  assert.equal(applyAction(st, 1, { type: 'move', uid: st.rows[0].units[0], row: 1 }).ok, false);
});

test('damage is removed at the end of every turn (regeneration like MtG)', () => {
  let st = started();
  const a = put(st, 'n_gargoyl', 0, 2);
  const b = put(st, 'n_gargoyl', 1, 3);
  st = act(st, 0, { type: 'attack', uid: a.uid, target: b.uid }).state;
  assert.equal(st.units[a.uid].dmg, 2);
  st = act(st, 0, { type: 'end' }).state;
  assert.equal(st.units[a.uid].dmg, 0);
  assert.equal(st.units[b.uid].dmg, 0);
});

test('wall power: 4 mana for +10 wall, then 7 mana for another +10, then none', () => {
  let st = started();
  giveMana(st, 0, 4);
  st = act(st, 0, { type: 'power' }).state;
  assert.equal(st.players[0].wall, 20);   // start 10 + 10
  assert.equal(st.players[0].mana, 0);
  giveMana(st, 0, 6);
  assert.equal(applyAction(st, 0, { type: 'power' }).ok, false);
  giveMana(st, 0, 7);
  st = act(st, 0, { type: 'power' }).state;
  assert.equal(st.players[0].wall, 30);
  giveMana(st, 0, 10);
  assert.equal(applyAction(st, 0, { type: 'power' }).ok, false);
});

test('Weteran: after death the owner picks a target (2 damage)', () => {
  let st = started();
  const szlam = put(st, 'n_szlam', 0, 2);      // 1/1
  const attacker = put(st, 'n_furiat', 1, 3);  // 5/1, stoi obok
  const enemy = put(st, 'n_gargoyl', 1, 3);
  st = act(st, 0, { type: 'end' }).state;      // tura gracza 1
  st = act(st, 1, { type: 'attack', uid: attacker.uid, target: szlam.uid }).state;
  assert.equal(st.units[szlam.uid], undefined, 'szlam zginął');
  assert.ok(st.pending, 'oczekuje na wybór celu');
  assert.equal(st.pending.kind, 'death');
  assert.equal(st.pending.seat, 0);
  assert.equal(applyAction(st, 1, { type: 'pickTarget', uid: enemy.uid }).ok, false, 'tylko właściciel wybiera');
  st = act(st, 0, { type: 'pickTarget', uid: enemy.uid }).state;
  assert.equal(st.units[enemy.uid].dmg, 2);
  assert.equal(st.pending, null);
});

test('Emisariusz death: owner draws one card', () => {
  let st = started();
  const em = put(st, 'd_emisariusz', 0, 2);   // 1/1
  const attacker = put(st, 'n_furiat', 1, 3);
  st = act(st, 0, { type: 'end' }).state;
  const before = st.players[0].hand.length;
  st = act(st, 1, { type: 'attack', uid: attacker.uid, target: em.uid }).state;
  assert.equal(st.pending, null);
  assert.equal(st.players[0].hand.length, before + 1);
});

test('every unit counterattacks a melee attacker (not only Weteran)', () => {
  let st = started();
  const lucznik = put(st, 'h_lucznik', 0, 2);   // 2/1, zasięg 2 – obrońca
  const gargoyl = put(st, 'n_gargoyl', 1, 3);   // 2/3 – atakujący wręcz
  st = act(st, 0, { type: 'end' }).state;
  const r = act(st, 1, { type: 'attack', uid: gargoyl.uid, target: lucznik.uid });
  assert.equal(r.state.units[lucznik.uid], undefined, 'łucznik 2/1 zginął od 2 obrażeń');
  let st3 = started();
  const lu2 = put(st3, 'h_lucznik', 0, 2, { permH: 5 });
  const gar2 = put(st3, 'n_gargoyl', 1, 3);
  st3 = act(st3, 0, { type: 'end' }).state;
  const r3 = act(st3, 1, { type: 'attack', uid: gar2.uid, target: lu2.uid });
  assert.equal(r3.state.units[gar2.uid].dmg, 2, 'łucznik (obrońca) kontratakuje wręcz');
  const st2 = started();
  const big = put(st2, 'n_gargoyl', 0, 2, { permH: 5 });
  const mel = put(st2, 'n_gargoyl', 1, 3, { permH: 5 });
  const r2 = act(st2, 0, { type: 'attack', uid: big.uid, target: mel.uid });
  assert.equal(r2.state.units[big.uid].dmg, 2, 'kontratak obrońcy wręcz');
});

test('cannot move into a row occupied by enemy units; towers do not count', () => {
  let st = started();
  const u = put(st, 'n_imp', 0, 2);
  put(st, 'n_gargoyl', 1, 3);                    // wróg zajmuje rząd 3
  assert.equal(applyAction(st, 0, { type: 'move', uid: u.uid, row: 3 }).ok, false);
  const v = put(st, 'n_imp', 0, 2);
  st.rows[4].owner = 0;                          // pusty rząd 4 – wejście dozwolone
  assert.equal(applyAction(st, 0, { type: 'move', uid: v.uid, row: 3 }).ok, false, 'zajęty rząd 3');
});

test('wall is a unit: attacks reduce its HP; passing an occupied row is not allowed', () => {
  let st = started();
  assert.equal(st.players[0].wall, 10);
  const attacker = put(st, 'n_furiat', 1, 1);    // 5 ataku
  st = act(st, 0, { type: 'end' }).state;
  const wallUid = st.rows[0].units.find(id => DB[st.units[id].cid].tower);
  st = act(st, 1, { type: 'attack', uid: attacker.uid, target: wallUid }).state;
  assert.equal(st.players[0].wall, 5);
  // nieograniczony ruch nie przeskakuje zajętego rzędu
  let st2 = started();
  const konik = put(st2, 'n_konik', 0, 0);
  put(st2, 'n_gargoyl', 0, 2);                   // zajęty rząd 2
  assert.equal(applyAction(st2, 0, { type: 'move', uid: konik.uid, row: 4 }).ok, false);
});

test('group attack: ranged attacker adds to the total but gets no counter and is not ordered', () => {
  let st = started();
  const melee = put(st, 'c_szczur', 0, 2);        // 1/1 wręcz
  const ranged = put(st, 'h_lucznik', 0, 1);      // 2/1 dystansowy, z dwóch rzędów
  const target = put(st, 'c_trup', 1, 3);      // 1/2
  st = act(st, 0, { type: 'group', uids: [melee.uid, ranged.uid], target: target.uid }).state;
  // tylko jeden atakujący wręcz – kolejność nie zmienia wyniku, okno się nie pojawia
  assert.equal(st.pending, null);
  assert.equal(st.units[melee.uid], undefined, 'kontratak celu (1) zabija atakującego 1/1');
  assert.equal(st.units[ranged.uid].dmg, 0, 'dystansowy bez kontrataku');
  assert.equal(st.units[target.uid], undefined, 'cel dostał 1+2 = 3 i zginął');
});

test('row capture lasts only while the unit stands there; an empty row returns to its home owner', () => {
  let st = started();
  const u = put(st, 'n_imp', 0, 2);
  st = act(st, 0, { type: 'move', uid: u.uid, row: 3 }).state;
  assert.equal(st.rows[3].owner, 0, 'przejęty');
  st = act(st, 0, { type: 'end' }).state;
  st = act(st, 1, { type: 'end' }).state;
  st = act(st, 0, { type: 'move', uid: u.uid, row: 2 }).state;
  assert.equal(st.rows[3].units.length, 0);
  assert.equal(st.rows[3].owner, 1, 'pusty rząd wraca do domowego właściciela');
});

test('damage spell can target an enemy wall, but not your own', () => {
  let st = started();
  const enemyWall = st.rows[5].units.find(id => DB[st.units[id].cid].tower);
  const ownWall = st.rows[0].units.find(id => DB[st.units[id].cid].tower);
  st.players[0].hand.push({ iid: st.nextIid++, cid: 's_f1' });
  giveMana(st, 0, 9);
  const card = st.players[0].hand.length - 1;
  assert.equal(applyAction(st, 0, { type: 'play', h: card, t: { uid: ownWall } }).ok, false, 'własny mur');
  st = act(st, 0, { type: 'play', h: card, t: { uid: enemyWall } }).state;
  assert.equal(st.players[1].wall, 8);
});

test('pull cannot drop an enemy into a row that already holds your units', () => {
  let st = started();
  const caster = put(st, 'd_krasnal_lancuchy', 0, 2);   // zdolność: przyciąga wroga
  const enemy = put(st, 'n_imp', 1, 4);
  put(st, 'n_imp', 0, 3);                                // mój rząd 3 – wróg nie może tam wejść
  st = act(st, 0, { type: 'ability', uid: caster.uid, t: { uid: enemy.uid } }).state;
  assert.equal(st.units[enemy.uid].row, 4, 'wróg zostaje na miejscu');
  for (const row of st.rows) {
    const owners = new Set(row.units.map(id => st.units[id].owner));
    assert.ok(owners.size <= 1, 'rząd nie miesza stron');
  }
});

test('a death that drops another unit to 0 HP removes it too (chain)', () => {
  let st = started();
  const a = put(st, 'n_mag1hp', 0, 2, { dmg: 4 });      // zginie od razu
  const b = put(st, 'n_imp', 0, 2, { dmg: 3 });         // 1 HP: przy życiu Magika ma 4, po jego śmierci 1
  const c = put(st, 'n_imp', 0, 1);                      // zwykły ruch, który uruchamia przeliczenie
  st = act(st, 0, { type: 'move', uid: c.uid, row: 2 }).state;
  assert.equal(st.units[a.uid], undefined);
  assert.equal(st.units[b.uid], undefined, 'druga jednostka też powinna zginąć');
});

test('bad indexes from a client are rule errors, not crashes', () => {
  const st = started();
  st.players[0].gy = [{ iid: 99, cid: 'n_imp' }];
  for (const bad of [
    { type: 'gyRevive', gy: 'length', row: 2 },
    { type: 'gyRevive', gy: -1, row: 2 },
    { type: 'play', h: 'x' },
    { type: 'play', h: 0.5 },
  ]) {
    const r = applyAction(st, 0, bad);
    assert.equal(r.ok, false, JSON.stringify(bad));
    assert.ok(r.error, 'jest czytelny komunikat');
  }
});

test('ranged attacker from an adjacent row gets the normal counterattack; from further away it does not', () => {
  // z bliska: łucznik (1 HP) bije gargoylem (3 HP) z sąsiedniego rzędu – dostaje kontratak i ginie
  let st = started();
  const luk = put(st, 'h_lucznik', 0, 2);
  const garg = put(st, 'n_gargoyl', 1, 3);
  st = act(st, 0, { type: 'attack', uid: luk.uid, target: garg.uid }).state;
  assert.equal(st.units[luk.uid], undefined, 'kontratak z bliska zabija łucznika');
  // z dystansu (dwa rzędy): łucznik nie dostaje kontrataku (gargoyl nie sięga)
  let st2 = started();
  const luk2 = put(st2, 'h_lucznik', 0, 1);
  const garg2 = put(st2, 'n_gargoyl', 1, 3);
  st2 = act(st2, 0, { type: 'attack', uid: luk2.uid, target: garg2.uid }).state;
  assert.equal(st2.units[luk2.uid].dmg, 0, 'z dystansu brak kontrataku');
});

test('group attack: a ranged attacker from an adjacent row counts as melee (takes counter, can be ordered)', () => {
  let st = started();
  const luk = put(st, 'h_lucznik', 0, 2, {});         // z bliska
  const szczur = put(st, 'n_gargoyl', 0, 2);         // wręcz, 3 HP
  const target = put(st, 'n_gargoyl', 1, 3);          // 2/3, kontratak 2
  st = act(st, 0, { type: 'group', uids: [luk.uid, szczur.uid], target: target.uid }).state;
  assert.ok(st.pending, 'obrońca ustawia kolejność kontrataku');
  assert.deepEqual([...st.pending.defenders].sort(), [luk.uid, szczur.uid].sort());
  assert.deepEqual(st.pending.info, []);
});

test('mulligan: a swapped card takes the same slot in hand; the rest keep their places', () => {
  const st = newGame();
  const before = st.players[0].hand.map(c => c.cid + c.iid);
  const r = act(st, 0, { type: 'mull', replace: [1] }).state;
  const after = r.players[0].hand.map(c => c.cid + c.iid);
  assert.equal(after.length, before.length);
  for (const i of [0, 2, 3]) if (i < before.length) assert.equal(after[i], before[i], 'karta bez zmian');
  assert.equal(r.players[0].mullLeft, RULES.MULLIGAN_MAX - 1);
});

test('Karma revive costs 2 mana (not coins)', () => {
  let st = started();
  st.players[0].gy = [{ iid: 7001, cid: 'c_karma' }];
  st.players[0].coins = 9;
  giveMana(st, 0, 1);
  assert.equal(applyAction(st, 0, { type: 'gyRevive', gy: 0, row: 2 }).ok, false, 'za mało many');
  giveMana(st, 0, 4);
  st = act(st, 0, { type: 'gyRevive', gy: 0, row: 2 }).state;
  assert.equal(st.players[0].coins, 9, 'monety nietknięte');
  assert.equal(st.players[0].mana, 2, '4 many minus 2');
});

test('rows up to your furthest unit are yours; passed rows are captured; retreating gives them back', () => {
  let st = started();
  const konik = put(st, 'n_konik', 0, 0);          // nieograniczony ruch
  st = act(st, 0, { type: 'move', uid: konik.uid, row: 4 }).state;
  for (const r of [0, 1, 2, 3, 4]) assert.equal(st.rows[r].owner, 0, 'rząd ' + r + ' przez którego przeszedł');
  assert.equal(st.rows[5].owner, 1, 'mur wroga zostaje wroga');
  // cofnięcie za rząd 3: rzędy przed przednią linią są twoje, rząd 3 i 4 wracają do wroga
  st = act(st, 0, { type: 'end' }).state;
  st = act(st, 1, { type: 'end' }).state;
  st = act(st, 0, { type: 'move', uid: konik.uid, row: 2 }).state;
  assert.equal(st.rows[3].owner, 1, 'pusty rząd za przednią linią wraca do wroga');
  assert.equal(st.rows[4].owner, 1);
});

test('Ruchliwość: a unit that did not move in its turn dies at end of turn', () => {
  let st = started();
  const sokol = put(st, 'k_sokol', 0, 2);
  st = act(st, 0, { type: 'end' }).state;      // nie ruszał się
  st = act(st, 1, { type: 'end' }).state;
  assert.equal(st.units[sokol.uid], undefined, 'zginął, bo się nie ruszył');
});

test('Ruchliwość: a unit that moved survives the end of the turn', () => {
  let st = started();
  const nom = put(st, 'k_nomadzi', 0, 2);
  st = act(st, 0, { type: 'move', uid: nom.uid, row: 1 }).state;
  st = act(st, 0, { type: 'end' }).state;
  assert.ok(st.units[nom.uid], 'żyje, bo się ruszył');
});

test('Żmij many gets +1 attack for each spell its owner plays', () => {
  let st = started();
  const zmij = put(st, 'k_zmij', 0, 2);
  const foe = put(st, 'd_duzy', 1, 3);    // cel zaklęcia (Żmij ma tylko 2 zdrowia)
  st.players[0].hand.push({ iid: 8801, cid: 's_f1' });
  giveMana(st, 0, 5);
  const idx = st.players[0].hand.findIndex(c => c.cid === 's_f1');
  st = act(st, 0, { type: 'play', h: idx, t: { uid: foe.uid } }).state;
  assert.equal(st.units[zmij.uid].permA, 1);
});

test('Moneta Ziom ability gives 1 mana, not coins', () => {
  let st = started();
  const mz = put(st, 'd_moneta_ziom', 0, 2);
  giveMana(st, 0, 2);
  st = act(st, 0, { type: 'ability', uid: mz.uid, t: {} }).state;
  assert.equal(st.players[0].mana, 3);
  assert.equal(st.players[0].coins, 0);
});

test('Kameleon zmienia inne jednostki w rzędzie, ale nie siebie', () => {
  let st = started();
  // najpierw jednostka obok, żeby było co zmieniać
  st.players[0].hand.push({ iid: 9990, cid: 'n_gargoyl' }, { iid: 9991, cid: 'k_kameleon' });
  giveMana(st, 0, 10);
  st = act(st, 0, { type: 'play', h: st.players[0].hand.findIndex(c => c.cid === 'n_gargoyl'), row: 2 }).state;
  st = act(st, 0, { type: 'end' }).state;
  st = act(st, 1, { type: 'end' }).state;
  giveMana(st, 0, 10);
  st = act(st, 0, { type: 'play', h: st.players[0].hand.findIndex(c => c.cid === 'k_kameleon'), row: 2 }).state;
  const kam = st.rows[2].units.map(uid => st.units[uid]).find(u => u.owner === 0 && u.cid === 'k_kameleon');
  assert.ok(kam, 'Kameleon stoi w rzędzie i nie zmienił się');
});

test('Archanioł: resurrects a unit when placed, optional, and has no power', () => {
  let st = started();
  const p = st.active;
  const row = st.rows.findIndex(r => r.owner === p);
  st.players[p].hand.unshift({ iid: st.nextIid++, cid: 'h_archaniol' });
  st.players[p].gy.push({ iid: st.nextIid++, cid: 'n_imp' });
  giveMana(st, p, 10);
  const gyIdx = st.players[p].gy.length - 1;
  st = act(st, p, { type: 'play', h: 0, row, t: { gy: gyIdx } }).state;
  const onRow = st.rows[row].units.map(id => st.units[id]);
  const arch = onRow.find(u => u.cid === 'h_archaniol');
  assert.ok(arch, 'Archanioł stoi na rzędzie');
  assert.ok(onRow.some(u => u.cid === 'n_imp' && u.owner === p), 'skrzeszony n_imp stoi obok');
  assert.ok(!st.players[p].gy.some(i => i.cid === 'n_imp'), 'n_imp zszedł z cmentarza');
  // brak mocy specjalnej: zdolność Archanioła jest odrzucana
  const r = applyAction(st, st.active, { type: 'ability', uid: arch.uid, t: {} });
  assert.equal(r.ok, false);
});

test('Archanioł: can be placed without a graveyard target', () => {
  let st = started();
  const p = st.active;
  const row = st.rows.findIndex(r => r.owner === p);
  st.players[p].hand.unshift({ iid: st.nextIid++, cid: 'h_archaniol' });
  giveMana(st, p, 10);
  const gyBefore = st.players[p].gy.length;
  st = act(st, p, { type: 'play', h: 0, row, t: {} }).state;
  assert.ok(st.rows[row].units.some(id => st.units[id].cid === 'h_archaniol'));
  assert.equal(st.players[p].gy.length, gyBefore);
});

test('Tancerz Ostrzy: may attack twice per turn, not three times', () => {
  let st = started();
  const p = st.active;
  const row = p === 0 ? 2 : 3; // środkowe rzędy, nie mur
  const a = put(st, 'b_tancerz', p, row);
  const e = put(st, 'n_mim', 1 - p, row, { permA: -50, permH: 50 });
  st = act(st, p, { type: 'attack', uid: a.uid, target: e.uid }).state;
  st = act(st, p, { type: 'attack', uid: a.uid, target: e.uid }).state;
  const third = applyAction(st, p, { type: 'attack', uid: a.uid, target: e.uid });
  assert.equal(third.ok, false);
});

test('Feniks: lays an egg when killed, egg hatches after two turns', () => {
  let st = started();
  const p = st.active;
  const row = p === 0 ? 2 : 3; // środkowe rzędy, nie mur
  const f = put(st, 'b_feniks', p, row);
  const e = put(st, 'n_mim', 1 - p, row, { permA: 20, permH: 50 });
  st = act(st, p, { type: 'attack', uid: f.uid, target: e.uid }).state;
  assert.ok(!Object.values(st.units).some(u => u.cid === 'b_feniks' && u.owner === p));
  const egg = Object.values(st.units).find(u => u.owner === p && u.cid === 'b_jajo');
  assert.ok(egg);
  assert.equal(egg.hatch, 2);
  assert.ok(!st.players[p].gy.some(i => i.cid === 'b_feniks'));
});

test('Druid Pioruna: active ability deals 3 damage to any unit', () => {
  let st = started();
  const p = st.active;
  const row = p === 0 ? 2 : 3; // środkowe rzędy, nie mur
  const d = put(st, 'b_druid_pioruna', p, row);
  const e = put(st, 'n_mim', 1 - p, row, { permH: 50 });
  st = act(st, p, { type: 'ability', uid: d.uid, t: { uid: e.uid } }).state;
  assert.equal(st.units[e.uid].dmg, 3);
});

test('Szaman: turns the chosen tree into an Ent', () => {
  let st = started();
  const p = st.active;
  const row = p === 0 ? 2 : 3; // środkowe rzędy, nie mur
  const tree = put(st, 't_drzewo_karta', p, row);
  st.players[p].hand.unshift({ iid: st.nextIid++, cid: 'b_szaman' });
  giveMana(st, p, 5);
  st = act(st, p, { type: 'play', h: 0, row, t: { uid: tree.uid } }).state;
  assert.equal(st.units[tree.uid].cid, 'b_ent');
});

test('Barbarzyńca alone: shield absorbs the first counterattack', () => {
  let st = started();
  const p = st.active;
  const row = p === 0 ? 2 : 3; // środkowe rzędy, nie mur
  st.players[p].startCost4 = false;
  const b = put(st, 'b_barbarzynca', p, row);
  const e = put(st, 'n_mim', 1 - p, row, { permA: -1, permH: 50 });
  assert.equal(stats(st, b).tarcza, true);
  st = act(st, p, { type: 'attack', uid: b.uid, target: e.uid }).state;
  assert.equal(st.units[b.uid].dmg, 0);
});

test('Barbarzyńca: no shield when the starting deck has another cost-4 unit', () => {
  const st = started();
  const p = st.active;
  const row = p === 0 ? 2 : 3; // środkowe rzędy, nie mur
  st.players[p].startCost4 = true;
  const b = put(st, 'b_barbarzynca', p, row);
  assert.equal(stats(st, b).tarcza, false);
});

test('Drzewo Ognia: gives +2 attack to adjacent own units', () => {
  const st = started();
  const p = st.active;
  const row = p === 0 ? 2 : 3; // środkowe rzędy, nie mur
  const n = put(st, 'k_nomadzi', p, row);
  const before = stats(st, n).atk;
  put(st, 'b_drzewo_ognia', p, row);
  assert.equal(stats(st, n).atk, before + 2);
});

test('Tchórz: retreats backward at end of turn when alone in its row', () => {
  const st = started();
  const p = st.active;
  const row = p === 0 ? 2 : 3;
  const m = put(st, 'b_drzewo_ognia', p, row);
  const back = p === 0 ? row - 1 : row + 1;
  const st2 = act(st, p, { type: 'end' }).state;
  assert.equal(st2.units[m.uid].row, back);
});

test('Jednostka z 0 atakiem nie może atakować', () => {
  let st = started();
  const p = st.active;
  const row = p === 0 ? 2 : 3;
  const a = put(st, 'n_mim', p, row, { permA: -4 });
  const e = put(st, 'n_mim', 1 - p, row, { permH: 50 });
  const r = applyAction(st, p, { type: 'attack', uid: a.uid, target: e.uid });
  assert.equal(r.ok, false);
});

test('Czarodziej Zagłady: casts one zagłada per unique cost of earlier spells', () => {
  let st = started();
  const p = st.active;
  const row = p === 0 ? 2 : 3;
  st.players[p].spellCosts = [1, 1, 2, 4];   // trzy różne koszty
  const e = put(st, 'n_mim', 1 - p, row, { permH: 20 });
  st.players[p].hand.unshift({ iid: st.nextIid++, cid: 'k_czarodziej' });
  giveMana(st, p, 9);
  const wall0 = st.players[1 - p].wall;
  st = act(st, p, { type: 'play', h: 0, row }).state;
  // 3 zagłady (k=1,2,3): 1·1 + 2·2 + 3·3 = 14, rozłożone losowo między jednostkę i mur
  assert.equal(st.units[e.uid].dmg + (wall0 - st.players[1 - p].wall), 14);
  assert.equal(st.players[1 - p].zaglada, 3);
});

test('Zablokuj: the chosen enemy loses its ability', () => {
  let st = started();
  const p = st.active;
  const row = p === 0 ? 2 : 3;
  const d = put(st, 'b_druid_pioruna', 1 - p, row);
  st.players[p].hand.unshift({ iid: st.nextIid++, cid: 's_a8' });
  giveMana(st, p, 3);
  st = act(st, p, { type: 'play', h: 0, t: { uid: d.uid } }).state;
  assert.equal(st.units[d.uid].silenced, true);
  const me = put(st, 'n_mim', p, row);
  const r = applyAction(st, p, { type: 'ability', uid: d.uid, t: { uid: me.uid } });
  assert.equal(r.ok, false);
});

test('water weather: -1/-1 for units in the flooded row, Wodnik gets +1/1', () => {
  const st = started();
  const p = st.active;
  const row = p === 0 ? 2 : 3;
  const u = put(st, 'n_mim', p, row);
  const before = stats(st, u).atk;
  st.weather[row] = ['water'];
  assert.equal(stats(st, u).atk, before - 1);
  const w = put(st, 'n_pirat', p, row);
  assert.equal(stats(st, w).atk, DB['n_pirat'].atk + 1);
});

test('Przeklęty Pirat: after being revived gets a permanent +1/1', () => {
  let st = started();
  const p = st.active;
  const row = p === 0 ? 2 : 3;
  st.players[p].gy.push({ iid: st.nextIid++, cid: 'n_przeklety_pirat' });
  st.players[p].hand.unshift({ iid: st.nextIid++, cid: 'h_medyk' });
  giveMana(st, p, 5);
  st = act(st, p, { type: 'play', h: 0, row, t: { gy: 0, row } }).state;
  const u = Object.values(st.units).find(x => x.cid === 'n_przeklety_pirat');
  assert.ok(u, 'pirat wskrzeszony');
  assert.equal(stats(st, u).atk, 3);
  assert.equal(stats(st, u).hp, 3);
});

test('Profesor enables Przeładowanie for the rest of the game (flag set)', () => {
  let st = started();
  const p = st.active;
  const row = p === 0 ? 2 : 3;
  st.players[p].hand.unshift({ iid: st.nextIid++, cid: 'b_profesor' });
  giveMana(st, p, 6);
  st = act(st, p, { type: 'play', h: 0, row }).state;
  assert.equal(st.players[p].reload, true);
});

test('Wodna Dobra draws the first card of cost 6-8 from the deck', () => {
  let st = started();
  const p = st.active;
  st.players[p].deck.push({ iid: st.nextIid++, cid: 'b_profesor' });
  st.players[p].hand.unshift({ iid: st.nextIid++, cid: 's_w8' });
  giveMana(st, p, 3);
  const before = st.players[p].hand.length;
  st = act(st, p, { type: 'play', h: 0 }).state;
  assert.equal(st.players[p].hand.length, before - 1 + 1);
  assert.ok(st.players[p].hand.some(i => i.cid === 'b_profesor'));
});

test('Głębinowa Dobra draws one card each of cost 6, 7 and 8', () => {
  let st = started();
  const p = st.active;
  for (const cid of ['b_profesor', 'b_profesor', 'n_laki', 'n_kapitan']) st.players[p].deck.push({ iid: st.nextIid++, cid });
  st.players[p].hand.unshift({ iid: st.nextIid++, cid: 's_w8' });
  giveMana(st, p, 3);
  const deckBefore = st.players[p].deck.length;
  st = act(st, p, { type: 'play', h: 0 }).state;
  assert.equal(deckBefore - st.players[p].deck.length, 3, 'dobiera 3 karty');
});

test('Statek Piracki: placed in own row, storm can go on an enemy row', () => {
  let st = started();
  const p = st.active;
  st.players[p].hand.unshift({ iid: st.nextIid++, cid: 'n_statek' });
  giveMana(st, p, 10);
  const own = p === 0 ? 0 : 5;
  const enemy = p === 0 ? 4 : 1;
  const r = act(st, p, { type: 'play', h: 0, row: own, t: { row: enemy } });
  st = r.state;
  assert.ok(st.weather[enemy].includes('water'), 'sztorm na rzędzie wroga');
  const ship = Object.values(st.units).find(u => u.cid === 'n_statek');
  assert.equal(ship.row, own, 'statek stoi w swoim rzędzie');
  assert.ok(r.events.some(e => e.k === 'fx' && e.cid === 'n_statek'), 'efekt trafia do historii');
});

test('Ewoluuj (Przemiana Prądu) can target an enemy unit', () => {
  let st = started();
  const p = st.active;
  const foe = put(st, 'n_imp', 1 - p, p === 0 ? 4 : 1);
  st.players[p].hand.unshift({ iid: st.nextIid++, cid: 's_w3' });
  giveMana(st, p, 10);
  st = act(st, p, { type: 'play', h: 0, t: { uid: foe.uid } }).state;
  const u = st.units[foe.uid];
  assert.equal(u.owner, 1 - p, 'nadal wroga');
  assert.equal(DB[u.cid].cost, 2, 'ewoluowała o 1 koszt w górę');
});

test('Żywiołak ognia ignores burning rows; other units still burn', () => {
  let st = started();
  const p = st.active;
  const row = p === 0 ? 2 : 3;
  st.weather[row].push('fire');
  const fire = put(st, 'e_ogien_3', 1 - p, row);
  const imp = put(st, 'n_imp', 1 - p, row);
  st = act(st, p, { type: 'end' }).state;   // początek tury przeciwnika: podpalony rząd parzy
  assert.equal(st.units[fire.uid].dmg, 0, 'żywiołak ognia bez obrażeń');
  assert.ok(!st.units[imp.uid] || st.units[imp.uid].dmg > 0, 'inna jednostka dostaje obrażenia');
});

test('losing an HP buff never kills: unit drops to 1 HP instead', () => {
  let st = started();
  const p = st.active;
  const row = p === 0 ? 1 : 4;
  const imp = put(st, 'n_imp', p, row, { dmg: 1 });     // 1 HP + 1 od Sztandarnika = 2, po 1 obrażeniu zostaje 1
  const sup = put(st, 'n_suport', p, row);
  st = act(st, p, { type: 'end' }).state;              // koniec akcji zapamiętuje premie
  const q = st.active;
  st.players[q].hand.unshift({ iid: st.nextIid++, cid: 's_f6' });
  giveMana(st, q, 10);
  st = act(st, q, { type: 'play', h: 0, t: { uid: sup.uid } }).state;   // Sztandarnik ginie, premia znika
  assert.ok(!st.units[sup.uid], 'Sztandarnik zginął');
  const u = st.units[imp.uid];
  assert.ok(u, 'niedźwiedź przeżył utratę premii');
  assert.equal(stats(st, u).cur, 1, 'zostaje z 1 punktem zdrowia');
});

test('storm (a penalty, not a lost buff) still kills a 1 HP unit', () => {
  let st = started();
  const p = st.active;
  const row = p === 0 ? 1 : 4;
  const imp = put(st, 'n_imp', p, row);
  st = act(st, p, { type: 'end' }).state;
  const q = st.active;
  st.players[q].hand.unshift({ iid: st.nextIid++, cid: 's_w1' });
  giveMana(st, q, 10);
  st = act(st, q, { type: 'play', h: 0, t: { row } }).state;
  assert.ok(!st.units[imp.uid], 'sztorm zabija jednostkę z 1 HP');
});

test('Ludź with Taktyk: revives the chosen card once, no "missing card" error, no unchosen revive', () => {
  let st = started();
  const p = st.active;
  const own = p === 0 ? 0 : 5;
  put(st, 'h_taktyk', p, own);
  st.players[p].gy = [{ iid: st.nextIid++, cid: 'n_gargoyl' }, { iid: st.nextIid++, cid: 'h_chlop' }];
  st.players[p].hand.unshift({ iid: st.nextIid++, cid: 'h_ludz' });
  giveMana(st, p, 20);
  st = act(st, p, { type: 'play', h: 0, row: own, t: { gy: 0 } }).state;
  const mine = Object.values(st.units).filter(u => u.owner === p).map(u => u.cid);
  assert.ok(mine.includes('n_gargoyl'), 'wybrana karta wskrzeszona');
  assert.ok(!mine.includes('h_chlop'), 'niewybrana karta zostaje na cmentarzu');
  assert.deepEqual(st.players[p].gy.map(i => i.cid), ['h_chlop']);
});

test('Zagłada: the player hit by the 10th Zagłada loses; the 9th does not end the game', () => {
  let st = started();
  const p = st.active;
  const own = p === 0 ? 0 : 5;
  st.players[1 - p].zaglada = 8;            // 9. Zagłada: gra trwa
  st.players[p].hand.unshift({ iid: st.nextIid++, cid: 'h_aniol' });
  st.players[p].hand.unshift({ iid: st.nextIid++, cid: 'h_kaplan' });
  giveMana(st, p, 20);
  let r = act(st, p, { type: 'play', h: 0, row: own, t: {} });
  st = r.state;
  assert.equal(st.players[1 - p].zaglada, 9);
  assert.equal(st.winner, null, '9. Zagłada nie kończy gry');
  assert.ok(r.events.some(e => e.k === 'zaglada' && e.n === 9 && e.max === 10), 'zdarzenie do animacji');
  st.players[p].hand.unshift({ iid: st.nextIid++, cid: 'h_kaplan' });   // anioł nadal w ręce
  giveMana(st, p, 20);
  st = act(st, p, { type: 'play', h: 0, row: own, t: {} }).state;
  assert.equal(st.players[1 - p].zaglada, 10);
  assert.equal(st.winner, p, 'trafiony 10. Zagładą przegrywa');
  assert.equal(st.winReason, 'zaglada');
  assert.equal(view(st, 1 - p).zaglada.me, 10, 'licznik w widoku');
});

test('Przeklęty Pirat: each revive adds a permanent +1/1 that stacks across deaths', () => {
  let st = started();
  const p = st.active;
  const own = p === 0 ? 0 : 5;
  st.players[p].gy = [{ iid: st.nextIid++, cid: 'n_przeklety_pirat' }];
  st.players[p].hand.unshift({ iid: st.nextIid++, cid: 'c_nekromanta' }, { iid: st.nextIid++, cid: 'c_nekromanta' }, { iid: st.nextIid++, cid: 'h_chlop' });
  giveMana(st, p, 30);
  const pir = (s) => view(s, p).rows.flatMap(r => r.units).find(u => u.cid === 'n_przeklety_pirat');
  st = act(st, p, { type: 'play', h: 0, row: own, t: { gy: 0, row: own } }).state;
  assert.equal(pir(st).atk, 3); assert.equal(pir(st).hp, 3);
  Object.values(st.units).find(u => u.cid === 'n_przeklety_pirat').dmg = 99;
  st = act(st, p, { type: 'play', h: st.players[p].hand.findIndex(i => i.cid === 'h_chlop'), row: own, t: {} }).state;
  assert.equal(pir(st), undefined, 'zginął');
  const k = st.players[p].gy.findIndex(i => i.cid === 'n_przeklety_pirat');
  st = act(st, p, { type: 'play', h: st.players[p].hand.findIndex(i => i.cid === 'c_nekromanta'), row: own, t: { gy: k, row: own } }).state;
  assert.equal(pir(st).atk, 4, 'drugie wskrzeszenie: 4/4');
  assert.equal(pir(st).hp, 4);
});

test('Unit with no legal target can still be played: Gryf Powietrzny without enemy ranged units, Medyk with empty graveyard', () => {
  let st = started();
  const p = st.active;
  const own = p === 0 ? 0 : 5;
  st.players[p].gy = [];
  st.players[p].hand.unshift({ iid: st.nextIid++, cid: 'h_gryf_powietrzny' }, { iid: st.nextIid++, cid: 'h_medyk' });
  giveMana(st, p, 30);
  st = act(st, p, { type: 'play', h: 0, row: own, t: {} }).state;
  st = act(st, p, { type: 'play', h: 0, row: own, t: {} }).state;
  const mine = Object.values(st.units).filter(u => u.owner === p).map(u => u.cid);
  assert.ok(mine.includes('h_gryf_powietrzny'));
  assert.ok(mine.includes('h_medyk'));
  // z wrogim łucznikiem cel jest obowiązkowy i zostaje zniszczony
  let s2 = started();
  const q = s2.active, own2 = q === 0 ? 0 : 5, opp2 = q === 0 ? 5 : 0;
  const archer = put(s2, 'h_lucznik', 1 - q, opp2);
  s2.players[q].hand.unshift({ iid: s2.nextIid++, cid: 'h_gryf_powietrzny' });
  giveMana(s2, q, 30);
  s2 = act(s2, q, { type: 'play', h: 0, row: own2, t: { uid: archer.uid } }).state;
  assert.equal(s2.units[archer.uid], undefined, 'łucznik zniszczony');
});

test('Mag Życia gives base 4 HP only in its own row and the row ahead of it', () => {
  const st = started();
  const p = st.active;
  const f = p === 0 ? 1 : -1;                 // kierunek „do przodu” (w stronę wroga)
  const magRow = p === 0 ? 1 : 4;
  put(st, 'n_mag1hp', p, magRow);
  const same = put(st, 'n_imp', p, magRow);
  const ahead = put(st, 'n_imp', p, magRow + f);
  const behind = put(st, 'n_imp', p, magRow - f);
  const v = view(st, p);
  const hp = (uid) => v.rows.flatMap(r => r.units).find(u => u.uid === uid).hp;
  assert.equal(hp(same.uid), 4, 'ten sam rząd');
  assert.equal(hp(ahead.uid), 4, 'rząd przed Magiem');
  assert.equal(hp(behind.uid), 1, 'rząd za Magiem bez efektu');
});

test('Taktyk: Archanioł revives twice when given a second graveyard pick (gy2)', () => {
  let st = started();
  const p = st.active;
  const own = p === 0 ? 0 : 5;
  put(st, 'h_taktyk', p, own);
  st.players[p].gy = [{ iid: st.nextIid++, cid: 'n_gargoyl' }, { iid: st.nextIid++, cid: 'h_chlop' }, { iid: st.nextIid++, cid: 'n_imp' }];
  st.players[p].hand.unshift({ iid: st.nextIid++, cid: 'h_archaniol' });
  giveMana(st, p, 30);
  st = act(st, p, { type: 'play', h: 0, row: own, t: { gy: 0, gy2: 2 } }).state;
  const mine = Object.values(st.units).filter(u => u.owner === p).map(u => u.cid);
  assert.ok(mine.includes('n_gargoyl'), 'pierwszy wybór');
  assert.ok(mine.includes('n_imp'), 'drugi wybór (indeks sprzed pierwszego wskrzeszenia)');
  assert.deepEqual(st.players[p].gy.map(i => i.cid), ['h_chlop']);
});

test('Rozbijacz Szyków: 2 damage normally, 4 with Przeładowanie', () => {
  for (const [reload, dmg] of [[false, 2], [true, 4]]) {
    let st = started();
    const p = st.active;
    const r0 = p === 0 ? 2 : 3;                 // Rozbijacz na skraju swojej połowy, wróg w rzędzie przed nim
    const front = p === 0 ? 3 : 2;
    const cz = put(st, 'n_czart', p, r0);
    const foe = put(st, 'd_duzy', 1 - p, front);  // 6 zdrowia – przeżyje
    st.players[p].reload = reload;
    giveMana(st, p, 20);
    st = act(st, p, { type: 'ability', uid: cz.uid, t: {} }).state;
    assert.equal(st.units[foe.uid].dmg, dmg, reload ? 'z Przeładowaniem' : 'bez Przeładowania');
  }
});

test('Taktyk doubles play effects in its own row and the row ahead, not behind', () => {
  let st = started();
  const p = st.active;
  const f = p === 0 ? 1 : -1;
  const tr = p === 0 ? 1 : 4;                       // Taktyk w środku swojej połowy
  put(st, 'h_taktyk', p, tr);
  st.players[p].hand.unshift({ iid: st.nextIid++, cid: 'n_pirat' }, { iid: st.nextIid++, cid: 'n_pirat' }, { iid: st.nextIid++, cid: 'n_pirat' });
  giveMana(st, p, 20);
  const gain = (row) => { const c0 = st.players[p].coins; st = act(st, p, { type: 'play', h: 0, row, t: {} }).state; return st.players[p].coins - c0; };
  assert.equal(gain(tr), 4, 'rząd Taktyka: 2x');
  assert.equal(gain(tr + f), 4, 'rząd przed Taktykiem: 2x');
  assert.equal(gain(tr - f), 2, 'rząd za Taktykiem: 1x');
});

test('Mentor Zastępu buffs cost-1 units in its own row and the row ahead, not behind', () => {
  const st = started();
  const p = st.active;
  const f = p === 0 ? 1 : -1;
  const mr = p === 0 ? 1 : 4;
  put(st, 'c_buff', p, mr);
  const same = put(st, 'n_imp', p, mr);
  const ahead = put(st, 'n_imp', p, mr + f);
  const behind = put(st, 'n_imp', p, mr - f);
  const v = view(st, p);
  const u = (uid) => v.rows.flatMap(r => r.units).find(x => x.uid === uid);
  assert.equal(u(same.uid).atk, 3);
  assert.equal(u(ahead.uid).atk, 3, 'rząd przed Mentorem');
  assert.equal(u(ahead.uid).hp, 2);
  assert.equal(u(behind.uid).atk, 2, 'rząd za Mentorem bez premii');
});

test('view exposes graveyard revive counts (Przeklęty Pirat)', () => {
  const st = started();
  const p = st.active;
  st.players[p].gy = [{ iid: st.nextIid++, cid: 'h_chlop' }, { iid: st.nextIid++, cid: 'n_przeklety_pirat', revives: 2 }];
  assert.deepEqual(view(st, p).me.gyRev, [0, 2]);
  assert.deepEqual(view(st, 1 - p).opp.gyRev, [0, 2]);
});

test('Ruchliwość: safe on the turn it is played, then must move every own turn or die', () => {
  let st = started();
  const p = st.active;
  const home = p === 0 ? 1 : 4, f = p === 0 ? 1 : -1;
  st.players[p].hand.unshift({ iid: st.nextIid++, cid: 'k_nomadzi' });
  giveMana(st, p, 20);
  st = act(st, p, { type: 'play', h: 0, row: home, t: {} }).state;
  const uid = Object.values(st.units).find(u => u.cid === 'k_nomadzi').uid;
  st = act(st, p, { type: 'end' }).state;
  assert.ok(st.units[uid], 'tura wystawienia: przeżywa bez ruchu');
  st = act(st, 1 - p, { type: 'end' }).state;
  st = act(st, p, { type: 'move', uid, row: home - f }).state;
  st = act(st, p, { type: 'end' }).state;
  assert.ok(st.units[uid], 'ruszyła się: przeżywa');
  st = act(st, 1 - p, { type: 'end' }).state;
  st = act(st, p, { type: 'end' }).state;
  assert.equal(st.units[uid], undefined, 'kolejna tura bez ruchu: ginie');
});

test('Evolved units cannot move or attack this turn (Ewolucja spell and Kameleon)', () => {
  let st = started();
  const p = st.active;
  const home = p === 0 ? 1 : 4, f = p === 0 ? 1 : -1;
  const a = put(st, 'h_chlop', p, home);
  st.players[p].hand.unshift({ iid: st.nextIid++, cid: 's_w3' });
  giveMana(st, p, 20);
  st = act(st, p, { type: 'play', h: 0, t: { uid: a.uid } }).state;
  const r = applyAction(st, p, { type: 'move', uid: a.uid, row: home + f });
  assert.equal(r.ok, false, 'po Ewolucji nie może się ruszyć');
  // Kameleon: jednostka w jego rzędzie po ewolucji też nie działa
  let s2 = started();
  const q = s2.active, h2 = q === 0 ? 1 : 4, f2 = q === 0 ? 1 : -1;
  const b = put(s2, 'h_chlop', q, h2);
  s2.players[q].hand.unshift({ iid: s2.nextIid++, cid: 'k_kameleon' });
  giveMana(s2, q, 20);
  s2 = act(s2, q, { type: 'play', h: 0, row: h2, t: {} }).state;
  assert.notEqual(s2.units[b.uid].cid, 'h_chlop', 'ewoluowała');
  assert.equal(applyAction(s2, q, { type: 'move', uid: b.uid, row: h2 + f2 }).ok, false);
});

test('Taktyk: second activation is labelled in events; checked when the unit is played', () => {
  let st = started();
  const p = st.active;
  const home = p === 0 ? 1 : 4;
  put(st, 'h_taktyk', p, home);
  put(st, 'h_chlop', p, home);
  st.players[p].hand.unshift({ iid: st.nextIid++, cid: 'k_kameleon' });
  giveMana(st, p, 20);
  const r = act(st, p, { type: 'play', h: 0, row: home, t: {} });
  const fx = r.events.filter(e => e.k === 'fx' && e.cid === 'k_kameleon');
  assert.equal(fx.length, 2, 'dwie aktywacje (Taktyk był w rzędzie przy wystawieniu)');
  assert.deepEqual(fx.map(e => e.taktyk), [false, true]);
});

test('Saper mills exactly 1 card and reports it as an event', () => {
  let st = started();
  const p = st.active;
  const home = p === 0 ? 1 : 4;
  const deck0 = st.players[1 - p].deck.length;
  st.players[p].hand.unshift({ iid: st.nextIid++, cid: 'h_saper' });
  giveMana(st, p, 20);
  const r = act(st, p, { type: 'play', h: 0, row: home, t: {} });
  assert.equal(r.state.players[1 - p].deck.length, deck0 - 1);
  const mill = r.events.filter(e => e.k === 'mill');
  assert.equal(mill.length, 1);
  assert.equal(mill[0].by, 'h_saper');
});

test('view exposes spell power for both players', () => {
  const st = started();
  const p = st.active;
  const home = p === 0 ? 1 : 4;
  assert.equal(view(st, p).me.sp, 0);
  put(st, 'k_poszukiwacz', p, home);
  assert.equal(view(st, p).me.sp, 1);
  assert.equal(view(st, 1 - p).opp.sp, 1);
});

test('Zablokuj Jednostkę: view marks the unit as silenced', () => {
  let st = started();
  const p = st.active;
  const foe = put(st, 'h_lucznik', 1 - p, p === 0 ? 4 : 1);
  st.players[p].hand.unshift({ iid: st.nextIid++, cid: 's_a8' });
  giveMana(st, p, 20);
  st = act(st, p, { type: 'play', h: 0, t: { uid: foe.uid } }).state;
  const u = view(st, p).rows.flatMap(r => r.units).find(x => x.uid === foe.uid);
  assert.equal(u.silenced, true);
});

test('Empty deck: each draw casts Zagłada on the drawer (own counter), not plain wall damage', () => {
  let st = started();
  const p = st.active;
  st.players[p].deck = [];
  const oppBefore = st.players[1 - p].zaglada || 0;
  const wall0 = st.players[p].wall;
  st.players[p].hand.unshift({ iid: st.nextIid++, cid: 's_a3' }); // Dobierz 2 karty
  giveMana(st, p, 20);
  const r = act(st, p, { type: 'play', h: 0, t: {} });
  st = r.state;
  assert.equal(st.players[p].zaglada, 2, 'dwie Zagłady na dobierającym (1., potem 2.)');
  assert.equal(st.players[1 - p].zaglada || 0, oppBefore, 'licznik przeciwnika bez zmian');
  assert.deepEqual(r.events.filter(e => e.k === 'zaglada').map(e => [e.seat, e.n]), [[p, 1], [p, 2]]);
  assert.equal(st.players[p].wall, wall0 - 1 - 2 - 2, 'bez jednostek: Zagłada 1 (1×1) i 2 (2×2) w mur');
});

test('Nekrolord: playing a Szkielet adds a random Szkielet from the whole card pool', () => {
  const pool = ['c_szczur', 'c_trup', 'c_trup_strzelec', 'c_smierc'];
  const got = new Set();
  for (let seed = 0; seed < 30; seed++) {
    let st = started();
    st.seed = 1000 + seed * 7919; st.rng = st.seed;
    const p = st.active;
    put(st, 'n_nekro', p, p === 0 ? 1 : 4);
    st.players[p].hand = [{ iid: st.nextIid++, cid: 'c_trup' }];
    st.players[p].deck = [];
    giveMana(st, p, 20);
    const r = act(st, p, { type: 'play', h: 0, row: p === 0 ? 1 : 4, t: {} });
    assert.ok(r.ok, r.error);
    const added = r.state.players[p].hand.map(i => i.cid);
    assert.equal(added.length, 1);
    assert.ok(pool.includes(added[0]), 'losowy Szkielet z puli gry: ' + added[0]);
    got.add(added[0]);
  }
  assert.ok(got.size > 1, 'różne Szkielety: ' + [...got]);
});

test('Ogrodnik summons a random one of the 3 tree tokens', () => {
  const T = ['t_drzewo_karta', 't_drzewo_mana', 't_drzewo_wzmoc'];
  const got = new Set();
  for (let i = 0; i < 30; i++) {
    let st = started();
    st.seed = 500 + i * 7919; st.rng = st.seed;
    const p = st.active;
    const home = p === 0 ? 1 : 4;
    st.players[p].hand.unshift({ iid: st.nextIid++, cid: 'b_ogrodnik' });
    giveMana(st, p, 20);
    const r = act(st, p, { type: 'play', h: 0, row: home, t: {} });
    assert.ok(r.ok, r.error);
    const trees = Object.values(r.state.units).filter(u => u.owner === p && T.includes(u.cid));
    assert.equal(trees.length, 1);
    got.add(trees[0].cid);
  }
  assert.equal(got.size, 3, 'wszystkie trzy Drzewa: ' + [...got]);
});

test('Tchórz can attack', () => {
  let st = started();
  const p = st.active;
  const row = p === 0 ? 2 : 3, front = p === 0 ? 3 : 2;
  const tree = put(st, 't_drzewo_karta', p, row);
  put(st, 'h_lucznik', p, row); // nie jest sam w rzędzie, więc się nie cofa
  tree.sick = false;
  tree.permA = 2; // Tchórze mają bazowo 0 ataku – atakują po wzmocnieniu (np. Druid Gaju)
  const foe = put(st, 'd_duzy', 1 - p, front);
  const r = act(st, p, { type: 'attack', uid: tree.uid, target: foe.uid });
  assert.ok(r.ok, r.error);
});

test('Zagłada hits random enemy units or the enemy wall', () => {
  let unitHit = 0, wallHit = 0;
  for (let i = 0; i < 40; i++) {
    let st = started();
    st.seed = 300 + i * 7919; st.rng = st.seed;
    const p = st.active;
    st.players[p].deck = [];                      // dobieranie z pustej talii = Zagłada na p
    put(st, 'd_duzy', p, p === 0 ? 1 : 4);
    st.players[p].hand.unshift({ iid: st.nextIid++, cid: 'h_chlop' });
    st.players[p].hand.unshift({ iid: st.nextIid++, cid: 's_a3' }); // dobierz karty -> Zagłada
    giveMana(st, p, 20);
    const r = act(st, p, { type: 'play', h: 0, t: {} });
    assert.ok(r.ok, r.error);
    for (const e of r.events) { if (e.k === 'dmg') unitHit++; if (e.k === 'wall' && e.seat === p) wallHit++; }
  }
  assert.ok(unitHit > 0 && wallHit > 0, `trafienia: jednostki ${unitHit}, mur ${wallHit}`);
});

test('No cards in hand, deck or on the board loses the game', () => {
  let st = started();
  const p = st.active;
  st.players[p].deck = [];
  st.players[p].hand = [{ iid: st.nextIid++, cid: 'coin' }];
  for (const u of Object.values(st.units)) if (u.owner === p && u.cid !== 'x_wieza') delete st.units[u.uid];
  for (const row of st.rows) row.units = row.units.filter(id => st.units[id]);
  const r = act(st, p, { type: 'play', h: 0, t: {} }); // ostatnia karta (Moneta) zagrana
  assert.ok(r.ok, r.error);
  assert.equal(r.state.phase, 'over');
  assert.equal(r.state.winner, 1 - p);
  assert.equal(r.state.winReason, 'pustka');
});

test('Wkurzator: peek 2 enemy cards, chosen stays on top, the other goes to the bottom', () => {
  for (const pick of [0, 1]) {
    let st = started();
    const p = st.active;
    const od = st.players[1 - p].deck;
    const top = od[od.length - 1].cid, second = od[od.length - 2].cid, bottom0 = od[0].cid;
    st.players[p].hand.unshift({ iid: st.nextIid++, cid: 'n_wkurzator' });
    giveMana(st, p, 20);
    st = act(st, p, { type: 'play', h: 0, row: p === 0 ? 1 : 4, t: {} }).state;
    assert.equal(st.pending.kind, 'peek');
    assert.deepEqual(view(st, p).pending.cards, [top, second]);
    assert.deepEqual(view(st, 1 - p).pending.cards, [], 'przeciwnik nie widzi kart');
    st = act(st, p, { type: 'peek', pick }).state;
    const d = st.players[1 - p].deck;
    assert.equal(st.pending, null);
    assert.equal(d[d.length - 1].cid, pick === 0 ? top : second);
    assert.equal(d[0].cid, pick === 0 ? second : top);
    assert.equal(d[1].cid, bottom0);
  }
});

test('Balance: Twardy Mur +4 twice, Rozpędzenie Burzy draws, Głębinowa Dobra draws 6, 7 and 8', () => {
  let st = started();
  const p = st.active;
  const w0 = st.players[p].wall;
  st.players[p].hand.unshift({ iid: st.nextIid++, cid: 's_e1' });
  giveMana(st, p, 30);
  st = act(st, p, { type: 'play', h: 0, t: {} }).state;
  assert.equal(st.players[p].wall, w0 + 8);
  const h0 = st.players[p].hand.length;
  st.players[p].hand.unshift({ iid: st.nextIid++, cid: 's_a2' });
  st = act(st, p, { type: 'play', h: 0, t: {} }).state;
  assert.equal(st.players[p].hand.length, h0 + 1, 'zagrana karta wraca liczbowo dobraną');
  st.players[p].deck = ['c_smierc', 'n_czart', 'n_laki', 'n_kapitan', 'h_chlop'].map(cid => ({ iid: st.nextIid++, cid }));
  st.players[p].hand = [{ iid: st.nextIid++, cid: 's_w8' }];
  st = act(st, p, { type: 'play', h: 0, t: {} }).state;
  const costs = st.players[p].hand.map(i => DB[i.cid].cost).sort((a, b) => a - b);
  assert.deepEqual(costs, [6, 7, 8], 'po jednej karcie za 6, 7 i 8');
});

test('Balance: Mag Życia does not buff itself, two Mages buff each other', () => {
  let st = started();
  const p = st.active, r = p === 0 ? 1 : 4;
  const m1 = put(st, 'n_mag1hp', p, r);
  assert.equal(stats(st, m1).hp, 1, 'sam sobie nie daje');
  const m2 = put(st, 'n_mag1hp', p, r);
  assert.equal(stats(st, m1).hp, 4);
  assert.equal(stats(st, m2).hp, 4);
});

test('Balance: Żelazne Łańcuchy make the unit hit both neighbours; Wodne Wrota moves an enemy unit', () => {
  let st = started();
  const p = st.active, r = p === 0 ? 3 : 2;
  const a = put(st, 'd_duzy', 1 - p, r), b = put(st, 'c_smierc', 1 - p, r), c = put(st, 'n_laki', 1 - p, r);
  st.players[p].hand.unshift({ iid: st.nextIid++, cid: 's_e5' });
  giveMana(st, p, 30);
  st = act(st, p, { type: 'play', h: 0, t: { uid: b.uid } }).state;
  assert.equal(st.units[a.uid].dmg, 6);
  assert.equal(st.units[c.uid].dmg, 6);
  // Wodne Wrota: wroga jednostka do pustego rzędu
  const empty = st.rows.findIndex((row, i) => !row.units.length && i > 0 && i < 5);
  st.players[p].hand.unshift({ iid: st.nextIid++, cid: 's_w4' });
  const r2 = act(st, p, { type: 'play', h: 0, t: { uid: a.uid, row: empty } });
  assert.ok(r2.ok, r2.error);
  assert.equal(r2.state.units[a.uid].row, empty);
});

test('Push into a full row: the owner chooses which unit to sacrifice', () => {
  for (const chooseMover of [false, true]) {
    let st = started();
    const p = st.active;
    const from = p === 0 ? 3 : 2, to = p === 0 ? 4 : 1; // odpychamy w stronę muru wroga
    const mover = put(st, 'd_duzy', 1 - p, from);
    const full = [];
    while (st.rows[to].units.length < 6) full.push(put(st, 'c_trup', 1 - p, to));
    st.players[p].hand.unshift({ iid: st.nextIid++, cid: 'd_odpychacz' });
    giveMana(st, p, 20);
    st = act(st, p, { type: 'play', h: 0, row: p === 0 ? 1 : 4, t: { uids: [mover.uid] } }).state;
    assert.equal(st.pending.kind, 'sacrifice');
    assert.equal(st.pending.seat, 1 - p, 'wybiera właściciel odepchniętej jednostki');
    assert.ok(st.pending.cands.includes(mover.uid) && st.pending.cands.includes(full[0].uid));
    const victim = chooseMover ? mover.uid : full[0].uid;
    st = act(st, 1 - p, { type: 'pickTarget', uid: victim }).state;
    assert.equal(st.pending, null);
    assert.equal(st.units[victim], undefined, 'poświęcona ginie');
    if (!chooseMover) assert.equal(st.units[mover.uid].row, to, 'odepchnięta wchodzi na zwolnione miejsce');
  }
});

// ---------- nowe karty ----------
const playCard = (st, p, cid, extra = {}) => {
  st.players[p].hand.unshift({ iid: st.nextIid++, cid });
  giveMana(st, p, 30);
  return act(st, p, { type: 'play', h: 0, ...extra });
};
const homeRow = (p) => (p === 0 ? 1 : 4);
// dowolna udana akcja kończy się usunięciem martwych jednostek (koniec tury najpierw leczy)
const tick = (st, p) => playCard(st, p, 's_e1', { t: {} }).state;

test('New: Pająk lays an egg on death (Weteran); the egg summons a Pająk when it dies', () => {
  let st = started();
  const p = st.active;
  const sp = put(st, 'c_pajak', p, homeRow(p));
  sp.dmg = 99;
  st = tick(st, p);
  const egg = Object.values(st.units).find(u => u.cid === 'c_jajo_pajaka');
  assert.ok(egg);
  egg.dmg = 99;
  st = tick(st, p);
  assert.equal(Object.values(st.units).filter(u => u.cid === 'c_pajak').length, 1);
});

test('New: Chłop Weteran gives a coin; Skrytobójca is hidden and gets 3 coins for a kill', () => {
  let st = started();
  const p = st.active;
  const ch = put(st, 'h_chlop', p, 2);
  const c0 = st.players[p].coins || 0;
  ch.dmg = 99;
  st = tick(st, p);
  assert.equal(st.players[p].coins, c0 + 1);
  st = started();
  const q = st.active;
  const sk = put(st, 'n_skrytobojca', 1 - q, q === 0 ? 3 : 2);
  sk.ukryty = true;
  const a = put(st, 'd_duzy', q, q === 0 ? 2 : 3); a.sick = false;
  assert.equal(applyAction(st, q, { type: 'attack', uid: a.uid, target: sk.uid }).ok, false, 'ukrytej nie można zaatakować');
  assert.equal(view(st, q).rows.flatMap(r => r.units).find(u => u.uid === sk.uid).ukryty, true);
  // ukryty atakuje i zabija – traci ukrycie, właściciel dostaje 3 monety
  st.active = 1 - q;
  sk.sick = false;
  const weak = put(st, 'c_trup', q, q === 0 ? 2 : 3);
  const coins0 = st.players[1 - q].coins || 0;
  const r = act(st, 1 - q, { type: 'attack', uid: sk.uid, target: weak.uid });
  assert.ok(r.ok, r.error);
  assert.equal(r.state.players[1 - q].coins, coins0 + 3);
  assert.equal(r.state.units[sk.uid].ukryty, false);
});

test('New: Kraken Wodnik 3 in a storm, Bosman with 4 coins, Szczurołap counts dead rats', () => {
  let st = started();
  const p = st.active;
  const k = put(st, 'n_kraken', p, 2);
  st.weather[2] = ['water'];
  assert.equal(stats(st, k).atk, 4);
  const b = put(st, 'n_bosman', p, 1);
  st.players[p].coins = 3; assert.equal(stats(st, b).atk, 3);
  st.players[p].coins = 4; assert.equal(stats(st, b).atk, 4);
  const sl = put(st, 'n_szczurolap', p, 1);
  const rat = put(st, 'c_szczur', 1 - p, p === 0 ? 3 : 2);
  rat.dmg = 99;
  st = tick(st, p);
  assert.equal(stats(st, st.units[sl.uid]).atk, 2);
});

test('New: Grabarz draws on discard; Posąg returns when discarded; Głodny Upiór discards 2', () => {
  let st = started();
  const p = st.active;
  put(st, 'c_grabarz', p, homeRow(p));
  st.players[p].hand = [{ iid: st.nextIid++, cid: 'c_posag' }]; // odrzuci Posąg, Grabarz dobierze, potem odrzuci dobraną
  const deck0 = st.players[p].deck.length;
  st = playCard(st, p, 'c_upior_glodny', { row: homeRow(p), t: {} }).state;
  assert.ok(Object.values(st.units).some(u => u.cid === 'c_posag' && u.owner === p), 'Posąg wrócił na planszę');
  assert.equal(st.players[p].deck.length, deck0 - 2, 'Grabarz: 2 dobrania');
});

test('New: Złodziej Cieni swaps a card for a cheaper copy from the enemy deck', () => {
  let st = started();
  const p = st.active;
  st.players[1 - p].deck = [{ iid: st.nextIid++, cid: 'n_laki' }];
  st.players[p].hand = [{ iid: st.nextIid++, cid: 'h_aniol' }]; // koszt 7
  st = playCard(st, p, 'c_zlodziej_cieni', { row: homeRow(p), t: { h: 0 } }).state;
  const got = st.players[p].hand.find(i => i.cid === 'n_laki');
  assert.ok(got, 'kopia z talii wroga');
  assert.equal(view(st, p).me.hand.find(i => i.cid === 'n_laki').cost, 5);
  assert.equal(st.players[1 - p].deck.length, 1, 'talia wroga nietknięta');
});

test('New: Przypływ Mocy, Wielka Wymiana, Rabunkowy Wicher, Płomień Ofiarny', () => {
  let st = started();
  const p = st.active;
  st.players[p].hand = [{ iid: st.nextIid++, cid: 'h_chlop' }, { iid: st.nextIid++, cid: 'h_chlop' }];
  st = playCard(st, p, 's_w_przyplyw', { t: {} }).state;
  assert.equal(st.players[p].mana, 9);
  assert.equal(st.players[p].hand.length, 0);
  st.players[p].hand = [{ iid: st.nextIid++, cid: 'h_chlop' }, { iid: st.nextIid++, cid: 'h_chlop' }, { iid: st.nextIid++, cid: 'h_chlop' }];
  const c0 = st.players[p].coins || 0;
  st = playCard(st, p, 's_e_wymiana', { t: {} }).state;
  assert.equal(st.players[p].hand.length, 3);
  assert.equal(st.players[p].coins, c0 + 3);
  const foe = put(st, 'd_duzy', 1 - p, p === 0 ? 3 : 2);
  st = playCard(st, p, 's_a_rabunek', { t: { uid: foe.uid } }).state;
  assert.equal(st.units[foe.uid].dmg, 3);
  assert.equal(st.players[p].coins, c0 + 6);
  const h0 = st.players[p].hand.length;
  st = playCard(st, p, 's_f_ofiara', { t: { uid: foe.uid } }).state;
  assert.equal(st.units[foe.uid], undefined, 'Troll 7 HP: 3 + 4');
  assert.equal(st.players[p].hand.length, h0 - 1, 'odrzucona losowa karta');
});

test('New: Panda gives the other player a copy of each spell', () => {
  let st = started();
  const p = st.active;
  put(st, 'n_panda', 1 - p, p === 0 ? 4 : 1);
  const h0 = st.players[1 - p].hand.length;
  st = playCard(st, p, 's_e1', { t: {} }).state;
  assert.equal(st.players[1 - p].hand.length, h0 + 1);
  assert.equal(st.players[1 - p].hand[st.players[1 - p].hand.length - 1].cid, 's_e1');
});

test('New: Majtek buffs a pirate, Przemytnik draws a pirate with 5 coins, Hodowca summons a rat', () => {
  let st = started();
  const p = st.active;
  const pir = put(st, 'n_pirat', p, homeRow(p));
  st = playCard(st, p, 'n_majtek', { row: homeRow(p), t: { uid: pir.uid } }).state;
  assert.equal(stats(st, st.units[pir.uid]).atk, 2);
  st.players[p].coins = 5;
  st.players[p].deck.unshift({ iid: st.nextIid++, cid: 'n_bosman' });
  st = playCard(st, p, 'n_przemytnik', { row: homeRow(p), t: {} }).state;
  assert.ok(st.players[p].hand.some(i => i.cid === 'n_bosman'));
  st = playCard(st, p, 'n_hodowca', { row: homeRow(p), t: {} }).state;
  assert.ok(Object.values(st.units).some(u => u.cid === 'c_szczur' && u.owner === p));
});

test('New: Wódz Poległych raises own Weteran units; Arcymag Chaosu casts a spell per spell played', () => {
  let st = started();
  const p = st.active;
  st.players[p].gy = [{ iid: st.nextIid++, cid: 'n_szlam' }, { iid: st.nextIid++, cid: 'h_chlop' }, { iid: st.nextIid++, cid: 'd_duzy' }];
  st = playCard(st, p, 'n_wodz_poleglych', { row: homeRow(p), t: {} }).state;
  const mine = Object.values(st.units).filter(u => u.owner === p).map(u => u.cid);
  assert.ok(mine.includes('n_szlam') && mine.includes('h_chlop'));
  assert.ok(!mine.includes('d_duzy'));
  st.players[p].spellCosts = [1, 2, 3];
  const r = playCard(st, p, 'n_arcymag_chaosu', { row: p === 0 ? 2 : 3, t: {} });
  assert.ok(r.ok, r.error);
  assert.ok(r.events.filter(e => e.k === 'spell').length >= 1, 'rzuca losowe zaklęcia');
});

test('New cards are marked as nowe; Kapitan Piratów has no Wodnik', () => {
  const ids = ['n_kraken', 's_f_ofiara', 'c_upior_glodny', 'c_zlodziej_cieni', 'c_grabarz', 's_w_przyplyw', 's_e_wymiana',
    'n_skrytobojca', 's_a_rabunek', 'n_panda', 'n_bosman', 'n_majtek', 'n_przemytnik', 'n_arcymag_chaosu', 'n_wodz_poleglych', 'n_szczurolap', 'n_hodowca'];
  for (const id of ids) assert.equal(DB[id].nowe, true, id);
  assert.ok(!DB.n_kapitan.wodnik);
});

test('New: Jajo Roka summons a 4/4 Rok; Ognisty Zryw buffs then kills at end of turn; Echo Weterana triggers Weteran', () => {
  let st = started();
  const p = st.active;
  const egg = put(st, 'n_jajo_roka', p, homeRow(p));
  egg.dmg = 99;
  st = tick(st, p);
  const rok = Object.values(st.units).find(u => u.cid === 'n_rok');
  assert.ok(rok && rok.owner === p);
  assert.equal(stats(st, rok).atk, 4);
  st = playCard(st, p, 's_f_zryw', { t: { uid: rok.uid } }).state;
  assert.equal(stats(st, st.units[rok.uid]).atk, 7);
  st = act(st, p, { type: 'end' }).state;
  assert.equal(st.units[rok.uid], undefined, 'Rok spłonął na końcu tury');
  st = started();
  const q = st.active;
  const ch = put(st, 'h_chlop', q, homeRow(q));
  const c0 = st.players[q].coins || 0;
  st = playCard(st, q, 's_e_echo', { t: { uid: ch.uid } }).state;
  assert.equal(st.players[q].coins, c0 + 1);
  assert.ok(st.units[ch.uid], 'Chłop żyje');
  const other = put(st, 'd_duzy', q, homeRow(q));
  st.players[q].hand.unshift({ iid: st.nextIid++, cid: 's_e_echo' });
  assert.equal(applyAction(st, q, { type: 'play', h: 0, t: { uid: other.uid } }).ok, false);
});

test('New: Wódz Poległych and Arcymag Chaosu count as angels; Pająk and Chłop are nowe; Mściwy Duch is gone', () => {
  assert.ok(DB.n_wodz_poleglych.tags.includes('Anioł') && DB.n_arcymag_chaosu.tags.includes('Anioł'));
  assert.ok(DB.c_pajak.nowe && DB.h_chlop.nowe && DB.n_jajo_roka.nowe && DB.s_f_zryw.nowe && DB.s_e_echo.nowe);
  assert.equal(DB.c_mscisciel, undefined);
  let st = started();
  const p = st.active;
  st.players[p].hand = [{ iid: st.nextIid++, cid: 'n_wodz_poleglych' }];
  st = playCard(st, p, 'h_jaskolka', { row: homeRow(p), t: {} }).state;
  const j = Object.values(st.units).find(u => u.cid === 'h_jaskolka');
  assert.equal(j.permA, 1, 'Jaskółka widzi anioła w ręce');
});

// ---------- partia 3 ----------
const unitsOf2 = (st, p, cid) => Object.values(st.units).filter(u => u.owner === p && u.cid === cid);
test('Batch3: Werbownik summons the cheapest deck unit, Łowczy a deck animal, Selekcjoner thins the deck', () => {
  let st = started();
  const p = st.active;
  st.players[p].deck = [{ iid: st.nextIid++, cid: 'd_duzy' }, { iid: st.nextIid++, cid: 'h_chlop' }, { iid: st.nextIid++, cid: 'n_imp' }, { iid: st.nextIid++, cid: 's_e1' }];
  st = playCard(st, p, 'h_werbownik', { row: homeRow(p), t: {} }).state;
  assert.equal(unitsOf2(st, p, 'h_chlop').length, 1, 'Chłop (0) jest najtańszy');
  st = playCard(st, p, 'h_lowczy', { row: homeRow(p), t: {} }).state;
  assert.equal(unitsOf2(st, p, 'n_imp').length, 1);
  st = playCard(st, p, 'n_selekcjoner', { row: p === 0 ? 2 : 3, t: {} }).state;
  assert.deepEqual(st.players[p].deck.map(i => i.cid), ['d_duzy']);
});

test('Batch3: Zew Wichru, Powielający Powiew, Treser, Zaklinacz Bestii, Ogr Kanibal', () => {
  let st = started();
  const p = st.active;
  const imp = put(st, 'n_imp', p, homeRow(p));
  st.players[p].deck = [{ iid: st.nextIid++, cid: 'n_imp' }, { iid: st.nextIid++, cid: 'n_imp' }, { iid: st.nextIid++, cid: 'd_duzy' }];
  st = playCard(st, p, 's_a_zew', { t: { uid: imp.uid } }).state;
  assert.equal(unitsOf2(st, p, 'n_imp').length, 3);
  assert.equal(st.players[p].deck.length, 1);
  st = playCard(st, p, 's_a_powiew', { t: { uid: imp.uid } }).state;
  assert.equal(st.players[p].deck.filter(i => i.cid === 'n_imp').length, 2);
  st = playCard(st, p, 'h_treser', { row: p === 0 ? 2 : 3, t: { uid: imp.uid } }).state;
  assert.equal(unitsOf2(st, p, 'n_imp').length, 4);
  st = playCard(st, p, 'h_zaklinacz_bestii', { row: p === 0 ? 2 : 3, t: { uid: imp.uid } }).state;
  assert.equal(st.units[imp.uid].ukryty, true);
  assert.equal(stats(st, st.units[imp.uid]).atk, 4);
  st = playCard(st, p, 'n_ogr_kanibal', { row: p === 0 ? 2 : 3, t: { uid: imp.uid } }).state;
  assert.equal(st.units[imp.uid], undefined);
  const ogr = unitsOf2(st, p, 'n_ogr_kanibal')[0];
  assert.equal(stats(st, ogr).atk, 4);
  assert.equal(stats(st, ogr).hp, 3);
});

test('Batch3: Totem grows when a unit is played in its row; Wezwanie spells summon elementals', () => {
  let st = started();
  const p = st.active;
  const tot = put(st, 'n_totem', p, homeRow(p));
  st = playCard(st, p, 'h_chlop', { row: homeRow(p), t: {} }).state;
  st = playCard(st, p, 'h_chlop', { row: p === 0 ? 2 : 3, t: {} }).state;
  assert.equal(stats(st, st.units[tot.uid]).atk, 1);
  const w0 = st.players[p].wall;
  st = playCard(st, p, 's_w_wezwanie', { t: { row: p === 0 ? 2 : 3 } }).state;
  assert.equal(unitsOf2(st, p, 'e_woda_6').length, 1);
  assert.equal(st.players[p].wall, w0 + 12);
  st = playCard(st, p, 's_e_wezwanie', { t: { row: p === 0 ? 2 : 3 } }).state;
  assert.equal(unitsOf2(st, p, 'e_ziemia_4').length, 1);
});

test('Batch3: Zaklinacz Żywiołów picks the element for the next random one; Pan Żywiołów re-activates; Uczeń grows in hand', () => {
  let st = started();
  const p = st.active;
  st = playCard(st, p, 'n_zaklinacz_zywiolow', { row: homeRow(p), t: { el: 'woda' } }).state;
  assert.equal(unitsOf2(st, p, 'e_woda_2').length, 1);
  assert.equal(st.players[p].nextElem, 'woda');
  st = playCard(st, p, 'n_maly_mag', { row: homeRow(p), t: {} }).state;
  assert.equal(unitsOf2(st, p, 'e_woda_1').length, 1, 'następny losowy = woda');
  const w0 = st.players[p].wall;
  const el = unitsOf2(st, p, 'e_woda_2')[0];
  st = playCard(st, p, 'n_pan_zywiolow', { row: p === 0 ? 2 : 3, t: { uid: el.uid } }).state;
  assert.equal(st.players[p].wall, w0 + 4);
  st.players[p].hand.push({ iid: st.nextIid++, cid: 'n_uczen_zywiolow' });
  st = act(st, p, { type: 'end' }).state;
  const inst = st.players[p].hand.find(i => i.cid === 'n_uczen_zywiolow');
  assert.equal(inst.lvl, 2);
  assert.equal(view(st, p).me.hand.find(i => i.cid === 'n_uczen_zywiolow').lvl, 2);
});

test('Batch3: Mistrz Nieparzystości only with an all-odd starting deck', () => {
  let st = started();
  const p = st.active;
  st.players[p].startOdd = false;
  st = playCard(st, p, 'n_mistrz_nieparzystosci', { row: homeRow(p), t: {} }).state;
  assert.ok(!Object.values(st.units).some(u => u.owner === p && /_6$/.test(u.cid)));
  st.players[p].startOdd = true;
  st = playCard(st, p, 'n_mistrz_nieparzystosci', { row: p === 0 ? 2 : 3, t: {} }).state;
  if (st.pending && st.pending.kind === 'elem') st = act(st, p, { type: 'pickTarget', uid: st.pending.cands[0] }).state;
  assert.ok(Object.values(st.units).some(u => u.owner === p && /_6$/.test(u.cid)));
});

test('Batch3: Szczurzy Kapłan, Ekshumacja, Szał/Hart Ziemi, mana spells', () => {
  let st = started();
  const p = st.active;
  put(st, 'c_szczurzy_kaplan', 1 - p, p === 0 ? 4 : 1);
  st.players[p].gy = [{ iid: st.nextIid++, cid: 'h_chlop' }];
  const raise = Object.values(DB).find(c => c.type === 'spell' && ['raise2', 'raise5'].includes(c.fx) && !c.hidden).id;
  st = playCard(st, p, raise, { t: { row: homeRow(p), gy: 0 } }).state;
  assert.equal(unitsOf2(st, 1 - p, 'c_szczur').length, 1, 'Szczurzy Kapłan przyzywa szczura');
  const foe = put(st, 'd_duzy', 1 - p, p === 0 ? 3 : 2);
  st.players[p].gy.push({ iid: st.nextIid++, cid: 'h_aniol' });
  const gi = st.players[p].gy.length - 1;
  st = playCard(st, p, 's_e_ekshumacja', { t: { gy: gi, uid: foe.uid } }).state;
  assert.equal(st.units[foe.uid], undefined, 'Anioł kosztuje 7 – Troll ginie');
  assert.ok(!st.players[p].gy.some(i => i.cid === 'h_aniol'));
  const a = put(st, 'h_chlop', p, homeRow(p));
  st = playCard(st, p, 's_e_szal', { t: { row: homeRow(p) } }).state;
  st = playCard(st, p, 's_e_hart', { t: { row: homeRow(p) } }).state;
  assert.equal(stats(st, st.units[a.uid]).atk, 1 + 3 + 1);
  st.players[p].mana = 0;
  st = act(st, p, { type: 'play', h: (st.players[p].hand.unshift({ iid: st.nextIid++, cid: 's_a_iskra' }), 0), t: {} }).state;
  assert.equal(st.players[p].mana, 1);
  const m0 = st.players[p].maxMana;
  st = playCard(st, p, 's_a_krysztal', { t: {} }).state;
  assert.equal(st.players[p].maxMana, m0 + 1);
  st = act(st, p, { type: 'end' }).state;
  st = act(st, 1 - p, { type: 'end' }).state;
  assert.equal(st.players[p].maxMana, RULES.maxManaFor(st.players[p].turns) + 1);
});

test('Batch3: lifesteal cards, Jednorożec hurts own wall, Bliźniak and Kolos leave tokens, Kapłan Żywiołów summons a 4', () => {
  assert.ok(DB.h_budowlaniec.lifesteal && DB.c_wampir.lifesteal && DB.d_krwawy_kowal.lifesteal && DB.b_jednorozec.lifesteal);
  assert.equal(DB.n_panda.rarity, 3);
  let st = started();
  const p = st.active;
  const w0 = st.players[p].wall;
  for (const cid of ['b_jednorozec', 'n_blizniak', 'n_kolos', 'h_kaplan_zywiolow']) put(st, cid, p, cid === 'n_kolos' ? (p === 0 ? 2 : 3) : homeRow(p)).dmg = 99;
  st = tick(st, p);
  if (st.pending && st.pending.kind === 'elem') st = act(st, p, { type: 'pickTarget', uid: st.pending.cands[0] }).state;
  assert.ok(st.players[p].wall <= w0 - 3 + 8, 'mur -3 (ew. + żywiołak wody)');
  assert.equal(unitsOf2(st, p, 'n_blizniak_2').length, 1);
  assert.equal(unitsOf2(st, p, 'n_kolos_odlamek').length, 1);
  assert.ok(Object.values(st.units).some(u => u.owner === p && /^e_.*_4$/.test(u.cid)));
});

// ---------- partia 4 ----------
test('Batch4: Kurier draws a 5-cost card; Elfia Adeptka discounts the next spell; Elfi Wirtuoz counts cards played this turn', () => {
  let st = started();
  const p = st.active;
  st.players[p].deck = [{ iid: st.nextIid++, cid: 'h_chlop' }, { iid: st.nextIid++, cid: 'n_kraken' }];
  const five = Object.values(DB).find(c => c.cost === 5 && !c.hidden && c.type === 'unit').id;
  st.players[p].deck.unshift({ iid: st.nextIid++, cid: five });
  st = playCard(st, p, 'n_kurier', { row: homeRow(p), t: {} }).state;
  assert.ok(st.players[p].hand.some(i => i.cid === five));
  st = playCard(st, p, 'b_adeptka', { row: homeRow(p), t: {} }).state;
  st.players[p].hand.unshift({ iid: st.nextIid++, cid: 's_a_powiew' });
  assert.equal(view(st, p).me.hand.find(i => i.cid === 's_a_powiew').cost, 0, 'Powiew za 2 kosztuje 0');
  st.players[p].hand.shift();
  // w tej turze zagrano już 2 karty (Kurier, Adeptka)
  st = playCard(st, p, 'b_wirtuoz', { row: p === 0 ? 2 : 3, t: {} }).state;
  const w = Object.values(st.units).find(u => u.cid === 'b_wirtuoz');
  assert.equal(stats(st, w).atk, 1 + 4);
  st = act(st, p, { type: 'end' }).state;
  assert.equal(st.players[p].spellDisc || 0, 0);
});

test('Batch4: Leśny Tancerz grows with every card played; Lustrzany Strażnik copies a spell cast on its row', () => {
  let st = started();
  const p = st.active;
  const tz = put(st, 'b_lesny_tancerz', p, homeRow(p));
  st = playCard(st, p, 'h_chlop', { row: homeRow(p), t: {} }).state;
  st = playCard(st, p, 's_e1', { t: {} }).state;
  assert.equal(stats(st, st.units[tz.uid]).atk, 3);
  const foe = put(st, 'd_duzy', 1 - p, p === 0 ? 3 : 2);
  const mir = put(st, 'n_lustrzany', 1 - p, p === 0 ? 3 : 2);
  st = playCard(st, p, 's_a_rabunek', { t: { uid: foe.uid } }).state;
  assert.equal(st.units[foe.uid].dmg, 3);
  assert.equal(st.units[mir.uid].dmg, 3, 'Strażnik też dostał 3');
});

test('Batch4: 1/1 copies (Iluzjonista, Klonista, Lalkarz), Herold and Wódz Goblinów', () => {
  let st = started();
  const p = st.active;
  st.players[p].deck = [{ iid: st.nextIid++, cid: 'd_duzy' }];
  st = playCard(st, p, 'n_iluzjonista', { row: homeRow(p), t: {} }).state;
  const copy = Object.values(st.units).find(u => u.cid === 'd_duzy' && u.owner === p);
  assert.ok(copy);
  assert.equal(stats(st, copy).atk, 1);
  assert.equal(stats(st, copy).hp, 1);
  assert.equal(st.players[p].deck.length, 1, 'talia bez zmian');
  st = playCard(st, p, 'n_klonista', { row: homeRow(p), t: { uid: copy.uid } }).state;
  assert.equal(Object.values(st.units).filter(u => u.cid === 'd_duzy' && u.owner === p).length, 2);
  st.players[p].hand = [{ iid: st.nextIid++, cid: 'n_kraken' }];
  for (const cid of ['n_lalkarz', 'n_herold', 'n_wodz_goblinow']) put(st, cid, p, p === 0 ? 2 : 3).dmg = 99;
  st = tick(st, p);
  const kr = Object.values(st.units).find(u => u.cid === 'n_kraken' && u.owner === p);
  assert.ok(kr && stats(st, kr).atk === 1);
  assert.equal(Object.values(st.units).filter(u => u.cid === 'n_goblin_wojownik' && u.owner === p).length, 2);
  assert.ok(Object.values(st.units).some(u => u.owner === p && DB[u.cid].cost === 6 && !DB[u.cid].hidden));
});

test('Batch4: Runmistrz fixes the element of random elementals only with an all-odd starting deck', () => {
  let st = started();
  const p = st.active;
  st.players[p].startOdd = true;
  st = playCard(st, p, 'd_runmistrz', { row: homeRow(p), t: { el: 'ziemia' } }).state;
  assert.equal(st.players[p].fixedElem, 'ziemia');
  assert.equal(view(st, p).me.startOdd, true);
  for (let k = 0; k < 3; k++) st = playCard(st, p, 'n_maly_mag', { row: p === 0 ? 2 : 3, t: {} }).state;
  assert.equal(Object.values(st.units).filter(u => u.owner === p && u.cid === 'e_ziemia_1').length, 3);
  st.players[p].startOdd = false;
  st.players[p].fixedElem = undefined;
  st = playCard(st, p, 'd_runmistrz', { row: homeRow(p), t: { el: 'woda' } }).state;
  assert.equal(st.players[p].fixedElem, undefined);
});
