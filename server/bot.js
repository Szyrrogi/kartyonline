// Bot (przeciwnik komputerowy): losowa talia i wybór ruchów. Używa tylko publicznych akcji silnika,
// więc nie może oszukiwać – każdą akcję sprawdza applyAction tak samo jak gracz.
'use strict';
const CARDS = require('../shared/cards.json');
const RULES = require('../shared/rules');
const { applyAction, stats, DB } = require('./engine');
const POWER_COSTS = [4, 7];

const POOL = CARDS.filter(c => !c.hidden && !c.tower);

function shuffleArr(arr, rnd) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

// Losowa, poprawna talia (frakcja + szkoła wybrane losowo, limity kopii zachowane).
function randomDeck(rnd = Math.random) {
  const factions = Object.keys(RULES.FACTIONS);
  const schools = Object.keys(RULES.SCHOOLS);
  const faction = factions[Math.floor(rnd() * factions.length)];
  const school = schools[Math.floor(rnd() * schools.length)];
  const units = POOL.filter(c => c.type === 'unit' && (c.faction === 'neutral' || c.faction === faction));
  const spells = POOL.filter(c => c.type === 'spell' && c.school === school);
  const pool = shuffleArr([...units, ...spells], rnd);
  const counts = {};
  const cards = [];
  for (const c of pool) {
    if (cards.length >= RULES.DECK_SIZE) break;
    const lim = RULES.limitOf(c);
    const take = Math.min(lim, RULES.DECK_SIZE - cards.length);
    for (let i = 0; i < take && (counts[c.id] || 0) < lim; i++) {
      cards.push(c.id);
      counts[c.id] = (counts[c.id] || 0) + 1;
    }
  }
  // zabezpieczenie: dopełnij, gdyby pula była zbyt mała
  while (cards.length < RULES.DECK_SIZE) cards.push('n_imp');
  return { name: 'Talia bota', faction, school, cards: cards.slice(0, RULES.DECK_SIZE), orb: null };
}

// Najlepsze cele dla zaklęć / jednostek z celem. Zwraca listę kandydatów akcji.
function playCandidates(st, seat) {
  const out = [];
  const me = st.players[seat];
  const enemies = Object.values(st.units).filter(u => u.owner !== seat && !DB[u.cid].tower && !u.ukryty);
  const mine = Object.values(st.units).filter(u => u.owner === seat && !DB[u.cid].tower);
  const ownRows = [0, 1, 2, 3, 4, 5].filter(r => st.rows[r].owner === seat && st.rows[r].units.length < RULES.ROW_CAP);
  // najbardziej wysunięte rzędy najpierw
  const frontFirst = seat === 0 ? ownRows.sort((a, b) => b - a) : ownRows.sort((a, b) => a - b);
  const bestEnemy = (pred) => enemies.filter(pred).sort((a, b) => stats(st, b).atk - stats(st, a).atk)[0];
  const bestMine = () => mine.sort((a, b) => stats(st, b).atk - stats(st, a).atk)[0];

  me.hand.forEach((inst, h) => {
    const c = DB[inst.cid];
    const cost = c.cost;
    if (cost > me.mana) return;
    if (c.type === 'unit') {
      const rows = frontFirst.length ? frontFirst : [];
      for (const row of rows.slice(0, 2)) {
        const base = { type: 'play', h, row, t: {} };
        if (c.fx === 'dmgUnit2') {
          const t = bestEnemy(u => stats(st, u).cur <= 2) || bestEnemy(() => true);
          if (t) out.push({ ...base, t: { uid: t.uid }, score: 20 + cost });
        } else if (c.fx === 'armata' || c.fx === 'kapitan' || c.fx === 'hpEot3' || c.fx === 'bounceAny' || c.fx === 'bounceFriend' || c.fx === 'discardOwn' || c.fx === 'raise2' || c.fx === 'raise6' || c.fx === 'raise5' || c.fx === 'push2' || c.fx === 'destroyRanged') {
          continue; // wymagają wyborów, których bot nie robi
        } else {
          out.push({ ...base, score: 10 + cost * 2 + (c.trig === 'play' ? 1 : 0) });
        }
      }
    } else {
      const add = (t, score) => out.push({ type: 'play', h, t, score });
      switch (c.fx) {
        case 'dmgUnit2': { const t = bestEnemy(u => stats(st, u).cur <= 2) || bestEnemy(() => true); if (t) add({ uid: t.uid }, 25); break; }
        case 'dmg4Discard': case 'dmg3Coins3': { const t = bestEnemy(u => stats(st, u).cur <= 3) || bestEnemy(() => true); if (t) add({ uid: t.uid }, 16); break; }
        case 'dmgUnit9': { const t = bestEnemy(u => stats(st, u).cur <= 9) || null; if (t) add({ uid: t.uid }, 18); break; }
        case 'atk4': case 'shield': case 'evolve': case 'extraMove': case 'doubleDmg': {
          const t = bestMine(); if (t) add({ uid: t.uid }, 12); break;
        }
        case 'forceAttack': { // wroga jednostka z co najmniej jednym wrogim sąsiadem
          const t = enemies.find(u => { const ids = st.rows[u.row].units; const i = ids.indexOf(u.uid); return [ids[i - 1], ids[i + 1]].some(id => id != null && st.units[id] && st.units[id].owner !== seat && !DB[st.units[id].cid].tower); });
          if (t) add({ uid: t.uid }, 8);
          break;
        }
        case 'dmgRow2': case 'fireRow': case 'waterRow': {
          const rows = [0, 1, 2, 3, 4, 5].filter(r => st.rows[r].units.some(id => st.units[id].owner !== seat));
          if (rows.length) add({ row: rows[0] }, 8);
          break;
        }
        case 'dmgAll7': {
          const enemyDeaths = enemies.filter(u => stats(st, u).cur <= 7).length;
          const mineDeaths = mine.filter(u => stats(st, u).cur <= 7).length;
          if (enemyDeaths >= 2 && enemyDeaths > mineDeaths) add({}, 22);
          break;
        }
        case 'draw1': case 'draw2': case 'drawToOpp': case 'wallHeal5': case 'floodAll': case 'clearWeather': case 'mill2': case 'coin': case 'pirat':
          add({}, c.fx === 'wallHeal5' ? 9 : 6);
          break;
        case 'summonRandom4': case 'summonDeck3': if (ownRows.length) add({ row: ownRows[0] }, 7); break;
        default: break;
      }
    }
  });
  return out;
}

function abilityCandidates(st, seat) {
  const out = [];
  const enemies = Object.values(st.units).filter(u => u.owner !== seat && !DB[u.cid].tower && !u.ukryty);
  for (const u of Object.values(st.units)) {
    if (u.owner !== seat || !DB[u.cid].act || u.sick || u.used) continue;
    const fx = DB[u.cid].fx;
    if (fx === 'monetaZiom') out.push({ type: 'ability', uid: u.uid, t: {}, score: 3 });
    if (fx === 'czart') {
      const fr = u.row + (seat === 0 ? 1 : -1);
      const n = enemies.filter(e => e.row === fr).length;
      if (n >= 2) out.push({ type: 'ability', uid: u.uid, t: {}, score: 20 + n });
    }
    if (fx === 'kamikaze') {
      const rows = [u.row, u.row + (seat === 0 ? 1 : -1)];
      const n = enemies.filter(e => rows.includes(e.row) && stats(st, e).cur <= 3).length;
      const own = Object.values(st.units).filter(x => x.owner === seat && rows.includes(x.row) && stats(st, x).cur <= 3).length;
      if (n >= 2 && n > own) out.push({ type: 'ability', uid: u.uid, t: {}, score: 18 + n });
    }
    if (fx === 'plus4atk') {
      const best = Object.values(st.units).filter(x => x.owner === seat).sort((a, b) => stats(st, b).atk - stats(st, a).atk)[0];
      if (best) out.push({ type: 'ability', uid: u.uid, t: { uid: best.uid }, score: 8 });
    }
  }
  return out;
}

function attackCandidates(st, seat) {
  const out = [];
  const edge = seat === 0 ? 5 : 0; // rząd przy murze przeciwnika
  for (const u of Object.values(st.units)) {
    if (u.owner !== seat || DB[u.cid].tower || u.sick || u.used) continue;
    const su = stats(st, u);
    for (const t of Object.values(st.units)) {
      if (t.owner === seat) continue;
      if (Math.abs(u.row - t.row) > su.range) continue;
      const st2 = stats(st, t);
      if (DB[t.cid].tower) { out.push({ type: 'attack', uid: u.uid, target: t.uid, score: 90 + su.atk }); continue; } // mur: priorytet
      const kill = st2.cur <= su.atk;
      out.push({ type: 'attack', uid: u.uid, target: t.uid, score: (kill ? 60 : 30) + st2.atk - st2.cur * 0.5 });
    }
    if (u.row === edge) out.push({ type: 'attack', uid: u.uid, target: 'wall', score: 25 + su.atk });
  }
  return out;
}

function moveCandidates(st, seat) {
  const out = [];
  for (const u of Object.values(st.units)) {
    if (u.owner !== seat || DB[u.cid].tower || u.sick || u.moves >= 1 + u.moveAllow) continue;
    const s = stats(st, u);
    for (let r = 0; r < RULES.ROWS; r++) {
      if (r === u.row) continue;
      const d = Math.abs(r - u.row);
      if (!s.moveAny && d !== 1) continue;
      const toward = seat === 0 ? r > u.row : r < u.row;
      out.push({ type: 'move', uid: u.uid, row: r, score: 2 + (toward ? 3 : 0) + (st.rows[r].owner !== seat ? 2 : 0) });
    }
  }
  return out;
}

// Wybór jednej akcji. level: 'easy' (czasem losowo) | 'hard' (zawsze najlepsza).
function pickAction(st, seat, level, rnd = Math.random) {
  if (st.phase === 'mulligan') return { type: 'keep' };
  if (st.pending && st.pending.kind === 'death' && st.pending.seat === seat) {
    const enemies = Object.values(st.units).filter(u => u.owner !== seat && !DB[u.cid].tower && !u.ukryty);
    const pool = enemies.length ? enemies : Object.values(st.units).filter(u => !DB[u.cid].tower);
    const score = (u) => (stats(st, u).cur <= st.pending.dmg ? 100 : 0) + stats(st, u).atk;
    pool.sort((x, y) => score(y) - score(x));
    if (!pool.length) return null; // brak celów: nie ma czym odpowiedzieć (nie przerywamy obsługi gry)
    return { type: 'pickTarget', uid: pool[0].uid };
  }
  if (st.pending && st.pending.kind === 'elem' && st.pending.seat === seat) {
    const pool = st.pending.cands.map(uid => st.units[uid]).filter(Boolean);
    pool.sort((x, y) => stats(st, y).atk - stats(st, x).atk);
    if (!pool.length) return null;
    return { type: 'pickTarget', uid: pool[0].uid };
  }
  if (st.pending && st.pending.kind === 'sacrifice' && st.pending.seat === seat) {
    // poświęć najsłabszą jednostkę
    const pool = st.pending.cands.map(uid => st.units[uid]).filter(Boolean);
    pool.sort((x, y) => (stats(st, x).atk + stats(st, x).cur) - (stats(st, y).atk + stats(st, y).cur));
    return { type: 'pickTarget', uid: pool[0].uid };
  }
  if (st.pending && st.pending.kind === 'peek' && st.pending.seat === seat) {
    // na wierzch zostaw tańszą (słabszą) kartę przeciwnika
    const [a, b] = st.pending.cards;
    return { type: 'peek', pick: DB[a].cost <= DB[b].cost ? 0 : 1 };
  }
  if (st.pending && st.pending.kind === 'order' && st.pending.seat === seat) {
    const sorted = [...st.pending.defenders].sort((a, b) => stats(st, st.units[b]).cur - stats(st, st.units[a]).cur);
    return { type: 'order', order: sorted };
  }
  if (st.active !== seat || st.pending) return null;
  const cands = [
    ...attackCandidates(st, seat),
    ...moveCandidates(st, seat),
    ...playCandidates(st, seat),
    ...abilityCandidates(st, seat),
  ];
  const pc = POWER_COSTS[st.players[seat].powerStage];
  if (pc != null && st.players[seat].mana >= pc) cands.push({ type: 'power', score: 4 });
  // Każdą legalną akcję sprawdzamy na kopii stanu (applyAction klonuje) i oceniamy wynikową pozycję.
  // Akcja jest warta wykonania, tylko jeśli poprawia pozycję; w przeciwnym razie bot kończy turę.
  const base = evaluate(st, seat);
  const good = [];
  for (const c of cands) {
    const { score, ...action } = c;
    const r = applyAction(st, seat, action);
    if (!r.ok) continue;
    const gain = evaluate(r.state, seat) - base;
    if (gain > 0.01 || r.state.winner === seat) good.push({ action, gain, tie: score || 0 });
  }
  if (!good.length) return { type: 'end' };
  good.sort((a, b) => (b.gain + b.tie * 0.001) - (a.gain + a.tie * 0.001));
  if (level === 'easy' && rnd() < 0.35) {
    return good[Math.floor(rnd() * good.length)].action;
  }
  return good[0].action;
}

// Ocena pozycji z punktu widzenia `seat`: jednostki (HP + atak), mur, karty w ręce.
function evaluate(st, seat) {
  if (st.winner === seat) return 100000;
  if (st.winner != null) return -100000;
  let v = 0;
  for (const u of Object.values(st.units)) {
    if (DB[u.cid].tower) continue;
    const s = stats(st, u);
    // postęp w stronę muru wroga: gracz 0 idzie do rzędu 5, gracz 1 do rzędu 0
    const toGoal = u.owner === 0 ? RULES.ROWS - 1 - u.row : u.row; // rzędów do muru wroga
    const adv = (RULES.ROWS - 1) - toGoal;
    // jednostka tuż przy murze wroga może wygrać następnym ruchem
    const threat = toGoal === 1 ? 6 : 0;
    const val = Math.max(0, s.cur) + s.atk * 1.6 + (s.range > 1 ? 1 : 0) + adv * 0.3 + threat;
    v += u.owner === seat ? val : -val;
  }
  const me = st.players[seat], op = st.players[1 - seat];
  // mur liczy się tylko do zera: dalsze trafianie w zniszczony mur nic nie daje
  v += (Math.max(0, me.wall) - Math.max(0, op.wall)) * 1.5;
  v += (me.hand.length - op.hand.length) * 1.5;
  return v;
}

module.exports = { randomDeck, pickAction, evaluate };
