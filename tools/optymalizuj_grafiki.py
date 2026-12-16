"""Zmniejsza grafiki kart do WebP 512x512 (kilkadziesiąt KB zamiast ~2 MB).

Użycie:  python tools/optymalizuj_grafiki.py [folder_na_oryginaly]

Każdy plik PNG/JPG w public/img/cards zamienia na <nazwa>.webp, a oryginał
przenosi do folderu kopii (domyślnie "Generator obrazow/oryginaly_kart" obok
projektu), więc nic nie ginie. Pliki .webp zostawia bez zmian, więc skrypt
można uruchamiać po każdym dodaniu nowych grafik.
"""
import os
import shutil
import sys

from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CARDS = os.path.join(ROOT, 'public', 'img', 'cards')
DEFAULT_BACKUP = os.path.join(os.path.dirname(ROOT), 'Generator obrazow', 'oryginaly_kart')
SIZE = 512
QUALITY = 82


def main():
    backup = sys.argv[1] if len(sys.argv) > 1 else DEFAULT_BACKUP
    os.makedirs(backup, exist_ok=True)
    before = after = n = 0
    for f in sorted(os.listdir(CARDS)):
        name, ext = os.path.splitext(f)
        if ext.lower() not in ('.png', '.jpg', '.jpeg'):
            continue
        src = os.path.join(CARDS, f)
        dst = os.path.join(CARDS, name + '.webp')
        with Image.open(src) as im:
            im = im.convert('RGB')
            if max(im.size) > SIZE:
                im.thumbnail((SIZE, SIZE), Image.LANCZOS)
            im.save(dst, 'WEBP', quality=QUALITY, method=6)
        before += os.path.getsize(src)
        after += os.path.getsize(dst)
        shutil.move(src, os.path.join(backup, f))
        n += 1
    if n:
        print(f'{n} grafik: {before / 1e6:.1f} MB -> {after / 1e6:.1f} MB (oryginały w {backup})')
    else:
        print('Brak nowych grafik PNG/JPG do zmniejszenia.')


if __name__ == '__main__':
    main()
