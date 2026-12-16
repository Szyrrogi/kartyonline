// Aplikacja przeglądarkowa: logowanie (tylko nazwa), menu, talie, sklep, kolekcja, połączenie z serwerem.
(function () {
  'use strict';
  const R = window.RULES;
  const $ = (s) => document.querySelector(s);
  const BASE_KEY = 'kartyonline.v1';   // zapis gościa; każde konto ma własny klucz (BASE_KEY.login)
  const TOKEN_KEY = 'kartyonline.token';
  const LOGIN_KEY = 'kartyonline.login';
  const AUTH_KEY = 'kartyonline.auth';  // zapamiętane logowanie na konto
  let KEY = BASE_KEY;
  const DB = {};
  let CARDS = [];
  let store = null;
  let ws = null;
  let inGame = false;
  let lobbyMode = null;
  let FR = null;             // ostatni stan znajomych z serwera
  let myLp = null;           // punkty rankingowe zalogowanego konta (null = brak konta)
  function setLp(lp) { myLp = typeof lp === 'number' ? lp : null; renderLp(); }
  function renderLp() {
    const wrap = $('#m-lp-wrap');
    if (!wrap) return;
    wrap.classList.toggle('hidden', myLp == null);
    $('#m-lp').textContent = myLp == null ? '–' : String(myLp);
  }
  let incomingId = null;     // id wyzwania, na które czekamy na odpowiedź
  let pendingAuth = null;    // 'login' | 'register' – tryb wysłanego logowania
  let pendingAuthMsg = null; // logowanie wysłane zanim połączenie się otworzyło
  let authMode = 'login';
  let STARTERS = [];        // talie startowe (dla gości)
  let guestDeck = null;     // wybrana talia startowa gościa

  // ---------- pomocnicze ----------
  function toast(text) {
    const t = $('#toast');
    t.textContent = text;
    t.classList.remove('hidden');
    clearTimeout(toast.h);
    toast.h = setTimeout(() => t.classList.add('hidden'), 3200);
  }
  function showScreen(id) {
    for (const s of document.querySelectorAll('.screen')) s.classList.add('hidden');
    $('#screen-' + id).classList.remove('hidden');
    refreshTop();
    if (id !== 'game') inGame = false;
  }
  function openModal(node) {
    const box = $('#modal-box');
    box.innerHTML = '';
    box.appendChild(node);
    $('#modal').classList.remove('hidden');
  }
  function closeModal() { $('#modal').classList.add('hidden'); }
  $('#modal').addEventListener('click', (e) => { if (e.target.id === 'modal') closeModal(); });

  function el(tag, props = {}, ...kids) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k === 'class') n.className = v;
      else if (k === 'text') n.textContent = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else if (v !== undefined && v !== null) n.setAttribute(k, v);
    }
    for (const kid of kids) if (kid != null) n.append(kid);
    return n;
  }

  // Słowa kluczowe w opisie karty pogrubiamy (najdłuższe najpierw, żeby "Nieograniczony ruch" nie rozpadło się na części).
  const KEYWORDS = ['Nieograniczony ruch', 'Odporny na ataki z dystansu', 'Kontratak strzelecki', 'Atak z dystansu', 'Ataki dystansowe', 'Atak dystansowy',
    'Ruchliwość', 'Ukrycie', 'Tchórz', 'Ewoluuj', 'Ochrona', 'Ochronę', 'Wodnik', 'Moc zaklęć', 'Sztorm', 'sztorm', 'Odporny na podpalone pola', 'Kradzież życia', 'Weteran', 'Położenie', 'Moc specjalna', 'Pasywna', 'Przeładowanie', 'Zasięg', 'Ataki z dystansu'];
  // Odmiana w tekście karty -> hasło podstawowe (w panelu słów kluczowych zawsze mianownik).
  const KW_CANON = { 'Ochronę': 'Ochrona', 'sztorm': 'Sztorm' };
  const KW_RE = new RegExp('(' + KEYWORDS.map(k => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + ')', 'g');
  // Odmiana po liczbie: 1 karta, 2–4 karty, 5+ kart (i tak samo „punkt”).
  const PLURAL = [[/^(\s*)(karty|kart|kartę|karta)\b/, ['kartę', 'karty', 'kart']], [/^(\s*)(punkty|punktów|punkt)\b/, ['punkt', 'punkty', 'punktów']]];
  function plForm(n, forms) { if (n === 1) return forms[0]; const d = n % 10, dd = n % 100; return d >= 2 && d <= 4 && (dd < 12 || dd > 14) ? forms[1] : forms[2]; }
  // Tekst z Mocą zaklęć: każda liczba w **…** rośnie o sp; zwraca listę [tekst, czyLiczba, czyZmieniona].
  function spParts(text, sp) {
    const out = [];
    const segs = String(text || '').split(/\*\*(.+?)\*\*/);
    for (let j = 0; j < segs.length; j++) {
      let seg = segs[j];
      if (j % 2 === 1) {
        const n = Number(seg);
        const up = sp > 0 && Number.isFinite(n);
        const v = up ? n + sp : n;
        out.push([up ? String(v) : seg, true, up]);
        if (up && j + 1 < segs.length) {
          for (const [re, forms] of PLURAL) { const m = segs[j + 1].match(re); if (m) { segs[j + 1] = m[1] + plForm(v, forms) + segs[j + 1].slice(m[0].length); break; } }
        }
      } else if (seg) out.push([seg, false, false]);
    }
    return out;
  }
  function spText(text, sp) { return spParts(text, sp).map(p => p[0]).join(''); }
  function rich(text, sp) {
    const frag = document.createDocumentFragment();
    // Liczby zmieniane mocą zaklęć pogrubiamy na złoto.
    String(text || '').split(KW_RE).forEach((part, i) => {
      if (!part) return;
      if (i % 2 === 1) { frag.append(el('b', { class: 'kw', text: part })); return; }
      // Zagłada (każda odmiana) jest słowem kluczowym: pogrubiona.
      part.split(/(zagład[a-ząćęłńóśźż]*)/i).forEach((z, k) => {
        if (!z) return;
        if (k % 2 === 1) { frag.append(el('b', { class: 'kw', text: z })); return; }
        for (const [seg, isNum, up] of spParts(z, sp)) {
          frag.append(isNum ? el('b', { class: 'pw-num' + (up ? ' sp-up' : ''), text: seg }) : document.createTextNode(seg));
        }
      });
    });
    return frag;
  }

  // Wyjaśnienia słów kluczowych – pokazywane po prawej stronie dużego podglądu karty.
  const KW_INFO = {
    'Ewoluuj': 'Jednostka zamienia się w losową jednostkę o koszcie o 1 większym.',
    'Nieograniczony ruch': 'Jednostka może przesunąć się dowolnie daleko w jednej turze, a nie tylko o jeden rząd.',
    'Ruchliwość': 'Od tury po wystawieniu ta jednostka musi ruszyć się w każdej Twojej turze. Jeśli się nie ruszy, ginie na koniec tury.',
    'Atak z dystansu': 'Sięga o jeden rząd dalej i nie dostaje kontrataku od celu.',
    'Ataki z dystansu': 'Sięga o jeden rząd dalej i nie dostaje kontrataku od celu.',
    'Ataki dystansowe': 'Atak z dystansu: sięga o jeden rząd dalej i nie dostaje kontrataku.',
    'Atak dystansowy': 'Atak z dystansu: sięga o jeden rząd dalej i nie dostaje kontrataku.',
    'Kontratak strzelecki': 'Gdy zostanie zaatakowana, odpowiada strzałem nawet na atak z dystansu.',
    'Odporny na ataki z dystansu': 'Nie można jej zranić atakiem z dystansu.',
    'Tchórz': 'Gdy jest sama w rzędzie albo tylko z innymi Tchórzami, cofa się o jeden rząd w stronę Twojego muru (jeśli może).',
    'Weteran': 'Efekt uruchamia się po śmierci tej jednostki.',
    'Ukrycie': 'Przeciwnik nie może atakować tej jednostki ani wybierać jej na cel efektów, dopóki ona sama nie zaatakuje. Losowe efekty (np. Zagłada) nadal mogą ją trafić.',
    'Położenie': 'Efekt uruchamia się, gdy jednostka zostaje wystawiona na pole bitwy.',
    'Moc specjalna': 'Aktywna zdolność: uruchamiasz ją kulą przy jednostce, zużywa jej akcję w turze.',
    'Pasywna': 'Efekt działa stale, bez aktywowania.',
    'Przeładowanie': 'Mocniejsza wersja efektu. Aktywna od zagrania Profesora do końca gry.',
    'Zasięg': 'Zwiększa zasięg ataku z dystansu o jeden rząd.',
    'Ochrona': 'Blokuje następne punkty obrażeń, jakie otrzyma jednostka.',
    'Moc zaklęć': 'Zwiększa pogrubione liczby na zaklęciach i efektach o tyle, ile wynosi moc zaklęć.',
    'Kradzież życia': 'Zadane przez tę jednostkę obrażenia leczą ją o tyle samo (zmniejszają jej obrażenia w ataku).',
    'Odporny na podpalone pola': 'Nie otrzymuje obrażeń od podpalonego rzędu (efekt ognia).',
    'Sztorm': 'Efekt wody na rzędzie: jednostki w nim dostają -1/-1 (Wodnik N: +N/+N).',
    'Wodnik': 'Wodnik N: gdy jej rząd jest zalany sztormem (efekt wody), ta jednostka dostaje +N/+N zamiast -1/-1.',
  };
  // Panel z prostokątami: każde słowo kluczowe z opisu karty z wyjaśnieniem.
  // Zagłada działa na przeciwnika i rośnie z każdym rzuceniem; 10. kończy grę.
  const ZAGLADA_INFO = 'Każda kolejna Zagłada na przeciwnika jest silniejsza: N-ta Zagłada zadaje N razy po N punktów obrażeń – każde trafienie w losową jednostkę wroga albo w jego mur. Gracz trafiony 10. Zagładą przegrywa grę.';
  function keywordPanel(text) {
    const found = [...new Set(String(text || '').match(KW_RE) || [])];
    const box = el('div', { class: 'kw-panel' });
    const seen = new Set();
    for (const raw of found) {
      const k = KW_CANON[raw] || raw;
      if (!KW_INFO[k] || seen.has(k)) continue;
      seen.add(k);
      box.append(el('div', { class: 'kw-box' }, el('b', { text: k }), el('span', { text: KW_INFO[k] })));
    }
    if (/zagład/i.test(String(text || ''))) box.append(el('div', { class: 'kw-box' }, el('b', { text: 'Zagłada' }), el('span', { text: ZAGLADA_INFO })));
    if (!box.childElementCount) box.style.display = 'none'; // brak słów kluczowych – bez pustej kolumny
    return box;
  }

  // Stały wybór wariantu obramówki z id karty (ta sama karta zawsze ma tę samą ramkę).
  function frameHash(id) { let h = 0; for (const ch of String(id)) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return h; }

  // Karta jako element DOM. opts: {small, count, cost, orb, onclick, dim, sel}
  function cardEl(cid, opts = {}) {
    const c = DB[cid];
    if (!c) return el('div', { class: 'card', text: '?' });
    const rar = R.rarityOf(c);
    const cls = ['card', 'r' + rar];
    if (rar >= 2) cls.push('fv' + (frameHash(c.id) % 3)); // różne obramówki dla rzadkich i legendarnych
    if (c.type === 'spell') cls.push('spell');
    if (c.todo || c.partial) cls.push('todo');
    if (opts.small) cls.push('small');
    if (opts.orb) cls.push('orb');
    if (opts.dim) cls.push('dim');
    if (opts.sel) cls.push('sel');
    if (opts.onclick) cls.push('clickable');
    const color = c.type === 'spell' ? R.SCHOOL_COLORS[c.school] : R.FACTION_COLORS[c.faction];
    const kind = c.type === 'spell'
      ? `${c.school ? R.SCHOOLS[c.school] : ""}`
      : (c.tags && c.tags.length ? c.tags.join(', ') : '');
    const node = el('div', { class: cls.join(' '), title: `${c.name}\n${spText(c.text, opts.sp)}` },
      el('div', { class: 'fbar', style: `background:${color || '#888'}` }),
      el('div', { class: 'cost', text: String(opts.cost != null ? opts.cost : c.cost) }),
      opts.count != null ? el('div', { class: 'count', text: '×' + opts.count }) : null,
      window.Art.artNode(c, 'art'),
      opts.lvl > 1 ? el('div', { class: 'lvl-badge', text: `Żywiołak za ${opts.lvl}` }) : null,
      el('div', { class: 'name fit', text: c.name }),
      el('div', { class: 'kind', text: kind }),
      opts.small ? null : el('div', { class: 'text fit' }, el('span', {}, rich(c.text, opts.sp))),
      c.type === 'unit'
        ? el('div', { class: 'stats' }, el('span', { class: 'atk', text: String(opts.atk != null ? opts.atk : c.atk) }), el('span', { class: 'hp', text: String(opts.hp != null ? opts.hp : c.hp) }))
        : null,
    );
    node.dataset.cid = c.id;
    // obramówka SVG (legenda, rzadka, zwykła, szkoła magii) pod treścią karty
    if (window.Frames) node.insertAdjacentHTML('afterbegin', window.Frames.svgFor(c, frameHash(c.id)));
    node.classList.add('fr');
    node.classList.add('tilt');
    node.style.setProperty('--fc', color || '#8e7d5b');
    if (opts.onclick) node.addEventListener('click', opts.onclick);
    return node;
  }

  // ---------- zapis lokalny (bez kont) ----------
  function newStore() {
    return {
      name: '', gold: R.START_GOLD, dust: 0,
      collection: R.startCollection(DB),
      decks: [], defaultDeck: null,
    };
  }
  function loadStore() {
    let s = null;
    try { s = JSON.parse(localStorage.getItem(KEY)); } catch (e) { s = null; }
    if (!s || typeof s !== 'object') s = newStore();
    const base = newStore();
    for (const k of Object.keys(base)) if (s[k] === undefined) s[k] = base[k];
    // karty usunięte z gry znikają z kolekcji i z zapisanych talii
    const known = (id) => DB[id] && !DB[id].hidden;
    if (CARDS.length) for (const id of Object.keys(s.collection || {})) if (!known(id)) delete s.collection[id];
    if (CARDS.length) for (const d of s.decks || []) { d.cards = (d.cards || []).filter(known); if (d.orb && !known(d.orb)) d.orb = null; }
    // nowe karty w aktualizacji dostają pełną liczbę kopii
    for (const c of CARDS) if (!c.hidden && s.collection[c.id] === undefined) s.collection[c.id] = R.limitOf(c);
    store = s;
  }
  function saveStore() { localStorage.setItem(KEY, JSON.stringify(store)); }

  // ---------- konto ----------
  const isAccount = () => !!localStorage.getItem(LOGIN_KEY);
  const keyFor = (login) => (login ? BASE_KEY + '.' + login.toLowerCase() : BASE_KEY);
  // Przełącza zapis na konto. Przy rejestracji nowe konto dziedziczy zbiory z tej przeglądarki (gościa).
  function useAccount(login, inherit) {
    const guest = inherit ? JSON.parse(JSON.stringify(store)) : null;
    if (login) localStorage.setItem(LOGIN_KEY, login); else localStorage.removeItem(LOGIN_KEY);
    KEY = keyFor(login);
    const existed = localStorage.getItem(KEY) !== null;
    loadStore();
    if (login && guest && !existed) store = guest;
    if (login) store.name = login;
    saveStore();
  }
  // Ekran logowania dla gościa (z menu albo z profilu).
  function goLogin() {
    closeModal();
    setAuthMode('login');
    showScreen('login');
    $('#name-input').value = store.name || '';
  }
  function setAvatarLocal(cid) { store.avatar = cid || null; saveStore(); renderAvatar(); }
  function renderAvatar() {
    const box = $('#m-avatar');
    if (!box || !store) return;
    box.innerHTML = '';
    const c = store.avatar ? DB[store.avatar] : null;
    if (c) box.append(window.Art.artNode(c, 'avatar-art')); else box.textContent = '⚔️';
  }
  function avatarBubble(cid) {
    const c = cid ? DB[cid] : null;
    return c ? window.Art.artNode(c, 'fr-avatar') : el('div', { class: 'fr-avatar', text: '⚔️' });
  }

  // ---------- połączenie ----------
  function connect() {
    if (ws && (ws.readyState === 0 || ws.readyState === 1)) return;
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    ws = new WebSocket(`${proto}://${location.host}/ws`);
    ws.onopen = () => {
      $('#conn').textContent = 'online';
      ws.send(JSON.stringify({ t: 'hello', name: store.name || 'Gracz', token: sessionStorage.getItem(TOKEN_KEY) || undefined, auth: localStorage.getItem(AUTH_KEY) || undefined }));
      if (pendingAuthMsg) { ws.send(JSON.stringify(pendingAuthMsg)); pendingAuthMsg = null; }
    };
    ws.onclose = () => {
      $('#conn').textContent = 'brak połączenia – ponawiam…';
      setTimeout(connect, 2000);
    };
    ws.onmessage = (e) => {
      let m;
      try { m = JSON.parse(e.data); } catch (err) { return; }
      onMsg(m);
    };
  }
  function send(m) {
    if (ws && ws.readyState === 1) ws.send(JSON.stringify(m));
    else toast('Brak połączenia z serwerem');
  }
  function sendAction(action) { send({ t: 'action', action }); }

  function onMsg(m) {
    switch (m.t) {
      case 'welcome':
        sessionStorage.setItem(TOKEN_KEY, m.token);
        if (m.login) {
          if (m.login !== localStorage.getItem(LOGIN_KEY)) useAccount(m.login, false);
          if (m.avatar !== undefined) setAvatarLocal(m.avatar);
          setLp(m.lp);
        } else if (isAccount()) {
          // zapamiętane logowanie wygasło na serwerze
          localStorage.removeItem(AUTH_KEY);
          useAccount(null, false);
          toast('Sesja wygasła – zaloguj się ponownie');
          showScreen('login');
        }
        break;
      case 'account':
        if (m.authToken) {
          localStorage.setItem(AUTH_KEY, m.authToken);
          const inherit = pendingAuth === 'register';
          pendingAuth = null;
          useAccount(m.login, inherit);
          setAvatarLocal(m.avatar);
          setLp(m.lp);
          showScreen('menu');
          refreshMenu();
        } else if (m.avatar !== undefined) {
          setAvatarLocal(m.avatar);
          if (!m.login) setLp(null);
        }
        break;
      case 'rating': {
        setLp(m.lp);
        const sign = m.delta > 0 ? '+' : '';
        toast(`${m.win ? 'Wygrana' : 'Przegrana'} rankingowa: ${sign}${m.delta} LP (masz ${m.lp})`);
        break;
      }
      case 'friends':
        FR = m;
        if (!$('#screen-friends').classList.contains('hidden')) renderFriends();
        break;
      case 'info':
        toast(m.msg);
        break;
      case 'challenge':
        showChallenge(m);
        break;
      case 'challengeSent':
        lobbyMode = 'challenge';
        $('#lobby-title').textContent = 'Wyzwanie wysłane';
        $('#lobby-text').textContent = `Czekasz, aż ${m.to} przyjmie wyzwanie (do ${Math.round(m.ms / 1000)} s).`;
        $('#lobby-code').classList.add('hidden');
        $('#join-box').classList.add('hidden');
        showScreen('lobby');
        break;
      case 'challengeEnd':
        toast(m.msg);
        if (incomingId) { incomingId = null; closeModal(); }
        if (lobbyMode === 'challenge') { lobbyMode = null; showScreen('friends'); renderFriends(); }
        break;
      case 'spectate':
        startGame(m, true);
        break;
      case 'unwatched':
        break;
      case 'queued':
        lobbyMode = 'queue';
        $('#lobby-title').textContent = m.ranked ? 'Gra rankingowa – szukanie…' : 'Szukanie przeciwnika…';
        $('#lobby-text').textContent = m.ranked ? 'Szukamy przeciwnika z konta na ranking.' : 'Jak tylko ktoś dołączy do kolejki, gra się zacznie.';
        $('#lobby-code').classList.add('hidden');
        $('#join-box').classList.add('hidden');
        showScreen('lobby');
        break;
      case 'room':
        lobbyMode = 'room';
        $('#lobby-title').textContent = 'Twój pokój';
        $('#lobby-text').textContent = 'Podaj ten kod drugiemu graczowi (albo dołącz do jego pokoju poniżej).';
        $('#lobby-code').textContent = m.code;
        $('#lobby-code').classList.remove('hidden');
        $('#join-box').classList.remove('hidden');
        showScreen('lobby');
        break;
      case 'cancelled':
        showScreen('menu');
        break;
      case 'match':
        startGame(m);
        break;
      case 'emote':
        if (inGame) window.Board.emote(m.seat, m.key);
        break;
      case 'state':
        if (inGame) window.Board.update(m.view, m.events);
        questEvents(m.events);
        break;
      case 'over':
        if (inGame) window.Board.over(m.view, m.winner, m.you);
        questGameEnd(m.winner === m.you);
        break;
      case 'sos':
        showSplitSteal(m);
        break;
      case 'sosResult':
        splitStealResult(m);
        break;
      case 'opp_status':
        toast(m.msg);
        break;
      case 'error':
        pendingAuth = null;
        toast(m.msg);
        if (inGame) window.Board.error(m.msg);
        break;
      default: break;
    }
  }

  function startGame(m, spectate) {
    inGame = true;
    questCtx = spectate ? null : { seat: m.seat, faction: (findDeck(selectedDeckId()) || {}).faction };
    lobbyMode = null;
    showScreen('game');
    const unwatch = () => send({ t: 'unwatch' });
    window.Board.start({
      seat: m.seat, view: m.view, opp: m.opp || {}, spectator: !!spectate,
      send: spectate ? () => toast('Podgląd – nie możesz grać') : sendAction,
      emote: spectate ? () => {} : (key) => send({ t: 'emote', key }),
      leave: spectate ? unwatch : () => { send({ t: 'action', action: { type: 'surrender' } }); },
      back: spectate
        ? () => { unwatch(); inGame = false; showScreen('friends'); renderFriends(); }
        : () => { inGame = false; showScreen('menu'); refreshMenu(); },
      DB, R, cardEl, el, toast, openModal, closeModal, keywordPanel,
    });
  }

  // ---------- wyzwania ----------
  function showChallenge(m) {
    incomingId = m.id;
    const answer = (accept) => {
      if (accept) {
        const deck = currentDeck();
        if (!deck) return; // brak talii: okno zostaje, można odrzucić
        send({ t: 'challengeReply', id: m.id, accept: true, deck });
      } else send({ t: 'challengeReply', id: m.id, accept: false });
      incomingId = null;
      closeModal();
    };
    openModal(el('div', { class: 'challenge-box' },
      el('h3', { text: 'Wyzwanie na pojedynek!' }),
      el('p', { text: `${m.from} wyzywa Cię na pojedynek. Walczysz domyślną talią z menu.` }),
      el('p', { class: 'muted small', text: `Masz ${Math.round(m.ms / 1000)} s na odpowiedź.` }),
      el('div', { class: 'row' },
        el('button', { class: 'btn gold', text: 'Przyjmij', onclick: () => answer(true) }),
        el('button', { class: 'btn', text: 'Odrzuć', onclick: () => answer(false) }))));
  }
  function challenge(login) {
    const deck = currentDeck();
    if (deck) send({ t: 'challenge', to: login, deck });
  }

  // ---------- znajomi ----------
  function renderFriends() {
    const acc = isAccount();
    const fr = FR || { friends: [], inReq: [], outReq: [] };
    const list = $('#friend-list'), inBox = $('#friend-in'), outBox = $('#friend-out');
    $('#acc-only').classList.toggle('hidden', !acc);
    $('#guest-only').classList.toggle('hidden', acc);
    list.innerHTML = ''; inBox.innerHTML = ''; outBox.innerHTML = '';
    if (!acc) {
      list.append(el('p', { class: 'muted', text: 'Gość nie ma znajomych. Możesz wyzwać gracza po nazwie konta, a na koncie dodawać znajomych i ich oglądać.' }),
        el('button', { class: 'btn gold', text: 'Zaloguj / załóż konto', onclick: goLogin }));
      return;
    }
    for (const login of fr.inReq) {
      inBox.append(el('div', { class: 'fr-row' }, el('b', { text: login }), el('span', { class: 'fr-btns' },
        el('button', { class: 'small-btn', text: 'Przyjmij', onclick: () => send({ t: 'friendAnswer', login, accept: true }) }),
        el('button', { class: 'small-btn', text: 'Odrzuć', onclick: () => send({ t: 'friendAnswer', login, accept: false }) }))));
    }
    if (!fr.inReq.length) inBox.append(el('p', { class: 'muted small', text: 'Brak zaproszeń.' }));
    for (const login of fr.outReq) outBox.append(el('div', { class: 'fr-row' }, el('span', { text: login }), el('span', { class: 'muted small', text: 'czeka' })));
    if (!fr.outReq.length) outBox.append(el('p', { class: 'muted small', text: 'Brak wysłanych.' }));
    if (!fr.friends.length) list.append(el('p', { class: 'muted', text: 'Nie masz jeszcze znajomych. Dodaj kogoś po nazwie konta.' }));
    for (const f of fr.friends) {
      const status = f.inMatch ? 'w grze' : f.online ? 'online' : 'offline';
      const cls = f.inMatch ? 'game' : f.online ? 'online' : '';
      list.append(el('div', { class: 'fr-card' + (f.online ? ' on' : '') },
        avatarBubble(f.avatar),
        el('div', { class: 'fr-info' }, el('b', { text: f.login }), el('span', { class: 'fr-status ' + cls, text: status })),
        el('div', { class: 'fr-btns' },
          el('button', { class: 'small-btn', disabled: f.online && !f.inMatch ? undefined : 'disabled', text: 'Wyzwij', onclick: () => challenge(f.login) }),
          el('button', { class: 'small-btn', disabled: f.inMatch ? undefined : 'disabled', text: 'Oglądaj', onclick: () => send({ t: 'watch', login: f.login }) }),
          el('button', { class: 'small-btn', text: 'Usuń', onclick: () => { if (confirm(`Usunąć ${f.login} ze znajomych?`)) send({ t: 'friendRemove', login: f.login }); } }))));
    }
  }
  function challengeByName() {
    const login = $('#chal-login').value.trim();
    if (!login) return toast('Podaj nazwę konta');
    challenge(login);
  }
  function addFriend() {
    const login = $('#friend-login').value.trim();
    if (!login) return toast('Podaj nazwę konta');
    send({ t: 'friendReq', login });
    $('#friend-login').value = '';
  }

  // ---------- profil: awatar z kart, wylogowanie ----------
  function openProfile() {
    const acc = isAccount();
    const owned = CARDS.filter(c => !c.hidden && (store.collection[c.id] || 0) > 0).sort(cardOrder);
    const pick = (cid) => {
      setAvatarLocal(cid);
      if (acc) send({ t: 'setAvatar', cardId: cid });
      closeModal();
    };
    const grid = el('div', { class: 'av-grid' },
      el('button', { class: 'av-tile av-none' + (!store.avatar ? ' on' : ''), text: 'Brak', onclick: () => pick(null) }));
    for (const c of owned) {
      grid.append(el('button', { class: 'av-tile' + (store.avatar === c.id ? ' on' : ''), title: c.name, onclick: () => pick(c.id) },
        window.Art.artNode(c, 'av-art'), el('span', { class: 'av-name', text: c.name })));
    }
    openModal(el('div', { class: 'profile-box' },
      el('h3', { text: 'Profil' }),
      el('p', { class: 'muted small', text: acc ? `Konto: ${store.name}` : 'Grasz jako gość – bez konta nie ma znajomych.' }),
      el('h4', { text: 'Awatar z Twoich kart' }),
      el('p', { class: 'muted small', text: 'Kliknij kartę, żeby została Twoim awatarem.' }),
      grid,
      el('div', { class: 'row' }, acc
        ? el('button', { class: 'btn', text: 'Wyloguj się', onclick: logout })
        : el('button', { class: 'btn gold', text: 'Zaloguj / załóż konto', onclick: goLogin }))));
  }
  function logout() {
    send({ t: 'logout', auth: localStorage.getItem(AUTH_KEY) });
    localStorage.removeItem(AUTH_KEY);
    useAccount(null, false);
    closeModal();
    inGame = false; lobbyMode = null; FR = null; incomingId = null;
    setAuthMode('login');   // po wylogowaniu formularz wraca do logowania, nie do zakładania konta
    showScreen('login');
    $('#name-input').value = store.name || '';
    $('#acc-pass').value = '';
  }

  // ---------- logowanie / rejestracja ----------
  function setAuthMode(mode) {
    authMode = mode;
    $('#auth-tab-login').classList.toggle('on', mode === 'login');
    $('#auth-tab-reg').classList.toggle('on', mode === 'register');
    $('#btn-acc').textContent = mode === 'login' ? 'Zaloguj się' : 'Załóż konto';
    $('#acc-hint').textContent = mode === 'register'
      ? 'Nazwa: 3–20 liter, cyfr lub _. Hasło: min. 4 znaki. Talie i kolekcja z tej przeglądarki przejdą na nowe konto.'
      : '';
  }
  function submitAuth() {
    const login = $('#acc-login').value.trim();
    const password = $('#acc-pass').value;
    if (!login || !password) return toast('Podaj nazwę i hasło');
    const msg = { t: authMode === 'register' ? 'register' : 'login', login, password };
    pendingAuth = authMode;
    if (ws && ws.readyState === 1) send(msg);
    else { pendingAuthMsg = msg; connect(); }
  }

  // ---------- menu ----------
  // ---------- questy dzienne (zapis w przeglądarce, reset o północy czasu polskiego) ----------
  const todayPL = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Warsaw' }).format(new Date());
  const QUEST_POOL = [
    ...['fire', 'water', 'earth', 'air'].map(s => ({ id: 'spell_' + s, text: `Zagraj 10 zaklęć: ${R.SCHOOLS[s]}`, goal: 10, reward: 50, ev: 'spell', school: s })),
    ...['human', 'necro', 'elf', 'dwarf', 'barb', 'nomad'].map(f => ({ id: 'win_' + f, text: `Wygraj 2 gry talią: ${R.FACTIONS[f]}`, goal: 2, reward: 60, win: f })),
    { id: 'tag_szkielet', text: 'Zagraj 10 szkieletów', goal: 10, reward: 50, ev: 'play', tag: 'Szkielet' },
    { id: 'tag_pirat', text: 'Zagraj 8 piratów', goal: 8, reward: 50, ev: 'play', tag: 'Pirat' },
    { id: 'tag_zwierze', text: 'Zagraj 8 zwierząt', goal: 8, reward: 40, ev: 'play', tag: 'Zwierzę' },
    { id: 'units20', text: 'Zagraj 20 jednostek', goal: 20, reward: 40, ev: 'play' },
    { id: 'spells15', text: 'Zagraj 15 zaklęć', goal: 15, reward: 50, ev: 'spell' },
    { id: 'wins3', text: 'Wygraj 3 gry', goal: 3, reward: 60, win: 'any' },
    { id: 'games4', text: 'Rozegraj 4 gry', goal: 4, reward: 40, game: true },
  ];
  const DAILY_MISSION = { id: 'daily', text: 'Misja dnia: wygraj grę lub rozegraj dwie', goal: 2, reward: 50, mission: true };
  const questDef = (id) => (id === 'daily' ? DAILY_MISSION : QUEST_POOL.find(q => q.id === id));
  function ensureQuests() {
    const day = todayPL();
    if (store.quests && store.quests.date === day && Array.isArray(store.quests.list)) return store.quests;
    const pool = QUEST_POOL.slice();
    const list = [];
    while (list.length < 3 && pool.length) list.push(pool.splice(Math.floor(Math.random() * pool.length), 1)[0].id);
    store.quests = { date: day, list: ['daily', ...list].map(id => ({ id, n: 0, done: false })) };
    saveStore();
    return store.quests;
  }
  function questAdd(match, inc) {
    const qs = ensureQuests();
    let changed = false;
    for (const q of qs.list) {
      const d = questDef(q.id);
      if (!d || q.done) continue;
      const k = inc(d);
      if (!k) continue;
      q.n = Math.min(d.goal, q.n + k);
      changed = true;
      if (q.n >= d.goal) {
        q.done = true;
        store.gold += d.reward;
        toast(`Quest ukończony: ${d.text} (+${d.reward} zł)`);
      }
    }
    if (changed) { saveStore(); refreshTop(); renderQuests(); }
  }
  let questCtx = null; // { seat, faction } bieżącej gry (bez podglądu)
  function questEvents(events) {
    if (!questCtx) return;
    for (const ev of events || []) {
      if (ev.seat !== questCtx.seat || (ev.k !== 'play' && ev.k !== 'spell')) continue;
      const c = DB[ev.cid];
      if (!c) continue;
      questAdd(null, (d) => {
        if (d.ev !== ev.k) return 0;
        if (d.school && c.school !== d.school) return 0;
        if (d.tag && !(c.tags || []).includes(d.tag)) return 0;
        return 1;
      });
    }
  }
  function questGameEnd(won) {
    if (!questCtx) return;
    const f = questCtx.faction;
    questCtx = null;
    questAdd(null, (d) => {
      if (d.mission) return won ? 2 : 1;
      if (d.game) return 1;
      if (d.win) return won && (d.win === 'any' || d.win === f) ? 1 : 0;
      return 0;
    });
  }
  function renderQuests() {
    const box = $('#quest-list');
    if (!box) return;
    const qs = ensureQuests();
    box.innerHTML = '';
    for (const q of qs.list) {
      const d = questDef(q.id);
      if (!d) continue;
      const pct = Math.round(100 * q.n / d.goal);
      box.append(el('div', { class: 'quest' + (q.done ? ' done' : '') + (d.mission ? ' mission' : '') },
        el('div', { class: 'quest-top' }, el('span', { class: 'quest-text', text: d.text }), el('span', { class: 'quest-rew', text: q.done ? '✓' : `+${d.reward} zł` })),
        el('div', { class: 'quest-bar' }, el('i', { style: `width:${pct}%` })),
        el('div', { class: 'quest-n', text: d.mission ? (q.done ? 'Ukończona' : (q.n ? 'Rozegrana 1 gra – jeszcze jedna albo wygrana' : 'Wygraj grę albo rozegraj dwie')) : `${q.n} / ${d.goal}` })));
    }
    const r = $('#quest-reset');
    if (r) r.textContent = 'Nowe questy o północy. Nieukończone przepadają.';
  }

  // ---------- split or steal po walce ----------
  let sosId = null;
  function showSplitSteal(m) {
    sosId = m.id;
    let left = Math.round(m.ms / 1000);
    const timerEl = el('div', { class: 'sos-timer', text: `${left} s` });
    const info = el('p', { class: 'muted small', text: 'Jeśli nic nie wybierzesz, automatycznie dzielisz.' });
    const pick = (v) => {
      if (sosId !== m.id) return;
      send({ t: 'sosPick', id: m.id, pick: v });
      btns.remove();
      info.textContent = v === 'steal' ? 'Wybrałeś: KRADNĘ. Czekasz na przeciwnika…' : 'Wybrałeś: DZIELĘ. Czekasz na przeciwnika…';
    };
    const btns = el('div', { class: 'row sos-btns' },
      el('button', { class: 'btn gold big', text: '🤝 Dzielę', onclick: () => pick('split') }),
      el('button', { class: 'btn big sos-steal', text: '🗡 Kradnę', onclick: () => pick('steal') }));
    openModal(el('div', { class: 'sos-box' },
      el('h3', { text: `Split or steal – pula ${m.pot} złota` }),
      el('p', { text: `Ty i ${m.opp || 'przeciwnik'} wybieracie jednocześnie. Obaj dzielicie: po ${m.pot / 2} zł. Jeden kradnie: kradnący bierze ${m.pot} zł. Obaj kradniecie: nikt nic nie dostaje.` }),
      btns, timerEl, info));
    const iv = setInterval(() => {
      if (sosId !== m.id) { clearInterval(iv); return; }
      left = Math.max(0, left - 1);
      timerEl.textContent = `${left} s`;
      if (!left) clearInterval(iv);
    }, 1000);
  }
  function splitStealResult(m) {
    if (sosId !== m.id) return;
    sosId = null;
    store.gold += m.gold || 0;
    saveStore(); refreshTop();
    const L = { split: 'dzieli', steal: 'kradnie' };
    openModal(el('div', { class: 'sos-box' },
      el('h3', { text: m.gold ? `Dostajesz ${m.gold} złota!` : 'Nic nie dostajesz' }),
      el('p', { text: `Ty: ${L[m.mine]}${m.auto ? ' (automatycznie)' : ''} · przeciwnik: ${L[m.theirs]}` }),
      el('div', { class: 'row' }, el('button', { class: 'btn gold', text: 'OK', onclick: () => closeModal() }))));
  }

  function refreshMenu() {
    $('#m-name').textContent = store.name;
    $('#m-login').classList.toggle('hidden', isAccount());
    renderAvatar();
    renderPreview();
    $('#m-gold').textContent = store.gold;
    $('#m-dust').textContent = store.dust;
    renderLp();
    renderQuests();
    const sel = $('#default-deck');
    sel.innerHTML = '';
    const list = deckSource();
    const cur = isAccount() ? store.defaultDeck : guestDeck;
    if (!list.length) sel.append(el('option', { value: '', text: isAccount() ? '— brak talii, zbuduj ją w Kolekcji —' : '— brak talii startowych —' }));
    for (const d of list) {
      const ok = R.validateDeck(DB, d) === null;
      sel.append(el('option', { value: d.id, text: `${d.name} (${R.FACTIONS[d.faction]}/${R.SCHOOLS[d.school]})${ok ? '' : ' – niepełna'}`, selected: d.id === cur ? 'selected' : undefined }));
    }
  }
  const deckSource = () => (isAccount() ? store.decks : STARTERS);
  const selectedDeckId = () => $('#default-deck').value || (isAccount() ? store.defaultDeck : guestDeck);
  const findDeck = (id) => deckSource().find(x => x.id === id);
  function renderPreview() {
    const box = $('#deck-preview');
    if (!box) return;
    const d = findDeck(selectedDeckId());
    box.innerHTML = '';
    if (!d) { box.append(el('p', { class: 'muted small', text: 'Zbuduj talię w Kolekcji.' })); return; }
    const err = R.validateDeck(DB, d);
    box.append(
      el('div', { class: 'pv-name', text: d.name }),
      el('div', { class: 'pv-sub', text: R.FACTIONS[d.faction] + ' · ' + R.SCHOOLS[d.school] }),
      el('div', { class: 'pv-st ' + (err ? 'bad' : 'ok'), text: err ? 'Niepełna: ' + err : 'Gotowa do gry ✓' }),
      el('div', { class: 'pv-orb', text: d.orb ? 'Wieża magi: ' + (DB[d.orb] ? DB[d.orb].name : '') : '' }));
  }
  function currentDeck() {
    const d = findDeck(selectedDeckId());
    if (!isAccount() && !d) { toast('Brak talii startowych'); return null; }
    if (!d) { toast('Najpierw stwórz talię w Kolekcji.'); showScreen('collection'); startCreate(); return null; }
    const err = R.validateDeck(DB, d);
    if (err) { toast('Talia niepełna: ' + err); showScreen('collection'); editDeck(d.id); return null; }
    return { name: d.name, faction: d.faction, school: d.school, cards: d.cards, orb: d.orb || null };
  }

  function bindMenu() {
    for (const b of document.querySelectorAll('[data-go]')) {
      b.addEventListener('click', () => {
        const go = b.dataset.go;
        if (go === 'bot-easy' || go === 'bot-hard') {
          const deck = currentDeck(); if (deck) send({ t: 'bot', deck, level: go === 'bot-hard' ? 'hard' : 'easy' });
        } else if (go === 'queue') {
          const deck = currentDeck(); if (deck) send({ t: 'queue', deck });
        } else if (go === 'ranked') {
          if (!isAccount()) return toast('Gra rankingowa wymaga konta – zaloguj się');
          const deck = currentDeck(); if (deck) send({ t: 'queue', deck, ranked: true });
        } else if (go === 'room') {
          const deck = currentDeck(); if (deck) send({ t: 'createRoom', deck });
        } else if (go === 'menu') { showScreen('menu'); refreshMenu(); }
        else if (go === 'decks') { showScreen('collection'); deckMode = 'none'; renderCollection(); }
        else if (go === 'shop') { showScreen('shop'); renderShop(); }
        else if (go === 'collection') { showScreen('collection'); renderCollection(); }
        else if (go === 'friends') { showScreen('friends'); renderFriends(); }
        else if (go === 'rules') { showScreen('rules'); renderRules(); }
      });
    }
    $('#default-deck').addEventListener('change', (e) => { if (isAccount()) { store.defaultDeck = e.target.value || null; saveStore(); } else guestDeck = e.target.value || null; renderPreview(); });
    $('#btn-cancel').addEventListener('click', () => {
      if (lobbyMode === 'challenge') { send({ t: 'challengeCancel' }); return; } // serwer odeśle challengeEnd
      send({ t: 'cancel' }); showScreen('menu');
    });
    $('#m-avatar').addEventListener('click', openProfile);
    $('#m-login').addEventListener('click', goLogin);
    $('#auth-tab-login').addEventListener('click', () => setAuthMode('login'));
    $('#auth-tab-reg').addEventListener('click', () => setAuthMode('register'));
    $('#btn-acc').addEventListener('click', submitAuth);
    $('#acc-pass').addEventListener('keydown', (e) => { if (e.key === 'Enter') submitAuth(); });
    $('#btn-friend-add').addEventListener('click', addFriend);
    $('#btn-chal').addEventListener('click', challengeByName);
    $('#chal-login').addEventListener('keydown', (e) => { if (e.key === 'Enter') challengeByName(); });
    $('#friend-login').addEventListener('keydown', (e) => { if (e.key === 'Enter') addFriend(); });
    $('#btn-join').addEventListener('click', () => {
      const code = $('#join-code').value.trim().toUpperCase();
      const deck = currentDeck(); if (!deck || !code) return;
      send({ t: 'joinRoom', code, deck });
    });
    $('#btn-enter').addEventListener('click', enter);
    $('#name-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') enter(); });
  }
  function enter() {
    const name = $('#name-input').value.trim().slice(0, 20);
    if (!name) { toast('Podaj nazwę'); return; }
    if (isAccount()) useAccount(null, false); // gość zawsze na swoim, lokalnym zapisie
    localStorage.removeItem(AUTH_KEY);
    store.name = name;
    saveStore();
    connect();
    showScreen('menu');
    refreshMenu();
  }

  // ---------- talie ----------
  let bd = null; // edytowana talia
  let deckMode = 'none'; // 'none' | 'create' (wybór frakcji i szkoły) | 'edit' (edycja talii)
  let createPick = null;  // wybór w kreatorze nowej talii
  function newDraft() { return { id: null, name: 'Nowa talia', faction: null, school: null, cards: [], orb: null }; }
  function editDeck(id) {
    if (!isAccount()) return toast('Gość nie edytuje talii – to talie startowe');
    const d = store.decks.find(x => x.id === id);
    bd = d ? JSON.parse(JSON.stringify(d)) : newDraft();
    deckMode = 'edit';
    renderDecks();
  }
  // Kreator: frakcja i szkoła jako ikony, potem przycisk "Stwórz talię".
  const FACTION_ICONS = { nomad: '🐪', human: '🛡️', necro: '💀', dwarf: '⛏️', barb: '🪓', elf: '🌿' };
  const SCHOOL_ICONS = { water: '💧', earth: '🪨', fire: '🔥', air: '🌪️' };
  function startCreate() {
    if (!isAccount()) return toast('Talie tworzy się na koncie – załóż je na ekranie logowania');
    createPick = { name: '', faction: null, school: null };
    deckMode = 'create';
    renderDecks();
  }
  function renderCreate() {
    const nameIn = $('#create-name');
    nameIn.value = createPick.name;
    nameIn.oninput = (e) => { createPick.name = e.target.value; updateCreateBtn(); };
    const fb = $('#create-factions'); fb.innerHTML = '';
    for (const [k, v] of Object.entries(R.FACTIONS)) {
      if (!FACTION_ICONS[k]) continue; // neutralne nie są frakcją talii
      fb.append(el('button', { class: 'icon-tile' + (createPick.faction === k ? ' on' : ''), style: '--fc:' + R.FACTION_COLORS[k], onclick: () => { createPick.faction = k; renderCreate(); } },
        el('span', { class: 'icon-big', text: FACTION_ICONS[k] }), el('span', { class: 'icon-name', text: v })));
    }
    const sb = $('#create-schools'); sb.innerHTML = '';
    for (const [k, v] of Object.entries(R.SCHOOLS)) {
      sb.append(el('button', { class: 'icon-tile' + (createPick.school === k ? ' on' : ''), style: '--fc:' + R.SCHOOL_COLORS[k], onclick: () => { createPick.school = k; renderCreate(); } },
        el('span', { class: 'icon-big', text: SCHOOL_ICONS[k] }), el('span', { class: 'icon-name', text: v })));
    }
    updateCreateBtn();
  }
  function updateCreateBtn() {
    const b = $('#btn-create-deck');
    if (b) b.disabled = !(createPick && createPick.name.trim() && createPick.faction && createPick.school);
  }
  function createDeck() {
    bd = { id: null, name: createPick.name.trim().slice(0, 30), faction: createPick.faction, school: createPick.school, cards: [], orb: null };
    deckMode = 'edit';
    renderDecks();
  }
  function deckCounts() {
    const m = {};
    for (const id of bd.cards) m[id] = (m[id] || 0) + 1;
    return m;
  }
  function renderDecks() {
    renderDeckList();
    const isCreate = deckMode === 'create';
    const isEdit = deckMode === 'edit' && bd;
    const inDeck = isCreate || isEdit;
    $('#collection-view').classList.toggle('hidden', inDeck);
    $('#deck-view').classList.toggle('hidden', !inDeck);
    $('#deck-create').classList.toggle('hidden', !isCreate);
    $('#builder').classList.toggle('hidden', !isEdit);
    if (isCreate) renderCreate();
    if (isEdit) renderBuilder();
  }
  function renderDeckList() {
    const list = $('#deck-list');
    list.innerHTML = '';
    $('#btn-new-deck').classList.toggle('hidden', !isAccount());
    if (!isAccount()) {
      list.append(el('p', { class: 'muted small', text: 'Grasz jako gość: dostępne są tylko talie startowe. Własne talie tworzy się na koncie.' }));
      for (const d of STARTERS) {
        list.append(el('div', { class: 'deck-item' },
          el('div', {}, el('b', { text: d.name }), el('small', { text: `${R.FACTIONS[d.faction]} · ${R.SCHOOLS[d.school]} · startowa` }))));
      }
      return;
    }
    if (!store.decks.length) list.append(el('p', { class: 'muted', text: 'Nie masz jeszcze talii.' }));
    for (const d of store.decks) {
      const ok = R.validateDeck(DB, d) === null;
      const item = el('div', { class: 'deck-item' + (bd && bd.id === d.id ? ' on' : '') },
        el('div', {},
          el('b', { text: d.name }),
          el('small', { text: `${R.FACTIONS[d.faction]} · ${R.SCHOOLS[d.school]} · ${ok ? 'gotowa' : 'niepełna'}` })),
        el('button', { text: '✕', title: 'Usuń talię', onclick: (e) => {
          e.stopPropagation();
          if (!confirm(`Usunąć talię „${d.name}”?`)) return;
          store.decks = store.decks.filter(x => x.id !== d.id);
          if (store.defaultDeck === d.id) store.defaultDeck = null;
          saveStore();
          if (bd && bd.id === d.id) { bd = null; deckMode = 'none'; }
          renderDecks();
        } }));
      item.addEventListener('click', () => editDeck(d.id));
      list.append(item);
    }
  }
  function renderBuilder() {
    $('#deck-name').value = bd.name;
    $('#deck-name').oninput = (e) => { bd.name = e.target.value; };
    // frakcje i szkoły
    const fc = $('#faction-chips'); fc.innerHTML = '';
    for (const [k, v] of Object.entries(R.FACTIONS)) {
      fc.append(el('button', { class: 'chip' + (bd.faction === k ? ' on' : ''), text: v, onclick: () => {
        bd.faction = k;
        bd.cards = bd.cards.filter(id => isPoolCard(id));
        renderBuilder();
      } }));
    }
    const sc = $('#school-chips'); sc.innerHTML = '';
    for (const [k, v] of Object.entries(R.SCHOOLS)) {
      sc.append(el('button', { class: 'chip' + (bd.school === k ? ' on' : ''), text: 'Szkoła: ' + v, onclick: () => {
        bd.school = k;
        bd.cards = bd.cards.filter(id => isPoolCard(id));
        if (bd.orb && (!DB[bd.orb] || DB[bd.orb].school !== k)) bd.orb = null;
        renderBuilder();
      } }));
    }
    renderOrbPicker();
    // pula
    renderPool();
    renderDeckCards();
    // status
    const st = $('#deck-status');
    if (!bd.faction || !bd.school) { st.textContent = 'Wybierz frakcję i szkołę magii.'; st.className = 'status'; }
    else {
      const err = bd.cards.length === 20 ? R.validateDeck(DB, bd) : null;
      const ready = bd.cards.length === 20 && err === null;
      st.textContent = ready ? 'Talia gotowa ✓' : (bd.cards.length < 20 ? `Dodaj karty: ${bd.cards.length}/20` : (err || ''));
      st.className = 'status ' + (ready ? 'ok' : 'bad');
    }
    $('#deck-count').textContent = `${bd.cards.length}/20`;
  }
  // Wybór zaklęcia w wieży magi: tylko zaklęcia wybranej szkoły, które posiadasz; kliknięcie wybiera lub zdejmuje.
  let orbQ = '';
  // Lista zaklęć do wyboru w wieży (filtrowana wyszukiwarką); odświeżana bez przebudowy pola szukania.
  function fillOrbList(list) {
    list.innerHTML = '';
    const spells = CARDS.filter(c => !c.hidden && c.type === 'spell' && c.school === bd.school && (store.collection[c.id] || 0) > 0)
      .filter(c => !orbQ || matchWords(c.name + ' ' + (c.text || ''), orbQ))
      .sort((a, b) => a.cost - b.cost || a.name.localeCompare(b.name, 'pl'));
    if (!spells.length) list.append(el('p', { class: 'muted small', text: 'Brak zaklęć pasujących do wyszukiwania.' }));
    for (const c of spells) {
      list.append(cardEl(c.id, { sel: bd.orb === c.id, onclick: () => { bd.orb = c.id; bd.orbOpen = false; renderBuilder(); } }));
    }
  }
  function renderOrbPicker() {
    const box = $('#orb-picker'); box.innerHTML = '';
    if (!bd.school) { box.append(el('p', { class: 'muted small', text: 'Najpierw wybierz szkołę magii.' })); return; }
    const cur = bd.orb ? DB[bd.orb] : null;
    // Po wyborze zaklęcia lista się zwija; „Zmień” otwiera ją ponownie.
    const open = !cur || bd.orbOpen;
    box.append(el('div', { class: 'orb-now' },
      cur ? cardEl(cur.id, {}) : el('div', { class: 'orb-empty', text: 'brak' }),
      el('div', {},
        el('b', { text: cur ? cur.name : 'Nie wybrano zaklęcia' }),
        cur ? el('button', { class: 'small-btn', text: 'Zdejmij', onclick: () => { bd.orb = null; bd.orbOpen = true; renderBuilder(); } }) : null,
        cur && !open ? el('button', { class: 'small-btn', text: 'Zmień', onclick: () => { bd.orbOpen = true; renderBuilder(); } }) : null)));
    if (!open) return;
    box.append(el('input', { class: 'coll-search', type: 'search', placeholder: 'Szukaj zaklęcia…', autocomplete: 'off', value: orbQ,
      oninput: (e) => { orbQ = e.target.value.trim().toLowerCase(); fillOrbList(box.querySelector('.orb-list')); } }));
    const list = el('div', { class: 'orb-list' });
    fillOrbList(list);
    box.append(list);
  }
  let poolQ = '';
  function matchPoolQ(c) {
    return !poolQ || matchWords(cardHay(c), poolQ);
  }
  function isPoolCard(id) {
    const c = DB[id];
    if (!c || c.hidden || !bd.faction || !bd.school) return false;
    if (c.type === 'unit') return c.faction === 'neutral' || c.faction === bd.faction;
    return c.school === bd.school;
  }
  function renderPool() {
    const pool = $('#pool'); pool.innerHTML = '';
    if (!bd.faction || !bd.school) { pool.append(el('p', { class: 'muted', text: 'Wybierz frakcję i szkołę, żeby zobaczyć karty.' })); return; }
    const counts = deckCounts();
    const list = CARDS.filter(c => isPoolCard(c.id) && matchPoolQ(c)).sort(cardOrder);
    for (const c of list) {
      const have = store.collection[c.id] || 0;
      const used = counts[c.id] || 0;
      const lim = R.limitOf(c);
      const avail = Math.min(have, lim) - used;
      const node = cardEl(c.id, {
        count: have, dim: avail <= 0 || bd.cards.length >= 20,
        onclick: (e) => {
          if (e.shiftKey) removeCard(c.id); else addCard(c.id);
        },
      });
      node.title += `\nW talii: ${used}/${lim}`;
      pool.append(node);
    }
  }
  function addCard(id) {
    const counts = deckCounts();
    const c = DB[id];
    const lim = R.limitOf(c);
    if (bd.cards.length >= 20) return toast('Talia ma już 20 kart');
    if ((counts[id] || 0) >= lim) return toast(`Max ${lim} kopii tej karty (${R.RARITY_NAMES[R.rarityOf(c)]})`);
    if ((store.collection[id] || 0) <= (counts[id] || 0)) return toast('Nie masz więcej kopii tej karty');
    bd.cards.push(id);
    bd.cards.sort((a, b) => cardOrder(DB[a], DB[b]));
    renderBuilder();
  }
  function removeCard(id) {
    const i = bd.cards.indexOf(id);
    if (i >= 0) { bd.cards.splice(i, 1); renderBuilder(); }
  }
  function renderDeckCards() {
    const box = $('#deck-cards'); box.innerHTML = '';
    const counts = deckCounts();
    for (const id of Object.keys(counts).sort((a, b) => cardOrder(DB[a], DB[b]))) {
      const c = DB[id];
      // Wiersz talii z fragmentem grafiki karty w tle (jak w Hearthstone).
      const art = window.Art ? window.Art.artNode(c, 'art').style.backgroundImage : '';
      const row = el('div', { class: 'li deck-row' + (c.type === 'spell' ? ' spell' : ''), title: 'Kliknij, żeby usunąć jedną kopię', onclick: () => removeCard(id), 'data-cid': id },
        el('span', { class: 'deck-row-cost', text: String(c.cost) }),
        el('span', { class: 'deck-row-name', text: `${counts[id]}× ${c.name}` }),
        el('small', { class: 'deck-row-meta', text: `${c.type === 'unit' ? `${c.atk}/${c.hp}` : 'zaklęcie'}` }));
      if (art) row.style.backgroundImage = `linear-gradient(90deg, #0d0905f5 35%, #0d090577 75%, #0d090522), ${art}`;
      box.append(row);
    }
    if (!bd.cards.length) box.append(el('p', { class: 'muted', text: 'Pusta talia.' }));
  }
  function saveDeck() {
    if (!bd.faction || !bd.school) return toast('Wybierz frakcję i szkołę');
    if (!bd.name.trim()) return toast('Podaj nazwę talii');
    const err = R.validateDeck(DB, bd);
    if (err) return toast(err);
    const deck = { id: bd.id || ('d' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6)), name: bd.name.trim().slice(0, 30), faction: bd.faction, school: bd.school, cards: bd.cards.slice(), orb: bd.orb || null };
    const i = store.decks.findIndex(d => d.id === deck.id);
    if (i >= 0) store.decks[i] = deck; else store.decks.push(deck);
    if (!store.defaultDeck) store.defaultDeck = deck.id;
    bd = deck;
    deckMode = 'edit';
    saveStore();
    toast('Talia zapisana');
    renderDecks();
  }
  function bindDecks() {
    $('#btn-new-deck').addEventListener('click', startCreate);
    $('#btn-create-deck').addEventListener('click', createDeck);
    $('#btn-create-cancel').addEventListener('click', () => { deckMode = bd ? 'edit' : 'none'; renderDecks(); });
    $('#btn-back-coll').addEventListener('click', () => { deckMode = 'none'; renderCollection(); });
    $('#btn-clear-deck').addEventListener('click', () => { bd.cards = []; renderBuilder(); });
    $('#btn-save-deck').addEventListener('click', saveDeck);
  }

  // ---------- sklep: paczki ----------
  function renderShop() {
    refreshTop();
    const guest = !isAccount();
    for (const id of ['btn-buy-pack', 'btn-buy-pack5', 'btn-test-gold']) {
      const b = $('#' + id);
      b.disabled = guest;
      b.title = guest ? 'Kupowanie wymaga konta' : '';
    }
    $('#shop-guest-note').classList.toggle('hidden', !guest);
  }
  function openPacks(n) {
    if (!isAccount()) return toast('Gość nie kupuje paczek – załóż konto');
    const cost = R.PACK_PRICE * n;
    if (store.gold < cost) return toast('Za mało złota');
    store.gold -= cost;
    const all = [];
    for (let k = 0; k < n; k++) {
      const ids = R.rollPack(DB, Math.random);
      for (const id of ids) store.collection[id] = (store.collection[id] || 0) + 1;
      all.push(...ids);
    }
    saveStore();
    refreshTop();
    showReveal(all);
  }
  // Odsłanianie kart z paczki: każda karta obraca się po kolei.
  function showReveal(ids) {
    const grid = el('div', { class: 'reveal-grid' });
    const flips = ids.map((id) => {
      const flip = el('div', { class: 'flip', title: 'Kliknij, żeby odkryć' },
        el('div', { class: 'flip-face flip-back' }, el('div', { class: 'rewers-emblem', text: '✦' }), el('div', { class: 'rewers-name', text: 'KARTYONLINE' })),
        el('div', { class: 'flip-face flip-front' }, cardEl(id, { small: false })));
      const rar = R.rarityOf(DB[id]);
      if (rar === 3) flip.classList.add('legend');
      if (rar === 2) flip.classList.add('rare');
      flip.addEventListener('click', () => flip.classList.add('show'));
      grid.append(flip);
      return flip;
    });
    openModal(el('div', {},
      el('h3', { text: 'Z paczki wypadło…' }),
      el('p', { class: 'muted small', text: 'Kliknij rewers, żeby odkryć kartę.' }),
      grid,
      el('div', { class: 'row' },
        el('button', { text: 'Odkryj wszystkie', onclick: () => flips.forEach(f => f.classList.add('show')) }),
        el('button', { class: 'primary', text: 'Super!', onclick: closeModal }))));
  }
  function bindShop() {
    $('#btn-buy-pack').addEventListener('click', () => openPacks(1));
    $('#btn-buy-pack5').addEventListener('click', () => openPacks(5));
    $('#btn-test-gold').addEventListener('click', () => { store.gold += 1000; saveStore(); refreshTop(); });
  }

  // ---------- kolekcja: przeglądanie, rozbijanie i wytwarzanie ----------
  // Stan filtrów. Domyślnie: tylko neutralne jednostki. Frakcje i szkoły to osobne, wielokrotne wybory.
  const coll = { type: 'unit', factions: new Set(['neutral']), schools: new Set(), mana: new Set(), q: '', showUnowned: false, rarity: 'all' };
  // Wspólna kolejność kart: koszt, potem typ, potem nazwa (kolekcja i kreator talii).
  // Kolejność kart: koszt, potem nazwa alfabetycznie (id na końcu, żeby kolejność była zawsze ta sama).
  const cardOrder = (a, b) => a.cost - b.cost || a.name.localeCompare(b.name, 'pl') || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const MANA_MAX = 7; // 7 oznacza "7 i więcej"
  let collBound = false;
  // Wyszukiwanie: każde wpisane słowo musi zaczynać któreś słowo w tekście karty
  // („wodn” trafia Wodnika i Wodne Wrota, ale nie Przewodnika).
  function matchWords(hay, q) {
    const words = String(hay).toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
    return q.split(/\s+/).filter(Boolean).every(w => words.some(x => x.startsWith(w)));
  }
  function cardHay(c) {
    return [c.name, c.text || '', c.type === 'spell' ? 'zaklęcie' : 'jednostka',
      c.faction ? R.FACTIONS[c.faction] : '', c.school ? R.SCHOOLS[c.school] : '', ...(c.tags || []), c.nowe ? 'nowe' : ''].join(' ');
  }
  function matchColl(c) {
    if (coll.type === 'unit' && c.type !== 'unit') return false;
    if (coll.type === 'spell' && c.type !== 'spell') return false;
    // Jednostki: wybrane frakcje (pusty zbiór = wszystkie). Zaklęcia: wybrane szkoły (pusty = wszystkie).
    if (c.type === 'unit' && coll.factions.size && !coll.factions.has(c.faction)) return false;
    if (c.type === 'spell' && coll.schools.size && !coll.schools.has(c.school)) return false;
    if (coll.mana.size && !coll.mana.has(Math.min(c.cost, MANA_MAX))) return false;
    if (coll.rarity !== 'all' && R.rarityOf(c) !== coll.rarity) return false;
    if (coll.q && !matchWords(cardHay(c), coll.q)) return false;
    return true;
  }
  function chip(text, on, onclick) { return el('button', { class: 'chip' + (on ? ' on' : ''), text, onclick }); }
  function renderCollFilters() {
    const f = $('#coll-filters'); f.innerHTML = '';
    // Jedna wartość naraz: kliknięcie wybranej ponownie zdejmuje filtr (Wszystkie).
    const pickOne = (set, k) => { const was = set.has(k); set.clear(); if (!was) set.add(k); renderCollection(); };
    const toggleMana = (m) => { coll.mana.has(m) ? coll.mana.delete(m) : coll.mana.add(m); renderCollection(); };
    const rows = [];
    rows.push((() => { const ex = excessInfo(); return el('div', { class: 'coll-row' },
      el('button', { class: 'small-btn', disabled: ex.copies ? undefined : 'disabled', title: 'Zostaje limit kopii każdej karty', text: `Rozbij nadmiar: ${ex.copies} kopii → +${ex.dust} pyłu`, onclick: disenchantExcess })); })());
    rows.push(el('div', { class: 'coll-row' }, el('span', { class: 'coll-label', text: 'Typ:' }),
      chip('Wszystkie', coll.type === 'all', () => { coll.type = 'all'; renderCollection(); }),
      chip('Jednostki', coll.type === 'unit', () => { coll.type = 'unit'; renderCollection(); }),
      chip('Zaklęcia', coll.type === 'spell', () => { coll.type = 'spell'; renderCollection(); })));
    if (coll.type !== 'spell') {
      rows.push(el('div', { class: 'coll-row' }, el('span', { class: 'coll-label', text: 'Frakcja:' }),
        ...Object.entries(R.FACTIONS).map(([k, v]) => chip(v, coll.factions.has(k), () => pickOne(coll.factions, k)))));
    }
    if (coll.type !== 'unit') {
      rows.push(el('div', { class: 'coll-row' }, el('span', { class: 'coll-label', text: 'Szkoła zaklęć:' }),
        ...Object.entries(R.SCHOOLS).map(([k, v]) => chip(v, coll.schools.has(k), () => pickOne(coll.schools, k)))));
    }
    rows.push(el('div', { class: 'coll-row' }, el('span', { class: 'coll-label', text: 'Rzadkość:' }),
      chip('Wszystkie', coll.rarity === 'all', () => { coll.rarity = 'all'; renderCollection(); }),
      ...[1, 2, 3].map(r => chip(R.RARITY_NAMES[r], coll.rarity === r, () => { coll.rarity = r; renderCollection(); }))));
    rows.push(el('div', { class: 'coll-row' }, el('span', { class: 'coll-label', text: 'Koszt many:' }),
      ...Array.from({ length: MANA_MAX + 1 }, (_, m) => chip(m === MANA_MAX ? `${m}+` : String(m), coll.mana.has(m), () => toggleMana(m))),
      chip('Wyczyść', false, () => { coll.mana.clear(); renderCollection(); })));
    rows.push(el('div', { class: 'coll-row coll-bottom' },
      el('button', { class: 'chip coll-toggle' + (coll.showUnowned ? ' on' : ''), text: coll.showUnowned ? '✓ Pokazuję nieposiadane' : 'Pokaż nieposiadane', onclick: () => { coll.showUnowned = !coll.showUnowned; renderCollection(); } }),
      el('span', { class: 'res dust-res', style: 'margin-left:auto' }, el('i', { class: 'ico-dust' }), el('b', { text: String(store.dust) }))));
    f.append(...rows);
  }
  function renderCollGrid() {
    const grid = $('#coll-grid'); grid.innerHTML = '';
    const list = CARDS.filter(c => !c.hidden && matchColl(c) && (coll.showUnowned || (store.collection[c.id] || 0) > 0))
      .sort(cardOrder);
    const owned = list.filter(c => (store.collection[c.id] || 0) > 0).length;
    $('#coll-count').textContent = `Pokazano ${list.length} kart · posiadasz ${owned} z ${list.length}`;
    for (const c of list) {
      const have = store.collection[c.id] || 0;
      const rar = R.rarityOf(c);
      const node = cardEl(c.id, { count: have > 0 ? have : null, onclick: () => openCollCard(c.id) });
      if (have <= 0) node.classList.add('unowned');
      const cell = el('div', { class: 'coll-cell' }, node,
        el('div', { class: 'coll-meta', text: have > 0 ? `Posiadasz: ${have}` : 'Nieposiadana' }),
        el('div', { class: 'coll-actions' },
          el('button', { class: 'small-btn craft', disabled: store.dust < R.DUST_CRAFT[rar] ? 'disabled' : undefined, text: `Wytwórz −${R.DUST_CRAFT[rar]}`, onclick: (e) => { e.stopPropagation(); craftCard(c.id); } }),
          el('button', { class: 'small-btn', disabled: have <= 0 ? 'disabled' : undefined, text: `Rozbij +${R.DUST_DISENCHANT[rar]}`, onclick: (e) => { e.stopPropagation(); disenchantCard(c.id); } })));
      cell.dataset.cid = c.id; // podgląd z opisem i słowami kluczowymi przy najechaniu
      grid.append(cell);
    }
  }
  function openCollCard(cid) {
    const c = DB[cid];
    const rar = R.rarityOf(c);
    const have = store.collection[cid] || 0;
    const big = cardEl(cid, { count: have > 0 ? have : null });
    big.classList.add('big');
    big.classList.remove('clickable', 'tilt');
    const disench = () => {
      if ((store.collection[cid] || 0) <= 0) return;
      store.collection[cid]--;
      store.dust += R.DUST_DISENCHANT[rar];
      saveStore(); refreshTop(); closeModal(); renderCollection();
    };
    const craft = () => {
      if (store.dust < R.DUST_CRAFT[rar]) return;
      store.dust -= R.DUST_CRAFT[rar];
      store.collection[cid] = (store.collection[cid] || 0) + 1;
      saveStore(); refreshTop(); closeModal(); renderCollection();
    };
    // Karty, których dotyczy ta karta (np. przywoływane Drzewa) – z opisem.
    const refBox = (c.refs || []).length ? el('div', { class: 'preview-refs coll-refs' },
      el('div', { class: 'preview-refs-h', text: 'Dotyczy karty:' }),
      ...c.refs.map(rid => el('div', { class: 'preview-ref' }, cardEl(rid, { small: true }), el('div', { class: 'preview-ref-text', text: spText(DB[rid] ? DB[rid].text : '', 0) })))) : null;
    openModal(el('div', { class: 'coll-modal' },
      big,
      keywordPanel(c.text),
      refBox,
      el('div', { class: 'coll-info' },
        el('p', { class: 'muted small', text: have > 0 ? `Posiadasz: ${have}` : 'Nie posiadasz tej karty – możesz ją wytworzyć za pył.' }),
        el('div', { class: 'coll-actions' },
          el('button', { class: 'small-btn', disabled: have <= 0 ? 'disabled' : undefined, text: `Rozbij +${R.DUST_DISENCHANT[rar]}`, onclick: disench }),
          el('button', { class: 'small-btn craft', disabled: store.dust < R.DUST_CRAFT[rar] ? 'disabled' : undefined, text: `Wytwórz −${R.DUST_CRAFT[rar]}`, onclick: craft })))));
  }
  // Nadmiar: kopie ponad limit talii dla danej rzadkości (zostaje limit kopii każdej karty).
  function excessInfo() {
    let copies = 0, dust = 0;
    for (const c of CARDS) {
      if (c.hidden) continue;
      const have = store.collection[c.id] || 0;
      const rar = R.rarityOf(c);
      const extra = Math.max(0, have - R.limitOf(c));
      copies += extra;
      dust += extra * R.DUST_DISENCHANT[rar];
    }
    return { copies, dust };
  }
  function disenchantExcess() {
    const info = excessInfo();
    if (!info.copies) return toast('Nie ma nadmiarowych kart');
    if (!confirm(`Rozbić ${info.copies} nadmiarowych kopii na ${info.dust} pyłu? Zostanie po limit kopii każdej karty.`)) return;
    for (const c of CARDS) {
      if (c.hidden) continue;
      const have = store.collection[c.id] || 0;
      const lim = R.limitOf(c);
      if (have > lim) store.collection[c.id] = lim;
    }
    store.dust += info.dust;
    saveStore(); refreshTop(); renderCollection();
    toast(`Rozbito ${info.copies} kopii, +${info.dust} pyłu`);
  }
  function renderCollection() {
    if (!collBound) {
      collBound = true;
      $('#coll-search').addEventListener('input', (e) => { coll.q = e.target.value.trim().toLowerCase(); renderCollGrid(); });
      $('#pool-search').addEventListener('input', (e) => { poolQ = e.target.value.trim().toLowerCase(); if (bd) renderPool(); });
    }
    renderDeckList();
    if (deckMode !== 'none') { renderDecks(); return; }
    renderDecks();
    renderCollFilters();
    renderCollGrid();
  }
  // Podgląd karty przy najechaniu na wiersz talii (obok, po przeciwnej stronie niż środek ekranu).
  let deckPreview = null;
  function showDeckPreview(cid, anchor) {
    if (!deckPreview) { deckPreview = el('div', { id: 'deck-hover-preview', class: 'card-preview hidden' }); document.body.append(deckPreview); }
    deckPreview.innerHTML = '';
    const big = cardEl(cid, {});
    big.classList.add('big');
    big.classList.remove('clickable', 'tilt');
    deckPreview.append(el('div', { class: 'preview-wrap' }, big, keywordPanel(DB[cid] ? DB[cid].text : '')));
    const r = anchor.getBoundingClientRect();
    deckPreview.classList.toggle('left', r.left + r.width / 2 > window.innerWidth / 2);
    deckPreview.classList.remove('hidden');
  }
  function hideDeckPreview() { if (deckPreview) deckPreview.classList.add('hidden'); }
  document.addEventListener('pointerover', (e) => {
    if (e.pointerType === 'touch') return; // na tablecie podgląd otwiera przytrzymanie palca
    const t = e.target && e.target.closest ? e.target.closest('.deck-row[data-cid], .coll-cell[data-cid]') : null;
    if (t) showDeckPreview(t.dataset.cid, t); else hideDeckPreview();
  }, true);
  document.addEventListener('longpress', (e) => {
    const t = e.target.closest('.deck-row[data-cid], .coll-cell[data-cid]');
    if (t) showDeckPreview(t.dataset.cid, t);
  });
  document.addEventListener('lp-close', hideDeckPreview);

  // Tablet bez myszki: przytrzymanie palca (~0,45 s) na karcie wysyła zdarzenie 'longpress' (podgląd).
  // Podgląd zostaje otwarty; następne dotknięcie tylko go zamyka (nie zagrywa, nie zaznacza).
  (function longPress() {
    const SEL = '[data-cid], [data-cids]';
    let lp = null, open = false, swallow = false;
    const cancel = () => { if (lp) { clearTimeout(lp.timer); lp = null; } };
    const swallowClick = () => { swallow = true; setTimeout(() => { swallow = false; }, 700); };
    document.addEventListener('pointerdown', (e) => {
      if (open) {
        open = false;
        document.dispatchEvent(new CustomEvent('lp-close'));
        swallowClick();
        e.stopPropagation();
        return;
      }
      if (e.pointerType === 'mouse') return;
      const t = e.target && e.target.closest ? e.target.closest(SEL) : null;
      if (!t) return;
      cancel();
      lp = { x: e.clientX, y: e.clientY, timer: setTimeout(() => {
        lp = null;
        if (!t.isConnected) return;
        open = true;
        swallowClick();
        if (navigator.vibrate) navigator.vibrate(15);
        t.dispatchEvent(new CustomEvent('longpress', { bubbles: true }));
      }, 450) };
    }, true);
    document.addEventListener('pointermove', (e) => { if (lp && Math.hypot(e.clientX - lp.x, e.clientY - lp.y) > 10) cancel(); }, true);
    document.addEventListener('pointerup', cancel, true);
    document.addEventListener('pointercancel', cancel, true);
    document.addEventListener('click', (e) => { if (swallow) { swallow = false; e.stopPropagation(); e.preventDefault(); } }, true);
    // Android przy przytrzymaniu otwiera menu kontekstowe (u nas prawy klik = anuluj) – blokujemy je przy dotyku.
    document.addEventListener('contextmenu', (e) => { if (open || lp || (e.pointerType && e.pointerType !== 'mouse') || (e.sourceCapabilities && e.sourceCapabilities.firesTouchEvents)) { e.preventDefault(); e.stopImmediatePropagation(); } }, true);
  })();

  // Wytwórz / rozbij kopię karty (używane pod kartą i w podglądzie).
  function craftCard(cid) {
    const rar = R.rarityOf(DB[cid]);
    if (store.dust < R.DUST_CRAFT[rar]) return toast('Za mało pyłu');
    store.dust -= R.DUST_CRAFT[rar];
    store.collection[cid] = (store.collection[cid] || 0) + 1;
    saveStore(); refreshTop(); renderCollection();
  }
  function disenchantCard(cid) {
    if ((store.collection[cid] || 0) <= 0) return;
    const rar = R.rarityOf(DB[cid]);
    store.collection[cid]--;
    store.dust += R.DUST_DISENCHANT[rar];
    saveStore(); refreshTop(); renderCollection();
  }
  function refreshTop() {
    // Ten sam identyfikator może być w kilku ekranach, więc aktualizujemy wszystkie wystąpienia.
    for (const id of ['m-gold', 's-gold', 'f-gold']) for (const n of document.querySelectorAll('#' + id)) n.textContent = store.gold;
    for (const id of ['m-dust', 's-dust', 'f-dust']) for (const n of document.querySelectorAll('#' + id)) n.textContent = store.dust;
  }

  // ---------- zasady ----------
  function renderRules() {
    $('#rules-text').innerHTML = `
      <h2>Zasady (wersja testowa)</h2>
      <h3>Talia</h3>
      <ul>
        <li>Wybierasz jedną z 5 frakcji i jedną z 4 szkół magii.</li>
        <li>Talia ma 20 kart: jednostki z Twojej frakcji i Neutralne oraz zaklęcia Twojej szkoły.</li>
        <li>Limity kopii: legendarna 1, rzadka 2, zwykła 3. Zaklęcia traktujemy jak rzadkie (max 2).</li>
        <li>Kula mocy: jedna dodatkowa karta spoza talii, dostępna od początku gry; przeciwnik ją widzi.</li>
      </ul>
      <h3>Start</h3>
      <ul>
        <li>Każdy dobiera 4 karty. Możesz wymienić kartę (łącznie 3 razy) i zatwierdzić rękę.</li>
        <li>Gracz zaczynający ma na starcie 1 manę. Drugi dostaje Monetę (+1 mana).</li>
      </ul>
      <h3>Tura</h3>
      <ul>
        <li>Na początku tury: mana uzupełnia się i rośnie o 1 (do 7), potem do 10 co dwie tury. Dobierasz 1 kartę.</li>
        <li>Pusta talia: każde dobranie bez kart rzuca na Ciebie Zagładę (kolejno 1., 2., 3. …). N-ta Zagłada zadaje N razy po N punktów obrażeń – każde trafienie w Twoją losową jednostkę albo w Twój mur. 10. Zagłada oznacza przegraną.</li>
        <li>Zagrana jednostka musi odczekać turę, zanim zacznie działać.</li>
        <li>Każda jednostka może się przesunąć o 1 rząd (Nieograniczony ruch – dowolnie daleko) i zaatakować albo użyć zdolności.</li>
        <li>Wejście na rząd wroga przejmuje ten rząd – tam możesz wystawiać jednostki.</li>
        <li>Zdrowie jednostek odnawia się na początku Twojej tury.</li>
        <li>Atak grupowy: zaznacz kilka jednostek (Ctrl+klik) i kliknij wrogi rząd. Przeciwnik wybiera kolejność, punkty obrażeń idą w tej kolejności, nadmiar przechodzi na następną jednostkę.</li>
        <li>Ataki z dystansu sięgają o 1 dalej i nie dostają kontrataku.</li>
      </ul>
      <h3>Wygrana</h3>
      <ul><li>Wygrywasz, gdy Twoja jednostka wejdzie na skrajny rząd przeciwnika (tam stoi jego mur), Zniszczony mur przeciwnika nie kończy gry.</li>
      <li>Przegrywasz, gdy nie masz kart w ręce, w talii ani żadnej jednostki na stole.</li>
      <li>Limit tury online: 75 sekund. Po czasie tura kończy się sama.</li></ul>
      <h3>Sklep</h3>
      <ul><li>Paczka 100 zł: 5 kart (1% legenda, 10% rzadka). Karty możesz rozbijać na pył i wytwarzać nowe.</li>
      <li>Wersja testowa: wszystkie karty odblokowane. Konto (nazwa + hasło) daje znajomych, wyzwania i podgląd gry znajomego. Talie i kolekcja zapisują się w tej przeglądarce.</li></ul>
      <h3>Znajomi</h3>
      <ul><li>Dodaj znajomego po nazwie konta. Gdy druga strona też wyśle zaproszenie, od razu zostajecie znajomymi.</li>
      <li>Wyzwanie idzie Twoją domyślną talią. Przeciwnik ma 45 s na odpowiedź.</li>
      <li>Podgląd: możesz oglądać znajomego, który właśnie gra. Widzisz planszę, ale nie jego rękę, i nie możesz grać.</li></ul>`;
  }

  // ---------- start ----------
  async function boot() {
    const res = await fetch('/api/cards');
    const data = await res.json();
    CARDS = data.cards;
    STARTERS = data.starters || [];
    guestDeck = STARTERS[0] ? STARTERS[0].id : null;
    for (const c of CARDS) DB[c.id] = c;
    await window.Art.loadCardArt();
    KEY = keyFor(localStorage.getItem(LOGIN_KEY));
    loadStore();
    bindMenu(); bindDecks(); bindShop();
    setAuthMode('login');
    renderAvatar();
    // Zapamiętane konto – od razu menu. Każde inne wejście (także gość) zaczyna od logowania.
    if (isAccount()) {
      connect();
      showScreen('menu');
      refreshMenu();
    } else {
      $('#name-input').value = store.name || '';
      showScreen('login');
    }
  }

  window.App = { DB, cardEl, spText, el, toast, openModal, closeModal, keywordPanel, send: (m) => send(m), refreshTop };
  document.addEventListener('DOMContentLoaded', boot);
})();
