# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

A Tetris clone in vanilla JavaScript + HTML5 Canvas. No dependencies, no `package.json`, no bundler, no transpiler, no tests, no linter. README, UI strings (`PAUSA`, `Reiniciar`, `Puntuación`…) and `<html lang="es">` are in Spanish — keep new user-facing text in Spanish.

## Running

Open `index.html` directly (`start index.html` on Windows), or serve the folder statically and visit `http://localhost:8000`:

```bash
python -m http.server 8000
# or: npx serve .
```

There is no build step; reload the browser to see changes.

## Architecture

Three files: `index.html` (DOM + two canvases + overlay), `style.css` (dark theme), `game.js` (all logic, loaded as a classic `<script>` at the end of `<body>`, not a module).

Key points in `game.js` that span several functions:

- **Piece type = color index = cell value.** `PIECES[i]` and `COLORS[i]` are parallel arrays indexed 1–8 (index 0 is `null`; 8 is the "tuerca", a 3×3 ring with an empty center). Each shape matrix stores its type index in its filled cells, so `merge()` copies those values straight into `board`, and the active skin's `drawBlock` looks up the color from the cell value in its own palette (`COLORS` is only the Retro palette; see **Skins**). Adding or reordering pieces requires keeping both arrays aligned, and `randomPiece()` picks uniformly from types `1..NORMAL_PIECES`. Types after that are power-ups: index 9 is the Bomba (`BOMB`, a 1×1 shape), which only appears when `clearLines()` crosses a multiple of `POWERUP_EVERY` lines (sets `pendingPowerup`, consumed by `spawn()` when choosing `next`). `lockPiece()` routes a bomb to `explode()` (clears the 3×3 around it, no gravity, sets `explosion` for a short flash in `draw()`) instead of `merge()`/`clearLines()`; each skin draws `BOMB` recognizably (a circle with a fuse; a sprite in Pixel art).
- **Skins:** the `// ---- Skins ----` block defines `SKINS[name] = { colors, drawBlock(context, x, y, colorIndex, size, alpha) }` for `retro` (the original look; its `colors` is the global `COLORS`), `neon`, `pastel` and `pixel`. Each skin's `colors` must follow the same 1–9 index order as `PIECES`, and each skin draws `BOMB` its own way. The global `drawBlock()` only wraps the active skin's `drawBlock` in `save()`/`restore()` (so `globalAlpha`, `shadowBlur`, `lineWidth` never leak between blocks). `setSkin()` validates the name, stores it in `localStorage` (`skin`), sets `data-skin` on `<html>` and re-reads `--grid`/`--ghost-alpha`, redrawing like `setTheme()`. Canvas background and grid per skin live in `style.css` as `[data-skin=…]` overrides (placed after `[data-theme="light"]` so they win; Neon forces black).
- **All game state is module-level `let` globals** (`board`, `current`, `next`, `score`, `lines`, `level`, `paused`, `gameOver`, `dropInterval`, `dropAccum`, `lastTime`, `animId`), reset in `init()`. The restart button calls `init()` directly.
- **Game loop:** `loop()` runs on `requestAnimationFrame`, accumulates `dt` into `dropAccum`, and drops the piece one row (or calls `lockPiece()`) when it exceeds `dropInterval`. It reschedules itself at the end unless `gameOver` or `paused` is set (needed because `endGame()` can run from inside `loop()`, where `cancelAnimationFrame(animId)` can't cancel the frame already executing); pausing/ending from key handlers also calls `cancelAnimationFrame(animId)`.
- **Locking pipeline:** `lockPiece()` → `merge()` → `clearLines()` (updates lines/score/level/`dropInterval`) → `spawn()` (promotes `next` to `current`; if the new piece collides immediately, `endGame()`).
- **Collision:** `collide(shape, x, y)` treats cells with `y < 0` as free (pieces spawn at `y = 0`; there are no hidden rows above the board). Rotation (`tryRotate`) uses `rotateCW` plus simple horizontal kicks `[0, -1, 1, -2, 2]` — not SRS.
- **Rendering:** `draw()` redraws grid → locked board → ghost piece (`ghostY()`, alpha 0.2) → current piece every frame. The next-piece preview (`drawNext()`) is only redrawn on `spawn()`. HUD text is updated via `updateHUD()`, called from the keydown handler and from scoring paths.
- **Canvas size is coupled to constants:** `<canvas id="board">` in `index.html` must be `COLS × BLOCK` by `ROWS × BLOCK` (300×600). The preview canvas is 120×120 and `drawNext()` assumes a 4×4 grid of 30px cells.
