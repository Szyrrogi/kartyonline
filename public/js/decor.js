// Bogatsza oprawa pola bitwy: łąka z detalami, ubita ziemia rzędów, frędzle trawy, cząsteczki w powietrzu.
// Wszystko generowane w kodzie (SVG), bez plików graficznych.
(function () {
  'use strict';

  function rng(seed) {
    let s = (seed >>> 0) || 1;
    return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
  }
  const f = (n) => (Math.round(n * 10) / 10).toString();
  const enc = (svg) => `url("data:image/svg+xml;utf8,${encodeURIComponent(svg)}")`;
  const pick = (r, arr) => arr[Math.floor(r() * arr.length)];

  // Pełne tło pola: łąka z trawą, kwiatami, kamieniami, grzybami, krzewami i drzewami na brzegach.
  function meadow(seed = 21, W = 1600, H = 1000) {
    const r = rng(seed);
    const o = [];
    o.push(`<defs>
      <filter id="rough" x="-5%" y="-5%" width="110%" height="110%"><feTurbulence type="fractalNoise" baseFrequency="0.012" numOctaves="4" seed="${seed}"/><feDisplacementMap in="SourceGraphic" scale="36"/></filter>
      <filter id="soft" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="14"/></filter>
      <filter id="blur2"><feGaussianBlur stdDeviation="2.2"/></filter>
      <filter id="grain" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves="3" seed="${seed}"/><feColorMatrix type="saturate" values="0"/><feComponentTransfer><feFuncA type="table" tableValues="0 0.45"/></feComponentTransfer><feBlend in="SourceGraphic" mode="multiply"/></filter>
      <radialGradient id="rock" cx="35%" cy="30%" r="75%"><stop offset="0" stop-color="#b9b3a3"/><stop offset="0.6" stop-color="#7d786b"/><stop offset="1" stop-color="#3f3b33"/></radialGradient>
      <radialGradient id="shadeG" cx="50%" cy="50%" r="50%"><stop offset="0" stop-color="#0b1a05" stop-opacity="0.55"/><stop offset="1" stop-color="#0b1a05" stop-opacity="0"/></radialGradient>
    </defs>`);
    o.push(`<rect width="${W}" height="${H}" fill="#5a7b35"/>`);
    // plamy światła i cienia (duże, rozmyte)
    const greens = ['#4a6a2a', '#6f9440', '#86a84f', '#3d5a22', '#9bb960', '#55763a'];
    for (let i = 0; i < 90; i++) {
      o.push(`<ellipse cx="${f(r() * W)}" cy="${f(r() * H)}" rx="${f(50 + r() * 220)}" ry="${f(25 + r() * 120)}" fill="${pick(r, greens)}" opacity="${f(0.18 + r() * 0.3)}" filter="url(#soft)"/>`);
    }
    // ślady kół i przydeptana ścieżka (z poszarpanymi brzegami)
    for (let i = 0; i < 4; i++) {
      const y0 = H * (0.12 + i * 0.25);
      let d = `M ${f(-80)} ${f(y0)}`;
      for (let k = 1; k <= 7; k++) d += ` Q ${f(k * W / 7 - W / 14)} ${f(y0 + (r() - 0.5) * 240)} ${f(k * W / 7)} ${f(y0 + (r() - 0.5) * 180)}`;
      o.push(`<path d="${d}" stroke="#8b6b42" stroke-width="${f(70 + r() * 50)}" fill="none" opacity="0.32" stroke-linecap="round" filter="url(#rough)"/>`);
      o.push(`<path d="${d}" stroke="#4e3a20" stroke-width="${f(3 + r() * 3)}" fill="none" opacity="0.28" stroke-dasharray="${f(10 + r() * 10)} ${f(6 + r() * 8)}" transform="translate(0 ${f(-14)})"/>`);
      o.push(`<path d="${d}" stroke="#4e3a20" stroke-width="${f(3 + r() * 3)}" fill="none" opacity="0.28" stroke-dasharray="${f(10 + r() * 10)} ${f(6 + r() * 8)}" transform="translate(0 ${f(14)})"/>`);
    }
    // drzewa i krzewy na brzegach
    for (let i = 0; i < 14; i++) {
      const left = i % 2 === 0;
      const x = left ? -20 + r() * 110 : W - 90 - r() * 110;
      const y = r() * H;
      const s = 0.8 + r() * 0.9;
      o.push(`<ellipse cx="${f(x + 24 * s)}" cy="${f(y + 24 * s)}" rx="${f(60 * s)}" ry="${f(28 * s)}" fill="url(#shadeG)"/>`);
      o.push(`<rect x="${f(x + 20 * s)}" y="${f(y)}" width="${f(8 * s)}" height="${f(40 * s)}" fill="#4a3320"/>`);
      o.push(`<path d="M ${f(x - 24 * s + 24 * s)} ${f(y - 10 * s)} q ${f(-40 * s)} ${f(-30 * s)} ${f(-6 * s)} ${f(-70 * s)} q ${f(30 * s)} ${f(-20 * s)} ${f(40 * s)} ${f(0)} q ${f(44 * s)} ${f(30 * s)} ${f(20 * s)} ${f(70 * s)} q ${f(-24 * s)} ${f(14 * s)} ${f(-54 * s)} ${f(0)} z" fill="${pick(r, ['#2e4c1d', '#3a5c24', '#264018'])}" stroke="#1c2e12" stroke-width="1.5"/>`);
      o.push(`<circle cx="${f(x + 10 * s)}" cy="${f(y - 42 * s)}" r="${f(14 * s)}" fill="#4d7530" opacity="0.8"/>`);
    }
    // krzewy (klastry okręgów)
    for (let i = 0; i < 34; i++) {
      const cx = r() * W, cy = r() * H, base = pick(r, ['#2f4f1d', '#3d6024', '#5a7f35']);
      for (let k = 0; k < 6; k++) {
        o.push(`<circle cx="${f(cx + (r() - 0.5) * 34)}" cy="${f(cy + (r() - 0.5) * 18)}" r="${f(8 + r() * 10)}" fill="${base}" stroke="#1d2f12" stroke-opacity="0.5" stroke-width="1"/>`);
      }
      o.push(`<circle cx="${f(cx - 4)}" cy="${f(cy - 6)}" r="3" fill="#9fc95a" opacity="0.5"/>`);
    }
    // źdźbła trawy (gęsto, w grupach)
    for (let i = 0; i < 2600; i++) {
      const x = r() * W, y = r() * H, s = 4 + r() * 12, lean = (r() - 0.5) * 7;
      const dark = r() < 0.55;
      o.push(`<path d="M${f(x)} ${f(y)} q${f(lean * 0.3)} ${f(-s * 0.6)} ${f(lean)} ${f(-s)}" stroke="${dark ? '#26401a' : '#4a6e2b'}" stroke-width="1.2" fill="none" stroke-linecap="round" opacity="0.8"/>`);
      if (r() < 0.6) o.push(`<path d="M${f(x + 2)} ${f(y)} q${f(lean * 0.2)} ${f(-s * 0.5)} ${f(lean * 0.9 + 2)} ${f(-s * 0.85)}" stroke="#9cc063" stroke-width="0.8" fill="none" opacity="0.55"/>`);
    }
    // kwiaty (pojedyncze i w kępach)
    const petals = ['#fde68a', '#f9a8d4', '#ffffff', '#c4b5fd', '#fca5a5', '#fef08a', '#fb923c', '#93c5fd'];
    for (let i = 0; i < 360; i++) {
      const cx = r() * W, cy = r() * H, c = pick(r, petals), s = 2 + r() * 1.8;
      const cluster = r() < 0.4 ? 3 : 1;
      for (let k = 0; k < cluster; k++) {
        const x = cx + (k ? (r() - 0.5) * 12 : 0), y = cy + (k ? (r() - 0.5) * 8 : 0);
        o.push(`<g><circle cx="${f(x - s)}" cy="${f(y)}" r="${f(s)}" fill="${c}"/><circle cx="${f(x + s)}" cy="${f(y)}" r="${f(s)}" fill="${c}"/><circle cx="${f(x)}" cy="${f(y - s)}" r="${f(s)}" fill="${c}"/><circle cx="${f(x)}" cy="${f(y + s)}" r="${f(s)}" fill="${c}"/><circle cx="${f(x)}" cy="${f(y)}" r="${f(s * 0.7)}" fill="#facc15"/></g>`);
      }
    }
    // grzyby
    for (let i = 0; i < 40; i++) {
      const x = r() * W, y = r() * H, s = 0.7 + r() * 0.9;
      const red = r() < 0.5;
      o.push(`<rect x="${f(x - 1.5 * s)}" y="${f(y)}" width="${f(3 * s)}" height="${f(7 * s)}" fill="#efe6cf"/>`);
      o.push(`<path d="M ${f(x - 7 * s)} ${f(y + 1 * s)} q ${f(7 * s)} ${f(-11 * s)} ${f(14 * s)} 0 z" fill="${red ? '#c0392b' : '#8b5a2b'}"/>`);
      if (red) o.push(`<circle cx="${f(x - 2 * s)}" cy="${f(y - 2 * s)}" r="${f(1.2 * s)}" fill="#fff5e6"/><circle cx="${f(x + 3 * s)}" cy="${f(y - 1 * s)}" r="${f(1 * s)}" fill="#fff5e6"/>`);
    }
    // kamienie i głazy
    for (let i = 0; i < 70; i++) {
      const x = r() * W, y = r() * H, s = 4 + r() * 14;
      o.push(`<ellipse cx="${f(x + s * 0.2)}" cy="${f(y + s * 0.45)}" rx="${f(s * 0.9)}" ry="${f(s * 0.35)}" fill="#0b1a05" opacity="0.35"/>`);
      o.push(`<path d="M ${f(x - s)} ${f(y)} q ${f(s * 0.2)} ${f(-s * 0.9)} ${f(s)} ${f(-s * 0.8)} q ${f(s * 0.9)} ${f(0)} ${f(s)} ${f(s * 0.8)} q ${f(-s * 0.1)} ${f(s * 0.6)} ${f(-s)} ${f(s * 0.5)} q ${f(-s * 0.9)} ${f(0)} ${f(-s)} ${f(-s * 0.5)} z" fill="url(#rock)" stroke="#2a2620" stroke-width="0.8"/>`);
    }
    // drobne kamyki
    for (let i = 0; i < 240; i++) {
      o.push(`<ellipse cx="${f(r() * W)}" cy="${f(r() * H)}" rx="${f(1 + r() * 2.5)}" ry="${f(0.8 + r() * 1.6)}" fill="${pick(r, ['#8a847a', '#5c5548', '#a39d8e'])}" opacity="0.85"/>`);
    }
    // opadłe liście
    for (let i = 0; i < 160; i++) {
      o.push(`<ellipse cx="${f(r() * W)}" cy="${f(r() * H)}" rx="${f(2 + r() * 2.5)}" ry="${f(1 + r())}" transform="rotate(${f(r() * 180)})" fill="${pick(r, ['#8a4b1c', '#b5651d', '#c9a227', '#6b3a14'])}" opacity="0.8"/>`);
    }
    // ziarnisty szum całości
    o.push(`<rect width="${W}" height="${H}" fill="#000" filter="url(#grain)" opacity="0.16"/>`);
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid slice">${o.join('')}</svg>`;
  }

  // Ubita ziemia rzędu: nierówne brzegi, koleiny, ślady, kamyki, źdźbła.
  function lane(seed = 7, W = 800, H = 160) {
    const r = rng(seed);
    const o = [];
    o.push(`<defs>
      <filter id="edge" x="-3%" y="-10%" width="106%" height="120%"><feTurbulence type="fractalNoise" baseFrequency="0.05 0.3" numOctaves="3" seed="${seed}"/><feDisplacementMap in="SourceGraphic" scale="14"/></filter>
      <filter id="blur3"><feGaussianBlur stdDeviation="5"/></filter>
      <filter id="grain" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency="1.4" numOctaves="2" seed="${seed}"/><feColorMatrix type="saturate" values="0"/><feComponentTransfer><feFuncA type="table" tableValues="0 0.55"/></feComponentTransfer><feBlend in="SourceGraphic" mode="multiply"/></filter>
    </defs>`);
    o.push(`<g filter="url(#edge)"><rect width="${W}" height="${H}" fill="#7b5a36"/>`);
    for (let i = 0; i < 26; i++) {
      o.push(`<ellipse cx="${f(r() * W)}" cy="${f(r() * H)}" rx="${f(20 + r() * 60)}" ry="${f(8 + r() * 26)}" fill="${pick(r, ['#5e4226', '#9a7650', '#6b4c2c', '#a88a5e'])}" opacity="${f(0.3 + r() * 0.3)}" filter="url(#blur3)"/>`);
    }
    o.push(`<path d="M0 ${f(H * 0.35)} Q ${f(W * 0.25)} ${f(H * 0.28)} ${f(W * 0.5)} ${f(H * 0.36)} T ${W} ${f(H * 0.33)}" stroke="#4a3219" stroke-width="5" fill="none" opacity="0.5"/>`);
    o.push(`<path d="M0 ${f(H * 0.66)} Q ${f(W * 0.3)} ${f(H * 0.72)} ${f(W * 0.6)} ${f(H * 0.64)} T ${W} ${f(H * 0.68)}" stroke="#4a3219" stroke-width="4" fill="none" opacity="0.45"/>`);
    o.push(`</g>`);
    // ślady stóp i kamyki
    for (let i = 0; i < 60; i++) {
      o.push(`<ellipse cx="${f(r() * W)}" cy="${f(r() * H)}" rx="${f(2 + r() * 3)}" ry="${f(1 + r() * 2)}" fill="${pick(r, ['#3f2c17', '#8a6b43', '#c2a26e', '#5a4124'])}" opacity="0.75"/>`);
    }
    // pęknięcia
    for (let i = 0; i < 9; i++) {
      const x = r() * W, y = r() * H;
      o.push(`<path d="M${f(x)} ${f(y)} l${f(8 + r() * 14)} ${f((r() - 0.5) * 10)} l${f(6 + r() * 10)} ${f((r() - 0.5) * 8)}" stroke="#3a2813" stroke-width="0.9" fill="none" opacity="0.55"/>`);
    }
    // źdźbła suchej trawy przy krawędziach
    for (let i = 0; i < 90; i++) {
      const x = r() * W, top = r() < 0.5, y = top ? r() * 22 : H - r() * 22, s = 6 + r() * 10;
      o.push(`<path d="M${f(x)} ${f(y)} q${f((r() - 0.5) * 4)} ${f(top ? s : -s)} ${f((r() - 0.5) * 8)} ${f(top ? s * 1.2 : -s * 1.2)}" stroke="${pick(r, ['#6d8a3a', '#8aa04c', '#9c8a4a'])}" stroke-width="1.2" fill="none" stroke-linecap="round" opacity="0.8"/>`);
    }
    o.push(`<rect width="${W}" height="${H}" fill="#000" filter="url(#grain)" opacity="0.22"/>`);
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">${o.join('')}</svg>`;
  }

  // Frędzle trawy na brzegu rzędu.
  function fringe(seed = 3, W = 480, H = 24) {
    const r = rng(seed);
    const o = [];
    for (let i = 0; i < 180; i++) {
      const x = r() * W, s = 8 + r() * 14, lean = (r() - 0.5) * 8;
      o.push(`<path d="M${f(x)} ${H} q${f(lean * 0.3)} ${f(-s * 0.6)} ${f(lean)} ${f(-s)}" stroke="${pick(r, ['#2f4c1a', '#4a6e2b', '#6e9340', '#355a20'])}" stroke-width="${f(1 + r())}" fill="none" stroke-linecap="round"/>`);
    }
    for (let i = 0; i < 16; i++) {
      const x = r() * W, c = pick(r, ['#fde68a', '#f9a8d4', '#ffffff', '#fca5a5']);
      o.push(`<circle cx="${f(x)}" cy="${f(H - 4 - r() * 6)}" r="${f(1.6 + r())}" fill="${c}"/>`);
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">${o.join('')}</svg>`;
  }

  function apply() {
    const root = document.documentElement.style;
    root.setProperty('--meadow', enc(meadow()));
    root.setProperty('--lane', enc(lane()));
    root.setProperty('--fringe', enc(fringe()));
  }

  // Cząsteczki pyłków i światło słońca nad polem.
  function ambient() {
    const wrap = document.querySelector('.board-wrap');
    if (!wrap || wrap.dataset.ambient) return;
    wrap.dataset.ambient = '1';
    const r = rng(99);
    for (let i = 0; i < 46; i++) {
      const p = document.createElement('span');
      p.className = 'pollen';
      p.style.left = (r() * 100) + '%';
      p.style.top = (r() * 100) + '%';
      p.style.animationDuration = (9 + r() * 10) + 's';
      p.style.animationDelay = (-r() * 12) + 's';
      p.style.width = p.style.height = (2 + r() * 3) + 'px';
      wrap.append(p);
    }
  }

  const Decor = { meadow, lane, fringe, apply, ambient };
  window.Decor = Decor;
  if (window.Art) {
    window.Art.setMeadow = apply;
  }
  document.addEventListener('DOMContentLoaded', () => { apply(); });
})();
