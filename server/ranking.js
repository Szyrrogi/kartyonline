// Gra rankingowa: punkty LP (zasady w docs/zasady-punktow.md).
// Czysta matematyka, bez zapisu – zapis robi server/accounts.js.
'use strict';

const START_LP = 800;
const MIN_LP = 0;

// Współczynnik K maleje wraz z liczbą rozegranych gier rankingowych.
function kFactor(games) {
  if (games < 10) return 40;
  if (games < 30) return 25;
  if (games < 100) return 15;
  return 10;
}

// Oczekiwany wynik gracza o `me` punktach przeciwko `opp` (0–1).
function expected(me, opp) {
  return 1 / (1 + Math.pow(10, (opp - me) / 400));
}

// Zmiana LP (liczba całkowita) dla gracza po meczu. `games` to liczba jego gier przed meczem.
function lpChange(me, games, opp, won) {
  const d = Math.round(kFactor(games) * ((won ? 1 : 0) - expected(me, opp)));
  return won ? Math.max(1, d) : Math.min(-1, d);
}

// Nowe LP po zmianie, z dolną granicą.
function applyLp(lp, delta) {
  return Math.max(MIN_LP, lp + delta);
}

module.exports = { START_LP, MIN_LP, kFactor, expected, lpChange, applyLp };
