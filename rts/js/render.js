// Three.js presentation layer for EMBERGLASS.
// Everything visible is built procedurally from primitives; no model or texture files.
// The renderer only reads simulation state (plus transient cosmetic effects).

import * as THREE from 'three';
import {
  WORLD_SIZE,
  UNIT_DEFS,
  BUILDING_DEFS,
  TEAM_INFO,
  COLORS,
  MAP_OBSTACLES,
  clamp,
  makeRng,
} from './config.js';

// Software GL stacks (headless CI, VMs without a GPU) are dramatically slower
// than real GPUs. Detect them up front and trade lighting fidelity/resolution
// for a responsive frame rate; real hardware gets the full presentation.
function detectSoftwareGL() {
  try {
    const probe = document.createElement('canvas');
    const gl = probe.getContext('webgl2') || probe.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const name = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
    const lose = gl.getExtension('WEBGL_lose_context');
    if (lose) lose.loseContext();
    return /swiftshader|llvmpipe|software|basic render/i.test(String(name));
  } catch (err) {
    return false;
  }
}

export const LOW_QUALITY = detectSoftwareGL();

// ---------------------------------------------------------------------------
// Shared caches / geometry / material helpers
// ---------------------------------------------------------------------------
const geoCache = new Map();
const matCache = new Map();

const U = {
  ico1: new THREE.IcosahedronGeometry(1, 1),
  ico0: new THREE.IcosahedronGeometry(1, 0),
  dodeca: new THREE.DodecahedronGeometry(1, 0),
  octa: new THREE.OctahedronGeometry(1, 0),
  sphere: new THREE.SphereGeometry(1, 14, 10),
  sphereLo: new THREE.SphereGeometry(1, 8, 6),
  cone6: new THREE.ConeGeometry(1, 1, 6),
  cone5: new THREE.ConeGeometry(1, 1, 5),
  cone4: new THREE.ConeGeometry(1, 1, 4),
  cyl8: new THREE.CylinderGeometry(1, 1, 1, 8),
  cyl6: new THREE.CylinderGeometry(1, 1, 1, 6),
  cyl4: new THREE.CylinderGeometry(1, 1, 1, 4),
  box: new THREE.BoxGeometry(1, 1, 1),
  torus: new THREE.TorusGeometry(1, 0.12, 6, 22),
  torusThin: new THREE.TorusGeometry(1, 0.055, 5, 26),
  ring: new THREE.RingGeometry(0.88, 1, 54),
  plane: new THREE.PlaneGeometry(1, 1),
  circle: new THREE.CircleGeometry(1, 36),
};

function cacheGeo(key, make) {
  let g = geoCache.get(key);
  if (!g) {
    g = make();
    geoCache.set(key, g);
  }
  return g;
}

function taper(key, rTop, rBottom, seg = 8) {
  return cacheGeo(key, () => new THREE.CylinderGeometry(rTop, rBottom, 1, seg));
}

function mat(key, make) {
  let m = matCache.get(key);
  if (!m) {
    m = make();
    matCache.set(key, m);
  }
  return m;
}

function std(key, color, opts = {}) {
  return mat('std:' + key, () => {
    if (LOW_QUALITY) {
      return new THREE.MeshLambertMaterial({
        color,
        emissive: opts.emissive ?? 0x000000,
        emissiveIntensity: opts.emissiveIntensity ?? 1,
        transparent: !!opts.transparent,
        opacity: opts.opacity ?? 1,
        side: opts.side ?? THREE.FrontSide,
        depthWrite: opts.depthWrite ?? true,
      });
    }
    return new THREE.MeshStandardMaterial({ color, roughness: 0.72, metalness: 0.06, ...opts });
  });
}

function basic(key, color, opts = {}) {
  return mat('basic:' + key, () => new THREE.MeshBasicMaterial({ color, ...opts }));
}

function glowSpriteMat(color, opacity) {
  return mat(`sprite:${color}:${opacity}`, () =>
    new THREE.SpriteMaterial({
      map: GLOW_TEX,
      color,
      transparent: true,
      opacity,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
  );
}

function groundGlowMat(color, opacity) {
  return mat(`groundglow:${color}:${opacity}`, () =>
    new THREE.MeshBasicMaterial({
      map: GLOW_TEX,
      color,
      transparent: true,
      opacity,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
  );
}

let GLOW_TEX = null;

function addMesh(parent, geometry, material, o = {}) {
  const m = new THREE.Mesh(geometry, material);
  m.position.set(o.x || 0, o.y || 0, o.z || 0);
  if (o.s !== undefined) m.scale.setScalar(o.s);
  else m.scale.set(o.sx ?? 1, o.sy ?? 1, o.sz ?? 1);
  if (o.rx) m.rotation.x = o.rx;
  if (o.ry) m.rotation.y = o.ry;
  if (o.rz) m.rotation.z = o.rz;
  m.castShadow = o.cast === true;
  m.receiveShadow = o.receive === true;
  parent.add(m);
  return m;
}

function addSprite(parent, color, size, x, y, z, opacity = 0.5) {
  const s = new THREE.Sprite(glowSpriteMat(color, opacity));
  s.scale.set(size, size, 1);
  s.position.set(x, y, z);
  parent.add(s);
  return s;
}

function addGroundGlow(parent, color, size, x, y, z, opacity = 0.35) {
  const m = new THREE.Mesh(U.plane, groundGlowMat(color, opacity));
  m.rotation.x = -Math.PI / 2;
  m.scale.set(size, size, 1);
  m.position.set(x, y, z);
  m.renderOrder = 1;
  parent.add(m);
  return m;
}

function spinner(group, obj, speed) {
  if (!group.userData.spinners) group.userData.spinners = [];
  group.userData.spinners.push({ obj, speed });
}

function bump(group, mesh, base, amp, speed, phase = 0) {
  if (!group.userData.bobs) group.userData.bobs = [];
  group.userData.bobs.push({ mesh, base, amp, speed, phase });
}

// Palette
const P = {
  bark: 0x2f5a4d,
  barkDark: 0x173832,
  leaf: 0x2fbfa0,
  leafEmissive: 0x19cfa8,
  gold: 0xffce6b,
  goldEmissive: 0xffb23d,
  crystal: 0x62e7ff,
  crystalHot: 0xc2fbff,
  stone: 0x4a6a70,
  stoneDark: 0x263d47,
  stoneLight: 0x86a5a9,
  obsidian: 0x2a1c29,
  obsidianLight: 0x4a3045,
  char: 0x3d1c20,
  bone: 0xdcc1a2,
  ember: 0xff6938,
  emberHot: 0xffd166,
  red: 0xff5440,
  robe: 0x235269,
};

// Shared materials
const M = {
  bark: std('bark', P.bark, { roughness: 0.9 }),
  barkDark: std('barkDark', P.barkDark, { roughness: 0.92 }),
  leaf: std('leaf', P.leaf, { roughness: 0.45, emissive: P.leafEmissive, emissiveIntensity: 0.42 }),
  leafLight: std('leafLight', 0x82f6d6, { roughness: 0.4, emissive: 0x42efcb, emissiveIntensity: 0.65 }),
  gold: std('gold', P.gold, { roughness: 0.3, metalness: 0.55, emissive: P.goldEmissive, emissiveIntensity: 0.32 }),
  crystal: std('crystal', P.crystal, { roughness: 0.16, metalness: 0.1, emissive: 0x2fdcff, emissiveIntensity: 0.9 }),
  crystalHot: std('crystalHot', P.crystalHot, { roughness: 0.15, emissive: 0x8ff4ff, emissiveIntensity: 1.0 }),
  stone: std('stone', P.stone, { roughness: 0.88 }),
  stoneDark: std('stoneDark', P.stoneDark, { roughness: 0.9 }),
  stoneLight: std('stoneLight', P.stoneLight, { roughness: 0.82 }),
  obsidian: std('obsidian', P.obsidian, { roughness: 0.38, metalness: 0.34, emissive: 0x2a0912, emissiveIntensity: 0.35 }),
  obsidianLight: std('obsidianLight', P.obsidianLight, { roughness: 0.42, metalness: 0.3 }),
  char: std('char', P.char, { roughness: 0.72 }),
  bone: std('bone', P.bone, { roughness: 0.65 }),
  ember: std('ember', P.ember, { roughness: 0.4, emissive: 0xe83c12, emissiveIntensity: 1.25 }),
  emberHot: std('emberHot', P.emberHot, { roughness: 0.3, emissive: 0xff8a2a, emissiveIntensity: 1.35 }),
  robe: std('robe', P.robe, { roughness: 0.75, emissive: 0x0e3140, emissiveIntensity: 0.3 }),
  robeLight: std('robeLight', 0x4a9aa6, { roughness: 0.65 }),
  clean: std('clean', 0xd8fff5, { roughness: 0.5, emissive: 0x5ae8d0, emissiveIntensity: 0.18 }),
  dark: std('dark', 0x132d33, { roughness: 0.85 }),
  playerArmor: std('playerArmor', 0x1c776f, { roughness: 0.5, metalness: 0.18, emissive: 0x0c4c48, emissiveIntensity: 0.3 }),
  enemySkin: std('enemySkin', 0x4a1f26, { roughness: 0.7, emissive: 0x4a0d0d, emissiveIntensity: 0.3 }),
  enemyArmor: std('enemyArmor', 0x2c1c29, { roughness: 0.45, metalness: 0.3 }),
  emberGlow: basic('emberGlow', 0xffb347, { toneMapped: false }),
  cyanGlow: basic('cyanGlow', 0x8ff8ff, { toneMapped: false }),
  whiteGlow: basic('whiteGlow', 0xffffff, { toneMapped: false }),
};

// Team-coloured helper materials
function crystalTeam(team) {
  const info = TEAM_INFO[team];
  return std('teamCrystal:' + team, team === 'player' ? 0x86f5ff : 0xffb066, {
    roughness: 0.18,
    metalness: 0.1,
    emissive: info.primary,
    emissiveIntensity: team === 'player' ? 0.95 : 1.15,
  });
}

// ===========================================================================
// UNIT MODELS (all face +Z; ground at y = 0)
// ===========================================================================
function buildUnitMesh(type) {
  const g = new THREE.Group();
  switch (type) {
    case 'gleaner': {
      // A small round marsh-spirit with a crystal satchel.
      addMesh(g, U.sphereLo, M.dark, { sx: 0.11, sy: 0.24, sz: 0.12, x: -0.16, y: 0.2, z: 0, cast: true });
      addMesh(g, U.sphereLo, M.dark, { sx: 0.11, sy: 0.24, sz: 0.12, x: 0.16, y: 0.2, z: 0, cast: true });
      addMesh(g, U.sphereLo, M.playerArmor, { sx: 0.16, sy: 0.08, sz: 0.22, x: -0.16, y: 0.05, z: 0.05 });
      addMesh(g, U.sphereLo, M.playerArmor, { sx: 0.16, sy: 0.08, sz: 0.22, x: 0.16, y: 0.05, z: 0.05 });
      addMesh(g, U.ico1, std('gleanerBody', 0x39b8aa, { roughness: 0.42, emissive: 0x16877f, emissiveIntensity: 0.35 }), {
        sx: 0.36, sy: 0.42, sz: 0.34, y: 0.58, z: 0.02, cast: true,
      });
      addMesh(g, U.sphereLo, M.clean, { sx: 0.24, sy: 0.2, sz: 0.18, y: 0.57, z: 0.25 });
      addMesh(g, U.box, M.gold, { sx: 0.34, sy: 0.075, sz: 0.08, y: 0.66, z: 0.38 });
      addMesh(g, U.sphereLo, M.dark, { sx: 0.045, sy: 0.045, sz: 0.04, x: -0.1, y: 0.67, z: 0.455 });
      addMesh(g, U.sphereLo, M.dark, { sx: 0.045, sy: 0.045, sz: 0.04, x: 0.1, y: 0.67, z: 0.455 });
      // Crystal satchel
      addMesh(g, U.octa, M.gold, { sx: 0.24, sy: 0.36, sz: 0.22, x: 0, y: 1.04, z: -0.25, rx: 0.25, rz: 0.2, cast: true });
      addMesh(g, U.octa, M.crystal, { sx: 0.12, sy: 0.22, sz: 0.12, x: 0.2, y: 0.98, z: -0.33, rx: -0.25, rz: -0.3 });
      addMesh(g, U.cyl6, M.gold, { sx: 0.035, sy: 0.55, sz: 0.035, x: 0.12, y: 1.05, z: -0.06, rz: -0.25 });
      addMesh(g, U.sphere, M.crystalHot, { s: 0.075, x: 0.2, y: 1.36, z: -0.06 });
      addGroundGlow(g, 0x44ffd0, 2.2, 0, 0.03, 0, 0.18);
      break;
    }
    case 'thornling': {
      // Broad bramble-beast with gold-tipped horns and a spiked back.
      const legs = [[-0.4, 0.36], [0.4, 0.36], [-0.4, -0.34], [0.4, -0.34]];
      for (const [lx, lz] of legs) {
        addMesh(g, U.cyl6, M.dark, { sx: 0.12, sy: 0.46, sz: 0.12, x: lx, y: 0.25, z: lz, cast: true });
        addMesh(g, U.sphereLo, M.gold, { sx: 0.14, sy: 0.07, sz: 0.18, x: lx, y: 0.05, z: lz + 0.04 });
      }
      addMesh(g, U.ico1, std('thornBody', 0x23705c, { roughness: 0.72, emissive: 0x0f4f42, emissiveIntensity: 0.25 }), {
        sx: 0.58, sy: 0.46, sz: 0.74, y: 0.74, z: -0.06, cast: true,
      });
      addMesh(g, U.sphereLo, M.leaf, { sx: 0.44, sy: 0.32, sz: 0.42, y: 0.68, z: 0.34 });
      addMesh(g, U.ico0, M.playerArmor, { sx: 0.4, sy: 0.3, sz: 0.42, y: 0.94, z: 0.52, cast: true });
      addMesh(g, U.sphereLo, M.leafLight, { sx: 0.25, sy: 0.15, sz: 0.2, y: 0.86, z: 0.82 });
      addMesh(g, U.sphere, M.cyanGlow, { s: 0.075, x: -0.17, y: 1.0, z: 0.86 });
      addMesh(g, U.sphere, M.cyanGlow, { s: 0.075, x: 0.17, y: 1.0, z: 0.86 });
      // Horns
      addMesh(g, U.cone5, M.gold, { sx: 0.11, sy: 0.58, sz: 0.11, x: -0.3, y: 1.13, z: 0.62, rx: 1.02, rz: 0.3, cast: true });
      addMesh(g, U.cone5, M.gold, { sx: 0.11, sy: 0.58, sz: 0.11, x: 0.3, y: 1.13, z: 0.62, rx: 1.02, rz: -0.3, cast: true });
      // Back spines
      const spines = [
        [-0.27, 0.98, -0.12, 0.52, 0.35],
        [0.27, 0.98, -0.12, 0.52, -0.35],
        [0, 1.1, -0.34, 0.64, 0],
        [0, 0.96, -0.62, 0.46, 0],
      ];
      for (const [sx, sy, sz, sh, rz] of spines) {
        addMesh(g, U.cone6, M.crystal, { sx: 0.13, sy: sh, sz: 0.13, x: sx, y: sy, z: sz, rz, cast: true });
      }
      addMesh(g, U.cone6, M.leaf, { sx: 0.15, sy: 0.6, sz: 0.15, x: 0, y: 0.88, z: -0.86, rx: -1.15 });
      break;
    }
    case 'prismcaster': {
      // Tall robed adept with a floating prism and a staff.
      addMesh(g, U.cyl8, M.robe, { sx: 0.48, sy: 1.1, sz: 0.48, y: 0.55, cast: true });
      addMesh(g, U.torus, M.gold, { s: 0.44, x: 0, y: 0.13, z: 0, rx: Math.PI / 2 });
      addMesh(g, U.sphereLo, M.robeLight, { sx: 0.38, sy: 0.2, sz: 0.32, y: 1.1 });
      addMesh(g, U.cone6, M.robe, { sx: 0.3, sy: 0.42, sz: 0.28, y: 1.46, z: -0.02 });
      addMesh(g, U.sphereLo, M.clean, { sx: 0.2, sy: 0.22, sz: 0.2, y: 1.35, z: 0.03 });
      addMesh(g, U.sphere, M.cyanGlow, { s: 0.045, x: -0.075, y: 1.38, z: 0.21 });
      addMesh(g, U.sphere, M.cyanGlow, { s: 0.045, x: 0.075, y: 1.38, z: 0.21 });
      // Staff
      addMesh(g, U.cyl6, M.gold, { sx: 0.04, sy: 1.75, sz: 0.04, x: 0.5, y: 0.9, z: 0.08, rz: -0.1 });
      addMesh(g, U.octa, M.crystal, { sx: 0.13, sy: 0.22, sz: 0.13, x: 0.58, y: 1.88, z: 0.08 });
      // Floating prism (spins)
      const prism = addMesh(g, U.octa, M.crystalHot, { sx: 0.27, sy: 0.42, sz: 0.27, x: 0, y: 2.24, z: 0, cast: true });
      spinner(g, prism, 1.7);
      const halo = addMesh(g, U.torusThin, M.crystal, { s: 0.42, x: 0, y: 2.24, z: 0, rx: Math.PI / 2 + 0.25 });
      spinner(g, halo, -0.9);
      bump(g, prism, 2.24, 0.08, 2.2, 0.4);
      addGroundGlow(g, 0x66f8ff, 2.4, 0, 0.03, 0, 0.18);
      break;
    }
    case 'cinderhusk': {
      addMesh(g, U.sphereLo, M.enemyArmor, { sx: 0.11, sy: 0.24, sz: 0.12, x: -0.16, y: 0.2, z: 0, cast: true });
      addMesh(g, U.sphereLo, M.enemyArmor, { sx: 0.11, sy: 0.24, sz: 0.12, x: 0.16, y: 0.2, z: 0, cast: true });
      addMesh(g, U.ico1, M.enemySkin, { sx: 0.37, sy: 0.4, sz: 0.34, y: 0.56, z: 0, cast: true });
      addMesh(g, U.sphereLo, M.emberGlow, { sx: 0.2, sy: 0.075, sz: 0.06, y: 0.6, z: 0.32 });
      addMesh(g, U.sphereLo, M.enemyArmor, { sx: 0.28, sy: 0.16, sz: 0.28, y: 0.84, z: -0.02 });
      // Ember shards strapped to its back
      addMesh(g, U.cone6, M.ember, { sx: 0.15, sy: 0.55, sz: 0.15, x: 0, y: 1.04, z: -0.24, rx: -0.35, cast: true });
      addMesh(g, U.cone6, M.emberHot, { sx: 0.1, sy: 0.4, sz: 0.1, x: -0.19, y: 0.98, z: -0.18, rx: -0.45, rz: 0.35 });
      addMesh(g, U.cone6, M.emberHot, { sx: 0.1, sy: 0.4, sz: 0.1, x: 0.19, y: 0.98, z: -0.18, rx: -0.45, rz: -0.35 });
      addMesh(g, U.cone5, M.bone, { sx: 0.07, sy: 0.28, sz: 0.07, x: 0.26, y: 0.88, z: 0.18, rz: -0.6 });
      addMesh(g, U.cone5, M.bone, { sx: 0.07, sy: 0.28, sz: 0.07, x: -0.26, y: 0.88, z: 0.18, rz: 0.6 });
      addGroundGlow(g, 0xff5b35, 2.2, 0, 0.03, 0, 0.2);
      break;
    }
    case 'ashfang': {
      for (const [lx, lz] of [[-0.36, 0.46], [0.36, 0.46], [-0.36, -0.46], [0.36, -0.46]]) {
        addMesh(g, U.cyl6, M.enemyArmor, { sx: 0.11, sy: 0.52, sz: 0.11, x: lx, y: 0.27, z: lz, cast: true });
        addMesh(g, U.sphereLo, M.ember, { sx: 0.12, sy: 0.06, sz: 0.16, x: lx, y: 0.05, z: lz + 0.05 });
      }
      addMesh(g, U.ico1, M.enemySkin, { sx: 0.48, sy: 0.4, sz: 0.82, y: 0.66, z: -0.1, cast: true });
      addMesh(g, U.sphereLo, M.obsidianLight, { sx: 0.35, sy: 0.28, sz: 0.42, y: 0.82, z: 0.66, cast: true });
      // Snout / jaw
      addMesh(g, U.box, M.char, { sx: 0.26, sy: 0.16, sz: 0.38, y: 0.74, z: 1.02, cast: true });
      addMesh(g, U.box, M.bone, { sx: 0.2, sy: 0.045, sz: 0.3, y: 0.69, z: 1.06 });
      addMesh(g, U.cone5, M.bone, { sx: 0.05, sy: 0.2, sz: 0.05, x: -0.1, y: 0.82, z: 1.15, rx: 2.5 });
      addMesh(g, U.cone5, M.bone, { sx: 0.05, sy: 0.2, sz: 0.05, x: 0.1, y: 0.82, z: 1.15, rx: 2.5 });
      // Horns swept back
      addMesh(g, U.cone5, M.bone, { sx: 0.1, sy: 0.72, sz: 0.1, x: -0.28, y: 1.08, z: 0.65, rx: -0.8, rz: 0.3, cast: true });
      addMesh(g, U.cone5, M.bone, { sx: 0.1, sy: 0.72, sz: 0.1, x: 0.28, y: 1.08, z: 0.65, rx: -0.8, rz: -0.3, cast: true });
      addMesh(g, U.sphere, M.emberHot, { s: 0.06, x: -0.18, y: 0.93, z: 0.99 });
      addMesh(g, U.sphere, M.emberHot, { s: 0.06, x: 0.18, y: 0.93, z: 0.99 });
      // Spine ridge
      for (let i = 0; i < 4; i++) {
        const z = 0.34 - i * 0.3;
        const h = 0.38 + (i === 1 ? 0.18 : 0);
        addMesh(g, U.cone5, i === 1 ? M.ember : M.obsidian, { sx: 0.11, sy: h, sz: 0.11, x: 0, y: 1.0 + (i === 1 ? 0.08 : 0), z, rx: -0.32, cast: true });
      }
      addMesh(g, U.cone5, M.enemySkin, { sx: 0.15, sy: 0.75, sz: 0.15, x: 0, y: 0.82, z: -0.96, rx: -1.25 });
      addGroundGlow(g, 0xff5b35, 2.3, 0, 0.03, 0, 0.17);
      break;
    }
    case 'pyreling': {
      // Floating candle-wraith with orbiting embers.
      addMesh(g, U.cyl8, M.char, { sx: 0.24, sy: 0.84, sz: 0.24, y: 0.78, cast: true });
      addMesh(g, U.cone6, M.enemySkin, { sx: 0.56, sy: 0.82, sz: 0.56, y: 0.62, cast: true });
      addMesh(g, U.torus, M.ember, { s: 0.48, x: 0, y: 0.25, z: 0, rx: Math.PI / 2 });
      addMesh(g, U.torus, M.gold, { s: 0.3, x: 0, y: 1.14, z: 0, rx: Math.PI / 2 });
      addMesh(g, U.sphere, M.ember, { sx: 0.26, sy: 0.3, sz: 0.26, y: 1.46, z: 0, cast: true });
      addMesh(g, U.sphere, M.emberHot, { sx: 0.15, sy: 0.19, sz: 0.15, y: 1.5, z: 0.12 });
      addMesh(g, U.sphere, M.emberGlow, { s: 0.045, x: -0.09, y: 1.5, z: 0.235 });
      addMesh(g, U.sphere, M.emberGlow, { s: 0.045, x: 0.09, y: 1.5, z: 0.235 });
      // Crown
      addMesh(g, U.cone5, M.obsidian, { sx: 0.08, sy: 0.34, sz: 0.08, x: 0, y: 1.82, z: -0.08, rx: -0.25, cast: true });
      addMesh(g, U.cone5, M.ember, { sx: 0.065, sy: 0.28, sz: 0.065, x: -0.18, y: 1.76, z: -0.04, rz: 0.4 });
      addMesh(g, U.cone5, M.ember, { sx: 0.065, sy: 0.28, sz: 0.065, x: 0.18, y: 1.76, z: -0.04, rz: -0.4 });
      // Orbiting ember shards
      const orbit = new THREE.Group();
      orbit.position.y = 1.3;
      for (let i = 0; i < 3; i++) {
        const a = (i / 3) * Math.PI * 2;
        addMesh(orbit, U.octa, i === 0 ? M.emberHot : M.ember, { sx: 0.1, sy: 0.17, sz: 0.1, x: Math.cos(a) * 0.62, y: Math.sin(a * 2) * 0.12, z: Math.sin(a) * 0.62 });
      }
      g.add(orbit);
      spinner(g, orbit, 1.95);
      addGroundGlow(g, 0xff5b35, 2.5, 0, 0.03, 0, 0.2);
      break;
    }
    default:
      addMesh(g, U.ico1, M.clean, { s: 0.5, y: 0.6, cast: true });
  }
  return g;
}

// ===========================================================================
// BUILDING MODELS (front faces +Z, footprint centered on origin)
// ===========================================================================
function buildBuildingMesh(type, ghost = false) {
  const g = new THREE.Group();
  const glow = (color, size, x, y, z, opacity = 0.45) => {
    if (!ghost) addSprite(g, color, size, x, y, z, opacity);
  };
  const disc = (color, size, opacity = 0.3) => {
    if (!ghost) addGroundGlow(g, color, size, 0, 0.04, 0, opacity);
  };

  switch (type) {
    case 'heartwood': {
      // Roots
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2 + 0.3;
        const root = addMesh(g, U.cone5, i % 2 ? M.bark : M.barkDark, {
          sx: 0.85, sy: 2.6, sz: 0.7, x: Math.cos(a) * 1.65, y: 0.28, z: Math.sin(a) * 1.65,
          ry: -a + Math.PI / 2, rx: Math.PI / 2 - 0.18, cast: true,
        });
        root.renderOrder = 0;
      }
      addMesh(g, U.cyl8, taper('hwBase', 1.05, 1.55, 10), M.barkDark, { sx: 1, sy: 0.9, sz: 1, y: 0.38, cast: true });
      // Trunk
      addMesh(g, U.cyl8, taper('hwTrunk', 0.72, 1.1, 9), M.bark, { sy: 3.4, y: 1.95, cast: true });
      addMesh(g, U.torus, M.gold, { s: 1.03, y: 1.25, rx: Math.PI / 2 });
      addMesh(g, U.torusThin, M.leaf, { s: 0.93, y: 2.55, rx: Math.PI / 2 });
      // Canopy blobs
      addMesh(g, U.ico1, M.leaf, { sx: 2.25, sy: 1.85, sz: 2.25, y: 4.95, z: 0, cast: true });
      addMesh(g, U.ico1, M.leafLight, { sx: 1.35, sy: 1.25, sz: 1.35, x: 1.35, y: 4.25, z: 0.3, cast: true });
      addMesh(g, U.ico1, M.leaf, { sx: 1.3, sy: 1.15, sz: 1.3, x: -1.45, y: 4.15, z: -0.2, cast: true });
      addMesh(g, U.ico1, M.leafLight, { sx: 1.25, sy: 1.05, sz: 1.3, x: 0.1, y: 4.05, z: -1.35, cast: true });
      addMesh(g, U.ico1, M.leaf, { sx: 1.1, sy: 0.95, sz: 1.1, x: 0.25, y: 4.25, z: 1.4, cast: true });
      addMesh(g, U.ico1, std('canopyTop', 0x8ff7da, { roughness: 0.4, emissive: 0x4df0c9, emissiveIntensity: 0.72 }), {
        sx: 1.25, sy: 1.0, sz: 1.25, x: -0.25, y: 5.9, z: 0, cast: true,
      });
      // Glowing core nestled in the canopy
      addMesh(g, U.sphere, M.gold, { sx: 0.62, sy: 0.62, sz: 0.62, y: 4.95, z: 1.72, cast: false });
      addMesh(g, U.sphere, M.emberGlow, { sx: 0.28, sy: 0.28, sz: 0.28, y: 4.95, z: 2.08 });
      // Hanging pods
      for (const [px, pz, py] of [[1.55, 0.95, 3.15], [-1.45, 1.0, 3.2], [0.25, 1.75, 3.35], [-0.8, -1.6, 3.05]]) {
        addMesh(g, U.cyl6, M.bark, { sx: 0.035, sy: 0.55, sz: 0.035, x: px, y: py + 0.3, z: pz });
        addMesh(g, U.sphere, M.crystalHot, { s: 0.16, x: px, y: py, z: pz });
      }
      // Floating halo
      const halo = new THREE.Group();
      addMesh(halo, U.torusThin, M.gold, { s: 2.35, rx: Math.PI / 2 });
      addMesh(halo, U.torusThin, M.crystal, { s: 2.05, rx: Math.PI / 2 });
      halo.position.y = 3.55;
      halo.rotation.x = 0.16;
      g.add(halo);
      spinner(g, halo, 0.35);
      const star = addMesh(g, U.octa, M.crystalHot, { sx: 0.34, sy: 0.58, sz: 0.34, x: 0, y: 6.95, z: 0 });
      spinner(g, star, 0.8);
      bump(g, star, 6.95, 0.16, 1.6, 0.2);
      disc(TEAM_INFO.player.primary, 9.5, 0.33);
      glow(TEAM_INFO.player.primary, 9.0, 0, 4.8, 0.6, 0.34);
      glow(0xffe49a, 3.0, 0, 4.95, 2.1, 0.55);
      break;
    }
    case 'grovehall': {
      addMesh(g, U.cyl8, taper('ghBase', 2.35, 2.5, 10), M.stoneDark, { sy: 0.42, y: 0.21, cast: true, receive: true });
      addMesh(g, U.torus, M.stone, { s: 2.32, y: 0.43, rx: Math.PI / 2 });
      addMesh(g, U.cyl8, M.stone, { sx: 1.7, sy: 0.18, sz: 1.7, y: 0.51 });
      // Four living pillars with crystal capitals
      for (let i = 0; i < 4; i++) {
        const a = Math.PI / 4 + (i * Math.PI) / 2;
        const px = Math.cos(a) * 1.62;
        const pz = Math.sin(a) * 1.62;
        addMesh(g, U.cyl6, taper('ghPillar', 0.23, 0.32, 7), M.bark, { sy: 2.75, x: px, y: 1.88, z: pz, cast: true });
        addMesh(g, U.torusThin, M.gold, { s: 0.31, x: px, y: 2.65, z: pz, rx: Math.PI / 2 });
        addMesh(g, U.octa, M.crystal, { sx: 0.18, sy: 0.3, sz: 0.18, x: px, y: 3.38, z: pz });
      }
      // Inner dais and glowing muster-pool
      addMesh(g, U.cyl8, M.stoneLight, { sx: 1.15, sy: 0.26, sz: 1.15, y: 0.62 });
      addMesh(g, U.cyl8, M.crystal, { sx: 0.85, sy: 0.12, sz: 0.85, y: 0.8 });
      const pool = addMesh(g, U.torusThin, M.crystalHot, { s: 0.8, y: 0.9, rx: Math.PI / 2 });
      spinner(g, pool, 0.6);
      // Canopy roof with a gold finial
      addMesh(g, U.ico1, M.leaf, { sx: 2.15, sy: 0.72, sz: 2.15, y: 3.78, cast: true });
      addMesh(g, U.ico1, M.leafLight, { sx: 1.2, sy: 0.55, sz: 1.2, y: 4.1, x: 0.3, z: -0.2, cast: true });
      addMesh(g, U.cone6, M.gold, { sx: 0.2, sy: 0.75, sz: 0.2, y: 4.75, cast: true });
      const crown = addMesh(g, U.octa, M.crystalHot, { sx: 0.3, sy: 0.5, sz: 0.3, y: 5.36, z: 0 });
      spinner(g, crown, 1.3);
      bump(g, crown, 5.36, 0.14, 1.8, 0.6);
      // Banners flanking the front
      for (const sx of [-1, 1]) {
        addMesh(g, U.cyl6, M.gold, { sx: 0.045, sy: 2.2, sz: 0.045, x: sx * 1.02, y: 2.0, z: 1.72 });
        addMesh(g, U.box, std('bannerPlayer', 0xffd36b, { roughness: 0.65, emissive: 0x9c6a14, emissiveIntensity: 0.28 }), {
          sx: 0.48, sy: 1.05, sz: 0.04, x: sx * 1.24, y: 2.2, z: 1.72, rz: sx * 0.06,
        });
        addMesh(g, U.torusThin, M.leafLight, { s: 0.16, x: sx * 1.24, y: 2.55, z: 1.75 });
      }
      disc(TEAM_INFO.player.primary, 7.4, 0.25);
      glow(TEAM_INFO.player.primary, 5.2, 0, 3.9, 0.4, 0.32);
      glow(0xb8fff4, 2.2, 0, 4.85, 0.3, 0.45);
      break;
    }
    case 'sunspire': {
      addMesh(g, U.cyl8, taper('ssBase', 1.35, 1.55, 8), M.stoneDark, { sy: 0.42, y: 0.21, cast: true, receive: true });
      addMesh(g, U.torus, M.gold, { s: 1.28, y: 0.44, rx: Math.PI / 2 });
      for (let i = 0; i < 4; i++) {
        const a = Math.PI / 4 + (i * Math.PI) / 2;
        addMesh(g, U.cone5, M.stone, { sx: 0.3, sy: 0.85, sz: 0.3, x: Math.cos(a) * 1.05, y: 0.72, z: Math.sin(a) * 1.05, rx: Math.sin(a) * 0.28, rz: -Math.cos(a) * 0.28, cast: true });
      }
      // Obelisk shaft (four-sided, slightly rotated)
      addMesh(g, U.cyl4, taper('ssShaft', 0.34, 0.68, 4), M.stoneLight, { sx: 1, sy: 4.1, sz: 1, y: 2.55, ry: Math.PI / 4, cast: true });
      addMesh(g, U.torus, M.gold, { s: 0.62, y: 1.35, rx: Math.PI / 2, ry: 0.6 });
      addMesh(g, U.torusThin, M.crystal, { s: 0.5, y: 3.15, rx: Math.PI / 2 });
      addMesh(g, U.cone4, M.gold, { sx: 0.42, sy: 0.6, sz: 0.42, y: 4.88, ry: Math.PI / 4, cast: true });
      // Floating sun crystal and rings
      const crystal = addMesh(g, U.octa, M.crystalHot, { sx: 0.55, sy: 0.88, sz: 0.55, y: 5.85, z: 0, cast: true });
      spinner(g, crystal, 1.25);
      bump(g, crystal, 5.85, 0.16, 2.0, 0.1);
      const orbit = new THREE.Group();
      orbit.position.y = 5.75;
      addMesh(orbit, U.torusThin, M.crystal, { s: 0.95, rx: Math.PI / 2.6 });
      addMesh(orbit, U.torusThin, M.gold, { s: 0.78, rx: Math.PI / 2.6 + Math.PI / 2 });
      g.add(orbit);
      spinner(g, orbit, -0.9);
      disc(0x5be9ff, 6.0, 0.28);
      glow(0x63ecff, 5.4, 0, 5.7, 0, 0.42);
      break;
    }
    case 'cinder_core': {
      // Jagged obsidian plinth
      for (let i = 0; i < 7; i++) {
        const a = (i / 7) * Math.PI * 2;
        addMesh(g, U.dodeca, i % 2 ? M.obsidian : M.obsidianLight, {
          sx: 0.9 + (i % 3) * 0.15, sy: 0.65 + (i % 2) * 0.25, sz: 0.85,
          x: Math.cos(a) * 1.85, y: 0.42, z: Math.sin(a) * 1.85, ry: a * 1.7, rx: 0.25 * (i % 2), cast: true,
        });
      }
      addMesh(g, U.cyl8, taper('ccBase', 1.6, 2.05, 8), M.obsidian, { sy: 0.72, y: 0.36, cast: true });
      addMesh(g, U.torus, M.ember, { s: 1.48, y: 0.78, rx: Math.PI / 2 });
      // Main faceted core
      addMesh(g, U.dodeca, M.obsidian, { sx: 1.65, sy: 2.2, sz: 1.65, y: 2.75, cast: true });
      addMesh(g, U.ico1, M.obsidianLight, { sx: 1.55, sy: 0.9, sz: 1.55, y: 4.1 });
      // Giant claws / spikes
      const spikes = [
        [0.2, 0.2, -1.25, 4.7, 0.35, 1.75, 0.34],
        [1.55, 1.9, 0.45, 4.1, -0.28, 0.18, 0.48],
        [-1.55, 1.9, 0.45, 4.3, -0.28, -0.18, 0.48],
        [1.25, 1.5, 1.15, 3.3, 0.42, 0.28, 0.36],
        [-1.25, 1.5, 1.15, 3.3, 0.42, -0.28, 0.36],
        [1.75, 1.1, -0.55, 2.6, -0.1, 0.5, 0.62],
        [-1.75, 1.1, -0.55, 2.6, -0.1, -0.5, 0.62],
      ];
      for (const [sx, sy, sz, sh, rx, rz, sw] of spikes) {
        addMesh(g, U.cone5, M.obsidian, { sx: sw, sy: sh, sz: sw, x: sx, y: sy, z: sz, rx, rz, cast: true });
      }
      // Molten veins
      addMesh(g, U.sphere, M.ember, { sx: 0.23, sy: 0.85, sz: 0.2, x: 0.62, y: 2.75, z: 1.48, rz: -0.42 });
      addMesh(g, U.sphere, M.ember, { sx: 0.2, sy: 0.68, sz: 0.2, x: -0.7, y: 2.25, z: 1.4, rz: 0.5 });
      addMesh(g, U.sphere, M.emberHot, { sx: 0.14, sy: 0.45, sz: 0.14, x: 0.95, y: 3.55, z: 1.15, rz: -0.5 });
      addMesh(g, U.torus, M.ember, { s: 1.85, y: 3.95, rx: Math.PI / 2, rz: 0.14 });
      addMesh(g, U.torusThin, M.gold, { s: 1.98, y: 3.78, rx: Math.PI / 2, rz: -0.12 });
      // Baleful eye
      addMesh(g, U.sphere, M.char, { sx: 0.58, sy: 0.52, sz: 0.35, y: 3.15, z: 1.54 });
      addMesh(g, U.sphere, M.ember, { sx: 0.4, sy: 0.32, sz: 0.25, y: 3.15, z: 1.78 });
      addMesh(g, U.sphere, M.emberGlow, { sx: 0.12, sy: 0.25, sz: 0.08, y: 3.15, z: 2.01 });
      // Crown of orbiting shards
      const crown = new THREE.Group();
      crown.position.y = 5.25;
      for (let i = 0; i < 3; i++) {
        const a = (i / 3) * Math.PI * 2;
        addMesh(crown, U.octa, i === 1 ? M.emberHot : M.ember, { sx: 0.28, sy: 0.55, sz: 0.28, x: Math.cos(a) * 1.2, y: 0, z: Math.sin(a) * 1.2 });
      }
      g.add(crown);
      spinner(g, crown, 0.75);
      disc(TEAM_INFO.enemy.primary, 9.5, 0.36);
      glow(TEAM_INFO.enemy.primary, 9.0, 0, 3.6, 0.8, 0.36);
      glow(0xffa23f, 3.2, 0, 3.15, 2.2, 0.55);
      break;
    }
    case 'war_roost': {
      addMesh(g, U.cyl8, taper('wrBase', 2.25, 2.45, 7), M.obsidian, { sy: 0.48, y: 0.24, cast: true, receive: true });
      addMesh(g, U.torus, M.ember, { s: 2.2, y: 0.48, rx: Math.PI / 2 });
      addMesh(g, U.cyl6, taper('wrMound', 1.15, 1.75, 7), M.char, { sy: 1.25, y: 1.0, cast: true });
      // Glowing ember egg in the centre, held by four ribs
      addMesh(g, U.sphere, M.ember, { sx: 0.74, sy: 0.95, sz: 0.74, y: 2.12, cast: true });
      addMesh(g, U.sphere, M.emberHot, { sx: 0.42, sy: 0.55, sz: 0.42, y: 2.2, z: 0.34 });
      for (let i = 0; i < 4; i++) {
        const a = Math.PI / 4 + (i * Math.PI) / 2;
        const px = Math.cos(a) * 1.5;
        const pz = Math.sin(a) * 1.5;
        addMesh(g, U.cone5, M.obsidian, { sx: 0.36, sy: 3.4, sz: 0.36, x: px, y: 2.1, z: pz, rx: Math.sin(a) * 0.44, rz: -Math.cos(a) * 0.44, cast: true });
        addMesh(g, U.cone5, M.char, { sx: 0.26, sy: 2.45, sz: 0.26, x: Math.cos(a + 0.78) * 1.05, y: 1.95, z: Math.sin(a + 0.78) * 1.05, rx: Math.sin(a + 0.78) * 0.52, rz: -Math.cos(a + 0.78) * 0.52, cast: true });
      }
      // Front maw / gate arch
      addMesh(g, U.torus, M.obsidianLight, { s: 0.82, x: 0, y: 1.55, z: 1.62, rx: 0.08 });
      addMesh(g, U.torusThin, M.ember, { s: 0.64, x: 0, y: 1.55, z: 1.7, rx: 0.08 });
      // Hanging bone fetishes
      for (const sx of [-1.15, 1.15]) {
        addMesh(g, U.cyl6, M.obsidian, { sx: 0.05, sy: 2.5, sz: 0.05, x: sx, y: 2.2, z: 1.55 });
        addMesh(g, U.cone5, M.bone, { sx: 0.15, sy: 0.5, sz: 0.15, x: sx, y: 2.25, z: 1.55, rx: Math.PI });
        addMesh(g, U.cone5, M.ember, { sx: 0.11, sy: 0.35, sz: 0.11, x: sx * 1.25, y: 3.0, z: 1.55, rx: Math.PI });
      }
      const ember = addMesh(g, U.octa, M.emberHot, { sx: 0.28, sy: 0.46, sz: 0.28, x: 0, y: 4.1, z: 0 });
      spinner(g, ember, 1.25);
      bump(g, ember, 4.1, 0.16, 2.1, 1.2);
      disc(TEAM_INFO.enemy.primary, 7.4, 0.27);
      glow(TEAM_INFO.enemy.primary, 5.4, 0, 2.5, 0.4, 0.32);
      glow(0xffb24a, 2.6, 0, 2.4, 0.8, 0.5);
      break;
    }
    case 'ember_spire': {
      addMesh(g, U.cyl8, taper('esBase', 1.25, 1.55, 6), M.obsidian, { sy: 0.42, y: 0.21, cast: true, receive: true });
      for (let i = 0; i < 5; i++) {
        const a = (i / 5) * Math.PI * 2 + 0.2;
        addMesh(g, U.cone5, i % 2 ? M.obsidian : M.obsidianLight, { sx: 0.3, sy: 0.95 + (i % 2) * 0.3, sz: 0.3, x: Math.cos(a) * 1.12, y: 0.6, z: Math.sin(a) * 1.12, rx: Math.sin(a) * 0.3, rz: -Math.cos(a) * 0.3, cast: true });
      }
      // Twisted stacked shaft
      addMesh(g, U.cyl6, taper('esShaft1', 0.56, 0.78, 6), M.obsidian, { sx: 1, sy: 1.75, sz: 1, y: 1.25, ry: 0.25, cast: true });
      addMesh(g, U.cyl6, taper('esShaft2', 0.4, 0.58, 6), M.obsidianLight, { sx: 1, sy: 1.7, sz: 1, x: 0.08, y: 2.8, ry: 0.7, cast: true });
      addMesh(g, U.torus, M.ember, { s: 0.54, y: 2.15, rx: Math.PI / 2 });
      addMesh(g, U.torusThin, M.gold, { s: 0.72, y: 1.0, rx: Math.PI / 2 });
      // Brazier
      addMesh(g, U.cyl8, taper('esBowl', 0.82, 0.46, 8), M.obsidian, { sx: 1, sy: 0.45, sz: 1, y: 3.92, cast: true });
      addMesh(g, U.torus, M.ember, { s: 0.82, y: 4.14, rx: Math.PI / 2 });
      addMesh(g, U.sphere, M.ember, { sx: 0.58, sy: 0.26, sz: 0.58, y: 4.18 });
      addMesh(g, U.sphere, M.emberHot, { sx: 0.32, sy: 0.32, sz: 0.32, y: 4.3 });
      // Crown teeth + floating flame crystal
      for (let i = 0; i < 3; i++) {
        const a = (i / 3) * Math.PI * 2 + Math.PI / 2;
        addMesh(g, U.cone5, M.obsidian, { sx: 0.13, sy: 0.65, sz: 0.13, x: Math.cos(a) * 0.7, y: 4.32, z: Math.sin(a) * 0.7, rx: Math.sin(a) * 0.25, rz: -Math.cos(a) * 0.25 });
      }
      const flame = addMesh(g, U.octa, M.emberHot, { sx: 0.42, sy: 0.82, sz: 0.42, y: 5.45 });
      spinner(g, flame, 1.4);
      bump(g, flame, 5.45, 0.18, 2.3, 0.5);
      const orbit = new THREE.Group();
      orbit.position.y = 5.35;
      addMesh(orbit, U.torusThin, M.ember, { s: 0.85, rx: Math.PI / 2.4 });
      addMesh(orbit, U.torusThin, M.gold, { s: 0.68, rx: Math.PI / 2.4 + Math.PI / 2 });
      g.add(orbit);
      spinner(g, orbit, -1.05);
      disc(TEAM_INFO.enemy.primary, 6.0, 0.28);
      glow(0xff7a3a, 5.4, 0, 5.25, 0, 0.42);
      break;
    }
    default: {
      addMesh(g, U.cyl8, M.stone, { sx: 1.3, sy: 1.2, sz: 1.3, y: 0.6, cast: true });
    }
  }
  return g;
}

// ===========================================================================
// RESOURCE NODES & OBSTACLES
// ===========================================================================
function buildNodeMesh(seed = 1) {
  const g = new THREE.Group();
  const rng = makeRng(seed * 131 + 7);
  addGroundGlow(g, 0x42e6ff, 5.2, 0, 0.05, 0, 0.3);
  addMesh(g, U.cyl8, taper('ndMound', 1.02, 1.4, 9), std('mound', 0x1c514c, { roughness: 0.9 }), { sy: 0.35, y: 0.17, receive: true });
  addMesh(g, U.torus, M.stone, { s: 1.26, y: 0.3, rx: Math.PI / 2 });
  for (let i = 0; i < 5; i++) {
    const a = rng() * Math.PI * 2;
    addMesh(g, U.ico0, M.stone, { sx: 0.28, sy: 0.18, sz: 0.25, x: Math.cos(a) * 1.2, y: 0.16, z: Math.sin(a) * 1.2, ry: rng() * 3 });
  }
  const crystals = new THREE.Group();
  const defs = [
    [0, 0, 1.25, 0.36, 0.04, 0.02],
    [0.47, 0.22, 0.88, 0.26, 0.28, -0.2],
    [-0.45, 0.18, 0.98, 0.28, -0.26, 0.25],
    [0.14, 0.55, 0.72, 0.22, 0.35, 0.18],
    [-0.2, -0.48, 0.8, 0.25, -0.3, -0.22],
    [0.5, -0.35, 0.58, 0.2, -0.32, -0.3],
  ];
  defs.forEach(([x, z, h, w, rx, rz], i) => {
    const c = addMesh(crystals, U.octa, i % 3 === 0 ? M.crystalHot : M.crystal, {
      sx: w, sy: h, sz: w, x, y: 0.32 + h * 0.78, z, rx, rz, cast: i < 3,
    });
    c.renderOrder = 0;
  });
  g.add(crystals);
  spinner(g, crystals, 0.17);
  const mote = addMesh(g, U.octa, M.crystalHot, { s: 0.11, x: 0.3, y: 2.35, z: 0.15 });
  spinner(g, mote, 1.5);
  bump(g, mote, 2.35, 0.18, 1.6, seed);
  addSprite(g, 0x58e9ff, 4.2, 0, 1.5, 0, 0.32);
  return g;
}

function buildObstacleMesh(ob) {
  const g = new THREE.Group();
  const rng = makeRng(ob.seed * 977 + 13);
  if (ob.kind === 'rock') {
    const n = 5 + Math.floor(rng() * 2);
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + rng() * 0.8;
      const rad = ob.r * (0.2 + rng() * 0.35);
      const s = ob.r * (0.48 + rng() * 0.28);
      const h = ob.r * (0.58 + rng() * 0.45);
      const m = i % 3 === 0 ? M.stoneLight : i % 3 === 1 ? M.stone : M.stoneDark;
      addMesh(g, U.ico1, m, {
        sx: s, sy: h, sz: s * (0.8 + rng() * 0.3), x: Math.cos(a) * rad, y: h * 0.55, z: Math.sin(a) * rad,
        rx: (rng() - 0.5) * 0.5, ry: rng() * 6, rz: (rng() - 0.5) * 0.5, cast: true, receive: true,
      });
    }
    // A few mossy glints
    for (let i = 0; i < 3; i++) {
      const a = rng() * Math.PI * 2;
      const rad = ob.r * (0.25 + rng() * 0.3);
      addMesh(g, U.cone5, M.leafLight, { sx: 0.15, sy: 0.55 + rng() * 0.5, sz: 0.15, x: Math.cos(a) * rad, y: ob.r * 0.75, z: Math.sin(a) * rad, rx: (rng() - 0.5) * 0.5, rz: (rng() - 0.5) * 0.5 });
    }
  } else if (ob.kind === 'pool') {
    addMesh(g, U.torus, M.stoneDark, { s: ob.r, y: 0.12, rx: Math.PI / 2, sz: 2.2 });
    addMesh(g, U.circle, std('poolWater', 0x0e6b78, { roughness: 0.16, metalness: 0.25, emissive: 0x1cc9cb, emissiveIntensity: 0.72 }), {
      sx: ob.r * 0.93, sy: ob.r * 0.93, x: 0, y: 0.06, z: 0, rx: -Math.PI / 2,
    });
    addGroundGlow(g, 0x2ee7e0, ob.r * 3.3, 0, 0.08, 0, 0.34);
    for (let i = 0; i < 5; i++) {
      const a = rng() * Math.PI * 2;
      const rad = rng() * ob.r * 0.55;
      const pad = addMesh(g, U.cyl8, std('lilyPad', 0x2cae8f, { roughness: 0.5, emissive: 0x1b8b73, emissiveIntensity: 0.5 }), {
        sx: 0.3 + rng() * 0.22, sy: 0.035, sz: 0.26 + rng() * 0.2, x: Math.cos(a) * rad, y: 0.1, z: Math.sin(a) * rad, ry: rng() * 6,
      });
      pad.receiveShadow = false;
    }
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + rng() * 0.5;
      const rad = ob.r * 0.78;
      addMesh(g, U.cyl6, M.barkDark, { sx: 0.045, sy: 0.85 + rng() * 0.7, sz: 0.045, x: Math.cos(a) * rad, y: 0.6, z: Math.sin(a) * rad, rz: (rng() - 0.5) * 0.25 });
      addMesh(g, U.sphere, M.crystalHot, { s: 0.11, x: Math.cos(a) * rad, y: 1.08 + rng() * 0.6, z: Math.sin(a) * rad });
    }
    addSprite(g, 0x45f0e5, ob.r * 3.0, 0, 1.0, 0, 0.25);
  } else if (ob.kind === 'spire') {
    addGroundGlow(g, 0x6e6cff, ob.r * 5.2, 0, 0.06, 0, 0.3);
    // Ring of dark boulders
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * Math.PI * 2 + rng() * 0.35;
      const rad = ob.r * (0.68 + rng() * 0.18);
      const s = ob.r * (0.25 + rng() * 0.15);
      addMesh(g, U.ico1, i % 2 ? M.stoneDark : M.stone, {
        sx: s, sy: s * (1.0 + rng() * 0.7), sz: s, x: Math.cos(a) * rad, y: s * 0.6, z: Math.sin(a) * rad,
        ry: rng() * 6, rx: (rng() - 0.5) * 0.4, cast: true, receive: true,
      });
    }
    // Towering twisted crystals
    const amethyst = std('spireCrystal', 0x6f6ce0, { roughness: 0.2, metalness: 0.15, emissive: 0x5a4cff, emissiveIntensity: 0.62 });
    const amethystDark = std('spireCrystalDark', 0x3b3f98, { roughness: 0.25, metalness: 0.15, emissive: 0x3d35d8, emissiveIntensity: 0.45 });
    const spires = [
      [0, 0, 8.2, 1.05, 0.04, -0.04],
      [1.45, 0.5, 5.9, 0.7, 0.2, -0.3],
      [-1.5, 0.2, 6.4, 0.78, 0.12, 0.3],
      [0.5, -1.55, 5.3, 0.66, -0.35, -0.12],
      [-0.7, 1.5, 4.8, 0.6, 0.38, 0.2],
      [1.8, -1.1, 4.1, 0.55, -0.25, -0.45],
      [-1.9, -0.9, 3.8, 0.52, -0.22, 0.45],
    ];
    spires.forEach(([x, z, h, w, rx, rz], i) => {
      addMesh(g, U.cone5, i % 2 ? amethystDark : amethyst, {
        sx: w, sy: h, sz: w, x, y: h * 0.5 + 0.3, z, rx, rz, cast: true,
      });
      addMesh(g, U.octa, M.crystalHot, { sx: w * 0.55, sy: h * 0.13, sz: w * 0.55, x: x * 1.06 - rz * h * 0.25, y: h * 0.97, z: z * 1.06 + rx * h * 0.25, rx, rz });
    });
    const halo = new THREE.Group();
    addMesh(halo, U.torusThin, M.crystal, { s: 3.4, rx: Math.PI / 2 });
    addMesh(halo, U.torusThin, amethyst, { s: 2.8, rx: Math.PI / 2 });
    halo.position.y = 6.7;
    halo.rotation.x = 0.12;
    g.add(halo);
    spinner(g, halo, 0.22);
    addSprite(g, 0x7a72ff, 12, 0, 6.8, 0, 0.3);
    addSprite(g, 0x7df2ff, 4, 0, 8.5, 0, 0.45);
  }
  return g;
}

// ===========================================================================
// GAME RENDERER
// ===========================================================================
export class GameRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.lowQuality = LOW_QUALITY;
    this.pixelRatioCap = LOW_QUALITY ? 0.62 : 1.75;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: !LOW_QUALITY, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, this.pixelRatioCap));
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    this.renderer.shadowMap.enabled = !LOW_QUALITY;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(COLORS.fog);
    this.scene.fog = new THREE.FogExp2(COLORS.fog, 0.0082);

    this.camera = new THREE.PerspectiveCamera(40, window.innerWidth / window.innerHeight, 0.5, 280);
    this.camTarget = { x: 30, z: 30 };
    this.camDist = 37;
    this.camMin = 17;
    this.camMax = 58;
    this._applyCamera();

    GLOW_TEX = this._makeGlowTexture();

    this.views = new Map();
    this.rings = [];
    this.selectionGroup = new THREE.Group();
    this.selectionGroup.position.y = 0.085;
    this.scene.add(this.selectionGroup);
    this.ringMaterials = {
      own: new THREE.MeshBasicMaterial({ color: 0xd9fff6, transparent: true, opacity: 0.95, depthTest: false, depthWrite: false, side: THREE.DoubleSide }),
      enemy: new THREE.MeshBasicMaterial({ color: 0xffb2a6, transparent: true, opacity: 0.9, depthTest: false, depthWrite: false, side: THREE.DoubleSide }),
      node: new THREE.MeshBasicMaterial({ color: 0xa9f6ff, transparent: true, opacity: 0.9, depthTest: false, depthWrite: false, side: THREE.DoubleSide }),
    };

    this.ghost = null;
    this.ghostType = null;
    this.ghostValid = true;
    this.ghostOkMat = new THREE.MeshBasicMaterial({ color: 0x7bffd2, transparent: true, opacity: 0.46, depthWrite: false });
    this.ghostBadMat = new THREE.MeshBasicMaterial({ color: 0xff6252, transparent: true, opacity: 0.46, depthWrite: false });
    this.ghostBaseCache = new Map();

    this.projectiles = [];
    this.bursts = [];
    this.pulses = [];
    this.floaters = []; // reserved for renderer-side floating elements
    this.time = 0;
    this._raycaster = new THREE.Raycaster();
    this._groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    this._tmpV = new THREE.Vector3();

    this._buildSky();
    this._buildLights();
    this._buildTerrain();
    this._buildObstacles();
    this._buildDecor();
  }

  // -------------------------------------------------------------------------
  // Environment construction
  // -------------------------------------------------------------------------
  _makeGlowTexture() {
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 128;
    const ctx = c.getContext('2d');
    const grad = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.22, 'rgba(255,255,255,0.72)');
    grad.addColorStop(0.55, 'rgba(255,255,255,0.2)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 128, 128);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  _buildSky() {
    const skyGeo = new THREE.SphereGeometry(150, 28, 16);
    const skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: {
        topColor: { value: new THREE.Color(0x030b14) },
        midColor: { value: new THREE.Color(0x0a2631) },
        horizonColor: { value: new THREE.Color(0x1f5560) },
      },
      vertexShader: `
        varying vec3 vPos;
        void main() {
          vPos = position;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: `
        uniform vec3 topColor;
        uniform vec3 midColor;
        uniform vec3 horizonColor;
        varying vec3 vPos;
        void main() {
          float h = normalize(vPos).y;
          vec3 c = mix(horizonColor, midColor, smoothstep(-0.05, 0.3, h));
          c = mix(c, topColor, smoothstep(0.22, 0.85, h));
          gl_FragColor = vec4(c, 1.0);
        }`,
    });
    const sky = new THREE.Mesh(skyGeo, skyMat);
    sky.position.set(30, 0, 30);
    sky.renderOrder = -10;
    this.scene.add(sky);

    // Stars / drifting motes high in the sky
    const rng = makeRng(4242);
    const count = 380;
    const pos = new Float32Array(count * 3);
    const col = new Float32Array(count * 3);
    const palette = [new THREE.Color(0xc9f6ff), new THREE.Color(0x9fd3ff), new THREE.Color(0xffe4ad), new THREE.Color(0xc9b3ff)];
    for (let i = 0; i < count; i++) {
      const a = rng() * Math.PI * 2;
      const y = 0.12 + rng() * 0.86;
      const rad = Math.sqrt(Math.max(0, 1 - y * y)) * 128;
      pos[i * 3] = Math.cos(a) * rad + 30;
      pos[i * 3 + 1] = y * 128 - 4;
      pos[i * 3 + 2] = Math.sin(a) * rad + 30;
      const c = palette[Math.floor(rng() * palette.length)];
      const b = 0.55 + rng() * 0.45;
      col[i * 3] = c.r * b;
      col[i * 3 + 1] = c.g * b;
      col[i * 3 + 2] = c.b * b;
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    starGeo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const starMat = new THREE.PointsMaterial({ size: 0.62, vertexColors: true, transparent: true, opacity: 0.9, depthWrite: false, fog: false, sizeAttenuation: true });
    const stars = new THREE.Points(starGeo, starMat);
    stars.frustumCulled = false;
    this.scene.add(stars);

    // Big pale moon
    const moon = new THREE.Mesh(new THREE.CircleGeometry(9, 48), new THREE.MeshBasicMaterial({ color: 0xcfe9e4, transparent: true, opacity: 0.8, fog: false, depthWrite: false }));
    moon.position.set(84, 62, -55);
    moon.lookAt(30, 0, 30);
    this.scene.add(moon);
    const moonGlow = new THREE.Sprite(new THREE.SpriteMaterial({ map: GLOW_TEX, color: 0x8fe3dd, transparent: true, opacity: 0.3, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
    moonGlow.scale.set(58, 58, 1);
    moonGlow.position.set(84, 62, -55);
    this.scene.add(moonGlow);
  }

  _buildLights() {
    const hemi = new THREE.HemisphereLight(0x8bdde3, 0x0c2228, 1.05);
    this.scene.add(hemi);

    const key = new THREE.DirectionalLight(0xc9edff, 2.15);
    key.position.set(38, 52, 18);
    key.target.position.set(30, 0, 30);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.camera.left = -38;
    key.shadow.camera.right = 38;
    key.shadow.camera.top = 38;
    key.shadow.camera.bottom = -38;
    key.shadow.camera.near = 2;
    key.shadow.camera.far = 120;
    key.shadow.bias = -0.0006;
    key.shadow.normalBias = 0.04;
    this.scene.add(key);
    this.scene.add(key.target);

    const rim = new THREE.DirectionalLight(0xff9b6e, 0.5);
    rim.position.set(-30, 22, -25);
    this.scene.add(rim);

    // Local colored lights at the two strongholds (kept few for performance).
    const pLight = new THREE.PointLight(0x57f5d8, 26, 18, 2);
    pLight.position.set(10, 5.5, 31.5);
    this.scene.add(pLight);
    const eLight = new THREE.PointLight(0xff5a3a, 26, 18, 2);
    eLight.position.set(50, 5.5, 28.5);
    this.scene.add(eLight);
  }

  _buildTerrain() {
    const outer = new THREE.Mesh(new THREE.PlaneGeometry(280, 280), new THREE.MeshBasicMaterial({ color: 0x051218 }));
    outer.rotation.x = -Math.PI / 2;
    outer.position.set(30, -0.7, 30);
    this.scene.add(outer);

    const SIZE = 78;
    const SEG = 84;
    const geometry = new THREE.PlaneGeometry(SIZE, SIZE, SEG, SEG);
    geometry.rotateX(-Math.PI / 2);
    const pos = geometry.attributes.position;
    const colors = new Float32Array(pos.count * 3);
    const cDark = new THREE.Color(COLORS.groundDark);
    const cMid = new THREE.Color(COLORS.groundMid);
    const cLight = new THREE.Color(COLORS.groundLight);
    const cPurple = new THREE.Color(COLORS.groundPurple);
    const cCliff = new THREE.Color(0x0a232b);
    const cEdge = new THREE.Color(0x133a40);
    const tmp = new THREE.Color();
    const rng = makeRng(9001);

    const noise = (x, z) =>
      Math.sin(x * 0.26 + 1.3) * Math.cos(z * 0.23 - 0.7) * 0.5 +
      Math.sin((x + z) * 0.137 + 0.4) * 0.32 +
      Math.cos(x * 0.071 - z * 0.19) * 0.2;

    for (let i = 0; i < pos.count; i++) {
      const lx = pos.getX(i);
      const lz = pos.getZ(i);
      const wx = lx + 30;
      const wz = lz + 30;
      const edgeDist = Math.max(Math.abs(lx), Math.abs(lz)) - 30; // >0 outside playfield
      const n = noise(wx, wz);
      let y = n * 0.055;
      if (edgeDist > 0) {
        const ridge = Math.min(1, edgeDist / 5.5);
        y += edgeDist * 0.48 * ridge + Math.abs(noise(wx * 2.2, wz * 2.2)) * 1.5 * ridge;
      }
      pos.setY(i, y);

      tmp.copy(cDark).lerp(cMid, clamp(0.42 + n * 0.38, 0, 1));
      const patch = noise(wx * 0.45 + 9, wz * 0.45 - 4);
      if (patch > 0.28) tmp.lerp(cLight, clamp((patch - 0.28) * 1.5, 0, 0.62));
      const violet = Math.sin(wx * 0.11 + 2.1) * Math.sin(wz * 0.13 - 1.2);
      if (violet > 0.38) tmp.lerp(cPurple, (violet - 0.38) * 0.85);
      // Subtle glade around each starting base
      const dP = Math.hypot(wx - 11, wz - 31);
      const dE = Math.hypot(wx - 49, wz - 29);
      if (dP < 9) tmp.lerp(new THREE.Color(0x1e5c55), (1 - dP / 9) * 0.38);
      if (dE < 9) tmp.lerp(new THREE.Color(0x4a2f32), (1 - dE / 9) * 0.34);
      if (edgeDist > 0) {
        const k = clamp(edgeDist / 6, 0, 1);
        tmp.lerp(cEdge, Math.min(0.55, k * 0.8));
        if (edgeDist > 4.5) tmp.lerp(cCliff, clamp((edgeDist - 4.5) * 0.2, 0, 0.7));
      }
      const jitter = 0.92 + rng() * 0.16;
      colors[i * 3] = tmp.r * jitter;
      colors[i * 3 + 1] = tmp.g * jitter;
      colors[i * 3 + 2] = tmp.b * jitter;
    }
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geometry.computeVertexNormals();
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.94, metalness: 0.03 });
    const terrain = new THREE.Mesh(geometry, mat);
    terrain.position.set(30, 0, 30);
    terrain.receiveShadow = true;
    this.scene.add(terrain);

    // Glowing ley-lines winding across the marsh
    const lineMat = new THREE.LineBasicMaterial({ color: 0x55e6dc, transparent: true, opacity: 0.24, blending: THREE.AdditiveBlending, depthWrite: false });
    const curves = [
      [[2, 22], [13, 19], [24, 25], [33, 19], [46, 22], [58, 18]],
      [[2, 39], [14, 42], [25, 36], [34, 41], [46, 38], [58, 42]],
      [[9, 3], [14, 14], [11, 26], [12, 38], [17, 49], [23, 58]],
      [[51, 3], [46, 14], [50, 26], [48, 38], [43, 49], [37, 58]],
    ];
    for (const pts of curves) {
      const curve = new THREE.CatmullRomCurve3(pts.map(([x, z]) => new THREE.Vector3(x, 0.1, z)));
      const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(curve.getPoints(80)), lineMat);
      this.scene.add(line);
    }
  }

  _buildObstacles() {
    for (const ob of MAP_OBSTACLES) {
      const group = buildObstacleMesh(ob);
      group.position.set(ob.x, 0, ob.z);
      this.scene.add(group);
    }
  }

  _buildDecor() {
    const rng = makeRng(7321);
    const obstacles = MAP_OBSTACLES;
    const sites = [
      { x: 10, z: 30, r: 5.5 }, { x: 50, z: 30, r: 5.5 }, { x: 14.2, z: 24.6, r: 4.2 },
      { x: 45.8, z: 35.4, r: 4.2 }, { x: 30, z: 19.4, r: 2.8 }, { x: 30, z: 40.6, r: 2.8 },
      { x: 23, z: 30, r: 2.8 }, { x: 37, z: 30, r: 2.8 }, { x: 6, z: 25.2, r: 2.8 }, { x: 6, z: 34.8, r: 2.8 },
      { x: 14.6, z: 38.9, r: 2.8 }, { x: 54, z: 25.2, r: 2.8 }, { x: 54, z: 34.8, r: 2.8 }, { x: 45.4, z: 21.1, r: 2.8 },
    ];
    const clear = (x, z, extra = 0) => {
      if (x < 2 || z < 2 || x > 58 || z > 58) return false;
      for (const o of obstacles) if (Math.hypot(x - o.x, z - o.z) < o.r + 0.8 + extra) return false;
      for (const s of sites) if (Math.hypot(x - s.x, z - s.z) < s.r + extra) return false;
      return true;
    };

    const tuftGeo = new THREE.ConeGeometry(0.5, 1, 4);
    const tuftMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.88, metalness: 0.0 });
    const tufts = new THREE.InstancedMesh(tuftGeo, tuftMat, 340);
    const dummy = new THREE.Object3D();
    const color = new THREE.Color();
    const tuftColors = [0x2f7d6d, 0x3a8d77, 0x286a68, 0x3c7a8d, 0x4b7e5a, 0x1e5d5f];
    let ti = 0;
    let guard = 0;
    while (ti < 340 && guard++ < 5000) {
      const x = 2 + rng() * 56;
      const z = 2 + rng() * 56;
      if (!clear(x, z)) continue;
      const h = 0.35 + rng() * 0.7;
      dummy.position.set(x, h * 0.5 + 0.03, z);
      dummy.rotation.set((rng() - 0.5) * 0.25, rng() * Math.PI * 2, (rng() - 0.5) * 0.25);
      dummy.scale.set(0.28 + rng() * 0.3, h, 0.28 + rng() * 0.3);
      dummy.updateMatrix();
      tufts.setMatrixAt(ti, dummy.matrix);
      color.set(tuftColors[Math.floor(rng() * tuftColors.length)]).multiplyScalar(0.75 + rng() * 0.5);
      tufts.setColorAt(ti, color);
      ti++;
    }
    tufts.count = ti;
    tufts.instanceMatrix.needsUpdate = true;
    if (tufts.instanceColor) tufts.instanceColor.needsUpdate = true;
    tufts.receiveShadow = true;
    this.scene.add(tufts);

    // Glowing mushrooms (stems + luminous caps)
    const stemGeo = new THREE.CylinderGeometry(0.055, 0.08, 1, 5);
    const stemMat = new THREE.MeshStandardMaterial({ color: 0x7fb7ad, roughness: 0.8 });
    const capGeo = new THREE.SphereGeometry(0.5, 7, 4, 0, Math.PI * 2, 0, Math.PI * 0.62);
    const capMat = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
    const MUSH = 110;
    const stems = new THREE.InstancedMesh(stemGeo, stemMat, MUSH);
    const caps = new THREE.InstancedMesh(capGeo, capMat, MUSH);
    const capColors = [0x7ff5ff, 0x6fe8ff, 0x9fa8ff, 0xb58cff, 0xa8ffe3, 0xffe09a];
    let mi = 0;
    guard = 0;
    while (mi < MUSH && guard++ < 5000) {
      const x = 2.5 + rng() * 55;
      const z = 2.5 + rng() * 55;
      if (!clear(x, z, 0.4)) continue;
      const h = 0.18 + rng() * 0.3;
      dummy.position.set(x, h * 0.5, z);
      dummy.rotation.set(0, rng() * 6, (rng() - 0.5) * 0.2);
      dummy.scale.set(1, h, 1);
      dummy.updateMatrix();
      stems.setMatrixAt(mi, dummy.matrix);
      dummy.position.set(x, h + 0.01, z);
      dummy.rotation.set((rng() - 0.5) * 0.35, rng() * 6, (rng() - 0.5) * 0.35);
      const r = 0.22 + rng() * 0.26;
      dummy.scale.set(r, r * 0.72, r);
      dummy.updateMatrix();
      caps.setMatrixAt(mi, dummy.matrix);
      color.set(capColors[Math.floor(rng() * capColors.length)]).multiplyScalar(0.65 + rng() * 0.35);
      caps.setColorAt(mi, color);
      mi++;
    }
    stems.count = mi;
    caps.count = mi;
    stems.instanceMatrix.needsUpdate = true;
    caps.instanceMatrix.needsUpdate = true;
    if (caps.instanceColor) caps.instanceColor.needsUpdate = true;
    this.scene.add(stems);
    this.scene.add(caps);

    // Drifting spores above the vale
    const sporesGeo = new THREE.BufferGeometry();
    const SN = 170;
    const spos = new Float32Array(SN * 3);
    for (let i = 0; i < SN; i++) {
      spos[i * 3] = (rng() - 0.5) * 56;
      spos[i * 3 + 1] = 0.6 + rng() * 5.5;
      spos[i * 3 + 2] = (rng() - 0.5) * 56;
    }
    sporesGeo.setAttribute('position', new THREE.BufferAttribute(spos, 3));
    const sporesMat = new THREE.PointsMaterial({ color: 0xa9ffe6, size: 0.16, transparent: true, opacity: 0.75, blending: THREE.AdditiveBlending, depthWrite: false, sizeAttenuation: true });
    this.spores = new THREE.Points(sporesGeo, sporesMat);
    this.spores.position.set(30, 0, 30);
    this.scene.add(this.spores);
  }

  // -------------------------------------------------------------------------
  // Entity views
  // -------------------------------------------------------------------------
  _ensureView(kind, entity) {
    const teamKey = entity.team || 'node';
    let view = this.views.get(entity.id);
    if (view && (view.type !== entity.type || view.team !== teamKey || view.kind !== kind)) {
      this._removeView(view);
      view = null;
    }
    if (view) return view;

    let group;
    let scaffold = null;
    if (kind === 'unit') {
      group = buildUnitMesh(entity.type);
    } else if (kind === 'building') {
      group = buildBuildingMesh(entity.type, false);
      const def = BUILDING_DEFS[entity.type];
      scaffold = this._makeScaffold(def.radius, def.barHeight);
      scaffold.visible = !entity.done;
      scaffold.position.set(entity.position.x, 0, entity.position.z);
      this.scene.add(scaffold);
    } else {
      group = buildNodeMesh(entity.seed || 1);
    }

    // Invisible-ish pick volume for mouse picking.
    const pickMat = mat('pickMat', () => new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, colorWrite: false }));
    const pick = new THREE.Mesh(cacheGeo('pickCyl', () => new THREE.CylinderGeometry(1, 1, 1, 10)), pickMat);
    pick.userData.entityId = entity.id;
    pick.castShadow = false;
    pick.receiveShadow = false;
    if (kind === 'building') {
      const h = BUILDING_DEFS[entity.type].barHeight;
      pick.scale.set(entity.radius + 0.35, h, entity.radius + 0.35);
      pick.position.y = h / 2;
    } else if (kind === 'unit') {
      pick.scale.set(0.72, 2.3, 0.72);
      pick.position.y = 1.15;
    } else {
      pick.scale.set(1.55, 2.7, 1.55);
      pick.position.y = 1.35;
    }
    group.add(pick);
    group.userData.pick = pick;
    this.scene.add(group);

    view = { id: entity.id, kind, type: entity.type, team: teamKey, group, pick, scaffold, entity };
    this.views.set(entity.id, view);
    return view;
  }

  _removeView(view) {
    this.scene.remove(view.group);
    if (view.scaffold) this.scene.remove(view.scaffold);
    this.views.delete(view.id);
    if (this.selectionIds && this.selectionIds.includes(view.id)) this._rebuildRings();
  }

  _makeScaffold(radius, height) {
    const g = new THREE.Group();
    const wood = std('scaffoldWood', 0xb58b55, { roughness: 0.8, emissive: 0x4a3413, emissiveIntensity: 0.3 });
    const rope = std('scaffoldRope', 0xe8c98d, { roughness: 0.8 });
    const h = Math.min(height * 0.78, 3.8);
    const r = radius + 0.55;
    for (let i = 0; i < 4; i++) {
      const a = Math.PI / 4 + (i * Math.PI) / 2;
      addMesh(g, U.cyl6, wood, { sx: 0.065, sy: h, sz: 0.065, x: Math.cos(a) * r, y: h / 2, z: Math.sin(a) * r, cast: true });
    }
    for (const y of [h * 0.42, h * 0.84]) {
      addMesh(g, U.torusThin, rope, { s: r, y, rx: Math.PI / 2 });
      addMesh(g, U.box, rope, { sx: r * 2, sy: 0.055, sz: 0.055, y, z: 0 });
      addMesh(g, U.box, rope, { sx: 0.055, sy: 0.055, sz: r * 2, y, x: 0 });
    }
    // Trestle beams leaning on the ring
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2;
      addMesh(g, U.cyl6, wood, { sx: 0.055, sy: h * 1.02, sz: 0.055, x: Math.cos(a) * (r + 0.35), y: h * 0.42, z: Math.sin(a) * (r + 0.35), rx: Math.sin(a) * 0.32, rz: -Math.cos(a) * 0.32 });
    }
    return g;
  }

  syncEntities(sim) {
    const live = new Set();
    for (const u of sim.units) {
      if (u.dead) continue;
      const view = this._ensureView('unit', u);
      view.entity = u;
      live.add(u.id);
      view.group.position.set(u.position.x, 0, u.position.z);
      view.group.rotation.y = u.facing;
    }
    for (const b of sim.buildings) {
      if (b.dead) continue;
      const view = this._ensureView('building', b);
      view.entity = b;
      live.add(b.id);
      const progress = b.done ? 1 : Math.max(0, Math.min(1, b.buildProgress || 0));
      view.group.position.set(b.position.x, 0, b.position.z);
      view.group.rotation.y = b.team === 'player' ? Math.PI / 2 : -Math.PI / 2;
      view.group.scale.set(1, 0.36 + 0.64 * progress, 1);
      if (view.scaffold) {
        view.scaffold.visible = !b.done;
        view.scaffold.position.set(b.position.x, 0, b.position.z);
      }
    }
    for (const n of sim.resourceNodes) {
      if (n.dead || n.amount <= 0) continue;
      const view = this._ensureView('node', n);
      view.entity = n;
      live.add(n.id);
      const ratio = Math.max(0, Math.min(1, n.amount / n.maxAmount));
      const s = 0.68 + 0.32 * ratio;
      view.group.position.set(n.position.x, 0, n.position.z);
      view.group.scale.set(s, 0.8 + 0.2 * ratio, s);
    }
    for (const [id, view] of Array.from(this.views.entries())) {
      if (!live.has(id)) this._removeView(view);
    }
  }

  _animateViews(dt) {
    const t = this.time;
    for (const view of this.views.values()) {
      const e = view.entity;
      if (!e) continue;
      if (view.kind === 'unit') {
        const moving = !!(e.path && e.path.length);
        let bob;
        if (moving) bob = Math.abs(Math.sin(t * 7.8 + e.n * 0.9)) * 0.11;
        else bob = 0.02 + Math.sin(t * 2.1 + e.n * 1.37) * 0.028;
        view.group.position.y = bob;
        view.group.rotation.z = moving ? Math.sin(t * 7.8 + e.n * 0.9) * 0.035 : 0;
        view.group.rotation.x = moving ? -0.025 : 0;
      } else if (view.kind === 'building') {
        const progress = e.done ? 1 : Math.max(0, Math.min(1, e.buildProgress || 0));
        view.group.scale.set(1, 0.36 + 0.64 * progress, 1);
        if (view.scaffold) view.scaffold.visible = !e.done;
      }
      const spins = view.group.userData.spinners;
      if (spins) for (const sp of spins) sp.obj.rotation.y += sp.speed * dt;
      const bobs = view.group.userData.bobs;
      if (bobs) for (const bb of bobs) bb.mesh.position.y = bb.base + Math.sin(t * bb.speed + bb.phase) * bb.amp;
    }
    if (this.spores) this.spores.rotation.y += dt * 0.006;
  }

  // -------------------------------------------------------------------------
  // Selection rings & building placement ghost
  // -------------------------------------------------------------------------
  setSelection(ids) {
    this.selectionIds = (ids || []).slice();
    this._rebuildRings();
  }

  _rebuildRings() {
    while (this.selectionGroup.children.length) {
      const c = this.selectionGroup.children.pop();
      this.selectionGroup.remove(c);
    }
    for (const id of this.selectionIds || []) {
      const view = this.views.get(id);
      if (!view || !view.entity) continue;
      let material;
      if (view.kind === 'node') material = this.ringMaterials.node;
      else if (view.team === 'player') material = this.ringMaterials.own;
      else material = this.ringMaterials.enemy;
      const ring = new THREE.Mesh(U.ring, material);
      ring.rotation.x = -Math.PI / 2;
      ring.renderOrder = 6;
      ring.userData.entityId = id;
      this.selectionGroup.add(ring);
    }
    this._updateRingTransforms();
  }

  _updateRingTransforms() {
    if (!this.selectionIds || !this.selectionIds.length) return;
    for (const ring of this.selectionGroup.children) {
      const view = this.views.get(ring.userData.entityId);
      if (!view || !view.entity) continue;
      const e = view.entity;
      const pulse = 1 + Math.sin(this.time * 4.2 + (e.n || 0)) * 0.035;
      const base = e.radius + (view.kind === 'node' ? 0.6 : 0.46);
      ring.position.set(e.position.x, 0.09, e.position.z);
      ring.scale.setScalar(base * pulse);
    }
  }

  setGhost(type, x, z, valid = true) {
    if (!type) {
      this._clearGhost();
      return;
    }
    if (this.ghostType !== type) {
      this._clearGhost();
      const group = buildBuildingMesh(type, true);
      group.rotation.y = Math.PI / 2;
      const meshes = [];
      group.traverse((o) => {
        if (o.isMesh) {
          o.castShadow = false;
          o.receiveShadow = false;
          o.renderOrder = 4;
          meshes.push(o);
        }
        if (o.isSprite) o.visible = false;
      });
      this.ghost = group;
      this.ghostType = type;
      this.ghostMeshes = meshes;
      this.scene.add(group);
    }
    this.ghost.position.set(x, 0.05, z);
    if (this.ghostValid !== valid) {
      this.ghostValid = valid;
      const gm = valid ? this.ghostOkMat : this.ghostBadMat;
      for (const m of this.ghostMeshes) m.material = gm;
    }
  }

  _clearGhost() {
    if (this.ghost) this.scene.remove(this.ghost);
    this.ghost = null;
    this.ghostType = null;
    this.ghostMeshes = [];
  }

  clearGhost() {
    this._clearGhost();
  }

  clearTransient() {
    this._clearGhost();
    for (const p of this.projectiles) this.scene.remove(p.group);
    for (const b of this.bursts) {
      this.scene.remove(b.points);
      b.points.geometry.dispose();
      b.points.material.dispose();
    }
    for (const p of this.pulses) this.scene.remove(p.mesh);
    this.projectiles.length = 0;
    this.bursts.length = 0;
    this.pulses.length = 0;
    this.setSelection([]);
  }

  // -------------------------------------------------------------------------
  // Camera
  // -------------------------------------------------------------------------
  _applyCamera() {
    const elev = THREE.MathUtils.degToRad(47);
    const d = this.camDist;
    this.camTarget.x = clamp(this.camTarget.x, 4, WORLD_SIZE - 4);
    this.camTarget.z = clamp(this.camTarget.z, 5, WORLD_SIZE - 5);
    this.camera.position.set(this.camTarget.x, Math.sin(elev) * d, this.camTarget.z + Math.cos(elev) * d);
    this.camera.lookAt(this.camTarget.x, 0.75, this.camTarget.z - 0.6);
    this.camera.updateMatrixWorld(true);
    this.camera.updateProjectionMatrix();
  }

  setCameraTarget(x, z, dist = null) {
    this.camTarget.x = x;
    this.camTarget.z = z;
    if (dist !== null) this.camDist = clamp(dist, this.camMin, this.camMax);
    this._applyCamera();
  }

  panCamera(dx, dz) {
    this.camTarget.x += dx;
    this.camTarget.z += dz;
    this._applyCamera();
  }

  zoomCamera(deltaY) {
    const factor = Math.exp(clamp(deltaY, -240, 240) * 0.0014);
    this.camDist = clamp(this.camDist * factor, this.camMin, this.camMax);
    this._applyCamera();
  }

  resize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  /** Client/page pixel coordinates for a world point. */
  project(x, y, z) {
    this._tmpV.set(x, y, z).project(this.camera);
    const rect = this.canvas.getBoundingClientRect();
    return {
      x: rect.left + (this._tmpV.x * 0.5 + 0.5) * rect.width,
      y: rect.top + (-this._tmpV.y * 0.5 + 0.5) * rect.height,
      visible: this._tmpV.z > -1 && this._tmpV.z < 1 && this._tmpV.x > -1.15 && this._tmpV.x < 1.15 && this._tmpV.y > -1.15 && this._tmpV.y < 1.15,
    };
  }

  /** Required by the public test API: page pixel coordinates of world x,z (ground). */
  worldToScreen(x, z) {
    return this.project(x, 0, z);
  }

  /** Raycast from a client position to the y=0 ground plane. */
  pointerToGround(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    const nx = ((clientX - rect.left) / rect.width) * 2 - 1;
    const ny = -((clientY - rect.top) / rect.height) * 2 + 1;
    this._raycaster.setFromCamera(new THREE.Vector2(nx, ny), this.camera);
    const out = new THREE.Vector3();
    const hit = this._raycaster.ray.intersectPlane(this._groundPlane, out);
    if (!hit) return null;
    return { x: out.x, z: out.z };
  }

  /** Four ground-plane corners of the current camera view (for the minimap). */
  getViewFootprint() {
    const pts = [];
    const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
    for (const [nx, ny] of corners) {
      this._raycaster.setFromCamera(new THREE.Vector2(nx, ny), this.camera);
      const out = new THREE.Vector3();
      if (this._raycaster.ray.intersectPlane(this._groundPlane, out)) pts.push({ x: out.x, z: out.z });
    }
    return pts;
  }

  /** Pick the closest unit, building or resource node under a client position. */
  pickEntity(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    const nx = ((clientX - rect.left) / rect.width) * 2 - 1;
    const ny = -((clientY - rect.top) / rect.height) * 2 + 1;
    this._raycaster.setFromCamera(new THREE.Vector2(nx, ny), this.camera);
    const picks = [];
    for (const view of this.views.values()) {
      if (view.scaffold && !view.entity.done) {
        // still pick by main pick
      }
      picks.push(view.pick);
    }
    const hits = this._raycaster.intersectObjects(picks, false);
    if (!hits.length) return null;
    // Friendly RTS picking: units take priority over structures and crystals so
    // a worker standing in front of the Heartwood stays easy to click.
    const priority = { unit: 0, node: 1, building: 2 };
    let best = null;
    let bestRank = 99;
    for (const hit of hits) {
      const id = hit.object.userData.entityId;
      const view = this.views.get(id);
      if (!view) continue;
      const rank = priority[view.kind] ?? 3;
      if (rank < bestRank) {
        bestRank = rank;
        best = id;
        if (rank === 0) break; // nearest unit hit wins
      }
    }
    return best;
  }

  // -------------------------------------------------------------------------
  // Cosmetic effects driven by simulation events
  // -------------------------------------------------------------------------
  handleEvents(events, sim) {
    for (const ev of events) {
      switch (ev.type) {
        case 'attack': {
          if (ev.kind === 'ranged' || ev.kind === 'tower') this._spawnProjectile(ev, sim);
          else this._spawnMeleeSpark(ev);
          break;
        }
        case 'death': {
          const primary = TEAM_INFO[ev.team]?.primary ?? 0x9fe8e0;
          const secondary = TEAM_INFO[ev.team]?.secondary ?? 0xffd27a;
          if (ev.kind === 'building') {
            this._spawnBurst(ev.x, 2.0, ev.z, primary, 30, 7.5, 1.15, 0.42, 5, 5, ev.radius * 0.9);
            this._spawnBurst(ev.x, 2.5, ev.z, secondary, 18, 6, 0.95, 0.3, 4, 5, ev.radius * 0.7);
            this._spawnBurst(ev.x, 1.0, ev.z, 0xfff2cf, 12, 4, 0.6, 0.26, 3, 3, ev.radius * 0.5);
            this._spawnPulse(ev.x, ev.z, primary, ev.radius, ev.radius * 3.2, 0.7);
            this._spawnPulse(ev.x, ev.z, 0xffffff, ev.radius * 0.5, ev.radius * 2.2, 0.45);
          } else {
            this._spawnBurst(ev.x, 0.75, ev.z, primary, 11, 3.6, 0.55, 0.2, 5, 2.6, 0.25);
            this._spawnBurst(ev.x, 0.85, ev.z, secondary, 5, 2.4, 0.45, 0.15, 4, 2.2, 0.15);
            this._spawnPulse(ev.x, ev.z, primary, 0.55, 1.0, 0.32);
          }
          break;
        }
        case 'depleted': {
          this._spawnBurst(ev.x, 1.2, ev.z, 0x6defff, 24, 4.5, 0.8, 0.24, 4, 3.4, 0.9);
          this._spawnBurst(ev.x, 1.0, ev.z, 0xffffff, 10, 2.8, 0.55, 0.16, 3, 2.5, 0.5);
          this._spawnPulse(ev.x, ev.z, 0x74f2ff, 1.3, 2.4, 0.55);
          break;
        }
        case 'trained': {
          const col = TEAM_INFO[ev.team]?.primary ?? 0xffffff;
          this._spawnPulse(ev.x, ev.z, col, 0.55, 1.15, 0.42);
          this._spawnBurst(ev.x, 0.35, ev.z, col, 7, 1.8, 0.4, 0.16, 2, 1.8, 0.25);
          break;
        }
        case 'place': {
          this._spawnBurst(ev.x, 0.3, ev.z, 0xd8c49a, 14, 2.3, 0.55, 0.2, 3, 1.5, 1.2);
          break;
        }
        case 'buildComplete': {
          const col = TEAM_INFO[ev.team]?.primary ?? 0xffffff;
          this._spawnPulse(ev.x, ev.z, col, 1.2, 2.8, 0.65);
          this._spawnPulse(ev.x, ev.z, 0xfff0c2, 0.5, 1.8, 0.45);
          this._spawnBurst(ev.x, 1.2, ev.z, 0xffe3a0, 16, 3.2, 0.8, 0.22, 2, 3.2, 1.0);
          break;
        }
        default:
          break;
      }
    }
  }

  _spawnBurst(x, y, z, color, count = 12, speed = 3.5, ttl = 0.6, size = 0.2, gravity = 4, up = 2.5, spread = 0.2) {
    if (!count) return;
    const pos = new Float32Array(count * 3);
    const vel = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      pos[i * 3] = x + (Math.random() - 0.5) * spread;
      pos[i * 3 + 1] = y + Math.random() * 0.4;
      pos[i * 3 + 2] = z + (Math.random() - 0.5) * spread;
      const a = Math.random() * Math.PI * 2;
      const sp = speed * (0.35 + Math.random() * 0.8);
      vel[i * 3] = Math.cos(a) * sp;
      vel[i * 3 + 1] = up * (0.45 + Math.random() * 0.9);
      vel[i * 3 + 2] = Math.sin(a) * sp;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const material = new THREE.PointsMaterial({
      color,
      size,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      sizeAttenuation: true,
    });
    const points = new THREE.Points(geo, material);
    points.frustumCulled = false;
    this.scene.add(points);
    this.bursts.push({ points, pos, vel, life: 0, ttl, gravity, size });
  }

  _spawnPulse(x, z, color, startRadius, expand, ttl) {
    const material = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(U.ring, material);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(x, 0.14, z);
    mesh.scale.setScalar(Math.max(0.2, startRadius));
    this.scene.add(mesh);
    this.pulses.push({ mesh, material, life: 0, ttl, startRadius: Math.max(0.2, startRadius), expand });
  }

  /** Small ground-ring acknowledgement for move / attack / gather orders. */
  ping(x, z, color = 0xbffff2) {
    this._spawnPulse(x, z, color, 0.22, 0.85, 0.42);
    this._spawnPulse(x, z, color, 0.08, 0.42, 0.3);
  }

  _spawnMeleeSpark(ev) {
    const col = ev.team === 'player' ? 0xb9fff0 : 0xffc08c;
    this._spawnBurst(ev.toX, 0.95, ev.toZ, col, 4, 2.0, 0.2, 0.12, 1.5, 1.3, 0.15);
  }

  _spawnProjectile(ev, sim) {
    const isPlayer = ev.team === 'player';
    const color = isPlayer ? 0x67f2ff : 0xff7a3c;
    const core = isPlayer ? 0xc7fbff : 0xffd166;
    const isTower = ev.kind === 'tower';
    let fromY;
    if (ev.fromId && ev.fromId[0] === 'b') fromY = 5.15;
    else fromY = ev.unitType === 'prismcaster' || ev.unitType === 'pyreling' ? 1.6 : 1.25;
    const target = sim ? sim.getEntity(ev.toId) : null;
    let toY = 0.9;
    if (target) toY = target.kind === 'building' ? Math.min(2.6, BUILDING_DEFS[target.type].barHeight * 0.42) : 0.85;
    else if (ev.toId && ev.toId[0] === 'b') toY = 2.3;

    const start = new THREE.Vector3(ev.fromX, fromY, ev.fromZ);
    const end = new THREE.Vector3(ev.toX, toY, ev.toZ);
    const dist = start.distanceTo(end);
    const group = new THREE.Group();
    const size = isTower ? 0.24 : 0.15;
    const orb = new THREE.Mesh(U.sphereLo, new THREE.MeshBasicMaterial({ color: core, toneMapped: false }));
    orb.scale.setScalar(size);
    group.add(orb);
    const halo = new THREE.Sprite(glowSpriteMat(color, 0.75));
    halo.scale.set(isTower ? 1.7 : 1.0, isTower ? 1.7 : 1.0, 1);
    group.add(halo);
    group.position.copy(start);
    this.scene.add(group);
    this.projectiles.push({
      group,
      orb,
      start,
      end,
      color,
      size,
      life: 0,
      ttl: Math.max(0.07, Math.min(0.32, dist / 34)),
      isTower,
    });
  }

  _updateEffects(dt) {
    // Projectiles
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      p.life += dt;
      const t = Math.min(1, p.life / p.ttl);
      // Slight upward arc reads nicely in the isometric-ish view.
      p.group.position.lerpVectors(p.start, p.end, t);
      p.group.position.y += Math.sin(t * Math.PI) * (p.isTower ? 0.45 : 0.18);
      if (t >= 1) {
        this._spawnBurst(p.end.x, p.end.y, p.end.z, p.color, p.isTower ? 7 : 4, p.isTower ? 3.2 : 2.0, 0.24, p.isTower ? 0.22 : 0.13, 1.5, 1.2, 0.12);
        if (p.isTower) this._spawnPulse(p.end.x, p.end.z, p.color, 0.35, 0.9, 0.24);
        this.scene.remove(p.group);
        p.orb.material.dispose();
        this.projectiles.splice(i, 1);
      }
    }
    // Particle bursts
    for (let i = this.bursts.length - 1; i >= 0; i--) {
      const b = this.bursts[i];
      b.life += dt;
      const t = b.life / b.ttl;
      if (t >= 1) {
        this.scene.remove(b.points);
        b.points.geometry.dispose();
        b.points.material.dispose();
        this.bursts.splice(i, 1);
        continue;
      }
      for (let k = 0; k < b.pos.length / 3; k++) {
        b.vel[k * 3 + 1] -= b.gravity * dt;
        b.pos[k * 3] += b.vel[k * 3] * dt;
        b.pos[k * 3 + 1] += b.vel[k * 3 + 1] * dt;
        b.pos[k * 3 + 2] += b.vel[k * 3 + 2] * dt;
        if (b.pos[k * 3 + 1] < 0.06) {
          b.pos[k * 3 + 1] = 0.06;
          b.vel[k * 3 + 1] *= -0.25;
        }
      }
      b.points.geometry.attributes.position.needsUpdate = true;
      b.points.material.opacity = Math.pow(1 - t, 1.3) * 0.95;
    }
    // Expanding ground pulses
    for (let i = this.pulses.length - 1; i >= 0; i--) {
      const p = this.pulses[i];
      p.life += dt;
      const t = p.life / p.ttl;
      if (t >= 1) {
        this.scene.remove(p.mesh);
        p.material.dispose();
        this.pulses.splice(i, 1);
        continue;
      }
      p.mesh.scale.setScalar(p.startRadius + p.expand * t);
      p.material.opacity = Math.pow(1 - t, 1.5) * 0.85;
    }
  }

  // -------------------------------------------------------------------------
  // Per-frame rendering
  // -------------------------------------------------------------------------
  render(dt) {
    this.time += dt;
    this._animateViews(dt);
    this._updateEffects(dt);
    this._updateRingTransforms();
    this.renderer.render(this.scene, this.camera);
  }
}

