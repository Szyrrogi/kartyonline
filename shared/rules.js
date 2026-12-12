// Stałe i reguły wspólne dla serwera i przeglądarki (bez zależności).
(function (root) {
  'use strict';

  const RULES = {
    FACTIONS: { neutral: 'Neutralne', nomad: 'Nomadzi', human: 'Ludzie', necro: 'Nekromanci', dwarf: 'Krasnoludy', barb: 'Barbarzyńcy', elf: 'Elfy' },
    SCHOOLS: { water: 'Woda', earth: 'Ziemia', fire: 'Ogień', air: 'Powietrze' },
    SCHOOL_COLORS: { water: '#3b82f6', earth: '#84cc16', fire: '#ef4444', air: '#a78bfa' },
    FACTION_COLORS: { neutral: '#9ca3af', nomad: '#d97706', human: '#60a5fa', necro: '#8b5cf6', dwarf: '#a16207', barb: '#b91c1c', elf: '#16a34a' },

    // 6 rzędów: obronny, wsparcia, ofensywny, ofensywny, wsparcia, obronny.
    ROW_TYPES: ['def', 'sup', 'off', 'off', 'sup', 'def'],
    ROW_NAMES: { def: 'Obrona', sup: 'Wsparcie', off: 'Atak' },
    ROWS: 6,
    ROW_CAP: 6,              // maks. jednostek w jednym rzędzie
    // Startowe rzędy: gracz 0 = rzędy 0-2, gracz 1 = rzędy 3-5.
    HOME_ROWS: { 0: [0, 1, 2], 1: [3, 4, 5] },

    WALL_HP: 10,             // mur każdego gracza (cel gry); mur jest wieżą na rzędzie brzegowym
    HAND_MAX: 10,
    START_HAND: 4,
    MULLIGAN_MAX: 3,         // ile kart można wymienić na starcie (łącznie)
    DECK_SIZE: 20,           // bez karty z kuli mocy

    // Limit kopii w talii zależnie od rzadkości (legenda 1, rzadka/zaklęcie 2, zwykła 3).
    RARITY_LIMIT: { 1: 3, 2: 2, 3: 1 },
    RARITY_NAMES: { 1: 'Zwykła', 2: 'Rzadka', 3: 'Legendarna' },

    DUST_DISENCHANT: { 1: 5, 2: 20, 3: 100 },
    DUST_CRAFT: { 1: 40, 2: 100, 3: 400 },
    PACK_PRICE: 100,
    PACK_SIZE: 5,
    PACK_LEGEND_CHANCE: 0.01,
    PACK_RARE_CHANCE: 0.10,
    START_GOLD: 1000,

    // Mana: do 7 rośnie o 1 każdą turę, potem do 10 co dwie tury.
    maxManaFor(turn) {
      if (turn <= 7) return turn;
      return Math.min(10, 7 + Math.floor((turn - 7) / 2));
    },

    rarityOf(card) {
      return card.rarity || 1;
    },

    // Limit kopii w talii: zaklęcia zawsze 2, pozostałe karty wg rzadkości
    limitOf(card) {
      return card.type === 'spell' ? 2 : this.RARITY_LIMIT[this.rarityOf(card)];
    },

    // Zwraca null gdy talia poprawna, w przeciwnym razie komunikat po polsku.
    validateDeck(db, deck) {
      if (!deck || typeof deck !== 'object') return 'Brak talii';
      if (!RULES.FACTIONS[deck.faction]) return 'Wybierz frakcję';
      if (!RULES.SCHOOLS[deck.school]) return 'Wybierz szkołę magii';
      const cards = Array.isArray(deck.cards) ? deck.cards : [];
      if (cards.length !== RULES.DECK_SIZE) return `Talia ma mieć ${RULES.DECK_SIZE} kart (jest ${cards.length})`;
      const counts = {};
      for (const id of cards) {
        const c = db[id];
        if (!c || c.hidden) return `Nieznana karta: ${id}`;
        if (c.type === 'unit' && c.faction !== deck.faction && c.faction !== 'neutral') {
          return `${c.name} nie należy do frakcji ${RULES.FACTIONS[deck.faction]}`;
        }
        if (c.type === 'spell' && c.school !== deck.school) {
          return `${c.name} nie należy do szkoły ${RULES.SCHOOLS[deck.school]}`;
        }
        counts[id] = (counts[id] || 0) + 1;
        const limit = RULES.limitOf(c);
        if (counts[id] > limit) return `Za dużo kopii: ${c.name} (max ${limit})`;
      }
      if (deck.orb != null) {
        const c = db[deck.orb];
        if (!c || c.hidden) return 'Nieprawidłowe zaklęcie w wieży magi';
        if (c.type !== 'spell') return 'W wieży magi może stać tylko zaklęcie';
        if (c.school !== deck.school) return `${c.name} nie należy do szkoły ${RULES.SCHOOLS[deck.school]}`;
      }
      return null;
    },

    // Startowa kolekcja w wersji testowej: wszystkie karty w maksymalnej liczbie kopii.
    startCollection(db) {
      const col = {};
      for (const c of Object.values(db)) {
        if (c.hidden) continue;
        col[c.id] = RULES.limitOf(c);
      }
      return col;
    },

    // Paczka: każda z 5 kart losowana osobno: 1% legenda, 10% rzadka, reszta zwykła.
    rollPack(db, rnd = Math.random) {
      const all = Object.values(db).filter(c => !c.hidden);
      const pools = { 1: [], 2: [], 3: [] };
      for (const c of all) pools[RULES.rarityOf(c)].push(c);
      const out = [];
      for (let i = 0; i < RULES.PACK_SIZE; i++) {
        const r = rnd();
        let rar = 1;
        if (r < RULES.PACK_LEGEND_CHANCE && pools[3].length) rar = 3;
        else if (r < RULES.PACK_LEGEND_CHANCE + RULES.PACK_RARE_CHANCE && pools[2].length) rar = 2;
        const pool = pools[rar].length ? pools[rar] : pools[1];
        out.push(pool[Math.floor(rnd() * pool.length)].id);
      }
      return out;
    },

    // Odmiana „punkt many” po liczbie: 1 punkt many, 2–4 punkty many, 5+ punktów many.
    manyPunkty(n) {
      const a = Math.abs(n) % 100, b = a % 10;
      if (a === 1) return 'punkt many';
      if (b >= 2 && b <= 4 && (a < 12 || a > 14)) return 'punkty many';
      return 'punktów many';
    },

    // Odmiana „punkt obrażeń” po liczbie: 1 punkt obrażeń, 2–4 punkty obrażeń, 5+ punktów obrażeń (także 12–14 → punktów obrażeń).
    obrazenia(n) {
      const a = Math.abs(n) % 100, b = a % 10;
      if (a === 1) return 'punkt obrażeń';
      if (b >= 2 && b <= 4 && (a < 12 || a > 14)) return 'punkty obrażeń';
      return 'punktów obrażeń';
    },
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = RULES;
  else root.RULES = RULES;
})(typeof window !== 'undefined' ? window : globalThis);
