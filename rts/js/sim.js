// Deterministic real-time simulation for EMBERGLASS.
// No DOM, no Three.js, no timers: Simulation.step(seconds) advances everything in fixed ticks.

import {
  WORLD_SIZE,
  SIM_DT,
  UNIT_DEFS,
  BUILDING_DEFS,
  START_LAYOUT,
  START_RESOURCES,
  FIRST_WAVE_TIME,
  WAVE_INTERVAL,
  MAX_QUEUE,
  RESOURCE_CARRY,
  RESOURCE_NODE_AMOUNT,
  NODE_RADIUS,
  NODE_TYPE,
  NODE_LABEL,
  MAP_OBSTACLES,
  RESOURCE_NODE_SPOTS,
  CONSTRUCTIBLE,
  clamp,
  dist2D,
} from './config.js';

const GRID = WORLD_SIZE; // one navigation cell per world unit
const TAU = Math.PI * 2;
const CARRY_EPS = 1e-5;
const BUILD_MARGIN = 1.0;

// ---------------------------------------------------------------------------
// Tiny binary heap used by A*.
// ---------------------------------------------------------------------------
function heapPush(heap, idx, f) {
  heap.push({ idx, f });
  let i = heap.length - 1;
  while (i > 0) {
    const p = (i - 1) >> 1;
    if (heap[p].f <= heap[i].f) break;
    const t = heap[p];
    heap[p] = heap[i];
    heap[i] = t;
    i = p;
  }
}

function heapPop(heap) {
  const top = heap[0];
  const last = heap.pop();
  if (heap.length && last) {
    heap[0] = last;
    let i = 0;
    for (;;) {
      const l = i * 2 + 1;
      const r = l + 1;
      let m = i;
      if (l < heap.length && heap[l].f < heap[m].f) m = l;
      if (r < heap.length && heap[r].f < heap[m].f) m = r;
      if (m === i) break;
      const t = heap[m];
      heap[m] = heap[i];
      heap[i] = t;
      i = m;
    }
  }
  return top;
}

export class Simulation {
  constructor() {
    this.gridSize = GRID;
    this.state = {
      resources: START_RESOURCES.player,
      enemyResources: START_RESOURCES.enemy,
      status: 'menu',
      gameStatus: 'menu',
      time: 0,
      wave: 0,
      nextWaveTime: FIRST_WAVE_TIME,
      waveIn: FIRST_WAVE_TIME,
      firstWaveTime: FIRST_WAVE_TIME,
      waveInterval: WAVE_INTERVAL,
      events: [],
      stats: { unitsTrained: { player: 0, enemy: 0 }, unitsLost: { player: 0, enemy: 0 }, buildingsRazed: 0 },
    };
    this.units = [];
    this.buildings = [];
    this.resourceNodes = [];
    this.entities = new Map();
    this._nodesById = new Map();
    this._blocked = new Uint8Array(GRID * GRID);
    this._baseBlocked = new Uint8Array(GRID * GRID);
    this._buildBaseNav();
    this._nextId = 1;
    this._nextNum = 1;
    this._aiTimer = 0;
    this._aiUnitCounter = 0;
    this._acc = 0;
    this.reset();
  }

  // -------------------------------------------------------------------------
  // Lifecycle
  // -------------------------------------------------------------------------
  reset(initialStatus = 'menu') {
    const s = this.state;
    this.units.length = 0;
    this.buildings.length = 0;
    this.resourceNodes.length = 0;
    this.entities.clear();
    this._nodesById.clear();
    this._nextId = 1;
    this._nextNum = 1;
    this._acc = 0;
    this._aiTimer = 0;
    this._aiUnitCounter = 0;

    s.resources = START_RESOURCES.player;
    s.enemyResources = START_RESOURCES.enemy;
    s.status = initialStatus;
    s.gameStatus = initialStatus;
    s.time = 0;
    s.wave = 0;
    s.nextWaveTime = FIRST_WAVE_TIME;
    s.waveIn = FIRST_WAVE_TIME;
    s.events.length = 0;
    s.stats = { unitsTrained: { player: 0, enemy: 0 }, unitsLost: { player: 0, enemy: 0 }, buildingsRazed: 0 };

    RESOURCE_NODE_SPOTS.forEach((spot, i) => {
      const node = {
        id: 'n' + (i + 1),
        kind: 'node',
        type: NODE_TYPE,
        label: NODE_LABEL,
        position: { x: spot.x, z: spot.z },
        radius: NODE_RADIUS,
        amount: RESOURCE_NODE_AMOUNT,
        maxAmount: RESOURCE_NODE_AMOUNT,
        seed: i + 1,
      };
      this.resourceNodes.push(node);
      this._nodesById.set(node.id, node);
    });

    for (const b of START_LAYOUT.player.buildings) this._createBuilding(b.type, 'player', b.x, b.z, { complete: true });
    for (const b of START_LAYOUT.enemy.buildings) this._createBuilding(b.type, 'enemy', b.x, b.z, { complete: true });
    this._rebuildNav();

    for (const spec of START_LAYOUT.player.units) {
      const u = this._createUnit(spec.type, 'player', spec.x, spec.z, { facing: spec.facing });
      if (spec.node !== undefined) {
        const node = this.resourceNodes[spec.node];
        if (node) this._orderGather(u, node);
      }
    }
    for (const spec of START_LAYOUT.enemy.units) {
      const u = this._createUnit(spec.type, 'enemy', spec.x, spec.z, { facing: spec.facing });
      if (spec.node !== undefined) {
        const node = this.resourceNodes[spec.node];
        if (node) this._orderGather(u, node);
      }
    }
  }

  /** Begin the match from the start screen (or replay after game over). */
  start() {
    if (this.state.status === 'menu') {
      this._setStatus('playing');
      return true;
    }
    if (this.state.status === 'victory' || this.state.status === 'defeat') {
      this.reset('playing');
      return true;
    }
    return false;
  }

  /** Reset everything and begin playing immediately. */
  restart() {
    this.reset('playing');
    return true;
  }

  _setStatus(status) {
    this.state.status = status;
    this.state.gameStatus = status;
  }

  // -------------------------------------------------------------------------
  // Public-ish API exposed on window.game
  // -------------------------------------------------------------------------

  /** Deterministically advance the simulation by `seconds` without rendering. */
  step(seconds) {
    if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds <= 0) return;
    if (this.state.status !== 'playing') return;
    this._acc += seconds;
    let ticks = Math.floor(this._acc / SIM_DT + 1e-7);
    if (ticks <= 0) return;
    this._acc = Math.max(0, this._acc - ticks * SIM_DT);
    for (let i = 0; i < ticks; i++) {
      if (this.state.status !== 'playing') break;
      this._tick(SIM_DT);
    }
  }

  drainEvents() {
    if (!this.state.events.length) return [];
    const out = this.state.events.slice();
    this.state.events.length = 0;
    return out;
  }

  pushEvent(ev) {
    const events = this.state.events;
    events.push(ev);
    if (events.length > 360) events.splice(0, events.length - 360);
  }

  getEntity(id) {
    return this.entities.get(id) || null;
  }

  /**
   * Queue a unit in a completed building. Cost is paid immediately.
   * Returns { ok, reason?, unitType? }.
   */
  queueTrain(buildingId, unitType) {
    const b = this.getEntity(buildingId);
    if (!b || b.kind !== 'building' || b.dead) return { ok: false, reason: 'Structure not found' };
    const def = BUILDING_DEFS[b.type];
    const unitDef = UNIT_DEFS[unitType];
    if (!unitDef) return { ok: false, reason: 'Unknown unit' };
    if (!def.trains || !def.trains.includes(unitType)) return { ok: false, reason: `${def.name} cannot train that` };
    if (!b.done) return { ok: false, reason: 'Structure is still under construction' };
    if (b.queue.length >= MAX_QUEUE) return { ok: false, reason: 'Training queue is full' };
    if (!this._canAfford(b.team, unitDef.cost)) return { ok: false, reason: 'Not enough Lumen' };
    this._spend(b.team, unitDef.cost);
    b.queue.push({ unitType, remaining: unitDef.buildTime, total: unitDef.buildTime });
    this.pushEvent({ type: 'queued', team: b.team, unitType, buildingId: b.id });
    return { ok: true, unitType, cost: unitDef.cost };
  }

  /** True if the structure could be placed at x,z right now, ignoring cost. */
  canPlaceBuilding(type, team, x, z) {
    const def = BUILDING_DEFS[type];
    if (!def || !this._constructibleFor(team).includes(type)) return { ok: false, reason: 'Cannot build that' };
    return this._validatePlacement(def, team, x, z);
  }

  /**
   * Place a construction site and send the nearest available worker to build it.
   * Returns { ok, buildingId?, reason? }.
   */
  placeBuilding(type, x, z, workerId = null, team = 'player') {
    const def = BUILDING_DEFS[type];
    if (!def || !this._constructibleFor(team).includes(type)) return { ok: false, reason: 'Cannot build that' };
    if (!this._canAfford(team, def.cost)) return { ok: false, reason: 'Not enough Lumen' };
    const check = this._validatePlacement(def, team, x, z);
    if (!check.ok) return check;

    let worker = null;
    if (workerId) {
      const w = this.getEntity(workerId);
      if (w && w.kind === 'unit' && !w.dead && w.team === team && UNIT_DEFS[w.type].role === 'worker') worker = w;
    }
    if (!worker) {
      let best = Infinity;
      for (const u of this.units) {
        if (u.dead || u.team !== team || UNIT_DEFS[u.type].role !== 'worker') continue;
        const d = dist2D(u.position.x, u.position.z, x, z);
        if (d < best) {
          best = d;
          worker = u;
        }
      }
    }
    if (!worker) return { ok: false, reason: 'No worker available' };

    this._spend(team, def.cost);
    const b = this._createBuilding(type, team, x, z, { complete: false });
    this._rebuildNav();
    this._orderBuild(worker, b);
    this.pushEvent({ type: 'place', team, buildingId: b.id, buildingType: type, workerId: worker.id, x: b.position.x, z: b.position.z });
    return { ok: true, buildingId: b.id, workerId: worker.id };
  }

  /**
   * Issue an order to a set of unit ids.
   * order: 'move' | 'attackMove' | 'attack' | 'gather' | 'stop'
   * payload: move/attackMove -> {x,z}; attack/gather -> target entity id
   */
  commandUnits(ids, order, payload = {}) {
    const units = (ids || [])
      .map((id) => this.getEntity(id))
      .filter((u) => u && u.kind === 'unit' && !u.dead && u.team === 'player');
    if (!units.length) return { ok: false, reason: 'No units selected' };
    const workers = units.filter((u) => UNIT_DEFS[u.type].role === 'worker');
    const soldiers = units.filter((u) => UNIT_DEFS[u.type].role !== 'worker');

    if (order === 'move') {
      if (typeof payload.x !== 'number' || typeof payload.z !== 'number') return { ok: false, reason: 'Bad destination' };
      this._formationMove(units, payload.x, payload.z, 'move');
      return { ok: true, count: units.length };
    }
    if (order === 'attackMove') {
      if (typeof payload.x !== 'number' || typeof payload.z !== 'number') return { ok: false, reason: 'Bad destination' };
      this._formationMove(units, payload.x, payload.z, 'attackMove');
      return { ok: true, count: units.length };
    }
    if (order === 'stop') {
      for (const u of units) this._orderIdle(u, true);
      return { ok: true, count: units.length };
    }
    if (order === 'attack') {
      const target = this.getEntity(payload);
      if (!target || target.dead || target.team === 'player') return { ok: false, reason: 'Invalid target' };
      for (const u of units) this._orderAttack(u, target);
      return { ok: true, count: units.length };
    }
    if (order === 'gather') {
      const node = this._nodesById.get(payload);
      if (!node) return { ok: false, reason: 'No such resource node' };
      for (const w of workers) this._orderGather(w, node);
      // Soldiers escort workers by moving to the node.
      if (soldiers.length) this._formationMove(soldiers, node.position.x, node.position.z, 'move', false);
      if (!workers.length) return { ok: true, count: soldiers.length, note: 'No workers selected' };
      return { ok: true, count: units.length };
    }
    return { ok: false, reason: 'Unknown order' };
  }

  // -------------------------------------------------------------------------
  // Construction / training helpers
  // -------------------------------------------------------------------------
  _constructibleFor(team) {
    return team === 'enemy' ? ['war_roost', 'ember_spire'] : CONSTRUCTIBLE;
  }

  _canAfford(team, cost) {
    return (team === 'player' ? this.state.resources : this.state.enemyResources) >= cost;
  }

  _spend(team, cost) {
    if (team === 'player') this.state.resources = Math.max(0, this.state.resources - cost);
    else this.state.enemyResources = Math.max(0, this.state.enemyResources - cost);
  }

  _addResources(team, amount) {
    if (team === 'player') this.state.resources += amount;
    else this.state.enemyResources += amount;
  }

  _validatePlacement(def, team, x, z) {
    const r = def.radius;
    if (x < r + BUILD_MARGIN || x > WORLD_SIZE - r - BUILD_MARGIN || z < r + BUILD_MARGIN || z > WORLD_SIZE - r - BUILD_MARGIN) {
      return { ok: false, reason: 'Outside the vale' };
    }
    for (const o of MAP_OBSTACLES) {
      if (dist2D(x, z, o.x, o.z) < o.r + r + 0.65) return { ok: false, reason: 'Blocked by terrain' };
    }
    for (const n of this.resourceNodes) {
      if (dist2D(x, z, n.position.x, n.position.z) < n.radius + r + 0.8) return { ok: false, reason: 'Too close to an aetherbloom' };
    }
    for (const b of this.buildings) {
      if (b.dead) continue;
      const d = dist2D(x, z, b.position.x, b.position.z);
      if (d < b.radius + r + 0.85) return { ok: false, reason: 'Too close to another structure' };
      if (b.team !== team && d < b.radius + r + 9) return { ok: false, reason: 'Too close to the enemy' };
    }
    for (const u of this.units) {
      if (u.dead) continue;
      if (dist2D(x, z, u.position.x, u.position.z) < r + u.radius + 0.3) return { ok: false, reason: 'A unit is in the way' };
    }
    const anchor = this.buildings.find((b) => !b.dead && b.team === team && b.done);
    if (!anchor) return { ok: false, reason: 'No standing structure to build from' };
    let nearest = Infinity;
    for (const b of this.buildings) {
      if (b.dead || b.team !== team) continue;
      nearest = Math.min(nearest, dist2D(x, z, b.position.x, b.position.z));
    }
    if (nearest > 26) return { ok: false, reason: 'Too far from your structures' };
    return { ok: true };
  }

  _createUnit(type, team, x, z, opts = {}) {
    const def = UNIT_DEFS[type];
    if (!def) throw new Error('Unknown unit type ' + type);
    const u = {
      id: 'u' + this._nextId++,
      n: this._nextNum++,
      kind: 'unit',
      type,
      team,
      hp: def.maxHp,
      maxHp: def.maxHp,
      position: { x, z },
      order: 'idle',
      orderDetail: null,
      facing: opts.facing !== undefined ? opts.facing : team === 'player' ? Math.PI / 2 : -Math.PI / 2,
      radius: def.radius,
      speed: def.speed,
      carry: 0,
      carryCap: RESOURCE_CARRY,
      attackCooldown: 0,
      targetId: null,
      dest: null,
      path: [],
      gatherNodeId: null,
      gatherReturning: false,
      buildTargetId: null,
      workSpot: null,
      autoTarget: false,
      anchor: null,
      _stuckTimer: 0,
      _stuckProgress: 0,
      _repaths: 0,
      _chaseTimer: 0,
      _wasEngaging: false,
      _scanTimer: (u0Hash(this._nextNum)) * 0.2,
      _gatherRetry: false,
      _autoGatherAfterBuild: false,
      _moved: 0,
    };
    this.units.push(u);
    this.entities.set(u.id, u);
    return u;
  }

  _createBuilding(type, team, x, z, opts = {}) {
    const def = BUILDING_DEFS[type];
    if (!def) throw new Error('Unknown building type ' + type);
    const complete = opts.complete !== false;
    const b = {
      id: 'b' + this._nextId++,
      n: this._nextNum++,
      kind: 'building',
      type,
      team,
      hp: complete ? def.maxHp : Math.round(def.maxHp * 0.15),
      maxHp: def.maxHp,
      position: { x, z },
      radius: def.radius,
      done: complete,
      buildProgress: complete ? 1 : 0,
      buildElapsed: complete ? def.buildTime : 0,
      buildTime: def.buildTime,
      queue: [],
      attackCooldown: 0.35,
      facing: team === 'player' ? Math.PI / 2 : -Math.PI / 2,
    };
    this.buildings.push(b);
    this.entities.set(b.id, b);
    return b;
  }

  _spawnTrainedUnit(building, unitType) {
    const def = UNIT_DEFS[unitType];
    const pref = building.team === 'player' ? 0 : Math.PI;
    const offsets = [0, 0.55, -0.55, 1.1, -1.1, 1.7, -1.7, 2.4, -2.4, Math.PI];
    let spot = null;
    for (const off of offsets) {
      for (const ring of [def.radius + 0.65, def.radius + 1.15]) {
        const a = pref + off;
        const x = building.position.x + Math.cos(a) * (building.radius + ring);
        const z = building.position.z + Math.sin(a) * (building.radius + ring);
        if (x > 1 && x < WORLD_SIZE - 1 && z > 1 && z < WORLD_SIZE - 1 && this._walkableWorld(x, z)) {
          spot = { x, z };
          break;
        }
      }
      if (spot) break;
    }
    if (!spot) spot = { x: building.position.x, z: building.position.z + building.radius + 1.3 };
    const u = this._createUnit(unitType, building.team, spot.x, spot.z, {});
    this.state.stats.unitsTrained[building.team]++;
    if (def.role === 'worker') {
      const node = this._nearestNode(u.position.x, u.position.z, 30);
      if (node) this._orderGather(u, node);
    }
    this.pushEvent({
      type: 'trained',
      team: building.team,
      unitId: u.id,
      unitType,
      buildingId: building.id,
      x: spot.x,
      z: spot.z,
    });
    return u;
  }

  // -------------------------------------------------------------------------
  // Navigation grid and A*
  // -------------------------------------------------------------------------
  _buildBaseNav() {
    const nav = this._baseBlocked;
    nav.fill(0);
    for (let z = 0; z < GRID; z++) {
      for (let x = 0; x < GRID; x++) {
        if (x === 0 || z === 0 || x === GRID - 1 || z === GRID - 1) nav[x + z * GRID] = 1;
      }
    }
    for (const o of MAP_OBSTACLES) this._markCircle(nav, o.x, o.z, o.r + 0.45);
  }

  _markCircle(grid, x, z, radius) {
    const minX = Math.max(0, Math.floor(x - radius));
    const maxX = Math.min(GRID - 1, Math.ceil(x + radius));
    const minZ = Math.max(0, Math.floor(z - radius));
    const maxZ = Math.min(GRID - 1, Math.ceil(z + radius));
    const r2 = radius * radius;
    for (let iz = minZ; iz <= maxZ; iz++) {
      for (let ix = minX; ix <= maxX; ix++) {
        const dx = ix + 0.5 - x;
        const dz = iz + 0.5 - z;
        if (dx * dx + dz * dz <= r2) grid[ix + iz * GRID] = 1;
      }
    }
  }

  _rebuildNav() {
    const nav = this._blocked;
    nav.set(this._baseBlocked);
    for (const n of this.resourceNodes) {
      if (n.amount > 0) this._markCircle(nav, n.position.x, n.position.z, n.radius + 0.55);
    }
    for (const b of this.buildings) {
      if (!b.dead) this._markCircle(nav, b.position.x, b.position.z, b.radius + 0.55);
    }
  }

  _walkableCell(ix, iz) {
    return ix >= 1 && iz >= 1 && ix < GRID - 1 && iz < GRID - 1 && !this._blocked[ix + iz * GRID];
  }

  _walkableWorld(x, z) {
    if (x < 0.5 || z < 0.5 || x > WORLD_SIZE - 0.5 || z > WORLD_SIZE - 0.5) return false;
    return !this._blocked[Math.floor(x) + Math.floor(z) * GRID];
  }

  _nearestWalkableCell(ix, iz, maxRadius = 9) {
    if (this._walkableCell(ix, iz)) return { ix, iz };
    let best = null;
    let bestD = Infinity;
    for (let r = 1; r <= maxRadius; r++) {
      for (let dz = -r; dz <= r; dz++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
          const nx = ix + dx;
          const nz = iz + dz;
          if (!this._walkableCell(nx, nz)) continue;
          const d = (nx + 0.5 - (ix + 0.5)) ** 2 + (nz + 0.5 - (iz + 0.5)) ** 2;
          if (d < bestD) {
            bestD = d;
            best = { ix: nx, iz: nz };
          }
        }
      }
      if (best) return best; // nearest ring is good enough
    }
    return null;
  }

  _lineClear(ax, az, bx, bz) {
    const dist = Math.hypot(bx - ax, bz - az);
    const steps = Math.max(1, Math.ceil(dist / 0.25));
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const x = ax + (bx - ax) * t;
      const z = az + (bz - az) * t;
      if (x < 0.6 || z < 0.6 || x > WORLD_SIZE - 0.6 || z > WORLD_SIZE - 0.6) return false;
      if (this._blocked[Math.floor(x) + Math.floor(z) * GRID]) return false;
    }
    return true;
  }

  /**
   * A* over the 60x60 navigation grid. Returns an array of {x,z} waypoints
   * ending at (or as close as possible to) the target. Empty if unreachable.
   */
  findPath(sx, sz, tx, tz) {
    sx = clamp(sx, 0.6, WORLD_SIZE - 0.6);
    sz = clamp(sz, 0.6, WORLD_SIZE - 0.6);
    tx = clamp(tx, 0.6, WORLD_SIZE - 0.6);
    tz = clamp(tz, 0.6, WORLD_SIZE - 0.6);

    let six = Math.floor(sx);
    let siz = Math.floor(sz);
    let gix = Math.floor(tx);
    let giz = Math.floor(tz);

    const startCell = this._nearestWalkableCell(six, siz, 6);
    const goalCell = this._nearestWalkableCell(gix, giz, 10);
    if (!startCell || !goalCell) return [];

    const start = startCell.ix + startCell.iz * GRID;
    const goal = goalCell.ix + goalCell.iz * GRID;
    if (start === goal) {
      // Same cell: walk straight to the exact destination if it is open.
      if (this._walkableWorld(tx, tz)) return [{ x: tx, z: tz }];
      return [{ x: goalCell.ix + 0.5, z: goalCell.iz + 0.5 }];
    }

    const gScore = new Float32Array(GRID * GRID);
    gScore.fill(Infinity);
    const came = new Int32Array(GRID * GRID);
    came.fill(-1);
    const closed = new Uint8Array(GRID * GRID);
    const heap = [];
    gScore[start] = 0;
    const h0 = this._octile(startCell.ix, startCell.iz, goalCell.ix, goalCell.iz);
    heapPush(heap, start, h0);

    let found = false;
    while (heap.length) {
      const cur = heapPop(heap).idx;
      if (closed[cur]) continue;
      closed[cur] = 1;
      if (cur === goal) {
        found = true;
        break;
      }
      const cx = cur % GRID;
      const cz = (cur / GRID) | 0;
      const cg = gScore[cur];
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dz === 0) continue;
          const nx = cx + dx;
          const nz = cz + dz;
          if (!this._walkableCell(nx, nz)) continue;
          if (dx !== 0 && dz !== 0) {
            // No cutting corners around blocked cells.
            if (!this._walkableCell(cx + dx, cz) || !this._walkableCell(cx, cz + dz)) continue;
          }
          const ni = nx + nz * GRID;
          if (closed[ni]) continue;
          const ng = cg + (dx !== 0 && dz !== 0 ? 1.41421356 : 1);
          if (ng < gScore[ni] - 1e-9) {
            gScore[ni] = ng;
            came[ni] = cur;
            heapPush(heap, ni, ng + this._octile(nx, nz, goalCell.ix, goalCell.iz));
          }
        }
      }
    }
    if (!found) return [];

    const raw = [];
    let cur = goal;
    while (cur !== -1) {
      const cx = cur % GRID;
      const cz = (cur / GRID) | 0;
      raw.push({ x: cx + 0.5, z: cz + 0.5 });
      if (cur === start) break;
      cur = came[cur];
    }
    raw.reverse();
    if (raw.length && raw[0].x === startCell.ix + 0.5 && raw[0].z === startCell.iz + 0.5) raw.shift();
    if (!raw.length) return [{ x: goalCell.ix + 0.5, z: goalCell.iz + 0.5 }];

    // String-pull the grid path so units walk in natural straight lines while
    // still staying inside the inflated free space.
    const out = [];
    let ax = sx;
    let az = sz;
    let i = 0;
    while (i < raw.length) {
      let j = raw.length - 1;
      while (j > i && !this._lineClear(ax, az, raw[j].x, raw[j].z)) j--;
      out.push(raw[j]);
      ax = raw[j].x;
      az = raw[j].z;
      i = j + 1;
    }
    return out;
  }

  _octile(ax, az, bx, bz) {
    const dx = Math.abs(ax - bx);
    const dz = Math.abs(az - bz);
    return Math.max(dx, dz) + 0.41421356 * Math.min(dx, dz);
  }

  // -------------------------------------------------------------------------
  // Order factories
  // -------------------------------------------------------------------------
  _clearOrder(unit) {
    unit.targetId = null;
    unit.dest = null;
    unit.path = [];
    unit.autoTarget = false;
    unit.anchor = null;
    unit.gatherReturning = false;
    unit.buildTargetId = null;
    unit.workSpot = null;
    unit._stuckTimer = 0;
    unit._stuckProgress = 0;
    unit._repaths = 0;
    unit._chaseTimer = 0;
    unit._gatherRetry = false;
    unit._wasEngaging = false;
    unit.orderDetail = null;
  }

  _orderIdle(unit, clearCarryIntent = false) {
    this._clearOrder(unit);
    if (clearCarryIntent) unit.gatherReturning = false;
    unit.order = 'idle';
  }

  _startPath(unit, x, z) {
    unit.path = this.findPath(unit.position.x, unit.position.z, x, z);
    unit._stuckTimer = 0;
    unit._stuckProgress = 0;
    unit._repaths = 0;
  }

  _orderMove(unit, x, z, order = 'move') {
    this._clearOrder(unit);
    unit.order = order;
    unit.dest = { x: clamp(x, 0.8, WORLD_SIZE - 0.8), z: clamp(z, 0.8, WORLD_SIZE - 0.8) };
    this._startPath(unit, unit.dest.x, unit.dest.z);
  }

  _formationMove(units, x, z, order = 'move', useFormation = true) {
    const n = units.length;
    let slots = [];
    if (n === 1 || !useFormation) {
      slots = [{ x, z }];
    } else {
      const cols = Math.ceil(Math.sqrt(n));
      const rows = Math.ceil(n / cols);
      const spacing = 1.2;
      for (let i = 0; i < n; i++) {
        const col = i % cols;
        const row = Math.floor(i / cols);
        slots.push({
          x: x + (col - (cols - 1) / 2) * spacing,
          z: z + (row - (rows - 1) / 2) * spacing,
        });
      }
    }
    units.forEach((u, i) => {
      const slot = slots[i % slots.length];
      this._orderMove(u, slot.x, slot.z, order);
    });
  }

  _orderAttack(unit, target) {
    if (!target || target.dead) return;
    this._clearOrder(unit);
    unit.order = 'attack';
    unit.targetId = target.id;
    unit.autoTarget = false;
    unit._chaseTimer = 0;
  }

  _orderGather(unit, node) {
    if (!node || node.amount <= 0) return;
    this._clearOrder(unit);
    unit.order = 'gather';
    unit.gatherNodeId = node.id;
    unit.buildTargetId = null;
    unit._autoGatherAfterBuild = false;
    if (unit.carry >= RESOURCE_CARRY - CARRY_EPS) {
      this._startReturn(unit, true);
      return;
    }
    unit.workSpot = this._gatherSpot(unit, node);
    this._startPath(unit, unit.workSpot.x, unit.workSpot.z);
  }

  _orderBuild(unit, building) {
    this._clearOrder(unit);
    const wasWorker = UNIT_DEFS[unit.type].role === 'worker';
    unit.order = 'build';
    unit.buildTargetId = building.id;
    unit.workSpot = this._ringSpot(building, unit, building.radius + 1.05, 1.7);
    unit._autoGatherAfterBuild = wasWorker;
    this._startPath(unit, unit.workSpot.x, unit.workSpot.z);
  }

  _orderAttackMove(unit, x, z) {
    this._orderMove(unit, x, z, 'attackMove');
    unit.autoTarget = false;
  }

  _startReturn(unit, toGather) {
    const hq = this._nearestDropoff(unit);
    if (!hq) {
      this._orderIdle(unit);
      return;
    }
    this._clearOrder(unit);
    unit.order = 'return';
    unit.gatherReturning = !!toGather;
    unit.workSpot = this._ringSpot(hq, unit, hq.radius + 1.02, 2.15);
    unit._dropoffId = hq.id;
    this._startPath(unit, unit.workSpot.x, unit.workSpot.z);
  }

  _ringSpot(building, unit, ring, spin) {
    const angle = (unit.n * 2.399963 + spin) % TAU;
    const radius = Math.max(building.radius + ring, 0.5);
    return {
      x: clamp(building.position.x + Math.cos(angle) * radius, 0.8, WORLD_SIZE - 0.8),
      z: clamp(building.position.z + Math.sin(angle) * radius, 0.8, WORLD_SIZE - 0.8),
    };
  }

  _gatherSpot(unit, node) {
    const angle = ((unit.n * 2.399963) % TAU);
    return {
      x: clamp(node.position.x + Math.cos(angle) * (node.radius + 1.06), 0.8, WORLD_SIZE - 0.8),
      z: clamp(node.position.z + Math.sin(angle) * (node.radius + 1.06), 0.8, WORLD_SIZE - 0.8),
    };
  }

  _nearestDropoff(unit) {
    let best = null;
    let bestD = Infinity;
    for (const b of this.buildings) {
      if (b.dead || b.team !== unit.team || !b.done) continue;
      if (!BUILDING_DEFS[b.type].dropoff) continue;
      const d = dist2D(unit.position.x, unit.position.z, b.position.x, b.position.z);
      if (d < bestD) {
        bestD = d;
        best = b;
      }
    }
    return best;
  }

  _nearestNode(x, z, maxDist = Infinity) {
    let best = null;
    let bestD = maxDist;
    for (const n of this.resourceNodes) {
      if (n.amount <= 0) continue;
      const d = dist2D(x, z, n.position.x, n.position.z);
      if (d < bestD) {
        bestD = d;
        best = n;
      }
    }
    return best;
  }

  // -------------------------------------------------------------------------
  // Fixed-tick update
  // -------------------------------------------------------------------------
  _tick(dt) {
    this.state.time += dt;
    this._updateAI(dt);

    const unitSnapshot = this.units.slice();
    for (const u of unitSnapshot) {
      if (this.state.status !== 'playing') break;
      if (u.dead) continue;
      this._updateUnit(u, dt);
    }

    if (this.state.status === 'playing') {
      const buildingSnapshot = this.buildings.slice();
      for (const b of buildingSnapshot) {
        if (this.state.status !== 'playing') break;
        if (b.dead) continue;
        this._updateBuilding(b, dt);
      }
    }

    if (this.state.status === 'playing') this._separateUnits();
    this.state.waveIn = Math.max(0, this.state.nextWaveTime - this.state.time);
  }

  _updateUnit(unit, dt) {
    if (unit.attackCooldown > 0) {
      unit.attackCooldown -= dt;
      if (unit.attackCooldown < 0) unit.attackCooldown = 0;
    }
    switch (unit.order) {
      case 'idle':
        this._tickIdle(unit, dt);
        break;
      case 'move':
        this._tickMove(unit, dt);
        break;
      case 'gather':
        this._tickGather(unit, dt);
        break;
      case 'return':
        this._tickReturn(unit, dt);
        break;
      case 'build':
        this._tickBuild(unit, dt);
        break;
      case 'attack':
        this._tickAttack(unit, dt);
        break;
      case 'attackMove':
        this._tickAttackMove(unit, dt);
        break;
      default:
        this._orderIdle(unit);
    }
  }

  _tickIdle(unit, dt) {
    const def = UNIT_DEFS[unit.type];
    unit._scanTimer -= dt;
    if (unit._scanTimer > 0) return;
    unit._scanTimer = 0.22 + ((unit.n * 7) % 5) * 0.025;
    const target = this._findEnemyNear(unit, def.aggro, true);
    if (target) {
      unit.order = 'attack';
      unit.targetId = target.id;
      unit.autoTarget = true;
      unit.anchor = { x: unit.position.x, z: unit.position.z };
      unit.path = [];
      unit._chaseTimer = 0;
      unit._stuckTimer = 0;
      unit._stuckProgress = 0;
    }
  }

  _tickMove(unit, dt) {
    if (!unit.dest) {
      this._orderIdle(unit);
      return;
    }
    if (!unit.path.length) {
      this._startPath(unit, unit.dest.x, unit.dest.z);
      if (!unit.path.length) {
        this._orderIdle(unit);
        return;
      }
    }
    this._advance(unit, dt, unit.speed);
    if (!unit.path.length) {
      unit.order = 'idle';
      unit.dest = null;
      unit._stuckTimer = 0;
      return;
    }
    this._checkStuck(unit, dt, unit.dest.x, unit.dest.z);
  }

  _tickGather(unit, dt) {
    const def = UNIT_DEFS[unit.type];
    if (def.role !== 'worker') {
      this._orderIdle(unit);
      return;
    }
    let node = this._nodesById.get(unit.gatherNodeId);
    if (!node || node.amount <= 0) {
      node = this._nearestNode(unit.position.x, unit.position.z, 40);
      if (!node) {
        this._orderIdle(unit);
        return;
      }
      unit.gatherNodeId = node.id;
      unit._gatherRetry = false;
      unit.workSpot = this._gatherSpot(unit, node);
      this._startPath(unit, unit.workSpot.x, unit.workSpot.z);
    }

    if (unit.carry >= RESOURCE_CARRY - CARRY_EPS) {
      this._startReturn(unit, true);
      return;
    }

    const d = dist2D(unit.position.x, unit.position.z, node.position.x, node.position.z);
    const reach = node.radius + 1.75;
    if (d > reach) {
      // Walk to the assigned ring spot around the crystal.
      if (!unit.path.length) {
        if (!unit._gatherRetry) {
          // The planned ring spot was blocked or we were nudged away. Try the
          // closest free spot on the ring in the direction we are standing.
          unit._gatherRetry = true;
          const angle = Math.atan2(unit.position.z - node.position.z, unit.position.x - node.position.x);
          unit.workSpot = {
            x: clamp(node.position.x + Math.cos(angle) * (node.radius + 1.05), 0.8, WORLD_SIZE - 0.8),
            z: clamp(node.position.z + Math.sin(angle) * (node.radius + 1.05), 0.8, WORLD_SIZE - 0.8),
          };
          this._startPath(unit, unit.workSpot.x, unit.workSpot.z);
        } else {
          // Last resort: drift directly toward the crystal through open cells.
          const dx = node.position.x - unit.position.x;
          const dz = node.position.z - unit.position.z;
          const dd = Math.hypot(dx, dz) || 1;
          const stepLen = Math.min(2.8 * dt, Math.max(0, d - reach * 0.82));
          const nx = unit.position.x + (dx / dd) * stepLen;
          const nz = unit.position.z + (dz / dd) * stepLen;
          if (this._walkableWorld(nx, nz)) {
            unit.position.x = nx;
            unit.position.z = nz;
          }
          return;
        }
      }
      if (!unit.path.length) return;
      this._advance(unit, dt, unit.speed);
      if (unit.path.length) this._checkStuck(unit, dt, unit.workSpot.x, unit.workSpot.z);
      return;
    }

    // Within gathering reach: sip Lumen straight from the crystal.
    unit.path = [];
    unit._gatherRetry = false;
    unit.facing = Math.atan2(node.position.x - unit.position.x, node.position.z - unit.position.z);
    const take = Math.min(def.gatherRate * dt, RESOURCE_CARRY - unit.carry, node.amount);
    unit.carry += take;
    node.amount -= take;
    if (node.amount <= 1e-6) {
      this._depleteNode(node);
      if (unit.carry >= RESOURCE_CARRY - CARRY_EPS) this._startReturn(unit, true);
      else if (!unit.gatherNodeId) {
        const next = this._nearestNode(unit.position.x, unit.position.z, 45);
        if (next) this._orderGather(unit, next);
        else this._orderIdle(unit);
      }
      return;
    }
    if (unit.carry >= RESOURCE_CARRY - CARRY_EPS) this._startReturn(unit, true);
  }

  _tickReturn(unit, dt) {
    let hq = this._dropoffId ? this.getEntity(this._dropoffId) : null;
    if (!hq || hq.dead || !hq.done || hq.team !== unit.team) {
      hq = this._nearestDropoff(unit);
      if (!hq) {
        unit.carry = 0;
        this._orderIdle(unit);
        return;
      }
      unit._dropoffId = hq.id;
      unit.workSpot = this._ringSpot(hq, unit, hq.radius + 1.02, 2.15);
      this._startPath(unit, unit.workSpot.x, unit.workSpot.z);
    }

    const d = dist2D(unit.position.x, unit.position.z, hq.position.x, hq.position.z);
    if (d <= hq.radius + 2.05) {
      this._depositCarry(unit);
      return;
    }
    if (!unit.path.length) {
      unit.workSpot = this._ringSpot(hq, unit, hq.radius + 1.02, 2.15);
      this._startPath(unit, unit.workSpot.x, unit.workSpot.z);
      if (!unit.path.length) {
        if (d <= hq.radius + 2.7) this._depositCarry(unit);
        else this._orderIdle(unit);
        return;
      }
    }
    this._advance(unit, dt, unit.speed * 1.04);
    const d2 = dist2D(unit.position.x, unit.position.z, hq.position.x, hq.position.z);
    if (d2 <= hq.radius + 2.05) {
      this._depositCarry(unit);
      return;
    }
    if (unit.path.length) this._checkStuck(unit, dt, unit.workSpot.x, unit.workSpot.z);
  }

  _depositCarry(unit) {
    const amount = unit.carry;
    if (amount > 0.001) {
      this._addResources(unit.team, amount);
      unit.carry = 0;
      this.pushEvent({
        type: 'deposit',
        team: unit.team,
        unitId: unit.id,
        amount,
        x: unit.position.x,
        z: unit.position.z,
      });
    } else {
      unit.carry = 0;
    }
    const hq = this._dropoffId ? this.getEntity(this._dropoffId) : null;
    const hqPos = hq ? hq.position : unit.position;
    if (unit.gatherReturning) {
      let node = this._nodesById.get(unit.gatherNodeId);
      if (!node || node.amount <= 0) node = this._nearestNode(hqPos.x, hqPos.z, 45);
      if (node) this._orderGather(unit, node);
      else this._orderIdle(unit);
    } else {
      this._orderIdle(unit);
    }
  }

  _depleteNode(node) {
    if (node.amount > 0) node.amount = 0;
    node.dead = true;
    const i = this.resourceNodes.indexOf(node);
    if (i >= 0) this.resourceNodes.splice(i, 1);
    this._nodesById.delete(node.id);
    for (const u of this.units) {
      if (u.gatherNodeId === node.id) u.gatherNodeId = null;
    }
    this._rebuildNav();
    this.pushEvent({ type: 'depleted', nodeId: node.id, x: node.position.x, z: node.position.z });
  }

  _tickBuild(unit, dt) {
    const b = this.getEntity(unit.buildTargetId);
    if (!b || b.dead || b.team !== unit.team) {
      this._finishBuildOrder(unit);
      return;
    }
    if (b.done) {
      this._finishBuildOrder(unit);
      return;
    }
    const d = dist2D(unit.position.x, unit.position.z, b.position.x, b.position.z);
    if (d <= b.radius + 1.95) {
      unit.path = [];
      unit.facing = Math.atan2(b.position.x - unit.position.x, b.position.z - unit.position.z);
      b.buildElapsed += dt;
      b.buildProgress = Math.min(1, b.buildElapsed / b.buildTime);
      const buildRate = 0.85 / b.buildTime;
      b.hp = Math.min(b.maxHp, b.hp + b.maxHp * buildRate * dt);
      if (b.buildProgress >= 1 - 1e-9) {
        b.done = true;
        b.buildProgress = 1;
        b.buildElapsed = b.buildTime;
        if (b.hp < b.maxHp * 0.85) b.hp = b.maxHp * 0.85;
        this.pushEvent({ type: 'buildComplete', team: b.team, buildingId: b.id, buildingType: b.type, x: b.position.x, z: b.position.z });
        this._finishBuildOrder(unit);
      }
      return;
    }
    if (!unit.path.length) {
      unit.workSpot = this._ringSpot(b, unit, b.radius + 1.05, 1.7);
      this._startPath(unit, unit.workSpot.x, unit.workSpot.z);
      if (!unit.path.length) {
        if (d <= b.radius + 2.7) {
          // In reach of a crowded footprint; next tick will build.
        } else {
          this._finishBuildOrder(unit);
        }
        return;
      }
    }
    this._advance(unit, dt, unit.speed);
    this._checkStuck(unit, dt, unit.workSpot ? unit.workSpot.x : b.position.x, unit.workSpot ? unit.workSpot.z : b.position.z);
  }

  _finishBuildOrder(unit) {
    const auto = unit._autoGatherAfterBuild;
    this._clearOrder(unit);
    unit.order = 'idle';
    if (auto) {
      const node = this._nearestNode(unit.position.x, unit.position.z, 40);
      if (node) this._orderGather(unit, node);
    }
  }

  _tickAttack(unit, dt) {
    const target = this.getEntity(unit.targetId);
    if (!target || target.dead || target.team === unit.team || target.kind === 'node') {
      this._orderIdle(unit);
      return;
    }
    if (unit.autoTarget && unit.anchor) {
      // Leash auto-acquired fights so defenders do not chase across the whole vale.
      if (dist2D(unit.anchor.x, unit.anchor.z, target.position.x, target.position.z) > 16) {
        this._orderIdle(unit);
        return;
      }
    }
    this._engage(unit, target, dt);
  }

  _tickAttackMove(unit, dt) {
    const def = UNIT_DEFS[unit.type];
    let target = this.getEntity(unit.targetId);
    if (!target || target.dead || target.team === unit.team || target.kind === 'node') {
      target = null;
      unit.targetId = null;
      if (unit._wasEngaging) {
        // Finished a fight: drop the chase path and pick up the march again.
        unit._wasEngaging = false;
        unit.path = [];
      }
      const scanRange = Math.max(def.aggro, 8.5);
      target = this._findEnemyNear(unit, scanRange, true);
      if (target) {
        unit.targetId = target.id;
        unit._chaseTimer = 0;
        unit._wasEngaging = true;
        unit.path = [];
      }
    }
    if (target) {
      unit._wasEngaging = true;
      this._engage(unit, target, dt);
      return;
    }
    if (!unit.dest) {
      unit.order = 'idle';
      return;
    }
    if (!unit.path.length) {
      this._startPath(unit, unit.dest.x, unit.dest.z);
      if (!unit.path.length) {
        unit.order = 'idle';
        unit.dest = null;
        return;
      }
    }
    this._advance(unit, dt, unit.speed);
    if (!unit.path.length) {
      unit.order = 'idle';
      unit.dest = null;
    } else {
      this._checkStuck(unit, dt, unit.dest.x, unit.dest.z);
    }
  }

  _unitAttack(unit, target) {
    const def = UNIT_DEFS[unit.type];
    const atk = def.attack;
    target.hp -= atk.damage;
    const ev = {
      type: 'attack',
      kind: atk.kind,
      team: unit.team,
      fromId: unit.id,
      fromX: unit.position.x,
      fromZ: unit.position.z,
      toId: target.id,
      toX: target.position.x,
      toZ: target.position.z,
      unitType: unit.type,
    };
    this.pushEvent(ev);
    if (target.hp <= 0) {
      target.hp = 0;
      this._kill(target, unit);
    }
  }

  _engage(unit, target, dt) {
    const def = UNIT_DEFS[unit.type];
    if (!def.attack) return;
    const dx = target.position.x - unit.position.x;
    const dz = target.position.z - unit.position.z;
    const centerDist = Math.hypot(dx, dz);
    const gap = centerDist - unit.radius - target.radius;
    if (gap <= def.attack.range) {
      unit.path = [];
      unit.facing = Math.atan2(dx, dz);
      if (unit.attackCooldown <= 0) {
        unit.attackCooldown = def.attack.cooldown;
        this._unitAttack(unit, target);
      }
      return;
    }
    unit._chaseTimer -= dt;
    // Footprint centers are blocked; when chasing an entity, path to its center
    // (A* snaps to the nearest free cell) and refresh as the target moves.
    if (unit._chaseTimer <= 0 || !unit.path.length) {
      unit._chaseTimer = 0.3;
      this._startPath(unit, target.position.x, target.position.z);
      if (!unit.path.length) return;
    }
    this._advance(unit, dt, unit.speed);
    const dAfter = dist2D(unit.position.x, unit.position.z, target.position.x, target.position.z);
    if (dAfter - unit.radius - target.radius <= def.attack.range) {
      unit.path = [];
      unit._chaseTimer = 0;
    } else if (unit.path.length) {
      this._checkStuck(unit, dt, target.position.x, target.position.z);
    }
  }

  _advance(unit, dt, speed) {
    if (!unit.path.length) return;
    let remaining = speed * dt;
    let guard = 0;
    while (remaining > 1e-7 && unit.path.length && guard++ < 8) {
      const wp = unit.path[0];
      const dx = wp.x - unit.position.x;
      const dz = wp.z - unit.position.z;
      const d = Math.hypot(dx, dz);
      if (d < 1e-5) {
        unit.path.shift();
        continue;
      }
      unit.facing = Math.atan2(dx, dz);
      const stepLen = Math.min(remaining, d);
      const nx = unit.position.x + (dx / d) * stepLen;
      const nz = unit.position.z + (dz / d) * stepLen;
      if (this._walkableWorld(nx, nz)) {
        unit.position.x = nx;
        unit.position.z = nz;
        unit._moved += stepLen;
        unit._stuckProgress += stepLen;
        remaining -= stepLen;
      } else if (this._walkableWorld(nx, unit.position.z)) {
        unit.position.x = nx;
        unit._moved += stepLen;
        unit._stuckProgress += stepLen;
        remaining -= stepLen;
      } else if (this._walkableWorld(unit.position.x, nz)) {
        unit.position.z = nz;
        unit._moved += stepLen;
        unit._stuckProgress += stepLen;
        remaining -= stepLen;
      } else {
        break;
      }
      if (stepLen >= d - 1e-4) {
        // Snap exactly onto the waypoint if it is walkable.
        if (this._walkableWorld(wp.x, wp.z)) {
          unit.position.x = wp.x;
          unit.position.z = wp.z;
        }
        unit.path.shift();
      } else {
        break;
      }
    }
  }

  _checkStuck(unit, dt, gx, gz) {
    unit._stuckTimer += dt;
    if (unit._stuckTimer < 1.0) return;
    const moved = unit._stuckProgress;
    unit._stuckTimer = 0;
    unit._stuckProgress = 0;
    if (moved >= 0.22) {
      unit._repaths = 0;
      return;
    }
    unit._repaths++;
    if (unit._repaths <= 4) {
      this._startPath(unit, gx, gz);
    } else {
      // Last resort: try a small nudge to a clear neighbour cell, then repath.
      const dirs = [
        [0.8, 0],
        [-0.8, 0],
        [0, 0.8],
        [0, -0.8],
        [0.6, 0.6],
        [-0.6, 0.6],
        [0.6, -0.6],
        [-0.6, -0.6],
      ];
      const off = dirs[unit.n % dirs.length];
      for (let k = 0; k < dirs.length; k++) {
        const cand = dirs[(unit.n + k) % dirs.length];
        const nx = unit.position.x + cand[0];
        const nz = unit.position.z + cand[1];
        if (this._walkableWorld(nx, nz)) {
          unit.position.x = nx;
          unit.position.z = nz;
          break;
        }
      }
      void off;
      unit._repaths = 0;
      unit._stuckTimer = -0.5;
      this._startPath(unit, gx, gz);
    }
  }

  _separateUnits() {
    const units = this.units;
    for (let i = 0; i < units.length; i++) {
      const a = units[i];
      if (a.dead) continue;
      for (let j = i + 1; j < units.length; j++) {
        const b = units[j];
        if (b.dead) continue;
        const dx = b.position.x - a.position.x;
        const dz = b.position.z - a.position.z;
        const minD = a.radius + b.radius + 0.05;
        const d2 = dx * dx + dz * dz;
        if (d2 >= minD * minD) continue;
        let d = Math.sqrt(d2);
        let nx;
        let nz;
        if (d < 1e-4) {
          const ang = ((a.n * 13 + b.n * 7) % 17) * 0.37;
          nx = Math.cos(ang);
          nz = Math.sin(ang);
          d = 0;
        } else {
          nx = dx / d;
          nz = dz / d;
        }
        const overlap = minD - d;
        const half = overlap * 0.5;
        const ax = a.position.x - nx * half;
        const az = a.position.z - nz * half;
        const bx = b.position.x + nx * half;
        const bz = b.position.z + nz * half;
        const aOk = this._walkableWorld(ax, az);
        const bOk = this._walkableWorld(bx, bz);
        if (aOk && bOk) {
          a.position.x = ax;
          a.position.z = az;
          b.position.x = bx;
          b.position.z = bz;
        } else if (aOk) {
          a.position.x = a.position.x - nx * overlap;
          a.position.z = a.position.z - nz * overlap;
        } else if (bOk) {
          b.position.x = b.position.x + nx * overlap;
          b.position.z = b.position.z + nz * overlap;
        }
      }
    }
  }

  // -------------------------------------------------------------------------
  // Buildings
  // -------------------------------------------------------------------------
  _updateBuilding(b, dt) {
    const def = BUILDING_DEFS[b.type];
    if (b.attackCooldown > 0) b.attackCooldown -= dt;
    if (!b.done) return;

    if (def.attack) {
      if (b.attackCooldown <= 0) {
        const target = this._findEnemyUnitNear(b.position.x, b.position.z, def.attack.range, b.team);
        if (target) {
          b.attackCooldown = def.attack.cooldown;
          target.hp -= def.attack.damage;
          this.pushEvent({
            type: 'attack',
            kind: def.attack.kind,
            team: b.team,
            fromId: b.id,
            fromX: b.position.x,
            fromZ: b.position.z,
            toId: target.id,
            toX: target.position.x,
            toZ: target.position.z,
            unitType: b.type,
          });
          if (target.hp <= 0) {
            target.hp = 0;
            this._kill(target, b);
          }
          if (this.state.status !== 'playing') return;
        }
      }
    }

    if (b.queue.length) {
      const job = b.queue[0];
      job.remaining -= dt;
      if (job.remaining <= 1e-9) {
        b.queue.shift();
        this._spawnTrainedUnit(b, job.unitType);
      }
    }
  }

  // -------------------------------------------------------------------------
  // Target acquisition
  // -------------------------------------------------------------------------
  _findEnemyNear(unit, range, includeBuildings) {
    let best = null;
    let bestGap = Infinity;
    for (const other of this.units) {
      if (other.dead || other.team === unit.team) continue;
      const gap = dist2D(unit.position.x, unit.position.z, other.position.x, other.position.z) - other.radius - unit.radius;
      if (gap <= range && gap < bestGap) {
        bestGap = gap;
        best = other;
      }
    }
    if (!best && includeBuildings) {
      for (const b of this.buildings) {
        if (b.dead || b.team === unit.team) continue;
        const gap = dist2D(unit.position.x, unit.position.z, b.position.x, b.position.z) - b.radius - unit.radius;
        if (gap <= range && gap < bestGap) {
          bestGap = gap;
          best = b;
        }
      }
    }
    return best;
  }

  _findEnemyUnitNear(x, z, range, team) {
    let best = null;
    let bestGap = Infinity;
    for (const other of this.units) {
      if (other.dead || other.team === team) continue;
      const gap = dist2D(x, z, other.position.x, other.position.z) - other.radius;
      if (gap <= range && gap < bestGap) {
        bestGap = gap;
        best = other;
      }
    }
    return best;
  }

  // -------------------------------------------------------------------------
  // Damage / death / end of match
  // -------------------------------------------------------------------------
  _kill(entity, source = null) {
    if (!entity || entity.dead) return;
    entity.dead = true;
    entity.hp = 0;
    if (entity.kind === 'unit') {
      const idx = this.units.indexOf(entity);
      if (idx >= 0) this.units.splice(idx, 1);
      this.entities.delete(entity.id);
      this.state.stats.unitsLost[entity.team]++;
      this.pushEvent({
        type: 'death',
        kind: 'unit',
        id: entity.id,
        team: entity.team,
        unitType: entity.type,
        x: entity.position.x,
        z: entity.position.z,
        radius: entity.radius,
      });
    } else if (entity.kind === 'building') {
      const idx = this.buildings.indexOf(entity);
      if (idx >= 0) this.buildings.splice(idx, 1);
      this.entities.delete(entity.id);
      if (source && source.team === 'player') this.state.stats.buildingsRazed++;
      this._rebuildNav();
      this.pushEvent({
        type: 'death',
        kind: 'building',
        id: entity.id,
        team: entity.team,
        buildingType: entity.type,
        x: entity.position.x,
        z: entity.position.z,
        radius: entity.radius,
      });
      if (entity.type === 'heartwood') this._endGame('defeat');
      else if (entity.type === 'cinder_core') this._endGame('victory');
    }
  }

  _endGame(result) {
    if (this.state.status !== 'playing') return;
    this._setStatus(result);
    this.pushEvent({ type: 'gameover', result, time: this.state.time });
  }

  // -------------------------------------------------------------------------
  // Cinderwake AI: gathers with its workers, reinforces, and attacks in waves.
  // -------------------------------------------------------------------------
  _updateAI(dt) {
    // Scheduled assault waves.
    if (this.state.time + 1e-6 >= this.state.nextWaveTime) {
      this._launchWave();
      this.state.nextWaveTime += WAVE_INTERVAL;
    }

    this._aiTimer -= dt;
    if (this._aiTimer > 0) return;
    this._aiTimer = 0.4;

    const core = this.buildings.find((b) => !b.dead && b.team === 'enemy' && b.type === 'cinder_core' && b.done) || null;
    const roost = this.buildings.find((b) => !b.dead && b.team === 'enemy' && b.type === 'war_roost' && b.done) || null;

    let workers = 0;
    let combat = 0;
    for (const u of this.units) {
      if (u.dead || u.team !== 'enemy') continue;
      if (UNIT_DEFS[u.type].role === 'worker') workers++;
      else combat++;
    }
    const hqQueuedWorkers = core ? core.queue.filter((j) => UNIT_DEFS[j.unitType].role === 'worker').length : 0;
    const roostQueued = roost ? roost.queue.length : 0;
    const queuedCombat = roost ? roost.queue.filter((j) => UNIT_DEFS[j.unitType].role !== 'worker').length : 0;

    if (core && workers + hqQueuedWorkers < 4 && core.queue.length < 1 && this.state.enemyResources >= UNIT_DEFS.cinderhusk.cost) {
      this.queueTrain(core.id, 'cinderhusk');
    }

    const beforeFirstWave = this.state.time < this.state.firstWaveTime - 0.5;
    const armyCap = beforeFirstWave ? 7 : 11;
    if (roost && combat + queuedCombat < armyCap && roostQueued < 2) {
      const cycle = this._aiUnitCounter % 5;
      const wantRanged = cycle === 1 || cycle === 3;
      const type = wantRanged ? 'pyreling' : 'ashfang';
      if (this.state.enemyResources >= UNIT_DEFS[type].cost) {
        const res = this.queueTrain(roost.id, type);
        if (res.ok) this._aiUnitCounter++;
      }
    }
  }

  _launchWave() {
    const s = this.state;
    s.wave += 1;
    const hq = this.buildings.find((b) => !b.dead && b.team === 'player' && b.type === 'heartwood');
    let target = hq;
    if (!target) {
      let best = Infinity;
      for (const b of this.buildings) {
        if (b.dead || b.team !== 'player') continue;
        const d = dist2D(b.position.x, b.position.z, 30, 30);
        if (d < best) {
          best = d;
          target = b;
        }
      }
    }
    if (!target) return;
    const fighters = this.units.filter((u) => !u.dead && u.team === 'enemy' && UNIT_DEFS[u.type].role !== 'worker');
    const tx = target.position.x;
    const tz = target.position.z;
    // Formation slots clustered on the side of the target facing the enemy base.
    const n = fighters.length;
    const cols = Math.max(1, Math.ceil(Math.sqrt(n)));
    fighters.forEach((u, i) => {
      const col = i % cols;
      const row = Math.floor(i / cols);
      const ox = 4 + (col - (cols - 1) / 2) * 1.15;
      const oz = (row - (Math.ceil(n / cols) - 1) / 2) * 1.15;
      this._orderAttackMove(u, clamp(tx + ox, 1, WORLD_SIZE - 1), clamp(tz + oz, 1, WORLD_SIZE - 1));
    });
    this.pushEvent({
      type: 'wave',
      wave: s.wave,
      count: fighters.length,
      targetName: BUILDING_DEFS[target.type].name,
      x: target.position.x,
      z: target.position.z,
    });
  }
}

// Cheap deterministic hash used only to stagger scan timers.
function u0Hash(n) {
  return ((n * 2654435761) >>> 0) % 100 / 100;
}
