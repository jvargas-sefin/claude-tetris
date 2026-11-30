'use strict';

const COLS = 10;
const ROWS = 20;
const BLOCK = 30;

const COLORS = [
  null,
  '#4dd0e1', // I - cyan
  '#ffd54f', // O - yellow
  '#ba68c8', // T - purple
  '#81c784', // S - green
  '#e57373', // Z - red
  '#90caf9', // J - light blue
  '#ffb74d', // L - orange
  '#b0bec5', // N - tuerca (gris metálico)
  '#ff5252', // B - bomba (power-up)
];

const PIECES = [
  null,
  [[0,0,0,0],[1,1,1,1],[0,0,0,0],[0,0,0,0]], // I
  [[2,2],[2,2]],                               // O
  [[0,3,0],[3,3,3],[0,0,0]],                  // T
  [[0,4,4],[4,4,0],[0,0,0]],                  // S
  [[5,5,0],[0,5,5],[0,0,0]],                  // Z
  [[6,0,0],[6,6,6],[0,0,0]],                  // J
  [[0,0,7],[7,7,7],[0,0,0]],                  // L
  [[8,8,8],[8,0,8],[8,8,8]],                  // N - tuerca (hueco central)
  [[9]],                                       // B - bomba (power-up, no sale al azar)
];

const NORMAL_PIECES = 8;   // tipos 1..8 salen al azar; los de después son power-ups
const BOMB = 9;
const POWERUP_EVERY = 5;   // líneas entre power-ups
const EXPLOSION_MS = 300;

const LINE_SCORES = [0, 100, 300, 500, 800];

const canvas = document.getElementById('board');
const ctx = canvas.getContext('2d');
const nextCanvas = document.getElementById('next-canvas');
const nextCtx = nextCanvas.getContext('2d');
const scoreEl = document.getElementById('score');
const linesEl = document.getElementById('lines');
const levelEl = document.getElementById('level');
const overlay = document.getElementById('overlay');
const overlayTitle = document.getElementById('overlay-title');
const overlayScore = document.getElementById('overlay-score');
const restartBtn = document.getElementById('restart-btn');
const themeBtn = document.getElementById('theme-toggle');

// Colores del canvas que dependen del tema (se leen de las variables CSS)
let gridColor = '#22222e';
let ghostAlpha = 0.2;

let board, current, next, score, lines, level, paused, gameOver, lastTime, dropAccum, dropInterval, animId;
let nextPowerupAt, pendingPowerup, explosion;
let combo, maxCombo;     // bloqueos consecutivos que limpian líneas (ver Records)
let started = false;     // false mientras se muestra la pantalla de inicio

function createBoard() {
  return Array.from({ length: ROWS }, () => new Array(COLS).fill(0));
}

function makePiece(type) {
  const shape = PIECES[type].map(row => [...row]);
  return { type, shape, x: Math.floor(COLS / 2) - Math.floor(shape[0].length / 2), y: 0 };
}

function randomPiece() {
  return makePiece(Math.floor(Math.random() * NORMAL_PIECES) + 1);
}

function collide(shape, ox, oy) {
  for (let r = 0; r < shape.length; r++) {
    for (let c = 0; c < shape[r].length; c++) {
      if (!shape[r][c]) continue;
      const nx = ox + c;
      const ny = oy + r;
      if (nx < 0 || nx >= COLS || ny >= ROWS) return true;
      if (ny >= 0 && board[ny][nx]) return true;
    }
  }
  return false;
}

function rotateCW(shape) {
  const rows = shape.length, cols = shape[0].length;
  const result = Array.from({ length: cols }, () => new Array(rows).fill(0));
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++)
      result[c][rows - 1 - r] = shape[r][c];
  return result;
}

function tryRotate() {
  const rotated = rotateCW(current.shape);
  const kicks = [0, -1, 1, -2, 2];
  for (const kick of kicks) {
    if (!collide(rotated, current.x + kick, current.y)) {
      current.shape = rotated;
      current.x += kick;
      return;
    }
  }
}

function merge() {
  for (let r = 0; r < current.shape.length; r++)
    for (let c = 0; c < current.shape[r].length; c++)
      if (current.shape[r][c])
        board[current.y + r][current.x + c] = current.shape[r][c];
}

function speedForLevel(lvl) {
  return Math.max(100, 1000 - (lvl - 1) * 90);
}

function clearLines() {
  let cleared = 0;
  for (let r = ROWS - 1; r >= 0; r--) {
    if (board[r].every(v => v !== 0)) {
      board.splice(r, 1);
      board.unshift(new Array(COLS).fill(0));
      cleared++;
      r++;
    }
  }
  if (cleared) {
    lines += cleared;
    while (lines >= nextPowerupAt) {
      pendingPowerup = true;
      nextPowerupAt += POWERUP_EVERY;
    }
    score += (LINE_SCORES[cleared] || 0) * level;
    level = Math.max(gameStartLevel, Math.floor(lines / 10) + 1);
    dropInterval = speedForLevel(level);
    updateHUD();
  }
  combo = cleared ? combo + 1 : 0;
  maxCombo = Math.max(maxCombo, combo);
}

function ghostY() {
  let gy = current.y;
  while (!collide(current.shape, current.x, gy + 1)) gy++;
  return gy;
}

function hardDrop() {
  const gy = ghostY();
  score += (gy - current.y) * 2;
  current.y = gy;
  lockPiece();
}

function softDrop() {
  if (!collide(current.shape, current.x, current.y + 1)) {
    current.y++;
    score += 1;
    updateHUD();
  } else {
    lockPiece();
  }
}

function explode(cx, cy) {
  let destroyed = 0;
  for (let r = cy - 1; r <= cy + 1; r++) {
    for (let c = cx - 1; c <= cx + 1; c++) {
      if (r < 0 || r >= ROWS || c < 0 || c >= COLS) continue;
      if (board[r][c]) {
        board[r][c] = 0;
        destroyed++;
      }
    }
  }
  score += destroyed * 20 * level;
  explosion = { x: cx, y: cy, t: performance.now() };
  updateHUD();
}

function lockPiece() {
  if (current.type === BOMB) {
    explode(current.x, current.y);
    combo = 0; // la bomba no limpia líneas: rompe el combo
  } else {
    merge();
    clearLines();
  }
  spawn();
}

function spawn() {
  current = next;
  next = pendingPowerup ? makePiece(BOMB) : randomPiece();
  pendingPowerup = false;
  if (collide(current.shape, current.x, current.y)) {
    endGame();
  }
  drawNext();
}

function updateHUD() {
  scoreEl.textContent = score.toLocaleString();
  linesEl.textContent = lines;
  levelEl.textContent = level;
}

// ---- Skins ----
// Cada skin define su paleta (mismo orden de índices 1–9 que PIECES) y cómo
// dibujar un bloque. drawBlock() envuelve la llamada en save()/restore() para
// que globalAlpha, sombras o lineWidth nunca se filtren al siguiente bloque.
// El fondo y la rejilla de cada skin viven en style.css ([data-skin="..."]).

function roundRectPath(context, x, y, w, h, r) {
  context.beginPath();
  if (typeof context.roundRect === 'function') {
    context.roundRect(x, y, w, h, r);
    return;
  }
  context.moveTo(x + r, y);
  context.arcTo(x + w, y, x + w, y + h, r);
  context.arcTo(x + w, y + h, x, y + h, r);
  context.arcTo(x, y + h, x, y, r);
  context.arcTo(x, y, x + w, y, r);
  context.closePath();
}

// Bomba pixel art: 10×10 "píxeles" (. vacío, B cuerpo, H brillo, F mecha, S chispa)
const PIXEL_BOMB = [
  '.......S..',
  '......F.S.',
  '.....F....',
  '...BBBB...',
  '..BBBBBB..',
  '.BHBBBBBB.',
  '.BHBBBBBB.',
  '.BBBBBBBB.',
  '..BBBBBB..',
  '...BBBB...',
];

const SKINS = {
  retro: {
    colors: COLORS,
    drawBlock(context, x, y, colorIndex, size) {
      const color = this.colors[colorIndex];
      if (colorIndex === BOMB) {
        const cx = x * size + size / 2;
        const cy = y * size + size / 2 + 2;
        const rad = size / 2 - 4;
        context.fillStyle = color;
        context.beginPath();
        context.arc(cx, cy, rad, 0, Math.PI * 2);
        context.fill();
        // brillo
        context.fillStyle = 'rgba(255,255,255,0.35)';
        context.beginPath();
        context.arc(cx - rad / 3, cy - rad / 3, rad / 3, 0, Math.PI * 2);
        context.fill();
        // mecha
        context.strokeStyle = '#ffd54f';
        context.lineWidth = 2;
        context.beginPath();
        context.moveTo(cx + rad * 0.5, cy - rad * 0.8);
        context.lineTo(cx + rad * 0.9, cy - rad * 1.3);
        context.stroke();
        return;
      }
      context.fillStyle = color;
      context.fillRect(x * size + 1, y * size + 1, size - 2, size - 2);
      // highlight
      context.fillStyle = 'rgba(255,255,255,0.12)';
      context.fillRect(x * size + 1, y * size + 1, size - 2, 4);
    },
  },

  neon: {
    colors: [
      null,
      '#00f0ff', // I
      '#fff200', // O
      '#d400ff', // T
      '#39ff14', // S
      '#ff1744', // Z
      '#2979ff', // J
      '#ff9100', // L
      '#e0e0ff', // N - tuerca
      '#ff2d95', // B - bomba
    ],
    drawBlock(context, x, y, colorIndex, size, alpha) {
      const color = this.colors[colorIndex];
      context.shadowColor = color;
      context.shadowBlur = size / 3;
      context.strokeStyle = color;
      context.lineWidth = 2;
      if (colorIndex === BOMB) {
        const cx = x * size + size / 2;
        const cy = y * size + size / 2 + 2;
        const rad = size / 2 - 5;
        context.fillStyle = color;
        context.globalAlpha = alpha * 0.35;
        context.beginPath();
        context.arc(cx, cy, rad, 0, Math.PI * 2);
        context.fill();
        context.globalAlpha = alpha;
        context.stroke();
        // mecha y chispa
        context.strokeStyle = '#fff200';
        context.shadowColor = '#fff200';
        context.beginPath();
        context.moveTo(cx + rad * 0.6, cy - rad * 0.8);
        context.lineTo(cx + rad * 1.0, cy - rad * 1.4);
        context.stroke();
        context.fillStyle = '#ffffff';
        context.beginPath();
        context.arc(cx + rad * 1.0, cy - rad * 1.4, 2, 0, Math.PI * 2);
        context.fill();
        return;
      }
      const px = x * size + 3;
      const py = y * size + 3;
      const s = size - 6;
      context.fillStyle = color;
      context.globalAlpha = alpha * 0.25;
      context.fillRect(px, py, s, s);
      context.globalAlpha = alpha;
      context.strokeRect(px, py, s, s);
    },
  },

  pastel: {
    colors: [
      null,
      '#a8e6ef', // I
      '#fdf0a6', // O
      '#d7b8f3', // T
      '#b8e8c0', // S
      '#f7b7c3', // Z
      '#b5cdf8', // J
      '#fdd1a8', // L
      '#d6dbe3', // N - tuerca
      '#f49ab0', // B - bomba
    ],
    drawBlock(context, x, y, colorIndex, size) {
      const color = this.colors[colorIndex];
      if (colorIndex === BOMB) {
        const cx = x * size + size / 2;
        const cy = y * size + size / 2 + 2;
        const rad = size / 2 - 4;
        context.fillStyle = color;
        context.beginPath();
        context.arc(cx, cy, rad, 0, Math.PI * 2);
        context.fill();
        context.strokeStyle = 'rgba(120,70,90,0.45)';
        context.lineWidth = 1.5;
        context.stroke();
        // brillo
        context.fillStyle = 'rgba(255,255,255,0.6)';
        context.beginPath();
        context.arc(cx - rad / 3, cy - rad / 3, rad / 4, 0, Math.PI * 2);
        context.fill();
        // mecha curva
        context.strokeStyle = '#c9a26b';
        context.lineWidth = 2;
        context.lineCap = 'round';
        context.beginPath();
        context.moveTo(cx + rad * 0.5, cy - rad * 0.8);
        context.quadraticCurveTo(cx + rad * 1.1, cy - rad * 1.0, cx + rad * 0.9, cy - rad * 1.4);
        context.stroke();
        return;
      }
      const inset = 2;
      roundRectPath(context, x * size + inset, y * size + inset, size - inset * 2, size - inset * 2, size / 5);
      context.fillStyle = color;
      context.fill();
      context.strokeStyle = 'rgba(0,0,0,0.08)';
      context.lineWidth = 1;
      context.stroke();
      // brillo suave
      context.fillStyle = 'rgba(255,255,255,0.45)';
      roundRectPath(context, x * size + inset + 3, y * size + inset + 3, size / 2.5, size / 6, size / 12);
      context.fill();
    },
  },

  pixel: {
    colors: [
      null,
      '#3cbcfc', // I
      '#f8d878', // O
      '#b53bd8', // T
      '#58d854', // S
      '#e83c3c', // Z
      '#4c6cf8', // J
      '#fc9838', // L
      '#a4a4a4', // N - tuerca
      '#6c6c80', // B - bomba (cuerpo, claro para verse sobre fondo oscuro)
    ],
    drawBlock(context, x, y, colorIndex, size) {
      const color = this.colors[colorIndex];
      const p = size / 10; // tamaño de un "píxel" del sprite
      const ox = x * size;
      const oy = y * size;
      if (colorIndex === BOMB) {
        const palette = { B: color, H: '#d0d0e0', F: '#c88c3c', S: '#fcd800' };
        for (let r = 0; r < 10; r++)
          for (let c = 0; c < 10; c++) {
            const ch = PIXEL_BOMB[r][c];
            if (ch === '.') continue;
            context.fillStyle = palette[ch];
            context.fillRect(ox + c * p, oy + r * p, p, p);
          }
        return;
      }
      context.fillStyle = color;
      context.fillRect(ox, oy, size, size);
      // biselado: luz arriba/izquierda, sombra abajo/derecha
      context.fillStyle = 'rgba(255,255,255,0.45)';
      context.fillRect(ox, oy, size, p);
      context.fillRect(ox, oy, p, size);
      context.fillStyle = 'rgba(0,0,0,0.35)';
      context.fillRect(ox, oy + size - p, size, p);
      context.fillRect(ox + size - p, oy, p, size);
      // textura de píxeles (patrón fijo)
      for (let r = 1; r < 9; r++)
        for (let c = 1; c < 9; c++) {
          const v = (r * 7 + c * 3) % 9;
          if (v === 0) context.fillStyle = 'rgba(255,255,255,0.25)';
          else if (v === 4) context.fillStyle = 'rgba(0,0,0,0.18)';
          else continue;
          context.fillRect(ox + c * p, oy + r * p, p, p);
        }
    },
  },
};

const DEFAULT_SKIN = 'retro';
const skinSelect = document.getElementById('skin-select');
let skin = SKINS[DEFAULT_SKIN];

function isValidSkin(name) {
  return typeof name === 'string' && Object.prototype.hasOwnProperty.call(SKINS, name);
}

// Delega en el skin activo; save()/restore() aísla alpha/sombras entre bloques.
function drawBlock(context, x, y, colorIndex, size, alpha) {
  if (!colorIndex) return;
  const a = alpha ?? 1;
  context.save();
  context.globalAlpha = a;
  skin.drawBlock(context, x, y, colorIndex, size, a);
  context.restore();
}

function setSkin(name) {
  if (!isValidSkin(name)) name = DEFAULT_SKIN;
  skin = SKINS[name];
  document.documentElement.dataset.skin = name;
  if (skinSelect) skinSelect.value = name;
  try { localStorage.setItem('skin', name); } catch (e) {}
  // la rejilla (--grid) cambia con el skin; se relee como en setTheme()
  const styles = getComputedStyle(document.documentElement);
  gridColor = styles.getPropertyValue('--grid').trim() || gridColor;
  ghostAlpha = parseFloat(styles.getPropertyValue('--ghost-alpha')) || ghostAlpha;
  if (current && next) {
    drawNext();
    draw(); // necesario si el juego está en pausa o terminado (loop cancelado)
  }
}

if (skinSelect) {
  skinSelect.addEventListener('change', () => {
    setSkin(skinSelect.value);
    skinSelect.blur(); // evita que las flechas cambien el skin durante la partida
  });
  // Si el select conserva el foco (Escape, mismo valor, Tab), las teclas de
  // juego no deben cambiar el skin: se anula su acción por defecto y se quita
  // el foco; el evento sigue subiendo hasta el keydown del documento.
  skinSelect.addEventListener('keydown', e => {
    if (paused || gameOver) return;
    if (e.code.startsWith('Arrow') || e.code === 'Space') {
      e.preventDefault();
      skinSelect.blur();
    }
  });
}

let savedSkin = DEFAULT_SKIN;
try { savedSkin = localStorage.getItem('skin'); } catch (e) {}
setSkin(savedSkin);
// ---- fin Skins ----

function drawGrid() {
  ctx.strokeStyle = gridColor;
  ctx.lineWidth = 0.5;
  for (let c = 1; c < COLS; c++) {
    ctx.beginPath();
    ctx.moveTo(c * BLOCK, 0);
    ctx.lineTo(c * BLOCK, ROWS * BLOCK);
    ctx.stroke();
  }
  for (let r = 1; r < ROWS; r++) {
    ctx.beginPath();
    ctx.moveTo(0, r * BLOCK);
    ctx.lineTo(COLS * BLOCK, r * BLOCK);
    ctx.stroke();
  }
}

function draw() {
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  drawGrid();

  // board
  for (let r = 0; r < ROWS; r++)
    for (let c = 0; c < COLS; c++)
      drawBlock(ctx, c, r, board[r][c], BLOCK);

  // ghost
  const gy = ghostY();
  for (let r = 0; r < current.shape.length; r++)
    for (let c = 0; c < current.shape[r].length; c++)
      if (current.shape[r][c])
        drawBlock(ctx, current.x + c, gy + r, current.shape[r][c], BLOCK, ghostAlpha);

  // current piece
  for (let r = 0; r < current.shape.length; r++)
    for (let c = 0; c < current.shape[r].length; c++)
      drawBlock(ctx, current.x + c, current.y + r, current.shape[r][c], BLOCK);

  // destello de la explosión
  if (explosion) {
    const elapsed = performance.now() - explosion.t;
    if (elapsed < EXPLOSION_MS) {
      ctx.globalAlpha = 0.7 * (1 - elapsed / EXPLOSION_MS);
      ctx.fillStyle = '#ff9800';
      ctx.fillRect((explosion.x - 1) * BLOCK, (explosion.y - 1) * BLOCK, 3 * BLOCK, 3 * BLOCK);
      ctx.globalAlpha = 1;
    } else {
      explosion = null;
    }
  }
}

function drawNext() {
  const NB = 30;
  nextCtx.clearRect(0, 0, nextCanvas.width, nextCanvas.height);
  const shape = next.shape;
  const offX = Math.floor((4 - shape[0].length) / 2);
  const offY = Math.floor((4 - shape.length) / 2);
  for (let r = 0; r < shape.length; r++)
    for (let c = 0; c < shape[r].length; c++)
      drawBlock(nextCtx, offX + c, offY + r, shape[r][c], NB);
}

function endGame() {
  gameOver = true;
  cancelAnimationFrame(animId);
  overlayTitle.textContent = 'GAME OVER';
  overlayScore.textContent = `Puntuación: ${score.toLocaleString()}`;
  overlay.classList.remove('hidden');
  showGameOverRecords();
}

function loop(ts) {
  const dt = ts - lastTime;
  lastTime = ts;
  dropAccum += dt;
  if (dropAccum >= dropInterval) {
    dropAccum = 0;
    if (!collide(current.shape, current.x, current.y + 1)) {
      current.y++;
    } else {
      lockPiece();
    }
  }
  draw();
  if (gameOver || paused) return; // no reprogramar: endGame() no puede cancelar el frame en curso
  animId = requestAnimationFrame(loop);
}

function setTheme(theme) {
  const isLight = theme === 'light';
  document.documentElement.dataset.theme = isLight ? 'light' : 'dark';
  try { localStorage.setItem('theme', isLight ? 'light' : 'dark'); } catch (e) {}
  const styles = getComputedStyle(document.documentElement);
  gridColor = styles.getPropertyValue('--grid').trim() || gridColor;
  ghostAlpha = parseFloat(styles.getPropertyValue('--ghost-alpha')) || ghostAlpha;
  themeBtn.textContent = isLight ? 'Modo oscuro' : 'Modo claro';
  themeBtn.setAttribute('aria-checked', String(isLight));
  if (current && next) {
    drawNext();
    draw(); // necesario si el juego está en pausa o terminado (loop cancelado)
  }
}

// ---- Menú de pausa ----
const MAX_START_LEVEL = 10;
const pauseMenu = document.getElementById('pause-menu');
const pauseResumeBtn = document.getElementById('pause-resume');
const pauseRestartBtn = document.getElementById('pause-restart');
const pauseControlsBtn = document.getElementById('pause-controls-toggle');
const pauseControls = document.getElementById('pause-controls');
const startLevelSelect = document.getElementById('start-level');

let startLevel = 1;       // elegido en el menú; se aplica al reiniciar
let gameStartLevel = 1;   // nivel con el que empezó la partida actual (suelo de `level`)
try {
  const saved = parseInt(localStorage.getItem('startLevel'), 10);
  if (saved >= 1 && saved <= MAX_START_LEVEL) startLevel = saved;
} catch (e) {}

// Tras reanudar, una tecla que ya estaba pulsada no debe seguir repitiendo:
// se ignoran sus eventos con e.repeat hasta que se vuelva a pulsar.
let repeatGuard = false;
const freshKeys = new Set();

for (let i = 1; i <= MAX_START_LEVEL; i++) {
  const opt = document.createElement('option');
  opt.value = String(i);
  opt.textContent = String(i);
  startLevelSelect.appendChild(opt);
}
startLevelSelect.value = String(startLevel);

function openPauseMenu() {
  paused = true;
  cancelAnimationFrame(animId);
  pauseMenu.hidden = false;
  pauseResumeBtn.focus();
}

function closePauseMenu() {
  if (pauseMenu.contains(document.activeElement)) document.activeElement.blur();
  pauseMenu.hidden = true;
  pauseControls.hidden = true;
  pauseControlsBtn.setAttribute('aria-expanded', 'false');
  pauseControlsBtn.textContent = 'Ver controles';
  repeatGuard = true;
  freshKeys.clear();
}

function resumeGame() {
  if (!paused || gameOver) return;
  closePauseMenu();
  paused = false;
  dropAccum = 0;
  lastTime = performance.now();
  loop(lastTime);
}

function togglePause() {
  if (gameOver) return;
  if (paused) resumeGame();
  else openPauseMenu();
}

function trapPauseFocus(e) {
  const items = [...pauseMenu.querySelectorAll('button, select')]
    .filter(el => !el.disabled && !el.closest('[hidden]'));
  if (!items.length) return;
  const first = items[0];
  const last = items[items.length - 1];
  const active = document.activeElement;
  if (!pauseMenu.contains(active)) {
    e.preventDefault();
    (e.shiftKey ? last : first).focus();
  } else if (e.shiftKey && active === first) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && active === last) {
    e.preventDefault();
    first.focus();
  }
}

// Devuelve true si la pausa gestiona la tecla y no debe llegar al juego.
function handlePauseKey(e) {
  if (e.code === 'KeyP' || e.code === 'Escape') {
    e.preventDefault();
    if (!e.repeat) togglePause(); // no hace nada si la partida terminó
    return true;
  }
  if (paused) {
    if (e.key === 'Tab') trapPauseFocus(e);
    return true; // Tab/Enter/Space actúan sobre el menú, nunca sobre la pieza
  }
  if (repeatGuard) {
    if (!e.repeat) freshKeys.add(e.code);
    else if (!freshKeys.has(e.code)) return true;
  }
  return false;
}

pauseResumeBtn.addEventListener('click', () => {
  pauseResumeBtn.blur();
  resumeGame();
});

pauseRestartBtn.addEventListener('click', () => {
  pauseRestartBtn.blur();
  init();
});

pauseControlsBtn.addEventListener('click', () => {
  const open = pauseControls.hidden;
  pauseControls.hidden = !open;
  pauseControlsBtn.setAttribute('aria-expanded', String(open));
  pauseControlsBtn.textContent = open ? 'Ocultar controles' : 'Ver controles';
});

startLevelSelect.addEventListener('change', () => {
  const v = parseInt(startLevelSelect.value, 10);
  if (v >= 1 && v <= MAX_START_LEVEL) startLevel = v;
  try { localStorage.setItem('startLevel', String(startLevel)); } catch (e) {}
});

function init() {
  board = createBoard();
  score = 0;
  lines = 0;
  level = gameStartLevel = startLevel;
  paused = false;
  gameOver = false;
  dropInterval = speedForLevel(level);
  dropAccum = 0;
  lastTime = performance.now();
  nextPowerupAt = POWERUP_EVERY;
  pendingPowerup = false;
  explosion = null;
  combo = 0;
  maxCombo = 0;
  started = true;
  hideRecordsUI();
  next = randomPiece();
  spawn();
  updateHUD();
  overlay.classList.add('hidden');
  closePauseMenu();
  cancelAnimationFrame(animId);
  animId = requestAnimationFrame(loop);
}

document.addEventListener('keydown', e => {
  if (isTypingTarget(e.target)) return; // no capturar teclas mientras se escribe el nombre
  if (!started) return;                 // pantalla de inicio: aún no hay partida
  if (handlePauseKey(e)) return;
  if (paused || gameOver) return;
  switch (e.code) {
    case 'ArrowLeft':
      if (!collide(current.shape, current.x - 1, current.y)) current.x--;
      break;
    case 'ArrowRight':
      if (!collide(current.shape, current.x + 1, current.y)) current.x++;
      break;
    case 'ArrowDown':
      softDrop();
      break;
    case 'ArrowUp':
    case 'KeyX':
      tryRotate();
      break;
    case 'Space':
      e.preventDefault();
      hardDrop();
      break;
  }
  updateHUD();
});

restartBtn.addEventListener('click', init);

themeBtn.addEventListener('click', () => {
  setTheme(document.documentElement.dataset.theme === 'light' ? 'dark' : 'light');
  themeBtn.blur(); // evita que Space/Enter activen el botón durante la partida
});

let savedTheme = 'dark';
try { savedTheme = localStorage.getItem('theme') === 'light' ? 'light' : 'dark'; } catch (e) {}
setTheme(savedTheme);

// ---- Records ----
// Top 5 en localStorage bajo RECORDS_KEY con la forma
//   { top: [{ nombre, puntuacion, lineas, combo, fecha }], mejorCombo, maxLineas }
// mejorCombo/maxLineas son históricos de todas las partidas (entren o no en el top).
// Una puntuación de 0 nunca entra en la tabla.

const RECORDS_KEY = 'tetris-records';
const MAX_RECORDS = 5;
const MAX_NAME = 12;

const startScreen = document.getElementById('start-screen');
const startTable = document.getElementById('start-table');
const bestComboEl = document.getElementById('best-combo');
const bestLinesEl = document.getElementById('best-lines');
const playBtn = document.getElementById('play-btn');
const clearRecordsBtn = document.getElementById('clear-records-btn');
const clearConfirm = document.getElementById('clear-confirm');
const clearYesBtn = document.getElementById('clear-yes-btn');
const clearNoBtn = document.getElementById('clear-no-btn');
const gameoverRecords = document.getElementById('gameover-records');
const gameoverStats = document.getElementById('gameover-stats');
const gameoverTable = document.getElementById('gameover-table');
const nameForm = document.getElementById('name-form');
const nameInput = document.getElementById('name-input');
const menuBtn = document.getElementById('menu-btn');

let pendingRecord = null; // registro de la partida terminada, a la espera de nombre

function isTypingTarget(el) {
  return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable);
}

function toCount(v) {
  return Number.isFinite(v) && v >= 0 ? Math.floor(v) : null;
}

function sanitizeRecord(r) {
  if (!r || typeof r !== 'object') return null;
  const puntuacion = toCount(r.puntuacion);
  const lineas = toCount(r.lineas);
  const comboR = toCount(r.combo);
  if (typeof r.nombre !== 'string' || !puntuacion || lineas === null || comboR === null) return null;
  const fecha = typeof r.fecha === 'string' ? r.fecha : '';
  return { nombre: r.nombre.slice(0, MAX_NAME), puntuacion, lineas, combo: comboR, fecha };
}

function emptyRecords() {
  return { top: [], mejorCombo: 0, maxLineas: 0 };
}

function loadRecords() {
  let data;
  try {
    data = JSON.parse(localStorage.getItem(RECORDS_KEY));
  } catch (e) {
    return emptyRecords();
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return emptyRecords();
  const top = (Array.isArray(data.top) ? data.top : [])
    .map(sanitizeRecord)
    .filter(Boolean)
    .sort((a, b) => b.puntuacion - a.puntuacion)
    .slice(0, MAX_RECORDS);
  return {
    top,
    mejorCombo: Math.max(toCount(data.mejorCombo) || 0, ...top.map(r => r.combo)),
    maxLineas: Math.max(toCount(data.maxLineas) || 0, ...top.map(r => r.lineas)),
  };
}

function saveRecords(data) {
  try { localStorage.setItem(RECORDS_KEY, JSON.stringify(data)); } catch (e) {}
}

function qualifies(data, pts) {
  if (pts <= 0) return false;
  return data.top.length < MAX_RECORDS || pts > data.top[data.top.length - 1].puntuacion;
}

function formatDate(iso) {
  const d = new Date(iso);
  return isNaN(d) ? '—' : d.toLocaleDateString('es');
}

// Pinta la tabla con textContent (nunca innerHTML con datos del usuario)
function renderRecordsTable(tbody, top, highlightIndex) {
  tbody.replaceChildren();
  if (!top.length) {
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    td.colSpan = 6;
    td.className = 'empty';
    td.textContent = 'Sin records todavía';
    tr.appendChild(td);
    tbody.appendChild(tr);
    return;
  }
  top.forEach((r, i) => {
    const tr = document.createElement('tr');
    if (i === highlightIndex) tr.className = 'highlight';
    const cells = [i + 1, r.nombre, r.puntuacion.toLocaleString(), r.lineas, r.combo, formatDate(r.fecha)];
    for (const value of cells) {
      const td = document.createElement('td');
      td.textContent = String(value);
      tr.appendChild(td);
    }
    tbody.appendChild(tr);
  });
}

function renderStartScreen() {
  const data = loadRecords();
  renderRecordsTable(startTable, data.top, -1);
  bestComboEl.textContent = data.mejorCombo;
  bestLinesEl.textContent = data.maxLineas;
}

function showStartScreen() {
  started = false;
  saveRecord(); // si había un record sin guardar, no se pierde
  overlay.classList.add('hidden');
  clearConfirm.classList.add('hidden');
  clearRecordsBtn.classList.remove('hidden');
  renderStartScreen();
  startScreen.classList.remove('hidden');
  playBtn.focus(); // Enter/Space empiezan la partida sin ratón
}

function hideRecordsUI() {
  saveRecord(); // Reiniciar sin pulsar Guardar guarda el record igualmente
  startScreen.classList.add('hidden');
  gameoverRecords.classList.add('hidden');
  nameForm.classList.add('hidden');
  menuBtn.classList.add('hidden');
  pendingRecord = null;
}

// Llamada desde endGame(): actualiza históricos y ofrece guardar si entra en el top 5
function showGameOverRecords() {
  const data = loadRecords();
  data.mejorCombo = Math.max(data.mejorCombo, maxCombo);
  data.maxLineas = Math.max(data.maxLineas, lines);
  saveRecords(data);

  gameoverStats.textContent = `Líneas: ${lines} · Mejor combo: ${maxCombo}`;
  renderRecordsTable(gameoverTable, data.top, -1);
  gameoverRecords.classList.remove('hidden');
  menuBtn.classList.remove('hidden');

  if (qualifies(data, score)) {
    pendingRecord = { puntuacion: score, lineas: lines, combo: maxCombo, fecha: new Date().toISOString() };
    nameInput.value = '';
    nameForm.classList.remove('hidden');
    // Foco con retraso: si la partida acaba mientras se pulsan teclas de juego,
    // esas pulsaciones no deben acabar escritas en el nombre.
    const rec = pendingRecord;
    setTimeout(() => {
      if (pendingRecord !== rec) return;
      nameInput.value = '';
      nameInput.focus();
    }, 400);
  } else {
    pendingRecord = null;
    nameForm.classList.add('hidden');
  }
}

function saveRecord() {
  if (!pendingRecord) return;
  const nombre = nameInput.value.trim().slice(0, MAX_NAME) || 'Anónimo';
  const entry = { nombre, ...pendingRecord };
  pendingRecord = null;

  const data = loadRecords();
  // Con empate, el registro nuevo va detrás de los existentes
  let idx = data.top.findIndex(r => r.puntuacion < entry.puntuacion);
  if (idx === -1) idx = data.top.length;
  data.top.splice(idx, 0, entry);
  data.top = data.top.slice(0, MAX_RECORDS);
  saveRecords(data);

  nameForm.classList.add('hidden');
  nameInput.blur();
  renderRecordsTable(gameoverTable, data.top, idx < MAX_RECORDS ? idx : -1);
}

nameForm.addEventListener('submit', e => {
  e.preventDefault(); // Enter en el input también llega aquí
  saveRecord();
});

playBtn.addEventListener('click', () => {
  playBtn.blur();
  init();
});

menuBtn.addEventListener('click', () => {
  menuBtn.blur();
  showStartScreen();
});

clearRecordsBtn.addEventListener('click', () => {
  clearRecordsBtn.blur();
  clearRecordsBtn.classList.add('hidden');
  clearConfirm.classList.remove('hidden');
});

clearNoBtn.addEventListener('click', () => {
  clearNoBtn.blur();
  clearConfirm.classList.add('hidden');
  clearRecordsBtn.classList.remove('hidden');
});

clearYesBtn.addEventListener('click', () => {
  clearYesBtn.blur();
  try { localStorage.removeItem(RECORDS_KEY); } catch (e) {}
  clearConfirm.classList.add('hidden');
  clearRecordsBtn.classList.remove('hidden');
  renderStartScreen();
});

showStartScreen();
