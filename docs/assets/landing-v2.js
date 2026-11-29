// WaveScript landing v2: the pinned film, counters, and reveals in column mode.
(() => {
  "use strict";
  const html = document.documentElement;
  const media = new URL("img/", document.currentScript.src);
  const $ = (s, root = document) => root.querySelector(s);
  const $$ = (s, root = document) => [...root.querySelectorAll(s)];
  const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
  const smooth = (x) => { x = clamp(x); return x * x * (3 - 2 * x); };

  // ---------------------------------------------------------------- header
  const header = $(".site-header");
  const onHeader = () => header.classList.toggle("scrolled", scrollY > 8);
  addEventListener("scroll", onHeader, { passive: true });
  onHeader();

  // ---------------------------------------------------------------- the film
  // Five scenes on 700 screens of scrolling. Everything the scroll drives is a function of one smoothed position p
  // (0..5); a scene change takes 14% of a scene (old text leaves, objects move, new text comes), the rest is hold.
  // While the visitor stands still the scene breathes: the ribbon flows on its own, layers drift a little, dust floats.
  const film = $("#film");
  const reduce = matchMedia("(prefers-reduced-motion: reduce)");
  // squarer screens (5:4, 4:3) keep the plain column: the pinned 16:9 stage would crop the window and the cloud
  const roomy = matchMedia("(min-width: 960px) and (min-height: 560px) and (min-aspect-ratio: 7/5)");
  const SCREENS = 5;
  const FRAMES = 60;
  const HALF = 0.07;          // a scene change spans p in [b - HALF, b + HALF] around each boundary b
  const TEXT_GAP = 0.012;     // the old text is gone before the new text starts
  const OMEGA = 14.3;         // critically damped follower: 63% of a jump in 150 ms, 95% in 330 ms, no jolt at the start
  const MAX_SPEED = 9;        // p per second: at 60 Hz no frame moves more than 3% of the film
  const BREATH = 3;           // frames per second of the idle ribbon: the 60-frame loop takes 20 s
  const IDLE_MS = 1000;       // the scene starts to breathe a second after the last scroll

  const v = {
    stage: $(".stage-box", film),
    wipeLine: $(".L-wipe-line", film), unline: $(".L-wipe-unline", film), wipeRibbon: $(".L-wipe-ribbon", film),
    line: $(".L-line", film),
    ribbon: $(".film-visual .L-ribbon", film),
    still: $(".ribbon-still", film),
    canvas: $(".voice", film),
    liquid: $(".film-visual .liquid", film),
    card2: $(".L-card2", film), card3: $(".L-card3", film),
    back: $(".film-visual .L-window-back", film), threads: $(".film-visual .L-window-threads", film),
    inside: $(".L-inside", film), front: $(".film-visual .L-window-front", film), cloud: $(".L-cloud", film),
    far: $(".film-visual .L-streaks-far", film), near: $(".L-streaks-near", film), lens: $(".film-visual .L-lens", film),
    shade: $(".scrim-hero", film),
  };
  const screens = $$(".screen", film);
  const lines = $$(".transcript li", film);
  const ctx = v.canvas.getContext("2d");
  const frames = new Array(FRAMES);

  let live = false;
  let p = 0, target = 0, speed = 0;   // smoothed position, where the scroll is, velocity of p
  let life = 0;                      // 0 while scrolling, eases to 1 when the visitor stands still
  let breath = 0;                    // idle phase of the ribbon loop, in frames
  let lastInput = 0;
  let mx = 0, my = 0, mxTo = 0, myTo = 0;
  let stageWidth = 1;
  let intro = null;                  // the first screen's line and glass, timed from the page load
  let drawnKey = -1;
  let stillReady = false;
  let countersDone = false;
  let transcriptOn = false;
  let running = false, filmVisible = false, lastTick = 0, snap = true;
  let units = [];                    // per screen: the text pieces that leave and arrive one after another
  let heavy = 0, heavyAt = 0;        // 1: a person is here; 2: shader started; 3: liquid started

  function loadFrames() {
    if (frames[0]) return;
    let next = 0;
    const one = () => {
      if (next >= FRAMES) return;
      const i = next++;
      const img = new Image();
      img.decoding = "async";
      img.src = new URL(`voice/voice-${String(i).padStart(2, "0")}.webp`, media).href;
      img.decode().then(() => { frames[i] = img; drawnKey = -1; }).catch(() => {}).finally(one);
    };
    for (let k = 0; k < 4; k++) one();
  }
  v.still.decode().then(() => { stillReady = true; drawnKey = -1; }).catch(() => {});

  // frame 0 is the sharp still; the loop's own frame 0 is the same picture at the sequence's size
  const frameImage = (i) => (i === 0 && stillReady ? v.still : frames[i] || (stillReady ? v.still : null));

  // the ribbon at a fractional frame: two neighbours mixed, so a slow loop flows instead of stepping
  function drawFrame(f) {
    f = ((f % FRAMES) + FRAMES) % FRAMES;
    let i = Math.floor(f);
    let mix = Math.round((f - i) * 8) / 8;
    if (mix === 1) { i = (i + 1) % FRAMES; mix = 0; }
    const key = i * 8 + mix * 8;
    if (key === drawnKey) return;
    const a = frameImage(i);
    if (!a) return;
    const b = mix > 0 ? frameImage((i + 1) % FRAMES) : null;
    const w = v.canvas.width, h = v.canvas.height;
    ctx.clearRect(0, 0, w, h);
    ctx.globalAlpha = b ? 1 - mix : 1;
    ctx.drawImage(a, 0, 0, w, h);
    if (b) { // "lighter" adds the second picture: an exact mix of the two, without a darker middle
      ctx.globalCompositeOperation = "lighter";
      ctx.globalAlpha = mix;
      ctx.drawImage(b, 0, 0, w, h);
      ctx.globalCompositeOperation = "source-over";
    }
    ctx.globalAlpha = 1;
    drawnKey = key;
    if (liquid) liquid.refresh();
  }

  // ---------------------------------------------------------------- liquid ribbon (Canvas UI Liquid Object, variant B)
  // The ribbon picture from Blender on a flat plane; the liquid follows the pointer. The look is the Canvas UI demo
  // configuration (the library's defaults): distortion 2, aberration 0.75, sheen 1.6, iridescence 1.5, swirl 0.5,
  // splash 1.2, ambient 1, grain 1, persistence 0.6. Only the plane's own motion is switched off. Without WebGL2 or
  // with reduced motion the ordinary pictures stay.
  const LIQUID = { flat: true, floatIntensity: 0, rotationIntensity: 0, wobble: 0, yOffset: 0 };
  // the plane fills a canvas of the ribbon's proportions: visible width at 4 units with the 60 degree lens
  const FILL = 2 * 4 * Math.tan(Math.PI / 6) * (1920 / 747);
  let liquid = null;
  let liquidReady = false;
  let liquidIn = 0;                  // eases to 1 once the liquid has drawn its first frame: a soft hand-over
  let liquidModule = null;
  const hasWebGL2 = () => {
    const gl = document.createElement("canvas").getContext("webgl2");
    gl?.getExtension("WEBGL_lose_context")?.loseContext();
    return Boolean(gl);
  };
  const loadLiquid = () => (liquidModule ||= hasWebGL2() ? import("./vendor/liquid.js").catch(() => null) : Promise.resolve(null));

  async function liquidInFilm() {
    const m = await loadLiquid();
    if (!m || !live || liquid) return;
    v.liquid.hidden = false;
    v.liquid.style.opacity = "0";
    liquid = m.createLiquidObject({ canvas: v.liquid }, {
      ...LIQUID, source: v.canvas, scale: FILL,
      onLoad: () => { liquidReady = true; drawnKey = -1; },
    });
    if (!liquid) v.liquid.hidden = true;
  }

  async function liquidOnStill() {
    const figure = $(".art-ribbon", film);
    const img = figure && $("img", figure);
    if (!img || figure.dataset.liquid) return;
    figure.dataset.liquid = "1";
    const m = await loadLiquid();
    if (!m) return;
    // a fresh image of the chosen file: its natural size is the real one, not corrected for srcset density
    const full = new Image();
    full.src = img.currentSrc || img.src;
    await full.decode().catch(() => {});
    const paper = document.createElement("canvas");
    paper.width = full.naturalWidth || 960;
    paper.height = full.naturalHeight || 374;
    paper.getContext("2d").drawImage(full, 0, 0, paper.width, paper.height);
    const canvas = document.createElement("canvas");
    canvas.className = "liquid";
    canvas.setAttribute("aria-hidden", "true");
    figure.append(canvas);
    const still = m.createLiquidObject({ canvas }, {
      ...LIQUID, source: paper, scale: FILL, onLoad: () => figure.classList.add("liquid-on"),
    });
    if (!still) canvas.remove();
  }

  // ---------------------------------------------------------------- writing styles (only when a value changes)
  const written = new Map();
  const touched = new Set();
  // Layers keep visibility while transparent: they stay rasterised on the GPU, so a scene change never waits for a
  // big picture to be decoded and drawn for the first time.
  // Right after the first screen is drawn, hidden pictures and texts stay at 1% for a moment, below what the eye
  // notices on the dark page, so the GPU draws them once; their first real appearance then costs no frame.
  let warmUntil = 0;
  const warming = (now) => now < warmUntil;
  function put(el, opacity, transform) {
    if (warmUntil && opacity < 0.01 && warming(performance.now())) opacity = 0.01;
    const o = opacity.toFixed(3);
    const last = written.get(el);
    if (last && last.o === o && last.t === transform) return;
    written.set(el, { o, t: transform });
    touched.add(el);
    el.style.opacity = o;
    el.style.transform = transform;
  }
  function move(el, transform) {
    const last = written.get(el);
    if (last && last.t === transform && last.o === undefined) return;
    written.set(el, { t: transform });
    touched.add(el);
    el.style.transform = transform;
  }
  const seg = (x, a, b) => clamp((x - a) / (b - a));
  const easeOut = (x) => 1 - (1 - clamp(x)) ** 3;
  const px = (n) => `${n.toFixed(2)}px`;
  const pc = (n) => `${n.toFixed(3)}%`;
  // 1 during a hold, 0 inside a scene change: drift never disturbs the hand-overs
  const holdWeight = (x) => {
    let w = 1;
    for (let b = 1; b < SCREENS; b++) w = Math.min(w, smooth((Math.abs(x - b) - HALF) / 0.05));
    return w;
  };
  // progress through the change at boundary b
  const change = (b) => seg(p, b - HALF, b + HALF);

  // ---------------------------------------------------------------- text pieces
  // Headings are split into words and grouped by line; other blocks (lead, buttons, panels) move as one piece.
  function splitWords(el) {
    if (el.dataset.split) return;
    el.dataset.split = "1";
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    for (const node of nodes) {
      const parts = node.textContent.split(/(\s+)/);
      if (parts.length < 2 && !parts[0].trim()) continue;
      const frag = document.createDocumentFragment();
      for (const part of parts) {
        if (!part) continue;
        if (/^\s+$/.test(part)) frag.append(part);
        else { const w = document.createElement("span"); w.className = "w"; w.textContent = part; frag.append(w); }
      }
      node.replaceWith(frag);
    }
  }
  function headingLines(h) {
    const rows = new Map();
    for (const w of $$(".w", h)) {
      const top = Math.round(w.offsetTop / 4);
      if (!rows.has(top)) rows.set(top, []);
      rows.get(top).push(w);
    }
    return [...rows.keys()].sort((a, b) => a - b).map((k) => rows.get(k));
  }
  function buildUnits() {
    units = screens.map((s) => {
      const list = [];
      for (const child of $(".screen-text", s).children) {
        if (child.matches(".screen-art")) continue;
        if (child.matches("h1, h2")) {
          splitWords(child);
          for (const words of headingLines(child)) list.push({ words, heading: child });
        } else if (child.matches(".stats")) {
          for (const piece of child.children) list.push({ el: piece });
        } else list.push({ el: child });
      }
      const hint = $(".scroll-hint", s);
      if (hint) list.push({ el: hint });
      // the first line leaves upwards only as far as it stays 16 px below the header
      list.lift = clamp($(".screen-text", s).getBoundingClientRect().top - header.offsetHeight - 16, 0, 18);
      return list;
    });
  }

  // a piece's opacity and shift: in from 24 px below, out 18 px up, one line after another
  function pieceState(k, i, n, lift) {
    const delay = n > 1 ? (i / (n - 1)) * 0.45 : 0;
    const local = (e) => clamp((e - delay) / 0.55);
    const inE = k === 0 ? 1 : local(seg(p, k + TEXT_GAP, k + HALF));
    const outE = k === SCREENS - 1 ? 0 : local(seg(p, k + 1 - HALF, k + 1 - TEXT_GAP));
    if (outE > 0) return { a: 1 - smooth(outE), y: -lift * smooth(outE) };
    return { a: smooth(inE), y: 24 * (1 - easeOut(inE)) };
  }

  function updateText() {
    units.forEach((list, k) => {
      const s = screens[k];
      let any = 0, sum = 0;
      const headMax = new Map();
      const states = list.map((u, i) => {
        const st = pieceState(k, i, list.length, list.lift);
        any = Math.max(any, st.a);
        sum += st.a;
        if (u.heading) headMax.set(u.heading, Math.max(headMax.get(u.heading) || 0, st.a));
        return st;
      });
      put(s, any > 0.001 ? 1 : 0, "");
      s.classList.toggle("active", list.length > 0 && sum / list.length > 0.5);
      for (const [h, a] of headMax) put(h, a, ""); // the heading itself carries the opacity of its brightest line
      list.forEach((u, i) => {
        const st = states[i];
        if (u.el) { put(u.el, st.a, st.y ? `translateY(${px(st.y)})` : ""); return; }
        const top = headMax.get(u.heading) || 0;
        const rel = top > 0 ? st.a / top : 0;
        for (const w of u.words) put(w, rel, st.y ? `translateY(${px(st.y)})` : "");
      });
    });
  }

  // ---------------------------------------------------------------- the picture
  function wipe(el, inner, progress, hide) {
    const x = hide ? progress * 1.16 * stageWidth : (progress - 1) * 1.16 * stageWidth;
    move(el, x ? `translateX(${px(x)})` : "");
    move(inner, x ? `translateX(${px(-x)})` : "");
  }

  function updatePicture(now) {
    const t = now / 1000;
    const drift = life * holdWeight(p);
    const wave = (period, phase = 0) => Math.sin((t / period) * 2 * Math.PI + phase) * drift;

    // first screen: the line draws itself, then the glass is drawn along it; the line ends where the glass begins
    let lineShow = 1, glass = 1;
    if (intro) {
      const tt = (now - intro.t0) / 1000;
      lineShow = smooth(seg(tt, 0.3, 1.6));
      if (tt > 1.8 && (stillReady || frames[0])) intro.glass = Math.min(1, intro.glass + (now - intro.last) / 1600);
      intro.last = now;
      glass = smooth(intro.glass);
      if (intro.glass >= 1) { intro = null; warmUntil = now + 1500; }
    }
    wipe(v.wipeLine, v.wipeLine.firstElementChild, lineShow, false);
    wipe(v.unline, v.unline.firstElementChild, glass, true);
    wipe(v.wipeRibbon, v.wipeRibbon.firstElementChild, glass, false);
    put(v.line, glass < 1 ? 1 : 0, "");
    put(v.shade, 1 - smooth(seg(change(1), 0, 0.5)), "");

    // 2 -> 3: the ribbon shrinks onto the opening of the window, the picture behind the glass takes over at the same
    // place, and the frame settles around it
    const k2 = change(2), k3 = change(3), k4 = change(4);
    const shrink = smooth(seg(k2, 0, 0.5));
    const handover = smooth(seg(k2, 0.5, 0.75)); // only after the ribbon has landed on the opening
    const ribbonAlpha = 1 - handover;
    put(v.ribbon, ribbonAlpha,
      `translate(${pc(42.24 * shrink)}, ${pc(31.13 * shrink)}) scale(${(1 - 0.54 * shrink).toFixed(4)}) translateY(${px(wave(11) * 5)})`);
    const liquidMix = smooth(liquidIn) * (1 - smooth(seg(k2, 0, 0.15)));
    if (liquid) {
      // display:none stops the liquid's loop; before its first frame it stays in place, transparent, so it can draw it
      const off = ribbonAlpha < 0.01 || (liquidReady && liquidMix < 0.01);
      if (v.liquid.hidden !== off) v.liquid.hidden = off;
      put(v.liquid, liquidMix, "");
    }
    put(v.canvas, 1 - liquidMix, "");

    // the ribbon's loop: one turn while scrolling through scene 2, its own slow breath when standing still;
    // both are whole turns at the hand-over, so it arrives at the window on frame 0, the picture behind the glass
    const turn = FRAMES * seg(p, 1 + HALF, 2 - HALF);
    const free = 1 - smooth(seg(p, 1.86, 1.95));
    if (ribbonAlpha > 0.001) drawFrame(turn + breath * free);

    // cards of scene 2
    const cardsIn = smooth(seg(change(1), 0.35, 1));
    const cardsOut = smooth(seg(k2, 0, 0.4));
    const cards = cardsIn * (1 - cardsOut);
    put(v.card2, cards, `translate(${px(mx * 0.8)}, ${px((1 - cardsIn) * 48 - cardsOut * 40 + wave(9) * 6 + my * 0.8)})`);
    put(v.card3, cards * 0.75, `translate(${px(mx * 0.5)}, ${px((1 - cardsIn) * 32 - cardsOut * 28 + wave(13, 1) * 5 + my * 0.5)})`);

    // scene 3: the window; it leaves by receding to the left
    const frame = smooth(seg(k2, 0.72, 1)); // starts when the big ribbon is below 5%
    const leave = smooth(seg(k3, 0, 0.5));
    const roomAlpha = frame * (1 - leave);
    const room = `translate(${pc(-4 * leave)}, ${px(wave(10, 2) * 5)}) scale(${((1.06 - 0.06 * frame) * (1 - 0.08 * leave)).toFixed(4)})`;
    const inside = `translate(${pc(-4 * leave)}, ${px(wave(10, 2) * 5)}) scale(${(1 - 0.08 * leave).toFixed(4)})`;
    put(v.back, roomAlpha, room);
    put(v.front, roomAlpha, room);
    put(v.inside, handover * (1 - leave), inside);
    put(v.threads, 0, "");
    const cloudIn = smooth(seg(k2, 0.8, 1));
    put(v.cloud, cloudIn * (1 - leave), `translate(${pc(-30 * leave)}, ${px((1 - cloudIn) * 12 + wave(10, 2) * 5)}) scale(${(0.9 + 0.1 * cloudIn).toFixed(4)})`);

    // scene 4: the streaks and the lens arrive from the left and leave to the right
    const come = smooth(seg(k3, 0.4, 1)); // overlaps the window's exit, each under 30% while the other is
    const go = smooth(seg(k4, 0, 0.6));
    const speedAlpha = come * (1 - go);
    put(v.far, speedAlpha * 0.85, `translateX(${pc(-12 * (1 - come) + 10 * go + wave(9) * 0.6)})`);
    put(v.near, speedAlpha * 0.7, `translate(${pc(-22 * (1 - come) + 18 * go + wave(7, 1) * 0.9)}, ${px(my * 0.6)})`);
    // never above its own size: a layer scaled up past 1 is drawn again for sharpness, which costs a frame
    put(v.lens, speedAlpha, `translateX(${pc(4 * (1 - come) + 6 * go)}) scale(${(0.86 + 0.14 * come - 0.012 * Math.abs(wave(7))).toFixed(4)})`);

    // the whole stage follows the pointer a little
    move(v.stage, `translate(-50%, -50%) translate(${px(mx)}, ${px(my)})`);

    if (!countersDone && p > 3 + HALF) { countersDone = true; countUp(); }
    const tOn = p > 1 + HALF && p < 2 - HALF;
    if (tOn !== transcriptOn) {
      transcriptOn = tOn;
      lines.forEach((li, i) => {
        li.style.transitionDelay = tOn ? `${0.15 + i * 0.4}s` : "0s";
        li.classList.toggle("on", tOn);
      });
    }
  }

  // ---------------------------------------------------------------- the loop
  function readTarget() {
    const total = film.offsetHeight - innerHeight;
    return clamp(-film.getBoundingClientRect().top / Math.max(total, 1)) * SCREENS;
  }

  function tick(now) {
    if (!live || !filmVisible) { running = false; return; }
    const dt = Math.min(0.05, Math.max(0, (now - lastTick) / 1000));
    lastTick = now;
    const t = readTarget();
    if (Math.abs(t - target) > 1e-6) lastInput = now;
    target = t;
    if (snap) { p = target; speed = 0; snap = false; }
    else { // the exact critically damped step: the same path at 60, 120 or 144 Hz and after a slow frame
      const e = p - target, k = speed + OMEGA * e, decay = Math.exp(-OMEGA * dt);
      speed = clamp((speed - OMEGA * k * dt) * decay, -MAX_SPEED, MAX_SPEED);
      p = target + (e + k * dt) * decay;
      if (Math.abs(target - p) < 1e-5 && Math.abs(speed) < 1e-3) { p = target; speed = 0; }
    }
    const still = now - lastInput > IDLE_MS && p === target;
    life += ((still ? 1 : 0) - life) * (1 - Math.exp(-dt / (still ? 0.6 : 0.15)));
    if (life < 1e-3) life = 0;
    const free = 1 - smooth(seg(p, 1.86, 1.95));
    if (!intro) breath += dt * BREATH * life * free;
    if (free === 1 && breath >= FRAMES) breath -= FRAMES;
    const follow = 1 - Math.exp(-dt / 0.25);
    if (liquidReady && liquidIn < 1) liquidIn = Math.min(1, liquidIn + dt / 0.6);
    mx += (mxTo - mx) * follow;
    my += (myTo - my) * follow;

    // their start-up compiles shaders and holds the page for a moment: never while the visitor scrolls,
    // and not both in the same pause
    if (heavy === 1 && now - lastInput > 600) { heavy = 2; heavyAt = now; startShader(); }
    else if (heavy === 2 && now - heavyAt > 800 && now - lastInput > 600) { heavy = 3; liquidInFilm(); }

    updateText();
    updatePicture(now);
    requestAnimationFrame(tick);
  }

  function wake() {
    if (running || !live || !filmVisible) return;
    running = true;
    lastTick = performance.now();
    requestAnimationFrame(tick);
  }
  const seen = new IntersectionObserver(([e]) => {
    filmVisible = e.isIntersecting;
    if (filmVisible) { snap = true; wake(); }
  });

  function countUp() {
    if (reduce.matches) return;
    for (const el of $$(".count", film)) {
      const to = Number(el.dataset.to);
      const final = el.textContent;
      const t0 = performance.now();
      const step = (now) => {
        const k = smooth((now - t0) / 1400);
        const prefix = html.lang === "en" ? "up to" : "до";
        el.textContent = `${prefix} ~${Math.max(1, Math.round(to * k))}×`;
        if (k < 1) requestAnimationFrame(step); else el.textContent = final;
      };
      requestAnimationFrame(step);
      setTimeout(() => { el.textContent = final; }, 1700); // the final value always returns, even if frames stall
    }
  }

  const onResize = () => {
    if (!live) return;
    stageWidth = v.stage.offsetWidth;
    buildUnits();
    written.clear();
    snap = true;
    wake();
  };

  const onPointer = (e) => {
    if (!live || e.pointerType !== "mouse") return;
    mxTo = (0.5 - e.clientX / innerWidth) * 12;
    myTo = (0.5 - e.clientY / innerHeight) * 8;
  };

  // keyboard users: a focused link inside the film brings its screen into view
  film.addEventListener("focusin", (e) => {
    const s = e.target.closest(".screen");
    if (!live || !s) return;
    const k = Number(s.dataset.screen);
    const total = film.offsetHeight - innerHeight;
    // after the browser's own focus scrolling, which would cancel ours; the film's smoothing makes the move soft
    requestAnimationFrame(() => scrollTo({ top: film.offsetTop + ((k + 0.5) / SCREENS) * total, behavior: "instant" }));
  });

  let shaderStarted = false;
  async function startShader() {
    if (shaderStarted) return;
    shaderStarted = true;
    try {
      const m = await import("./vendor/paper-shaders.js");
      const host = $("#shader");
      const colors = ["#0b0e0f", "#0f1615", "#1d2b29", "#0b0e0f", "#16231f"].map(m.getShaderColorFromString);
      new m.ShaderMount(host, m.meshGradientFragmentShader, {
        u_colors: colors, u_colorsCount: colors.length,
        u_distortion: 0.7, u_swirl: 0.25, u_grainMixer: 0, u_grainOverlay: 0.12,
        u_fit: 2, u_scale: 1, u_rotation: 0, u_offsetX: 0, u_offsetY: 0,
        u_originX: 0.5, u_originY: 0.5, u_worldWidth: 0, u_worldHeight: 0,
      }, { alpha: false, premultipliedAlpha: false, antialias: false }, 0.12, 0, 1, 1920 * 1080);
      host.classList.add("on");
    } catch (err) {
      // no WebGL: the CSS haze underneath stays
    }
  }

  // the liquid (three.js, about 700 KB) and the shader start at the first sign of a person: a move, a touch, a scroll, a key
  const onFirstTouch = (fn) => {
    const events = ["pointermove", "pointerdown", "touchstart", "wheel", "keydown", "scroll"];
    const go = () => { events.forEach((e) => removeEventListener(e, go)); fn(); };
    events.forEach((e) => addEventListener(e, go, { passive: true }));
  };

  // read-only state for checks in the console and for build/motion-check.mjs
  window.wavescriptFilm = Object.freeze({
    get live() { return live; }, get p() { return p; }, get target() { return target; }, get life() { return life; },
    get introDone() { return !intro; }, get liquidReady() { return liquidReady; },
  });

  function startFilm() {
    if (live) return;
    live = true;
    html.classList.add("film-live");
    stopReveal();
    stageWidth = v.stage.offsetWidth;
    buildUnits();
    document.fonts?.ready.then(() => { if (live) onResize(); }); // the serif changes where headings break
    target = p = readTarget();
    intro = p < HALF ? { t0: performance.now(), last: performance.now(), glass: 0 } : null;
    if (!intro) warmUntil = performance.now() + 1500;
    lastInput = performance.now();
    loadFrames();
    // decode every picture of the stage up front, so the first appearance of the window or the streaks does not
    // stop a frame to decode a large image
    for (const img of $$(".film-visual img", film)) { img.loading = "eager"; img.decode().catch(() => {}); }
    // the background shader and the liquid wait for the first sign of a person, then for a pause in the scrolling
    onFirstTouch(() => { heavy ||= 1; });
    addEventListener("resize", onResize, { passive: true });
    addEventListener("pointermove", onPointer, { passive: true });
    seen.observe(film);
    snap = true;
    updateText(); // the first screen is in place before the first frame
    updatePicture(performance.now());
  }

  function stopFilm() {
    if (!live) return;
    live = false;
    html.classList.remove("film-live");
    removeEventListener("resize", onResize);
    removeEventListener("pointermove", onPointer);
    seen.unobserve(film);
    for (const el of touched) { el.style.opacity = ""; el.style.transform = ""; el.style.visibility = ""; }
    touched.clear();
    written.clear();
    v.canvas.style.opacity = "";
    lines.forEach((li) => { li.classList.remove("on"); li.style.transitionDelay = ""; });
    transcriptOn = false;
    if (liquid) { liquid.destroy(); liquid = null; liquidReady = false; liquidIn = 0; }
    if (heavy === 3) heavy = 2; // back to the film later: the liquid starts again in the next pause
    v.liquid.hidden = true;
  }

  // ---------------------------------------------------------------- column mode: blocks appear as they enter
  let reveal = null;
  function startReveal() {
    if (reveal || !("IntersectionObserver" in window)) return;
    const items = $$(".film .screen:not(.s1) .screen-text > *, .film .screen:not(.s1) .screen-art"); // the film's column only
    reveal = new IntersectionObserver((entries) => {
      for (const e of entries) if (e.isIntersecting) { e.target.classList.add("in"); reveal.unobserve(e.target); }
    }, { rootMargin: "0px 0px -8% 0px" });
    for (const el of items) {
      el.classList.add("rv");
      if (el.getBoundingClientRect().top < innerHeight) el.classList.add("in"); // already on screen: no waiting
      else reveal.observe(el);
    }
    html.classList.add("reveal-ready");
  }
  function stopReveal() {
    if (!reveal) return;
    reveal.disconnect();
    reveal = null;
    html.classList.remove("reveal-ready");
    for (const el of $$(".rv")) el.classList.remove("rv", "in");
  }

  const choose = () => {
    if (!reduce.matches && roomy.matches) startFilm();
    else {
      stopFilm();
      startReveal();
      if (!reduce.matches) onFirstTouch(liquidOnStill);
    }
  };
  reduce.addEventListener("change", choose);
  roomy.addEventListener("change", choose);
  choose();
})();
