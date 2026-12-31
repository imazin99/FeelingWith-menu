'use strict';

// Batch 4 — Public Theme Application: four fixed decorative effects
// (none/snowfall/confetti/sparkle) rendered onto #theme-effect-canvas.

function prefersReducedMotion() {
  try {
    return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

function makeCanvasEffect({ init, tick }) {
  let rafId = null;
  let ctx = null;
  let width = 0;
  let height = 0;
  let particles = [];
  let lastTs = null;
  let resizeHandler = null;
  let canvasRef = null;

  function resize(canvas) {
    if (!ctx || !canvas) return;
    width = canvas.clientWidth || window.innerWidth;
    height = canvas.clientHeight || window.innerHeight;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.max(1, Math.round(width * dpr));
    canvas.height = Math.max(1, Math.round(height * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function frame(ts) {
    if (!ctx) return;
    const dt = lastTs === null ? 16 : Math.min(48, ts - lastTs);
    lastTs = ts;
    ctx.clearRect(0, 0, width, height);
    particles = tick(ctx, width, height, dt, particles);
    rafId = window.requestAnimationFrame(frame);
  }

  function stop() {
    if (rafId !== null) {
      window.cancelAnimationFrame(rafId);
      rafId = null;
    }
    if (resizeHandler) {
      window.removeEventListener('resize', resizeHandler);
      resizeHandler = null;
    }
    if (ctx && canvasRef) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvasRef.width, canvasRef.height);
    }
    ctx = null;
    particles = [];
    lastTs = null;
    width = 0;
    height = 0;
    canvasRef = null;
  }

  function start(canvas) {
    // Always stop any prior loop or resize listener before starting again.
    stop();
    if (!canvas) return;
    canvasRef = canvas;
    ctx = canvas.getContext('2d');
    if (!ctx) {
      canvasRef = null;
      return;
    }
    resize(canvas);
    particles = init(width, height);
    resizeHandler = () => resize(canvasRef);
    window.addEventListener('resize', resizeHandler);
    lastTs = null;
    rafId = window.requestAnimationFrame(frame);
  }

  return { start, stop };
}

const PARTICLE_CAP = 80;

const snowfall = makeCanvasEffect({
  init(width, height) {
    const count = Math.min(PARTICLE_CAP, Math.max(20, Math.round((width * height) / 18000)));
    const particles = [];
    for (let i = 0; i < count; i++) {
      particles.push({
        x: Math.random() * width,
        y: Math.random() * height,
        r: 1.5 + Math.random() * 2.5,
        speed: 12 + Math.random() * 18,
        drift: (Math.random() - 0.5) * 12,
        opacity: 0.4 + Math.random() * 0.5,
      });
    }
    return particles;
  },
  tick(ctx, width, height, dt, particles) {
    const dtSec = dt / 1000;
    ctx.fillStyle = '#ffffff';
    particles.forEach((p) => {
      p.y += p.speed * dtSec;
      p.x += p.drift * dtSec;
      if (p.y > height + 4) {
        p.y = -4;
        p.x = Math.random() * width;
      }
      if (p.x < -4) p.x = width + 4;
      if (p.x > width + 4) p.x = -4;
      ctx.globalAlpha = p.opacity;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fill();
    });
    ctx.globalAlpha = 1;
    return particles;
  },
});

const CONFETTI_COLORS = ['#d9a441', '#f1d28a', '#9b6262', '#f8f3ea', '#e4d9c7'];

const confetti = makeCanvasEffect({
  init(width, height) {
    const count = Math.min(PARTICLE_CAP, Math.max(24, Math.round((width * height) / 16000)));
    const particles = [];
    for (let i = 0; i < count; i++) {
      particles.push({
        x: Math.random() * width,
        y: Math.random() * height - height,
        w: 5 + Math.random() * 4,
        h: 8 + Math.random() * 6,
        speed: 40 + Math.random() * 40,
        drift: (Math.random() - 0.5) * 30,
        angle: Math.random() * Math.PI * 2,
        spin: (Math.random() - 0.5) * 4,
        color: CONFETTI_COLORS[i % CONFETTI_COLORS.length],
      });
    }
    return particles;
  },
  tick(ctx, width, height, dt, particles) {
    const dtSec = dt / 1000;
    particles.forEach((p) => {
      p.y += p.speed * dtSec;
      p.x += p.drift * dtSec;
      p.angle += p.spin * dtSec;
      if (p.y > height + 10) {
        p.y = -10;
        p.x = Math.random() * width;
      }
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.angle);
      ctx.fillStyle = p.color;
      ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
      ctx.restore();
    });
    return particles;
  },
});

const sparkle = makeCanvasEffect({
  init(width, height) {
    const count = Math.min(PARTICLE_CAP, Math.max(18, Math.round((width * height) / 22000)));
    const particles = [];
    for (let i = 0; i < count; i++) {
      particles.push({
        x: Math.random() * width,
        y: Math.random() * height,
        r: 1 + Math.random() * 1.8,
        phase: Math.random() * Math.PI * 2,
        speed: 1.5 + Math.random() * 2.5,
      });
    }
    return particles;
  },
  tick(ctx, width, height, dt, particles) {
    const dtSec = dt / 1000;
    ctx.fillStyle = '#f1d28a';
    particles.forEach((p) => {
      p.phase += p.speed * dtSec;
      const opacity = (Math.sin(p.phase) + 1) / 2;
      ctx.globalAlpha = 0.15 + opacity * 0.7;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fill();
    });
    ctx.globalAlpha = 1;
    return particles;
  },
});

const EFFECTS = { snowfall, confetti, sparkle };

let activeMountToken = 0;
let activeEffectRef = null;

function mountEffect(effectId, canvas) {
  if (activeEffectRef) {
    activeEffectRef.stop();
    activeEffectRef = null;
  }
  activeMountToken += 1;

  if (!canvas || effectId === 'none' || !EFFECTS[effectId]) return null;
  if (prefersReducedMotion()) return null;

  const effect = EFFECTS[effectId];
  const mountToken = activeMountToken;
  activeEffectRef = effect;
  effect.start(canvas);

  let stopped = false;
  return () => {
    if (stopped) return;
    stopped = true;
    if (mountToken !== activeMountToken) return;
    effect.stop();
    if (activeEffectRef === effect) {
      activeEffectRef = null;
    }
  };
}

const ThemeEffects = { mountEffect, prefersReducedMotion, SUPPORTED_EFFECT_IDS: Object.keys(EFFECTS) };

if (typeof module !== 'undefined' && module.exports) {
  module.exports = ThemeEffects;
} else {
  window.ThemeEffects = ThemeEffects;
}