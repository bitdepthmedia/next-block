export const WIDTH = 12;
export const HEIGHT = 18;
export const HIDDEN = 2;

// Screen swatches, anodised faces, light-catching bevels and recessed edges.
export const GRAPHIC_TIERS = Object.freeze([
  {
    name: 'Backlog',
    color: '#8b9caf',
    face: '#768998',
    light: '#c2d1d5',
    dark: '#354858',
    ink: '#344956',
  },
  { name: 'Later', color: '#609fff', face: '#467bd8', light: '#a3cdff', dark: '#223f83', ink: '#263e81' },
  { name: 'Soon', color: '#61d6a8', face: '#39ad87', light: '#bbf7cb', dark: '#145747', ink: '#146753' },
  {
    name: 'Next block',
    color: '#ff9c47',
    face: '#e87b36',
    light: '#ffe0a1',
    dark: '#823a1e',
    ink: '#945024',
  },
  {
    name: 'Overpaid',
    color: '#f4f0e8',
    face: '#d2d2ca',
    light: '#fffcdf',
    dark: '#717985',
    ink: '#757b84',
  },
]);

export function surface(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function path(ctx, points, close = false) {
  ctx.beginPath();
  points.forEach(([x, y], index) => (index ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  if (close) ctx.closePath();
}

export function octagon(x, y, w, h, cut) {
  return [
    [x + cut, y],
    [x + w - cut, y],
    [x + w, y + cut],
    [x + w, y + h - cut],
    [x + w - cut, y + h],
    [x + cut, y + h],
    [x, y + h - cut],
    [x, y + cut],
  ];
}

function radial(ctx, x, y, radius, stops, rect) {
  const g = ctx.createRadialGradient(x, y, 0, x, y, radius);
  for (const [at, color] of stops) g.addColorStop(at, color);
  ctx.fillStyle = g;
  ctx.fillRect(...rect);
}

function random(seed) {
  let s = seed;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

// A single baked albedo layer keeps the engraving legible even at phone resolution.
export function floorArt() {
  const unit = 64;
  const result = surface(WIDTH * unit, HEIGHT * unit);
  const ctx = result.getContext('2d');
  ctx.scale(unit, unit);

  const box = [0, 0, WIDTH, HEIGHT];
  const g = ctx.createLinearGradient(0, 0, WIDTH * 0.65, HEIGHT);
  g.addColorStop(0, '#111c29');
  g.addColorStop(0.5, '#0e1926');
  g.addColorStop(1, '#131e2a');
  ctx.fillStyle = g;
  ctx.fillRect(...box);
  radial(
    ctx,
    2.6,
    3.3,
    9.2,
    [
      [0, 'rgba(77,130,150,.075)'],
      [1, 'rgba(54,107,143,0)'],
    ],
    box,
  );
  radial(
    ctx,
    7.6,
    15.2,
    5,
    [
      [0, 'rgba(142,92,53,.063)'],
      [1, 'rgba(136,70,47,0)'],
    ],
    box,
  );

  // Buried traces sit beneath the grid. The eye can still find every cell at speed.
  const traces = [
    [
      [0, 1.57],
      [0.92, 1.57],
      [1.45, 2.1],
      [1.45, 3.53],
      [2.14, 4.22],
    ],
    [
      [0, 1.69],
      [0.86, 1.69],
      [1.31, 2.14],
      [1.31, 4.72],
    ],
    [
      [0, 9.27],
      [1.65, 9.27],
      [2.33, 8.59],
      [2.33, 7.55],
    ],
    [
      [0, 9.42],
      [1.72, 9.42],
      [2.47, 8.67],
      [2.47, 8.18],
      [3.07, 7.58],
    ],
    [
      [2.61, 0],
      [2.61, 0.44],
      [3.32, 1.15],
      [4.6, 1.15],
    ],
    [
      [8.25, 0],
      [8.25, 0.89],
      [9.48, 2.12],
      [9.48, 3.4],
      [10.08, 4],
    ],
    [
      [8.39, 0],
      [8.39, 0.81],
      [9.63, 2.05],
      [9.63, 2.91],
    ],
    [
      [12, 6.74],
      [11.23, 6.74],
      [10.52, 7.45],
      [10.52, 8.63],
    ],
    [
      [12, 10.29],
      [11.64, 10.29],
      [10.65, 11.28],
      [9.5, 11.28],
    ],
    [
      [12, 10.41],
      [11.7, 10.41],
      [10.65, 11.46],
      [10.03, 11.46],
      [9.36, 12.13],
    ],
    [
      [0, 13.45],
      [0.85, 13.45],
      [1.61, 14.21],
      [1.61, 16.19],
    ],
    [
      [0, 13.57],
      [0.8, 13.57],
      [1.45, 14.22],
      [1.45, 15.1],
      [0.87, 15.68],
    ],
    [
      [5.68, 18],
      [5.68, 17.5],
      [6.2, 16.98],
      [6.2, 15.7],
      [6.77, 15.13],
    ],
    [
      [5.83, 18],
      [5.83, 17.57],
      [6.35, 17.05],
      [6.35, 16.16],
    ],
  ];
  ctx.lineWidth = 0.018;
  for (const trace of traces) {
    ctx.strokeStyle = 'rgba(103,142,149,.145)';
    path(ctx, trace);
    ctx.stroke();
    const [x, y] = trace.at(-1);
    ctx.beginPath();
    ctx.arc(x, y, 0.048, 0, Math.PI * 2);
    ctx.stroke();
  }

  const rnd = random(75464);
  for (let n = 0; n < 5700; n++) {
    const alpha = 0.015 + rnd() * 0.04;
    ctx.fillStyle = 'rgba(177,193,203,' + alpha + ')';
    ctx.fillRect(rnd() * WIDTH, rnd() * HEIGHT, 0.008 + rnd() * 0.027, 0.009);
  }

  function grid(stroke, offset, weight) {
    ctx.beginPath();
    for (let x = 1; x < WIDTH; x++) {
      ctx.moveTo(x + offset, 0);
      ctx.lineTo(x + offset, HEIGHT);
    }
    for (let y = 1; y < HEIGHT; y++) {
      ctx.moveTo(0, y + offset);
      ctx.lineTo(WIDTH, y + offset);
    }
    ctx.strokeStyle = stroke;
    ctx.lineWidth = weight;
    ctx.stroke();
  }
  grid('rgba(3,8,17,.70)', -0.016, 0.036);
  grid('rgba(133,157,178,.27)', 0.014, 0.018);
  for (let y = 1; y < HEIGHT; y++)
    for (let x = 1; x < WIDTH; x++) {
      if ((x % 3 || y % 3) && (x + y) % 2) continue;
      ctx.fillStyle = x % 3 === 0 && y % 3 === 0 ? 'rgba(161,186,196,.52)' : 'rgba(115,142,157,.35)';
      ctx.fillRect(x - 0.025, y - 0.025, 0.05, 0.05);
      if (x % 3 === 0 && y % 3 === 0) {
        ctx.fillStyle = 'rgba(141,170,187,.26)';
        ctx.fillRect(x - 0.095, y - 0.012, 0.19, 0.023);
        ctx.fillRect(x - 0.012, y - 0.095, 0.023, 0.19);
      }
    }

  const shade = ctx.createRadialGradient(5.7, 8, 3.5, 5.7, 8, 12);
  shade.addColorStop(0, 'rgba(1,4,10,0)');
  shade.addColorStop(1, 'rgba(0,4,9,.37)');
  ctx.fillStyle = shade;
  ctx.fillRect(...box);
  for (const [from, to, measure] of [
    [
      [0, 0],
      [0.27, 0],
      [0, 0, 0.27, HEIGHT],
    ],
    [
      [WIDTH, 0],
      [WIDTH - 0.27, 0],
      [WIDTH - 0.27, 0, 0.27, HEIGHT],
    ],
    [
      [0, 0],
      [0, 0.27],
      [0, 0, WIDTH, 0.27],
    ],
    [
      [0, HEIGHT],
      [0, HEIGHT - 0.24],
      [0, HEIGHT - 0.24, WIDTH, 0.24],
    ],
  ]) {
    const shadow = ctx.createLinearGradient(...from, ...to);
    shadow.addColorStop(0, 'rgba(0,3,8,.75)');
    shadow.addColorStop(1, 'rgba(0,3,8,0)');
    ctx.fillStyle = shadow;
    ctx.fillRect(...measure);
  }

  // Embedded edge conductors, assembly pins and machined measuring ticks.
  ctx.lineWidth = 0.035;
  ctx.strokeStyle = '#263744';
  ctx.strokeRect(0.035, 0.035, WIDTH - 0.07, HEIGHT - 0.07);
  for (let y = 1; y < HEIGHT; y++) {
    ctx.fillStyle = y % 3 === 0 ? '#6d7777' : '#42515c';
    const w = y % 3 === 0 ? 0.095 : 0.052;
    ctx.fillRect(0.047, y - 0.014, w, 0.028);
    ctx.fillRect(WIDTH - 0.047 - w, y - 0.014, w, 0.028);
  }
  for (const [x, y] of [
    [0.18, 0.18],
    [WIDTH - 0.18, 0.18],
    [0.18, HEIGHT - 0.18],
    [WIDTH - 0.18, HEIGHT - 0.18],
  ]) {
    ctx.fillStyle = '#111820';
    ctx.beginPath();
    ctx.arc(x, y, 0.072, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#6a7478';
    ctx.lineWidth = 0.016;
    ctx.stroke();
    path(ctx, [
      [x - 0.036, y + 0.032],
      [x + 0.036, y - 0.032],
    ]);
    ctx.stroke();
  }
  return result;
}

function tierGlyph(ctx, tier) {
  // Distinct geometry is readable independently of hue.
  const routes = [
    [
      [
        [0.32, 0.51],
        [0.68, 0.51],
      ],
    ],
    [
      [
        [0.37, 0.68],
        [0.62, 0.32],
      ],
    ],
    [
      [
        [0.29, 0.65],
        [0.49, 0.35],
      ],
      [
        [0.51, 0.65],
        [0.71, 0.35],
      ],
    ],
    [
      [
        [0.27, 0.6],
        [0.47, 0.38],
        [0.68, 0.38],
      ],
      [
        [0.4, 0.68],
        [0.59, 0.48],
        [0.73, 0.48],
      ],
    ],
    [
      [
        [0.5, 0.3],
        [0.71, 0.5],
        [0.5, 0.7],
        [0.29, 0.5],
        [0.5, 0.3],
      ],
    ],
  ][tier];
  for (const line of routes) {
    path(ctx, line);
    ctx.stroke();
  }
  if (tier === 4) {
    ctx.fillStyle = ctx.strokeStyle;
    ctx.fillRect(0.47, 0.47, 0.06, 0.06);
  }
}

const faceCache = new Map();

export function faceArt(tier) {
  if (faceCache.has(tier)) return faceCache.get(tier);
  const p = GRAPHIC_TIERS[tier],
    tile = surface(128, 128),
    c = tile.getContext('2d');
  c.scale(128, 128);
  const g = c.createLinearGradient(0, 0, 0.75, 1.12);
  g.addColorStop(0, p.light);
  g.addColorStop(0.28, p.color);
  g.addColorStop(1, p.face);
  c.fillStyle = g;
  c.fillRect(0, 0, 1, 1);
  const shine = c.createLinearGradient(0, 0, 0.91, 1);
  shine.addColorStop(0, 'rgba(255,255,241,.22)');
  shine.addColorStop(0.46, 'rgba(241,255,254,.012)');
  shine.addColorStop(0.47, 'rgba(3,18,24,.026)');
  shine.addColorStop(1, 'rgba(4,13,23,.115)');
  c.fillStyle = shine;
  c.fillRect(0, 0, 1, 1);
  // Concentric cut-line and two unconnected fiducials, like a die package.
  path(c, octagon(0.075, 0.075, 0.85, 0.85, 0.075), true);
  c.strokeStyle = p.ink;
  c.globalAlpha = 0.39;
  c.lineWidth = 0.017;
  c.stroke();
  path(c, [
    [0.11, 0.28],
    [0.11, 0.17],
    [0.17, 0.11],
    [0.36, 0.11],
  ]);
  c.strokeStyle = '#fff9e9';
  c.globalAlpha = 0.8;
  c.lineWidth = 0.025;
  c.stroke();
  path(c, [
    [0.68, 0.885],
    [0.83, 0.885],
    [0.887, 0.825],
    [0.887, 0.7],
  ]);
  c.strokeStyle = p.ink;
  c.globalAlpha = 0.64;
  c.lineWidth = 0.023;
  c.stroke();
  c.save();
  c.translate(0, 0.018);
  c.lineWidth = 0.05;
  c.lineJoin = 'miter';
  c.lineCap = 'butt';
  c.strokeStyle = '#ffe9b8';
  c.globalAlpha = 0.37;
  tierGlyph(c, tier);
  c.restore();
  c.strokeStyle = p.ink;
  c.lineWidth = 0.052;
  c.globalAlpha = 0.77;
  tierGlyph(c, tier);
  c.fillStyle = '#fffbdf';
  c.globalAlpha = 0.65;
  c.fillRect(0.15, 0.78, 0.064, 0.027);
  c.globalAlpha = 0.26;
  c.fillRect(0.23, 0.78, 0.041, 0.027);
  c.globalAlpha = 1;
  faceCache.set(tier, tile);
  return tile;
}

// Rightmost 16% of the atlas is a plain sample for the non-printed bevels.
export function atlasArt(tier) {
  const result = surface(256, 256),
    c = result.getContext('2d'),
    p = GRAPHIC_TIERS[tier];
  c.fillStyle = p.color;
  c.fillRect(0, 0, 256, 256);
  c.fillStyle = p.light;
  c.fillRect(222, 0, 10, 256);
  c.drawImage(faceArt(tier), 0, 0, 216, 256);
  return result;
}

export const TYPE_COUNT = 9;
const flagCache = new Map();
export function typeMark(flags) {
  if (!flags) return 0;
  if (flagCache.has(flags)) return flagCache.get(flags);
  let bits;
  try {
    bits = BigInt(flags);
  } catch {
    return 0;
  }
  const has = (n) => (bits & (1n << BigInt(n))) !== 0n;
  let mark = 0;
  if (has(24) || has(26))
    mark = 1; // data
  else if (has(16) || has(17))
    mark = 2; // linked fees
  else if (has(18) || has(0))
    mark = 3; // replaceable
  else if (has(32))
    mark = 4; // coinjoin
  else if (has(33) || has(34))
    mark = 5; // many inputs / outputs
  else if (has(9))
    mark = 6; // bare multisig
  else if (has(14))
    mark = 7; // Taproot
  else if (has(12))
    mark = 8; // SegWit
  else if (has(4) || has(5)) mark = 9; // special policy
  if (flagCache.size >= 1024) flagCache.clear();
  flagCache.set(flags, mark);
  return mark;
}

const badgeCache = new Map();
export function badgeArt(mark) {
  if (badgeCache.has(mark)) return badgeCache.get(mark);
  const tile = surface(64, 64),
    c = tile.getContext('2d');
  c.scale(64, 64);
  path(c, octagon(0.04, 0.04, 0.92, 0.92, 0.18), true);
  c.fillStyle = '#172530';
  c.fill();
  c.strokeStyle = '#f3eee0';
  c.lineWidth = 0.09;
  c.lineJoin = 'round';
  c.lineCap = 'round';
  const routes = [
    [],
    [
      [
        [0.26, 0.36],
        [0.73, 0.36],
      ],
      [
        [0.26, 0.5],
        [0.61, 0.5],
      ],
      [
        [0.26, 0.65],
        [0.69, 0.65],
      ],
    ],
    [
      [
        [0.25, 0.54],
        [0.25, 0.69],
        [0.44, 0.69],
        [0.7, 0.43],
        [0.7, 0.29],
        [0.54, 0.29],
        [0.32, 0.51],
      ],
    ],
    [
      [
        [0.27, 0.62],
        [0.63, 0.31],
        [0.62, 0.51],
      ],
      [
        [0.63, 0.31],
        [0.42, 0.31],
      ],
      [
        [0.75, 0.66],
        [0.52, 0.66],
      ],
    ],
    [
      [
        [0.25, 0.34],
        [0.37, 0.34],
        [0.63, 0.66],
        [0.74, 0.66],
      ],
      [
        [0.25, 0.66],
        [0.37, 0.66],
        [0.63, 0.34],
        [0.74, 0.34],
      ],
    ],
    [
      [
        [0.23, 0.5],
        [0.46, 0.5],
        [0.65, 0.32],
        [0.76, 0.32],
      ],
      [
        [0.46, 0.5],
        [0.65, 0.68],
        [0.76, 0.68],
      ],
    ],
    [
      [
        [0.26, 0.68],
        [0.26, 0.37],
        [0.49, 0.55],
        [0.72, 0.37],
        [0.72, 0.68],
      ],
    ],
    [
      [
        [0.5, 0.69],
        [0.5, 0.32],
      ],
      [
        [0.5, 0.51],
        [0.32, 0.35],
      ],
      [
        [0.5, 0.58],
        [0.7, 0.39],
      ],
    ],
    [
      [
        [0.26, 0.36],
        [0.38, 0.65],
        [0.49, 0.46],
        [0.61, 0.65],
        [0.75, 0.36],
      ],
    ],
    [
      [
        [0.5, 0.28],
        [0.5, 0.57],
      ],
      [
        [0.5, 0.72],
        [0.5, 0.72],
      ],
    ],
  ];
  for (const r of routes[mark] || []) {
    path(c, r);
    c.stroke();
  }
  badgeCache.set(mark, tile);
  return tile;
}

export function ghostArt() {
  const tile = surface(128, 128),
    c = tile.getContext('2d');
  c.scale(128, 128);
  const points = octagon(0.058, 0.072, 0.884, 0.858, 0.085);
  path(c, points, true);
  c.fillStyle = 'rgba(255,255,255,.043)';
  c.fill();
  c.strokeStyle = 'rgba(255,255,255,.50)';
  c.lineWidth = 0.025;
  c.stroke();
  for (const [x, y, sx, sy] of [
    [0.06, 0.073, 1, 1],
    [0.94, 0.073, -1, 1],
    [0.06, 0.93, 1, -1],
    [0.94, 0.93, -1, -1],
  ]) {
    path(c, [
      [x, y + sy * 0.21],
      [x, y + sy * 0.09],
      [x + sx * 0.085, y],
      [x + sx * 0.21, y],
    ]);
    c.strokeStyle = 'rgba(255,255,255,.93)';
    c.lineWidth = 0.038;
    c.stroke();
  }
  return tile;
}

export function glowArt() {
  const tile = surface(64, 64),
    c = tile.getContext('2d');
  radial(
    c,
    32,
    32,
    32,
    [
      [0, 'rgba(255,255,255,.9)'],
      [0.18, 'rgba(255,255,255,.68)'],
      [0.47, 'rgba(255,255,255,.25)'],
      [0.78, 'rgba(255,255,255,.046)'],
      [1, 'rgba(255,255,255,0)'],
    ],
    [0, 0, 64, 64],
  );
  return tile;
}

export function paintTile(ctx, x, y, size, tier, mark = 0) {
  const p = GRAPHIC_TIERS[tier] || GRAPHIC_TIERS[0];
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size, size);
  // Front and rear profiles match the elevated GPU package at this viewing angle.
  const back = octagon(0.112, 0.015, 0.87, 0.86, 0.071);
  const front = octagon(0.026, 0.123, 0.885, 0.854, 0.075);
  path(ctx, back, true);
  ctx.fillStyle = p.light;
  ctx.fill();
  for (let i = 0; i < 8; i++) {
    const j = (i + 1) % 8;
    path(ctx, [back[i], back[j], front[j], front[i]], true);
    ctx.fillStyle = i === 0 || i === 7 ? p.light : i < 4 ? p.dark : p.face;
    ctx.fill();
  }
  path(ctx, front, true);
  ctx.fillStyle = p.color;
  ctx.fill();
  ctx.strokeStyle = p.light;
  ctx.lineWidth = 0.016;
  path(ctx, [front[7], front[0], front[1], front[2]]);
  ctx.stroke();
  const printed = octagon(0.061, 0.156, 0.813, 0.78, 0.062);
  ctx.save();
  path(ctx, printed, true);
  ctx.clip();
  ctx.drawImage(faceArt(tier), 0.061, 0.156, 0.813, 0.78);
  ctx.restore();
  path(ctx, [front[3], front[4], front[5], front[6]]);
  ctx.strokeStyle = p.dark;
  ctx.lineWidth = 0.021;
  ctx.stroke();
  if (mark) ctx.drawImage(badgeArt(mark), 0.632, 0.205, 0.21, 0.21);
  ctx.restore();
}

export function drawTileIcon(canvas, shape, tier, options = {}) {
  if (!canvas || !shape?.length) return;
  const rect = canvas.getBoundingClientRect();
  const width = Math.max(
    1,
    Math.round((options.width || rect.width || 64) * Math.min(window.devicePixelRatio || 1, 2)),
  );
  const height = Math.max(
    1,
    Math.round((options.height || rect.height || 48) * Math.min(window.devicePixelRatio || 1, 2)),
  );
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.clearRect(0, 0, width, height);
  const xs = shape.map(([x]) => x),
    ys = shape.map(([, y]) => y);
  const x0 = Math.min(...xs),
    y0 = Math.min(...ys);
  const cols = Math.max(...xs) - x0 + 1,
    rows = Math.max(...ys) - y0 + 1;
  const padding = options.padding ?? 0.05;
  const cell = Math.min(
    (width * (1 - 2 * padding)) / cols,
    (height * (1 - 2 * padding)) / rows,
    options.maxCell ? (options.maxCell * width) / (rect.width || width) : Infinity,
  );
  const left = (width - cols * cell) / 2,
    top = (height - rows * cell) / 2;
  shape.forEach(([x, y], i) =>
    paintTile(
      ctx,
      left + (x - x0) * cell,
      top + (y - y0) * cell,
      cell,
      tier,
      i === 0 ? typeMark(options.flags) : 0,
    ),
  );
}
