// EMBERGLASS — entry point. Wires the deterministic simulation to the Three.js
// renderer, the synthesized audio engine and the DOM interface, and exposes the
// scriptable `window.game` API used for automated verification.

import { Simulation } from './sim.js';
import { GameRenderer } from './render.js';
import { AudioEngine } from './audio.js';
import { GameUI } from './ui.js';
import { UNIT_DEFS, BUILDING_DEFS, clamp, WORLD_SIZE } from './config.js';

const canvas = document.getElementById('game-canvas');
const sim = new Simulation();
const renderer = new GameRenderer(canvas);
const audio = new AudioEngine();
const ui = new GameUI(sim, renderer, audio);

const BASE_CAMERA = { x: 16.8, z: 31.2, dist: 38 };
const MENU_CAMERA = { x: 30, z: 30, dist: 42 };

let lastFrame = performance.now();
let gameOverPending = false;
let endShown = false;

// Input state ---------------------------------------------------------------
const keys = new Set();
const mouse = { x: window.innerWidth / 2, y: window.innerHeight / 2, inside: false, overUi: false };
const drag = { active: false, button: 0, startX: 0, startY: 0, moved: false };
const DRAG_THRESHOLD = 5;
const selectionBox = document.getElementById('selection-box');
const canvasElsToIgnore = (target) => target && target.closest && target.closest('.hud-panel, .overlay, button');

// ---------------------------------------------------------------------------
// Event processing
// ---------------------------------------------------------------------------
function finishGame(result) {
  if (endShown) return;
  endShown = true;
  gameOverPending = false;
  keys.clear();
  endDrag();
  ui.showEnd(result);
  if (ui.el && ui.el.end && !ui.el.end.classList.contains('hidden')) {
    const btn = ui.el.restartBtn;
    if (btn) btn.focus({ preventScroll: true });
  }
}

function processEvents(events) {
  if (!events || !events.length) return;
  renderer.handleEvents(events, sim);
  for (const ev of events) {
    audio.playEvent(ev);
    ui.handleEvent(ev);
    if (ev.type === 'gameover') finishGame(ev.result);
  }
}

function flushEvents() {
  const events = sim.drainEvents();
  if (events.length) processEvents(events);
}

// ---------------------------------------------------------------------------
// Game lifecycle
// ---------------------------------------------------------------------------
function resetCameraForGame() {
  renderer.setCameraTarget(BASE_CAMERA.x, BASE_CAMERA.z, BASE_CAMERA.dist);
}

function beginGame() {
  if (sim.state.status === 'menu') {
    sim.start();
  } else if (sim.state.status === 'victory' || sim.state.status === 'defeat') {
    sim.restart();
  } else {
    return;
  }
  endShown = false;
  gameOverPending = false;
  keys.clear();
  endDrag();
  renderer.clearTransient();
  resetCameraForGame();
  ui.enterGame();
  renderer.syncEntities(sim);
  ui.setSelection([]);
  ui.toast('Gather Lumen, raise a warband, and break the Cinder Core.', 'good');
  lastFrame = performance.now();
}

function restartGame() {
  sim.restart();
  endShown = false;
  gameOverPending = false;
  keys.clear();
  endDrag();
  renderer.clearTransient();
  resetCameraForGame();
  ui.enterGame();
  renderer.syncEntities(sim);
  ui.setSelection([]);
  lastFrame = performance.now();
}

ui.callbacks.onStart = beginGame;
ui.callbacks.onRestart = restartGame;

// ---------------------------------------------------------------------------
// Selection helpers
// ---------------------------------------------------------------------------
function ensurePlaying() {
  return sim.state.status === 'playing';
}

function handleClickSelect(clientX, clientY, additive) {
  if (!ensurePlaying()) return;
  const id = renderer.pickEntity(clientX, clientY);
  if (id) {
    const ent = ui.getAnyEntity(id);
    if (!ent) {
      ui.setSelection([]);
      return;
    }
    if (additive && ent.kind === 'unit' && ent.team === 'player') {
      const current = ui.getSelectedUnits().map((u) => u.id);
      if (current.includes(id)) ui.setSelection(current.filter((x) => x !== id));
      else ui.setSelection(current.concat(id));
    } else {
      ui.setSelection([id]);
    }
    audio.select();
  } else if (!additive) {
    ui.setSelection([]);
  }
}

function unitsInScreenRect(x0, y0, x1, y1) {
  const left = Math.min(x0, x1);
  const right = Math.max(x0, x1);
  const top = Math.min(y0, y1);
  const bottom = Math.max(y0, y1);
  const found = [];
  for (const u of sim.units) {
    if (u.dead || u.team !== 'player') continue;
    const p = renderer.project(u.position.x, 0.9, u.position.z);
    if (p.x >= left && p.x <= right && p.y >= top && p.y <= bottom) found.push(u.id);
  }
  return found;
}

function endDrag() {
  drag.active = false;
  drag.moved = false;
  if (selectionBox) selectionBox.hidden = true;
}

// ---------------------------------------------------------------------------
// Orders
// ---------------------------------------------------------------------------
function contextualOrder(clientX, clientY, attackMove = false) {
  if (!ensurePlaying()) return;
  if (ui.placingType) {
    ui.cancelPlacement();
    return;
  }
  const units = ui.getSelectedUnits();
  if (!units.length) return;
  const ids = units.map((u) => u.id);
  const targetId = renderer.pickEntity(clientX, clientY);
  let target = null;
  if (targetId) {
    target = sim.getEntity(targetId) || sim.resourceNodes.find((n) => n.id === targetId && n.amount > 0) || null;
  }
  const ground = renderer.pointerToGround(clientX, clientY);

  // Clicking a crystal with gatherers harvests. Workers often stand right on a
  // node, so also treat clicks on/near a node as a gather order even if the
  // pick ray landed on a friendly unit standing in front of the crystal.
  let nodeTarget = target && target.kind === 'node' ? target : null;
  if (!nodeTarget && (!target || (target.kind === 'unit' && target.team === 'player')) && ground) {
    let bestD = Infinity;
    for (const n of sim.resourceNodes) {
      if (n.amount <= 0) continue;
      const d = Math.hypot(n.position.x - ground.x, n.position.z - ground.z);
      if (d <= n.radius + 1.5 && d < bestD) {
        bestD = d;
        nodeTarget = n;
      }
    }
  }

  let res = null;
  if (nodeTarget) {
    const hasWorker = units.some((u) => UNIT_DEFS[u.type].role === 'worker');
    if (hasWorker) {
      res = sim.commandUnits(ids, 'gather', nodeTarget.id);
      renderer.ping(nodeTarget.position.x, nodeTarget.position.z, 0x8df6ff);
    } else {
      res = sim.commandUnits(ids, 'move', { x: nodeTarget.position.x, z: nodeTarget.position.z });
      renderer.ping(nodeTarget.position.x, nodeTarget.position.z, 0xbffff2);
    }
  } else if (target && target.team === 'enemy') {
    res = sim.commandUnits(ids, 'attack', target.id);
    renderer.ping(target.position.x, target.position.z, 0xff7a5e);
  } else if (target && target.kind === 'building' && target.team === 'player') {
    // Moving to one of your own structures: gatherers keep working, others rally.
    res = sim.commandUnits(ids, 'move', { x: target.position.x, z: target.position.z });
    renderer.ping(target.position.x, target.position.z, 0xbffff2);
  }
  if ((!res || !res.ok) && !nodeTarget) {
    if (!ground) return;
    const x = clamp(ground.x, 1.5, WORLD_SIZE - 1.5);
    const z = clamp(ground.z, 1.5, WORLD_SIZE - 1.5);
    res = sim.commandUnits(ids, attackMove ? 'attackMove' : 'move', { x, z });
    if (res.ok) renderer.ping(x, z, attackMove ? 0xffb36b : 0xbffff2);
  }
  if (res && res.ok) {
    audio.order();
    ui.panelTimer = 0;
  } else if (res && !res.ok) {
    ui.toast(res.reason || 'Order failed', 'error');
    audio.error();
  }
}

// ---------------------------------------------------------------------------
// Mouse input
// ---------------------------------------------------------------------------
canvas.addEventListener('pointerdown', (e) => {
  if (!ensurePlaying()) return;
  if (e.button !== 0) return;
  if (ui.placingType) {
    ui.updatePlacement(e.clientX, e.clientY);
    if (!ui.confirmPlacement()) {
      // keep the ghost active so the player can try another spot
    }
    return;
  }
  drag.active = true;
  drag.button = e.button;
  drag.startX = e.clientX;
  drag.startY = e.clientY;
  drag.moved = false;
  try {
    canvas.setPointerCapture(e.pointerId);
  } catch (err) {
    /* pointer capture is optional */
  }
});

window.addEventListener('pointermove', (e) => {
  mouse.x = e.clientX;
  mouse.y = e.clientY;
  mouse.inside = true;
  mouse.overUi = !!canvasElsToIgnore(e.target);

  if (ui.placingType && sim.state.status === 'playing') {
    ui.updatePlacement(e.clientX, e.clientY);
  }

  if (drag.active) {
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    if (!drag.moved && Math.hypot(dx, dy) > DRAG_THRESHOLD) drag.moved = true;
    if (drag.moved && selectionBox) {
      const left = Math.min(e.clientX, drag.startX);
      const top = Math.min(e.clientY, drag.startY);
      const w = Math.abs(dx);
      const h = Math.abs(dy);
      selectionBox.hidden = false;
      selectionBox.style.left = `${left}px`;
      selectionBox.style.top = `${top}px`;
      selectionBox.style.width = `${w}px`;
      selectionBox.style.height = `${h}px`;
    }
  }
});

window.addEventListener('pointerup', (e) => {
  if (!drag.active || e.button !== 0) return;
  const wasDrag = drag.moved;
  const sx = drag.startX;
  const sy = drag.startY;
  const ex = e.clientX;
  const ey = e.clientY;
  endDrag();
  try {
    canvas.releasePointerCapture(e.pointerId);
  } catch (err) {
    /* ignore */
  }
  if (!ensurePlaying()) return;
  if (wasDrag) {
    const ids = unitsInScreenRect(sx, sy, ex, ey);
    if (ids.length) {
      if (e.shiftKey) {
        const merged = Array.from(new Set(ui.getSelectedUnits().map((u) => u.id).concat(ids)));
        ui.setSelection(merged);
      } else {
        ui.setSelection(ids);
      }
      audio.select();
    } else if (!e.shiftKey) {
      ui.setSelection([]);
    }
  } else {
    handleClickSelect(ex, ey, e.shiftKey);
  }
});

canvas.addEventListener('pointerleave', () => {
  // Pointer capture still delivers moves while dragging; only clear hover otherwise.
  if (!drag.active) mouse.inside = false;
});

canvas.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  if (!ensurePlaying()) return;
  contextualOrder(e.clientX, e.clientY, e.ctrlKey || e.altKey);
});

// Prevent the browser menu anywhere over the game while playing.
window.addEventListener('contextmenu', (e) => {
  if (e.target && e.target.closest && e.target.closest('#minimap')) return;
  if (sim.state.status === 'playing') e.preventDefault();
});

// Wheel zoom -----------------------------------------------------------------
window.addEventListener(
  'wheel',
  (e) => {
    if (sim.state.status !== 'playing') return;
    if (e.target && e.target.closest && e.target.closest('.start-card, .end-card')) return;
    e.preventDefault();
    renderer.zoomCamera(e.deltaY);
  },
  { passive: false }
);

// ---------------------------------------------------------------------------
// Keyboard input
// ---------------------------------------------------------------------------
window.addEventListener('keydown', (e) => {
  const tag = (e.target && e.target.tagName) || '';
  if (tag === 'INPUT' || tag === 'TEXTAREA') return;
  if (e.code === 'Escape') {
    if (ui.placingType) {
      ui.cancelPlacement();
      e.preventDefault();
    } else if (sim.state.status === 'playing' && ui.selection.length) {
      ui.setSelection([]);
      e.preventDefault();
    }
    return;
  }
  if (!ensurePlaying()) return;
  const code = e.code;
  if (code === 'Space' && !e.repeat) {
    renderer.setCameraTarget(BASE_CAMERA.x, BASE_CAMERA.z, BASE_CAMERA.dist);
    e.preventDefault();
    return;
  }
  if (code === 'KeyM' && !e.repeat) {
    const muted = ui.audio.toggleMute();
    ui.el.muteBtn.textContent = muted ? 'SOUND OFF' : 'SOUND ON';
    if (!muted) ui.audio.click();
    return;
  }
  const digitMatch = /^(?:Digit|Numpad)([1-9])$/.exec(code);
  if (digitMatch) {
    const slot = Number(digitMatch[1]) - 1;
    const btn = ui.el.commandGrid.querySelectorAll('.cmd-btn')[slot];
    if (btn && !btn.disabled) {
      btn.click();
      e.preventDefault();
    }
    return;
  }
  if (
    code === 'KeyW' || code === 'KeyA' || code === 'KeyS' || code === 'KeyD' ||
    code === 'ArrowUp' || code === 'ArrowDown' || code === 'ArrowLeft' || code === 'ArrowRight' ||
    code === 'Space'
  ) {
    keys.add(code);
    if (code.startsWith('Arrow') || code === 'Space') e.preventDefault();
  }
});

window.addEventListener('keyup', (e) => {
  keys.delete(e.code);
});

window.addEventListener('blur', () => {
  keys.clear();
  mouse.inside = false;
});

// ---------------------------------------------------------------------------
// Camera panning
// ---------------------------------------------------------------------------
function updateCameraPan(dt) {
  let dx = 0;
  let dz = 0;
  if (keys.has('KeyW') || keys.has('ArrowUp')) dz -= 1;
  if (keys.has('KeyS') || keys.has('ArrowDown')) dz += 1;
  if (keys.has('KeyA') || keys.has('ArrowLeft')) dx -= 1;
  if (keys.has('KeyD') || keys.has('ArrowRight')) dx += 1;

  if (mouse.inside && !mouse.overUi && !drag.active) {
    const margin = 14;
    const w = window.innerWidth;
    const h = window.innerHeight;
    if (mouse.x <= margin) dx -= 1;
    else if (mouse.x >= w - margin) dx += 1;
    if (mouse.y <= margin) dz -= 1;
    else if (mouse.y >= h - margin) dz += 1;
  }
  if (dx === 0 && dz === 0) return;
  const len = Math.hypot(dx, dz);
  dx /= len;
  dz /= len;
  const speed = 23 * (renderer.camDist / BASE_CAMERA.dist);
  renderer.panCamera(dx * speed * dt, dz * speed * dt);
}

// ---------------------------------------------------------------------------
// Main loop
// ---------------------------------------------------------------------------
function frame(now) {
  requestAnimationFrame(frame);
  let dt = (now - lastFrame) / 1000;
  lastFrame = now;
  if (!Number.isFinite(dt) || dt < 0) dt = 0;
  if (dt > 0.1) dt = 0.1;

  if (sim.state.status === 'playing') {
    updateCameraPan(dt);
    if (!gameOverPending) {
      sim.step(dt);
      flushEvents();
    }
  }

  ui.update(dt);
  renderer.render(dt);
}

// ---------------------------------------------------------------------------
// Public scriptable API
// ---------------------------------------------------------------------------
const game = {
  state: sim.state,
  units: sim.units,
  buildings: sim.buildings,
  resourceNodes: sim.resourceNodes,
  sim,
  renderer,
  audio,
  ui,
  canvas,
  config: { UNIT_DEFS, BUILDING_DEFS, WORLD_SIZE },

  /** Begin from the menu (or replay after the end screen). */
  start() {
    beginGame();
    return sim.state.status;
  },

  /** Reset the match and start playing immediately. */
  restart() {
    restartGame();
    return sim.state.status;
  },

  /**
   * Deterministically advance the simulation by `seconds` without rendering.
   * Drains simulation events into the UI/effects after stepping.
   */
  step(seconds) {
    sim.step(seconds);
    flushEvents();
    if (sim.state.status === 'playing') {
      renderer.syncEntities(sim);
      ui.pruneSelection();
    }
    ui.update(0);
    return sim.state.time;
  },

  /** Page-pixel coordinates of world position (x, z) on the ground plane. */
  worldToScreen(x, z) {
    return renderer.worldToScreen(x, z);
  },

  /** Screen-space projection of a world point with height y. */
  project(x, y, z) {
    return renderer.project(x, y, z);
  },

  /** Look up any live unit or building by id. */
  getEntity(id) {
    return sim.getEntity(id);
  },

  /** Replace the selection with one or more entity ids. */
  select(ids) {
    ui.setSelection(Array.isArray(ids) ? ids : ids ? [ids] : []);
    return ui.selection.slice();
  },

  getSelection() {
    return ui.selection.slice();
  },

  /** Order the currently selected player units. */
  issueOrder(order, payload = {}) {
    const ids = ui.getSelectedUnits().map((u) => u.id);
    if (!ids.length) return { ok: false, reason: 'No units selected' };
    const res = sim.commandUnits(ids, order, payload);
    if (res.ok) flushEvents();
    return res;
  },

  /** Convenience wrappers for tests and scripting. */
  moveSelected(x, z) {
    return this.issueOrder('move', { x, z });
  },
  attackMoveSelected(x, z) {
    return this.issueOrder('attackMove', { x, z });
  },
  attackSelected(targetId) {
    return this.issueOrder('attack', targetId);
  },
  gatherSelected(nodeId) {
    return this.issueOrder('gather', nodeId);
  },

  /** Place a building using the nearest available Gleaner (or workerId). */
  placeBuilding(type, x, z, workerId = null) {
    const res = sim.placeBuilding(type, x, z, workerId);
    if (res.ok || res.reason) flushEvents();
    return res;
  },

  /** Queue a unit in a completed structure. */
  queueTrain(buildingId, unitType) {
    const res = sim.queueTrain(buildingId, unitType);
    if (res.ok || res.reason) flushEvents();
    return res;
  },

  /** Show a placement ghost for a building type (null cancels). */
  setPlacement(type) {
    if (type) ui.startPlacement(type);
    else ui.cancelPlacement();
  },

  /** Latest simulation events have already been drained; returns an empty list. */
  drainEvents() {
    return sim.drainEvents();
  },

  /** Center the camera on a world coordinate. */
  centerCamera(x, z, dist = null) {
    renderer.setCameraTarget(x, z, dist);
  },

  getCamera() {
    return {
      target: { x: renderer.camTarget.x, z: renderer.camTarget.z },
      distance: renderer.camDist,
    };
  },

  pressedKeys() {
    return Array.from(keys);
  },
};

window.game = game;

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------
renderer.setCameraTarget(MENU_CAMERA.x, MENU_CAMERA.z, MENU_CAMERA.dist);
renderer.syncEntities(sim);
ui.showStart();
// Allow fonts/layout to settle for a frame before lifting the loading curtain.
requestAnimationFrame(() => {
  requestAnimationFrame(() => {
    ui.hideLoading();
    lastFrame = performance.now();
  });
});

window.addEventListener('resize', () => {
  renderer.resize();
});

requestAnimationFrame(frame);
