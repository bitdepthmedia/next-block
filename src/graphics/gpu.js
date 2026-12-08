import * as THREE from 'three/webgpu';
import {
  GRAPHIC_TIERS,
  WIDTH,
  HEIGHT,
  HIDDEN,
  TYPE_COUNT,
  atlasArt,
  badgeArt,
  floorArt,
  ghostArt,
  glowArt,
  surface,
} from './art.js';

const CAPACITY = WIDTH * HEIGHT + 12;
const wx = (x) => x - (WIDTH - 1) / 2;
const wy = (y) => (HEIGHT - 1) / 2 + HIDDEN - y;
const white = new THREE.Color('#ffffff');

// The rear housing rises to the upper right of its front face. This oblique
// projection leaves all 12 column centers exactly aligned with the input grid.
function packageGeometry() {
  const positions = [],
    normals = [],
    uvs = [],
    colors = [];
  function profile(radius, cut, x, y, z) {
    const a = radius,
      b = radius - cut;
    return [
      [-b, -a],
      [b, -a],
      [a, -b],
      [a, b],
      [b, a],
      [-b, a],
      [-a, b],
      [-a, -b],
    ].map(([dx, dy]) => [x + dx, y + dy, z]);
  }
  const rear = profile(0.416, 0.066, 0.046, 0.066, 0.028);
  const shoulder = profile(0.43, 0.067, 0.05, 0.062, 0.076);
  const bezel = profile(0.44, 0.071, -0.035, -0.045, 0.33);
  const lid = profile(0.402, 0.062, -0.035, -0.045, 0.384);
  const neutral = [0.947, 0.52],
    polished = [0.887, 0.52];
  function triangle(p, q, r, uvp = neutral, uvq = neutral, uvr = neutral, k = 1) {
    const v = new THREE.Vector3().fromArray(q).sub(new THREE.Vector3().fromArray(p));
    const w = new THREE.Vector3().fromArray(r).sub(new THREE.Vector3().fromArray(p));
    const n = v.cross(w).normalize();
    positions.push(...p, ...q, ...r);
    uvs.push(...uvp, ...uvq, ...uvr);
    for (let j = 0; j < 3; j++) {
      normals.push(n.x, n.y, n.z);
      colors.push(k, k, k);
    }
  }
  function band(low, high, weights, reflect = false) {
    for (let i = 0; i < 8; i++) {
      const j = (i + 1) % 8,
        k = weights[i];
      const sample = reflect && (i === 4 || i === 5) ? polished : neutral;
      triangle(low[i], low[j], high[j], sample, sample, sample, k);
      triangle(low[i], high[j], high[i], sample, sample, sample, k);
    }
  }
  band(rear, shoulder, [0.44, 0.5, 0.61, 0.78, 0.92, 1, 0.77, 0.64]);
  band(shoulder, bezel, [0.31, 0.34, 0.44, 0.75, 1.14, 1.1, 0.72, 0.42], true);
  band(bezel, lid, [0.51, 0.52, 0.7, 0.9, 1.2, 1.24, 1.07, 0.81], true);
  const center = [-0.035, -0.045, 0.384];
  function uv(point) {
    const x = (point[0] + 0.035) / 0.804 + 0.5,
      y = (point[1] + 0.045) / 0.804 + 0.5;
    return [0.009 + 0.827 * x, 0.008 + 0.984 * y];
  }
  for (let i = 0; i < 8; i++) {
    const j = (i + 1) % 8;
    triangle(center, lid[i], lid[j], uv(center), uv(lid[i]), uv(lid[j]));
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  return g;
}

function shadowArt() {
  const c = surface(64, 64),
    ctx = c.getContext('2d');
  ctx.shadowColor = 'rgba(0,0,0,.94)';
  ctx.shadowBlur = 5;
  ctx.fillStyle = 'rgba(0,0,0,.83)';
  ctx.fillRect(11, 10, 41, 43);
  return c;
}
function lineArt() {
  const tile = surface(4, 128),
    c = tile.getContext('2d');
  const g = c.createLinearGradient(0, 0, 0, 128);
  g.addColorStop(0, 'rgba(255,255,255,0)');
  g.addColorStop(0.24, 'rgba(255,255,255,.09)');
  g.addColorStop(0.46, 'rgba(255,255,255,.78)');
  g.addColorStop(0.5, '#ffffff');
  g.addColorStop(0.54, 'rgba(255,255,255,.78)');
  g.addColorStop(0.76, 'rgba(255,255,255,.09)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  c.fillStyle = g;
  c.fillRect(0, 0, 4, 128);
  return tile;
}

export async function buildScene(canvas) {
  const renderer = new THREE.WebGPURenderer({
    canvas,
    alpha: false,
    antialias: true,
    powerPreference: 'high-performance',
    forceWebGL: !navigator.gpu,
  });
  let lost = false;
  renderer.onDeviceLost = () => {
    lost = true;
  };
  try {
    await renderer.init();
  } catch (error) {
    try {
      renderer.dispose();
    } catch {}
    throw error;
  }
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.setClearColor(0x101925, 1);
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-WIDTH / 2, WIDTH / 2, HEIGHT / 2, -HEIGHT / 2, 0.1, 60);
  camera.position.set(0, 0, 25);
  camera.lookAt(0, 0, 0);

  const meshes = [],
    materials = new Set(),
    textures = [],
    geometries = new Set();
  function texture(image, colorSpace = THREE.SRGBColorSpace) {
    const t = new THREE.CanvasTexture(image);
    t.colorSpace = colorSpace;
    t.anisotropy = 2;
    textures.push(t);
    return t;
  }
  function mesh(g, m) {
    materials.add(m);
    geometries.add(g);
    const item = new THREE.Mesh(g, m);
    scene.add(item);
    meshes.push(item);
    return item;
  }
  function solid(g, m, x, y, z) {
    const item = mesh(g, m);
    item.position.set(x, y, z);
    return item;
  }
  function instances(geometry, material, max, order = 0, useColor = false) {
    materials.add(material);
    geometries.add(geometry);
    const result = new THREE.InstancedMesh(geometry, material, max);
    result.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    if (useColor) {
      result.setColorAt(0, white);
      result.instanceColor.setUsage(THREE.DynamicDrawUsage);
    }
    result.count = 0;
    result.frustumCulled = false;
    result.renderOrder = order;
    scene.add(result);
    meshes.push(result);
    return result;
  }
  const plane = new THREE.PlaneGeometry(1, 1);
  const floor = solid(plane, new THREE.MeshBasicMaterial({ map: texture(floorArt()) }), 0, 0, -0.03);
  floor.scale.set(WIDTH, HEIGHT, 1);

  const sky = new THREE.HemisphereLight(0xe3edfd, 0x716561, 1.05);
  scene.add(sky);
  const key = new THREE.DirectionalLight(0xffeedb, 2.15);
  key.position.set(-5, 8, 11);
  const rim = new THREE.DirectionalLight(0x9dc9ef, 0.86);
  rim.position.set(7, 3, 4);
  scene.add(key, rim);
  const bounce = new THREE.PointLight(0xffc787, 3.0, 8, 2);
  scene.add(bounce);

  const railMat = new THREE.MeshStandardMaterial({
    color: 0x344451,
    emissive: 0x091018,
    metalness: 0.45,
    roughness: 0.39,
  });
  const edges = new THREE.BoxGeometry(1, 1, 1);
  for (const [x, y, w, h] of [
    [-WIDTH / 2 + 0.016, 0, 0.031, HEIGHT],
    [WIDTH / 2 - 0.016, 0, 0.031, HEIGHT],
    [0, HEIGHT / 2 - 0.019, WIDTH, 0.038],
    [0, -HEIGHT / 2 + 0.019, WIDTH, 0.038],
  ]) {
    const s = solid(edges, railMat, x, y, 0.052);
    s.scale.set(w, h, 0.15);
  }
  const attach = new THREE.CylinderGeometry(0.049, 0.057, 0.025, 8);
  const pinMat = new THREE.MeshStandardMaterial({ color: 0x52616b, metalness: 0.6, roughness: 0.52 });
  for (const x of [-5.82, 5.82])
    for (const y of [-8.82, 8.82]) {
      const p = solid(attach, pinMat, x, y, 0.006);
      p.rotation.x = Math.PI / 2;
    }

  const tileGeometry = packageGeometry();
  const blocks = GRAPHIC_TIERS.map((p, i) => {
    const m = new THREE.MeshStandardMaterial({
      map: texture(atlasArt(i)),
      vertexColors: true,
      metalness: 0.14,
      roughness: 0.43,
      emissive: new THREE.Color(p.face),
      emissiveIntensity: i === 4 ? 0.17 : 0.065,
    });
    return instances(tileGeometry, m, CAPACITY);
  });
  const marks = Array.from({ length: TYPE_COUNT }, (_, i) =>
    instances(
      plane,
      new THREE.MeshBasicMaterial({
        map: texture(badgeArt(i + 1)),
        transparent: true,
        depthWrite: false,
      }),
      CAPACITY,
      5,
    ),
  );
  const shadow = instances(
    plane,
    new THREE.MeshBasicMaterial({
      map: texture(shadowArt()),
      transparent: true,
      opacity: 0.74,
      depthWrite: false,
    }),
    CAPACITY,
    1,
  );
  const ghost = instances(
    plane,
    new THREE.MeshBasicMaterial({
      map: texture(ghostArt()),
      transparent: true,
      depthWrite: false,
      opacity: 0.76,
    }),
    8,
    3,
    true,
  );
  const glowMap = texture(glowArt());
  const glow = new THREE.MeshBasicMaterial({
    map: glowMap,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const underGlow = instances(plane, glow, CAPACITY, 2, true);
  const dust = instances(plane, glow, 15, 2, true);
  const fxGlow = instances(plane, glow, 256, 11, true);
  const fxLine = instances(
    plane,
    new THREE.MeshBasicMaterial({
      map: texture(lineArt()),
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }),
    90,
    12,
    true,
  );
  const dimmer = solid(
    plane,
    new THREE.MeshBasicMaterial({
      color: '#050913',
      transparent: true,
      depthWrite: false,
      opacity: 0,
    }),
    0,
    0,
    1.1,
  );
  dimmer.scale.set(WIDTH, HEIGHT, 1);
  dimmer.renderOrder = 9;
  dimmer.visible = false;

  const mat = new THREE.Matrix4(),
    col = new THREE.Color();
  function at(batch, x, y, z, w = 1, h = 1, color = null, power = 1) {
    const i = batch.count;
    if (i >= batch.instanceMatrix.count) return;
    mat.makeScale(w, h, 1);
    mat.setPosition(x, y, z);
    batch.setMatrixAt(i, mat);
    if (color !== null) {
      col.set(color).multiplyScalar(power);
      batch.setColorAt(i, col);
    }
    batch.count++;
  }
  function finish(batch) {
    batch.visible = batch.count > 0;
    batch.instanceMatrix.needsUpdate = true;
    if (batch.instanceColor) batch.instanceColor.needsUpdate = true;
  }
  const parts = [...blocks, ...marks, shadow, underGlow, ghost],
    visual = [fxGlow, fxLine];
  let version = -1;
  function compose(frame) {
    for (const p of parts) p.count = 0;
    const add = (p, active) => {
      const x = wx(p.x),
        y = wy(p.y),
        pal = GRAPHIC_TIERS[p.tier];
      at(
        shadow,
        x + (active ? 0.18 : 0.073),
        y - (active ? 0.23 : 0.083),
        0.001,
        active ? 1.46 : 1.25,
        active ? 1.46 : 1.25,
      );
      if (active || p.tier === 4)
        at(
          underGlow,
          x,
          y,
          0.015,
          active ? 2.45 : 1.7,
          active ? 2.45 : 1.7,
          pal.color,
          active ? 0.38 : 0.31,
        );
      at(blocks[p.tier], x, y, active ? 0.027 : 0);
      if (p.mark && marks[p.mark - 1])
        at(marks[p.mark - 1], x + 0.239, y + 0.184, 0.424 + (active ? 0.027 : 0), 0.21, 0.21);
    };
    for (const p of frame.display) add(p, false);
    for (const p of frame.falling) add(p, true);
    for (const p of frame.ghost)
      at(ghost, wx(p.x), wy(p.y), 0.018, 0.955, 0.955, GRAPHIC_TIERS[p.tier].color);
    if (frame.falling.length) {
      const mid = frame.falling[Math.floor(frame.falling.length / 2)];
      bounce.color.set(GRAPHIC_TIERS[mid.tier].color);
      bounce.position.set(wx(mid.x) - 0.4, wy(mid.y) + 0.5, 2.3);
      bounce.intensity = 3.0;
    } else bounce.intensity = 0;
    for (const p of parts) finish(p);
  }
  const lamp = { x: 0, y: 0 };
  function atmosphere(frame, time) {
    if (frame.options.reducedMotion) {
      key.position.set(-5, 8, 11);
      dust.visible = false;
      return;
    }
    key.position.x += (-5 + lamp.x * 2.0 - key.position.x) * 0.2;
    key.position.y += (8 + lamp.y * 1.5 - key.position.y) * 0.2;
    dust.count = 0;
    for (let i = 0; i < 15; i++) {
      const fraction = (((i * 0.381966 + time * (0.000013 + i * 0.0000003)) % 1) + 1) % 1;
      const x = (((i * 0.618033 + 0.07) % 1) - 0.5) * WIDTH + 0.2 * Math.sin(time * 0.00048 + i * 3.7);
      const y = (fraction - 0.5) * HEIGHT;
      const size = 0.06 + (i % 4) * 0.024;
      const strength = Math.sin(Math.PI * fraction) * (0.13 + 0.055 * Math.sin(time * 0.00072 + i));
      at(dust, x, y, 0.022, size, size * 1.14, i % 4 ? '#b3bcc2' : '#ffca92', strength);
    }
    finish(dust);
  }
  let lastDpr = 0,
    disposed = false;
  return {
    backend: renderer.backend.isWebGPUBackend ? 'WebGPU' : 'WebGL 2',
    get lost() {
      return lost;
    },
    pointer(x, y) {
      lamp.x = x;
      lamp.y = y;
    },
    resize(w, h, dpr) {
      if (lastDpr !== dpr) {
        renderer.setPixelRatio(dpr);
        lastDpr = dpr;
      }
      renderer.setSize(w, h, false);
    },
    draw(frame, fx, t) {
      if (lost) throw new Error('Graphics device lost');
      if (version !== frame.layoutVersion) {
        compose(frame);
        version = frame.layoutVersion;
      }
      atmosphere(frame, t);
      fxGlow.count = 0;
      fxLine.count = 0;
      for (const p of fx.glow) at(fxGlow, wx(p.x), wy(p.y), 1.21, p.w, p.h, p.col, p.strength);
      for (const p of fx.lines) at(fxLine, wx(p.x), wy(p.y), 1.24, p.w, p.h, p.col, p.strength);
      for (const p of visual) finish(p);
      dimmer.material.opacity = fx.dim;
      dimmer.visible = fx.dim > 0.002;
      renderer.render(scene, camera);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const m of meshes) if (m.isInstancedMesh) m.dispose();
      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
      for (const t of textures) t.dispose();
      renderer.dispose();
    },
  };
}
