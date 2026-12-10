# Zasady: ranking, questy, rynek wymiany, wyzwania (wersja robocza)

Status: **propozycja**. Gotowe w tym kroku są tylko punkty 5 (ranking, LP). Pozostałe punkty to kolejne kroki.

## 1. Rzadkość kart (pole `rarity` w `shared/cards.json`)

| `rarity` | Nazwa        | Limit w talii | Rozbiórka (pył) | Wytworzenie (pył) |
|----------|--------------|---------------|-----------------|-------------------|
| 1        | Zwykła       | 3             | 5               | 40                |
| 2        | Rzadka       | 2 (zaklęcia też 2) | 20         | 100               |
| 3        | Legendarna   | 1             | 100             | 400               |

Zasada wymiany (rynek, punkt 2 – do zrobienia): wymieniamy **wyłącznie kartę tej samej rzadkości** i w relacji 1:1. Wystawiona karta i karta żądana muszą mieć ten sam `rarity` (zaklęcia też są liczone po swoim `rarity`). Wymiana nie zmienia pyłu ani złota.

## 2. Questy dzienne (do zrobienia)

- Trzy questy na dzień (losowane z puli), każdy nagradza **40–60 złota**.
- Przykłady: „zagraj 10 zaklęć ognia”, „zagraj 10 szkieletów”, „wygraj 2 gry nekromantami”.
- Codzienna misja „wygraj grę lub rozegraj dwie”, nagroda 50 złota.
- Reset o północy czasu polskiego (zapis daty `YYYY-MM-DD`). Nieukończone questy przepadają.

## 3. Wyzwij znajomego (do zrobienia)

- Gdy wyzwanie między znajomymi dojdzie do skutku (mecz się rozpoczął), **obaj gracze** dostają po **60 złota**.
- Raz dziennie na parę graczy (żeby nie dało się farmić).

## 4. Znajomi (już działa)

Lista, zaproszenia, usuwanie, wyzwania i podgląd gry znajomego są zrobione w `server/accounts.js` i `server/index.js`.

## 5. Gra rankingowa – LP (zrobione w tym kroku)

- Start: **800 LP**.
- Tylko konta, tylko z kolejki „Gra rankingowa”, bez botów i bez gości. Poddanie i walkower liczą się jak zwykła wygrana/przegrana.
- Wzór (Elo): `E = 1 / (1 + 10^((LP_przeciwnika − LP_mój) / 400))`, zmiana `Δ = round(K · (S − E))`, gdzie `S = 1` (wygrana) albo `0` (przegrana).
- Współczynnik **K maleje wraz z liczbą rozegranych gier rankingowych**:
  - gry 1–9: K = 40 (dużo punktów na początku),
  - gry 10–29: K = 25,
  - gry 30–99: K = 15,
  - gry 100+: K = 10.
- Minimalna zmiana: wygrana daje co najmniej **+1**, przegrana co najmniej **−1**.
- LP nie spada poniżej **0**.
- Każdy gracz rozlicza się ze swoim K (więc suma zmian nie musi być równa zero – to świadomy wybór).
- Ranking (top 20 po LP, tylko gracze z co najmniej jedną grą rankingową): `GET /api/ranking`.

**Dlaczego:** prosty, przewidywalny wzór, który dla wczesnych gier daje duże skoki, a później stabilizuje wynik – jak w chess.com.

## Otwarte pytania (do decyzji)

- Czy kolejka rankingowa ma mieć progi LP (dobieranie przeciwnika w zbliżonym LP)? Teraz dobierany jest każdy z każdym (FIFO).
- Czy sezony (reset LP co miesiąc) mają być? Teraz nie.
