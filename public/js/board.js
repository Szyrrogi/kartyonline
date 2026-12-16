// Plansza gry: rzędy na łące, ręka, przeciąganie kart i jednostek, podgląd karty, emotki, animacje.
(function () {
  'use strict';
  const $ = (s) => document.querySelector(s);

  const EMOTES = [
    { key: 'hello', icon: '👋', label: 'Witaj' },
    { key: 'gg', icon: '🤝', label: 'Dobra gra' },
    { key: 'wp', icon: '👏', label: 'Brawo' },
    { key: 'laugh', icon: '😂', label: 'Ha!' },
    { key: 'threat', icon: '😤', label: 'Groźba' },
    { key: 'oops', icon: '😱', label: 'Ups!' },
    { key: 'thanks', icon: '🙏', label: 'Dzięki' },
    { key: 'sorry', icon: '😅', label: 'Sorki' },
  ];

  let C = null;            // kontekst z app.js
  let V = null;            // ostatni widok od serwera
  let seat = 0;
  let oppBot = false;
  let sel = null;          // wybrana własna jednostka: {uid, group:Set}
  let groupMode = false;   // tryb ataku grupowego: klik na swoje jednostki dodaje je do grupy
  let build = null;        // budowanie akcji (karta / zdolność / wskrzeszenie)
  let orderPick = null;    // kolejność obrony przy ataku grupowym
  let orderOpen = false;
  let mullBusy = false;     // czeka na odpowiedź serwera po wymianie karty
  let hits = new Set();
  let turnNo = -1;
  let turnStartedAt = 0;
  let clock = null;
  let overShown = false;
  let bannerTimer = null;
  let newUids = new Set();
  let lastNodes = new Map();
  let lastRows = new Map();
  let rowEls = {};
  let muted = localStorage.getItem('kartyonline.mute') === '1';
  let audio = null;
  let drag = null;         // przeciąganie: {info, x0, y0, moved, node, ghost}
  let suppressClick = false;
  let previewEl = null;

  const E = (...a) => C.el(...a);
  const me = () => V.me;
  const myTurn = () => !!V && V.phase === 'play' && V.active === seat && !V.pending;
  const unitById = (uid) => {
    for (const r of V.rows) for (const u of r.units) if (u.uid === uid) return u;
    return null;
  };
  const rowOf = (r) => V.rows[r];
  const cardDef = (cid) => C.DB[cid];
  const edgeRowOfWall = (wallOwner) => (wallOwner === 0 ? 0 : 5);
  const ROW_ORDER = () => (seat === 0 ? [5, 4, 3, 2, 1, 0] : [0, 1, 2, 3, 4, 5]);
  const TURN_MS = 75000;

  // ---------- dźwięk (syntetyczny) ----------
  function sfx(kind) {
    if (muted) return;
    try {
      if (!audio) audio = new (window.AudioContext || window.webkitAudioContext)();
      const t0 = audio.currentTime;
      const tone = (f1, f2, dur, type = 'sine', vol = 0.15) => {
        const o = audio.createOscillator(), g = audio.createGain();
        o.type = type;
        o.frequency.setValueAtTime(f1, t0);
        o.frequency.exponentialRampToValueAtTime(Math.max(20, f2), t0 + dur);
        g.gain.setValueAtTime(vol, t0);
        g.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
        o.connect(g).connect(audio.destination);
        o.start(t0); o.stop(t0 + dur + 0.02);
      };
      if (kind === 'play') tone(440, 660, 0.18, 'triangle');
      else if (kind === 'hit') tone(300, 90, 0.22, 'sawtooth', 0.12);
      else if (kind === 'die') tone(420, 60, 0.5, 'square', 0.08);
      else if (kind === 'turn') { tone(520, 780, 0.25, 'sine', 0.12); setTimeout(() => tone(780, 1040, 0.25, 'sine', 0.1), 120); }
      else if (kind === 'wall') tone(160, 50, 0.45, 'sawtooth', 0.16);
      else if (kind === 'emote') tone(900, 1200, 0.12, 'sine', 0.08);
      else if (kind === 'shot') tone(900, 300, 0.12, 'triangle', 0.08);
    } catch (e) { /* brak dźwięku */ }
  }

  // ---------- definicje celów kart ----------
  function fxSteps(fx, cost, mana, isUnit) {
    const xMax = Math.max(0, mana);   // X płacone monetami potyczki (mana to 2. argument)
    switch (fx) {
      // Bez monet okno wyboru się nie pojawia (efekt przepada).
      case 'armata': return xMax > 0 ? [{ type: 'x', max: xMax, label: 'Armata: ile monet wydać?', preview: (v) => `Zadasz ${v} ${C.R.obrazenia(v)} wybranemu wrogowi` }, { type: 'unit', side: 'enemy', dmg: true }] : [];
      case 'kapitan': return xMax > 0 ? [{ type: 'x', max: xMax, label: 'Kapitan Piratów: ile monet wydać?', preview: (v) => `Kapitan dostanie +${v}/+${v}` }] : [];
      case 'dmgUnit2': case 'dmgUnit9': case 'dmg4Discard': case 'dmg3Coins3':
        return [{ type: 'unit', side: 'any', dmg: true }];
      case 'hpEot3': case 'bounceAny': case 'atk4': case 'doubleDmg':
        return [{ type: 'unit', side: 'any' }];
      case 'evolve': return [{ type: 'unit', side: 'any' }];
      case 'weteranEcho': return [{ type: 'unit', side: 'friend', weteran: true }];
      case 'summonCopies': return [{ type: 'unit', side: 'friend', maxCost: 5 }];
      case 'klonista': return isUnit ? [{ type: 'unit', side: 'friend', sameRow: true, optional: true }] : [];
      case 'runmistrz': return isUnit && V && V.me && V.me.startOdd ? [{ type: 'choice', key: 'el', label: 'Runmistrz: żywioł na resztę gry', options: [['woda', '💧 Woda'], ['ogien', '🔥 Ogień'], ['ziemia', '🪨 Ziemia'], ['powietrze', '🌪 Powietrze']] }] : [];
      case 'shuffleCopies': return [{ type: 'unit', side: 'any' }];
      case 'treser': return isUnit ? [{ type: 'unit', side: 'friend', tag: 'Zwierzę', maxCost: 3, optional: true }] : [];
      case 'zaklinaczBestii': return isUnit ? [{ type: 'unit', side: 'friend', tag: 'Zwierzę', optional: true }] : [];
      case 'kanibal': return isUnit ? [{ type: 'unit', side: 'friend', optional: true }] : [];
      case 'panZywiolow': return isUnit ? [{ type: 'unit', side: 'friend', tag: 'Żywiołak', optional: true }] : [];
      case 'elemSpell': return [{ type: 'row', own: true }];
      case 'zaklinaczZyw': return [{ type: 'choice', key: 'el', label: 'Zaklinacz Żywiołów: wybierz żywioł', options: [['woda', '💧 Woda'], ['ogien', '🔥 Ogień'], ['ziemia', '🪨 Ziemia'], ['powietrze', '🌪 Powietrze']] }];
      case 'ekshumacja': return [{ type: 'gy', max: 1, any: true }, { type: 'unit', side: 'any', dmg: true }];
      case 'rowAtk3': case 'rowBuff11': return [{ type: 'row' }];
      case 'shield': case 'extraMove': case 'sacrifice': case 'hpEot4Friend': case 'plus4atk': case 'chimera': case 'zrywEot':
        return [{ type: 'unit', side: 'friend' }];
      case 'bounceFriend': return [{ type: 'unit', side: 'friend', optional: true }];
      case 'moveFriend': return [{ type: 'unit', side: 'any' }, { type: 'row', moveTo: true }];
      case 'destroyRanged': return [{ type: 'unit', side: 'enemy', ranged: true }];
      case 'push2': return [{ type: 'unit', side: 'enemy', multi: 2, optional: true }];
      case 'discardOwn': return [{ type: 'hand', optional: true }];
      case 'swapDiscard': return isUnit ? [{ type: 'hand', optional: true }] : [];
      case 'majtek': return isUnit ? [{ type: 'unit', side: 'friend', tag: 'Pirat', optional: true }] : [];
      case 'raise2': return [{ type: 'gy', max: 1, cost: 2 }];
      case 'raise6': return isUnit ? [{ type: 'gy', max: 1, cost: 6 }] : [{ type: 'row', own: true }, { type: 'gy', max: 1, cost: 6 }];
      case 'raise5': return [{ type: 'row', own: true }, { type: 'gy', max: 1, cost: 5 }];
      case 'archaniol': return isUnit ? [{ type: 'gy', max: 1, cost: 5, optional: true }] : [];
      case 'kopista': return isUnit ? [{ type: 'unit', side: 'friend', optional: true }] : [];
      case 'szaman': return isUnit ? [{ type: 'unit', side: 'friend' }] : [];
      case 'ludzWskrz': return isUnit ? [{ type: 'gy', max: 1, cost: 4, optional: true }] : [];
      case 'raiseMany': return [{ type: 'row', own: true }, { type: 'gy', max: 5, multi: 5, cost: 1 }];
      case 'summonRandom4': case 'summonDeck3': return [{ type: 'row', own: true }];
      case 'waterRow': case 'fireRow': case 'sztorm': return [{ type: 'row', min: 1, max: 4 }];
      case 'zablokuj': return [{ type: 'unit', side: 'enemy' }];
      case 'forceAttack': return [{ type: 'unit', side: 'any' }];
      case 'dmgRow2': case 'retreatRow': case 'advanceRow': return [{ type: 'row' }];
      default: return [];
    }
  }
  function abilitySteps(fx) {
    switch (fx) {
      case 'pullEnemy': return [{ type: 'unit', side: 'enemy' }];
      case 'plus4atk': case 'hpEot4Friend': case 'chimera': return [{ type: 'unit', side: 'friend' }];
      case 'wskres': return [{ type: 'gy', max: 2, multi: 2, cost: 1 }, { type: 'row', own: true }];
      case 'druidPioruna': return [{ type: 'unit', side: 'any' }];
      default: return [];
    }
  }

  // ---------- kandydaci ----------
  function rowCandidate(step, r) {
    if (step.type !== 'row') return false;
    if (step.own) return rowOf(r).owner === seat && rowOf(r).units.length < 6;
    if (step.moveTo) { // Wodne Wrota: rząd z miejscem, bez jednostek drugiej strony
      const mv = build && build.t.uid != null ? unitById(build.t.uid) : null;
      if (!mv || r === mv.row) return false;
      const units = rowOf(r).units;
      return units.length < 6 && !units.some(x => x.owner !== mv.owner);
    }
    if (step.min != null) return r >= step.min && r <= step.max;
    return true;
  }
  function unitCandidate(step, u) {
    if (step.type !== 'unit') return false;
    // Mur: można go zranić kartą zadającą punkty obrażeń (tylko wrogi); nie jest celem innych efektów.
    if (u.tower && (!step.dmg || u.owner === seat)) return false;
    if (step.side === 'enemy' && u.owner === seat) return false;
    if (step.side === 'friend' && u.owner !== seat) return false;
    if (step.ranged && !u.ranged) return false;
    if (step.tag && !((C.DB[u.cid] && C.DB[u.cid].tags) || []).includes(step.tag)) return false;
    if (step.sameRow && build && build.row != null && u.row !== build.row) return false;
    if (step.maxCost != null && (!C.DB[u.cid] || C.DB[u.cid].cost > step.maxCost)) return false;
    if (step.weteran && (u.silenced || !C.DB[u.cid] || C.DB[u.cid].trig !== 'death')) return false;
    if (u.ukryty && u.owner !== seat) return false; // Ukrycie: wroga ukryta jednostka nie jest celem
    if (build && build.t.uids && build.t.uids.includes(u.uid)) return false;
    return true;
  }
  function gyCandidates(step) {
    return me().gy
      .map((cid, idx) => ({ cid, idx }))
      .filter(x => (step.any || C.DB[x.cid].type === 'unit') && (step.cost == null || C.DB[x.cid].cost <= step.cost))
      .filter(x => !(step.slot === 'gy2' && x.idx === build.t.gy)); // drugi wybór (Taktyk) bez karty z pierwszego
  }
  function handCandidates() {
    const out = [];
    me().hand.forEach((c, j) => {
      if (build && j === build.h) return;
      out.push({ card: c, engineIdx: build && j > build.h ? j - 1 : j, j });
    });
    return out;
  }
  function canMoveTo(u, r) {
    if (!u || u.sick || u.tower || r === u.row) return false;
    const d = Math.abs(r - u.row);
    if (!u.moveAny && d !== 1) return false;
    if (u.moves >= 1 + u.moveAllow) return false;
    if (rowOf(r).units.length >= 6) return false;
    if (rowOf(r).units.some(x => x.owner !== seat && !x.tower)) return false; // zajęty przez wroga
    return true;
  }
  function canAttackUnit(u, t) {
    if (!u || u.sick || u.used || t.owner === seat || t.ukryty) return false;
    return Math.abs(u.row - t.row) <= u.range;
  }

  // ---------- akcje ----------
  function send(a) { C.send(a); }
  function sendBuild() {
    const a = build;
    build = null;
    if (!a) return;
    if (a.kind === 'play') send({ type: 'play', h: a.h, row: a.isUnit ? a.row : undefined, pos: a.isUnit ? a.pos : undefined, t: a.t });
    else if (a.kind === 'ability') send({ type: 'ability', uid: a.uid, t: a.t });
    else if (a.kind === 'gyRevive') send({ type: 'gyRevive', gy: a.gy, row: a.t.row });
    sel = null;
  }
  function cur() { return build && build.steps[build.i]; }
  function completeStep() { build.i++; nextStep(); }
  function cancelBuild(msg) {
    build = null;
    if (msg) C.toast(msg);
    render();
  }
  function nextStep() {
    if (!build) return render();
    if (build.i >= build.steps.length) { sendBuild(); return render(); }
    const s = cur();
    if (s.type === 'x') askNumber(s);
    else if (s.type === 'choice') askChoice(s);
    else if (s.type === 'gy') {
      if (!gyCandidates(s).length) {
        if (s.multi || s.optional) return completeStep();
        if (build.isUnit) { C.toast('Brak kart na cmentarzu – efekt położenia przepada'); return completeStep(); }
        C.toast('Brak kart na cmentarzu do wyboru'); build = null; return render();
      }
      openGyPicker(s);
    } else if (s.type === 'unit' && !V.rows.some(r => r.units.some(u => unitCandidate(s, u)))) {
      // Brak celu na planszy: jednostka i tak wchodzi (efekt przepada); zaklęcia bez celu nie zagrywamy.
      if (s.optional) return completeStep();
      if (build.isUnit) { C.toast('Brak celu – efekt położenia przepada'); return completeStep(); }
      return cancelBuild('Brak celu dla tej karty');
    } else if (s.type === 'hand') {
      if (!handCandidates().length) return completeStep();
      openHandPicker(s);
    }
    render();
  }
  // Wybór liczby X (monety): żetony 0..max, podgląd efektu, potwierdzenie przyciskiem.
  function askNumber(s) {
    let v = s.max;
    const chips = E('div', { class: 'coin-chips' });
    const prev = E('div', { class: 'coin-preview' });
    const ok = E('button', { class: 'primary coin-ok' });
    const draw = () => {
      chips.querySelectorAll('.coin-chip').forEach((n) => n.classList.toggle('on', Number(n.dataset.v) === v));
      prev.textContent = s.preview ? s.preview(v) : `X = ${v}`;
      ok.textContent = v > 0 ? `Wydaj ${v} 🪙` : 'Nie wydawaj';
    };
    for (let i = 0; i <= s.max; i++) chips.append(E('button', { class: 'coin-chip', 'data-v': i, text: String(i), onclick: () => { v = i; draw(); } }));
    ok.onclick = () => { build.t.x = v; C.closeModal(); completeStep(); };
    C.openModal(E('div', { class: 'coin-ask' },
      E('h3', { text: s.label || 'Ile monet wydać?' }),
      E('div', { class: 'coin-have', text: `Masz ${s.max} 🪙` }),
      chips, prev,
      E('div', { class: 'row' }, ok, E('button', { text: 'Anuluj', onclick: () => { C.closeModal(); cancelBuild(); } }))));
    draw();
  }
  function askChoice(s) {
    C.openModal(E('div', { class: 'coin-ask' },
      E('h3', { text: s.label || 'Wybierz' }),
      E('div', { class: 'coin-chips' }, ...s.options.map(([v, label]) => E('button', { class: 'coin-chip choice-chip', text: label, onclick: () => { build.t[s.key] = v; C.closeModal(); completeStep(); } }))),
      E('div', { class: 'row' }, E('button', { text: 'Anuluj', onclick: () => { C.closeModal(); cancelBuild(); } }))));
  }
  function openGyPicker(s) {
    const picks = build.t.gys || [];
    const list = E('div', { class: 'list' });
    const draw = () => {
      list.innerHTML = '';
      for (const x of gyCandidates(s)) {
        const picked = s.multi ? picks.includes(x.idx) : false;
        list.append(gyCard(x.cid, x.idx, seat, { small: true, sel: picked, onclick: () => {
          if (s.multi) {
            const i = picks.indexOf(x.idx);
            if (i >= 0) picks.splice(i, 1);
            else if (picks.length < s.max) picks.push(x.idx);
            draw();
          } else {
            build.t[s.slot || 'gy'] = x.idx;
            C.closeModal();
            completeStep();
          }
        } }));
      }
    };
    draw();
    C.openModal(E('div', {},
      E('h3', { text: s.label || (s.multi ? `Wybierz karty z cmentarza (max ${s.max})` : 'Wybierz kartę z cmentarza') }),
      list,
      s.multi ? E('div', { class: 'row' }, E('button', { class: 'primary', text: `Gotowe (${picks.length})`, onclick: () => {
        build.t.gys = picks.slice();
        C.closeModal();
        completeStep();
      } })) : null,
      E('div', { class: 'row' }, E('button', { text: 'Anuluj', onclick: () => { C.closeModal(); cancelBuild(); } }))));
  }
  function openHandPicker(s) {
    const list = E('div', { class: 'list' });
    for (const x of handCandidates()) {
      list.append(C.cardEl(x.card.cid, { small: true, onclick: () => {
        build.t.h = x.engineIdx;
        C.closeModal();
        completeStep();
      } }));
    }
    C.openModal(E('div', {},
      E('h3', { text: 'Którą kartę z ręki odrzucić?' }), list,
      E('div', { class: 'row' },
        s.optional ? E('button', { text: 'Pomiń', onclick: () => { C.closeModal(); completeStep(); } }) : null,
        E('button', { text: 'Anuluj', onclick: () => { C.closeModal(); cancelBuild(); } }))));
  }

  // Miejsce w rzędzie z kliknięcia: przed jednostką, w której lewej połowie kliknięto; inaczej na końcu (undefined).
  function posAt(r, e) {
    if (!e) return undefined;
    const row = rowOf(r);
    for (const n of document.querySelectorAll('.row-line[data-row="' + r + '"] .row-slots .bu[data-uid]')) {
      const b = n.getBoundingClientRect();
      if (e.clientX < b.left + b.width / 2) { const i = row.units.findIndex(u => u.uid === Number(n.dataset.uid)); return i >= 0 ? i : undefined; } // row.units to obiekty jednostek
    }
    return undefined;
  }

  function commitRow(r, pos) {
    const s = cur();
    if (!s || s.type !== 'row' || !rowCandidate(s, r)) return false;
    build.t.row = r;
    if (build.isUnit && s.own) {
      build.row = r; build.pos = pos; // tylko krok wystawienia; kolejne kroki rzędu (np. sztorm) to cel efektu
      // Taktyk w tym rzędzie: efekt położenia działa dwa razy, więc pojedynczy wybór z cmentarza robimy drugi raz.
      const ahead = (x) => x + (seat === 0 ? 1 : -1);
      const taktyk = V.rows.some(row => row.units.some(u => u.owner === seat && cardDef(u.cid).fx === 'taktyk' && (u.row === r || ahead(u.row) === r)));
      if (taktyk && !build.taktykDone) {
        build.taktykDone = true;
        for (let k = build.i + 1; k < build.steps.length; k++) {
          const st2 = build.steps[k];
          if (st2.type === 'gy' && !st2.multi && !st2.slot) { build.steps.splice(k + 1, 0, { ...st2, slot: 'gy2', optional: true, label: 'Taktyk: wybierz drugą kartę do wskrzeszenia' }); break; }
        }
      }
    }
    completeStep();
    return true;
  }
  function commitUnit(u) {
    const s = cur();
    if (!s || s.type !== 'unit' || !unitCandidate(s, u)) return false;
    if (s.multi) {
      build.t.uids = build.t.uids || [];
      if (build.t.uids.length < s.multi) build.t.uids.push(u.uid);
      if (build.t.uids.length >= s.multi) completeStep(); else render();
      return true;
    }
    build.t.uid = u.uid;
    completeStep();
    return true;
  }
  function startPlay(card, j) {
    if (!myTurn()) { C.toast('Teraz nie jest Twoja tura'); return false; }
    const def = cardDef(card.cid);
    if (me().mana < card.cost) { C.toast('Za mało many'); return false; }
    sel = null;
    const isUnit = def.type === 'unit';
    build = { kind: 'play', h: j, cid: card.cid, isUnit, row: null, t: {}, steps: [], i: 0 };
    if (isUnit) build.steps.push({ type: 'row', own: true });
    // Jednostka wybiera cel tylko dla efektu Położenia; moc specjalna (np. Czarodziej) używa celu później.
    if (!isUnit || def.trig === 'play') build.steps.push(...fxSteps(def.fx, card.cost, me().coins, isUnit));
    nextStep();
    return true;
  }
  function startAbility(u) {
    sel = null;
    build = { kind: 'ability', uid: u.uid, t: {}, steps: abilitySteps(cardDef(u.cid).fx), i: 0 };
    nextStep();
  }
  function startGyRevive(idx) {
    if (!myTurn()) return C.toast('Teraz nie jest Twoja tura');
    if (me().mana < 2) return C.toast('Pokutująca Dusza kosztuje 2 punkty many');
    build = { kind: 'gyRevive', gy: idx, t: {}, steps: [{ type: 'row', own: true }], i: 0 };
    C.closeModal();
    render();
  }

  // Zaznaczanie: każdy klik na swoją jednostkę dodaje ją do zaznaczenia albo usuwa.
  function toggleSel(uid) {
    if (!sel) { sel = { uid, group: new Set() }; return; }
    if (sel.uid === uid) {
      const rest = [...sel.group];
      if (!rest.length) { sel = null; return; }
      sel = { uid: rest[0], group: new Set(rest.slice(1)) };
      return;
    }
    if (sel.group.has(uid)) sel.group.delete(uid); else sel.group.add(uid);
  }
  // Można kliknąć jednostkę jako cel wyboru z oczekującej decyzji (Weteran albo żywioł).
  function pickable(u) {
    if (!V.pending || !V.pending.mine) return false;
    if (V.pending.kind === 'death') return true;
    return (V.pending.kind === 'elem' || V.pending.kind === 'sacrifice') && (V.pending.cands || []).includes(u.uid);
  }
  function handleUnitClick(u, ev) {
    // Wystawianie jednostki: kliknięcie w kartę w rzędzie to wybór miejsca przed/za nią.
    if (build && cur() && cur().type === 'row' && rowCandidate(cur(), u.row)) { handleRowClick(u.row, ev); return; }
    if (V.pending && (V.pending.kind === 'death' || V.pending.kind === 'elem' || V.pending.kind === 'sacrifice')) {
      if (pickable(u)) send({ type: 'pickTarget', uid: u.uid });
      return;
    }
    if (build) { if (!commitUnit(u)) cancelBuild('Ten cel nie pasuje do tej karty'); return; }
    if (!myTurn()) return;
    if (u.owner === seat) {
      toggleSel(u.uid);
      return render();
    }
    if (sel) {
      const att = unitById(sel.uid);
      const group = [sel.uid, ...sel.group].filter(id => unitById(id));
      if (group.length >= 2) {
        sel = null;
        send({ type: 'group', uids: group, target: u.uid });
        return render();
      }
      if (canAttackUnit(att, u)) {
        sel = null;
        send({ type: 'attack', uid: att.uid, target: u.uid });
        return render();
      }
      C.toast('Ten cel jest poza zasięgiem');
    }
  }
  function handleRowClick(r, e) {
    if (build) { if (!commitRow(r, posAt(r, e))) cancelBuild('Tu nie możesz tego zagrać'); return; }
    if (!myTurn()) return;
    if (sel && sel.group.size) { C.toast('Zaznaczono kilka jednostek – kliknij wrogi rząd lub jednostkę'); return; }
    if (sel) {
      const u = unitById(sel.uid);
      if (canMoveTo(u, r)) {
        sel = null;
        send({ type: 'move', uid: u.uid, row: r });
      } else C.toast('Ta jednostka nie może tam teraz pójść');
    }
  }

  // ---------- przeciąganie (kursor/dotyk) ----------
  function bindDrag(node, info) {
    node.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      drag = { info, x0: e.clientX, y0: e.clientY, moved: false, node, ghost: null };
      window.addEventListener('pointermove', onDragMove);
      window.addEventListener('pointerup', onDragEnd, { once: true });
      window.addEventListener('pointercancel', onDragCancel, { once: true });
    });
  }
  function makeGhost(node) {
    const g = node.cloneNode(true);
    g.classList.remove('dim', 'sel', 'cand', 'cand-atk', 'cand-move', 'drop-hover');
    g.classList.add('drag-ghost');
    document.body.append(g);
    node.classList.add('drag-src');
    return g;
  }
  function onDragMove(e) {
    if (!drag) return;
    const dx = e.clientX - drag.x0, dy = e.clientY - drag.y0;
    if (!drag.moved && Math.hypot(dx, dy) < 8) return;
    if (!drag.moved) {
      drag.moved = true;
      hidePreview();
      drag.ghost = makeGhost(drag.node);
      document.body.classList.add('dragging');
    }
    drag.ghost.style.left = e.clientX + 'px';
    drag.ghost.style.top = e.clientY + 'px';
    highlightDrop(dropTarget(e.clientX, e.clientY));
  }
  function dropTarget(x, y) {
    const el = document.elementFromPoint(x, y);
    if (!el) return null;
    const row = el.closest('.row-line');
    const u = el.closest('.bu');
    return {
      row: row ? Number(row.dataset.row) : null,
      uid: u && u.dataset.uid ? Number(u.dataset.uid) : null,
      x, y,
    };
  }
  function highlightDrop(t) {
    document.querySelectorAll('.drop-hover').forEach(n => n.classList.remove('drop-hover'));
    if (!t) return;
    if (t.uid != null) { const n = document.querySelector(`.bu[data-uid="${t.uid}"]`); if (n) n.classList.add('drop-hover'); }
    else if (t.row != null) { const n = document.querySelector(`.row-line[data-row="${t.row}"]`); if (n) n.classList.add('drop-hover'); }
  }
  function clearDrag() {
    window.removeEventListener('pointermove', onDragMove);
    document.body.classList.remove('dragging');
    document.querySelectorAll('.drop-hover').forEach(n => n.classList.remove('drop-hover'));
    document.querySelectorAll('.drag-src').forEach(n => n.classList.remove('drag-src'));
    document.querySelectorAll('.drag-ghost').forEach(n => n.remove());
  }
  function onDragCancel() { const d = drag; drag = null; clearDrag(); if (d && d.moved) suppressClick = true; }
  function onDragEnd(e) {
    const d = drag;
    drag = null;
    clearDrag();
    if (!d || !d.moved) return;          // to było kliknięcie – obsłuży je onclick
    suppressClick = true;
    setTimeout(() => { suppressClick = false; }, 300);
    handleDrop(d.info, dropTarget(e.clientX, e.clientY));
  }
  function handleDrop(info, t) {
    if (!t) return;
    if (info.kind === 'hand') {
      if (!myTurn()) return C.toast('Teraz nie jest Twoja tura');
      const card = me().hand[info.j];
      if (!card) return;
      if (!build) { if (!startPlay(card, info.j)) return; }
      if (!build) return;
      const s = cur();
      if (!s) return;
      if (s.type === 'x' || s.type === 'choice' || s.type === 'gy' || s.type === 'hand') return; // otwarte okno wyboru
      // Miejsce w rzędzie z punktu upuszczenia (przed jednostką, na której lewą połowę upuszczono).
      if (s.type === 'row' && t.row != null) { if (!commitRow(t.row, posAt(t.row, { clientX: t.x }))) cancelBuild('Tu nie możesz tego zagrać'); }
      else if (s.type === 'unit' && t.uid != null) { const u = unitById(t.uid); if (!u || !commitUnit(u)) cancelBuild('Ten cel nie pasuje'); }
      else cancelBuild('Upuść kartę na podświetlony rząd lub cel');
      return;
    }
    if (info.kind === 'unit') {
      if (!myTurn()) return;
      const u = unitById(info.uid);
      if (!u || u.owner !== seat) return;
      if (t.uid != null) {                      // na jednostkę = atak, nigdy ruch na zajęte pole
        const tg = unitById(t.uid);
        if (!tg || tg.uid === u.uid) return;
        if (tg.owner === seat) { C.toast('Pole zajęte przez Twoją jednostkę'); return; }
        if (!canAttackUnit(u, tg)) { C.toast('Wróg poza zasięgiem tej jednostki'); return; }
        sel = null;
        send({ type: 'attack', uid: u.uid, target: tg.uid });
        render();
        return;
      }
      if (t.row != null) {                      // na wolne miejsce w rzędzie = ruch
        if (!canMoveTo(u, t.row)) { C.toast('Ta jednostka nie może tam teraz pójść'); return; }
        sel = null;
        send({ type: 'move', uid: u.uid, row: t.row });
        render();
      }
    }
  }

  // ---------- podgląd karty po najechaniu ----------
  function ensurePreview() {
    if (!previewEl) {
      previewEl = document.createElement('div');
      previewEl.id = 'card-preview';
      previewEl.className = 'card-preview hidden';
      document.body.append(previewEl);
    }
    return previewEl;
  }
  // Moc zaklęć dotyczy zaklęć gracza: własnych z ręki/wieży albo zaklęcia w wieży przeciwnika.
  function spOf(cid, mine) { const d = C.DB[cid]; if (!d || d.type !== 'spell' || !V) return 0; return (mine ? V.me.sp : V.opp.sp) || 0; }
  function showPreview(cid, anchor, uid) {
    if (drag && drag.moved) return;
    const p = ensurePreview();
    p.innerHTML = '';
    const side = anchor && anchor.closest ? (anchor.closest('.opp-tower') ? 'opp' : anchor.closest('#game-bottom') ? 'me' : null) : null;
    // Jednostka na planszy: powiększenie pokazuje jej aktualny atak i zdrowie (np. mur po obrażeniach).
    const pu = uid != null ? unitById(uid) : null;
    const card = C.cardEl(cid, pu ? { atk: pu.atk, hp: pu.cur } : { sp: side ? spOf(cid, side === 'me') : 0 });
    if (pu && C.DB[cid]) {
      const base = C.DB[cid];
      const hpEl = card.querySelector('.stats .hp'), atkEl = card.querySelector('.stats .atk');
      if (hpEl) hpEl.classList.add(pu.cur < base.hp ? 'stat-down' : pu.cur > base.hp ? 'stat-up' : 'stat-same');
      if (atkEl) atkEl.classList.add(pu.atk < base.atk ? 'stat-down' : pu.atk > base.atk ? 'stat-up' : 'stat-same');
    }
    card.classList.add('big');
    card.classList.remove('clickable');
    const refs = (C.DB[cid] && C.DB[cid].refs) || [];
    const refBox = refs.length ? E('div', { class: 'preview-refs' },
      E('div', { class: 'preview-refs-h', text: 'Dotyczy karty:' }),
      ...refs.map(rid => E('div', { class: 'preview-ref' }, C.cardEl(rid, { small: true }), E('div', { class: 'preview-ref-text', text: String((C.DB[rid] && C.DB[rid].text) || '').replace(/\*\*/g, '') })))) : null;
    p.append(E('div', { class: 'preview-wrap' }, card, C.keywordPanel(C.DB[cid] ? C.DB[cid].text : ''), refBox));
    const u = uid != null ? unitById(uid) : null;
    if (u && u.silenced) { card.classList.add('silenced'); p.append(E('div', { class: 'preview-silenced', text: '🔇 Wyciszona – ta jednostka traci wszystkie efekty' })); }
    if (u) p.append(E('div', { class: 'preview-now', text: `Teraz: ⚔${u.atk}  ♥${u.cur}/${u.hp}` }));
    const r = anchor.getBoundingClientRect();
    p.classList.toggle('left', r.left + r.width / 2 > window.innerWidth / 2);
    p.classList.remove('hidden');
  }
  function hidePreview() { if (previewEl) previewEl.classList.add('hidden'); }
  document.addEventListener('pointerover', (e) => {
    if (e.pointerType === 'touch') return; // tablet: podgląd przez przytrzymanie palca
    const t = e.target && e.target.closest ? e.target.closest('[data-cid]') : null;
    if (!t || !C) return hidePreview();
    const uid = t.dataset.uid ? Number(t.dataset.uid) : null;
    showPreview(t.dataset.cid, t, uid);
  }, true);
  document.addEventListener('pointerdown', hidePreview, true);
  // Tablet: przytrzymanie palca na karcie/jednostce/wpisie historii pokazuje podgląd.
  document.addEventListener('longpress', (e) => {
    if (!C) return;
    const h = e.target.closest('[data-cids]');
    if (h && h.dataset.cids) { showHistPrev(h, true); return; }
    if (e.target.closest('.deck-row, .coll-cell')) return; // obsługuje app.js
    const t = e.target.closest('[data-cid]');
    if (t) showPreview(t.dataset.cid, t, t.dataset.uid ? Number(t.dataset.uid) : null);
  });
  document.addEventListener('lp-close', () => { hidePreview(); hideHistPrev(); });
  document.addEventListener('click', (e) => {
    if (suppressClick) { e.stopPropagation(); e.preventDefault(); suppressClick = false; }
  }, true);

  // ---------- rysowanie ----------
  function render() {
    if (!V) return;
    hidePreview();
    hideHistPrev();
    renderTop();
    renderBoard();
    renderDecks();
    renderBottom();
    renderMull();
    renderOrderModal();
  }
  function timeLeft() {
    return Math.max(0, Math.ceil((turnStartedAt + TURN_MS - Date.now()) / 1000));
  }
  function renderTop() {
    const top = $('#game-top');
    top.innerHTML = '';
    const status = V.phase === 'mulligan' ? 'Wymiana kart'
      : (V.phase === 'over' ? 'Koniec gry' : (C.spectator ? (V.active === seat ? 'Tura oglądanego gracza' : 'Tura przeciwnika') : (V.active === seat ? 'Twoja tura' : 'Tura przeciwnika')));
    const o = V.opp;
    const oppName = (V.opp.name || 'Przeciwnik') + (oppBot ? ' 🤖' : '');
    top.append(
      E('div', { class: 'gtop-l' },
        E('span', { class: 'logo small', text: 'KARTYONLINE' }),
        E('span', { class: 'pill', text: `Tura ${V.turnNo}` }),
        E('b', { class: 'gtop-status ' + (V.active === seat ? 'mine' : 'theirs'), text: status }),
        E('span', { id: 'timer', class: 'gtop-timer', text: V.phase === 'play' ? `⏱ ${timeLeft()} s` : '' })),
      E('div', { class: 'opp-strip' },
        E('div', { class: 'bubble-host', id: 'bubble-opp' }),
        E('span', { class: 'opp-name', text: oppName }),
        o.tower
          ? E('div', { class: 'opp-tower', title: 'Wieża magi przeciwnika' }, E('span', { class: 'opp-tower-lbl', text: 'Wieża' }), C.cardEl(o.tower, { small: true, sp: spOf(o.tower, false) }))
          : E('span', { class: 'htag', title: 'Wieża magi przeciwnika', text: 'Wieża: pusta' }),
        E('span', { class: 'htag', title: 'Karty w ręce przeciwnika', text: `🂠 ${o.hand}` }),
        E('span', { class: 'htag', title: 'Talia przeciwnika', text: `talia ${o.deck}` }),
        gyTag('Cmentarz przeciwnika', o.gy, 1 - seat),
        zagTag(V.zaglada && V.zaglada.opp, 'Zagłady na przeciwniku'),
        E('span', { class: 'htag gold', title: 'Monety przeciwnika', text: `🪙 ${o.coins}` }),
        E('span', { class: 'htag mana-o', text: `◆ ${o.mana}/${o.maxMana}` })),
      E('div', { class: 'gtop-r' },
        E('button', { class: 'icon-btn', title: 'Dźwięk', text: muted ? '🔇' : '🔊', onclick: () => {
          muted = !muted; localStorage.setItem('kartyonline.mute', muted ? '1' : '0'); renderTop();
        } }),
        C.spectator ? E('span', { class: 'htag', text: 'Podgląd gry znajomego' }) : E('button', { text: 'Poddaj się', onclick: () => { if (confirm('Na pewno poddać się?')) C.leave(); } }),
        E('button', { text: C.spectator ? 'Wyjdź z podglądu' : 'Menu', onclick: () => {
          if (V.phase === 'over' || C.spectator) return C.back();
          if (confirm('Opuścić grę? To liczy się jako poddanie.')) { C.leave(); C.back(); }
        } })));
  }

  function renderBoard() {
    const b = $('#board');
    b.innerHTML = '';
    lastNodes = new Map();
    lastRows = new Map();
    rowEls = {};
    const rows = E('div', { class: 'rows' });
    for (const r of ROW_ORDER()) {
      const el = rowEl(r);
      rowEls[r] = el;
      rows.append(el);
    }
    b.append(rows, sidePanel());
  }

  // Historia walki ikonami (jak w karciankach): najnowsze na dole, bez przewijania.
  const historyItems = [];
  // Tekst końca gry zależny od powodu (dotarcie do muru, 10. Zagłada, poddanie).
  function endText() {
    const win = V.winner === seat;
    const R = {
      zaglada: win ? 'Wygrałeś! Wroga pochłonęła 10. Zagłada.' : 'Przegrałeś. Pochłonęła Cię 10. Zagłada.',
      surrender: win ? 'Wygrałeś! Przeciwnik się poddał.' : 'Przegrałeś – poddanie.',
      edge: win ? 'Wygrałeś! Twoja jednostka dotarła do muru wroga.' : 'Przegrałeś. Wróg dotarł do Twojego muru.',
      pustka: win ? 'Wygrałeś! Przeciwnikowi skończyły się karty i jednostki.' : 'Przegrałeś. Nie masz już kart w ręce, w talii ani jednostek na stole.',
    };
    return R[V.winReason] || (win ? 'Wygrałeś!' : 'Przegrałeś.');
  }
  const HIST_ICON = { zaglada: ['🌑', 'zaglada'], mill: ['🗑', 'die'], discard: ['🗑', 'die'], fx: ['✦', 'fx'], play: ['🃏', 'play'], spell: ['✨', 'spell'], move: ['➤', 'move'], dmg: ['💥', 'dmg'], die: ['💀', 'die'], capture: ['🚩', 'capture'], wall: ['🧱', 'wall'], summon: ['⬆', 'summon'], bounce: ['↩', 'bounce'], shield: ['🛡', 'shield'] };
  function histEntries(events, nameOf, cidOf) {
    const out = [];
    for (const ev of events || []) {
      const meta = HIST_ICON[ev.k];
      if (!meta) continue;
      const who = ev.seat === seat ? 'Ty' : 'Wróg';
      let text = '';
      if (ev.k === 'play') text = `${who}: ${cardName(ev.cid)}`;
      else if (ev.k === 'spell') text = `${who}: ${cardName(ev.cid)}`;
      else if (ev.k === 'summon') text = `${cardName(ev.cid)} wchodzi`;
      else if (ev.k === 'bounce') text = `${cardName(ev.cid)} do ręki`;
      else if (ev.k === 'die') text = `${cardName(ev.cid)} ginie`;
      else if (ev.k === 'dmg') text = `${nameOf(ev.uid)} −${ev.n}`;
      else if (ev.k === 'move') text = `${nameOf(ev.uid)} → rząd ${ev.to + 1}`;
      else if (ev.k === 'capture') text = `Przejęto rząd ${ev.row + 1}`;
      else if (ev.k === 'wall') text = `${ev.seat === seat ? 'Twój' : 'Wrogi'} mur −${ev.n}`;
      else if (ev.k === 'shield') text = `${nameOf(ev.uid)} – osłona`;
      else if (ev.k === 'fx') text = `${who}: efekt ${cardName(ev.cid)}${ev.taktyk ? ' (Taktyk)' : ''}`;
      else if (ev.k === 'mill') text = `${ev.by ? cardName(ev.by) + ' odrzuca' : 'Odrzucono'} z talii ${ev.seat === seat ? 'Twojej' : 'wroga'}: ${cardName(ev.cid)}`;
      else if (ev.k === 'discard') text = `${who} odrzuca: ${cardName(ev.cid)}`;
      else if (ev.k === 'zaglada') text = `Zagłada ${ev.n}/${ev.max} na ${ev.seat === seat ? 'Ciebie' : 'wroga'}`;
      const cids = ev.cid ? [ev.cid] : (ev.uid != null && cidOf && cidOf(ev.uid) ? [cidOf(ev.uid)] : []);
      out.push({ icon: meta[0], cls: meta[1], text, cids, who: ev.seat === seat ? 'me' : 'opp' });
    }
    return out;
  }
  function cardName(cid) { return (cid && C.DB[cid]) ? C.DB[cid].name : '?'; }
  function sidePanel() {
    const list = E('div', { class: 'hist' }, E('h4', { text: 'Historia' }));
    const box = E('div', { class: 'hist-list' });
    for (const it of historyItems.slice(-14)) {
      box.append(E('div', { class: 'hist-item ' + it.cls + ' ' + it.who, title: it.text, 'data-cids': (it.cids || []).join(',') },
        E('span', { class: 'hi-ico', text: it.icon }), E('span', { class: 'hi-txt', text: it.text })));
    }
    for (const el of box.children) bindPreview(el);
    list.append(box);
    return E('div', { class: 'side-stack' }, list, emotePanel());
  }
  // Talia obu graczy: osobny element przy lewym brzegu (widoczny też na wąskim ekranie).
  // Licznik kart w środku, warstwy rewersu znikają razem z taliią.
  let lastDeckN = { me: -1, opp: -1 };
  function renderDecks() {
    const host = document.getElementById('screen-game');
    if (!host || !V) return;
    let z = document.getElementById('deck-zone');
    if (!z) { z = E('div', { id: 'deck-zone' }); host.append(z); }
    const pile = (who, n) => {
      const layers = Math.min(6, Math.ceil(n / 3));
      const stack = E('div', { class: 'dp-stack' });
      for (let i = 0; i < layers; i++) stack.append(E('i', { style: 'transform:translate(' + (i * 1.5) + 'px,' + (-i * 1.5) + 'px)' }));
      const cls = 'deck-pile ' + who + (n === 0 ? ' empty' : '') + (lastDeckN[who] !== -1 && lastDeckN[who] !== n ? ' pop' : '');
      return E('div', { class: cls, 'data-n': String(n), title: 'Talia: ' + n + ' kart' },
        E('div', { class: 'dp-label', text: who === 'opp' ? 'Wróg' : 'Ty' }), stack, E('span', { class: 'dp-n', text: String(n) }));
    };
    z.replaceChildren(pile('opp', V.opp.deck), pile('me', V.me.deck));
    lastDeckN = { me: V.me.deck, opp: V.opp.deck };
  }
  // Podgląd kart z historii: unosi się obok wpisu po najechaniu.
  let histPrevEl = null;
  let histPrevWatch = null;
  // Usuwa każdy podgląd z historii/cmentarza (także osierocony, gdy wpis zniknął spod kursora przy przerysowaniu).
  function hideHistPrev() {
    if (histPrevWatch) { clearInterval(histPrevWatch); histPrevWatch = null; }
    document.querySelectorAll('.hist-prev').forEach(n => n.remove());
    histPrevEl = null;
  }
  function bindPreview(el) {
    el.addEventListener('mouseenter', () => showHistPrev(el, false));
    el.addEventListener('mouseleave', hideHistPrev);
  }
  function showHistPrev(el, touch) {
    {
      const cids = el.dataset.cids ? el.dataset.cids.split(',').filter(Boolean) : [];
      if (!cids.length) return;
      hideHistPrev();
      // Jedna karta (wpis historii): pełny rozmiar z opisem i słowami kluczowymi. Kilka (cmentarz): małe karty.
      const one = cids.length === 1;
      histPrevEl = one
        ? E('div', { class: 'hist-prev one' }, C.cardEl(cids[0], {}), C.keywordPanel(C.DB[cids[0]] ? C.DB[cids[0]].text : ''))
        : E('div', { class: 'hist-prev' }, ...cids.map(cid => C.cardEl(cid, { small: true })));
      document.body.append(histPrevEl);
      const r = el.getBoundingClientRect();
      const pr = histPrevEl.getBoundingClientRect();
      histPrevEl.style.top = Math.max(8, Math.min(window.innerHeight - pr.height - 8, r.top - 40)) + 'px';
      const left = r.left - pr.width - 12;
      histPrevEl.style.left = (left >= 8 ? left : Math.min(window.innerWidth - pr.width - 8, r.right + 12)) + 'px';
      // Wpis przerysowany albo ekran zmieniony – przeglądarka nie wyśle wtedy mouseleave, więc pilnujemy sami.
      histPrevWatch = setInterval(() => { if (!el.isConnected || (!touch && !el.matches(':hover'))) hideHistPrev(); }, 250);
    }
  }
  // Lot karty po łuku (wszystko w anim.js).
  function flyCard(from, to, delay, onLand) { return window.Anim.fly(from, to, { delay, onLand }); }
  function emotePanel() {
    const grid = E('div', { class: 'emote-grid' });
    for (const em of EMOTES) {
      grid.append(E('button', { class: 'emote-btn', title: em.label, onclick: () => {
        C.emote(em.key);
        emoteLocal(seat, em.key);
      } }, E('span', { class: 'ei', text: em.icon }), E('span', { class: 'el', text: em.label })));
    }
    return E('div', { class: 'emote-panel' },
      E('h4', { text: 'Emotki' }),
      grid,
      E('div', { class: 'emote-foot muted small', text: 'Kliknij emotkę – zobaczy ją przeciwnik.' }));
  }

  function emoteLocal(sd, key) {
    const em = EMOTES.find(e => e.key === key);
    if (!em) return;
    const host = $(sd === seat ? '#bubble-me' : '#bubble-opp');
    if (!host) return;
    host.innerHTML = '';
    host.append(E('div', { class: 'bubble', text: em.icon + ' ' + em.label }));
    sfx('emote');
    clearTimeout(host.t);
    host.t = setTimeout(() => { host.innerHTML = ''; }, 2600);
  }

  function epicWeather(kind, r) {
    const board = $('#board');
    if (board) { board.classList.remove('quake'); void board.offsetWidth; board.classList.add('quake'); }
    showBanner(kind === 'fire' ? '🔥 POLE PŁONIE! 🔥' : '🌊 POLE ZATOPIONE! 🌊', 1800);
    sfx(kind === 'fire' ? 'hit' : 'wall');
    const row = document.querySelector('.row-line[data-row="' + r + '"]');
    if (row) { row.classList.add('epic-' + kind); setTimeout(() => row.classList.remove('epic-' + kind), 1800); }
  }

  function rowEl(r) {
    const row = rowOf(r);
    const mine = row.owner === seat;
    const typ = C.R.ROW_TYPES[r];
    const wl = V.weather[r] || [];
    const wet = wl.includes('water'), burn = wl.includes('fire');
    const wallOfOpp = r === edgeRowOfWall(1 - seat);
    const wallOfMe = r === edgeRowOfWall(seat);
    let cls = 'row-line ' + (mine ? 'mine' : 'theirs') + (wet ? ' wet' : '') + (burn ? ' burning' : '') + ((wallOfOpp || wallOfMe) ? ' edge' : '');
    const step = build && cur();
    if (step && rowCandidate(step, r)) cls += ' cand';
    else if (!build && sel && myTurn() && canMoveTo(unitById(sel.uid), r)) cls += ' cand-move';
    let title;
    if (wallOfOpp) title = 'Mur wroga';
    else if (wallOfMe) title = 'Twój mur';
    else title = C.R.ROW_NAMES[typ] + ' ' + (r + 1);
    const headKids = [
      E('b', { text: title }),
      (wallOfOpp || wallOfMe) ? null : E('span', { class: 'flag ' + (mine ? 'me' : 'opp'), text: mine ? 'Twój teren' : 'Teren wroga' }),
      E('span', { class: 'weather', text: (wet ? '💧' : '') + (burn ? '🔥' : '') }),
    ];
    const head = E('div', { class: 'row-head' }, ...headKids);
    const fxLayer = burn
      ? E('div', { class: 'fx-fire' }, ...Array.from({ length: 9 }, (_, i) => E('i', { style: 'left:' + (6 + i * 11) + '%;animation-delay:' + ((i * 0.13) % 0.9) + 's;animation-duration:' + (0.7 + (i % 4) * 0.18) + 's' })))
      : (wet ? E('div', { class: 'fx-water' }, ...Array.from({ length: 6 }, (_, i) => E('i', { style: 'left:' + (8 + i * 16) + '%;animation-delay:' + (i * 0.5) + 's' }))) : null);
    const slots = E('div', { class: 'row-slots' });
    // mur bez punktów (zniszczony) znika z planszy
    const wallLeft = (u) => (u.owner === seat ? V.me.wall : V.opp.wall) > 0;
    const shown = row.units.filter(u => !u.tower || wallLeft(u));
    for (const u of shown) {
      const node = u.tower ? towerEl(u) : unitEl(u);
      if (!u.tower) { lastNodes.set(u.uid, node); lastRows.set(u.uid, r); }
      slots.append(node);
    }
    if (!shown.length) slots.append(E('span', { class: 'empty', text: wallOfOpp ? 'Wejdź tu, by wygrać' : 'pusto' }));
    return E('div', { class: cls, 'data-row': r, onclick: (e) => handleRowClick(r, e) }, fxLayer, head, slots);
  }
  // Mur = karta na rzędzie brzegowym (jak zwykła jednostka); jego HP to punkty muru właściciela.
  function towerEl(u) {
    const mine = u.owner === seat;
    const hp = mine ? V.me.wall : V.opp.wall;
    const node = C.cardEl('x_wieza', { small: true });
    node.classList.add('bu', 'wall-card', mine ? 'mine' : 'theirs');
    node.dataset.uid = u.uid;
    node.title = (mine ? 'Twój mur' : 'Mur wroga') + ' – wejście na skrajny rząd wygrywa';
    const artEl = node.querySelector('.art');
    if (artEl) { artEl.classList.add('has-img'); artEl.style.backgroundImage = 'url(/img/ui/' + (mine ? 'wall_mine.png' : 'wall_enemy.png') + ')'; }
    node.querySelector('.name').textContent = mine ? 'Twój mur' : 'Mur wroga';
    const hpEl = node.querySelector('.hp'); if (hpEl) hpEl.textContent = String(hp);
    const atkEl = node.querySelector('.atk'); if (atkEl) atkEl.textContent = '0';
    const step = build && cur();
    if (step && unitCandidate(step, u)) node.classList.add('cand');
    else if (!build && sel && !mine && canAttackUnit(unitById(sel.uid), u)) node.classList.add('cand-atk');
    if (pickable(u)) node.classList.add('cand');
    node.addEventListener('click', (ev) => { ev.stopPropagation(); handleUnitClick(u, ev); });
    return node;
  }
  // Jednostka na polu = karta w małym rozmiarze, z aktualnymi statystykami.
  function unitEl(u) {
    const d = cardDef(u.cid);
    const step = build && cur();
    const node = C.cardEl(u.cid, { small: true });
    node.classList.add('bu', u.owner === seat ? 'mine' : 'theirs');
    if (u.sick) node.classList.add('sick');
    if (u.ukryty) { node.classList.add('ukryty'); node.append(E('div', { class: 'ukryty-tag', text: '👁 ukryta' })); }
    if (u.silenced) { node.classList.add('silenced'); node.append(E('div', { class: 'silenced-tag', text: '🔇 wyciszona' })); } // Zablokuj Jednostkę: bez efektów
    if (u.used) node.classList.add('used');
    if (u.owner === seat && myTurn() && !u.sick) {
      const moved = u.moves > 0;
      if (!u.used && !moved) node.classList.add('ready');       // zielona: gotowa do działania
      else if (!u.used && moved) node.classList.add('moved');   // niebieska: ruszyła, jeszcze nie atakowała
      else if (u.used && !moved) node.classList.add('acted');   // żółta: zaatakowała, jeszcze nie ruszyła
      if (d.ruch && !moved) { node.classList.add('must-move'); node.append(E('div', { class: 'must-move-tag', text: '🏃 rusz się!' })); } // Ruchliwość: bez ruchu ginie na koniec tury
    }
    if (sel && sel.uid === u.uid) node.classList.add('sel');
    if (sel && (sel.group.has(u.uid) || (sel.group.size && sel.uid === u.uid))) node.classList.add('group');
    if (step && unitCandidate(step, u)) node.classList.add('cand');
    else if (!build && sel && u.owner !== seat && canAttackUnit(unitById(sel.uid), u)) node.classList.add('cand-atk');
    if (pickable(u)) node.classList.add('cand');
    if (hits.has(u.uid)) node.classList.add('hit');
    if (newUids.has(u.uid)) node.classList.add('play');
    node.dataset.uid = u.uid;
    node.title = d.name + ' – ' + (u.silenced ? 'WYCISZONA: traci wszystkie efekty. ' : '') + (d.text || '').replace(/\*\*/g, '');
    const atkEl = node.querySelector('.atk');
    // Liczby świecą na zielono powyżej wartości bazowej karty, na czerwono poniżej.
    if (atkEl) { atkEl.textContent = String(u.atk); if (u.atk > d.atk) atkEl.classList.add('up', 'stat-up'); else if (u.atk < d.atk) atkEl.classList.add('stat-down'); }
    const hpEl = node.querySelector('.hp');
    if (hpEl) { hpEl.textContent = String(u.cur); if (u.cur < u.hp) hpEl.classList.add('low'); if (u.hp > d.hp) hpEl.classList.add('up'); if (u.cur > d.hp) hpEl.classList.add('stat-up'); else if (u.cur < d.hp) hpEl.classList.add('stat-down'); }
    node.addEventListener('click', (ev) => { ev.stopPropagation(); handleUnitClick(u, ev); });
    if (sel && sel.uid === u.uid && !sel.group.size && u.owner === seat && d.act && !u.sick && !u.used && myTurn() && !build) {
      node.append(E('button', { class: 'ability-orb', title: 'Zdolność: ' + d.name + ' (działa jak atak)', text: '✦',
        onclick: (ev) => { ev.stopPropagation(); startAbility(u); } }));
    }
    if (u.owner === seat && !C.spectator) bindDrag(node, { kind: 'unit', uid: u.uid });
    return node;
  }

  function renderBottom() {
    const bot = $('#game-bottom');
    bot.innerHTML = '';
    if (V.phase === 'mulligan') {
      bot.append(E('div', { class: 'gbar' }, E('div', { class: 'action-bar' }, E('span', { class: 'hint', text: 'Wymiana kart trwa na środku ekranu' }))));
      return;
    }
    if (V.phase === 'over') {
      bot.append(E('div', { class: 'gbar' },
        E('div', { class: 'action-bar' }, E('span', { class: 'status', text: endText() }),
          E('button', { class: 'btn gold big', text: 'Wróć do menu', onclick: () => C.back() }))));
      return;
    }
    const step = build && cur();
    const bar = E('div', { class: 'action-bar' });
    if (V.pending && V.pending.kind === 'death') {
      bar.append(E('span', { class: 'status', text: V.pending.mine ? `Weteran: wybierz jednostkę, która dostaje ${V.pending.dmg} ${window.RULES.obrazenia(V.pending.dmg)}` : 'Przeciwnik wybiera cel Weterana…' }));
    } else if (V.pending && V.pending.kind === 'elem') {
      bar.append(E('span', { class: 'status', text: V.pending.mine ? (V.pending.el === 'ogien' ? `Żywiołak ognia: wybierz wrogą jednostkę, która dostaje ${V.pending.x} ${window.RULES.obrazenia(V.pending.x)}` : 'Żywiołak powietrza: wybierz wrogą jednostkę, która wraca do ręki') : 'Przeciwnik wybiera cel żywiołaka…' }));
    } else if (V.pending && V.pending.kind === 'sacrifice') {
      bar.append(E('span', { class: 'status', text: V.pending.mine ? 'Rząd jest pełny: wybierz jednostkę, którą poświęcasz (z tego rzędu albo przesuwaną)' : 'Przeciwnik wybiera, kogo poświęcić…' }));
    } else if (V.pending && V.pending.kind === 'peek') {
      bar.append(E('span', { class: 'status', text: V.pending.mine ? 'Wkurzator: wybierz kartę, która zostanie na wierzchu talii przeciwnika' : 'Przeciwnik podgląda Twoją talię…' }));
      if (V.pending.mine) bar.append(E('button', { class: 'primary', text: 'Pokaż karty', onclick: () => showPeek() }));
    } else if (V.pending && V.pending.kind === 'order' && V.pending.mine) {
      bar.append(E('span', { class: 'status', text: 'Wybierz kolejność kontrataku' }));
      bar.append(E('button', { class: 'primary', text: 'Pokaż wybór', onclick: () => { orderOpen = true; orderPick = orderPick || []; showOrder(); } }));
    } else if (V.pending && !V.pending.mine) bar.append(E('span', { class: 'status', text: 'Przeciwnik wybiera kolejność punktów obrażeń…' }));
    else if (!myTurn()) bar.append(E('span', { class: 'muted', text: 'Czekasz na ruch przeciwnika.' }));
    if (build && step) {
      const prompt = step.type === 'row' ? 'Wybierz podświetlony rząd (lub upuść kartę)'
        : step.type === 'unit' ? (step.side === 'enemy' ? 'Wybierz wrogą jednostkę' : step.side === 'friend' ? 'Wybierz swoją jednostkę' : 'Wybierz jednostkę')
        : step.type === 'gy' ? 'Wybierz kartę z cmentarza' : step.type === 'hand' ? 'Wybierz kartę z ręki' : 'Podaj liczbę';
      bar.append(E('span', { class: 'status', text: prompt + (step.multi ? ` (${(build.t.uids || build.t.gys || []).length})` : '') }));
      if (step.type === 'unit' && step.multi) bar.append(E('button', { text: 'Gotowe', onclick: () => completeStep() }));
      if (step.optional) bar.append(E('button', { text: 'Pomiń', onclick: () => completeStep() }));
      bar.append(E('button', { text: 'Anuluj', onclick: () => cancelBuild() }));
    } else if (sel) {
      const u = unitById(sel.uid);
      if (u) {
        const d = cardDef(u.cid);
        bar.append(E('b', { class: 'status', text: `${d.name}  ⚔${u.atk}  ♥${u.cur}/${u.hp}` }));
        if (sel.group.size) bar.append(E('span', { class: 'pill', text: `Zaznaczone: ${sel.group.size + 1} – kliknij wroga, by uderzyć wszystkimi` }));
        else if (u.sick) bar.append(E('span', { class: 'hint', text: 'Świeżo zagrana – zacznie działać w następnej turze' }));
        else bar.append(E('span', { class: 'hint', text: 'Przeciągnij na wroga, by zaatakować, na rząd, by się przesunąć · Ctrl+klik = grupa' }));
        bar.append(E('button', { text: 'Odznacz', onclick: () => { sel = null; render(); } }));
      }
    } else if (myTurn()) {
      bar.append(E('span', { class: 'hint', text: 'Przeciągnij kartę z ręki na rząd. Przeciągnij swoją jednostkę, by ją ruszyć lub zaatakować.' }));
    }

    const pc = me().powerCost;
    const canPower = pc != null && myTurn() && me().mana >= pc;
    const power = E('button', {
      class: 'power' + (canPower ? ' ready' : ''), disabled: canPower ? undefined : 'disabled',
      title: pc != null ? `Moc muru: +10 punktów muru (za ${pc} ${window.RULES.manyPunkty(pc)})` : 'Moc muru wykorzystana',
      onclick: () => { build = null; sel = null; send({ type: 'power' }); render(); },
    }, E('span', { class: 'pcost', text: pc != null ? String(pc) : '✓' }), E('b', { text: '+10' }), E('span', { text: 'mur' }));

    const gbar = E('div', { class: 'gbar' },
      E('div', { class: 'l me-strip' },
        E('div', { class: 'bubble-host', id: 'bubble-me' }),
        E('span', { class: 'me-name', text: me().name }),
        E('span', { class: 'htag gold', title: 'Twój mur', text: `🧱 ${me().wall}` }),
        zagTag(V.zaglada && V.zaglada.me, 'Zagłady na Tobie'),
        E('span', { class: 'htag gold coins-pill', title: 'Monety potyczki (osobna waluta, nie mana)', text: `🪙 ${me().coins}` }),
        E('span', { class: 'htag', title: 'Talia', text: `talia ${me().deck}` }),
        gyTag('Twój cmentarz', me().gy, seat),
        C.spectator ? null : power,
        E('div', { class: 'crystals' }, ...crystalsFor(me().mana, me().maxMana)),
        E('span', { class: 'mana-lbl', text: `${me().mana}/${me().maxMana}` })),
      bar,
      C.spectator ? null : E('div', { class: 'r' },
        E('button', { class: 'end-btn' + (myTurn() ? ' on' : ''), disabled: myTurn() ? undefined : 'disabled',
          text: myTurn() ? 'Zakończ turę' : 'Tura przeciwnika',
          onclick: () => { build = null; sel = null; groupMode = false; send({ type: 'end' }); render(); } })));
    bot.append(gbar);

    // Wieża magi: zaklęcie wybrane przy budowie talii stoi osobno, nie w wachlarzu ręki.
    const towerIdx = me().hand.findIndex(c => c.orb);
    const hand = E('div', { class: 'hand' });
    // Wieża magi: pierwsza karta wachlarza, oddzielona jedną pustą szerokością karty.
    if (towerIdx >= 0) {
      hand.append(E('div', { class: 'hcard tower-wrap' }, towerCardEl(towerIdx)), E('div', { class: 'hgap' }));
    }
    const handCards = me().hand.map((c, j) => ({ c, j })).filter(x => !x.c.orb);
    if (!handCards.length) hand.append(E('span', { class: 'hand-empty', text: 'Brak kart w ręce' }));
    handCards.forEach(({ c, j }, k) => {
      const playable = !C.spectator && myTurn() && me().mana >= c.cost;
      // Widz (podgląd gry znajomego) tylko patrzy na rękę – bez zagrywania i przeciągania.
      const card = C.cardEl(c.cid, { cost: c.cost, lvl: c.lvl, sp: spOf(c.cid, true), sel: build && build.h === j, onclick: C.spectator ? undefined : () => {
        if (build) build = null;
        startPlay(c, j);
      } });
      if (!playable) card.classList.add('dim');
      card.classList.add('hand-card');
      if (!C.spectator) bindDrag(card, { kind: 'hand', j });
      // wachlarz: karty rozłożone łukiem, środkowe wyżej
      const n = handCards.length, mid = (n - 1) / 2, dd = k - mid;
      const wrap = E('div', { class: 'hcard' }, card);
      wrap.style.setProperty('--fan', 'rotate(' + (dd * 3.4).toFixed(2) + 'deg) translateY(' + (dd * dd * 2.4).toFixed(1) + 'px)');
      wrap.style.zIndex = String(10 + k);
      hand.append(wrap);
    });
    bot.append(hand);
  }

  // Karta z wieży magi (klik / przeciągnięcie gra ją jak kartę z ręki).
  function towerCardEl(j) {
    const c = me().hand[j];
    const playable = !C.spectator && myTurn() && me().mana >= c.cost;
    const card = C.cardEl(c.cid, { cost: c.cost, lvl: c.lvl, sp: spOf(c.cid, true), sel: build && build.h === j, onclick: C.spectator ? undefined : () => {
      if (build) build = null;
      startPlay(c, j);
    } });
    if (!playable) card.classList.add('dim');
    card.classList.add('tower-card');
    card.title = 'Wieża magi: ' + card.title;
    if (!C.spectator) bindDrag(card, { kind: 'hand', j });
    return card;
  }

  function crystalsFor(mana, maxMana) {
    const out = [];
    const slots = Math.max(maxMana, mana, 1);
    for (let i = 0; i < slots && i < 14; i++) {
      let cls = 'crystal';
      if (i < Math.min(mana, maxMana)) cls += ' on';
      else if (i < maxMana) cls += ' spent';
      else if (i < mana) cls += ' bonus on';
      out.push(E('span', { class: cls }));
    }
    return out;
  }

  // Mulligan na środku ekranu: klik na kartę wymienia ją od razu, "Zachowaj rękę" kończy wymianę.
  function renderMull() {
    const box = $('#mull');
    if (!box) return;
    if (!V || V.phase !== 'mulligan') { box.classList.add('hidden'); box.innerHTML = ''; return; }
    box.classList.remove('hidden');
    box.innerHTML = '';
    const ready = V.me.keep;
    const left = V.me.mullLeft;
    const row = E('div', { class: 'mull-cards' });
    V.me.hand.forEach((c, j) => {
      const swappable = !ready && !c.orb && left > 0 && !mullBusy;
      const card = C.cardEl(c.cid, { cost: c.cost, orb: c.orb, onclick: () => {
        if (!swappable) return;
        mullBusy = true;
        send({ type: 'mull', replace: [j] });
        renderMull();
      } });
      if (!swappable) card.classList.add('locked');
      row.append(E('div', { class: 'mull-slot' }, card));
    });
    box.append(
      E('div', { class: 'mull-title', text: ready ? 'Czekamy na przeciwnika…' : 'Wymiana kart' }),
      E('div', { class: 'mull-sub', text: ready ? '' : (left > 0 ? `Kliknij kartę, by ją od razu wymienić (zostało ${left}).` : 'Brak wymian – zachowaj rękę.') }),
      row,
      ready ? null : E('button', { class: 'btn gold big', text: 'Zachowaj rękę', onclick: () => {
        mullBusy = false;
        send({ type: 'keep' });
      } }));
  }

  // Karta z cmentarza. Przeklęty Pirat pokazuje statystyki, z jakimi wróci, i ile razy był już wskrzeszany.
  function gyCard(cid, idx, who, opts = {}) {
    const c = cardDef(cid);
    if (!c || c.fx !== 'przeklety') return C.cardEl(cid, opts);
    const rev = ((who === seat ? V.me.gyRev : V.opp.gyRev) || [])[idx] || 0;
    const atk = c.atk + rev + 1, hp = c.hp + rev + 1;
    const node = C.cardEl(cid, { ...opts, atk, hp });
    node.classList.add('rev-buffed');
    node.title = `${c.name}\nWskrzeszany ${rev}×. Po wskrzeszeniu wróci jako ${atk}/${hp}.`;
    node.append(E('div', { class: 'rev-badge', text: `↻ ${rev}×` }));
    return node;
  }
  function showGy(who) {
    const cards = who === seat ? V.me.gy : V.opp.gy;
    const list = E('div', { class: 'list' });
    cards.forEach((cid, idx) => {
      const canRevive = who === seat && cid === 'c_karma' && !build && myTurn();
      list.append(E('div', { style: 'display:flex;flex-direction:column;gap:6px' }, gyCard(cid, idx, who, { small: true }),
        canRevive ? E('button', { text: 'Wskrześ (2 punkty many)', onclick: () => startGyRevive(idx) }) : null));
    });
    C.openModal(E('div', {},
      E('h3', { text: who === seat ? 'Twój cmentarz' : 'Cmentarz przeciwnika' }),
      cards.length ? list : E('p', { class: 'muted', text: 'Pusto.' }),
      E('div', { class: 'row' }, E('button', { text: 'Zamknij', onclick: C.closeModal }))));
  }

  // Wkurzator: okno z 2 kartami z wierzchu talii przeciwnika – kliknięta zostaje na wierzchu, druga idzie na spód.
  let peekOpen = false;
  function showPeek() {
    const p = V.pending;
    if (!p || p.kind !== 'peek' || !p.mine || !(p.cards || []).length) return;
    peekOpen = true;
    const pickBtn = (i) => {
      const card = C.cardEl(p.cards[i], {});
      card.classList.add('clickable', 'peek-card');
      card.onclick = () => { peekOpen = false; C.closeModal(); C.send({ type: 'peek', pick: i }); };
      return E('div', { class: 'peek-opt' }, card, E('div', { class: 'peek-cap', text: i === 0 ? 'wierzch talii' : 'druga od góry' }));
    };
    C.openModal(E('div', { class: 'peek-modal' },
      E('h3', { text: 'Wkurzator' }),
      E('p', { class: 'muted', text: 'Kliknij kartę, która zostanie na wierzchu talii przeciwnika. Druga trafi na spód.' }),
      E('div', { class: 'peek-row' }, pickBtn(0), pickBtn(1))));
  }
  function renderOrderModal() {
    const p = V.pending;
    if (p && p.kind === 'peek' && p.mine) {
      const hidden = document.getElementById('modal').classList.contains('hidden');
      if (!peekOpen || hidden) showPeek();
      return;
    } else if (peekOpen) { peekOpen = false; C.closeModal(); }
    if (p && p.kind === 'order' && p.mine) {
      // okno otwiera się ponownie, jeśli gracz je zamknął kliknięciem w tło
      const hidden = document.getElementById('modal').classList.contains('hidden');
      if (!orderOpen || hidden) { orderOpen = true; orderPick = orderPick || []; showOrder(); }
    } else if (orderOpen) {
      orderOpen = false;
      orderPick = null;
      C.closeModal();
    }
  }
  // Podgląd kontrataku: ta sama zasada co na serwerze (simulateCounter) – każdy kolejny dostaje
  // tyle, ile zostało z kontrataku, aż do swojego aktualnego zdrowia.
  function counterPreview(order, pool, hpOf) {
    let rem = pool;
    const res = {};
    for (const uid of order) {
      const hp = Math.max(0, hpOf(uid));
      const take = Math.min(rem, hp);
      res[uid] = take;
      rem -= take;
    }
    return res;
  }
  function showOrder() {
    const p = V.pending;
    const unitStats = (uid) => { const u = unitById(uid); return u ? { atk: u.atk, hp: u.cur } : null; };
    const hpOf = (uid) => { const s = unitStats(uid); return s ? s.hp : 0; };
    const tgt = p.target != null ? unitById(p.target) : null;

    const head = E('div', { class: 'ord-head' },
      E('div', { class: 'ord-title', text: 'Atak grupowy' }),
      E('div', { class: 'ord-sub', text: 'Ustaw, kto dostaje kontratak – pierwszy w kolejności bierze go pierwszy.' }));

    const targetBox = tgt
      ? E('div', { class: 'ord-target' },
          E('div', { class: 'ord-label', text: 'Atakowana jednostka' }),
          C.cardEl(tgt.cid, { small: false, atk: tgt.atk, hp: tgt.cur }),
          E('div', { class: 'ord-counter', text: `Kontratak: ${p.dmg}` }),
          E('div', { class: 'ord-total', text: `Suma ataku: ${p.total != null ? p.total : '?'}` }))
      : null;

    // kolejka wybranych (pozycje 1..N) z przewidywanym kontratakiem
    const queue = E('div', { class: 'ord-queue' });
    // pula atakujących wręcz (klikanie ustala kolejność)
    const pool = E('div', { class: 'ord-pool' });

    const draw = () => {
      const seq = [...orderPick, ...p.defenders.filter(id => !orderPick.includes(id))];
      const preview = counterPreview(seq, p.dmg, hpOf);
      queue.innerHTML = '';
      queue.append(E('div', { class: 'ord-label', text: orderPick.length ? 'Kolejność kontrataku' : 'Kliknij atakujących, aby ustawić kolejność' }));
      const slots = E('div', { class: 'ord-slots' });
      orderPick.forEach((uid, i) => {
        const u = unitById(uid);
        if (!u) return;
        const take = preview[uid] || 0;
        const dies = take >= u.cur;
        slots.append(E('div', { class: 'ord-slot' },
          E('span', { class: 'ord-num', text: String(i + 1) }),
          C.cardEl(u.cid, { small: true, atk: u.atk, hp: u.cur, onclick: () => { orderPick.splice(i, 1); draw(); } }),
          E('span', { class: 'ord-hit' + (dies ? ' dies' : ''), text: take ? (dies ? `−${take} · ginie` : `−${take}`) : 'bez kontrataku' })));
      });
      queue.append(slots);
      pool.innerHTML = '';
      pool.append(E('div', { class: 'ord-label', text: 'Atakujący wręcz' }));
      const grid = E('div', { class: 'ord-grid' });
      for (const uid of p.defenders) {
        const u = unitById(uid);
        if (!u) continue;
        const pos = orderPick.indexOf(uid);
        grid.append(E('div', { class: 'ord-cell' + (pos >= 0 ? ' picked' : '') },
          C.cardEl(u.cid, { small: true, sel: pos >= 0, atk: u.atk, hp: u.cur, count: null, onclick: () => {
            if (pos >= 0) orderPick.splice(pos, 1); else orderPick.push(uid);
            draw();
          } })));
      }
      pool.append(grid);
    };
    orderPick = orderPick || [];
    draw();

    const info = (p.info && p.info.length) ? E('div', { class: 'ord-info' },
      E('div', { class: 'ord-label', text: 'Dystansowe – bez kontrataku, tylko dokładają do sumy' }),
      E('div', { class: 'ord-grid' }, ...p.info.map(uid => { const u = unitById(uid); return u ? C.cardEl(u.cid, { small: true, atk: u.atk, hp: u.cur }) : null; }))) : null;

    const buttons = E('div', { class: 'ord-actions' },
      E('button', { text: 'Wyczyść', onclick: () => { orderPick = []; draw(); } }),
      E('button', { class: 'primary', text: 'Potwierdź kolejność', onclick: () => {
        const rest = p.defenders.filter(id => !orderPick.includes(id));
        const order = [...orderPick, ...rest];
        orderOpen = false;
        orderPick = null;
        C.closeModal();
        send({ type: 'order', order });
      } }));

    C.openModal(E('div', { class: 'order-box' },
      head,
      E('div', { class: 'ord-main' },
        targetBox,
        E('div', { class: 'ord-right' }, queue, pool, info)),
      buttons));
  }

  // ---------- efekty: animacje i liczby punktów obrażeń ----------
  function floatText(anchor, text, cls) {
    if (!anchor) return;
    const r = anchor.getBoundingClientRect();
    const t = document.createElement('div');
    t.className = 'float-num ' + (cls || '');
    t.textContent = text;
    t.style.left = (r.left + r.width / 2) + 'px';
    t.style.top = (r.top + r.height * 0.3) + 'px';
    document.body.append(t);
    setTimeout(() => t.remove(), 1100);
  }
  // Przed przerysowaniem: kopie zniknących jednostek i pozycje wszystkich jednostek na ekranie.
  function collectGhosts(events) {
    const out = [];
    for (const ev of events || []) {
      if (ev.k !== 'die') continue;
      const node = lastNodes.get(ev.uid);
      // Zapamiętujemy miejsce jednostki sprzed zgonu, żeby duch zginął w tym samym miejscu.
      if (node) out.push({ uid: ev.uid, ghost: node.cloneNode(true), row: lastRows.get(ev.uid), rect: node.getBoundingClientRect() });
    }
    return out;
  }
  function snapshotRects() {
    const m = new Map();
    document.querySelectorAll('#board .bu[data-uid]').forEach(n => m.set(Number(n.dataset.uid), n.getBoundingClientRect()));
    return m;
  }

  // Kiedy każdy cel dostaje cios (ms od zdarzenia). Klucz: uid jednostki albo 'w<seat>' dla muru.
  function hitTimes(events) {
    const m = new Map();
    for (const ev of events || []) {
      if (ev.k !== 'attack') continue;
      const at = (ev.counter ? 260 : 0) + (ev.ranged ? 300 : 200);
      const t = ev.to != null ? unitById(ev.to) : null;
      const key = t && t.tower ? 'w' + t.owner : ev.to;
      if (key == null) continue;
      m.set(key, Math.max(m.get(key) || 0, at));
    }
    return m;
  }
  const centerOf = (r) => ({ x: r.left + r.width / 2, y: r.top + r.height / 2 });
  const nodeOf = (uid) => document.querySelector(`#board .bu[data-uid="${uid}"]`);
  const wallOf = (seat) => document.querySelector(`.row-line[data-row="${edgeRowOfWall(seat)}"] .wall-card`);

  // Wypad w stronę celu (jak w Hearthstone): atakujący podbiega, uderza i wraca.
  function lunge(from, tc) {
    const a = centerOf(from.getBoundingClientRect());
    from.style.setProperty('--lx', ((tc.x - a.x) * 0.5).toFixed(1) + 'px');
    from.style.setProperty('--ly', ((tc.y - a.y) * 0.5).toFixed(1) + 'px');
    const row = from.closest('.row-line');
    if (row) row.classList.add('fx-top');
    from.classList.remove('lunge'); void from.offsetWidth; from.classList.add('lunge');
    setTimeout(() => { from.classList.remove('lunge'); if (row) row.classList.remove('fx-top'); }, 480);
  }
  // Strzał z dystansu: cofnięcie strzelca i lecąca strzała do celu.
  function shoot(from, tc) {
    const a = centerOf(from.getBoundingClientRect());
    from.classList.remove('recoil'); void from.offsetWidth; from.classList.add('recoil');
    setTimeout(() => from.classList.remove('recoil'), 260);
    const dx = tc.x - a.x, dy = tc.y - a.y;
    const p = document.createElement('div');
    p.className = 'proj';
    p.style.left = a.x + 'px';
    p.style.top = a.y + 'px';
    p.style.setProperty('--dx', dx.toFixed(1) + 'px');
    p.style.setProperty('--dy', dy.toFixed(1) + 'px');
    p.style.setProperty('--ang', (Math.atan2(dy, dx) * 180 / Math.PI).toFixed(1) + 'deg');
    document.body.append(p);
    sfx('shot');
    setTimeout(() => p.remove(), 330);
  }
  function hitFlash(n) {
    if (!n) return;
    n.classList.remove('impact'); void n.offsetWidth; n.classList.add('impact');
    setTimeout(() => n.classList.remove('impact'), 480);
  }
  // Śmierć: jednostka drży, pęka, odpada w dół, a wokół lecą odłamki i pierścień.
  function showDeath(g) {
    const row = rowEls[g.row];
    const slots = row && row.querySelector('.row-slots');
    if (!slots) return;
    g.ghost.classList.remove('hit', 'impact', 'play', 'sel', 'group', 'cand', 'cand-atk', 'drag-src', 'drop-hover', 'used');
    g.ghost.classList.add('dying');
    // Duch zostaje dokładnie w miejscu jednostki (zamiast trafić na koniec rzędu).
    if (g.rect) {
      const sr = slots.getBoundingClientRect();
      if (getComputedStyle(slots).position === 'static') slots.style.position = 'relative';
      Object.assign(g.ghost.style, {
        position: 'absolute', margin: '0', zIndex: '6',
        left: (g.rect.left - sr.left) + 'px', top: (g.rect.top - sr.top) + 'px',
        width: g.rect.width + 'px', height: g.rect.height + 'px',
      });
    }
    slots.append(g.ghost);
    row.classList.add('fx-top');
    setTimeout(() => row.classList.remove('fx-top'), 1000);
    const c = centerOf(g.ghost.getBoundingClientRect());
    burst(c.x, c.y);
    sfx('die');
    setTimeout(() => g.ghost.remove(), 1000);
  }
  function burst(cx, cy) {
    const put = (el, ms) => { el.style.left = cx + 'px'; el.style.top = cy + 'px'; document.body.append(el); setTimeout(() => el.remove(), ms); };
    put(Object.assign(document.createElement('div'), { className: 'fx-ring' }), 650);
    put(Object.assign(document.createElement('div'), { className: 'fx-skull', textContent: '💀' }), 950);
    for (let i = 0; i < 12; i++) {
      const s = document.createElement('i');
      s.className = 'fx-shard';
      const ang = (i / 12) * Math.PI * 2 + Math.random() * 0.5;
      const dist = 60 + Math.random() * 70;
      s.style.setProperty('--sx', (Math.cos(ang) * dist).toFixed(1) + 'px');
      s.style.setProperty('--sy', (Math.sin(ang) * dist - 20).toFixed(1) + 'px');
      s.style.setProperty('--sr', (Math.random() * 720 - 360).toFixed(0) + 'deg');
      put(s, 820);
    }
  }

  // Animacje i liczby po przerysowaniu planszy: wypad/strzał, cios, punkty obrażeń, śmierć.
  function popChanges(a, b) {
    if (!a || !b) return;
    const before = new Map();
    for (const row of a.rows) for (const u of row.units) before.set(u.uid, u.cur);
    for (const row of b.rows) for (const u of row.units) {
      if (before.has(u.uid) && before.get(u.uid) !== u.cur) {
        const n = nodeOf(u.uid);
        if (n) { n.classList.add('hp-pop'); setTimeout(() => n.classList.remove('hp-pop'), 650); }
      }
    }
  }
  function playFx(events, ghosts, rects) {
    const at = hitTimes(events);
    // Punkty punktów obrażeń od zaklęcia spadają dopiero, gdy kula doleci (czas lotu jak w Anim.spell).
    const SPELL_FLIGHT = 620;
    (events || []).forEach((ev, i) => {
      if (ev.k !== 'spell') return;
      for (let j = i + 1; j < events.length && events[j].k !== 'spell'; j++) {
        const e = events[j];
        if (e.k === 'dmg' && e.uid != null && !at.has(e.uid)) at.set(e.uid, SPELL_FLIGHT);
      }
    });
    // Zagłada: mroczny wybuch po kolei na każdym trafionym celu (jednostka albo mur); obrażenia spadają w chwili wybuchu.
    const zagHits = [];
    let zT = 0;
    (events || []).forEach((ev, i) => {
      if (ev.k !== 'zaglada') return;
      let h = 0;
      for (let j = i + 1; j < events.length && events[j].k !== 'zaglada' && events[j].k !== 'spell'; j++) {
        const e = events[j];
        const tgt = e.k === 'dmg' && e.uid != null ? { uid: e.uid } : e.k === 'wall' ? { wall: e.seat } : null;
        if (!tgt) continue;
        const when = zT + h * 260;
        zagHits.push({ ...tgt, when, n: ev.n, max: ev.max, first: h === 0 });
        if (tgt.uid != null) at.set(tgt.uid, Math.max(at.get(tgt.uid) || 0, when + 330));
        h++;
      }
      zT += Math.max(1, h) * 260 + 300;
    });
    for (const z of zagHits) setTimeout(() => {
      const el = z.uid != null ? elOf(keyOf(z.uid)) : wallOf(z.wall);
      const r = el ? el.getBoundingClientRect() : (z.uid != null && rects.get(z.uid));
      if (r) zagladaBurst(r, z);
    }, z.when);
    let drawIdx = 0;
    const deckRect = (seatOf) => { const d = document.querySelector('.deck-pile.' + (seatOf === seat ? 'me' : 'opp')); return d ? d.getBoundingClientRect() : null; };
    const handRect = (seatOf) => { const el = seatOf === seat ? document.querySelector('#game-bottom .hand') : document.querySelector('#game-top'); return el ? el.getBoundingClientRect() : null; };
    for (const ev of events || []) {
      if (ev.k === 'draw') {
        const d = deckRect(ev.seat), h = handRect(ev.seat);
        const land = () => { const hand = document.querySelector(ev.seat === seat ? '#game-bottom .hand' : '#game-top'); const c = hand && hand.lastElementChild; if (c && c.animate) c.animate([{ transform: 'translateY(-18px) scale(.85)', opacity: 0 }, { transform: 'translateY(0) scale(1.04)', opacity: 1 }, { transform: 'none' }], { duration: 360, easing: 'ease-out' }); };
        flyCard(d, h, (drawIdx++) * 150, land);
      }
      if (ev.k === 'shuffle') {
        const d = document.querySelector('.deck-pile.' + (ev.seat === seat ? 'me' : 'opp'));
        const src = ev.uid != null ? nodeOf(ev.uid) : null;
        const from = src ? src.getBoundingClientRect() : null;
        const wob = () => { if (d) d.animate([{ transform: 'rotate(-5deg) scale(1.04)' }, { transform: 'rotate(5deg) scale(1.04)' }, { transform: 'rotate(0)' }], { duration: 420 }); };
        for (let i = 0; i < (ev.n || 1); i++) flyCard(from, deckRect(ev.seat), i * 160, i === (ev.n || 1) - 1 ? wob : null);
      }
      if (ev.k === 'trap') { const n = nodeOf(ev.uid); const d = deckRect(ev.seat); if (n) { const to = n.getBoundingClientRect(); flyCard(d, to, 0); n.classList.add('trap-hit'); setTimeout(() => n.classList.remove('trap-hit'), 600); } }
    }
    const keyOf = (uid) => { const t = uid != null ? unitById(uid) : null; return t && t.tower ? 'w' + t.owner : uid; };
    const elOf = (key) => (typeof key === 'string' ? wallOf(Number(key.slice(1))) : nodeOf(key));
    for (const ev of events || []) {
      if (ev.k === 'attack') {
        setTimeout(() => {
          const from = nodeOf(ev.from);
          const toEl = ev.to != null ? elOf(keyOf(ev.to)) : null;
          const r = toEl ? toEl.getBoundingClientRect() : (ev.to != null && rects.get(ev.to));
          if (!from || !r) return;
          const tc = centerOf(r);
          if (ev.ranged) shoot(from, tc); else lunge(from, tc);
        }, ev.counter ? 260 : 0);
      }
      if (ev.k === 'dmg') { window.Anim.impact(nodeOf(ev.uid), ev.n, at.get(ev.uid) || 0); setTimeout(() => sfx('hit'), at.get(ev.uid) || 0); }
      if (ev.k === 'wall') {
        setTimeout(() => {
          floatText(wallOf(ev.seat), '-' + ev.n, 'wall');
          sfx('wall');
        }, at.get('w' + ev.seat) || 0);
      }
      if (ev.k === 'spell') {
        const sch = (cardDef(ev.cid) || {}).school;
        const from = ev.seat === seat ? document.querySelector('#game-bottom .hand') : document.querySelector('#game-top');
        const board = document.getElementById('board');
        // Cel: pierwsza jednostka trafiona przez to zaklęcie; bez celu kula leci w środek planszy.
        let targetEl = null;
        for (let j = events.indexOf(ev) + 1; j < events.length && events[j].k !== 'spell'; j++) {
          if (events[j].k === 'dmg') { targetEl = nodeOf(events[j].uid); if (targetEl) break; }
        }
        const to = targetEl || board;
        if (from && to) { window.Anim.flash(sch); window.Anim.spell(sch, from.getBoundingClientRect(), to.getBoundingClientRect(), { power: 1.1 }); }
      }
      if (ev.k === 'turn') sfx('turn');
      if (ev.k === 'play') sfx('play');
    }
    for (const [key, ms] of at) setTimeout(() => hitFlash(elOf(key)), ms);
    for (const g of ghosts) { setTimeout(() => showDeath(g), at.get(g.uid) || 0); window.Anim.death(g.rect, at.get(g.uid) || 0); }
  }

  // Epickie efekty pogody: wstrząs, napis i błysk rzędu.
  function showBanner(text, ms = 1500) {
    const b = $('#banner');
    b.textContent = text;
    b.classList.remove('hidden');
    b.style.animation = 'none';
    void b.offsetWidth;
    b.style.animation = '';
    clearTimeout(bannerTimer);
    if (ms) bannerTimer = setTimeout(() => b.classList.add('hidden'), ms);
  }

  let holdTimer = null, pendingView = null, warnedTurn = -1;
  // Znacznik cmentarza: klik otwiera listę, a najechanie pokazuje jego karty (widok podaje cmentarz jako listę id kart).
  function gyTag(title, pile, who) {
    const el = E('span', { class: 'htag gold gy-pill', title, style: 'cursor:pointer', 'data-cids': pile.join(','), text: `☠ ${pile.length}`, onclick: () => showGy(who) });
    bindPreview(el);
    return el;
  }
  // Licznik Zagład (10. Zagłada = przegrana); widoczny dopiero po pierwszej.
  function zagTag(n, title) {
    if (!n) return null;
    const max = (V.zaglada && V.zaglada.max) || 10;
    return E('span', { class: 'htag zag-pill' + (n >= max - 2 ? ' danger' : ''), title: `${title} (przy ${max}. – przegrana)`, text: `🌑 ${n}/${max}` });
  }
  // Zagłada: mroczny wybuch tylko na trafionym celu – ciemna kula, zasysany dym, pierścień i numer Zagłady.
  function zagladaBurst(r, z) {
    const size = Math.max(90, Math.min(220, Math.max(r.width, r.height) * 1.5));
    const fx = E('div', { class: 'zg-burst' });
    fx.style.left = (r.left + r.width / 2) + 'px';
    fx.style.top = (r.top + r.height / 2) + 'px';
    fx.style.setProperty('--s', size + 'px');
    fx.style.setProperty('--k', (size / 22).toFixed(2));
    fx.append(E('div', { class: 'zgb-dark' }), E('div', { class: 'zgb-ring' }));
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * Math.PI * 2 + Math.random() * 0.5;
      const d = size * (0.7 + Math.random() * 0.4);
      const w = E('span', { class: 'zgb-wisp' });
      w.style.setProperty('--dx', (Math.cos(a) * d).toFixed(0) + 'px');
      w.style.setProperty('--dy', (Math.sin(a) * d).toFixed(0) + 'px');
      fx.append(w);
    }
    fx.append(E('div', { class: 'zgb-num', text: String(z.n) }));
    if (z.first) fx.append(E('div', { class: 'zgb-txt', text: `Zagłada ${z.n}/${z.max}` }));
    document.body.append(fx);
    setTimeout(() => fx.remove(), 1100);
  }
  function showTurnWarn() {
    const host = document.getElementById('screen-game');
    if (!host) return;
    removeTurnWarn(false);
    const w = E('div', { id: 'turn-warn' }, E('div', { class: 'tw-bar' }, E('i')));
    host.append(w);
  }
  // Zanikanie paska (przy zmianie tury albo po czasie); nie zostaje na ekranie w następnej turze.
  function removeTurnWarn(animated = true) {
    document.querySelectorAll('#turn-warn').forEach(n => {
      if (!animated) { n.remove(); return; }
      n.classList.add('out');
      setTimeout(() => n.remove(), 450);
    });
  }
  function startClock() {
    clearInterval(clock);
    clock = setInterval(() => {
      const t = $('#timer');
      if (!t || !V) return;
      if (V.phase !== 'play') { t.textContent = ''; return; }
      const left = timeLeft();
      t.textContent = `⏱ ${left} s`;
      t.classList.toggle('low', left <= 15);
      const twn = document.querySelector('#turn-warn .tw-num');
      if (twn && left > 0) twn.textContent = String(left);
      if (left <= 10 && left > 0 && V.active === seat && V.phase === 'play' && warnedTurn !== V.turnNo) { warnedTurn = V.turnNo; showTurnWarn(); }
    }, 500);
  }

  // ---------- API dla app.js ----------
  // Prawy przycisk myszy na ekranie gry: anuluje wybraną kartę, przeciąganie albo zaznaczenie jednostek.
  function onContextMenu(e) {
    const scr = document.getElementById('screen-game');
    if (!C || !scr || scr.classList.contains('hidden')) return;
    if (!scr.contains(e.target) && !e.target.closest('.modal, #modal')) return;
    if (!build && !sel && !drag) return;
    e.preventDefault();
    if (drag) onDragCancel();
    if (build) { if (C.closeModal) C.closeModal(); cancelBuild(); }
    else { sel = null; render(); }
  }
  document.addEventListener('contextmenu', onContextMenu);
  window.Board = {
    start(ctx) {
      C = ctx;
      seat = ctx.seat;
      oppBot = !!(ctx.opp && ctx.opp.bot);
      V = ctx.view;
      sel = null; build = null; groupMode = false; mullBusy = false; orderOpen = false; orderPick = null; overShown = false;
      turnNo = V.turnNo; turnStartedAt = Date.now();
      $('#banner').classList.add('hidden');
      window.Art.setMeadow();
      if (window.Decor) window.Decor.ambient();
      startClock();
      render();
      if (V.phase === 'play' && V.active === seat) showBanner('TWOJA TURA');
    },
    update(view, events) {
      if (!C) return;
      if (holdTimer) { clearTimeout(holdTimer); holdTimer = null; if (pendingView) V = pendingView; pendingView = null; }
      const prevActive = V ? V.active : -1;
      const oldWeather = V ? V.weather : null;
      const oldView = V;
      const oldCid = new Map();
      if (V) for (const row of V.rows) for (const u of row.units) oldCid.set(u.uid, u.cid);
      const nameOf = (uid) => { const c = oldCid.get(uid) || (unitById(uid) || {}).cid; return c ? cardName(c) : '?'; };
      const cidOf = (uid) => oldCid.get(uid) || (unitById(uid) || {}).cid || null;
      for (const it of histEntries(events, nameOf, cidOf)) historyItems.push(it);
      if (historyItems.length > 60) historyItems.splice(0, historyItems.length - 60);
      const rects = snapshotRects();
      const ghosts = collectGhosts(events);
      const hold = !!oldView && (events || []).some(ev => ev.k === 'dmg' || ev.k === 'die');
      V = hold ? oldView : view;
      pendingView = hold ? view : null;
      if (view.turnNo !== turnNo) { turnNo = view.turnNo; turnStartedAt = Date.now(); removeTurnWarn(true); }
      if (view.active !== prevActive && view.phase === 'play') {
        if (view.active === seat) showBanner('TWOJA TURA');
        else showBanner('TURA PRZECIWNIKA', 1100);
      }
      if (oldWeather) {
        view.weather.forEach((w, r) => {
          const was = oldWeather[r] || [];
          if (w.includes('fire') && !was.includes('fire')) epicWeather('fire', r);
          if (w.includes('water') && !was.includes('water')) epicWeather('water', r);
        });
      }
      newUids = new Set();
      for (const ev of events || []) if (ev.k === 'play' || ev.k === 'summon') newUids.add(ev.uid);
      for (const ev of events || []) {
        if (ev.k === 'capture') C.toast(`Przejęto rząd ${ev.row + 1}`);
        if (ev.k === 'reveal' && ev.seat === seat) C.toast('Podgląd talii: ' + ev.cards.map(cid => cardDef(cid).name).join(', '));
      }
      mullBusy = false;
      if (sel && !unitById(sel.uid)) sel = null;
      if (build && (!myTurn() || (build.kind === 'play' && build.h >= me().hand.length))) build = null;
      render();
      playFx(events || [], ghosts, rects);
      setTimeout(() => { hits.clear(); newUids = new Set(); }, 700);
      if (hold) {
        for (const ev of events || []) if (ev.k === 'die') { const n = nodeOf(ev.uid); if (n) setTimeout(() => { n.style.visibility = 'hidden'; }, 380); }
        holdTimer = setTimeout(() => {
          holdTimer = null;
          const next = pendingView; pendingView = null;
          if (!next) return;
          V = next;
          render();
          popChanges(oldView, next);
        }, 650);
      }
    },
    over(view, winner, you) {
      if (!C) return;
      V = view;
      sel = null; build = null;
      render();
      if (overShown) return;
      overShown = true;
      sfx(winner === you ? 'turn' : 'wall');
      showBanner(winner === you ? 'ZWYCIĘSTWO!' : 'PORAŻKA', 0);
    },
    error(msg) {
      if (/Teraz nie jest|Za mało|zasięg|Nie możesz|Brak|Ten rząd|już działała|Czekamy/.test(msg)) sel = null;
      render();
    },
    emote(sd, key) { emoteLocal(sd, key); },
    showGy,
  };
})();
