import { HEIGHT, WIDTH, HIDDEN, GRAPHIC_TIERS, floorArt, ghostArt, glowArt, paintTile } from './art.js';
import { BoardFrame } from './frame.js';

export { GRAPHIC_TIERS, drawTileIcon } from './art.js';

function makeCanvas(container) {
  const canvas = document.createElement('canvas');
  canvas.setAttribute('aria-hidden', 'true');
  canvas.style.cssText = 'display:block;width:100%;height:100%;pointer-events:none;';
  container.append(canvas);
  return canvas;
}

// Used when both modern GPU APIs are unavailable. Gameplay and hit geometry stay identical.
function cpu(canvas) {
  const ctx = canvas.getContext('2d', { alpha: false });
  const floor = floorArt(),
    ghost = ghostArt(),
    glow = glowArt(),
    tinted = new Map();
  function tint(art, color) {
    let colors = tinted.get(art);
    if (!colors) {
      colors = new Map();
      tinted.set(art, colors);
    }
    if (colors.has(color)) return colors.get(color);
    const c = document.createElement('canvas');
    c.width = art.width;
    c.height = art.height;
    const draw = c.getContext('2d');
    draw.drawImage(art, 0, 0);
    draw.globalCompositeOperation = 'source-in';
    draw.fillStyle = color;
    draw.fillRect(0, 0, c.width, c.height);
    colors.set(color, c);
    return c;
  }
  return {
    backend: 'Canvas 2D',
    resize(w, h, dpr) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    },
    draw(frame, fx) {
      if (!ctx) return;
      const xUnit = canvas.width / WIDTH,
        yUnit = canvas.height / HEIGHT;
      ctx.setTransform(xUnit, 0, 0, yUnit, 0, 0);
      ctx.globalAlpha = 1;
      ctx.drawImage(floor, 0, 0, WIDTH, HEIGHT);
      for (const p of frame.ghost) {
        ctx.globalAlpha = 0.74;
        ctx.drawImage(tint(ghost, GRAPHIC_TIERS[p.tier].color), p.x, p.y - HIDDEN, 1, 1);
      }
      ctx.globalAlpha = 1;
      for (const p of frame.display) paintTile(ctx, p.x, p.y - HIDDEN, 1, p.tier, p.mark);
      for (const p of frame.falling) {
        ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha = 0.29;
        ctx.drawImage(tint(glow, GRAPHIC_TIERS[p.tier].color), p.x - 0.65, p.y - HIDDEN - 0.65, 2.3, 2.3);
      }
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
      for (const p of frame.falling) paintTile(ctx, p.x, p.y - HIDDEN, 1, p.tier, p.mark);
      if (fx.dim) {
        ctx.fillStyle = 'rgba(2,6,12,' + fx.dim + ')';
        ctx.fillRect(0, 0, WIDTH, HEIGHT);
      }
      ctx.globalCompositeOperation = 'lighter';
      for (const p of fx.glow) {
        ctx.globalAlpha = p.strength;
        ctx.drawImage(tint(glow, p.col), p.x + 0.5 - p.w * 0.5, p.y - HIDDEN + 0.5 - p.h * 0.5, p.w, p.h);
      }
      for (const p of fx.lines) {
        const y = p.y - HIDDEN + 0.5 - p.h * 0.5,
          grad = ctx.createLinearGradient(0, y, 0, y + p.h);
        grad.addColorStop(0, 'transparent');
        grad.addColorStop(0.5, p.col);
        grad.addColorStop(1, 'transparent');
        ctx.globalAlpha = p.strength;
        ctx.fillStyle = grad;
        ctx.fillRect(p.x + 0.5 - p.w * 0.5, y, p.w, p.h);
      }
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
    },
    dispose() {
      tinted.clear();
    },
  };
}

export async function createBoard(container, options = {}) {
  const settings = {
    ghost: true,
    reducedMotion: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false,
    ...options,
  };
  let canvas = makeCanvas(container),
    backend;
  try {
    if (
      !navigator.gpu &&
      !canvas.getContext('webgl2', { alpha: false, antialias: true, powerPreference: 'high-performance' })
    ) {
      throw new Error('Accelerated graphics unavailable');
    }
    const { buildScene } = await import('./gpu.js');
    backend = await buildScene(canvas);
  } catch {
    // A canvas with a previously chosen WebGL context cannot switch to 2D.
    canvas.remove();
    canvas = makeCanvas(container);
    backend = cpu(canvas);
  }
  const frame = new BoardFrame(settings);
  let disposed = false,
    lastVersion = -1,
    wasAnimated = false,
    resized = true;
  let lastAtmosphere = -Infinity;
  let lastWidth = 0,
    lastHeight = 0,
    lastRatio = 0;
  function resize() {
    if (disposed) return;
    const r = container.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2, 1536 / r.height);
    const width = Math.max(1, Math.round(r.width)),
      height = Math.max(1, Math.round(r.height));
    if (width === lastWidth && height === lastHeight && dpr === lastRatio) return;
    lastWidth = width;
    lastHeight = height;
    lastRatio = dpr;
    backend.resize(width, height, dpr);
    resized = true;
  }
  resize();
  const observer = new ResizeObserver(resize);
  observer.observe(container);
  function pointer(event) {
    if (!backend.pointer || event.pointerType !== 'mouse' || settings.reducedMotion) return;
    const r = container.getBoundingClientRect();
    backend.pointer(
      (2 * (event.clientX - r.left)) / r.width - 1,
      1 - (2 * (event.clientY - r.top)) / r.height,
    );
  }
  const leave = () => backend.pointer?.(0, 0);
  container.addEventListener('pointermove', pointer, { passive: true });
  container.addEventListener('pointerleave', leave, { passive: true });
  const api = {
    get backend() {
      return backend.backend;
    },
    render(state, t = performance.now()) {
      if (disposed || !state) return;
      frame.layout(state, t);
      const atmosphere =
        !settings.reducedMotion && backend.pointer && !document.hidden && t - lastAtmosphere >= 40;
      if (
        !atmosphere &&
        !backend.lost &&
        !resized &&
        frame.layoutVersion === lastVersion &&
        !frame.animations.length &&
        !wasAnimated
      )
        return;
      const fx = frame.effects(t);
      try {
        backend.draw(frame, fx, t);
      } catch (error) {
        if (backend.backend === 'Canvas 2D') throw error;
        try {
          backend.dispose();
        } catch {
          /* The lost device may already be disposed. */
        }
        canvas.remove();
        canvas = makeCanvas(container);
        backend = cpu(canvas);
        lastWidth = 0;
        resize();
        backend.draw(frame, fx, t);
        container.dataset.renderer = backend.backend;
      }
      lastVersion = frame.layoutVersion;
      wasAnimated = frame.animations.length > 0;
      resized = false;
      lastAtmosphere = t;
    },
    effect(event) {
      if (!disposed) frame.push(event);
    },
    setOptions(next) {
      Object.assign(settings, next);
      lastVersion = -1;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      observer.disconnect();
      container.removeEventListener('pointermove', pointer);
      container.removeEventListener('pointerleave', leave);
      backend.dispose();
      canvas.remove();
    },
  };
  container.dataset.renderer = backend.backend;
  return api;
}
