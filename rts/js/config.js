// EMBERGLASS — static data for the Verdant Chorus and the Cinderwake.
// Everything in the game is defined here: units, buildings, the map and AI pacing.

export const GAME_TITLE = 'EMBERGLASS';
export const GAME_SUBTITLE = 'Siege of the Sunken Vale';

export const WORLD_SIZE = 60;
export const SIM_DT = 0.05;
export const FIRST_WAVE_TIME = 90;
export const WAVE_INTERVAL = 36;
export const MAX_QUEUE = 5;
export const START_RESOURCES = { player: 250, enemy: 220 };
export const RESOURCE_CARRY = 12;
export const RESOURCE_NODE_AMOUNT = 1100;

export const TEAM_INFO = {
  player: {
    name: 'Verdant Chorus',
    short: 'Chorus',
    primary: 0x4ff5cf,
    secondary: 0xffd36b,
    dark: 0x0e5e60,
    css: '#58f7d2',
    cssSoft: '#b4fff0',
    cssDark: '#0c4c4c',
  },
  enemy: {
    name: 'Cinderwake',
    short: 'Cinderwake',
    primary: 0xff5f4a,
    secondary: 0xffb454,
    dark: 0x541b19,
    css: '#ff6b58',
    cssSoft: '#ffc09a',
    cssDark: '#521a16',
  },
};

export const UNIT_DEFS = {
  // ---- Verdant Chorus -----------------------------------------------------
  gleaner: {
    name: 'Gleaner',
    role: 'worker',
    team: 'player',
    cost: 50,
    buildTime: 5,
    maxHp: 60,
    speed: 5.2,
    radius: 0.42,
    aggro: 4.5,
    attack: { damage: 5, range: 1.15, cooldown: 1.1, kind: 'melee' },
    gatherRate: 8,
    barHeight: 1.75,
    blurb: 'Gathers Lumen from aetherbloom crystals and raises new structures.',
  },
  thornling: {
    name: 'Thornling',
    role: 'melee',
    team: 'player',
    cost: 70,
    buildTime: 8,
    maxHp: 140,
    speed: 4.65,
    radius: 0.5,
    aggro: 8,
    attack: { damage: 16, range: 1.45, cooldown: 1.0, kind: 'melee' },
    barHeight: 1.9,
    blurb: 'Hardy bramble-beast. Closes distance and tears through armor.',
  },
  prismcaster: {
    name: 'Prismcaster',
    role: 'ranged',
    team: 'player',
    cost: 105,
    buildTime: 12,
    maxHp: 80,
    speed: 3.9,
    radius: 0.45,
    aggro: 9.5,
    attack: { damage: 19, range: 7.2, cooldown: 1.35, kind: 'ranged' },
    barHeight: 2.25,
    blurb: 'Fragile ranged adept. Fires searing prism bolts from a safe distance.',
  },

  // ---- Cinderwake ---------------------------------------------------------
  cinderhusk: {
    name: 'Cinderhusk',
    role: 'worker',
    team: 'enemy',
    cost: 50,
    buildTime: 5.5,
    maxHp: 55,
    speed: 5.0,
    radius: 0.42,
    aggro: 4.5,
    attack: { damage: 5, range: 1.15, cooldown: 1.1, kind: 'melee' },
    gatherRate: 8,
    barHeight: 1.75,
    blurb: 'Cinderwake laborer. Harvests Lumen for the enemy war machine.',
  },
  ashfang: {
    name: 'Ashfang',
    role: 'melee',
    team: 'enemy',
    cost: 70,
    buildTime: 8.5,
    maxHp: 128,
    speed: 4.8,
    radius: 0.5,
    aggro: 8,
    attack: { damage: 15, range: 1.45, cooldown: 1.0, kind: 'melee' },
    barHeight: 1.9,
    blurb: 'Ember-jawed hunter. Fast melee raider of the Cinderwake.',
  },
  pyreling: {
    name: 'Pyreling',
    role: 'ranged',
    team: 'enemy',
    cost: 100,
    buildTime: 12,
    maxHp: 75,
    speed: 3.8,
    radius: 0.45,
    aggro: 9.5,
    attack: { damage: 18, range: 6.8, cooldown: 1.4, kind: 'ranged' },
    barHeight: 2.25,
    blurb: 'Cinderwake flame-slinger. Hurls embers from the back line.',
  },
};

export const BUILDING_DEFS = {
  // ---- Verdant Chorus -----------------------------------------------------
  heartwood: {
    name: 'Heartwood',
    team: 'player',
    role: 'hq',
    cost: 0,
    buildTime: 1,
    maxHp: 1600,
    radius: 2.6,
    dropoff: true,
    trains: ['gleaner'],
    barHeight: 6.8,
    blurb: 'Living heart of the Chorus. Drop-off point for Lumen; trains Gleaners.',
  },
  grovehall: {
    name: 'Grovehall',
    team: 'player',
    role: 'barracks',
    cost: 130,
    buildTime: 10,
    maxHp: 720,
    radius: 2.1,
    trains: ['thornling', 'prismcaster'],
    barHeight: 5.2,
    blurb: 'Living barracks. Trains Thornlings and Prismcasters.',
  },
  sunspire: {
    name: 'Sunspire',
    team: 'player',
    role: 'tower',
    cost: 95,
    buildTime: 9,
    maxHp: 460,
    radius: 1.3,
    attack: { damage: 24, range: 11, cooldown: 1.25, kind: 'tower' },
    barHeight: 6.4,
    blurb: 'Lumen battery. Fires long-range bolts at nearby enemies.',
  },

  // ---- Cinderwake ---------------------------------------------------------
  cinder_core: {
    name: 'Cinder Core',
    team: 'enemy',
    role: 'hq',
    cost: 0,
    buildTime: 1,
    maxHp: 1600,
    radius: 2.6,
    dropoff: true,
    trains: ['cinderhusk'],
    barHeight: 6.8,
    blurb: 'Obsidian heart of the Cinderwake. Destroy it to win.',
  },
  war_roost: {
    name: 'War Roost',
    team: 'enemy',
    role: 'barracks',
    cost: 130,
    buildTime: 10,
    maxHp: 720,
    radius: 2.1,
    trains: ['ashfang', 'pyreling'],
    barHeight: 5.2,
    blurb: 'Cinderwake war nest. Hatches Ashfangs and Pyrelings.',
  },
  ember_spire: {
    name: 'Ember Spire',
    team: 'enemy',
    role: 'tower',
    cost: 95,
    buildTime: 9,
    maxHp: 460,
    radius: 1.3,
    attack: { damage: 24, range: 11, cooldown: 1.25, kind: 'tower' },
    barHeight: 6.4,
    blurb: 'Cinderwake flame turret. Burns approaching enemies.',
  },
};

// What the player can order a Gleaner to construct.
export const CONSTRUCTIBLE = ['grovehall', 'sunspire'];

// World-space obstacles. All gameplay entities live on the y = 0 plane.
export const MAP_OBSTACLES = [
  { x: 30, z: 30, r: 4.2, kind: 'spire', seed: 11 },
  { x: 21, z: 19, r: 2.6, kind: 'rock', seed: 3 },
  { x: 39, z: 41, r: 2.6, kind: 'rock', seed: 7 },
  { x: 21, z: 41, r: 2.6, kind: 'rock', seed: 13 },
  { x: 39, z: 19, r: 2.6, kind: 'rock', seed: 17 },
  { x: 30, z: 7.5, r: 2.4, kind: 'pool', seed: 5 },
  { x: 30, z: 52.5, r: 2.4, kind: 'pool', seed: 9 },
  { x: 13, z: 14, r: 1.8, kind: 'rock', seed: 21 },
  { x: 47, z: 46, r: 1.8, kind: 'rock', seed: 23 },
];

export const RESOURCE_NODE_SPOTS = [
  // Verdant Chorus side
  { x: 6.0, z: 25.2 },
  { x: 6.0, z: 34.8 },
  { x: 14.6, z: 38.9 },
  // Cinderwake side
  { x: 54.0, z: 25.2 },
  { x: 54.0, z: 34.8 },
  { x: 45.4, z: 21.1 },
  // Contested middle
  { x: 30.0, z: 19.4 },
  { x: 30.0, z: 40.6 },
  { x: 23.0, z: 30.0 },
  { x: 37.0, z: 30.0 },
];

export const NODE_RADIUS = 1.2;
export const NODE_TYPE = 'aetherbloom';
export const NODE_LABEL = 'Aetherbloom';

// Initial layout. A layout is a plain description; Simulation.reset builds from it.
export const START_LAYOUT = {
  player: {
    buildings: [
      { type: 'heartwood', x: 10, z: 30 },
      { type: 'grovehall', x: 14.2, z: 24.6 },
    ],
    units: [
      { type: 'gleaner', x: 7.6, z: 27.9, node: 0 },
      { type: 'gleaner', x: 7.6, z: 32.1, node: 1 },
      { type: 'gleaner', x: 12.4, z: 33.4, node: 2 },
      { type: 'thornling', x: 13.2, z: 29.2, facing: Math.PI / 2 },
      { type: 'thornling', x: 14.4, z: 31.2, facing: Math.PI / 2 },
    ],
  },
  enemy: {
    buildings: [
      { type: 'cinder_core', x: 50, z: 30 },
      { type: 'war_roost', x: 45.8, z: 35.4 },
    ],
    units: [
      { type: 'cinderhusk', x: 53.2, z: 27.6, node: 3 },
      { type: 'cinderhusk', x: 53.2, z: 32.4, node: 4 },
      { type: 'cinderhusk', x: 47.6, z: 26.8, node: 3 },
      { type: 'ashfang', x: 46.7, z: 30.2, facing: -Math.PI / 2 },
      { type: 'pyreling', x: 47.3, z: 32.5, facing: -Math.PI / 2 },
    ],
  },
};

export const ROLE_LABEL = {
  worker: 'Gatherer',
  melee: 'Melee',
  ranged: 'Ranged',
  hq: 'Stronghold',
  barracks: 'Barracks',
  tower: 'Defense',
};

export const COLORS = {
  groundDark: 0x0c2b30,
  groundMid: 0x164346,
  groundLight: 0x225d55,
  groundPurple: 0x2a3550,
  fog: 0x081a22,
  skyTop: 0x061018,
  skyHorizon: 0x16424a,
  lumen: 0x66ecff,
  lumenDeep: 0x1a8fa8,
  playerGlow: 0x4ff5cf,
  enemyGlow: 0xff5f4a,
};

// Helpers shared by simulation, rendering and UI.
export function dist2D(ax, az, bx, bz) {
  return Math.hypot(ax - bx, az - bz);
}

export function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

// Small deterministic PRNG (mulberry32). Used for visuals and AI jitter.
export function makeRng(seed) {
  let a = seed >>> 0;
  return function rng() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function formatTime(sec) {
  const s = Math.max(0, Math.ceil(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${String(r).padStart(2, '0')}`;
}
