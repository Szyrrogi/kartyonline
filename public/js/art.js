// Grafika generowana w kodzie (SVG/emoji): łąka, wieże, ikony frakcji i szkół. Bez plików graficznych.
(function () {
  'use strict';

  function rng(seed) {
    let s = seed >>> 0 || 1;
    return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
  }

  // Łąka z przydeptaną ścieżką i kwiatami – tło pola bitwy.
  function meadowSvg(seed = 11, W = 1600, H = 1000) {
    const r = rng(seed);
    const f = (n) => n.toFixed(1);
    const out = [];
    out.push(`<defs>
      <filter id="grain" x="0" y="0" width="100%" height="100%">
        <feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" seed="${seed}" result="n"/>
        <feColorMatrix type="saturate" values="0"/>
        <feComponentTransfer><feFuncA type="table" tableValues="0 0.35"/></feComponentTransfer>
        <feBlend in="SourceGraphic" mode="multiply"/>
      </filter>
      <filter id="soft"><feGaussianBlur stdDeviation="18"/></filter>
    </defs>`);
    out.push(`<rect width="${W}" height="${H}" fill="#587a33"/>`);
    // plamy trawy o różnym odcieniu
    const greens = ['#4a6b2b', '#6b8f3c', '#7fa048', '#3f5d24', '#8fae55'];
    for (let i = 0; i < 70; i++) {
      out.push(`<ellipse cx="${f(r() * W)}" cy="${f(r() * H)}" rx="${f(40 + r() * 180)}" ry="${f(20 + r() * 90)}" fill="${greens[i % greens.length]}" opacity="${f(0.25 + r() * 0.25)}" filter="url(#soft)"/>`);
    }
    // przydeptana ścieżka (kilka pasm ziemi)
    for (let i = 0; i < 3; i++) {
      let d = `M ${f(-60)} ${f(H * (0.2 + i * 0.3))}`;
      for (let k = 1; k <= 6; k++) d += ` Q ${f(k * W / 6 - W / 12)} ${f(H * (0.2 + i * 0.3) + (r() - 0.5) * 260)} ${f(k * W / 6)} ${f(H * (0.2 + i * 0.3) + (r() - 0.5) * 200)}`;
      out.push(`<path d="${d}" stroke="#8b6b42" stroke-width="${f(70 + r() * 50)}" fill="none" opacity="0.35" stroke-linecap="round" filter="url(#soft)"/>`);
      out.push(`<path d="${d}" stroke="#6e5230" stroke-width="${f(10 + r() * 14)}" fill="none" opacity="0.18" stroke-linecap="round"/>`);
    }
    // źdźbła trawy
    for (let i = 0; i < 1100; i++) {
      const x = r() * W, y = r() * H, s = 5 + r() * 11, lean = (r() - 0.5) * 6;
      out.push(`<path d="M${f(x)} ${f(y)} q${f(lean * 0.3)} ${f(-s * 0.6)} ${f(lean)} ${f(-s)} M${f(x)} ${f(y)} q${f(-lean * 0.2)} ${f(-s * 0.5)} ${f(-lean * 0.9 - 1)} ${f(-s * 0.9)} M${f(x)} ${f(y)} q${f(lean * 0.6)} ${f(-s * 0.4)} ${f(lean * 1.3 + 2)} ${f(-s * 0.7)}" stroke="${r() < 0.5 ? '#2f4a1b' : '#3d5e24'}" stroke-width="1.3" fill="none" stroke-linecap="round" opacity="0.75"/>`);
    }
    // kwiaty
    const petals = ['#fde68a', '#f9a8d4', '#ffffff', '#c4b5fd', '#fca5a5', '#fef08a'];
    for (let i = 0; i < 170; i++) {
      const x = r() * W, y = r() * H, c = petals[Math.floor(r() * petals.length)], s = 2 + r() * 1.6;
      out.push(`<g opacity="0.9"><circle cx="${f(x - s)}" cy="${f(y)}" r="${f(s)}" fill="${c}"/><circle cx="${f(x + s)}" cy="${f(y)}" r="${f(s)}" fill="${c}"/><circle cx="${f(x)}" cy="${f(y - s)}" r="${f(s)}" fill="${c}"/><circle cx="${f(x)}" cy="${f(y + s)}" r="${f(s)}" fill="${c}"/><circle cx="${f(x)}" cy="${f(y)}" r="${f(s * 0.7)}" fill="#facc15"/></g>`);
    }
    // kamyki i ścierwo ziemi
    for (let i = 0; i < 90; i++) {
      out.push(`<ellipse cx="${f(r() * W)}" cy="${f(r() * H)}" rx="${f(1.5 + r() * 3)}" ry="${f(1 + r() * 2)}" fill="${r() < 0.5 ? '#8a847a' : '#5c5548'}" opacity="0.8"/>`);
    }
    // ziarno (szum) nakładane na całość
    out.push(`<rect width="${W}" height="${H}" fill="#000" filter="url(#grain)" opacity="0.16"/>`);
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid slice">${out.join('')}</svg>`;
  }

  // Tekstura ubitej ziemi dla rzędów.
  function dirtSvg(seed = 5) {
    const r = rng(seed);
    const parts = [`<rect width="200" height="200" fill="#7a5d39"/>`];
    for (let i = 0; i < 260; i++) {
      const c = ['#5c4329', '#8f6d44', '#9c7b4f', '#6a4e2f'][Math.floor(r() * 4)];
      parts.push(`<ellipse cx="${(r() * 200).toFixed(1)}" cy="${(r() * 200).toFixed(1)}" rx="${(1 + r() * 4).toFixed(1)}" ry="${(0.6 + r() * 2).toFixed(1)}" fill="${c}" opacity="0.6"/>`);
    }
    for (let i = 0; i < 40; i++) {
      parts.push(`<path d="M${(r() * 200).toFixed(1)} ${(r() * 200).toFixed(1)} l${(r() * 6 - 3).toFixed(1)} ${(3 + r() * 6).toFixed(1)}" stroke="#4a3520" stroke-width="0.8" opacity="0.5"/>`);
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200">${parts.join('')}</svg>`;
  }

  // Kamienna wieża z proporcem gracza.
  function towerSvg(color) {
    return `<svg class="tower-svg" viewBox="0 0 90 104" xmlns="http://www.w3.org/2000/svg">
      <ellipse cx="45" cy="100" rx="34" ry="5" fill="#0007"/>
      <path d="M20 96 L24 40 L66 40 L70 96 Z" fill="#8f8b80" stroke="#3f3c35" stroke-width="2.4"/>
      <path d="M24 40 L66 40 L66 48 L24 48 Z" fill="#6e6a61"/>
      <g fill="#8f8b80" stroke="#3f3c35" stroke-width="2">
        <rect x="18" y="26" width="12" height="14"/><rect x="39" y="26" width="12" height="14"/><rect x="60" y="26" width="12" height="14"/>
      </g>
      <path d="M26 58 Q34 54 42 58" stroke="#3f3c35" stroke-width="1.5" fill="none" opacity=".6"/>
      <path d="M40 72 L40 62 Q45 56 50 62 L50 72 Z" fill="#2a1e12"/>
      <rect x="37" y="72" width="16" height="24" fill="#2a1e12"/>
      <path d="M45 8 L45 28" stroke="#2a1e12" stroke-width="2.2"/>
      <path d="M46 9 L70 16 L46 23 Z" fill="${color}" stroke="#1a1208" stroke-width="1"/>
      <circle cx="45" cy="6" r="2.4" fill="#fbbf24"/>
    </svg>`;
  }

  const FACTION_ART = { neutral: '👹', nomad: '🐪', human: '🛡️', necro: '💀', dwarf: '⛏️' };
  const SCHOOL_ART = { water: '💧', earth: '🪨', fire: '🔥', air: '🌪️' };
  function artFor(c) {
    if (c.id === 'coin') return '🪙';
    if (c.type === 'spell') return SCHOOL_ART[c.school] || '✨';
    if (c.tower) return '🏰';
    if (c.tags && c.tags.includes('Anioł')) return '👼';
    if (c.tags && c.tags.includes('Piart')) return '🏴‍☠️';
    if (c.tags && c.tags.includes('Pirat')) return '🏴‍☠️';
    if (c.tags && c.tags.includes('Potwór')) return '🐲';
    if (c.id && c.id.startsWith('k_sokol')) return '🦅';
    if (c.id && c.id.startsWith('h_lucznik')) return '🏹';
    if (c.id && c.id.startsWith('h_mag')) return '🧙';
    if (c.id && c.id.startsWith('h_gryf')) return '🦅';
    if (c.id && c.id.startsWith('h_kon')) return '🐎';
    if (c.id && c.id.startsWith('d_smok')) return '🐉';
    if (c.id && c.id.startsWith('d_')) return '⛏️';
    if (c.id && c.id.startsWith('c_')) return '💀';
    return FACTION_ART[c.faction] || '⚔️';
  }

  function setMeadow() {
    const svg = meadowSvg(11);
    const url = `url("data:image/svg+xml;utf8,${encodeURIComponent(svg)}")`;
    document.documentElement.style.setProperty('--meadow', url);
    const dirt = dirtSvg(9);
    document.documentElement.style.setProperty('--dirt', `url("data:image/svg+xml;utf8,${encodeURIComponent(dirt)}")`);
  }

  // Grafiki kart z folderu public/img/cards (serwer zwraca mapę id -> adres pliku).
  let CARD_ART = {};
  async function loadCardArt() {
    try {
      const res = await fetch('/api/cardart', { cache: 'no-store' });
      CARD_ART = await res.json();
    } catch (e) { CARD_ART = {}; }
    return CARD_ART;
  }
  function hasArt(cid) { return !!CARD_ART[cid]; }
  // Element z grafiką: zdjęcie karty, a gdy go nie ma – emoji na medalionie.
  function artNode(c, cls = 'art') {
    const node = document.createElement('div');
    node.className = cls;
    if (c && CARD_ART[c.id]) {
      node.classList.add('has-img');
      node.style.backgroundImage = `url("${CARD_ART[c.id]}")`;
    } else {
      node.textContent = artFor(c || {});
    }
    return node;
  }

  // Dopasowanie tekstu do pola: zmniejszamy czcionkę, aż cała treść zmieści się w środku.
  function fitOne(el) {
    el.style.fontSize = '';
    const max = parseFloat(getComputedStyle(el).fontSize) || 12;
    const min = 6;
    let size = max;
    el.style.fontSize = size + 'px';
    while (size > min && (el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1)) {
      size -= 0.5;
      el.style.fontSize = size + 'px';
    }
  }
  function fitAll(root = document) {
    root.querySelectorAll && root.querySelectorAll('.fit').forEach(el => { if (el.offsetParent !== null) fitOne(el); });
  }
  let fitQueued = false;
  function queueFit() {
    if (fitQueued) return;
    fitQueued = true;
    requestAnimationFrame(() => { fitQueued = false; fitAll(); });
  }
  // Pochylenie karty za kursorem (efekt 3D jak w karciankach).
  document.addEventListener('pointermove', (e) => {
    const card = e.target && e.target.closest ? e.target.closest('.card.tilt') : null;
    if (!card) return;
    const r = card.getBoundingClientRect();
    const px = (e.clientX - r.left) / r.width - 0.5;
    const py = (e.clientY - r.top) / r.height - 0.5;
    card.style.setProperty('--rx', (-py * 14).toFixed(2) + 'deg');
    card.style.setProperty('--ry', (px * 14).toFixed(2) + 'deg');
    card.style.setProperty('--mx', ((px + 0.5) * 100).toFixed(0) + '%');
    card.style.setProperty('--my', ((py + 0.5) * 100).toFixed(0) + '%');
  }, true);
  document.addEventListener('pointerout', (e) => {
    const card = e.target && e.target.closest ? e.target.closest('.card.tilt') : null;
    if (card && !card.contains(e.relatedTarget)) {
      card.style.setProperty('--rx', '0deg');
      card.style.setProperty('--ry', '0deg');
    }
  }, true);
  // Po każdej zmianie widoku dopasuj teksty (renderowanie jest asynchroniczne względem DOM).
  if (typeof MutationObserver !== 'undefined') {
    new MutationObserver(queueFit).observe(document.body, { childList: true, subtree: true });
  }

  window.Art = { meadowSvg, towerSvg, artFor, setMeadow, loadCardArt, hasArt, artNode, fitAll };
})();
