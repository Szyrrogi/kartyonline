// Warstwa animacji planszy. Czysty DOM + Web Animations API. Nie zna zasad gry:
// dostaje prostokąty, kolory szkół i liczby, i sam układa cząsteczki.
(function () {
  'use strict';
  const EASE_OUT = 'cubic-bezier(.15,.75,.25,1)';
  const EASE_IN = 'cubic-bezier(.5,0,.85,.4)';
  const rnd = (a, b) => a + Math.random() * (b - a);
  const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
  const mid = (r) => ({ x: r.left + r.width / 2, y: r.top + r.height / 2 });

  // Palety szkół magii (klucze jak w danych kart; nieznana szkoła dostaje złoto).
  const PAL = {
    fire: ['#fff6d0', '#ffd166', '#ff8a2a', '#ff4a1c', '#8a1c0a'],
    water: ['#ffffff', '#d6f4ff', '#7fd0ff', '#3a9be0', '#1d5a8a'],
    earth: ['#f4e4b8', '#d9b77a', '#a77a44', '#6b4a2a', '#3a2814'],
    air: ['#ffffff', '#eef9ff', '#bfe6ff', '#8fd0f0', '#5a9fc8'],
    gold: ['#fff3c4', '#ffd27a', '#e0a040', '#b56a1a'],
    blood: ['#ffd0c4', '#ff6b4a', '#c0392b', '#6b0f0f'],
  };
  const palOf = (school) => PAL[school] || PAL.gold;

  function layer() {
    let l = document.getElementById('anim-layer');
    if (!l) { l = document.createElement('div'); l.id = 'anim-layer'; document.body.append(l); }
    return l;
  }
  function make(cls, x, y, w, h) {
    const d = document.createElement('div');
    d.className = cls;
    d.style.left = x + 'px';
    d.style.top = y + 'px';
    if (w != null) d.style.width = w + 'px';
    if (h != null) d.style.height = h + 'px';
    layer().append(d);
    return d;
  }
  function gone(node, ms) { setTimeout(() => node.remove(), ms); }

  // Fala uderzeniowa: pierścień rozszerzający się i gasnący.
  function ring(c, color, size = 120, dur = 520, width = 3) {
    const r = make('anim-ring', c.x, c.y, size, size);
    r.style.borderColor = color;
    r.style.borderWidth = width + 'px';
    const a = r.animate([
      { transform: 'translate(-50%,-50%) scale(.1)', opacity: 1 },
      { transform: 'translate(-50%,-50%) scale(1)', opacity: 0 },
    ], { duration: dur, easing: EASE_OUT, fill: 'forwards' });
    a.onfinish = () => r.remove();
  }

  // Cząsteczki w jednym rozbłysku. kind: spark | ember | drop | shard | smoke | glow.
  function particles(c, opts = {}) {
    const n = opts.n || 16, spread = opts.spread || 70, colors = opts.colors || PAL.gold;
    const kind = opts.kind || 'spark';
    for (let i = 0; i < n; i++) {
      const ang = rnd(0, Math.PI * 2);
      const dist = spread * rnd(0.45, 1.25);
      let dx = Math.cos(ang) * dist, dy = Math.sin(ang) * dist;
      let dur = rnd(420, 760), ease = EASE_OUT, rot = rnd(-360, 360), size = rnd(3, 7);
      let cls = 'anim-spark';
      if (kind === 'ember') { dy = -Math.abs(dy) - rnd(40, 110); dur = rnd(700, 1200); cls = 'anim-ember'; size = rnd(3, 6); }
      if (kind === 'drop') { dy = -Math.abs(dy) * 0.6 + rnd(0, 30); dur = rnd(520, 820); ease = EASE_IN; cls = 'anim-drop'; size = rnd(3, 6); }
      if (kind === 'shard') { cls = 'anim-shard'; size = rnd(6, 13); dur = rnd(600, 980); rot = rnd(-720, 720); dy += rnd(20, 60); }
      if (kind === 'smoke') { cls = 'anim-smoke'; size = rnd(26, 52); dur = rnd(1100, 1700); dy = -rnd(30, 80); dx *= 0.5; rot = rnd(-40, 40); }
      if (kind === 'glow') { cls = 'anim-glow'; size = rnd(18, 36); dur = rnd(380, 620); dx *= 0.4; dy *= 0.4; }
      const col = pick(colors);
      const d = make(cls, c.x, c.y, size, cls === 'anim-shard' ? size * 0.45 : size);
      if (kind !== 'smoke') d.style.background = col;
      if (kind === 'smoke') d.style.background = 'radial-gradient(circle, rgba(80,70,60,.75), rgba(40,34,28,0) 70%)';
      if (kind === 'glow') d.style.background = 'radial-gradient(circle, ' + col + ', rgba(255,255,255,0) 70%)';
      if (kind !== 'smoke' && kind !== 'glow') d.style.boxShadow = '0 0 6px ' + col;
      const tx = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`;
      const from = `translate(-50%,-50%) rotate(0deg) scale(${kind === 'smoke' ? 0.4 : 1})`;
      const to = `${tx} rotate(${rot}deg) scale(${kind === 'smoke' ? 1.6 : 0.1})`;
      const an = d.animate([
        { transform: from, opacity: kind === 'smoke' ? 0.9 : 1 },
        { transform: to, opacity: 0 },
      ], { duration: dur, delay: rnd(0, 60), easing: ease, fill: 'forwards' });
      an.onfinish = () => d.remove();
    }
  }

  // Pełny wybuch: pierścienie, iskry, odłamki, żar i dym.
  function explode(c, school = 'gold', power = 1) {
    const col = palOf(school);
    const p = Math.max(0.5, Math.min(2.2, power));
    ring(c, col[1], 90 * p, 420, 3);
    ring(c, col[2], 160 * p, 620, 2);
    particles(c, { n: Math.round(22 * p), spread: 90 * p, colors: col, kind: 'spark' });
    particles(c, { n: Math.round(10 * p), spread: 70 * p, colors: col, kind: 'shard' });
    particles(c, { n: Math.round(12 * p), spread: 60 * p, colors: col, kind: 'ember' });
    particles(c, { n: Math.round(4 * p), spread: 40 * p, colors: col, kind: 'smoke' });
    particles(c, { n: Math.round(6 * p), spread: 30 * p, colors: col, kind: 'glow' });
  }

  // Fly: karta z rewersem po łuku, ślad z kropek i iskry po wylądowaniu.
  function fly(from, to, o = {}) {
    if (!from || !to) return Promise.resolve();
    const dur = o.dur || 680, arc = o.arc == null ? 110 : o.arc, delay = o.delay || 0;
    const a = mid(from), b = mid(to);
    const dx = b.x - a.x, dy = b.y - a.y;
    const rot = dx >= 0 ? 10 : -10;
    return new Promise((res) => setTimeout(() => {
      const card = make('anim-card' + (o.cls ? ' ' + o.cls : ''), from.left, from.top, from.width, from.height);
      if (o.face) card.append(o.face);
      const anim = card.animate([
        { transform: 'translate(0,0) rotate(0deg) scale(1)', opacity: 1 },
        { transform: `translate(${dx * 0.5}px, ${dy * 0.5 - arc}px) rotate(${rot}deg) scale(1.15)`, opacity: 1, offset: 0.5 },
        { transform: `translate(${dx}px, ${dy}px) rotate(0deg) scale(0.9)`, opacity: 0.95 },
      ], { duration: dur, easing: EASE_OUT, fill: 'forwards' });
      const t0 = performance.now();
      const tick = setInterval(() => {
        const t = Math.min(1, (performance.now() - t0) / dur);
        const x = a.x + dx * t, y = a.y + dy * t - 4 * arc * t * (1 - t);
        const d = make('anim-trail' + (o.trail ? ' ' + o.trail : ''), x - 6, y - 6);
        requestAnimationFrame(() => { d.style.opacity = '0'; d.style.transform = 'scale(.2)'; });
        gone(d, 420);
        if (t >= 1) clearInterval(tick);
      }, 24);
      anim.onfinish = () => {
        clearInterval(tick);
        card.remove();
        if (o.burst !== false) particles(b, { n: 10, spread: 40, colors: palOf(o.school), kind: 'spark' });
        if (o.onLand) o.onLand();
        res();
      };
    }, delay));
  }

  // Zaklęcie: kula w kolorze szkoły leci od źródła do celu, zostawia ślad, a na celu wybucha.
  function spell(school, from, to, o = {}) {
    if (!from || !to) return Promise.resolve();
    const col = palOf(school);
    const a = mid(from), b = mid(to);
    const dur = o.dur || 620, delay = o.delay || 0;
    const dx = b.x - a.x, dy = b.y - a.y;
    return new Promise((res) => setTimeout(() => {
      const orb = make('anim-orb', a.x, a.y, 26, 26);
      orb.style.background = 'radial-gradient(circle, #ffffff 0%, ' + col[1] + ' 45%, ' + col[2] + ' 75%, rgba(0,0,0,0) 100%)';
      orb.style.boxShadow = '0 0 18px ' + col[1] + ', 0 0 34px ' + col[2];
      const an = orb.animate([
        { transform: 'translate(-50%,-50%) scale(.5)', opacity: 0 },
        { transform: 'translate(-50%,-50%) scale(1.1)', opacity: 1, offset: 0.12 },
        { transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px)) scale(1)`, opacity: 1 },
      ], { duration: dur, easing: 'cubic-bezier(.4,.1,.6,1)', fill: 'forwards' });
      const t0 = performance.now();
      const tick = setInterval(() => {
        const t = Math.min(1, (performance.now() - t0) / dur);
        const x = a.x + dx * t, y = a.y + dy * t;
        for (let k = 0; k < 2; k++) {
          const s = make('anim-spark', x + rnd(-6, 6), y + rnd(-6, 6), rnd(3, 7), rnd(3, 7));
          s.style.background = pick(col);
          s.style.boxShadow = '0 0 6px ' + col[1];
          const sa = s.animate([{ opacity: 1, transform: 'translate(-50%,-50%) scale(1)' }, { opacity: 0, transform: `translate(calc(-50% + ${rnd(-30, 30)}px), calc(-50% + ${rnd(-30, 30)}px)) scale(.2)` }], { duration: rnd(320, 520), fill: 'forwards' });
          sa.onfinish = () => s.remove();
        }
        if (t >= 1) clearInterval(tick);
      }, 20);
      an.onfinish = () => {
        clearInterval(tick);
        orb.remove();
        explode(b, school, o.power || 1.2);
        if (o.onHit) o.onHit();
        res();
      };
    }, delay));
  }

  // Trafienie: drżenie, błysk, pierścień, iskry, odłamki i liczba obrażeń.
  function impact(node, n, delay = 0, school = 'blood') {
    setTimeout(() => {
      if (!node || !node.getBoundingClientRect) return;
      const r = node.getBoundingClientRect();
      if (!r.width) return;
      const c = mid(r);
      node.animate([
        { transform: 'translate(0,0)' }, { transform: 'translate(-7px,2px)' }, { transform: 'translate(7px,-3px)' },
        { transform: 'translate(-5px,2px)' }, { transform: 'translate(3px,-1px)' }, { transform: 'translate(0,0)' },
      ], { duration: 360, easing: 'linear' });
      node.animate([
        { filter: 'brightness(1) saturate(1)' }, { filter: 'brightness(2.6) saturate(.3) sepia(1) hue-rotate(-30deg)' }, { filter: 'brightness(1) saturate(1)' },
      ], { duration: 460 });
      ring(c, '#ff6b4a', 110, 420, 3);
      particles(c, { n: 26, spread: 80, colors: palOf(school), kind: 'spark' });
      particles(c, { n: 8, spread: 55, colors: palOf(school), kind: 'shard' });
      particles(c, { n: 4, spread: 30, colors: palOf(school), kind: 'glow' });
      const num = make('anim-num', c.x, c.y - 10);
      num.textContent = '-' + n;
      num.animate([
        { transform: 'translate(-50%,-50%) scale(.3)', opacity: 0 },
        { transform: 'translate(-50%,-70%) scale(1.5)', opacity: 1, offset: 0.25 },
        { transform: 'translate(-50%,-110%) scale(1)', opacity: 0 },
      ], { duration: 1000, easing: 'cubic-bezier(.2,.8,.3,1)', fill: 'forwards' }).onfinish = () => num.remove();
      if (n >= 5) shake(Math.min(16, 4 + n));
    }, delay);
  }

  // Zgon: wybuch w miejscu jednostki (z odłamkami i dymem).
  function death(rect, delay = 0, school = 'blood') {
    setTimeout(() => {
      if (!rect || !rect.width) return;
      const c = mid(rect);
      explode(c, school, Math.min(1.6, 0.8 + rect.width / 160));
    }, delay);
  }

  // Wstrząs całego ekranu gry.
  function shake(px = 8) {
    const g = document.getElementById('screen-game');
    if (!g || !g.animate) return;
    g.animate([
      { transform: 'translate(0,0)' }, { transform: `translate(${-px}px,${px / 2}px)` }, { transform: `translate(${px}px,${-px / 2}px)` },
      { transform: `translate(${-px / 2}px,0)` }, { transform: 'translate(0,0)' },
    ], { duration: 380, easing: 'linear' });
  }

  // Błysk całego ekranu w kolorze szkoły (przy zaklęciu).
  function flash(school, dur = 420) {
    const col = palOf(school);
    const f = make('anim-flash', 0, 0);
    f.style.left = '0px'; f.style.top = '0px'; f.style.width = '100vw'; f.style.height = '100vh';
    f.style.background = 'radial-gradient(circle at 50% 50%, ' + col[1] + '55, rgba(0,0,0,0) 70%)';
    const a = f.animate([{ opacity: 0 }, { opacity: 1, offset: 0.25 }, { opacity: 0 }], { duration: dur, fill: 'forwards' });
    a.onfinish = () => f.remove();
  }

  window.Anim = { fly, spell, impact, death, explode, particles, ring, shake, flash, palOf };
})();
