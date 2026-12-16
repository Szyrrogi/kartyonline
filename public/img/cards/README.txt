Grafiki kart
============
Wrzuć tutaj obrazek karty (PNG, JPG, WEBP lub GIF). Nazwa pliku ma być taka jak:
  - nazwa karty, np. "Pirat.png" albo "Statek Piracki.png" (polskie znaki i wielkość liter są bez znaczenia),
  - albo id karty, np. "n_pirat.png".
Karty bez pliku dostają ozdobną ikonę. Nie trzeba restartować serwera – wystarczy odświeżyć stronę.
Najlepiej proporcje ok. 4:3 albo kwadrat, np. 512x512 px.

Po wrzuceniu nowych PNG/JPG uruchom:  python tools/optymalizuj_grafiki.py
Zamieni je na WebP 512x512 (kilkadziesiąt KB zamiast ~2 MB), a oryginały przeniesie
do "Generator obrazow/oryginaly_kart". Duże PNG szybko zużywają darmowy transfer na Render.
