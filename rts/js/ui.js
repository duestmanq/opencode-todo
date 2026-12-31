// DOM user interface for EMBERGLASS: HUD, command card, healthbars, minimap,
// overlays, toast messages and building placement feedback.

import {
  UNIT_DEFS,
  BUILDING_DEFS,
  TEAM_INFO,
  CONSTRUCTIBLE,
  MAX_QUEUE,
  ROLE_LABEL,
  NODE_LABEL,
  WORLD_SIZE,
  MAP_OBSTACLES,
  clamp,
  formatTime,
} from './config.js';

const ICONS = {
  worker: '<svg viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M16 3l6 5-6 6-6-6z" fill="currentColor" stroke="none"/><circle cx="16" cy="20" r="4.6"/><path d="M9 28h14M12 20v8M20 20v8"/><circle cx="16" cy="20" r="1.4" fill="currentColor" stroke="none"/></svg>',
  melee: '<svg viewBox="0 0 32 32" fill="currentColor"><path d="M4 26L12 6l4 11 4-9 3 6-2 12z"/><circle cx="23.5" cy="21.5" r="1.8" fill="#081b22"/></svg>',
  ranged: '<svg viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M16 3l7 10-7 16-7-16z" fill="currentColor" fill-opacity=".22"/><path d="M16 3v26M9 13h14" stroke-opacity=".55"/><circle cx="16" cy="13" r="2.6" fill="currentColor" stroke="none"/></svg>',
  hq: '<svg viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M16 28V15M16 19l-6-4M16 17l6-4" /><path d="M16 4l7 6-3 7h-8l-3-7z" fill="currentColor" fill-opacity=".3"/><circle cx="16" cy="11" r="2.3" fill="currentColor" stroke="none"/></svg>',
  barracks: '<svg viewBox="0 0 32 32" fill="currentColor"><path d="M4 28V13L16 4l12 9v15h-7v-8a5 5 0 0 0-10 0v8z" fill-opacity=".25"/><path d="M4 28V13L16 4l12 9v15h-7v-8a5 5 0 0 0-10 0v8h-7zm3-2h3v-6a6 6 0 0 1 12 0v6h3V14.2L16 7.2 7 14.2V26z" fill="currentColor"/><circle cx="16" cy="14" r="2.3"/></svg>',
  tower: '<svg viewBox="0 0 32 32" fill="currentColor"><path d="M16 2l4 6-4 5-4-5z"/><path d="M11.5 28l2-11h5l2 11z" fill-opacity=".4"/><path d="M9 28h14v-1.8H9z"/><path d="M16 14l1.6 3.2L16 18l-1.6-.8z" opacity=".9"/></svg>',
  node: '<svg viewBox="0 0 32 32" fill="currentColor"><path d="M16 2l5 9-5 13-5-13z"/><path d="M7 14l4 4-4 7-4-7z" fill-opacity=".65"/><path d="M25 14l4 4-4 7-4-7z" fill-opacity=".65"/><path d="M16 24l3 3-3 4-3-4z" fill-opacity=".5"/></svg>',
  stop: '<svg viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4h10l7 7v10l-7 7H11l-7-7V11z" fill="currentColor" fill-opacity=".12"/><rect x="12" y="12" width="8" height="8" fill="currentColor" stroke="none"/></svg>',
  spark: '<svg viewBox="0 0 32 32" fill="currentColor"><path d="M16 2l2.6 10.4L29 16l-10.4 2.6L16 30l-2.6-11.4L3 16l10.4-3.6z"/><circle cx="16" cy="16" r="2.5" fill="#06171d"/></svg>',
  enemyMelee: '<svg viewBox="0 0 32 32" fill="currentColor"><path d="M4 27L9 9l6 8 3-12 5 13 5-5-3 14z"/></svg>',
  enemyRanged: '<svg viewBox="0 0 32 32" fill="currentColor"><path d="M16 2c3 6 10 7 10 15a10 10 0 0 1-20 0C6 9 13 8 16 2z"/><path d="M16 26c-2-4-5-6-5-10 3 1 5 4 5 10zm0 0c2-4 5-6 5-10-3 1-5 4-5 10z" fill="#06171d" fill-opacity=".55"/></svg>',
  enemyCore: '<svg viewBox="0 0 32 32" fill="currentColor"><path d="M16 2l10 7 4 12-12 9L4 21 8 9z" fill-opacity=".3"/><path d="M16 6l6 6-2 9-6 4-6-5 3-9z"/><circle cx="16" cy="15" r="2.8" fill="#ffd36b"/><path d="M16 2l3 5h-6zM27 12l-3 3 4 4zM5 12l3 4-4 4z"/></svg>',
  enemyBarracks: '<svg viewBox="0 0 32 32" fill="currentColor"><path d="M3 28L8 11l7 6 1-13 8 10 5 14z" fill-opacity=".32"/><path d="M16 24c-3-8 2-15 0-20 6 5 7 14 0 20z"/><circle cx="16" cy="21" r="2.2" fill="#ffd36b"/></svg>',
  enemyTower: '<svg viewBox="0 0 32 32" fill="currentColor"><path d="M16 2c4 5 5 9 0 14-5-5-4-9 0-14z"/><path d="M9 28l3-9 4 3 4-3 3 9z"/><path d="M7 28h18v-2H7z"/></svg>',
};

const ORDER_LABEL = {
  idle: 'Holding position',
  move: 'Moving',
  attackMove: 'Attack-moving',
  attack: 'Engaging',
  gather: 'Gathering Lumen',
  return: 'Returning Lumen',
  build: 'Constructing',
};

const ICON_FOR_BUILDING = {
  heartwood: 'hq',
  grovehall: 'barracks',
  sunspire: 'tower',
  cinder_core: 'enemyCore',
  war_roost: 'enemyBarracks',
  ember_spire: 'enemyTower',
};

function iconKeyFor(entity) {
  if (!entity) return 'node';
  if (entity.kind === 'node') return 'node';
  if (entity.kind === 'building') return ICON_FOR_BUILDING[entity.type] || 'barracks';
  if (entity.team === 'enemy') {
    return UNIT_DEFS[entity.type].role === 'ranged' ? 'enemyRanged' : UNIT_DEFS[entity.type].role === 'worker' ? 'worker' : 'enemyMelee';
  }
  return UNIT_DEFS[entity.type].role;
}

function svgFor(key) {
  return ICONS[key] || ICONS.spark;
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export class GameUI {
  constructor(sim, render, audio) {
    this.sim = sim;
    this.render = render;
    this.audio = audio;
    this.callbacks = {};

    this.selection = [];
    this.placingType = null;
    this.placementPos = null;
    this.placementValid = false;
    this.placementReason = '';

    this.panelTimer = 0;
    this.mapTimer = 0;
    this.toastTimer = 0;
    this.bannerTimer = 0;
    this._lastPanelHtml = '';
    this._lastCommandSel = '';
    this.barEls = new Map();
    this._mmDrag = false;

    const $ = (id) => document.getElementById(id);
    this.el = {
      app: $('app'),
      hud: $('hud'),
      healthbars: $('healthbars'),
      loading: $('loading-screen'),
      start: $('start-screen'),
      end: $('end-screen'),
      endTitle: $('end-title'),
      endEyebrow: $('end-eyebrow'),
      endSubtitle: $('end-subtitle'),
      endTime: $('end-time'),
      endWave: $('end-wave'),
      endTrained: $('end-trained'),
      endLost: $('end-lost'),
      endRazed: $('end-razed'),
      resLumen: $('res-lumen'),
      resWorkers: $('res-workers'),
      resArmy: $('res-army'),
      waveTimer: $('wave-timer'),
      waveLabel: $('wave-label'),
      waveCount: $('wave-count'),
      gameClock: $('game-clock'),
      waveReadout: document.querySelector('.wave-readout'),
      toast: $('toast'),
      waveBanner: $('wave-banner'),
      waveBannerSub: $('wave-banner-sub'),
      placementHint: $('placement-hint'),
      placementName: $('placement-name'),
      selectionContent: $('selection-content'),
      commandGrid: $('command-grid'),
      commandSub: $('command-sub'),
      minimap: $('minimap'),
      minimapCoords: $('minimap-coords'),
      muteBtn: $('mute-btn'),
      startBtn: $('start-btn'),
      restartBtn: $('restart-btn'),
    };
    this.mmCtx = this.el.minimap.getContext('2d');

    this._bind();
  }

  _bind() {
    this.el.startBtn.addEventListener('click', () => {
      this.audio.init();
      this.audio.start();
      if (this.callbacks.onStart) this.callbacks.onStart();
    });
    this.el.restartBtn.addEventListener('click', () => {
      this.audio.init();
      this.audio.click();
      if (this.callbacks.onRestart) this.callbacks.onRestart();
    });
    this.el.muteBtn.addEventListener('click', () => {
      const muted = this.audio.toggleMute();
      this.el.muteBtn.textContent = muted ? 'SOUND OFF' : 'SOUND ON';
      if (!muted) this.audio.click();
    });
    this.el.commandGrid.addEventListener('click', (e) => {
      const btn = e.target.closest('.cmd-btn');
      if (!btn || btn.disabled) return;
      this._handleCommand(btn);
    });
    this.el.selectionContent.addEventListener('click', (e) => {
      const chip = e.target.closest('[data-select-id]');
      if (!chip) return;
      const id = chip.dataset.selectId;
      const ent = this.getAnyEntity(id);
      if (!ent) return;
      this.setSelection([id]);
      this.audio.select();
    });

    const mm = this.el.minimap;
    mm.addEventListener('contextmenu', (e) => e.preventDefault());
    mm.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      const p = this._minimapWorld(e);
      if (e.button === 0) {
        this._mmDrag = true;
        try {
          mm.setPointerCapture(e.pointerId);
        } catch (err) {
          /* pointer capture is best-effort */
        }
        this.focusCamera(p.x, p.z);
      } else if (e.button === 2) {
        this._minimapOrder(p.x, p.z);
      }
    });
    mm.addEventListener('pointermove', (e) => {
      if (!this._mmDrag) return;
      const p = this._minimapWorld(e);
      this.focusCamera(p.x, p.z);
    });
    const endDrag = (e) => {
      this._mmDrag = false;
      try {
        mm.releasePointerCapture(e.pointerId);
      } catch (err) {
        /* ignore */
      }
    };
    mm.addEventListener('pointerup', endDrag);
    mm.addEventListener('pointercancel', endDrag);
  }

  _minimapWorld(e) {
    const rect = this.el.minimap.getBoundingClientRect();
    return {
      x: clamp(((e.clientX - rect.left) / rect.width) * WORLD_SIZE, 0, WORLD_SIZE),
      z: clamp(((e.clientY - rect.top) / rect.height) * WORLD_SIZE, 0, WORLD_SIZE),
    };
  }

  focusCamera(x, z) {
    this.render.setCameraTarget(x, z);
  }

  _minimapOrder(x, z) {
    const units = this.getSelectedUnits();
    if (!units.length) return;
    this.sim.commandUnits(units.map((u) => u.id), 'move', { x, z });
    this.audio.order();
    this.panelTimer = 0;
  }

  // -------------------------------------------------------------------------
  // Overlays / lifecycle
  // -------------------------------------------------------------------------
  hideLoading() {
    const l = this.el.loading;
    if (!l) return;
    l.classList.add('fade-out');
    setTimeout(() => l.classList.add('hidden'), 520);
  }

  showStart() {
    this.el.start.classList.remove('hidden');
    this.el.end.classList.add('hidden');
    this.el.hud.classList.add('hidden');
    this.hidePlacementHint();
    this.hideBars();
  }

  enterGame() {
    this.el.start.classList.add('hidden');
    this.el.end.classList.add('hidden');
    this.el.hud.classList.remove('hidden');
    this.cancelPlacement();
    this.setSelection([]);
    this.toastTimer = 0;
    this.el.toast.hidden = true;
    this.bannerTimer = 0;
    this.el.waveBanner.hidden = true;
    this.el.muteBtn.textContent = this.audio.muted ? 'SOUND OFF' : 'SOUND ON';
    this.panelTimer = 0;
    this.mapTimer = 0;
    this._lastPanelHtml = '';
    this._lastCommandSel = '';
    this._refreshAll();
  }

  showEnd(result) {
    const s = this.sim.state;
    this.cancelPlacement();
    this.setSelection([]);
    this.el.end.classList.remove('hidden');
    this.el.end.classList.toggle('defeat', result === 'defeat');
    if (result === 'victory') {
      this.el.endEyebrow.textContent = 'THE VALE REMEMBERS';
      this.el.endTitle.textContent = 'VICTORY';
      this.el.endSubtitle.textContent = 'The Cinder Core is dust. The aetherblooms sing again beneath a quiet sky.';
    } else {
      this.el.endEyebrow.textContent = 'THE LIGHT FADES';
      this.el.endTitle.textContent = 'DEFEAT';
      this.el.endSubtitle.textContent = 'Your Heartwood has fallen. The Cinderwake pours through the sunken vale.';
    }
    this.el.endTime.textContent = formatTime(s.time);
    this.el.endWave.textContent = String(s.wave);
    this.el.endTrained.textContent = String(s.stats.unitsTrained.player);
    this.el.endLost.textContent = String(s.stats.unitsLost.player);
    this.el.endRazed.textContent = String(s.stats.buildingsRazed);
    this.el.toast.hidden = true;
    this.el.waveBanner.hidden = true;
    this.hideBars();
  }

  hideBars() {
    for (const bar of this.barEls.values()) bar.el.style.display = 'none';
  }

  // -------------------------------------------------------------------------
  // Selection
  // -------------------------------------------------------------------------
  getAnyEntity(id) {
    const ent = this.sim.getEntity(id);
    if (ent && !ent.dead) return ent;
    return this.sim.resourceNodes.find((n) => n.id === id && n.amount > 0) || null;
  }

  liveSelection() {
    const out = [];
    for (const id of this.selection) {
      const ent = this.getAnyEntity(id);
      if (ent) out.push(ent);
    }
    return out;
  }

  getSelectedUnits() {
    return this.liveSelection().filter((e) => e.kind === 'unit' && e.team === 'player');
  }

  setSelection(ids) {
    const live = [];
    const seen = new Set();
    for (const id of ids || []) {
      if (seen.has(id)) continue;
      const ent = this.getAnyEntity(id);
      if (!ent) continue;
      seen.add(id);
      live.push(id);
    }
    this.selection = live;
    if (this.render) this.render.setSelection(live);
    this._buildCommandCard();
    this._updateSelectionPanel(true);
    this.panelTimer = 0.12;
    if (this.render) this.render.syncEntities(this.sim);
  }

  pruneSelection() {
    const live = this.liveSelection();
    if (live.length !== this.selection.length) {
      this.setSelection(live.map((e) => e.id));
    }
  }

  // -------------------------------------------------------------------------
  // Command card
  // -------------------------------------------------------------------------
  _cmdButton({ action, type = '', unit = '', building = '', icon, name, cost = null, title = '', extraClass = '' }) {
    const costHtml = cost !== null ? `<span class="cmd-cost">${cost}</span>` : '<span class="cmd-cost no-gem">ORDER</span>';
    return `<button type="button" class="cmd-btn ${extraClass}" data-action="${action}" data-type="${type}" data-unit="${unit}" data-building="${building}" title="${escapeHtml(title)}">
      <span class="cmd-key">${action === 'train' ? 'T' : action === 'build' ? 'B' : action === 'stop' ? 'S' : ''}</span>
      <span class="cmd-badge" hidden></span>
      ${svgFor(icon)}
      <span class="cmd-name">${escapeHtml(name)}</span>
      ${costHtml}
      <span class="cmd-progress"></span>
    </button>`;
  }

  _buildCommandCard() {
    const grid = this.el.commandGrid;
    const sel = this.liveSelection();
    const ownUnits = sel.filter((e) => e.kind === 'unit' && e.team === 'player');
    const ownBuilding = sel.length === 1 && sel[0].kind === 'building' && sel[0].team === 'player' ? sel[0] : null;
    let html = '';
    let sub = 'Select a unit or structure';

    if (ownBuilding) {
      const def = BUILDING_DEFS[ownBuilding.type];
      const trainList = def.trains || [];
      sub = `${def.name} · ${ROLE_LABEL[def.role] || 'Structure'}`;
      if (trainList.length) {
        for (const unitType of trainList) {
          const ud = UNIT_DEFS[unitType];
          html += this._cmdButton({
            action: 'train', unit: unitType, building: ownBuilding.id, icon: ud.role, name: ud.name, cost: ud.cost,
            title: `Train ${ud.name} — ${ud.cost} Lumen, ${ud.buildTime}s. ${ud.blurb}`,
            extraClass: ud.team === 'enemy' ? 'enemy-tint' : '',
          });
        }
      } else {
        html = `<div class="command-empty">This structure has no commands.</div>`;
      }
    } else if (ownUnits.length) {
      const workers = ownUnits.filter((u) => UNIT_DEFS[u.type].role === 'worker');
      sub = ownUnits.length === 1 ? `${UNIT_DEFS[ownUnits[0].type].name} · ${ROLE_LABEL[UNIT_DEFS[ownUnits[0].type].role]}` : `${ownUnits.length} units selected`;
      if (workers.length) {
        html += this._cmdButton({
          action: 'gather', icon: 'node', name: 'Harvest', cost: null,
          title: 'Harvest — send the selected Gleaners to the nearest aetherbloom crystal.',
          extraClass: 'gather-btn',
        });
        for (const type of CONSTRUCTIBLE) {
          const def = BUILDING_DEFS[type];
          html += this._cmdButton({
            action: 'build', type, icon: ICON_FOR_BUILDING[type], name: def.name, cost: def.cost,
            title: `Build ${def.name} — ${def.cost} Lumen, ${def.buildTime}s. ${def.blurb}`,
            extraClass: 'build-btn',
          });
        }
      }
      html += this._cmdButton({
        action: 'stop', icon: 'stop', name: 'Stop', cost: null,
        title: 'Stop — cancel current orders and hold position.',
        extraClass: 'stop-btn',
      });
      if (!workers.length) sub = `${sub} · right-click to command`;
    } else if (sel.length === 1) {
      const e = sel[0];
      if (e.kind === 'node') {
        html = `<div class="command-empty">Aetherbloom crystal.<br>Right-click it with a Gleaner to harvest Lumen.</div>`;
        sub = 'Resource node';
      } else {
        html = `<div class="command-empty">${e.team === 'enemy' ? 'Cinderwake asset' : 'Friendly asset'}.<br>Right-click with your units to attack.</div>`;
        sub = e.team === 'enemy' ? 'Enemy asset' : 'No commands';
      }
    } else {
      html = `<div class="command-empty">Select a Gleaner to raise structures, or a Heartwood / Grovehall to train units.</div>`;
    }
    grid.innerHTML = html;
    const buttons = Array.from(grid.querySelectorAll('.cmd-btn'));
    buttons.forEach((btn, i) => {
      btn.dataset.slot = String(i + 1);
      const key = btn.querySelector('.cmd-key');
      if (key) key.textContent = String(i + 1);
    });
    // Fill the row evenly no matter whether the card has 1, 2, 3 or 4 commands.
    grid.style.gridTemplateColumns = `repeat(${Math.max(1, buttons.length)}, minmax(0, 1fr))`;
    this.el.commandSub.textContent = sub;
    this.el.commandSub.title = sub;
    this._lastCommandSel = this._commandSignature();
    this._updateCommandDynamic();
  }

  _commandSignature() {
    const sel = this.liveSelection();
    return sel.map((e) => `${e.id}:${e.kind}:${e.team}:${e.type}`).join('|');
  }

  _handleCommand(btn) {
    const action = btn.dataset.action;
    if (action === 'train') {
      const res = this.sim.queueTrain(btn.dataset.building, btn.dataset.unit);
      if (res.ok) this.audio.queue();
      else {
        this.toast(res.reason || 'Cannot train that', 'error');
        this.audio.error();
      }
      this._updateCommandDynamic();
      this._updateSelectionPanel(true);
      return;
    }
    if (action === 'gather') {
      const workers = this.getSelectedUnits().filter((u) => UNIT_DEFS[u.type].role === 'worker');
      let sent = 0;
      for (const w of workers) {
        let best = null;
        let bestD = Infinity;
        for (const n of this.sim.resourceNodes) {
          if (n.dead || n.amount <= 0) continue;
          const d = Math.hypot(n.position.x - w.position.x, n.position.z - w.position.z);
          if (d < bestD) {
            bestD = d;
            best = n;
          }
        }
        if (best) {
          const res = this.sim.commandUnits([w.id], 'gather', best.id);
          if (res.ok) sent++;
        }
      }
      if (sent) this.audio.order();
      else {
        this.toast('No aetherbloom crystals remain', 'error');
        this.audio.error();
      }
      this._updateSelectionPanel(true);
      return;
    }
    if (action === 'build') {
      this.startPlacement(btn.dataset.type);
      return;
    }
    if (action === 'stop') {
      const ids = this.getSelectedUnits().map((u) => u.id);
      if (ids.length) {
        this.sim.commandUnits(ids, 'stop');
        this.audio.order();
        this._updateSelectionPanel(true);
      }
    }
  }

  _refreshCommandCardActive() {
    for (const btn of this.el.commandGrid.querySelectorAll('.cmd-btn')) {
      if (btn.dataset.action === 'build') btn.classList.toggle('active', btn.dataset.type === this.placingType);
    }
  }

  _updateCommandDynamic() {
    const s = this.sim.state;
    for (const btn of this.el.commandGrid.querySelectorAll('.cmd-btn')) {
      const action = btn.dataset.action;
      if (action === 'train') {
        const b = this.sim.getEntity(btn.dataset.building);
        const ud = UNIT_DEFS[btn.dataset.unit];
        const count = b ? b.queue.filter((j) => j.unitType === btn.dataset.unit).length : 0;
        const head = b && b.queue.length ? b.queue[0] : null;
        btn.disabled = !b || b.dead || !b.done || b.queue.length >= MAX_QUEUE || s.resources < ud.cost;
        const badge = btn.querySelector('.cmd-badge');
        if (badge) {
          badge.hidden = count === 0;
          badge.textContent = count > 1 ? count : '';
          if (count === 1) badge.hidden = true;
        }
        const prog = btn.querySelector('.cmd-progress');
        if (prog) {
          const active = head && head.unitType === btn.dataset.unit;
          prog.style.width = active ? `${(1 - head.remaining / head.total) * 100}%` : '0%';
        }
      } else if (action === 'build') {
        const def = BUILDING_DEFS[btn.dataset.type];
        const hasWorker = this.sim.units.some((u) => !u.dead && u.team === 'player' && UNIT_DEFS[u.type].role === 'worker');
        btn.disabled = s.resources < def.cost || !hasWorker;
        btn.classList.toggle('active', this.placingType === btn.dataset.type);
      } else if (action === 'stop') {
        btn.disabled = this.getSelectedUnits().length === 0;
      }
    }
  }

  // -------------------------------------------------------------------------
  // Building placement
  // -------------------------------------------------------------------------
  startPlacement(type) {
    const def = BUILDING_DEFS[type];
    if (!def || !CONSTRUCTIBLE.includes(type)) return;
    if (this.sim.state.resources < def.cost) {
      this.toast(`Not enough Lumen for ${def.name} (${def.cost} needed)`, 'error');
      this.audio.error();
      return;
    }
    const hasWorker = this.sim.units.some((u) => !u.dead && u.team === 'player' && UNIT_DEFS[u.type].role === 'worker');
    if (!hasWorker) {
      this.toast('No Gleaner available to build', 'error');
      this.audio.error();
      return;
    }
    this.placingType = type;
    this.placementPos = null;
    this.placementValid = false;
    this.placementReason = '';
    this.el.placementName.textContent = `${def.name} · ${def.cost} Lumen`;
    this.el.placementHint.hidden = false;
    this.el.app.classList.add('placing');
    this._refreshCommandCardActive();
    this.audio.click();
  }

  updatePlacement(clientX, clientY) {
    if (!this.placingType) return;
    const p = this.render.pointerToGround(clientX, clientY);
    if (!p) {
      this.placementPos = null;
      this.placementValid = false;
      this.render.setGhost(null);
      return;
    }
    const x = clamp(p.x, 0, WORLD_SIZE);
    const z = clamp(p.z, 0, WORLD_SIZE);
    const check = this.sim.canPlaceBuilding(this.placingType, 'player', x, z);
    this.placementPos = { x, z };
    this.placementValid = check.ok;
    this.placementReason = check.reason || '';
    this.render.setGhost(this.placingType, x, z, check.ok);
  }

  confirmPlacement() {
    if (!this.placingType) return false;
    if (!this.placementPos) return false;
    const type = this.placingType;
    const pos = this.placementPos;
    let workerId = null;
    let best = Infinity;
    for (const u of this.getSelectedUnits()) {
      if (UNIT_DEFS[u.type].role !== 'worker') continue;
      const d = Math.hypot(u.position.x - pos.x, u.position.z - pos.z);
      if (d < best) {
        best = d;
        workerId = u.id;
      }
    }
    const res = this.sim.placeBuilding(type, pos.x, pos.z, workerId);
    if (res.ok) {
      this.cancelPlacement();
      this.panelTimer = 0;
      return true;
    }
    this.audio.error();
    this.toast(res.reason || 'Cannot build there', 'error');
    return false;
  }

  cancelPlacement() {
    this.placingType = null;
    this.placementPos = null;
    this.placementValid = false;
    this.placementReason = '';
    this.el.placementHint.hidden = true;
    this.el.app.classList.remove('placing');
    if (this.render) this.render.clearGhost();
    this._refreshCommandCardActive();
  }

  hidePlacementHint() {
    this.placingType = null;
    this.el.placementHint.hidden = true;
    this.el.app.classList.remove('placing');
    if (this.render) this.render.clearGhost();
  }

  // -------------------------------------------------------------------------
  // Selection panel
  // -------------------------------------------------------------------------
  _hpBar(frac, text, cls = '') {
    const pct = Math.max(0, Math.min(100, frac * 100));
    return `<div class="sel-hp-row"><div class="sel-hpbar"><div class="sel-hpfill ${cls}" style="width:${pct.toFixed(1)}%"></div></div><span class="sel-hp-num">${escapeHtml(text)}</span></div>`;
  }

  _selectionHtml() {
    const sel = this.liveSelection();
    if (!sel.length) {
      return `<div class="selection-empty"><div class="empty-glyph">◇</div><div><strong>No selection</strong><span>Left-click a unit, structure or crystal. Drag a box to gather a warband, then right-click to move, attack or harvest.</span></div></div>`;
    }
    if (sel.length > 1) {
      let workers = 0;
      let soldiers = 0;
      let enemyCount = 0;
      let hp = 0;
      let maxHp = 0;
      for (const e of sel) {
        if (e.kind !== 'unit') continue;
        if (e.team === 'enemy') {
          enemyCount++;
          continue;
        }
        const role = UNIT_DEFS[e.type].role;
        if (role === 'worker') workers++;
        else soldiers++;
        hp += e.hp;
        maxHp += e.maxHp;
      }
      const chips = sel.slice(0, 14).map((e) => {
        const name = e.kind === 'unit' ? UNIT_DEFS[e.type].name : e.kind === 'node' ? e.label : BUILDING_DEFS[e.type].name;
        return `<button type="button" class="multi-chip ${e.team === 'enemy' ? 'enemy' : ''}" data-select-id="${e.id}"><span class="mc-dot"></span>${escapeHtml(name)} <span class="mc-hp">${Math.ceil(e.hp ?? 0)}</span></button>`;
      }).join('');
      const more = sel.length > 14 ? `<span class="multi-chip"><span class="mc-more">+${sel.length - 14} more</span></span>` : '';
      const summary = [];
      if (workers) summary.push(`${workers} Gleaner${workers > 1 ? 's' : ''}`);
      if (soldiers) summary.push(`${soldiers} guardian${soldiers > 1 ? 's' : ''}`);
      if (enemyCount) summary.push(`${enemyCount} enemy`);
      return `<div class="sel-title-row"><span class="sel-name">Warband</span><span class="sel-role">${sel.length} selected</span></div>
        <div class="sel-meta">${summary.join(' · ')}${maxHp ? ` · <b>${Math.ceil(hp)} / ${maxHp} HP</b>` : ''}</div>
        <div class="multi-grid">${chips}${more}</div>
        <div class="sel-bottom"><span class="chip">Right-click ground to <b>move</b></span><span class="chip">Right-click enemy to <b>attack</b></span><span class="chip">Right-click crystal with Gleaners to <b>gather</b></span><span class="chip">Ctrl+right-click ground to <b>attack-move</b></span></div>`;
    }

    const e = sel[0];
    const isEnemy = e.team === 'enemy';
    const roleClass = e.kind === 'node' ? 'node' : isEnemy ? 'enemy' : '';
    const iconKey = iconKeyFor(e);
    const portrait = `<div class="sel-portrait ${roleClass}">${svgFor(iconKey)}</div>`;

    if (e.kind === 'node') {
      const frac = e.amount / e.maxAmount;
      return `<div class="sel-head">${portrait}<div class="sel-main">
          <div class="sel-title-row"><span class="sel-name">Aetherbloom</span><span class="sel-role node">Lumen Crystal</span></div>
          <div class="sel-meta">Contested resource node · <b>${Math.floor(e.amount)}</b> Lumen remaining</div>
          ${this._hpBar(frac, `${Math.floor(e.amount)} / ${e.maxAmount}`, 'node')}
          <div class="sel-desc">A living crystal that hums with Lumen. Select a Gleaner and right-click this crystal to harvest it; each trip carries up to 12 Lumen back to your Heartwood.</div>
        </div></div>
        <div class="sel-bottom"><span class="chip good">Finite deposit</span><span class="chip">Harvest with <b>Gleaners</b></span><span class="chip">Carry per trip <b>12</b></span></div>`;
    }

    if (e.kind === 'unit') {
      const def = UNIT_DEFS[e.type];
      const team = TEAM_INFO[e.team];
      const chips = [];
      chips.push(`<span class="chip">Order <b>${escapeHtml(ORDER_LABEL[e.order] || e.order)}</b></span>`);
      if (e.team === 'player' && def.role === 'worker') {
        chips.push(`<span class="chip ${e.carry >= e.carryCap - 0.01 ? 'good' : ''}">Carrying <b>${Math.floor(e.carry)} / ${e.carryCap} Lumen</b></span>`);
      }
      chips.push(`<span class="chip">Attack <b>${def.attack.damage}</b> · Range <b>${def.attack.range}</b></span>`);
      if (isEnemy) chips.push(`<span class="chip warn">Hostile · right-click to attack</span>`);
      else if (def.role === 'worker') chips.push(`<span class="chip">Builds <b>Grovehall</b> &amp; <b>Sunspire</b></span>`);
      else chips.push(`<span class="chip">Upkeep <b>none</b></span>`);
      return `<div class="sel-head">${portrait}<div class="sel-main">
          <div class="sel-title-row"><span class="sel-name">${escapeHtml(def.name)}</span><span class="sel-role ${roleClass}">${escapeHtml(team.name)} · ${escapeHtml(ROLE_LABEL[def.role])}</span></div>
          <div class="sel-meta">${isEnemy ? 'Enemy combatant' : 'Chorus guardian'} · Move speed <b>${def.speed.toFixed(1)}</b></div>
          ${this._hpBar(e.hp / e.maxHp, `${Math.ceil(e.hp)} / ${e.maxHp}`, isEnemy ? 'enemy' : '')}
          <div class="sel-desc">${escapeHtml(def.blurb)}</div>
        </div></div>
        <div class="sel-bottom">${chips.join('')}</div>`;
    }

    // Building
    const def = BUILDING_DEFS[e.type];
    const team = TEAM_INFO[e.team];
    const progress = e.done ? 1 : Math.max(0, Math.min(1, e.buildProgress || 0));
    const chips = [];
    let queueHtml = '';
    if (!e.done) {
      chips.push(`<span class="chip good">Under construction · <b>${Math.floor(progress * 100)}%</b></span>`);
      chips.push(`<span class="chip">Needs a Gleaner on site</span>`);
    } else {
      chips.push(`<span class="chip good">${isEnemy ? 'Fortified' : 'Operational'}</span>`);
      if (def.attack) chips.push(`<span class="chip">Bolt <b>${def.attack.damage}</b> · Range <b>${def.attack.range}</b> · Every <b>${def.attack.cooldown}s</b></span>`);
      if (def.dropoff) chips.push(`<span class="chip">Lumen drop-off</span>`);
      if (e.type === 'cinder_core') chips.push(`<span class="chip warn">Destroy it to win</span>`);
      else if (e.type === 'heartwood') chips.push(`<span class="chip">Protect at all costs</span>`);
      if (e.queue && e.queue.length) {
        queueHtml = `<div class="sel-queue">${e.queue.map((j) => {
          const ud = UNIT_DEFS[j.unitType];
          const p = Math.max(0, Math.min(1, 1 - j.remaining / j.total));
          return `<div class="queue-item"><div class="q-name">${escapeHtml(ud.name)}<span>${j.remaining.toFixed(1)}s</span></div><div class="q-bar"><div class="q-fill" style="width:${(p * 100).toFixed(0)}%"></div></div></div>`;
        }).join('')}</div>`;
      }
    }
    const meta = `${escapeHtml(team.name)} · ${escapeHtml(ROLE_LABEL[def.role] || 'Structure')}${e.done && def.cost ? ` · ${def.cost} Lumen` : ''}`;
    return `<div class="sel-head">${portrait}<div class="sel-main">
        <div class="sel-title-row"><span class="sel-name">${escapeHtml(def.name)}</span><span class="sel-role ${roleClass}">${escapeHtml(ROLE_LABEL[def.role] || 'Structure')}</span></div>
        <div class="sel-meta">${meta}</div>
        ${this._hpBar(e.hp / e.maxHp, `${Math.ceil(e.hp)} / ${e.maxHp}`, isEnemy ? 'enemy' : '')}
        <div class="sel-desc">${escapeHtml(def.blurb)}</div>
      </div></div>
      <div class="sel-bottom">${chips.join('')}</div>${queueHtml}`;
  }

  _updateSelectionPanel(force = false) {
    const html = this._selectionHtml();
    if (force || html !== this._lastPanelHtml) {
      this._lastPanelHtml = html;
      this.el.selectionContent.innerHTML = html;
    }
  }

  // -------------------------------------------------------------------------
  // Healthbars over entities
  // -------------------------------------------------------------------------
  updateHealthBars() {
    const sim = this.sim;
    const playing = sim.state.status === 'playing';
    if (!playing) {
      this.hideBars();
      return;
    }
    const present = new Set();
    const selected = new Set(this.selection);
    const place = (e, kind) => {
      present.add(e.id);
      let bar = this.barEls.get(e.id);
      if (!bar) {
        const el = document.createElement('div');
        const fill = document.createElement('div');
        fill.className = 'hp-fill';
        el.appendChild(fill);
        this.el.healthbars.appendChild(el);
        bar = { el, fill, cls: '' };
        this.barEls.set(e.id, bar);
      }
      let frac;
      let cls;
      let height;
      if (kind === 'unit') {
        const def = UNIT_DEFS[e.type];
        frac = e.hp / e.maxHp;
        cls = `hpbar ${e.team === 'enemy' ? 'enemy' : ''} ${selected.has(e.id) ? 'selected' : ''}`;
        height = def.barHeight + 0.12;
      } else if (kind === 'building') {
        const def = BUILDING_DEFS[e.type];
        const progress = e.done ? 1 : Math.max(0, Math.min(1, e.buildProgress || 0));
        frac = e.done ? e.hp / e.maxHp : progress;
        cls = `hpbar building ${e.team === 'enemy' ? 'enemy' : ''} ${!e.done ? 'under-construction' : ''} ${selected.has(e.id) ? 'selected' : ''}`;
        height = def.barHeight * (0.36 + 0.64 * progress) + 0.3;
      } else {
        const s = 0.68 + 0.32 * Math.max(0, Math.min(1, e.amount / e.maxAmount));
        frac = e.amount / e.maxAmount;
        cls = `hpbar node ${selected.has(e.id) ? 'selected' : ''}`;
        height = 2.9 * (0.8 + 0.2 * Math.max(0, Math.min(1, e.amount / e.maxAmount))) + 0.15;
      }
      const p = this.render.project(e.position.x, height, e.position.z);
      const inView = p.visible && p.x > -30 && p.x < window.innerWidth + 30 && p.y > -10 && p.y < window.innerHeight + 30;
      if (!inView) {
        bar.el.style.display = 'none';
      } else {
        bar.el.style.display = 'block';
        bar.el.style.left = `${p.x.toFixed(1)}px`;
        bar.el.style.top = `${p.y.toFixed(1)}px`;
        const pct = Math.max(0, Math.min(100, frac * 100));
        bar.fill.style.width = `${pct.toFixed(1)}%`;
        if (bar.cls !== cls) {
          bar.cls = cls;
          bar.el.className = cls;
        }
      }
    };
    for (const u of sim.units) if (!u.dead) place(u, 'unit');
    for (const b of sim.buildings) if (!b.dead) place(b, 'building');
    for (const n of sim.resourceNodes) if (n.amount > 0) place(n, 'node');
    for (const [id, bar] of Array.from(this.barEls.entries())) {
      if (!present.has(id)) {
        bar.el.remove();
        this.barEls.delete(id);
      }
    }
  }

  // -------------------------------------------------------------------------
  // Minimap
  // -------------------------------------------------------------------------
  _drawMinimap() {
    const ctx = this.mmCtx;
    const S = this.el.minimap.width;
    const k = S / WORLD_SIZE;
    ctx.clearRect(0, 0, S, S);
    const bg = ctx.createLinearGradient(0, 0, S, S);
    bg.addColorStop(0, '#0d2d35');
    bg.addColorStop(0.55, '#0a2229');
    bg.addColorStop(1, '#0b1d26');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, S, S);

    // Faint grid
    ctx.strokeStyle = 'rgba(122, 234, 215, 0.07)';
    ctx.lineWidth = 1;
    for (let g = 1; g < 6; g++) {
      const p = (g / 6) * S;
      ctx.beginPath();
      ctx.moveTo(p, 0);
      ctx.lineTo(p, S);
      ctx.moveTo(0, p);
      ctx.lineTo(S, p);
      ctx.stroke();
    }

    // Subtle lane glows
    ctx.fillStyle = 'rgba(86, 247, 210, 0.05)';
    ctx.beginPath();
    ctx.arc(11 * k, 30 * k, 9 * k, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(255, 107, 88, 0.055)';
    ctx.beginPath();
    ctx.arc(49 * k, 30 * k, 9 * k, 0, Math.PI * 2);
    ctx.fill();

    // Obstacles
    for (const o of MAP_OBSTACLES) {
      ctx.beginPath();
      ctx.arc(o.x * k, o.z * k, o.r * k, 0, Math.PI * 2);
      if (o.kind === 'pool') ctx.fillStyle = '#1d6977';
      else if (o.kind === 'spire') ctx.fillStyle = '#44407e';
      else ctx.fillStyle = '#263f48';
      ctx.fill();
    }

    // Resource nodes (diamonds)
    for (const n of this.sim.resourceNodes) {
      if (n.amount <= 0) continue;
      const x = n.position.x * k;
      const y = n.position.z * k;
      const s = Math.max(4, (0.55 + 0.4 * (n.amount / n.maxAmount)) * k);
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(Math.PI / 4);
      ctx.fillStyle = '#72ecff';
      ctx.shadowColor = '#4fdcff';
      ctx.shadowBlur = 8;
      ctx.fillRect(-s / 2, -s / 2, s, s);
      ctx.restore();
    }
    ctx.shadowBlur = 0;

    // Buildings
    const drawBuilding = (b, selected) => {
      let half;
      if (BUILDING_DEFS[b.type].role === 'hq') half = 6.2;
      else if (BUILDING_DEFS[b.type].role === 'barracks') half = 4.6;
      else half = 3.4;
      const x = b.position.x * k;
      const y = b.position.z * k;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(Math.PI / 4);
      ctx.globalAlpha = b.done ? 1 : 0.65;
      ctx.fillStyle = b.team === 'player' ? '#58f7d2' : '#ff6b58';
      ctx.strokeStyle = '#06141a';
      ctx.lineWidth = 2;
      ctx.fillRect(-half, -half, half * 2, half * 2);
      ctx.strokeRect(-half, -half, half * 2, half * 2);
      ctx.globalAlpha = 1;
      if (selected) {
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 2;
        ctx.strokeRect(-half - 2.5, -half - 2.5, half * 2 + 5, half * 2 + 5);
      }
      ctx.restore();
    };
    for (const b of this.sim.buildings) if (!b.dead) drawBuilding(b, this.selection.includes(b.id));

    // Units
    const drawUnit = (u, selected) => {
      const role = UNIT_DEFS[u.type].role;
      const r = role === 'worker' ? 2.3 : role === 'ranged' ? 2.6 : 2.9;
      const x = u.position.x * k;
      const y = u.position.z * k;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fillStyle = u.team === 'player' ? '#58f7d2' : '#ff6b58';
      ctx.fill();
      ctx.lineWidth = 1;
      ctx.strokeStyle = 'rgba(3, 12, 16, 0.9)';
      ctx.stroke();
      if (selected) {
        ctx.beginPath();
        ctx.arc(x, y, r + 2.6, 0, Math.PI * 2);
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.8;
        ctx.stroke();
      }
    };
    for (const u of this.sim.units) if (!u.dead) drawUnit(u, this.selection.includes(u.id));

    // Camera footprint
    const poly = this.render.getViewFootprint();
    if (poly.length >= 3) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, S, S);
      ctx.clip();
      ctx.beginPath();
      poly.forEach((p, i) => {
        const x = p.x * k;
        const y = p.z * k;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.closePath();
      ctx.fillStyle = 'rgba(215, 255, 247, 0.075)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(222, 255, 248, 0.86)';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.restore();
    }

    // Border vignette
    ctx.strokeStyle = 'rgba(124, 238, 217, 0.25)';
    ctx.lineWidth = 2;
    ctx.strokeRect(1, 1, S - 2, S - 2);
  }

  // -------------------------------------------------------------------------
  // Top bar & timers
  // -------------------------------------------------------------------------
  _updateTopbar() {
    const s = this.sim.state;
    let workers = 0;
    let army = 0;
    for (const u of this.sim.units) {
      if (u.team !== 'player' || u.dead) continue;
      if (UNIT_DEFS[u.type].role === 'worker') workers++;
      else army++;
    }
    this.el.resLumen.textContent = String(Math.floor(s.resources));
    this.el.resWorkers.textContent = String(workers);
    this.el.resArmy.textContent = String(army);
    this.el.waveLabel.textContent = s.wave === 0 ? 'First Cinderwake wave in' : 'Next Cinderwake wave in';
    this.el.waveTimer.textContent = formatTime(s.waveIn);
    this.el.waveCount.textContent = `Wave ${s.wave}`;
    this.el.gameClock.textContent = formatTime(s.time);
    this.el.waveReadout.classList.toggle('imminent', s.waveIn <= 10);
    this.el.minimapCoords.textContent = `${Math.round(this.render.camTarget.x)} · ${Math.round(this.render.camTarget.z)}`;
  }

  // -------------------------------------------------------------------------
  // Feedback: toasts, banner, floating text
  // -------------------------------------------------------------------------
  toast(message, kind = '') {
    this.el.toast.textContent = message;
    this.el.toast.className = 'toast ' + kind;
    this.el.toast.hidden = false;
    this.toastTimer = 2.7;
  }

  showWaveBanner(ev) {
    this.el.waveBanner.hidden = false;
    this.el.waveBanner.style.animation = 'none';
    void this.el.waveBanner.offsetWidth;
    this.el.waveBanner.style.animation = '';
    const main = this.el.waveBanner.querySelector('.wave-banner-main');
    if (main) main.textContent = `CINDERWAKE ASSAULT · WAVE ${ev.wave}`;
    if (ev.count > 0) {
      this.el.waveBannerSub.textContent = `${ev.count} raider${ev.count > 1 ? 's' : ''} marching on your ${ev.targetName}. Hold the line!`;
    } else {
      this.el.waveBannerSub.textContent = 'The Cinderwake is regrouping for the next assault.';
    }
    this.bannerTimer = 4.4;
  }

  _floatText(x, z, text, cls = '') {
    if (this.sim.state.status !== 'playing') return;
    const p = this.render.project(x, 2.2, z);
    if (!p.visible) return;
    const div = document.createElement('div');
    div.className = 'float-text ' + cls;
    div.textContent = text;
    div.style.left = `${p.x.toFixed(1)}px`;
    div.style.top = `${p.y.toFixed(1)}px`;
    this.el.healthbars.appendChild(div);
    setTimeout(() => div.remove(), 1200);
  }

  handleEvent(ev) {
    switch (ev.type) {
      case 'wave':
        this.showWaveBanner(ev);
        break;
      case 'deposit':
        if (ev.team === 'player') this._floatText(ev.x, ev.z, `+${Math.round(ev.amount)} Lumen`, 'cyan');
        break;
      case 'buildComplete':
        if (ev.team === 'player') {
          const def = BUILDING_DEFS[ev.buildingType];
          this.toast(`${def.name} is complete.`, 'good');
          this._floatText(ev.x, ev.z, def.name, '');
        }
        break;
      case 'place':
        if (ev.team === 'player') {
          const def = BUILDING_DEFS[ev.buildingType];
          this.toast(`${def.name} site placed — a Gleaner is on the way.`, '');
        }
        break;
      case 'trained':
        if (ev.team === 'player') {
          const ud = UNIT_DEFS[ev.unitType];
          this._floatText(ev.x, ev.z, `${ud.name} ready`, '');
        }
        break;
      case 'death':
        if (ev.kind === 'building') {
          const def = BUILDING_DEFS[ev.buildingType];
          if (ev.team === 'player') {
            this.toast(`Your ${def.name} was destroyed!`, 'error');
            this._floatText(ev.x, ev.z, `${def.name} lost`, 'red');
          } else {
            this.toast(`Enemy ${def.name} destroyed!`, 'good');
            this._floatText(ev.x, ev.z, 'Razed!', '');
          }
        }
        break;
      case 'depleted':
        this._floatText(ev.x, ev.z, 'Aetherbloom depleted', 'cyan');
        break;
      default:
        break;
    }
  }

  // -------------------------------------------------------------------------
  // Per-frame update
  // -------------------------------------------------------------------------
  update(dt) {
    if (this.toastTimer > 0) {
      this.toastTimer -= dt;
      if (this.toastTimer <= 0) this.el.toast.hidden = true;
    }
    if (this.bannerTimer > 0) {
      this.bannerTimer -= dt;
      if (this.bannerTimer <= 0) this.el.waveBanner.hidden = true;
    }
    if (this.sim.state.status !== 'playing') {
      this.hideBars();
      return;
    }

    this.pruneSelection();
    this._updateTopbar();

    const sig = this._commandSignature();
    if (sig !== this._lastCommandSel) this._buildCommandCard();
    else this._updateCommandDynamic();

    this.panelTimer -= dt;
    if (this.panelTimer <= 0) {
      this.panelTimer = 0.14;
      if (this.placingType) this._refreshCommandCardActive();
      this._updateSelectionPanel();
    }

    this.updateHealthBars();

    this.mapTimer -= dt;
    if (this.mapTimer <= 0) {
      this.mapTimer = 0.085;
      this._drawMinimap();
    }
  }

  _refreshAll() {
    this._updateTopbar();
    this._updateSelectionPanel(true);
    this.updateHealthBars();
    this._drawMinimap();
  }
}
