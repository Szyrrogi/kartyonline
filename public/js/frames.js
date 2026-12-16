// Obramówki kart: SVG z teksturą (public/img/ramki/t1..t12.webp) i ozdobami zależnymi od rzadkości / szkoły.
// Wzory zatwierdzone na stronach ramki-ozdobna-x30.html i ramki-rzadkosci.html.
(function () {
  'use strict';

  const W = 224, H = 316;
  const OUT = [[0,.04],[.14,0],[.36,.03],[.5,0],[.64,.03],[.86,0],[1,.04],[1,.96],[.86,1],[.64,.97],[.5,1],[.36,.97],[.14,1],[0,.96]];
  const P = (d, fx, fy) => [d + (W - 2 * d) * fx, d + (H - 2 * d) * fy];
  const r1 = (n) => (Math.round(n * 10) / 10).toString();

  // Kontury: herb (legendarne, rzadkie), zaokrąglony prostokąt (zwykłe i zaklęcia)
  function shape(kind, d) {
    if (kind === 'herb') return 'M' + OUT.map(([x, y]) => P(d, x, y).map(r1).join(' ')).join(' L') + ' Z';
    if (kind === 'kant') { // rzadkie: prostokąt ze ściętymi rogami
      const c = 30, x0 = d, y0 = d, x1 = W - d, y1 = H - d;
      return `M${x0 + c} ${y0} L${x1 - c} ${y0} L${x1} ${y0 + c} L${x1} ${y1 - c} L${x1 - c} ${y1} L${x0 + c} ${y1} L${x0} ${y1 - c} L${x0} ${y0 + c} Z`;
    }
    const rad = 14, x0 = d, y0 = d, x1 = W - d, y1 = H - d;
    return `M${x0 + rad} ${y0} L${x1 - rad} ${y0} Q${x1} ${y0} ${x1} ${y0 + rad} L${x1} ${y1 - rad} Q${x1} ${y1} ${x1 - rad} ${y1} L${x0 + rad} ${y1} Q${x0} ${y1} ${x0} ${y1 - rad} L${x0} ${y0 + rad} Q${x0} ${y0} ${x0 + rad} ${y0} Z`;
  }

  // Punkty co `step` px wzdłuż konturu herbu w odsunięciu d, z kierunkiem i normalną
  function perim(d, step) {
    const pts = OUT.map(([x, y]) => P(d, x, y));
    const out = [];
    for (let i = 0; i < pts.length; i++) {
      const [ax, ay] = pts[i], [bx, by] = pts[(i + 1) % pts.length];
      const len = Math.hypot(bx - ax, by - ay), n = Math.max(1, Math.round(len / step));
      const tx = (bx - ax) / len, ty = (by - ay) / len;
      let nx = -ty, ny = tx;
      const sign = ((ax + bx) / 2 - W / 2) * nx + ((ay + by) / 2 - H / 2) * ny > 0 ? -1 : 1;
      nx *= sign; ny *= sign;
      for (let j = 0; j < n; j++) {
        const t = j / n;
        out.push({ x: ax + (bx - ax) * t, y: ay + (by - ay) * t, tx, ty, nx, ny });
      }
    }
    return out;
  }

  // Punkty równomiernie rozłożone po obwodzie prostokąta w odsunięciu d (dla rzadkich)
  function ring(d, n) {
    const a = W - 2 * d, b = H - 2 * d, per = 2 * (a + b), out = [];
    for (let i = 0; i < n; i++) {
      let s = (per * i) / n, x, y;
      if (s < a) { x = d + s; y = d; }
      else if ((s -= a) < b) { x = W - d; y = d + s; }
      else if ((s -= b) < a) { x = W - d - s; y = H - d; }
      else { s -= a; x = d; y = H - d - s; }
      out.push({ x, y });
    }
    return out;
  }

  // Schematy kolorów: rim = gradient obrzeża, gem = klejnot, dark = wnętrze
  const SCHOOL = {
    water:     { rim: ['#e0f4ff', '#3b82f6', '#12305e', '#9fd3ff'], gem: '#3b82f6', tex: [5, 9] },
    earth:     { rim: ['#eef7c8', '#84cc16', '#2f4a0e', '#c4e35a'], gem: '#84cc16', tex: [2, 4] },
    fire:      { rim: ['#ffe2b0', '#ef4444', '#5a0f0f', '#ff9a3c'], gem: '#ef4444', tex: [6, 3] },
    air:       { rim: ['#f0fbff', '#7dd3fc', '#0c4a6e', '#bae6fd'], gem: '#7dd3fc', tex: [11, 7] },
  };
  const GOLD = ['#fff6c8', '#d9a33e', '#6b4310', '#e8b84a', '#fff2b0'];
  const COMMON_TEX = [8, 10, 4, 2];
  const RARE_TEX = [3, 6, 12, 2];
  // Paleta rzadkich (fiolet i srebro) i legendarnych (złoto)
  const RARE_PAL = { grad: ['#f5f3ff', '#a78bfa', '#4c1d95', '#ddd6fe'], hi: '#ede9fe', acc: '#c4b5fd' };
  // Legendy: czerwona obramówka
  const LEG_PAL = { grad: ['#fff1f1', '#f87171', '#7f1d1d', '#fecaca'], hi: '#fecaca', acc: '#fca5a5' };

  // Opis sposobu rysowania obramówki dla danej karty. Zaklęcia: kolor swojej szkoły (klucze jak w cards.json).
  function styleOf(card) {
    if (card.type === 'spell' && SCHOOL[card.school]) return { kind: 'school', school: card.school };
    const rar = card.rarity || 1;
    if (rar >= 3) return { kind: 'legend' };
    if (rar === 2) return { kind: 'rare' };
    return { kind: 'common' };
  }

  // Wybór tekstury: stały dla danej karty (hash z id), z puli dla rodzaju
  function texFor(st, hash) {
    if (st.kind === 'legend') return 1;
    if (st.kind === 'rare') return RARE_TEX[hash % RARE_TEX.length];
    if (st.kind === 'common') return COMMON_TEX[hash % COMMON_TEX.length];
    const pool = SCHOOL[st.school].tex;
    return pool[hash % pool.length];
  }

  let uid = 0;
  function build(st, tex) {
    const id = 'fr' + (++uid);
    const img = `<pattern id="${id}t" patternUnits="userSpaceOnUse" width="${W}" height="${H}"><image href="/img/ramki/t${tex}.webp" width="${W}" height="${H}" preserveAspectRatio="xMidYMid slice"/></pattern>`;
    const grad = (stops) => `<linearGradient id="${id}g" x1="0" y1="0" x2="1" y2="1">${stops.map((c, i) => `<stop offset="${i / (stops.length - 1)}" stop-color="${c}"/>`).join('')}</linearGradient>`;
    const dark = `<radialGradient id="${id}d" cx=".5" cy=".2" r=".9"><stop offset="0" stop-color="#2a4156"/><stop offset=".7" stop-color="#0a1118"/><stop offset="1" stop-color="#05080c"/></radialGradient>`;
    const rv = `<radialGradient id="${id}r" cx=".35" cy=".35" r=".7"><stop offset="0" stop-color="#fff6c8"/><stop offset=".45" stop-color="#d19a35"/><stop offset="1" stop-color="#5a3a0c"/></radialGradient>`;
    const defs = [img, dark, rv];
    let body = '';

    if (st.kind === 'legend' || st.kind === 'rare') {
      const legend = st.kind === 'legend';
      const sh = legend ? 'herb' : 'kant'; // legendy: tarcza, rzadkie: ścięty prostokąt
      const pal = legend ? LEG_PAL : RARE_PAL;
      defs.push(grad(pal.grad));
      body += `<path d="${shape(sh, 0)}" fill="url(#${id}t)"/>`;
      body += `<path d="${shape(sh, 4)}" fill="none" stroke="url(#${id}g)" stroke-width="${legend ? 7 : 6}"/>`;
      body += `<path d="${shape(sh, 1)}" fill="none" stroke="${pal.hi}" stroke-width="1" opacity=".8"/>`;
      body += `<path d="${shape(sh, 8)}" fill="none" stroke="#2a1a05" stroke-width="1.6"/>`;
      body += `<path d="${shape(sh, 12)}" fill="url(#${id}d)" stroke="url(#${id}g)" stroke-width="2"/>`;
      if (legend) {
        // gęsta ornamentyka krawędzi
        perim(4.5, 9).forEach(p => body += `<circle cx="${r1(p.x)}" cy="${r1(p.y)}" r="2.1" fill="url(#${id}r)"/>`);
        perim(19, 18).forEach(p => body += `<circle cx="${r1(p.x)}" cy="${r1(p.y)}" r="1.4" fill="#f2c14e" opacity=".8"/>`);
        perim(4.5, 5).forEach(p => body += `<line x1="${r1(p.x)}" y1="${r1(p.y)}" x2="${r1(p.x + p.nx * 3.5)}" y2="${r1(p.y + p.ny * 3.5)}" stroke="#2a1a05" stroke-width=".8" opacity=".6"/>`);
        perim(0.5, 12).forEach(p => {
          const rr = 3.2;
          body += `<path d="M${r1(p.x - p.tx * rr)} ${r1(p.y - p.ty * rr)} A${rr} ${rr} 0 0 0 ${r1(p.x + p.tx * rr)} ${r1(p.y + p.ty * rr)}" fill="none" stroke="#f2c14e" stroke-width="1" opacity=".9"/>`;
        });
        perim(15, 14).forEach(p => {
          const rr = 2.4;
          body += `<path d="M${r1(p.x)} ${r1(p.y - rr)} L${r1(p.x + rr)} ${r1(p.y)} L${r1(p.x)} ${r1(p.y + rr)} L${r1(p.x - rr)} ${r1(p.y)} Z" fill="#c8902a" stroke="#2a1a05" stroke-width=".5"/>`;
        });
        perim(26, 10).forEach(p => {
          const a = 3, bx = p.x + p.nx * 4, by = p.y + p.ny * 4;
          body += `<path d="M${r1(p.x - p.tx * a)} ${r1(p.y - p.ty * a)} L${r1(bx)} ${r1(by)} L${r1(p.x + p.tx * a)} ${r1(p.y + p.ty * a)}" fill="none" stroke="#c8902a" stroke-width=".9" opacity=".7"/>`;
        });
      } else {
        // rzadka: sparsze nity
        ring(4.5, 22).forEach(p => body += `<circle cx="${r1(p.x)}" cy="${r1(p.y)}" r="3" fill="url(#${id}r)" stroke="#2a1a05"/>`);
      }
      // rogi, słoneczny promień, klejnot i wstęga
      const fl = (x, y, sx, sy) => `<g transform="translate(${x} ${y}) scale(${sx} ${sy})"><path d="M0 0 C10 0 18 4 18 14 C18 22 12 26 6 22 C2 19 4 13 9 14 C12 15 12 19 9 19" fill="none" stroke="${pal.acc}" stroke-width="1.6"/></g>`;
      body += fl(20, 20, 1, 1) + fl(W - 20, 20, -1, 1) + fl(20, H - 20, 1, -1) + fl(W - 20, H - 20, -1, -1);
      for (let i = 0; i <= 12; i++) {
        const a = Math.PI + (i / 12) * Math.PI, rr = i % 2 ? 22 : 28;
        body += `<line x1="${r1(W / 2 + Math.cos(a) * 14)}" y1="${r1(4 + Math.sin(a) * 14)}" x2="${r1(W / 2 + Math.cos(a) * rr)}" y2="${r1(4 + Math.sin(a) * rr)}" stroke="${pal.acc}" stroke-width="${i % 2 ? 1 : 2}" stroke-linecap="round"/>`;
      }
      body += `<circle cx="${W / 2}" cy="4" r="9" fill="url(#${id}g)" stroke="#2a1a05" stroke-width="1.2"/>`;
      body += `<path d="M${W / 2} -3 L${W / 2 + 5} 4 L${W / 2} 11 L${W / 2 - 5} 4 Z" fill="#7fd6ff" stroke="#f2c14e" stroke-width="1"/>`;
      if (legend) {
        body += `<path d="M${W / 2 - 62} ${H - 14} L${W / 2 - 40} ${H - 24} L${W / 2 + 40} ${H - 24} L${W / 2 + 62} ${H - 14} L${W / 2 + 44} ${H - 6} L${W / 2 + 40} ${H - 14} L${W / 2 - 40} ${H - 14} L${W / 2 - 44} ${H - 6} Z" fill="url(#${id}g)" stroke="#2a1a05" stroke-width="1.2"/>`;
      }
    } else {
      // zwykłe i zaklęcia: prostokąt z obrzeżem; zaklęcia w kolorze szkoły
      const sc = st.kind === 'school' ? SCHOOL[st.school] : null;
      const rim = sc ? sc.rim : ['#b9b2a6', '#6e675e', '#2a2622', '#8c857a'];
      defs.push(grad(rim));
      body += `<path d="${shape('prost', 0)}" fill="url(#${id}t)"/>`;
      body += `<path d="${shape('prost', 6)}" fill="none" stroke="url(#${id}g)" stroke-width="2"/>`;
      body += `<path d="${shape('prost', 10)}" fill="url(#${id}d)" stroke="url(#${id}g)" stroke-width="1.2"/>`;
      if (sc) {
        body += `<path d="M${W / 2} -3 L${W / 2 + 5} 4 L${W / 2} 11 L${W / 2 - 5} 4 Z" fill="${sc.gem}" stroke="#f2c14e" stroke-width="1"/>`;
        // zaklęcia: podwójna obwódka w kolorze szkoły i runiczne kropki w rogach
        body += `<path d="${shape('prost', 14)}" fill="none" stroke="${sc.gem}" stroke-width="1" opacity=".9"/>`;
        [[14, 14], [W - 14, 14], [14, H - 14], [W - 14, H - 14]].forEach(([x, y]) => {
          body += `<circle cx="${x}" cy="${y}" r="3" fill="${sc.gem}" stroke="#2a1a05" stroke-width=".5"/>`;
        });
      }
    }
    return `<svg class="frame" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true"><defs>${defs.join('')}</defs>${body}</svg>`;
  }

  // Zwraca gotowy element SVG dla karty; hash ustala stały wariant tekstury dla tej karty
  function svgFor(card, hash) {
    const st = styleOf(card);
    return build(st, texFor(st, hash || 0));
  }

  window.Frames = { svgFor };
})();
