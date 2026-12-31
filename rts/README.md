# EMBERGLASS — Siege of the Sunken Vale

An original, fully playable 3D real-time strategy skirmish built with plain HTML, CSS, and
ES modules. Everything is static: models, terrain, and effects are generated procedurally with
Three.js, and all sound effects are synthesized at runtime with the Web Audio API. No build
step, no downloaded assets, no image or audio files.

## Run

Serve this folder over HTTP (ES modules need a web server) and open `index.html`:

```bash
cd rts
python3 -m http.server 8080
# then open http://localhost:8080/
```

Three.js (`0.170.0`) is loaded from jsDelivr via an import map in `index.html`, so an internet
connection is required on first load.

## How to play

- **Goal** — Protect your Heartwood and destroy the Cinder Core. The Cinderwake sends its first
  assault wave at 1:30 and fresh waves every 36 seconds after that.
- **Economy** — Select Gleaners and right-click blue aetherbloom crystals to harvest Lumen.
  Gleaners automatically carry up to 12 Lumen back to the nearest Heartwood.
- **Build** — With Gleaner(s) selected, use the command card (or keys `1`–`4`) to place a
  **Grovehall** (130 Lumen, trains Thornlings and Prismcasters) or a **Sunspire** (95 Lumen,
  defensive tower). Left-click the ground to build, right-click or `Esc` to cancel. The chosen
  Gleaner walks over and constructs the site; construction speed scales with extra Gleaners.
- **Train** — Select your Heartwood (Gleaners) or Grovehall (Thornlings, Prismcasters) and click
  a unit button. Queue up to five units per structure.
- **Fight** — Right-click an enemy unit or structure to attack it. Right-click ground to move;
  hold `Ctrl` (or `Alt`) while right-clicking to attack-move. Units fight back automatically when
  attacked or when enemies come into range.

### Controls

| Input | Action |
| --- | --- |
| Left-click | Select a unit, structure, or crystal |
| Left-drag | Box-select your units |
| Shift + click | Add / remove from selection |
| Right-click | Move · attack · gather (context-sensitive) |
| Ctrl/Alt + right-click | Attack-move to a location |
| `W A S D` / arrow keys | Pan the camera |
| Push screen edge | Pan the camera |
| Mouse wheel | Zoom |
| `1` – `4` | Trigger command-card slots |
| Minimap | Left-click / drag to look, right-click to move selected units |
| `Esc` | Cancel placement / clear selection |
| `Space` | Jump camera to your Heartwood |
| `M` | Toggle sound |

### Units & structures

| Verdant Chorus (player) | Cost | Time | Notes |
| --- | --- | --- | --- |
| Gleaner | 50 | 5 s | Worker; harvests and constructs |
| Thornling | 70 | 8 s | Melee guardian |
| Prismcaster | 105 | 12 s | Ranged mystic |
| Heartwood | — | — | Headquarters and Lumen drop-off (starts built) |
| Grovehall | 130 | 10 s | Trains Thornlings and Prismcasters |
| Sunspire | 95 | 9 s | Defensive tower |

The Cinderwake mirror this roster with Cinderhusks, Ashfangs, Pyrelings, the Cinder Core,
War Roost, and Ember Spire.

## Code layout

| File | Responsibility |
| --- | --- |
| `index.html` | Page structure, import map, start/HUD/end overlays, SVG icons |
| `styles.css` | All UI styling and layout |
| `js/config.js` | Definitions, balance constants, map obstacles, layout, RNG helpers |
| `js/sim.js` | Deterministic fixed-tick simulation: nav/A*, gathering, building, training, combat, waves, AI, win/lose |
| `js/render.js` | Three.js scene, procedural models, effects, health bars, minimap helpers, picking |
| `js/audio.js` | Synthesized Web Audio sound effects and ambient music bed |
| `js/ui.js` | HUD, selection panel, command card, minimap, placement ghost, overlays |
| `js/main.js` | Input handling, camera pan/zoom, selection, right-click context orders, loop, `window.game` |

### `window.game` API

`window.game` is exposed once the page loads. It is used by the UI and is also handy for
scripting or automated checks:

- `game.state` — `{ status: 'menu' | 'playing' | 'victory' | 'defeat', resources, enemyResources, time, wave, nextWaveTime, ... }`
- `game.units` — live array of `{ id, type, team, hp, maxHp, position: { x, z }, order, ... }`
- `game.buildings` — live array of `{ id, type, team, hp, maxHp, position, done, queue, ... }`
- `game.resourceNodes` — live array of `{ id, position, amount, maxAmount, radius }`
- `game.worldToScreen(x, z)` / `game.project(x, y, z)` — page-pixel coordinates
- `game.step(seconds)` — advance the simulation deterministically without rendering
- `game.start()`, `game.restart()`
- `game.select(ids)`, `game.getSelection()`, `game.issueOrder(order, payload)`
- `game.moveSelected(x, z)`, `game.attackSelected(id)`, `game.attackMoveSelected(x, z)`, `game.gatherSelected(nodeId)`
- `game.placeBuilding(type, x, z, workerId)`, `game.queueTrain(buildingId, unitType)`
- `game.setPlacement(type)`, `game.drainEvents()`, `game.centerCamera(x, z, dist)`, `game.getCamera()`

The simulation runs a fixed `0.05 s` timestep, so `game.step()` always produces the same result
for the same seed and inputs.
