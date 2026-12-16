// Silnik gry: rzędy, mana, walka, efekty kart. Czysta logika, bez sieci.
// Każda akcja działa na kopii stanu – błąd nie psuje meczu.
'use strict';
const CARDS = require('../shared/cards.json');
const RULES = require('../shared/rules');

const DB = {};
for (const c of CARDS) DB[c.id] = c;

const { ROWS, ROW_CAP, WALL_HP, HAND_MAX, START_HAND, MULLIGAN_MAX, ROW_TYPES, HOME_ROWS } = RULES;
const CARD_OK = (c) => c && !c.hidden;

class GameError extends Error {}
function fail(msg) { throw new GameError(msg); }

// ---------- pomocnicze ----------
function rand(st) {
  st.seed = (Math.imul(st.seed, 1664525) + 1013904223) >>> 0;
  return st.seed / 4294967296;
}
function shuffle(st, arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rand(st) * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}
function mkInst(st, cid) {
  if (!DB[cid]) throw new Error('Nieznana karta ' + cid);
  return { iid: st.nextIid++, cid };
}
const allUnits = (st) => Object.values(st.units);
const isTower = (u) => !!DB[u.cid].tower;
const unitsOf = (st, seat) => allUnits(st).filter(u => u.owner === seat && !isTower(u));
const frontRow = (seat, row) => { const r = row + (seat === 0 ? 1 : -1); return r >= 0 && r < ROWS ? r : null; };
const wallEdgeRow = (wallOwner) => (wallOwner === 0 ? 0 : ROWS - 1);

function anyUnit(st, uid) { const u = st.units[uid]; if (!u || isTower(u)) fail('Brak takiej jednostki'); return u; }
function ownUnit(st, seat, uid) { const u = anyUnit(st, uid); if (u.owner !== seat) fail('To nie jest Twoja jednostka'); return u; }
// Cel punktów obrażeń z karty: jednostka dowolna albo wrogi mur. Własnego muru nie da się zranić.
function damageTarget(st, seat, uid) {
  const u = st.units[uid];
  if (u && isTower(u)) { if (u.owner === seat) fail('Nie możesz zadawać punktów obrażeń własnemu murowi'); return u; }
  return anyUnit(st, uid);
}
function enemyUnit(st, seat, uid) { const u = anyUnit(st, uid); if (u.owner === seat) fail('Cel musi być wrogiem'); return u; }
// Wróg: jednostka albo mur wroga (dla kart zadających punkty obrażeń).
function enemyTarget(st, seat, uid) { const u = damageTarget(st, seat, uid); if (u.owner === seat) fail('Cel musi być wrogiem'); return u; }
function friendUnit(st, seat, uid) { const u = anyUnit(st, uid); if (u.owner !== seat) fail('Cel musi być Twoją jednostką'); return u; }
function checkAct(u) {
  if (u.sick) fail('Ta jednostka może działać dopiero w następnej turze (świeżo wystawiona lub po ewolucji)');
  if (u.used) fail('Ta jednostka już działała w tej turze');
}
function log(st, text) { st.log.push(text); if (st.log.length > 300) st.log.shift(); }
function payCoins(p, x) {
  if (x > 0) { if (p.coins < x) fail('Za mało monet'); p.coins -= x; }
}
function payMana(p, x) {
  if (x > 0) { if (p.mana < x) fail('Za mało many'); p.mana -= x; }
}
function removeFromRow(st, u) {
  const list = st.rows[u.row].units;
  const i = list.indexOf(u.uid);
  if (i >= 0) list.splice(i, 1);
}
function deleteUnit(st, u) { removeFromRow(st, u); delete st.units[u.uid]; }

// Właściciel rzędu wynika z tego, kto w nim stoi. Gdy rząd się opróżnia (zagrożenie minęło),
// przejęcie znika i rząd wraca do domowego właściciela (rzędy 1-3 gracz 0, 4-6 gracz 1).
// Gracz 0 zajmuje rzędy od swojego muru (0) do swojej najdalszej jednostki; gracz 1 analogicznie od dołu.
// Rząd z jednostkami należy do ich właściciela. Pusty rząd za przednią linią wraca do domowego właściciela.
function homeOwner(r) { return HOME_ROWS[0].includes(r) ? 0 : 1; }
function refreshRowOwners(st) {
  let front0 = -1, front1 = ROWS;
  for (const u of allUnits(st)) {
    if (u.owner === 0) front0 = Math.max(front0, u.row);
    else front1 = Math.min(front1, u.row);
  }
  for (let r = 0; r < ROWS; r++) {
    const first = st.rows[r].units.map(id => st.units[id]).find(Boolean);
    if (first) st.rows[r].owner = first.owner;
    else if (r <= front0) st.rows[r].owner = 0;
    else if (r >= front1) st.rows[r].owner = 1;
    else st.rows[r].owner = homeOwner(r);
  }
}

// Przesunięcie bez przejmowania rzędu (efekty wymuszone).
function relocate(st, u, to) {
  if (isTower(u)) return false;
  if (to < 0 || to >= ROWS || to === u.row) return false;
  if (st.rows[to].units.length >= ROW_CAP) return false;
  // rząd nie może mieszać stron: obcy (także mur wroga) blokuje wejście
  if (st.rows[to].units.some(id => st.units[id] && st.units[id].owner !== u.owner)) return false;
  removeFromRow(st, u);
  st.rows[to].units.push(u.uid);
  u.row = to;
  return true;
}

// Wymuszony ruch (odepchnięcie, przyciągnięcie). Gdy rząd docelowy tej samej strony jest pełny,
// właściciel wybiera jednostkę, którą poświęca (z tego rzędu albo przesuwaną) – kolejka decyzji 'sacrifice'.
function forceMove(st, u, to) {
  if (!u || isTower(u) || to < 0 || to >= ROWS || to === u.row) return;
  if (relocate(st, u, to)) return;
  const row = st.rows[to];
  if (row.units.some(id => st.units[id] && st.units[id].owner !== u.owner)) return; // obca strona lub mur wroga blokuje
  if (row.units.length < ROW_CAP) return;
  st.pushQueue = st.pushQueue || [];
  st.pushQueue.push({ uid: u.uid, to });
  nextSacrifice(st);
}
function nextSacrifice(st) {
  while (!st.pending && st.pushQueue && st.pushQueue.length) {
    const q = st.pushQueue.shift();
    const u = st.units[q.uid];
    if (!u) continue;
    if (relocate(st, u, q.to)) continue; // w międzyczasie zwolniło się miejsce
    const row = st.rows[q.to];
    if (row.units.some(id => st.units[id] && st.units[id].owner !== u.owner)) continue;
    const cands = row.units.filter(id => st.units[id] && !isTower(st.units[id])).concat(u.uid);
    st.pending = { kind: 'sacrifice', seat: u.owner, uid: u.uid, to: q.to, cands };
    log(st, `${st.players[u.owner].name}: rząd pełny – wybiera jednostkę do poświęcenia`);
  }
}

function mkUnit(st, inst, owner, row, pos) {
  const ukr = !!DB[inst.cid].ukrycie; // Ukrycie: ustawiane także przy zagraniu z ręki
  const u = {
    uid: st.nextUid++, iid: inst.iid, cid: inst.cid, owner, row,
    dmg: 0, permA: 0, permH: 0, eotA: 0, eotH: 0,
    sick: true, used: false, moves: 0, moveAllow: 0, movedDist: 0,
    shield: false, doubleDmg: false, ukryty: ukr,
  };
  st.units[u.uid] = u;
  const list = st.rows[row].units;
  const at = pos == null ? list.length : Math.max(0, Math.min(pos, list.length));
  list.splice(at, 0, u.uid);
  return u;
}

// Wstawia kartę na pole bitwy gracza. Przy strict=true zły rząd to błąd, inaczej szuka wolnego.
function summonAt(st, seat, inst, row, ev, strict = false) {
  const ok = (r) => r != null && r >= 0 && r < ROWS && st.rows[r].owner === seat && st.rows[r].units.length < ROW_CAP;
  let r = null;
  if (ok(row)) r = row;
  else if (strict) fail('Nie możesz tu wystawić jednostki (rząd nie jest Twój albo jest pełny)');
  else { for (let i = 0; i < ROWS; i++) if (ok(i)) { r = i; break; } }
  if (r == null) return null;
  const u = mkUnit(st, inst, seat, r);
  // Przeklęty Pirat: każde wskrzeszenie dokłada na stałe +1/+1 (licznik wędruje z kartą przez cmentarz).
  if (DB[inst.cid].ukrycie) u.ukryty = true;
  if (inst.fromGy && DB[inst.cid].fx === 'przeklety') { const n = (inst.revives || 0) + 1; u.revives = n; u.permA += n; u.permH += n; }
  if (ev) ev.push({ k: 'summon', uid: u.uid, cid: u.cid, seat });
  if (inst.fromGy) for (const x of allUnits(st)) { // Szczurzy Kapłan: każdy powrót z cmentarza = szczur
    if (x.uid !== u.uid && eff(x).fx === 'szczurGrob') summonAt(st, x.owner, mkInst(st, 'c_szczur'), x.row, ev, false);
  }
  return u;
}

function drawCards(st, seat, n, ev) {
  const p = st.players[seat];
  for (let i = 0; i < n; i++) {
    if (!p.deck.length) {
      // Dobranie z pustej talii rzuca Zagładę na dobierającego – liczy się jego własny licznik Zagłady (1., 2., … 10. = przegrana).
      p.fatigue++;
      log(st, `${p.name} nie ma kart w talii – Zagłada`);
      zaglada(st, 1 - seat, ev);
      if (st.winner != null) return;
      continue;
    }
    const c = p.deck.pop();
    if (ev) ev.push({ k: 'draw', seat, iid: c.iid });
    // Pułapka i nasienie nie trafiają na rękę: działają od razu po dobraniu.
    if (c.cid === 'b_pulapka') { triggerTrap(st, seat, c, ev); continue; }
    if (c.cid === 'b_nasienie') { plantSeed(st, seat, c, ev); drawCards(st, seat, 1, ev); continue; }
    if (p.hand.length >= HAND_MAX) { p.gy.push(c); if (ev) ev.push({ k: 'burn', seat, cid: c.cid }); }
    else p.hand.push(c);
  }
}

// Pułapka po dobraniu zadaje 2 punkty obrażeń losowej wrogiej jednostce (bez muru).
function triggerTrap(st, seat, inst, ev) {
  const p = st.players[seat];
  p.gy.push(inst);
  const targets = allUnits(st).filter(u => u.owner !== seat && !isTower(u));
  if (!targets.length) { log(st, 'Pułapka nie trafia – brak wrogich jednostek'); return; }
  const u = targets[Math.floor(rand(st) * targets.length)];
  if (ev) ev.push({ k: 'trap', seat, uid: u.uid });
  log(st, 'Pułapka trafia ' + DB[u.cid].name);
  dealDamage(st, u.uid, 2, {}, ev);
}

// Nasienie po dobraniu zasadza losowe Drzewo na wolnym polu swojego rzędu.
function plantSeed(st, seat, inst, ev) {
  const p = st.players[seat];
  const rows = [];
  for (let r = 0; r < ROWS; r++) if (st.rows[r].owner === seat && st.rows[r].units.length < ROW_CAP) rows.push(r);
  if (!rows.length) { p.gy.push(inst); return; }
  const row = rows[Math.floor(rand(st) * rows.length)];
  const T = ['t_drzewo_karta', 't_drzewo_mana', 't_drzewo_wzmoc'];
  const u = summonAt(st, seat, mkInst(st, T[Math.floor(rand(st) * T.length)]), row, ev, true);
  p.gy.push(inst);
  if (u) log(st, 'Nasienie zasadza ' + DB[u.cid].name);
}

// Zdjęcie jednostek z cmentarza (wskrzeszanie). Zwraca wybrane instancje.
function takeFromGy(st, seat, idxs, pred, max) {
  const p = st.players[seat];
  const list = Array.isArray(idxs) ? idxs : (idxs == null ? [] : [idxs]);
  if (!list.length) fail('Wybierz kartę z cmentarza');
  if (list.length > max) fail(`Można wybrać najwyżej ${max}`);
  const picks = [];
  for (const i of list) {
    if (!Number.isInteger(i) || i < 0) fail('Nie ma takiej karty na cmentarzu');
    const inst = p.gy[i];
    if (!inst) fail('Nie ma takiej karty na cmentarzu');
    const c = DB[inst.cid];
    if (c.type !== 'unit' || !pred(c)) fail(`${c.name} nie spełnia warunku`);
    if (picks.includes(inst)) fail('Ta sama karta wybrana dwa razy');
    picks.push(inst);
  }
  for (const x of picks) x.fromGy = true; // wskrzeszone (np. Przeklęty Pirat dostaje bonus)
  p.gy = p.gy.filter(x => !picks.includes(x));
  return picks;
}

function bounceToHand(st, u, ev) {
  const p = st.players[u.owner];
  deleteUnit(st, u);
  const inst = { iid: u.iid, cid: u.cid };
  if (p.hand.length >= HAND_MAX) p.gy.push(inst); else p.hand.push(inst);
  if (ev) ev.push({ k: 'bounce', uid: u.uid, cid: u.cid, seat: u.owner });
}

function discardInst(st, seat, inst, ev) {
  // Grabarz: każda odrzucona karta = dobranie karty
  const grab = allUnits(st).filter(x => x.owner === seat && eff(x).fx === 'discardDraw').length;
  if (ev) ev.push({ k: 'discard', seat, cid: inst.cid });
  let back = false;
  if (DB[inst.cid].fx === 'posag') { // Posąg, Mściwy Duch: po odrzuceniu wraca na pole bitwy
    const u = summonAt(st, seat, inst, null, ev, false);
    if (u) { log(st, `${st.players[seat].name}: ${DB[inst.cid].name} wraca na pole bitwy`); back = true; }
  }
  if (!back) st.players[seat].gy.push(inst);
  if (grab) drawCards(st, seat, grab, ev);
}
// Odrzuca n losowych kart z ręki (bez zaklęcia w wieży).
function discardRandom(st, seat, n, ev) {
  const p = st.players[seat];
  for (let k = 0; k < n; k++) {
    const idx = p.hand.map((c, i) => i).filter(i => !p.hand[i].orb);
    if (!idx.length) return;
    const [c] = p.hand.splice(idx[Math.floor(rand(st) * idx.length)], 1);
    discardInst(st, seat, c, ev);
  }
}

// ---------- statystyki (z bonusami) ----------
function addWeather(st, r, kind) { if (!st.weather[r].includes(kind)) st.weather[r].push(kind); }

// Definicja karty; wyciszona jednostka (zaklęcie Zablokuj) nie ma efektów ani zdolności.
function eff(u) { return u.silenced ? { ...DB[u.cid], fx: null, act: false, trig: null } : DB[u.cid]; }

function stats(st, u) {
  const c = eff(u);
  if (c.tower) { const w = st.players[u.owner].wall; return { atk: 0, hp: Math.max(10, w), cur: w,  ranged: false, range: 1, moveAny: false, multi: 1, immuneRanged: true, rycerz: false, kontratak: false, skoczek: false }; }
  const seat = u.owner, row = u.row;
  const all = allUnits(st);
  let baseHp = u.setH != null ? u.setH : c.hp; // kopie 1/1 (Iluzjonista, Lalkarz, Klonista)
  let bonA = 0, bonH = 0;
  const res = {
    ranged: !!c.ranged, range: 1, moveAny: !!c.moveAny, multi: c.multi || 1,
    immuneRanged: false, rycerz: false, kontratak: false, skoczek: c.fx === 'skoczek',
    lifesteal: !!c.lifesteal, tarcza: false,
  };
  // Mag Życia: działa w swoim rzędzie i w rzędzie przed sobą (bliżej przeciwnika).
  // Mag nie wzmacnia sam siebie (dwóch Magów wzmacnia się nawzajem).
  if (baseHp === 1 && all.some(x => x.uid !== u.uid && x.owner === seat && DB[x.cid].fx === 'mag1hp' && (x.row === u.row || frontRow(seat, x.row) === u.row))) baseHp = 4;

  const count = (pred) => all.filter(x => x.uid !== u.uid && pred(x)).length;
  if ((c.tags || []).includes('Drzewo') && all.some(x => x.owner === seat && DB[x.cid].fx === 'druidGaju')) { bonA += 1; bonH += 1; }
  { // Drzewo Ognia daje +2 ataku sąsiadom w rzędzie
    const rowArr = st.rows[row].units;
    const idx = rowArr.indexOf(u.uid);
    if (idx >= 0 && [idx - 1, idx + 1].some(j => { const v = st.units[rowArr[j]]; return !!v && v.owner === seat && v.cid === 'b_drzewo_ognia'; })) bonA += 2;
  }
  switch (c.fx) {
    case 'bosman': if ((st.players[seat].coins || 0) >= 4) { bonA += 1; bonH += 1; } break;
    case 'szczurolap': bonA += st.ratDeaths || 0; bonH += st.ratDeaths || 0; break;
    case 'zwiadowca': bonA += all.filter(x => x.owner === seat && (x.row === row || x.row === frontRow(seat, row)) && (DB[x.cid].tags || []).includes('Drzewo')).length; break;
    case 'kransoluDef': if (ROW_TYPES[row] === 'def') { bonA += 5; bonH += 5; } break;
    case 'barbLone': if (!st.players[seat].startCost4) { res.moveAny = true; res.lifesteal = true; res.tarcza = true; } break;
    case 'nomadzi': { const n = count(x => DB[x.cid].faction === 'nomad'); bonA += 2 * n; bonH += 2 * n; break; }
    case 'sokol': { const n = count(x => x.cid === u.cid); bonA += 2 * n; break; }
    case 'wilk': { bonA += 2 * count(x => x.owner === seat && x.cid === u.cid); break; } // +2 za każdego innego własnego wilka
    case 'przewodnik': { // +3/+3, gdy w rzędzie stoją co najmniej 3 Pustynne Przewodniki (licząc tego)
      const n = 1 + count(x => x.owner === seat && x.row === row && DB[x.cid].fx === 'przewodnik');
      if (n >= 3) { bonA += 3; bonH += 3; }
      break;
    }
    case 'krasnalHome': if (HOME_ROWS[seat].includes(row)) { bonA += 1; bonH += 1; } break;
    case 'asasyn': if (HOME_ROWS[1 - seat].includes(row)) { bonA += 1; bonH += 1; } break;
    case 'wsparcie': if (ROW_TYPES[row] === 'sup') res.ranged = true; break;
    case 'wampirPusty': if (st.players[seat].hand.length === 0) { bonA += 2; bonH += 2; } break;
    case 'smok': if (st.active !== seat) bonA += 2; break;
    case 'kon': bonA += u.movedDist; break;
    case 'mantykora': if (!all.some(x => x.uid !== u.uid && x.row === row && !isTower(x))) { bonA += 2; bonH += 2; } break;
    case 'niemag': if (!towerInst(st, seat)) bonA += 3; break;
    case 'rycerz': res.rycerz = true; break;
    case 'duch': res.immuneRanged = true; break;
    case 'kontratak': res.kontratak = true; break;

    default: break;
  }
  // Aury innych jednostek
  for (const x of all) {
    if (x.uid === u.uid || x.owner !== seat) continue;
    const cx = eff(x);
    if (cx.fx === 'buff' && c.cost <= 1 && (x.row === row || frontRow(seat, x.row) === row)) { bonA += 1; bonH += 1; } // Mentor Zastępu: swój rząd i rząd przed sobą
    if (cx.fx === 'suport' && x.row === row) bonH += st.players[seat].reload ? 2 : 1; // Przeładowanie: +2 zamiast +1
  }

  let hpMax = baseHp + u.permH + u.eotH + bonH;
  let atk = (u.setA != null ? u.setA : c.atk) + u.permA + u.eotA + bonA;
  const wet = !!(st.weather[row] && st.weather[row].includes('water'));
  if (wet) { const d = c.wodnik ? (typeof c.wodnik === 'number' ? c.wodnik : 1) : -1; atk += d; hpMax += d; } // woda: -1/-1 (Wodnik N: +N/+N)
  // Suma premii do zdrowia (aury, do końca tury, stałe, Mag Życia, Wodnik w wodzie) – do zasady,
  // że utrata premii nigdy nie zabija (patrz removeDead). Kary (np. sztorm -1) się tu nie liczą.
  res.posH = (baseHp - c.hp) + Math.max(0, u.permH) + Math.max(0, u.eotH) + Math.max(0, bonH) + (wet && c.wodnik ? 1 : 0);
  if (c.fx === 'dzin') atk = (hpMax - u.dmg) + u.permA + u.eotA;
  res.range = (res.ranged ? 2 : 1) + (c.fx === 'zasieg' ? 1 : 0);
  res.atk = Math.max(0, atk);
  res.hp = hpMax;
  res.cur = hpMax - u.dmg;
  return res;
}

function costOf(st, seat, cid, inst) {
  const c = DB[cid];
  let cost = c.cost - ((inst && inst.costMod) || 0);
  if (c.fx === 'koxCost') cost -= unitsOf(st, seat).length;
  if (c.type === 'spell' && st.players[seat].spellDisc) cost -= st.players[seat].spellDisc; // Elfia Adeptka
  return Math.max(0, cost);
}

// Taktyk działa na jednostki wystawione w jego rzędzie i w rzędzie przed nim.
function taktykOn(st, seat, row) {
  return allUnits(st).some(x => x.owner === seat && (x.row === row || frontRow(seat, x.row) === row) && DB[x.cid].fx === 'taktyk');
}

// ---------- zadawanie punktów obrażeń ----------
function dealDamage(st, uid, n, opts, ev) {
  const u = st.units[uid];
  if (!u || n <= 0) return 0;
  if (isTower(u)) { // mur: punkty obrażeń zmniejszają punkty muru właściciela
    const w = st.players[u.owner];
    const take = Math.min(n, Math.max(0, w.wall));
    w.wall -= take;
    if (ev && take > 0) ev.push({ k: 'wall', seat: u.owner, n: take });
    return take;
  }
  if (u.shield) { u.shield = false; if (ev) ev.push({ k: 'shield', uid }); return 0; }
  const s = stats(st, u);
  if (s.tarcza && !u.tarczaUsed) { u.tarczaUsed = true; if (ev) ev.push({ k: 'shield', uid }); return 0; }
  if (opts.ranged && s.immuneRanged) return 0;
  let d = n;
  if (opts.ranged && s.rycerz) d = Math.max(0, d - 1);
  if (u.doubleDmg) d *= 2;
  u.dmg += d;
  if (ev) ev.push({ k: 'dmg', uid, n: d });
  return d;
}

// Weteran: efekt po śmierci. Dobór karty od razu, punkty obrażeń – wybiera właściciel (kolejka).
// Utrata premii do zdrowia nigdy nie zabija: jeśli jednostka przeżyłaby z dawną premią,
// zostaje z 1 punktem zdrowia. Ginie tylko od obrażeń albo od kar (np. sztorm).
function removeDead(st, ev) {
  for (let guard = 0; guard < 50; guard++) {
    const dead = [];
    for (const u of allUnits(st)) {
      if (isTower(u)) continue;
      const s = stats(st, u);
      if (s.cur > 0) continue;
      const lost = (u.lastPosH || 0) - s.posH;
      if (lost > 0 && s.cur + lost > 0 && s.hp >= 1) { u.dmg = s.hp - 1; continue; }
      dead.push(u);
    }
    if (!dead.length) break;
    removeDeadOnce(st, ev, dead);
  }
  for (const u of allUnits(st)) if (!isTower(u)) u.lastPosH = stats(st, u).posH;
}
function removeDeadOnce(st, ev, dead) {
  for (const u of dead) {
    const row = u.row;
    const def = eff(u);
    const owner = st.players[u.owner];
    deleteUnit(st, u);
    const inst = { iid: u.iid, cid: u.cid };
    if (u.revives) inst.revives = u.revives; // Przeklęty Pirat pamięta, ile razy wstał
    if (!(def.tags || []).includes('Token') && def.fx !== 'feniks') owner.gy.push(inst); // żetony i Feniks nie trafiają na cmentarz
    if (ev) ev.push({ k: 'die', uid: u.uid, cid: u.cid, seat: u.owner });
    log(st, `Ginie: ${def.name}`);
    const fx = def.fx;
    if (def.trig === 'death') weteranFx(st, u.owner, fx, row, ev, u.cid);
    if (u.cid === 'c_szczur') st.ratDeaths = (st.ratDeaths || 0) + 1;
    if (fx === 'feniks') { // Feniks składa jajo na swoim miejscu; wykluje się po dwóch turach
      const before = new Set(st.rows[row].units);
      summonAt(st, u.owner, mkInst(st, 'b_jajo'), row, ev, false);
      const egg = st.rows[row].units.map(id => st.units[id]).find(x => x && !before.has(x.uid));
      if (egg) egg.hatch = 2;
    }
  }
}
// Efekt Weterana (po śmierci jednostki albo z Echa Weterana).
function weteranFx(st, seat, fx, row, ev, cid) {
  const owner = st.players[seat];
  if (fx === 'weteranJajo') summonAt(st, seat, mkInst(st, 'c_jajo_pajaka'), row, ev, false);
  if (fx === 'weteranToken' && cid && DB[DB[cid].token]) for (let k = 0; k < (DB[cid].tokenN || 1); k++) summonAt(st, seat, mkInst(st, DB[cid].token), row, ev, false);
  if (fx === 'weteranRandom6') { const c = randomUnitOfCost(st, 6); if (c) summonAt(st, seat, mkInst(st, c.id), row, ev, false); }
  if (fx === 'weteranHandCopy') {
    const us = owner.hand.filter(i => DB[i.cid].type === 'unit');
    if (us.length) { const u = summonAt(st, seat, mkInst(st, us[Math.floor(rand(st) * us.length)].cid), row, ev, false); if (u) { u.setA = 1; u.setH = 1; } }
  }
  if (fx === 'weteranElem4') summonElemental(st, seat, 4, null, row, ev);
  if (fx === 'weteranWall3') { owner.wall -= 3; if (ev) ev.push({ k: 'wall', seat, n: 3 }); log(st, `Jednorożec rani mur ${owner.name} (3)`); }
  if (fx === 'weteranDraw1') drawCards(st, seat, 1, ev);
  if (fx === 'weteranDmg2') { st.deathQueue = st.deathQueue || []; st.deathQueue.push({ seat, dmg: 2 }); }
  if (fx === 'weteranMana1') owner.mana += 1;
  if (fx === 'weteranCoin1') owner.coins = (owner.coins || 0) + 1;
  if (fx === 'weteranPajak') summonAt(st, seat, mkInst(st, 'c_pajak'), row, ev, false);
  if (fx === 'weteranRok') summonAt(st, seat, mkInst(st, 'n_rok'), row, ev, false);
  if (fx === 'weteranBuff11') {
    const own = allUnits(st).filter(x => x.owner === seat && !isTower(x));
    if (own.length) { const v = own[Math.floor(rand(st) * own.length)]; v.permA += 1; v.permH += 1; }
  }
  if (fx === 'druidZwierze') {
    const pool = Object.values(DB).filter(c => c.type === 'unit' && CARD_OK(c) && (c.tags || []).includes('Zwierzę') && c.cost <= 3);
    if (pool.length) summonAt(st, seat, mkInst(st, pool[Math.floor(rand(st) * pool.length)].id), row, ev, false);
  }
}
// Jeśli nie ma oczekującej decyzji, właściciel zmarłego Weterana wybiera cel.
function processDeathQueue(st) {
  st.deathQueue = st.deathQueue || [];
  if (st.pending) return;
  const targets = allUnits(st).filter(u => !isTower(u));
  if (!targets.length) { st.deathQueue = []; return; }
  if (!st.deathQueue.length) return;
  const d = st.deathQueue.shift();
  st.pending = { kind: 'death', seat: d.seat, dmg: d.dmg, defenders: [] };
  log(st, `Weteran ${st.players[d.seat].name} wybiera cel (${d.dmg} ${RULES.obrazenia(d.dmg)})`);
}
// Wkurzator: wybrana karta (0 = wierzch, 1 = druga) zostaje na wierzchu talii wroga, druga idzie na spód.
function peekPick(st, seat, pick, ev) {
  const pe = st.pending;
  if (!pe || pe.kind !== 'peek' || pe.seat !== seat) fail('Nie wybierasz teraz kart');
  if (pick !== 0 && pick !== 1) fail('Wybierz jedną z dwóch kart');
  const o = st.players[1 - seat];
  const top = o.deck.pop(), second = o.deck.pop();
  const keep = pick === 0 ? top : second, under = pick === 0 ? second : top;
  o.deck.unshift(under);
  o.deck.push(keep);
  log(st, `Wkurzator: ${DB[keep.cid].name} na wierzchu, ${DB[under.cid].name} na spodzie talii ${o.name}`);
  if (ev) ev.push({ k: 'peek', seat });
  st.pending = null;
}
function pickTarget(st, seat, uid, ev) {
  if (st.pending && st.pending.kind === 'sacrifice' && st.pending.seat === seat) {
    const pe = st.pending;
    if (!pe.cands.includes(uid)) fail('Wybierz jednostkę z pełnego rzędu albo przesuwaną');
    const victim = st.units[uid];
    victim.dmg = 99999;
    log(st, `${DB[victim.cid].name} zostaje poświęcona`);
    st.pending = null;
    removeDead(st, ev);
    const mover = st.units[pe.uid];
    if (mover) relocate(st, mover, pe.to);
    nextSacrifice(st);
    return;
  }
  if (st.pending && st.pending.kind === 'elem' && st.pending.seat === seat) {
    const pe = st.pending;
    if (!pe.cands.includes(uid)) fail('Nie możesz wybrać tego celu');
    const t = anyUnit(st, uid);
    if (pe.el === 'ogien') { dealDamage(st, t.uid, pe.x, {}, ev); log(st, `Żywiołak ognia: ${DB[t.cid].name} dostaje ${pe.x} ${RULES.obrazenia(pe.x)}`); }
    else { bounceToHand(st, t, ev); log(st, `Żywiołak powietrza: ${DB[t.cid].name} wraca do ręki`); }
    st.pending = null;
    return;
  }
  if (!st.pending || st.pending.kind !== 'death' || st.pending.seat !== seat) fail('Nie wybierasz teraz celu');
  const t = anyUnit(st, uid);
  dealDamage(st, t.uid, st.pending.dmg, {}, ev);
  log(st, `Weteran: ${DB[t.cid].name} dostaje ${st.pending.dmg} ${RULES.obrazenia(st.pending.dmg)}`);
  st.pending = null;
}

function checkWin(st) {
  if (st.winner != null) return;
  // Jednostka, która dociera do skrajnego rzędu wroga (jego mur), kończy grę od razu.
  for (const u of allUnits(st)) {
    if (isTower(u)) continue;
    if (u.row === wallEdgeRow(1 - u.owner)) {
      st.winner = u.owner;
      st.winReason = 'edge';
      st.phase = 'over';
      log(st, `${DB[u.cid].name} dociera do muru ${st.players[1 - u.owner].name} – koniec gry`);
      return;
    }
  }
  // Bez kart w ręce, w talii i bez jednostek na stole gracz przegrywa (najpierw sprawdzamy gracza na turze).
  if (st.phase !== 'play') return;
  for (const s of [st.active, 1 - st.active]) {
    const p = st.players[s];
    if (p.hand.length || p.deck.length || unitsOf(st, s).some(u => !isTower(u))) continue;
    st.winner = 1 - s;
    st.winReason = 'pustka';
    st.phase = 'over';
    log(st, `${p.name} nie ma już kart ani jednostek – koniec gry`);
    return;
  }
  // Zniszczony mur NIE kończy gry: wygrywa się tylko wejściem na skrajny rząd przeciwnika (albo poddaniem).
}

// ---------- tworzenie meczu ----------
// decks: [{cards:[cid x20], orb: cid|null, faction, school}, ...]
function newMatch({ decks, names, seed = Date.now() }) {
  const st = {
    seed: (seed >>> 0) || 1, nextIid: 1, nextUid: 1,
    active: 0, turnNo: 0, phase: 'mulligan', winner: null, pending: null,
    rows: [], units: {}, weather: [], players: [], log: [],
  };
  for (let r = 0; r < ROWS; r++) {
    st.rows.push({ owner: r < 3 ? 0 : 1, units: [] });
    st.weather.push([]);
  }
  for (let s = 0; s < 2; s++) {
    const d = decks[s];
    const deck = shuffle(st, d.cards.map(cid => mkInst(st, cid)));
    st.players.push({
      name: names[s], deck, hand: [], gy: [], mana: 0, coins: 0, maxMana: 0, turns: 0,
      wall: WALL_HP, fatigue: 0, mullLeft: MULLIGAN_MAX, keep: false,
      orb: d.orb || null, faction: d.faction, school: d.school, powerStage: 0,
      // Barbarzyńca: aktywny tylko, gdy w początkowej talii nie ma innych jednostek za 4
      startOdd: d.cards.length > 0 && d.cards.every(cid => DB[cid] && DB[cid].cost % 2 === 1), // Mistrz Nieparzystości
      startCost4: d.cards.some(cid => cid !== 'b_barbarzynca' && DB[cid] && DB[cid].type === 'unit' && DB[cid].cost === 4),
    });
  }
  for (let s = 0; s < 2; s++) {
    drawCards(st, s, START_HAND);
    const d = decks[s];
    if (d.orb) {
      const o = mkInst(st, d.orb);
      o.orb = true;
      st.players[s].hand.push(o);
    }
  }
  // Drugi gracz (nie zaczynający) dostaje monetę: +1 mana.
  // Wieże obrony (0/10) na rzędach obrony obu graczy – stoją do końca gry.
  for (let s = 0; s < 2; s++) { const t = mkUnit(st, mkInst(st, 'x_wieza'), s, s === 0 ? 0 : ROWS - 1); t.sick = false; }
  log(st, 'Start: mulligan (wymiana kart)');
  return st;
}

// ---------- tura ----------
function beginTurn(st, ev) {
  const s = st.active, p = st.players[s];
  st.turnNo++;
  p.turns++;
  p.maxMana = RULES.maxManaFor(p.turns) + (p.manaBonus || 0); // Kryształ Wichru: stałe dodatkowe kryształy
  p.playedTurn = 0; p.spellDisc = 0; // liczniki tury (Elfi Wirtuoz, Elfia Adeptka)
  p.mana = p.maxMana;
  for (const u of unitsOf(st, s)) {
    u.sick = false;
    u.used = false;
    u.drugiCios = false;
    if (u.hatch != null) { // jajo wykluwa się po dwóch turach właściciela
      u.hatch -= 1;
      if (u.hatch <= 0) { u.cid = 'b_feniks'; delete u.hatch; u.dmg = 0; u.sick = true; }
    }
    u.moves = 0;
    u.moveAllow = 0;
    u.movedDist = 0;
  }
  if (st.turnNo > 1) drawCards(st, s, 1, ev);
  if (st.winner != null) return; // 10. Zagłada z pustej talii kończy grę już przy dobieraniu
  if (allUnits(st).some(u => u.owner === s && DB[u.cid].fx === 'adept')) refillTower(st, s);
  for (let r = 0; r < ROWS; r++) {
    if (st.weather[r].includes('fire')) {
      for (const uid of [...st.rows[r].units]) { if (DB[st.units[uid].cid].ognioodporny) continue; dealDamage(st, uid, 2, {}, ev); }
    }
  }
  // Kamikaze (arkusz): na początku tury swojego właściciela zadaje 3 punkty obrażeń w swoim rzędzie i w rzędzie przed sobą.
  for (const u of [...unitsOf(st, s)]) {
    if (DB[u.cid].fx !== 'kamikaze') continue;
    for (const r of [u.row, frontRow(s, u.row)]) {
      if (r == null) continue;
      for (const id of [...st.rows[r].units]) dealDamage(st, id, p.reload ? 6 : 3, {}, ev);
    }
  }
  st.phase = 'play';
  log(st, `Tura ${p.name} (tura ${p.turns}, mana ${p.mana})`);
  if (ev) ev.push({ k: 'turn', seat: s });
}

// Tchórz: na końcu tury właściciela cofa się o rząd w tył, jeśli jest sam w rzędzie
// albo obok są wyłącznie inne tchórze. Cofa się tak daleko, jak może (wolne miejsce, bez muru).
function retreatTchorz(st, seat) {
  const dir = seat === 0 ? -1 : 1;
  for (const u of unitsOf(st, seat)) {
    if (!DB[u.cid].tchorz) continue;
    for (let guard = 0; guard < ROWS; guard++) {
      const others = st.rows[u.row].units.map(id => st.units[id]).filter(x => x && x.uid !== u.uid && !isTower(x));
      if (!others.every(x => DB[x.cid].tchorz)) break;
      const to = u.row + dir;
      if (to < 0 || to >= ROWS) break;
      if (st.rows[to].units.some(id => st.units[id] && isTower(st.units[id]))) break;
      if (!relocate(st, u, to)) break;
    }
  }
}

function endTurn(st, seat, ev) {
  for (const u of allUnits(st)) { u.eotA = 0; u.eotH = 0; u.doubleDmg = false; u.dmg = 0; u.tarczaUsed = false; } // regeneracja na końcu tury (jak w MtG)
  st.players[seat].spellDisc = 0; // rabat Elfiej Adeptki tylko w tej turze
  for (const i of st.players[seat].hand) if (DB[i.cid].fx === 'rosnacy') i.lvl = Math.min(6, (i.lvl || 1) + 1);
  for (const u of allUnits(st)) if (u.doomEot) { u.dmg = 99999; log(st, `${DB[u.cid].name} spala się (Ognisty Zryw)`); }
  for (const u of unitsOf(st, seat)) if (DB[u.cid].fx === 'energomanta' && st.units[u.uid]) castTowerRandom(st, seat, ev);
  for (const u of unitsOf(st, seat)) {
    if (DB[u.cid].ruch && !u.sick && u.moves === 0) { u.dmg = 99999; log(st, `${DB[u.cid].name} nie ruszyła się i ginie`); }
  }
  retreatTchorz(st, seat);
  log(st, `Koniec tury: ${st.players[seat].name}`);
  st.active = 1 - seat;
  st.pending = null;
  beginTurn(st, ev);
}

// ---------- akcje ----------
function mulligan(st, seat, replace) {
  const p = st.players[seat];
  if (st.phase !== 'mulligan' || p.keep) fail('Teraz nie ma wymiany kart');
  const list = Array.isArray(replace) ? replace : [];
  if (list.length > p.mullLeft) fail('Brak wymian');
  const uniq = [...new Set(list)];
  if (uniq.length !== list.length) fail('Ta sama karta dwa razy');
  for (const i of uniq) {
    if (!Number.isInteger(i) || !p.hand[i] || p.hand[i].orb) fail('Tej karty nie można wymienić');
  }
  const back = uniq.map(i => p.hand[i]);
  p.deck.push(...back);
  shuffle(st, p.deck);
  for (const i of uniq) p.hand[i] = p.deck.pop();   // nowa karta na miejsce wymienionej
  p.mullLeft -= back.length;
}

function keep(st, seat, ev) {
  const p = st.players[seat];
  if (st.phase !== 'mulligan') fail('Mulligan już zakończony');
  p.keep = true;
  if (st.players.every(x => x.keep)) {
    // Moneta dla drugiego gracza dopiero po mulliganie (nie do wymiany).
    st.players[1].hand.push(mkInst(st, 'coin'));
    st.phase = 'play';
    st.active = 0;
    st.turnNo = 0;
    beginTurn(st, ev);
  }
}

function play(st, seat, a, ev) {
  if (st.phase !== 'play' || st.active !== seat) fail('Teraz nie jest Twoja tura');
  if (st.pending) fail('Czekamy na decyzję przeciwnika');
  const p = st.players[seat];
  const h = a.h;
  const inst = Number.isInteger(h) ? p.hand[h] : null;
  if (!inst) fail('Brak takiej karty w ręce');
  const def = DB[inst.cid];
  const cost = costOf(st, seat, inst.cid, inst);
  if (p.mana < cost) fail('Za mało many');
  p.mana -= cost;
  p.hand.splice(h, 1);
  const t = a.t || {};

  if (def.type === 'unit') {
    const row = a.row;
    if (!Number.isInteger(row) || row < 0 || row >= ROWS || st.rows[row].owner !== seat) fail('Jednostkę możesz wystawić tylko w swoim rzędzie');
    if (st.rows[row].units.length >= ROW_CAP) fail('Ten rząd jest pełny');
    const u = mkUnit(st, inst, seat, row, a.pos);
    if (ev) ev.push({ k: 'play', uid: u.uid, cid: u.cid, seat });
    log(st, `${p.name} zagrywa ${def.name}`);
    for (const x of allUnits(st)) if (x.uid !== u.uid && x.owner === seat && x.row === u.row && eff(x).fx === 'totem') x.permA += 1; // Totem Wojenny
    for (const x of allUnits(st)) if (x.uid !== u.uid && x.owner === seat && eff(x).fx === 'lesnyTancerz') { x.permA += 1; x.permH += 1; } // Leśny Tancerz
    if (def.trig === 'play' && def.fx) {
      // Jednostkę zawsze można wystawić: gdy efekt położenia nie ma celu (np. brak wrogów z dystansem,
      // pusty cmentarz), efekt przepada, a jednostka zostaje na planszy.
      const noTarget = t.uid == null && !(t.uids && t.uids.length) && t.gy == null && !(t.gys && t.gys.length);
      const snap = noTarget ? structuredClone(st) : null;
      const doubled = taktykOn(st, seat, u.row); // Taktyk liczy się w chwili wystawienia jednostki
      const evLen = ev ? ev.length : 0;
      try { runFx(st, seat, def.fx, { t, uid: u.uid, inst }, ev); }
      catch (e) {
        if (!(e instanceof GameError) || !noTarget) throw e;
        Object.assign(st, snap);
        if (ev) ev.length = evLen;
        log(st, `Efekt położenia ${def.name} nie został aktywowany (brak celu)`);
      }
      if (doubled && st.units[u.uid]) {
        // Taktyk: druga aktywacja. Pierwszy wybór z cmentarza jest już zużyty, więc druga bierze drugi wybór (gy2);
        // indeks liczony jest na cmentarzu sprzed pierwszej aktywacji, więc przesuwamy go o zabraną kartę.
        // Błąd drugiej aktywacji nie cofa zagrania.
        const t2 = { ...t }; delete t2.gy; delete t2.gys; delete t2.gy2;
        if (Number.isInteger(t.gy2) && t.gy2 !== t.gy) t2.gy = Number.isInteger(t.gy) && t.gy2 > t.gy ? t.gy2 - 1 : t.gy2;
        const snap = structuredClone(st);
        const evLen2 = ev ? ev.length : 0;
        try { runFx(st, seat, def.fx, { t: t2, uid: u.uid, taktyk: true }, ev); }
        catch (e) { if (!(e instanceof GameError)) throw e; Object.assign(st, snap); if (ev) ev.length = evLen2; log(st, `Druga aktywacja (Taktyk) ${def.name}: ${e.message}`); }
      }
    }
    // Nekrolord: każdy zagrany Szkielet dodaje kolejnego do ręki
    if ((def.tags || []).includes('Szkielet') && allUnits(st).some(x => x.owner === seat && DB[x.cid].fx === 'nekroSzkielet')) { // Nekrolord: losowy Szkielet z puli całej gry (nie z talii)
      const pool = Object.values(DB).filter(c => CARD_OK(c) && (c.tags || []).includes('Szkielet'));
      if (pool.length && p.hand.length < HAND_MAX) p.hand.push(mkInst(st, pool[Math.floor(rand(st) * pool.length)].id));
    }
  } else {
    p.spellDisc = 0; // rabat Elfiej Adeptki zużyty
    log(st, `${p.name} używa zaklęcia ${def.name}`);
    if (ev) ev.push({ k: 'spell', cid: inst.cid, seat });
    const tg0 = t.uid != null ? st.units[t.uid] : null;
    const tRow = tg0 && !isTower(tg0) ? tg0.row : null;
    runFx(st, seat, def.fx, { t, cid: inst.cid }, ev);
    if (tRow != null) for (const mu of allUnits(st).filter(x => x.row === tRow && x.uid !== t.uid && eff(x).fx === 'lustro')) { // Lustrzany Strażnik
      const snap = structuredClone(st), evLen = ev ? ev.length : 0;
      try { runFx(st, seat, def.fx, { t: { ...t, uid: mu.uid }, cid: inst.cid }, ev); log(st, `Lustrzany Strażnik też dostaje: ${def.name}`); }
      catch (er) { if (!(er instanceof GameError)) throw er; Object.assign(st, snap); if (ev) ev.length = evLen; }
    }
    for (const x of allUnits(st)) if (x.owner === seat && eff(x).fx === 'lesnyTancerz') { x.permA += 1; x.permH += 1; } // Leśny Tancerz
    if (!def.hidden) p.gy.push(inst);
    p.spellCosts = (p.spellCosts || []).concat([def.cost]); // Czarodziej Zagłady liczy różne koszty
    // Panda: za każdą Pandę na polu bitwy drugi gracz dostaje kopię zagranego zaklęcia
    if (!def.hidden) for (const x of allUnits(st)) {
      if (eff(x).fx !== 'panda') continue;
      const o = st.players[1 - seat];
      if (o.hand.length < HAND_MAX) { o.hand.push(mkInst(st, inst.cid)); log(st, `Panda: ${o.name} dostaje kopię ${def.name}`); }
    }
    for (const x of allUnits(st)) if (x.owner === seat && DB[x.cid].fx === 'zmij') x.permA += 1;
  }
  p.playedTurn = (p.playedTurn || 0) + 1; // Elfi Wirtuoz
}

// Żywioły (arkusz): X = koszt = atak = zdrowie. Przywoływane przez Małego maga (losowy, X=1) i Żywiolubca (żywioł szkoły talii, X=3).
const ELEMS = ['woda', 'ogien', 'ziemia', 'powietrze'];
const ELEM_BY_SCHOOL = { water: 'woda', fire: 'ogien', earth: 'ziemia', air: 'powietrze' };
const srcRow = (st, ctx) => { const u = ctx && ctx.uid != null ? st.units[ctx.uid] : null; return u ? u.row : null; };
// Losowa jednostka (nie ukryta) o zadanym koszcie.
function randomUnitOfCost(st, cost) {
  const pool = Object.values(DB).filter(c => c.type === 'unit' && !c.hidden && !c.tower && c.cost === cost);
  if (!pool.length) return null;
  return pool[Math.floor(rand(st) * pool.length)];
}
function summonElemental(st, seat, x, element, row, ev) {
  const p = st.players[seat];
  let el = element;
  if (!el && p.nextElem) { el = p.nextElem; delete p.nextElem; }
  if (!el && p.fixedElem) el = p.fixedElem; // Runmistrz Żywiołów
  if (!el) el = ELEMS[Math.floor(rand(st) * ELEMS.length)];
  const cid = 'e_' + el + '_' + x;
  if (!DB[cid]) return null;
  const u = summonAt(st, seat, { iid: st.nextIid++, cid }, row, ev, false);
  if (u) elemArrive(st, seat, u, x, ev);
  return u;
}
// Cel efektu żywiołaka wybiera gracz, który go przywołał (pending 'elem').
function setElemPending(st, seat, el, x, cands) {
  if (st.pending) { // nie powinno się zdarzyć (jedno przywołanie na akcję) – wybierz losowo
    const v = cands[Math.floor(rand(st) * cands.length)];
    if (el === 'ogien') dealDamage(st, v.uid, x, {}, null); else bounceToHand(st, v, null);
    return;
  }
  st.pending = { kind: 'elem', seat, el, x, cands: cands.map(v => v.uid) };
  log(st, `${st.players[seat].name} wybiera cel żywiołaka (${el === 'ogien' ? x + ' ' + RULES.obrazenia(x) : 'cofnięcie'})`);
}
// Efekt "Położenie" żywiołaka.
function elemArrive(st, seat, u, x, ev) {
  const p = st.players[seat], o = st.players[1 - seat];
  const el = DB[u.cid].fx.slice(4);
  if (el === 'woda') {
    const before = p.wall;
    p.wall += 2 * x; // mur leczy się bez górnego limitu (Żywiołak wody: 2× koszt)
    log(st, `Żywiołak wody: mur ${before} → ${p.wall}`);
    return;
  }
  if (el === 'ogien') {
    const foes = allUnits(st).filter(v => v.owner !== seat && !isTower(v));
    if (foes.length) setElemPending(st, seat, 'ogien', x, foes);
    else { o.wall -= x; if (ev) ev.push({ k: 'wall', seat: 1 - seat, n: x }); }
    return;
  }
  if (el === 'ziemia') {
    const ok = p.gy.map((inst, k) => ({ inst, k })).filter(({ inst }) => DB[inst.cid].type === 'unit' && !DB[inst.cid].hidden && DB[inst.cid].cost <= x);
    if (ok.length) {
      const pick = ok[Math.floor(rand(st) * ok.length)];
      p.gy.splice(pick.k, 1);
      summonAt(st, seat, { ...pick.inst, fromGy: true }, u.row, ev, false);
    }
    return;
  }
  if (el === 'powietrze') {
    const ok = allUnits(st).filter(v => v.owner !== seat && !isTower(v) && DB[v.cid].cost <= x);
    if (ok.length) setElemPending(st, seat, 'powietrze', x, ok);
  }
}

// Zaklęcie w wieży magi (karta z flagą orb w ręce) albo null.
function towerInst(st, seat) { return st.players[seat].hand.find(i => i.orb) || null; }
// Uzupełnia pustą wieżę zaklęciem z talii tej samej szkoły (Adept).
function refillTower(st, seat) {
  const p = st.players[seat];
  if (towerInst(st, seat)) return;
  const idx = p.deck.findIndex(i => DB[i.cid].type === 'spell' && !DB[i.cid].hidden && DB[i.cid].school === p.school);
  if (idx < 0) return;
  const [inst] = p.deck.splice(idx, 1);
  inst.orb = true;
  if (p.hand.length < HAND_MAX) p.hand.push(inst); else p.gy.push(inst);
}
// Moc zaklęć: każdy Poszukiwacz kul rzucającego zwiększa liczby w zaklęciach o 1.
function spellPower(st, seat) {
  const all = allUnits(st).filter(u => u.owner === seat);
  return all.filter(u => DB[u.cid].fx === 'poszukiwacz').length
    + 4 * all.filter(u => DB[u.cid].fx === 'mocAniola').length
    + 2 * all.filter(u => DB[u.cid].fx === 'drzewoWiedzy').length;
}
// Zagłada (Kapłan): poziom rośnie przy każdym rzuceniu; k ciosów po k punktów obrażeń w losowe jednostki wroga.
// Gracz trafiony 10. Zagładą przegrywa grę.
const ZAGLADA_LOSE = 10;
function zaglada(st, seat, ev) {
  if (st.winner != null) return;
  const o = st.players[1 - seat];
  o.zaglada = (o.zaglada || 0) + 1;
  const k = o.zaglada;
  log(st, `Zagłada ${k}/${ZAGLADA_LOSE} na ${o.name}`);
  if (ev) ev.push({ k: 'zaglada', seat: 1 - seat, n: k, max: ZAGLADA_LOSE });
  if (k >= ZAGLADA_LOSE) {
    st.winner = seat;
    st.winReason = 'zaglada';
    st.phase = 'over';
    log(st, `${o.name} pochłania ${ZAGLADA_LOSE}. Zagłada – koniec gry`);
    return;
  }
  for (let i = 0; i < k; i++) {
    // Losowy cel: jednostka wroga albo jego mur (wieża) – mur jest jednym z możliwych celów.
    const foes = allUnits(st).filter(v => v.owner === 1 - seat && !isTower(v));
    const pick = Math.floor(rand(st) * (foes.length + 1));
    if (pick < foes.length) dealDamage(st, foes[pick].uid, k, {}, ev);
    else { o.wall -= k; if (ev) ev.push({ k: 'wall', seat: 1 - seat, n: k }); }
  }
}
// Rzuca zaklęcie cid w losowy cel (kilka prób; nieudany rzut nie zmienia stanu).
function castRandomSpell(st, seat, cid, ev) {
  const fx = DB[cid].fx;
  for (let attempt = 0; attempt < 4; attempt++) {
    const units = allUnits(st);
    const snap = structuredClone(st);
    const evLen = ev ? ev.length : 0;
    const pick = units.length ? units[Math.floor(rand(st) * units.length)] : null;
    const hand = st.players[seat].hand;
    const t = { uid: pick ? pick.uid : undefined, row: Math.floor(rand(st) * ROWS), x: 0, gy: 0, gys: [0], h: hand.length ? Math.floor(rand(st) * hand.length) : undefined, uids: units.slice(0, 2).map(u => u.uid) };
    try {
      if (ev) ev.push({ k: 'spell', cid, seat });
      runFx(st, seat, fx, { t, cid }, ev);
      log(st, `Losowe zaklęcie: ${DB[cid].name}`);
      return;
    } catch (e) { if (!(e instanceof GameError)) throw e; Object.assign(st, snap); if (ev) ev.length = evLen; }
  }
}
// Losowy cel dla zaklęcia w wieży (Energomanta). Próbujemy kilku celów; nieudany rzut nie zmienia stanu.
function castTowerRandom(st, seat, ev) {
  const inst = towerInst(st, seat);
  if (!inst) return;
  const fx = DB[inst.cid].fx;
  const units = allUnits(st);
  for (let attempt = 0; attempt < 4; attempt++) {
    const snap = structuredClone(st);
    const pick = units.length ? units[Math.floor(rand(st) * units.length)] : null;
    const t = { uid: pick ? pick.uid : undefined, row: Math.floor(rand(st) * ROWS), x: 0, gy: 0, gys: [0], uids: units.slice(0, 2).map(u => u.uid) };
    try { runFx(st, seat, fx, { t, cid: inst.cid }, ev); return; } catch (e) { Object.assign(st, snap); }
  }
}

function runFx(st, seat, fx, ctx, ev) {
  // Historia gry: efekt jednostki (np. położenia) zostaje zapisany, nawet jeśli nic nie zmienił.
  if (ev && ctx.uid != null && st.units[ctx.uid]) ev.push({ k: 'fx', seat, cid: st.units[ctx.uid].cid, fx, taktyk: !!ctx.taktyk });
  const p = st.players[seat];
  const o = st.players[1 - seat];
  const t = ctx.t || {};
  // Ukrycie: wroga ukryta jednostka nie może być wybranym celem efektu
  for (const id of [t.uid, ...(t.uids || [])]) { const v = id != null ? st.units[id] : null; if (v && v.ukryty && v.owner !== seat) fail('Ta jednostka jest ukryta'); }
  switch (fx) {
    case 'pirat': p.coins += 2; break;
    case 'coin': p.mana += 1 + spellPower(st, seat); break;
    case 'profesor': p.reload = true; break; // Przeładowanie aktywne do końca gry
    case 'drawBig': { // po jednej karcie o koszcie 6, 7 i 8 z talii (od wierzchu talii)
      for (const want of [6, 7, 8]) {
        const idx = [...p.deck.keys()].reverse().find(i => DB[p.deck[i].cid].cost === want);
        if (idx == null) break;
        const [inst] = p.deck.splice(idx, 1);
        if (p.hand.length >= HAND_MAX) p.gy.push(inst); else p.hand.push(inst);
        if (ev) ev.push({ k: 'draw', seat, iid: inst.iid });
      }
      break;
    }
    case 'armata': {
      const x = Math.max(0, t.x | 0);
      payCoins(p, x);
      const tg = enemyTarget(st, seat, t.uid);
      dealDamage(st, tg.uid, x, {}, ev);
      break;
    }
    case 'kapitan': {
      const x = Math.max(0, t.x | 0);
      payCoins(p, x);
      const u = st.units[ctx.uid];
      u.permA += x; u.permH += x;
      break;
    }
    case 'reveal3': { // Wkurzator: 2 karty z wierzchu talii wroga – jedna na wierzch, druga na spód (wybiera gracz)
      if (o.deck.length < 2) { if (o.deck.length && ev) ev.push({ k: 'reveal', seat, cards: [o.deck[o.deck.length - 1].cid] }); break; }
      if (st.pending) break;
      st.pending = { kind: 'peek', seat, cards: [o.deck[o.deck.length - 1].cid, o.deck[o.deck.length - 2].cid] };
      break;
    }
    case 'hpEot3': anyUnit(st, t.uid).permH += 2; break; // Polowy Chirurg: +2 zdrowia na stałe
    case 'hpEot4Friend': friendUnit(st, seat, t.uid).eotH += 4; break;
    case 'plus4atk': friendUnit(st, seat, t.uid).eotA += 3; break; // Czarownik Wojenny: +3 ataku do końca tury
    case 'bounceAny': bounceToHand(st, anyUnit(st, t.uid), ev); break;
    case 'bounceFriend': {
      if (t.uid == null) break;
      bounceToHand(st, friendUnit(st, seat, t.uid), ev);
      break;
    }
    case 'dmgUnit2': dealDamage(st, damageTarget(st, seat, t.uid).uid, 2 + spellPower(st, seat), {}, ev); break;
    case 'dmgUnit9': dealDamage(st, damageTarget(st, seat, t.uid).uid, 9 + spellPower(st, seat), {}, ev); break;
    case 'draw1': drawCards(st, seat, 1, ev); break;
    case 'draw2': drawCards(st, seat, 2 + spellPower(st, seat), ev); break;
    case 'mill2':
      for (let n = 0; n < 1; n++) { const c = o.deck.pop(); if (!c) break; o.gy.push(c); if (ev) ev.push({ k: 'mill', seat: 1 - seat, cid: c.cid, by: ctx && ctx.uid != null && st.units[ctx.uid] ? st.units[ctx.uid].cid : null }); } // Saper: 2 karty z wierzchu talii przeciwnika
      break;
    case 'discardOwn': {
      if (!p.hand.length) break;
      const i = t.h;
      if (!Number.isInteger(i) || !p.hand[i]) fail('Wybierz kartę z ręki do odrzucenia');
      const [c] = p.hand.splice(i, 1);
      discardInst(st, seat, c, ev);
      break;
    }
    case 'raise2': {
      const [inst] = takeFromGy(st, seat, [t.gy], c => c.cost <= 2, 1);
      summonAt(st, seat, inst, t.row, ev, true);
      break;
    }
    case 'raise6': case 'raise5': { // Nekromanta do 6, Powrót z Otchłani do 5
      const lim = fx === 'raise5' ? 5 : 6;
      const [inst] = takeFromGy(st, seat, [t.gy], c => c.cost <= lim, 1);
      summonAt(st, seat, inst, t.row, ev, true);
      break;
    }
    case 'raiseMany': {
      const picks = takeFromGy(st, seat, t.gys || [], c => c.cost <= 1, 5 + spellPower(st, seat));
      for (const inst of picks) summonAt(st, seat, inst, t.row, ev, false);
      break;
    }
    case 'push2': {
      const dir = seat === 0 ? 1 : -1;
      for (const uid of (t.uids || []).slice(0, 2)) {
        const u = enemyUnit(st, seat, uid);
        forceMove(st, u, u.row + dir);
      }
      break;
    }
    case 'destroyRanged': {
      const u = enemyUnit(st, seat, t.uid);
      if (!stats(st, u).ranged) fail('Wybierz jednostkę z atakiem z dystansu');
      u.dmg = 99999;
      break;
    }
    case 'shield': friendUnit(st, seat, t.uid).shield = true; break;
    case 'evolve': { // Ewoluuj: jednostka zamienia się w losową o koszcie o 1 większym
      const u = anyUnit(st, t.uid); // swoja albo wroga jednostka (mur odpada w anyUnit)
      const pick = randomUnitOfCost(st, DB[u.cid].cost + 1);
      if (!pick) fail('Brak jednostki o koszcie ' + (DB[u.cid].cost + 1));
      u.cid = pick.id;
      u.sick = true; // po ewolucji jak świeżo wystawiona: bez ruchu i ataku w tej turze
      break;
    }
    case 'moveFriend': { // Wodne Wrota: dowolna jednostka do rzędu z miejscem; rząd nie może mieszać stron (kontrola rzędów jak przy ruchu)
      const u = anyUnit(st, t.uid);
      const r = t.row;
      if (!Number.isInteger(r) || r < 0 || r >= ROWS) fail('Wybierz rząd');
      if (r === u.row) fail('Jednostka już stoi w tym rzędzie');
      if (!relocate(st, u, r)) fail('Ten rząd jest pełny albo zajęty przez drugą stronę');
      break;
    }
    case 'drawToOpp':
      while (p.hand.length < o.hand.length && p.hand.length < HAND_MAX && p.deck.length) drawCards(st, seat, 1, ev);
      break;
    case 'zywiol1': summonElemental(st, seat, 1, null, srcRow(st, ctx), ev); break;
    case 'hazard': { // Hazardzista: przyzywa losową jednostkę o koszcie równym kosztowi zaklęcia w wieży
      const inst = towerInst(st, seat);
      if (!inst) break;
      const pick = randomUnitOfCost(st, DB[inst.cid].cost);
      if (pick) summonAt(st, seat, { iid: st.nextIid++, cid: pick.id }, srcRow(st, ctx), ev, false);
      break;
    }
    case 'draw5cost': { // Kurier Karawany: karta za 5 z talii
      const idx = [...p.deck.keys()].reverse().find(i => DB[p.deck[i].cid].cost === 5);
      if (idx == null) break;
      const [inst] = p.deck.splice(idx, 1);
      if (p.hand.length >= HAND_MAX) p.gy.push(inst); else p.hand.push(inst);
      if (ev) ev.push({ k: 'draw', seat, iid: inst.iid });
      break;
    }
    case 'wirtuoz': { const me = st.units[ctx.uid]; const n = p.playedTurn || 0; if (me && n) { me.permA += 2 * n; me.permH += 2 * n; } break; }
    case 'adeptka': p.spellDisc = 2; break;
    case 'iluzja': { // kopia 1/1 losowej jednostki z talii (talia bez zmian)
      const us = p.deck.filter(i => DB[i.cid].type === 'unit');
      if (!us.length) break;
      const u = summonAt(st, seat, mkInst(st, us[Math.floor(rand(st) * us.length)].cid), srcRow(st, ctx), ev, false);
      if (u) { u.setA = 1; u.setH = 1; }
      break;
    }
    case 'klonista': {
      if (t.uid == null) break;
      const tg = friendUnit(st, seat, t.uid);
      const me = st.units[ctx.uid];
      if (isTower(tg) || tg.uid === ctx.uid || (me && tg.row !== me.row)) fail('Wybierz swoją jednostkę z tego rzędu');
      const u = summonAt(st, seat, mkInst(st, tg.cid), tg.row, ev, false);
      if (u) { u.setA = 1; u.setH = 1; }
      break;
    }
    case 'runmistrz': {
      if (!p.startOdd) break;
      if (!ELEMS.includes(t.el)) fail('Wybierz żywioł');
      p.fixedElem = t.el;
      log(st, `Runmistrz: losowe żywiołaki ${p.name} mają teraz żywioł: ${t.el}`);
      break;
    }
    case 'summonCheapest': { // Werbownik
      const us = p.deck.filter(i => DB[i.cid].type === 'unit');
      if (!us.length) break;
      const min = Math.min(...us.map(i => DB[i.cid].cost));
      const pool = us.filter(i => DB[i.cid].cost === min);
      const inst = pool[Math.floor(rand(st) * pool.length)];
      if (summonAt(st, seat, inst, srcRow(st, ctx), ev, false)) p.deck.splice(p.deck.indexOf(inst), 1);
      break;
    }
    case 'lowczy': { // losowe zwierzę z talii
      const pool = p.deck.filter(i => DB[i.cid].type === 'unit' && (DB[i.cid].tags || []).includes('Zwierzę'));
      if (!pool.length) break;
      const inst = pool[Math.floor(rand(st) * pool.length)];
      if (summonAt(st, seat, inst, srcRow(st, ctx), ev, false)) p.deck.splice(p.deck.indexOf(inst), 1);
      break;
    }
    case 'summonCopies': { // Zew Wichru
      const tg = friendUnit(st, seat, t.uid);
      if (isTower(tg) || DB[tg.cid].cost > 5) fail('Wybierz swoją jednostkę o koszcie nie większym niż 5');
      for (const inst of p.deck.filter(i => i.cid === tg.cid)) {
        if (!summonAt(st, seat, inst, tg.row, ev, false)) break;
        p.deck.splice(p.deck.indexOf(inst), 1);
      }
      break;
    }
    case 'shuffleCopies': { // Powielający Powiew
      const tg = anyUnit(st, t.uid);
      if (isTower(tg)) fail('Wybierz jednostkę');
      p.deck.push(mkInst(st, tg.cid), mkInst(st, tg.cid));
      shuffle(st, p.deck);
      log(st, `${p.name} wtasowuje 2 kopie: ${DB[tg.cid].name}`);
      break;
    }
    case 'treser': {
      if (t.uid == null) break;
      const tg = friendUnit(st, seat, t.uid);
      if (!(DB[tg.cid].tags || []).includes('Zwierzę') || DB[tg.cid].cost > 3) fail('Wybierz swoje zwierzę o koszcie nie większym niż 3');
      summonAt(st, seat, mkInst(st, tg.cid), tg.row, ev, false);
      break;
    }
    case 'zaklinaczBestii': {
      if (t.uid == null) break;
      const tg = friendUnit(st, seat, t.uid);
      if (!(DB[tg.cid].tags || []).includes('Zwierzę')) fail('Wybierz swoje zwierzę');
      tg.permA += 2; tg.ukryty = true;
      break;
    }
    case 'kanibal': { // Ogr Kanibal
      if (t.uid == null) break;
      const tg = friendUnit(st, seat, t.uid);
      if (isTower(tg) || tg.uid === ctx.uid) fail('Wybierz inną swoją jednostkę');
      tg.dmg = 99999;
      const me = st.units[ctx.uid];
      if (me) { me.permA += 2; me.permH += 1; }
      log(st, `Ogr Kanibal pochłania: ${DB[tg.cid].name}`);
      break;
    }
    case 'elemSpell': { // Wezwanie Ziemi/Powietrza/Wody/Ognia
      const d = DB[ctx.cid || ''] || null;
      const el = d ? d.elem : t.el, x = d ? d.elemX : 0;
      if (!summonElemental(st, seat, x, el, t.row, ev)) fail('Brak miejsca na żywiołaka');
      break;
    }
    case 'nieparzysty': if (p.startOdd) summonElemental(st, seat, 6, null, srcRow(st, ctx), ev); break;
    case 'panZywiolow': {
      if (t.uid == null) break;
      const tg = friendUnit(st, seat, t.uid);
      if (!(DB[tg.cid].tags || []).includes('Żywiołak')) fail('Wybierz swojego żywiołaka');
      elemArrive(st, seat, tg, DB[tg.cid].cost, ev);
      break;
    }
    case 'zaklinaczZyw': {
      if (!ELEMS.includes(t.el)) fail('Wybierz żywioł');
      summonElemental(st, seat, 2, t.el, srcRow(st, ctx), ev);
      p.nextElem = t.el;
      break;
    }
    case 'rosnacy': summonElemental(st, seat, Math.min(6, (ctx.inst && ctx.inst.lvl) || 1), null, srcRow(st, ctx), ev); break;
    case 'ekshumacja': {
      const i = t.gy;
      if (!Number.isInteger(i) || !p.gy[i]) fail('Wybierz kartę ze swojego cmentarza');
      const tg = damageTarget(st, seat, t.uid);
      const [inst] = p.gy.splice(i, 1);
      dealDamage(st, tg.uid, DB[inst.cid].cost + spellPower(st, seat), {}, ev);
      log(st, `Ekshumacja: usunięto ${DB[inst.cid].name}`);
      break;
    }
    case 'selekcja': {
      const n0 = p.deck.length;
      p.deck = p.deck.filter(i => DB[i.cid].cost > 3);
      log(st, `Wielki Selekcjoner usuwa z talii ${n0 - p.deck.length} kart`);
      break;
    }
    case 'rowAtk3': case 'rowBuff11': {
      if (!Number.isInteger(t.row) || !st.rows[t.row]) fail('Wybierz rząd');
      for (const id of st.rows[t.row].units) {
        const u = st.units[id];
        if (!u || isTower(u)) continue;
        if (fx === 'rowAtk3') u.eotA += 3 + spellPower(st, seat); else { u.permA += 1; u.permH += 1; }
      }
      break;
    }
    case 'mana1': p.mana += 1; break;
    case 'manaSlot': p.manaBonus = (p.manaBonus || 0) + 1; p.maxMana += 1; break;
    case 'hodowca': summonAt(st, seat, mkInst(st, 'c_szczur'), srcRow(st, ctx), ev, false); break;
    case 'dmg4Discard': { const tg = damageTarget(st, seat, t.uid); dealDamage(st, tg.uid, 4 + spellPower(st, seat), {}, ev); discardRandom(st, seat, 1, ev); break; }
    case 'dmg3Coins3': { const tg = damageTarget(st, seat, t.uid); dealDamage(st, tg.uid, 3 + spellPower(st, seat), {}, ev); p.coins = (p.coins || 0) + 3; break; }
    case 'discard2Random': discardRandom(st, seat, 2, ev); break;
    case 'swapDiscard': { // Złodziej Cieni
      if (!p.hand.length) break;
      const i = t.h;
      if (!Number.isInteger(i) || !p.hand[i] || p.hand[i].orb) fail('Wybierz kartę z ręki do odrzucenia');
      const [c] = p.hand.splice(i, 1);
      const cost = DB[c.cid].cost;
      discardInst(st, seat, c, ev);
      const pool = o.deck.filter(x => DB[x.cid].cost === cost);
      if (pool.length && p.hand.length < HAND_MAX) {
        const nu = mkInst(st, pool[Math.floor(rand(st) * pool.length)].cid);
        nu.costMod = 2;
        p.hand.push(nu);
        log(st, `Złodziej Cieni: ${p.name} dostaje kopię karty z talii przeciwnika (koszt −2)`);
      }
      break;
    }
    case 'mana9Discard': { // Przypływ Mocy
      p.mana = 9;
      for (const c of p.hand.filter(x => !x.orb)) { p.hand.splice(p.hand.indexOf(c), 1); discardInst(st, seat, c, ev); }
      break;
    }
    case 'swapHand': { // Wielka Wymiana
      const out = p.hand.filter(x => !x.orb);
      p.hand = p.hand.filter(x => x.orb);
      for (const c of out) { delete c.costMod; p.deck.push(c); }
      shuffle(st, p.deck);
      drawCards(st, seat, out.length, ev);
      p.coins = (p.coins || 0) + out.length;
      break;
    }
    case 'majtek': { // przyjazny pirat +1/+1 (opcjonalnie)
      if (t.uid == null) break;
      const u = friendUnit(st, seat, t.uid);
      if (!(DB[u.cid].tags || []).includes('Pirat')) fail('Wybierz przyjaznego pirata');
      u.permA += 1; u.permH += 1;
      break;
    }
    case 'przemytnik': { // 5+ monet: dobierz pirata z talii
      if ((p.coins || 0) < 5) break;
      const idx = [...p.deck.keys()].reverse().find(i => (DB[p.deck[i].cid].tags || []).includes('Pirat'));
      if (idx == null) break;
      const [inst] = p.deck.splice(idx, 1);
      if (p.hand.length >= HAND_MAX) p.gy.push(inst); else p.hand.push(inst);
      if (ev) ev.push({ k: 'draw', seat, iid: inst.iid });
      break;
    }
    case 'chaosSpells': { // Arcymag Chaosu: losowe zaklęcia w losowe cele
      const n = Math.min(30, (p.spellCosts || []).length);
      const pool = Object.values(DB).filter(c => c.type === 'spell' && CARD_OK(c));
      for (let k = 0; k < n && st.winner == null; k++) castRandomSpell(st, seat, pool[Math.floor(rand(st) * pool.length)].id, ev);
      break;
    }
    case 'raiseWeterans': { // Wódz Poległych: wszystkie swoje jednostki z Weteranem z cmentarza
      const picks = p.gy.filter(i => DB[i.cid].type === 'unit' && DB[i.cid].trig === 'death' && CARD_OK(DB[i.cid]));
      for (const inst of picks) {
        const k = p.gy.indexOf(inst);
        inst.fromGy = true;
        const u = summonAt(st, seat, inst, srcRow(st, ctx), ev, false);
        if (!u) break; // brak miejsca
        p.gy.splice(k, 1);
      }
      break;
    }
    case 'szczurzy': // Szczurzy Lord: przyzywa 4 szczury 1/1
      for (let i = 0; i < 4; i++) summonAt(st, seat, { iid: st.nextIid++, cid: 'c_szczur' }, srcRow(st, ctx), ev, false);
      break;
    case 'chimera': { const u = friendUnit(st, seat, t.uid); u.permA += 3; u.permH += 3; break; }
    case 'jaskolka': { // Jaskółka: jeśli masz w ręce anioła, dostaje +1/+1
      const u0 = ctx.uid != null ? st.units[ctx.uid] : null;
      if (u0 && p.hand.some(i => (DB[i.cid].tags || []).includes('Anioł'))) { u0.permA += 1; u0.permH += 1; }
      break;
    }
    case 'kaplan': if (p.hand.some(i => (DB[i.cid].tags || []).includes('Anioł'))) zaglada(st, seat, ev); break;
    case 'adept': refillTower(st, seat); break;
    case 'zwierciadlo': { // Zwierciadlany Strażnik: przyzywa kopię tej karty
      const u0 = ctx.uid != null ? st.units[ctx.uid] : null;
      if (u0) summonAt(st, seat, { iid: st.nextIid++, cid: u0.cid }, u0.row, ev, false);
      break;
    }
    case 'kameleon': { // Kameleon: wszystkie jednostki w jego rzędzie zmieniają się w losowe o koszcie +1
      const row = srcRow(st, ctx);
      if (row == null) break;
      for (const id of [...st.rows[row].units]) {
        const v = st.units[id];
        if (!v || isTower(v)) continue;
        if (ctx && v.uid === ctx.uid) continue; // Kameleon nie zmienia samego siebie
        const pick = randomUnitOfCost(st, DB[v.cid].cost + 1);
        if (pick) { v.cid = pick.id; v.sick = true; } // po ewolucji bez ruchu i ataku w tej turze
      }
      break;
    }
    case 'zywiol3': summonElemental(st, seat, 3, ELEM_BY_SCHOOL[p.school] || null, srcRow(st, ctx), ev); break;
    case 'summonRandom4': {
      // koszt 4 + moc zaklęć; gdy takiej jednostki brak, bierzemy najbliższy niższy koszt, który ma jednostki
      let pool = [];
      for (let cost = 4 + spellPower(st, seat); cost >= 1 && !pool.length; cost--) {
        pool = Object.values(DB).filter(c => c.type === 'unit' && c.cost === cost && CARD_OK(c));
      }
      if (!pool.length) break;
      const c = pool[Math.floor(rand(st) * pool.length)];
      summonAt(st, seat, { iid: st.nextIid++, cid: c.id }, t.row, ev, true);
      break;
    }
    case 'waterRow': case 'sztorm': {
      const r = t.row;
      if (!Number.isInteger(r) || !(r >= 1 && r <= 4)) fail('Efekt wody kładziemy na rzędzie wsparcia lub ataku');
      addWeather(st, r, 'water');
      break;
    }
    case 'floodAll': for (let r = 0; r < ROWS; r++) addWeather(st, r, 'water'); break;
    case 'wallHeal5': p.wall += 2 * (4 + spellPower(st, seat)); break; // Twardy Mur: +4 dwukrotnie
    case 'doubleDmg': anyUnit(st, t.uid).doubleDmg = true; break;
    case 'forceAttack': { // Żelazne Łańcuchy: wybrana jednostka atakuje obu sąsiadów w rzędzie
      const a = anyUnit(st, t.uid);
      const ids = st.rows[a.row].units;
      const i = ids.indexOf(a.uid);
      const nb = [ids[i - 1], ids[i + 1]].map(id => id != null ? st.units[id] : null).filter(v => v && !isTower(v));
      if (!nb.length) fail('Ta jednostka nie ma sąsiadów w rzędzie');
      const atk = stats(st, a).atk;
      if (ev) for (const v of nb) ev.push({ k: 'attack', from: a.uid, to: v.uid, ranged: false });
      for (const v of nb) dealDamage(st, v.uid, atk, {}, ev);
      break;
    }
    case 'wallDmgGY': { const dmg = p.gy.length; o.wall -= dmg; if (ev) ev.push({ k: 'wall', seat: 1 - seat, n: dmg }); break; }
    case 'dmgRow2': {
      const r = t.row;
      if (!Number.isInteger(r) || r < 0 || r >= ROWS) fail('Wybierz rząd');
      for (const uid of [...st.rows[r].units]) dealDamage(st, uid, 2 + spellPower(st, seat), {}, ev);
      break;
    }
    case 'fireRow': {
      const r = t.row;
      if (!Number.isInteger(r) || !(r >= 1 && r <= 4)) fail('Ogień kładziemy na rzędzie wsparcia lub ataku');
      addWeather(st, r, 'fire');
      break;
    }
    case 'sacrifice': {
      const u = friendUnit(st, seat, t.uid);
      u.dmg = 99999;
      drawCards(st, seat, 2 + spellPower(st, seat), ev);
      break;
    }
    case 'atk4': anyUnit(st, t.uid).permA += 3 + spellPower(st, seat); break; // Berserkerski Żar
    case 'zrywEot': { const u = friendUnit(st, seat, t.uid); const k = 3 + spellPower(st, seat); u.eotA += k; u.eotH += k; u.doomEot = true; break; } // Ognisty Zryw
    case 'weteranEcho': { // Echo Weterana
      const u = friendUnit(st, seat, t.uid);
      const d = eff(u);
      if (d.trig !== 'death') fail('Wybierz swoją jednostkę z Weteranem');
      weteranFx(st, seat, d.fx, u.row, ev, u.cid);
      break;
    }
    case 'dmgAll7': for (const u of allUnits(st)) dealDamage(st, u.uid, 7 + spellPower(st, seat), {}, ev); break;
    case 'extraMove': friendUnit(st, seat, t.uid).moveAllow += 1; break;
    case 'zablokuj': enemyUnit(st, seat, t.uid).silenced = true; break;
    case 'zaglada': { // Czarodziej Zagłady: rzuca zagładę raz za każdy unikatowy koszt wcześniej zagranego zaklęcia
      const n = new Set(p.spellCosts || []).size;
      for (let i = 0; i < n; i++) zaglada(st, seat, ev);
      break;
    }
    case 'clearWeather': st.weather = st.weather.map(() => []); drawCards(st, seat, 1, ev); break; // Rozpędzenie Burzy: + dobierz kartę
    case 'retreatRow': shiftRow(st, seat, t.row, seat === 0 ? -1 : 1); break;
    case 'advanceRow': shiftRow(st, seat, t.row, seat === 0 ? 1 : -1); break;
    case 'summonDeck3': {
      const picks = [];
      for (const inst of [...p.deck].reverse()) { // od wierzchu talii (koniec tablicy)
        if (picks.length >= 3) break;
        if (DB[inst.cid].type === 'unit' && DB[inst.cid].cost <= 2 + spellPower(st, seat)) picks.push(inst);
      }
      p.deck = p.deck.filter(x => !picks.includes(x));
      for (const inst of picks) summonAt(st, seat, inst, t.row, ev, false);
      break;
    }
    case 'pullEnemy': {
      const u = enemyUnit(st, seat, t.uid);
      const caster = st.units[ctx.uid];
      const dir = Math.sign(caster.row - u.row);
      if (dir) forceMove(st, u, u.row + dir);
      break;
    }
    case 'monetaZiom': p.mana += 1; break;
    case 'kupiecZaklec': { // losowe zaklęcie (bez ukrytych) do ręki
      const pool = Object.values(DB).filter(c => c.type === 'spell' && CARD_OK(c));
      if (pool.length) p.hand.push(mkInst(st, pool[Math.floor(rand(st) * pool.length)].id));
      break;
    }
    case 'kopista': { // kopiuje atak i zdrowie wybranej przyjaznej jednostki
      if (p.deck.some(i => DB[i.cid].cost === 3)) break; // działa tylko, gdy w talii nie ma karty za 3
      if (t.uid == null) break;
      const me = st.units[ctx.uid];
      const tg = friendUnit(st, seat, t.uid);
      const ts = stats(st, tg), ms = stats(st, me);
      me.permA += ts.atk - ms.atk;
      me.permH += ts.hp - ms.hp;
      break;
    }
    case 'traper': { const a = mkInst(st, 'b_pulapka'), b = mkInst(st, 'b_pulapka'); p.deck.push(a, b); shuffle(st, p.deck); if (ev) ev.push({ k: 'shuffle', seat, n: 2, uid: ctx.uid }); break; }
    case 'nasiennik': { const a = mkInst(st, 'b_nasienie'), b = mkInst(st, 'b_nasienie'); p.deck.push(a, b); shuffle(st, p.deck); if (ev) ev.push({ k: 'shuffle', seat, n: 2, uid: ctx.uid }); break; }
    case 'ognikWiatru': drawCards(st, seat, 2, ev); drawCards(st, 1 - seat, 2, ev); break;
    case 'ogrodnik': { // losowe z 3 Drzew (dobór karty / mana / wzmocnienie)
      const T = ['t_drzewo_karta', 't_drzewo_mana', 't_drzewo_wzmoc'];
      summonAt(st, seat, mkInst(st, T[Math.floor(rand(st) * T.length)]), srcRow(st, ctx), ev, false);
      break;
    }
    case 'nasienie': { // zasadzone nasienie staje się losowym drzewem
      const u = ctx.uid != null ? st.units[ctx.uid] : null;
      if (u) { const T = ['t_drzewo_karta', 't_drzewo_mana', 't_drzewo_wzmoc']; u.cid = T[Math.floor(rand(st) * T.length)]; }
      break;
    }
    case 'szaman': { // przemienia wybrane Drzewo w Enta
      if (t.uid == null) break;
      const tg = friendUnit(st, seat, t.uid);
      if (!(DB[tg.cid].tags || []).includes('Drzewo')) fail('Wybierz Drzewo');
      tg.cid = 'b_ent';
      break;
    }
    case 'ludzWskrz': { // wskrzeszenie za 4 lub mniej; efekt położenia wskrzeszonej jednostki się nie aktywuje
      if (t.gy == null) break;
      const row = st.units[ctx.uid].row;
      const [inst] = takeFromGy(st, seat, [t.gy], c => c.cost <= 4, 1);
      const before = new Set(st.rows[row].units);
      summonAt(st, seat, inst, row, ev, true);
      const nu = st.rows[row].units.map(id => st.units[id]).find(x => x && !before.has(x.uid));
      const def2 = DB[inst.cid];
      if (nu && def2.trig === 'play' && def2.fx) {
        try { runFx(st, seat, def2.fx, { t: {}, uid: nu.uid }, ev); }
        catch (e) { if (!(e instanceof GameError)) throw e; log(st, `Efekt położenia ${def2.name} nie został aktywowany (wymaga celu)`); }
      }
      break;
    }
    case 'archaniol': { // skrzeszenie przy wystawieniu (opcjonalne); rząd = rząd Archanioła
      if (t.gy == null) break;
      const row = t.row != null ? t.row : st.units[ctx.uid].row;
      const [inst] = takeFromGy(st, seat, [t.gy], c => c.cost <= 5, 1);
      summonAt(st, seat, inst, row, ev, true);
      break;
    }
    case 'wskres': {
      const picks = takeFromGy(st, seat, t.gys || [], c => c.cost <= 1, 2);
      for (const inst of picks) summonAt(st, seat, inst, t.row, ev, false);
      break;
    }
    case 'karma': break;
    case null: case undefined: case 'none': break;
    default: break; // efekty pasywne są liczone w stats()
  }
}

function shiftRow(st, seat, r, dir) {
  if (!Number.isInteger(r) || r < 0 || r >= ROWS) fail('Wybierz rząd');
  for (const uid of [...st.rows[r].units]) {
    const u = st.units[uid];
    if (u) relocate(st, u, u.row + dir);
  }
}

function move(st, seat, uid, to, ev) {
  if (st.phase !== 'play' || st.active !== seat) fail('Teraz nie jest Twoja tura');
  if (st.pending) fail('Czekamy na decyzję przeciwnika');
  const u = ownUnit(st, seat, uid);
  if (DB[u.cid].nieRusza) fail('Ta jednostka nie może się ruszać');
  if (u.sick) fail('Ta jednostka może się ruszyć dopiero w następnej turze (świeżo wystawiona lub po ewolucji)');
  const s = stats(st, u);
  if (!Number.isInteger(to) || to < 0 || to >= ROWS || to === u.row) fail('Zły rząd');
  const d = Math.abs(to - u.row);
  if (!s.moveAny && d !== 1) fail('Można ruszyć tylko o 1 rząd');
  if (u.moves >= 1 + u.moveAllow) fail('Ta jednostka już się ruszyła w tej turze');
  const target = st.rows[to];
  if (target.units.length >= ROW_CAP) fail('Ten rząd jest pełny');
  // Zajęty rząd (są w nim wrogie jednostki) nie może zostać wejściem wroga. Wieże się nie liczą.
  // Wróg blokuje rząd, ale mur wroga na skrajnym rzędzie nie: wejście na ostatni rząd kończy grę.
  if (target.units.some(id => st.units[id].owner !== seat && !isTower(st.units[id]))) fail('Rząd jest zajęty przez wrogie jednostki');
  // nieograniczony ruch nie może przeskakiwać zajętych rzędów
  for (let r = Math.min(u.row, to) + 1; r < Math.max(u.row, to); r++) {
    if (st.rows[r].units.length) fail('Nie można ominąć zajętego rzędu');
  }
  const from = u.row;
  removeFromRow(st, u);
  target.units.push(u.uid);
  u.row = to;
  u.moves++;
  u.movedDist += d;
  if (ev) ev.push({ k: 'move', uid: u.uid, from, to, seat });
  if (DB[u.cid].fx === 'skoczek') st.players[seat].coins += 1;
}

function attack(st, seat, uid, target, ev) {
  if (st.phase !== 'play' || st.active !== seat) fail('Teraz nie jest Twoja tura');
  if (st.pending) fail('Czekamy na decyzję przeciwnika');
  const a = ownUnit(st, seat, uid);
  checkAct(a);
  const sa = stats(st, a);
  if (sa.atk <= 0) fail('Jednostka z 0 atakiem nie może atakować');
  if (target === 'wall') {
    const wallOwner = 1 - seat;
    if (a.row !== wallEdgeRow(wallOwner)) fail('Mur można zaatakować tylko z jego rzędu przy murze');
    st.players[wallOwner].wall -= sa.atk;
    const tower = st.rows[wallEdgeRow(wallOwner)].units.map(id => st.units[id]).find(x => x && isTower(x));
    if (ev) { ev.push({ k: 'attack', from: a.uid, to: tower ? tower.uid : null, ranged: sa.ranged }); ev.push({ k: 'wall', seat: wallOwner, n: sa.atk }); }
    log(st, `${DB[a.cid].name} uderza w mur (${sa.atk})`);
    a.used = true;
    return;
  }
  const t = st.units[target];
  if (!t || t.owner === seat) fail('Cel musi być wrogiem');
  if (t.ukryty) fail('Ta jednostka jest ukryta – nie można jej zaatakować');
  if (Math.abs(a.row - t.row) > sa.range) fail('Cel poza zasięgiem');
  a.ukryty = false;
  if (ev) ev.push({ k: 'attack', from: a.uid, to: t.uid, ranged: sa.ranged });
  // Walka jest jednoczesna (jak w Hearthstone): kontratak przychodzi nawet wtedy, gdy cel ginie od ciosu.
  const alive = stats(st, t).cur > 0; // cel żył na początku wymiany
  const dealt = dealDamage(st, t.uid, sa.atk, { ranged: sa.ranged }, ev);
  if (sa.lifesteal && dealt > 0) a.dmg = Math.max(0, a.dmg - dealt); // kradzież życia
  if (stats(st, t).cur <= 0 && DB[a.cid].fx === 'pozeracz') { a.permA += 2; a.permH += 2; }
  if (stats(st, t).cur <= 0 && eff(a).fx === 'killCoins3') st.players[a.owner].coins = (st.players[a.owner].coins || 0) + 3;
  log(st, `${DB[a.cid].name} atakuje ${DB[t.cid].name} (${sa.atk})`);
  const st2 = stats(st, t);
  const reach = Math.abs(a.row - t.row) <= st2.range;
  // Strzelec z bliska (sąsiedni rząd) walczy jak wręcz – dostaje kontratak. Z dalszej odległości – nie.
  const close = Math.abs(a.row - t.row) <= 1;
  // Kontratak: melee dostaje odpowiedź, dystansowy – tylko przy Kontrataku strzeleckim.
  if (alive && reach && (!sa.ranged || close || st2.kontratak)) {
    if (ev) ev.push({ k: 'attack', from: t.uid, to: a.uid, ranged: st2.ranged, counter: true });
    dealDamage(st, a.uid, st2.atk, { ranged: st2.ranged }, ev);
    if (stats(st, a).cur <= 0 && DB[t.cid].fx === 'pozeracz') { t.permA += 2; t.permH += 2; }
    if (stats(st, a).cur <= 0 && eff(t).fx === 'killCoins3') st.players[t.owner].coins = (st.players[t.owner].coins || 0) + 3;
  }
  // Tancerz Ostrzy: drugi cios w tej samej turze
  if (DB[a.cid].fx === 'tancerz' && !a.drugiCios) a.drugiCios = true; else a.used = true;
}

// Atak grupowy: obrońca wybiera kolejność, a punkty obrażeń idą w tej kolejności z przelewem nadmiaru.
// Atak grupowy: kilku atakujących uderza w jeden cel. Punkty punktów obrażeń atakujących sumują się w cel.
// Cel kontratakuje swoim atakiem: punkty obrażeń idą na atakujących w kolejności wybranej przez
// obrońcę (przeciwnika), nadmiar przechodzi na kolejnych. Gdy kolejność nie zmienia wyniku,
// okno wyboru jest pomijane.
function group(st, seat, uids, targetUid, ev) {
  if (st.phase !== 'play' || st.active !== seat) fail('Teraz nie jest Twoja tura');
  if (st.pending) fail('Czekamy na decyzję przeciwnika');
  if (!Array.isArray(uids) || uids.length < 2) fail('Atak grupowy: zaznacz co najmniej 2 jednostki');
  if (new Set(uids).size !== uids.length) fail('Ta sama jednostka dwa razy');
  const t = st.units[targetUid];
  if (!t || t.owner === seat) fail('Atak grupowy: wybierz wrogą jednostkę');
  if (t.ukryty) fail('Ta jednostka jest ukryta – nie można jej zaatakować');
  const attackers = uids.map(id => ownUnit(st, seat, id));
  for (const a of attackers) {
    checkAct(a);
    if (stats(st, a).atk <= 0) fail('Jednostka z 0 atakiem nie może atakować');
    if (Math.abs(a.row - t.row) > stats(st, a).range) fail('Jedna z jednostek jest poza zasięgiem');
  }
  for (const a of attackers) { a.used = true; a.ukryty = false; }
  const ids = attackers.map(a => a.uid);
  if (ev) for (const a of attackers) ev.push({ k: 'attack', from: a.uid, to: t.uid, ranged: stats(st, a).ranged });
  // kontratak dostają tylko atakujący wręcz; dystansowi nie dostają kontrataku i nie ustawia się ich
  // Z bliska (sąsiedni rząd) strzelec też bierze kontratak i ustawia się w kolejności; z dystansu – tylko dokłada do sumy.
  const isClose = (a) => Math.abs(a.row - t.row) <= 1;
  const melee = attackers.filter(a => !stats(st, a).ranged || isClose(a)).map(a => a.uid);
  const ranged = attackers.filter(a => stats(st, a).ranged && !isClose(a)).map(a => a.uid);
  const total = attackers.reduce((sum, a) => sum + stats(st, a).atk, 0);
  const counter = stats(st, t).atk;
  const outcomes = new Set(permutations(melee).map(p => JSON.stringify(simulateCounter(st, p, counter))));
  log(st, `Atak grupowy (${ids.length}) na ${DB[t.cid].name}: ${total} ${RULES.obrazenia(total)}`);
  if (outcomes.size <= 1) {
    resolveGroup(st, melee, t.uid, ev, ids);
  } else {
    st.pending = { kind: 'order', seat: 1 - seat, target: t.uid, row: t.row, dmg: counter, total, defenders: melee, info: ranged, attackers: ids, attackerSeat: seat };
  }
}

function permutations(arr) {
  if (arr.length <= 1) return [arr.slice()];
  const out = [];
  arr.forEach((x, i) => {
    const rest = arr.slice(0, i).concat(arr.slice(i + 1));
    for (const p of permutations(rest)) out.push([x, ...p]);
  });
  return out;
}

// Ile punktów obrażeń dostanie każdy atakujący przy danej kolejności kontrataku (bez zmian stanu).
function simulateCounter(st, order, pool) {
  let rem = pool;
  const res = {};
  for (const id of order) {
    const u = st.units[id];
    const hp = u ? Math.max(0, stats(st, u).cur) : 0;
    const take = Math.min(rem, hp);
    res[id] = take;
    rem -= take;
  }
  return res;
}

function order(st, seat, list, ev) {
  if (!st.pending || st.pending.kind !== 'order' || st.pending.seat !== seat) fail('Nie czekamy teraz na kolejność');
  const want = st.pending.defenders;
  if (!Array.isArray(list) || list.length !== want.length || !want.every(id => list.includes(id))) {
    fail('Kolejność musi zawierać wszystkie broniące się jednostki');
  }
  resolveGroup(st, list, st.pending.target, ev, st.pending.attackers);
}

function resolveGroup(st, order, targetUid, ev, allIds) {
  const t = st.units[targetUid];
  const pool = t ? stats(st, t).atk : 0;                 // kontratak celu (liczony przed punktami punktów obrażeń)
  const everyone = allIds || order;
  const hits = everyone.map(id => ({ id, n: st.units[id] ? stats(st, st.units[id]).atk : 0, ranged: st.units[id] ? stats(st, st.units[id]).ranged : false }));
  st.pending = null;
  // kontratak: punkty obrażeń celu idą na atakujących w kolejności, nadmiar przechodzi dalej
  let rem = pool;
  for (const id of order) {
    if (rem <= 0) break;
    const u = st.units[id];
    if (!u) continue;
    if (u.shield) { u.shield = false; if (ev) ev.push({ k: 'shield', uid: id }); continue; }
    const hp = stats(st, u).cur;
    const take = Math.min(rem, Math.max(0, hp));
    if (take > 0) { u.dmg += take; if (ev) ev.push({ k: 'dmg', uid: id, n: take }); }
    rem -= take;
  }
  // atak grupy na cel: suma atków wszystkich atakujących (równocześnie z kontratakiem)
  if (t) for (const h of hits) if (h.n > 0) dealDamage(st, t.uid, h.n, { ranged: h.ranged }, ev);
}

function ability(st, seat, uid, t, ev) {
  if (st.phase !== 'play' || st.active !== seat) fail('Teraz nie jest Twoja tura');
  if (st.pending) fail('Czekamy na decyzję przeciwnika');
  const u = ownUnit(st, seat, uid);
  checkAct(u);
  const c = eff(u);
  if (!c.act) fail('Ta jednostka nie ma aktywnej zdolności');
  const p = st.players[seat];
  switch (c.fx) {
    case 'kamikaze': case 'czart': {
      const rows = c.fx === 'kamikaze' ? [u.row, frontRow(seat, u.row)] : [frontRow(seat, u.row)];
      for (const r of rows) {
        if (r == null) continue;
        // Rozbijacz Szyków: 2 (Przeładowanie 4); Kamikaze: 3 (Przeładowanie 6).
        const dmg = c.fx === 'czart' ? (p.reload ? 4 : 2) : (p.reload ? 6 : 3);
        for (const id of [...st.rows[r].units]) dealDamage(st, id, dmg, {}, ev);
      }
      break;
    }
    case 'pullEnemy': runFx(st, seat, 'pullEnemy', { t, uid }, ev); break;
    case 'monetaZiom': p.mana += 1; break;
    case 'plus4atk': runFx(st, seat, 'plus4atk', { t }, ev); break;
    case 'hpEot4Friend': runFx(st, seat, 'hpEot4Friend', { t }, ev); break;
    case 'archaniol': runFx(st, seat, 'archaniol', { t }, ev); break;
    case 'wskres': runFx(st, seat, 'wskres', { t }, ev); break;
    case 'druidPioruna': { const tg = damageTarget(st, seat, t.uid); dealDamage(st, tg.uid, 3, {}, ev); break; }
    default: fail('Nieobsługiwana zdolność');
  }
  u.used = true;
  log(st, `${p.name} używa zdolności: ${c.name}`);
}

function gyRevive(st, seat, idx, row, ev) {
  if (st.phase !== 'play' || st.active !== seat) fail('Teraz nie jest Twoja tura');
  if (st.pending) fail('Czekamy na decyzję przeciwnika');
  const p = st.players[seat];
  if (!Number.isInteger(idx) || idx < 0) fail('Nie ma takiej karty na cmentarzu');
  const inst = p.gy[idx];
  const def = inst ? DB[inst.cid] : null;
  if (!def || def.fx !== 'karma') fail('Tylko Karmę można wskrzesić z cmentarza');
  payMana(p, 2);
  p.gy = p.gy.filter(x => x !== inst);
  inst.fromGy = true;
  summonAt(st, seat, inst, row, ev, true);
  log(st, `${p.name} wskrzesza Karmę za 2 punkty many`);
}

const POWER_COSTS = [4, 7];
function powerCost(p) { return POWER_COSTS[p.powerStage] ?? null; }
function power(st, seat) {
  if (st.phase !== 'play' || st.active !== seat) fail('Teraz nie jest Twoja tura');
  if (st.pending) fail('Czekamy na decyzję przeciwnika');
  const p = st.players[seat];
  const cost = powerCost(p);
  if (cost == null) fail('Moc muru już wykorzystana');
  payMana(p, cost);
  p.wall += 10;
  p.powerStage += 1;
  log(st, `${p.name} wzmacnia mur o 10 (${cost} ${RULES.manyPunkty(cost)})`);
}

function surrender(st, seat) {
  st.winner = 1 - seat;
  st.winReason = 'surrender';
  st.phase = 'over';
  log(st, `${st.players[seat].name} poddaje się`);
}

// Zwraca {ok, state, events} albo {ok:false, error}. Stan wejściowy nie jest zmieniany.
function applyAction(state, seat, action, ev0) {
  if (state.phase === 'over') return { ok: false, error: 'Gra już się skończyła' };
  const st = structuredClone(state);
  const ev = ev0 || [];
  const owners0 = state.rows.map(r => r.owner);
  try {
    if (!action || typeof action !== 'object') fail('Zła akcja');
    switch (action.type) {
      case 'mull': mulligan(st, seat, action.replace); break;
      case 'keep': keep(st, seat, ev); break;
      case 'play': play(st, seat, action, ev); break;
      case 'move': move(st, seat, action.uid, action.row, ev); break;
      case 'attack': attack(st, seat, action.uid, action.target, ev); break;
      case 'group': group(st, seat, action.uids, action.target, ev); break;
      case 'pickTarget': pickTarget(st, seat, action.uid, ev); break;
      case 'peek': peekPick(st, seat, action.pick, ev); break;
      case 'order':
        if (!st.pending || st.pending.seat !== seat) fail('Nie czekamy teraz na Twoją kolejność');
        order(st, seat, action.order, ev);
        break;
      case 'ability': ability(st, seat, action.uid, action.t || {}, ev); break;
      case 'gyRevive': gyRevive(st, seat, action.gy, action.row, ev); break;
      case 'end':
        if (st.phase !== 'play' || st.active !== seat) fail('Teraz nie jest Twoja tura');
        if (st.pending) fail('Czekamy na decyzję przeciwnika');
        endTurn(st, seat, ev);
        break;
      case 'surrender': surrender(st, seat); break;
      case 'power': power(st, seat); break;
      default: fail('Nieznana akcja');
    }
  } catch (e) {
    if (e instanceof GameError) return { ok: false, error: e.message };
    throw e;
  }
  removeDead(st, ev);
  refreshRowOwners(st);
  st.rows.forEach((row, r) => {
    if (row.owner !== owners0[r] && row.owner !== homeOwner(r)) {
      ev.push({ k: 'capture', row: r, seat: row.owner });
      log(st, `${st.players[row.owner].name} przejmuje rząd ${r + 1}`);
    }
  });
  processDeathQueue(st);
  retreatTchorz(st, 0);
  retreatTchorz(st, 1);
  removeDead(st, ev); // cofnięty Tchórz mógł trafić w rząd z ujemnymi statystykami
  checkWin(st);
  return { ok: true, state: st, events: ev };
}

// Widok dla jednego gracza: ukryte ręka i talia przeciwnika.
function view(st, seat) {
  const me = st.players[seat], op = st.players[1 - seat];
  const unitView = (uid) => {
    const u = st.units[uid];
    const s = stats(st, u);
    const c = DB[u.cid];
    return {
      uid: u.uid, cid: u.cid, owner: u.owner, row: u.row,
      atk: s.atk, hp: s.hp, cur: s.cur, range: s.range, ranged: s.ranged, ukryty: !!u.ukryty,
      moveAny: s.moveAny, multi: s.multi, sick: u.sick, used: u.used,
      moves: u.moves, moveAllow: u.moveAllow, shield: u.shield, doubleDmg: u.doubleDmg,
      act: !!c.act && !u.silenced, tower: !!c.tower, wodnik: !!c.wodnik, silenced: !!u.silenced,
    };
  };
  return {
    you: seat,
    phase: st.phase,
    active: st.active,
    turnNo: st.turnNo,
    winner: st.winner,
    winReason: st.winReason || null,
    zaglada: { me: me.zaglada || 0, opp: op.zaglada || 0, max: ZAGLADA_LOSE },
    pending: st.pending ? {
      kind: st.pending.kind, row: st.pending.row, dmg: st.pending.dmg,
      defenders: st.pending.defenders, target: st.pending.target, info: st.pending.info || [], total: st.pending.total, mine: st.pending.seat === seat,
      cands: st.pending.cands || [], el: st.pending.el || null,
      cards: st.pending.kind === 'peek' && st.pending.seat === seat ? st.pending.cards : [], // podgląd tylko dla wybierającego
    } : null,
    rows: st.rows.map(r => ({ owner: r.owner, units: r.units.map(unitView) })),
    weather: st.weather.map(w => w.slice()),
    me: {
      name: me.name,
      hand: me.hand.map(i => ({ iid: i.iid, cid: i.cid, orb: !!i.orb, cost: costOf(st, seat, i.cid, i), lvl: i.lvl })),
      deck: me.deck.length, gy: me.gy.map(i => i.cid), gyRev: me.gy.map(i => i.revives || 0),
      mana: me.mana, coins: me.coins, maxMana: me.maxMana, wall: me.wall, startOdd: !!me.startOdd,
      mullLeft: me.mullLeft, keep: me.keep, orb: me.orb, powerCost: powerCost(me), sp: spellPower(st, seat),
    },
    opp: {
      name: op.name, hand: op.hand.length, deck: op.deck.length, gy: op.gy.map(i => i.cid), gyRev: op.gy.map(i => i.revives || 0),
      mana: op.mana, coins: op.coins, maxMana: op.maxMana, wall: op.wall, keep: op.keep, orb: op.orb, sp: spellPower(st, 1 - seat),
      // Zaklęcie w wieży magi przeciwnika jest jawne (dopóki nie zostanie zagrane).
      tower: (op.hand.find(i => i.orb) || {}).cid || null,
    },
    log: st.log.slice(-60),
  };
}

module.exports = { newMatch, applyAction, view, stats, costOf, DB, GameError, WALL_HP };
