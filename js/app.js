import {
  BOARD_SIZE,
  TRAY_SIZE,
  canPlace,
  createInitialState,
  deserializeState,
  getColorById,
  hasAnyPlacement,
  placePiece,
  previewPlacementClears,
  serializeState,
} from './engine.js';
import { getThemeForLines } from './themes.js';
import { createAudioAndHaptics } from './audio.js';

const STORAGE_KEY = 'zacksblocks.state.v1';
const LEGACY_STORAGE_KEY = 'blockblast.state.v1';
const BEST_STORAGE_KEY = 'zacksblocks.best.v1';

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function easeOutCubic(t) {
  return 1 - Math.pow(1 - t, 3);
}

function easeOutBack(t) {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
}

function roundedRectPath(ctx, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function hexToRgba(hex, alpha) {
  const clean = hex.replace('#', '');
  const n = parseInt(clean, 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function loadStoredBestScore() {
  let best = 0;
  try {
    const rawBest = parseInt(localStorage.getItem(BEST_STORAGE_KEY) || '0', 10);
    if (Number.isFinite(rawBest) && rawBest > best) best = rawBest;
  } catch {
    // Ignore storage errors.
  }
  for (const key of [STORAGE_KEY, LEGACY_STORAGE_KEY]) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      const parsed = JSON.parse(raw);
      if (parsed && Number.isFinite(parsed.bestScore) && parsed.bestScore > best) {
        best = Math.floor(parsed.bestScore);
      }
    } catch {
      // Ignore corrupt payloads.
    }
  }
  return best;
}

function saveBestScore(best) {
  try {
    localStorage.setItem(BEST_STORAGE_KEY, String(Math.max(0, Math.floor(best || 0))));
  } catch {
    // Ignore storage errors.
  }
}

function loadSavedState(fallbackBest) {
  for (const key of [STORAGE_KEY, LEGACY_STORAGE_KEY]) {
    try {
      const raw = localStorage.getItem(key);
      const parsed = deserializeState(raw);
      if (parsed) {
        if (fallbackBest > parsed.bestScore) parsed.bestScore = fallbackBest;
        return parsed;
      }
    } catch {
      // Ignore storage errors.
    }
  }
  return null;
}

function saveState(state) {
  try {
    const raw = serializeState(state);
    if (raw) localStorage.setItem(STORAGE_KEY, raw);
    saveBestScore(state.bestScore);
  } catch {
    // Ignore storage quota or private browsing errors.
  }
}

const canvas = document.getElementById('game-canvas');
const ctx = canvas.getContext('2d');
const metaThemeColor = document.getElementById('meta-theme-color');

const elScore = document.getElementById('current-score');
const elBest = document.getElementById('best-score');
const elComboPill = document.getElementById('combo-pill');
const elComboLabel = document.getElementById('combo-label');
const elComboDots = Array.from(elComboPill.querySelectorAll('.combo-dot'));

const btnHome = document.getElementById('btn-home');
const btnSound = document.getElementById('btn-sound');
const btnHaptics = document.getElementById('btn-haptics');
const btnRestart = document.getElementById('btn-restart');

const themeToast = document.getElementById('theme-toast');
const themeToastName = document.getElementById('theme-toast-name');

const mainMenu = document.getElementById('main-menu');
const menuBestScore = document.getElementById('menu-best-score');
const menuThemeName = document.getElementById('menu-theme-name');
const btnMenuContinue = document.getElementById('btn-menu-continue');
const btnMenuPlay = document.getElementById('btn-menu-play');
const btnMenuSound = document.getElementById('btn-menu-sound');
const btnMenuHaptics = document.getElementById('btn-menu-haptics');

const gameOverModal = document.getElementById('gameover-modal');
const newBestBadge = document.getElementById('new-best-badge');
const finalScoreEl = document.getElementById('final-score');
const finalBestEl = document.getElementById('final-best');
const btnPlayAgain = document.getElementById('btn-play-again');
const btnGameOverMenu = document.getElementById('btn-gameover-menu');

const restartModal = document.getElementById('restart-modal');
const btnCancelRestart = document.getElementById('btn-cancel-restart');
const btnConfirmRestart = document.getElementById('btn-confirm-restart');

const audio = createAudioAndHaptics();

const initialBest = loadStoredBestScore();
let state = loadSavedState(initialBest) || createInitialState(initialBest);
saveState(state);

let { index: activeThemeIndex, theme: activeTheme } = getThemeForLines(state.totalLinesCleared);

let displayedScore = state.score;
let runHadNewBest = false;
let lastFrameTime = performance.now();
let scoreBumpTimer = 0;
let comboPopTimer = 0;
let themeToastTimer = 0;
let lastComboShown = state.combo;

// Subtle glowing frame pulses for combos and theme shifts
let comboPulse = 0;
let themePulse = 0;

// Visual layout in CSS pixels
let layout = {
  width: 390,
  height: 700,
  dpr: 1,
  boardX: 16,
  boardY: 16,
  boardOuter: 358,
  boardPad: 8,
  cellSize: 40,
  cellGap: 4,
  step: 44,
  trayY: 400,
  trayHeight: 160,
  trayCellSize: 22,
  trayGap: 2,
  slots: [],
};

// Active drag state
let drag = null;
// Smooth return-to-tray animation when dropping on invalid cell
let returnAnim = null;
// Per-slot entrance animation progress (0..1)
let trayDealStart = [0, 0, 0];
// Active particles, cell clear flashes, settle pops, floating texts
const particles = [];
const clearFlashes = [];
const settlePops = [];
const floatTexts = [];
let shakeTime = 0;
let shakeDuration = 0;
let shakeStrength = 0;

function applyTheme(theme, announce = false) {
  activeTheme = theme;
  const root = document.documentElement.style;
  root.setProperty('--bg', theme.bg);
  root.setProperty('--bg-glow', theme.bgGlow);
  root.setProperty('--bg-glow-2', theme.bgGlow2);
  root.setProperty('--board-bg', theme.boardBg);
  root.setProperty('--cell-empty', theme.cellEmpty);
  root.setProperty('--text-primary', theme.textPrimary);
  root.setProperty('--text-secondary', theme.textSecondary);
  root.setProperty('--surface', theme.surface);
  root.setProperty('--surface-solid', theme.surfaceSolid);
  root.setProperty('--surface-border', theme.surfaceBorder);
  root.setProperty('--pill-bg', theme.pillBg);
  root.setProperty('--pill-border', theme.pillBorder);
  root.setProperty('--accent', theme.accent);
  root.setProperty('--accent-hover', theme.accentHover);
  root.setProperty('--accent-shadow', theme.accentShadow);
  root.setProperty('--combo-accent', theme.comboAccent);
  root.setProperty('--combo-bg', theme.comboBg);
  root.setProperty('--combo-text', theme.comboText);
  root.setProperty('--gold', theme.gold);

  for (let i = 0; i < theme.palette.length; i++) {
    root.setProperty(`--emblem-${i + 1}`, theme.palette[i].hex);
  }

  if (metaThemeColor) {
    metaThemeColor.setAttribute('content', theme.bg);
  }
  if (menuThemeName) {
    menuThemeName.textContent = theme.name;
  }

  if (announce) {
    themePulse = 1.0;
    themeToastName.textContent = theme.name;
    themeToast.classList.remove('hidden');
    clearTimeout(themeToastTimer);
    themeToastTimer = setTimeout(() => {
      themeToast.classList.add('hidden');
    }, 2600);
  }
}

function updateToggleButtons() {
  const s = String(audio.soundEnabled);
  const h = String(audio.hapticsEnabled);
  btnSound.setAttribute('aria-pressed', s);
  btnHaptics.setAttribute('aria-pressed', h);
  btnMenuSound.setAttribute('aria-pressed', s);
  btnMenuHaptics.setAttribute('aria-pressed', h);
}

function updateMenuContent() {
  menuBestScore.textContent = state.bestScore.toLocaleString();
  menuThemeName.textContent = activeTheme.name;
  const hasActiveRun = state.score > 0 && !state.gameOver;
  if (hasActiveRun) {
    btnMenuContinue.classList.remove('hidden');
    btnMenuPlay.classList.remove('btn-primary');
    btnMenuPlay.classList.add('btn-secondary');
    btnMenuPlay.textContent = 'New Game';
  } else {
    btnMenuContinue.classList.add('hidden');
    btnMenuPlay.classList.remove('btn-secondary');
    btnMenuPlay.classList.add('btn-primary');
    btnMenuPlay.textContent = 'Play';
  }
}

function openMainMenu() {
  cancelActiveDrag();
  hideGameOver();
  hideRestartConfirm();
  updateMenuContent();
  mainMenu.classList.remove('hidden');
}

function closeMainMenu() {
  mainMenu.classList.add('hidden');
  computeLayout();
  startTrayEntrance();
}

function updateHud(immediateScore = false) {
  if (immediateScore) {
    displayedScore = state.score;
    elScore.textContent = displayedScore.toLocaleString();
  }
  elBest.textContent = state.bestScore.toLocaleString();
  menuBestScore.textContent = state.bestScore.toLocaleString();

  if (state.combo >= 1 && !state.gameOver) {
    elComboPill.classList.remove('hidden');
    const isCombo = state.combo >= 2;
    elComboPill.classList.toggle('is-combo', isCombo);
    elComboPill.classList.toggle('is-mega', state.combo >= 4);

    if (state.combo === 1) {
      elComboLabel.textContent = 'STREAK';
    } else if (state.combo >= 4) {
      elComboLabel.textContent = `MEGA ×${state.combo}`;
    } else {
      elComboLabel.textContent = `COMBO ×${state.combo}`;
    }

    const remainingInTray = state.tray.filter(Boolean).length;
    const activeDots = state.clearedInCurrentTray
      ? TRAY_SIZE
      : clamp(remainingInTray, 0, TRAY_SIZE);
    elComboDots.forEach((dot, idx) => {
      dot.classList.toggle('active', idx < activeDots);
    });

    if (state.combo > lastComboShown) {
      elComboPill.classList.remove('pop');
      void elComboPill.offsetWidth;
      elComboPill.classList.add('pop');
      clearTimeout(comboPopTimer);
      comboPopTimer = setTimeout(() => elComboPill.classList.remove('pop'), 360);
    }
  } else {
    elComboPill.classList.add('hidden');
    elComboPill.classList.remove('is-combo', 'is-mega', 'pop');
  }

  lastComboShown = state.combo;
}

function triggerScoreBump() {
  elScore.classList.remove('bump');
  void elScore.offsetWidth;
  elScore.classList.add('bump');
  clearTimeout(scoreBumpTimer);
  scoreBumpTimer = setTimeout(() => elScore.classList.remove('bump'), 150);
}

function isModalOpen() {
  return (
    !mainMenu.classList.contains('hidden') ||
    !gameOverModal.classList.contains('hidden') ||
    !restartModal.classList.contains('hidden')
  );
}

function showGameOver() {
  finalScoreEl.textContent = state.score.toLocaleString();
  finalBestEl.textContent = state.bestScore.toLocaleString();
  newBestBadge.classList.toggle('hidden', !runHadNewBest || state.score === 0);
  gameOverModal.classList.remove('hidden');
}

function hideGameOver() {
  gameOverModal.classList.add('hidden');
}

function showRestartConfirm() {
  restartModal.classList.remove('hidden');
}

function hideRestartConfirm() {
  restartModal.classList.add('hidden');
}

function startTrayEntrance(now = performance.now()) {
  trayDealStart = [now, now + 55, now + 110];
}

function restartGame() {
  hideGameOver();
  hideRestartConfirm();
  drag = null;
  returnAnim = null;
  particles.length = 0;
  clearFlashes.length = 0;
  settlePops.length = 0;
  floatTexts.length = 0;
  shakeTime = 0;
  comboPulse = 0;
  themePulse = 0;
  runHadNewBest = false;
  lastComboShown = 0;

  const best = Math.max(state.bestScore, loadStoredBestScore());
  state = createInitialState(best);
  saveState(state);

  const nextThemeInfo = getThemeForLines(state.totalLinesCleared);
  activeThemeIndex = nextThemeInfo.index;
  applyTheme(nextThemeInfo.theme, false);

  updateHud(true);
  updateMenuContent();
  startTrayEntrance();
  audio.restart();
}

function computeLayout() {
  const rect = canvas.getBoundingClientRect();
  const width = Math.max(280, Math.round(rect.width));
  const height = Math.max(360, Math.round(rect.height));
  const dpr = Math.min(window.devicePixelRatio || 1, 3);

  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  // Side margins >= 16px protect against Pixel edge-swipe back gesture collisions.
  const sideMargin = Math.max(16, Math.round(width * 0.04));
  const topGap = clamp(Math.round(height * 0.02), 8, 22);
  const midGap = clamp(Math.round(height * 0.032), 14, 32);
  const bottomGap = clamp(Math.round(height * 0.018), 8, 20);

  const desiredTrayHeight = clamp(Math.round(height * 0.25), 120, 182);
  const maxBoardW = width - sideMargin * 2;
  const maxBoardH = height - topGap - midGap - desiredTrayHeight - bottomGap;
  const boardOuter = Math.max(216, Math.min(maxBoardW, maxBoardH));

  const boardPad = Math.max(7, Math.round(boardOuter * 0.022));
  const boardInner = boardOuter - boardPad * 2;
  const cellGap = Math.max(3, Math.round(boardInner * 0.01));
  const cellSize = (boardInner - cellGap * (BOARD_SIZE - 1)) / BOARD_SIZE;
  const step = cellSize + cellGap;

  const boardX = (width - boardOuter) / 2;
  const leftover = height - boardOuter - desiredTrayHeight;
  const boardY = Math.max(topGap, Math.round(leftover * 0.30));

  const trayY = boardY + boardOuter + Math.min(midGap, Math.max(12, Math.round(leftover * 0.34)));
  const trayHeight = Math.max(110, Math.min(height - trayY - bottomGap, desiredTrayHeight + 18));

  const slotWidth = boardOuter / TRAY_SIZE;
  const trayGap = Math.max(2, Math.round(cellGap * 0.65));
  const maxPieceSpanW = (slotWidth - 18) / 5;
  const maxPieceSpanH = (trayHeight - 24) / 5;
  const trayCellSize = Math.min(cellSize * 0.56, maxPieceSpanW, maxPieceSpanH);

  const slots = [];
  for (let i = 0; i < TRAY_SIZE; i++) {
    const sx = boardX + i * slotWidth;
    slots.push({
      index: i,
      x: sx,
      y: trayY,
      w: slotWidth,
      h: Math.max(trayHeight, height - trayY),
      cx: sx + slotWidth / 2,
      cy: trayY + trayHeight / 2,
    });
  }

  layout = {
    width,
    height,
    dpr,
    boardX,
    boardY,
    boardOuter,
    boardPad,
    cellSize,
    cellGap,
    step,
    trayY,
    trayHeight,
    trayCellSize,
    trayGap,
    slots,
  };
}

function getBoardCellRect(row, col) {
  return {
    x: layout.boardX + layout.boardPad + col * layout.step,
    y: layout.boardY + layout.boardPad + row * layout.step,
    size: layout.cellSize,
  };
}

function drawThemedTile(x, y, size, color, options = {}) {
  const {
    alpha = 1,
    scale = 1,
    dim = false,
    glow = false,
    strokeColor = null,
    style = activeTheme.style,
  } = options;

  const drawSize = size * scale;
  if (drawSize <= 0.5) return;
  const dx = x + (size - drawSize) / 2;
  const dy = y + (size - drawSize) / 2;

  const radiusRatio =
    style === 'bubble' ? 0.34 :
    style === 'facet' ? 0.14 :
    style === 'arcade' ? 0.12 :
    style === 'glass' ? 0.26 :
    0.22;

  const r = Math.max(2.5, drawSize * radiusRatio);

  ctx.save();
  ctx.globalAlpha = alpha;

  if (glow) {
    ctx.shadowColor = hexToRgba(color.hex, 0.62);
    ctx.shadowBlur = Math.max(10, drawSize * 0.4);
  }

  // Base rounded tile fill
  roundedRectPath(ctx, dx, dy, drawSize, drawSize, r);
  const grad = ctx.createLinearGradient(dx, dy, dx + drawSize, dy + drawSize);
  if (style === 'satin') {
    grad.addColorStop(0, color.light);
    grad.addColorStop(0.65, color.hex);
    grad.addColorStop(1, color.dark);
  } else if (style === 'arcade') {
    grad.addColorStop(0, color.hex);
    grad.addColorStop(1, color.dark);
  } else {
    grad.addColorStop(0, color.light);
    grad.addColorStop(0.45, color.hex);
    grad.addColorStop(1, color.dark);
  }
  ctx.fillStyle = grad;
  ctx.fill();

  if (glow) {
    ctx.shadowBlur = 0;
  }

  if (drawSize > 9) {
    if (style === 'bevel') {
      const inset = Math.max(1.5, drawSize * 0.11);
      roundedRectPath(ctx, dx + inset, dy + inset, drawSize - inset * 2, drawSize - inset * 2, r * 0.65);
      const innerGrad = ctx.createLinearGradient(dx, dy + inset, dx, dy + drawSize - inset);
      innerGrad.addColorStop(0, 'rgba(255, 255, 255, 0.16)');
      innerGrad.addColorStop(0.55, 'rgba(255, 255, 255, 0.02)');
      innerGrad.addColorStop(1, 'rgba(0, 0, 0, 0.15)');
      ctx.fillStyle = innerGrad;
      ctx.fill();

      const glossH = Math.max(1.5, drawSize * 0.11);
      roundedRectPath(ctx, dx + inset * 1.15, dy + inset * 0.72, drawSize - inset * 2.3, glossH, glossH * 0.5);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.3)';
      ctx.fill();
    } else if (style === 'glass') {
      // Translucent diagonal crystal reflection + luminous rim
      ctx.save();
      roundedRectPath(ctx, dx + 1, dy + 1, drawSize - 2, drawSize - 2, r * 0.92);
      ctx.clip();
      const dome = ctx.createLinearGradient(dx, dy, dx, dy + drawSize * 0.56);
      dome.addColorStop(0, 'rgba(255, 255, 255, 0.42)');
      dome.addColorStop(1, 'rgba(255, 255, 255, 0.03)');
      ctx.fillStyle = dome;
      ctx.fillRect(dx, dy, drawSize, drawSize * 0.55);

      ctx.beginPath();
      ctx.moveTo(dx - drawSize * 0.1, dy + drawSize * 0.7);
      ctx.lineTo(dx + drawSize * 0.7, dy - drawSize * 0.1);
      ctx.lineTo(dx + drawSize * 0.95, dy - drawSize * 0.1);
      ctx.lineTo(dx - drawSize * 0.1, dy + drawSize * 0.95);
      ctx.closePath();
      ctx.fillStyle = 'rgba(255, 255, 255, 0.2)';
      ctx.fill();
      ctx.restore();

      roundedRectPath(ctx, dx + 1.2, dy + 1.2, drawSize - 2.4, drawSize - 2.4, r * 0.9);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.34)';
      ctx.lineWidth = 1.2;
      ctx.stroke();
    } else if (style === 'satin') {
      // Smooth matte tile with subtle top lip highlight
      const inset = Math.max(1.5, drawSize * 0.09);
      const barH = Math.max(1.5, drawSize * 0.08);
      roundedRectPath(ctx, dx + inset * 1.4, dy + inset, drawSize - inset * 2.8, barH, barH * 0.5);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.22)';
      ctx.fill();

      roundedRectPath(ctx, dx + 1, dy + 1, drawSize - 2, drawSize - 2, r * 0.94);
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.12)';
      ctx.lineWidth = 1;
      ctx.stroke();
    } else if (style === 'bubble') {
      // Glossy oval candy sheen dot in top-left + bottom inner bounce light
      ctx.save();
      ctx.translate(dx + drawSize * 0.31, dy + drawSize * 0.26);
      ctx.rotate(-0.52);
      ctx.beginPath();
      ctx.ellipse(0, 0, drawSize * 0.19, drawSize * 0.085, 0, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.45)';
      ctx.fill();
      ctx.restore();

      ctx.beginPath();
      ctx.arc(dx + drawSize * 0.72, dy + drawSize * 0.74, drawSize * 0.08, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.18)';
      ctx.fill();
    } else if (style === 'facet') {
      // Crisp geometric gem facets
      ctx.save();
      roundedRectPath(ctx, dx, dy, drawSize, drawSize, r);
      ctx.clip();
      const pad = drawSize * 0.22;
      ctx.beginPath();
      ctx.moveTo(dx, dy);
      ctx.lineTo(dx + drawSize, dy);
      ctx.lineTo(dx + drawSize - pad, dy + pad);
      ctx.lineTo(dx + pad, dy + pad);
      ctx.closePath();
      ctx.fillStyle = 'rgba(255, 255, 255, 0.3)';
      ctx.fill();

      ctx.beginPath();
      ctx.moveTo(dx, dy);
      ctx.lineTo(dx + pad, dy + pad);
      ctx.lineTo(dx + pad, dy + drawSize - pad);
      ctx.lineTo(dx, dy + drawSize);
      ctx.closePath();
      ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
      ctx.fill();

      ctx.beginPath();
      ctx.moveTo(dx, dy + drawSize);
      ctx.lineTo(dx + pad, dy + drawSize - pad);
      ctx.lineTo(dx + drawSize - pad, dy + drawSize - pad);
      ctx.lineTo(dx + drawSize, dy + drawSize);
      ctx.closePath();
      ctx.fillStyle = 'rgba(0, 0, 0, 0.22)';
      ctx.fill();

      roundedRectPath(ctx, dx + pad, dy + pad, drawSize - pad * 2, drawSize - pad * 2, Math.max(1.5, r * 0.4));
      ctx.fillStyle = color.hex;
      ctx.fill();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.restore();
    } else if (style === 'arcade') {
      // Punchy high-contrast arcade border + inner block frame
      const inset = Math.max(2, drawSize * 0.16);
      roundedRectPath(ctx, dx + inset, dy + inset, drawSize - inset * 2, drawSize - inset * 2, Math.max(2, r * 0.6));
      ctx.fillStyle = color.light;
      ctx.fill();

      const core = inset + Math.max(1.5, drawSize * 0.08);
      roundedRectPath(ctx, dx + core, dy + core, drawSize - core * 2, drawSize - core * 2, Math.max(1.5, r * 0.4));
      ctx.fillStyle = color.hex;
      ctx.fill();

      roundedRectPath(ctx, dx + 0.75, dy + 0.75, drawSize - 1.5, drawSize - 1.5, r);
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.24)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
  }

  if (strokeColor) {
    roundedRectPath(ctx, dx + 0.75, dy + 0.75, drawSize - 1.5, drawSize - 1.5, r);
    ctx.strokeStyle = strokeColor;
    ctx.lineWidth = 1.8;
    ctx.stroke();
  }

  if (dim) {
    roundedRectPath(ctx, dx, dy, drawSize, drawSize, r);
    ctx.fillStyle = 'rgba(26, 36, 56, 0.42)';
    ctx.fill();
  }

  ctx.restore();
}

function getPiecePixelMetrics(shape, cellSize, gap) {
  const step = cellSize + gap;
  const width = shape.cols * cellSize + (shape.cols - 1) * gap;
  const height = shape.rows * cellSize + (shape.rows - 1) * gap;
  return { step, width, height };
}

function drawPieceCentered(piece, cx, cy, cellSize, gap, options = {}) {
  const { shape, colorId } = piece;
  const color = getColorById(colorId, activeTheme.palette);
  const { step, width, height } = getPiecePixelMetrics(shape, cellSize, gap);
  const startX = cx - width / 2;
  const startY = cy - height / 2;

  for (let i = 0; i < shape.cells.length; i++) {
    const [dr, dc] = shape.cells[i];
    drawThemedTile(startX + dc * step, startY + dr * step, cellSize, color, options);
  }
}

function findSnapPlacement(piece, centerX, centerY) {
  const shape = piece.shape;
  const { step, width, height } = getPiecePixelMetrics(shape, layout.cellSize, layout.cellGap);
  const topLeftX = centerX - width / 2;
  const topLeftY = centerY - height / 2;

  const fCol = (topLeftX - (layout.boardX + layout.boardPad)) / step;
  const fRow = (topLeftY - (layout.boardY + layout.boardPad)) / step;

  const baseR = Math.round(fRow);
  const baseC = Math.round(fCol);

  if (canPlace(state.board, shape, baseR, baseC)) {
    return { row: baseR, col: baseC };
  }

  let best = null;
  let bestDist = 0.55;
  for (let dr = -1; dr <= 1; dr++) {
    for (let dc = -1; dc <= 1; dc++) {
      if (dr === 0 && dc === 0) continue;
      const r = baseR + dr;
      const c = baseC + dc;
      if (!canPlace(state.board, shape, r, c)) continue;
      const dist = Math.hypot(r - fRow, c - fCol);
      if (dist <= bestDist) {
        bestDist = dist;
        best = { row: r, col: c };
      }
    }
  }
  return best;
}

function getTraySlotAtPoint(x, y) {
  if (y < layout.trayY - 14) return null;
  for (const slot of layout.slots) {
    if (x >= slot.x - 4 && x <= slot.x + slot.w + 4 && y <= layout.height + 16) {
      if (state.tray[slot.index]) return slot;
    }
  }
  return null;
}

function getCanvasPoint(event) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: event.clientX - rect.left,
    y: event.clientY - rect.top,
  };
}

function getTouchLiftOffset(pointerType) {
  return pointerType === 'touch' ? layout.cellSize * 1.8 : 0;
}

function spawnParticlesForCell(row, col, color, strength = 1) {
  const rect = getBoardCellRect(row, col);
  const cx = rect.x + rect.size / 2;
  const cy = rect.y + rect.size / 2;
  const count = Math.round((4 + Math.random() * 2) * Math.min(1.5, strength));

  for (let i = 0; i < count; i++) {
    const angle = Math.random() * Math.PI * 2;
    const speed = (70 + Math.random() * 175) * strength;
    const size = Math.max(4, rect.size * (0.14 + Math.random() * 0.17));
    particles.push({
      x: cx + (Math.random() - 0.5) * rect.size * 0.5,
      y: cy + (Math.random() - 0.5) * rect.size * 0.5,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed - 70 * strength,
      size,
      rotation: Math.random() * Math.PI,
      vRot: (Math.random() - 0.5) * 9,
      color: i % 3 === 0 ? color.light : color.hex,
      life: 0,
      maxLife: 0.44 + Math.random() * 0.3,
    });
  }
}

function spawnFloatingText(text, x, y, color, fontSize, maxLife = 0.92, stroke = 'rgba(20, 26, 40, 0.85)') {
  floatTexts.push({
    text,
    x: clamp(x, layout.boardX + 66, layout.boardX + layout.boardOuter - 66),
    y: clamp(y, layout.boardY + 32, layout.boardY + layout.boardOuter - 24),
    color,
    fontSize,
    stroke,
    life: 0,
    maxLife,
  });
}

function triggerShake(strength, duration) {
  shakeStrength = Math.max(shakeStrength, strength);
  shakeDuration = Math.max(shakeDuration, duration);
  shakeTime = shakeDuration;
}

function computeCellsCentroid(cells) {
  if (!cells.length) {
    return {
      x: layout.boardX + layout.boardOuter / 2,
      y: layout.boardY + layout.boardOuter / 2,
    };
  }
  let sx = 0;
  let sy = 0;
  for (const [r, c] of cells) {
    const rect = getBoardCellRect(r, c);
    sx += rect.x + rect.size / 2;
    sy += rect.y + rect.size / 2;
  }
  return { x: sx / cells.length, y: sy / cells.length };
}

function commitPlacement(dragState, snap) {
  const result = placePiece(state, dragState.trayIndex, snap.row, snap.col);
  if (!result) return false;

  state = result.state;
  if (result.newBest) runHadNewBest = true;
  saveState(state);

  // Rotate theme every LINES_PER_THEME lines cleared
  const nextThemeInfo = getThemeForLines(state.totalLinesCleared);
  const themeChanged = nextThemeInfo.index !== activeThemeIndex;
  if (themeChanged) {
    activeThemeIndex = nextThemeInfo.index;
    applyTheme(nextThemeInfo.theme, true);
  }

  updateHud(false);
  updateMenuContent();
  triggerScoreBump();

  const now = performance.now();

  for (const [r, c] of result.placedCells) {
    settlePops.push({ row: r, col: c, start: now, duration: 190 });
  }

  audio.place();

  if (result.linesCleared > 0) {
    audio.clear({
      linesCleared: result.linesCleared,
      combo: result.combo,
      isAllClear: result.isAllClear,
    });

    const isCombo = result.combo >= 2;
    const clearedStrength = result.isAllClear
      ? 1.45
      : Math.min(1.5, 0.92 + result.linesCleared * 0.14 + (isCombo ? Math.min(0.4, result.combo * 0.08) : 0));
    const originCenter = computeCellsCentroid(result.placedCells);
    const boardCenterX = layout.boardX + layout.boardOuter / 2;
    const boardCenterY = layout.boardY + layout.boardOuter * 0.44;

    result.clearedCells.forEach((cell) => {
      const rect = getBoardCellRect(cell.row, cell.col);
      const dist = Math.hypot(rect.x + rect.size / 2 - originCenter.x, rect.y + rect.size / 2 - originCenter.y);
      const delay = clamp(dist * 0.25, 0, 110);
      const color = getColorById(cell.colorId, activeTheme.palette);
      clearFlashes.push({
        row: cell.row,
        col: cell.col,
        color,
        start: now + delay,
        duration: 220,
        spawned: false,
        strength: clearedStrength,
      });
    });

    if (isCombo) {
      comboPulse = Math.min(1.4, 0.9 + result.combo * 0.1);
    }

    if (result.isAllClear) {
      triggerShake(7.0, 0.36);
    } else if (result.linesCleared >= 2 || result.combo >= 2) {
      triggerShake(Math.min(6.2, 2.5 + result.linesCleared * 0.8 + result.combo * 0.45), 0.26);
    }

    const textY = originCenter.y - layout.cellSize * 0.35;
    const clearColor = getColorById(result.colorId, activeTheme.palette).light;
    spawnFloatingText(`+${result.pointsEarned}`, originCenter.x, textY, '#FFFFFF', isCombo ? 30 : 26, 0.98);

    if (result.isAllClear) {
      spawnFloatingText('ALL CLEAR!', boardCenterX, boardCenterY, '#FFD84D', 32, 1.4);
    } else if (result.linesCleared >= 4) {
      spawnFloatingText('QUAD!', originCenter.x, textY - 34, '#FFD84D', 24, 1.15);
    } else if (result.linesCleared === 3) {
      spawnFloatingText('TRIPLE!', originCenter.x, textY - 34, '#FFD84D', 23, 1.1);
    } else if (result.linesCleared === 2) {
      spawnFloatingText('DOUBLE!', originCenter.x, textY - 32, clearColor, 21, 1.02);
    }

    if (isCombo) {
      const comboBanner =
        result.combo >= 5 ? `UNSTOPPABLE ×${result.combo}!` :
        result.combo >= 4 ? `MEGA COMBO ×${result.combo}!` :
        `COMBO ×${result.combo}!`;
      const bannerSize = result.combo >= 4 ? 32 : 29;
      spawnFloatingText(comboBanner, boardCenterX, boardCenterY - (result.isAllClear ? 38 : 0), '#FFE159', bannerSize, 1.25);
    }
  }

  if (result.dealtNewTray) {
    startTrayEntrance(now);
  }

  if (state.gameOver) {
    setTimeout(() => {
      if (state.gameOver) {
        audio.gameOver();
        showGameOver();
      }
    }, result.linesCleared > 0 ? 500 : 320);
  }

  return true;
}

function beginReturnAnimation(dragState) {
  const slot = layout.slots[dragState.trayIndex];
  returnAnim = {
    trayIndex: dragState.trayIndex,
    piece: dragState.piece,
    fromX: dragState.x,
    fromY: dragState.y,
    toX: slot.cx,
    toY: slot.cy,
    fromCellSize: dragState.currentCellSize,
    start: performance.now(),
    duration: 185,
  };
}

function handlePointerDown(event) {
  if (isModalOpen() || state.gameOver) return;
  if (drag !== null) return;
  if (event.button !== undefined && event.button !== 0) return;

  audio.unlock();

  const pt = getCanvasPoint(event);
  const slot = getTraySlotAtPoint(pt.x, pt.y);
  if (!slot) return;

  const piece = state.tray[slot.index];
  if (!piece) return;

  event.preventDefault();
  try {
    canvas.setPointerCapture(event.pointerId);
  } catch {
    // Ignore pointer capture errors on synthetic events.
  }

  if (returnAnim && returnAnim.trayIndex === slot.index) {
    returnAnim = null;
  }

  const liftY = getTouchLiftOffset(event.pointerType);
  const initialX = pt.x;
  const initialY = pt.y - liftY;
  const snap = findSnapPlacement(piece, initialX, initialY);
  const clearPreview = snap ? previewPlacementClears(state.board, piece.shape, snap.row, snap.col) : null;

  drag = {
    pointerId: event.pointerId,
    pointerType: event.pointerType,
    trayIndex: slot.index,
    piece,
    x: initialX,
    y: initialY,
    targetX: initialX,
    targetY: initialY,
    currentCellSize: layout.trayCellSize,
    currentGap: layout.trayGap,
    snap,
    clearPreview,
    lastSnapKey: snap ? `${snap.row},${snap.col}` : null,
  };

  audio.pickup();
}

function handlePointerMove(event) {
  if (!drag || event.pointerId !== drag.pointerId) return;
  event.preventDefault();

  const pt = getCanvasPoint(event);
  const liftY = getTouchLiftOffset(event.pointerType);
  drag.targetX = pt.x;
  drag.targetY = pt.y - liftY;
  drag.x = drag.targetX;
  drag.y = drag.targetY;

  const snap = findSnapPlacement(drag.piece, drag.x, drag.y);
  const key = snap ? `${snap.row},${snap.col}` : null;
  if (key !== drag.lastSnapKey) {
    drag.lastSnapKey = key;
    if (snap) {
      drag.clearPreview = previewPlacementClears(state.board, drag.piece.shape, snap.row, snap.col);
      audio.hoverSnap();
    } else {
      drag.clearPreview = null;
    }
  }
  drag.snap = snap;
}

function finishPointer(event, cancelled = false) {
  if (!drag || event.pointerId !== drag.pointerId) return;
  const active = drag;
  drag = null;

  try {
    if (canvas.hasPointerCapture(event.pointerId)) {
      canvas.releasePointerCapture(event.pointerId);
    }
  } catch {
    // Ignore.
  }

  if (!cancelled && active.snap && canPlace(state.board, active.piece.shape, active.snap.row, active.snap.col)) {
    commitPlacement(active, active.snap);
  } else {
    beginReturnAnimation(active);
    if (!cancelled) audio.invalidDrop();
  }
}

function cancelActiveDrag() {
  if (!drag) return;
  const active = drag;
  drag = null;
  beginReturnAnimation(active);
}

canvas.addEventListener('pointerdown', handlePointerDown, { passive: false });
canvas.addEventListener('pointermove', handlePointerMove, { passive: false });
canvas.addEventListener('pointerup', (e) => finishPointer(e, false));
canvas.addEventListener('pointercancel', (e) => finishPointer(e, true));
window.addEventListener('blur', cancelActiveDrag);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) cancelActiveDrag();
});

function handleToggleSound() {
  audio.toggleSound();
  updateToggleButtons();
}

function handleToggleHaptics() {
  audio.toggleHaptics();
  updateToggleButtons();
}

btnSound.addEventListener('click', handleToggleSound);
btnMenuSound.addEventListener('click', handleToggleSound);
btnHaptics.addEventListener('click', handleToggleHaptics);
btnMenuHaptics.addEventListener('click', handleToggleHaptics);

btnHome.addEventListener('click', () => {
  audio.unlock();
  openMainMenu();
});

btnMenuContinue.addEventListener('click', () => {
  audio.unlock();
  closeMainMenu();
});

btnMenuPlay.addEventListener('click', () => {
  audio.unlock();
  if (state.score > 0 && !state.gameOver) {
    restartGame();
  }
  closeMainMenu();
});

btnRestart.addEventListener('click', () => {
  audio.unlock();
  if (state.score > 0 && !state.gameOver) {
    showRestartConfirm();
  } else {
    restartGame();
  }
});

btnCancelRestart.addEventListener('click', hideRestartConfirm);
btnConfirmRestart.addEventListener('click', restartGame);
btnPlayAgain.addEventListener('click', restartGame);
btnGameOverMenu.addEventListener('click', openMainMenu);

restartModal.addEventListener('click', (e) => {
  if (e.target === restartModal) hideRestartConfirm();
});

window.addEventListener('resize', computeLayout);
if (typeof ResizeObserver !== 'undefined') {
  const observer = new ResizeObserver(() => computeLayout());
  observer.observe(canvas.parentElement);
}

function render(now) {
  const dt = Math.min(0.05, Math.max(0.001, (now - lastFrameTime) / 1000));
  lastFrameTime = now;

  // Smooth rolling score display
  if (displayedScore < state.score) {
    const diff = state.score - displayedScore;
    const step = Math.max(1, Math.ceil(diff * Math.min(1, dt * 15)));
    displayedScore = Math.min(state.score, displayedScore + step);
    elScore.textContent = displayedScore.toLocaleString();
  } else if (displayedScore > state.score) {
    displayedScore = state.score;
    elScore.textContent = displayedScore.toLocaleString();
  }

  // Decay board frame pulses
  if (comboPulse > 0) comboPulse = Math.max(0, comboPulse - dt * 1.9);
  if (themePulse > 0) themePulse = Math.max(0, themePulse - dt * 1.2);

  // Spring scale dragged piece from tray size to full board size
  if (drag) {
    const lerp = 1 - Math.exp(-26 * dt);
    drag.currentCellSize += (layout.cellSize - drag.currentCellSize) * lerp;
    drag.currentGap += (layout.cellGap - drag.currentGap) * lerp;
  }

  // Screen shake transform
  let shakeX = 0;
  let shakeY = 0;
  if (shakeTime > 0) {
    shakeTime = Math.max(0, shakeTime - dt);
    const ratio = shakeDuration > 0 ? shakeTime / shakeDuration : 0;
    const mag = shakeStrength * ratio;
    shakeX = (Math.random() - 0.5) * 2 * mag;
    shakeY = (Math.random() - 0.5) * 2 * mag;
    if (shakeTime === 0) {
      shakeStrength = 0;
      shakeDuration = 0;
    }
  }

  ctx.clearRect(0, 0, layout.width, layout.height);

  ctx.save();
  ctx.translate(shakeX, shakeY);

  // Draw board frame with crisp elevation shadow on lighter outside grid
  const frameRadius = Math.max(14, Math.round(layout.boardOuter * 0.048));
  ctx.save();
  ctx.shadowColor = 'rgba(15, 25, 45, 0.24)';
  ctx.shadowBlur = 24;
  ctx.shadowOffsetY = 10;
  roundedRectPath(ctx, layout.boardX, layout.boardY, layout.boardOuter, layout.boardOuter, frameRadius);
  ctx.fillStyle = activeTheme.boardBg;
  ctx.fill();
  ctx.restore();

  // Board border + animated combo/theme glow ring
  roundedRectPath(ctx, layout.boardX, layout.boardY, layout.boardOuter, layout.boardOuter, frameRadius);
  ctx.strokeStyle = activeTheme.boardStroke;
  ctx.lineWidth = 1.5;
  ctx.stroke();

  if (comboPulse > 0.01) {
    ctx.save();
    const glowAlpha = Math.min(0.95, comboPulse * 0.85);
    ctx.shadowColor = hexToRgba(activeTheme.comboAccent, glowAlpha);
    ctx.shadowBlur = 24 * comboPulse;
    roundedRectPath(ctx, layout.boardX - 1.5, layout.boardY - 1.5, layout.boardOuter + 3, layout.boardOuter + 3, frameRadius + 1.5);
    ctx.strokeStyle = hexToRgba('#FFD147', glowAlpha);
    ctx.lineWidth = 2.5 + comboPulse * 2;
    ctx.stroke();
    ctx.restore();
  } else if (themePulse > 0.01) {
    ctx.save();
    const glowAlpha = Math.min(0.85, themePulse * 0.8);
    ctx.shadowColor = hexToRgba(activeTheme.accent, glowAlpha);
    ctx.shadowBlur = 22 * themePulse;
    roundedRectPath(ctx, layout.boardX - 1.5, layout.boardY - 1.5, layout.boardOuter + 3, layout.boardOuter + 3, frameRadius + 1.5);
    ctx.strokeStyle = hexToRgba(activeTheme.accent, glowAlpha);
    ctx.lineWidth = 2 + themePulse * 2;
    ctx.stroke();
    ctx.restore();
  }

  // Compute prospective clear sets when hovering over a valid placement
  const previewRows = new Set();
  const previewCols = new Set();
  const previewActive = Boolean(
    drag &&
    drag.snap &&
    drag.clearPreview &&
    (drag.clearPreview.rows.length > 0 || drag.clearPreview.cols.length > 0)
  );
  const dragColor = drag ? getColorById(drag.piece.colorId, activeTheme.palette) : null;

  if (previewActive) {
    for (const r of drag.clearPreview.rows) previewRows.add(r);
    for (const c of drag.clearPreview.cols) previewCols.add(c);
  }

  if (previewActive) {
    ctx.save();
    ctx.fillStyle = hexToRgba(dragColor.hex, 0.22);
    for (const r of previewRows) {
      const y = layout.boardY + layout.boardPad + r * layout.step - 1;
      roundedRectPath(
        ctx,
        layout.boardX + layout.boardPad - 1,
        y,
        layout.boardOuter - layout.boardPad * 2 + 2,
        layout.cellSize + 2,
        8
      );
      ctx.fill();
    }
    for (const c of previewCols) {
      const x = layout.boardX + layout.boardPad + c * layout.step - 1;
      roundedRectPath(
        ctx,
        x,
        layout.boardY + layout.boardPad - 1,
        layout.cellSize + 2,
        layout.boardOuter - layout.boardPad * 2 + 2,
        8
      );
      ctx.fill();
    }
    ctx.restore();
  }

  // Lookup active settle pops
  const popMap = new Map();
  for (let i = settlePops.length - 1; i >= 0; i--) {
    const p = settlePops[i];
    const t = (now - p.start) / p.duration;
    if (t >= 1) {
      settlePops.splice(i, 1);
      continue;
    }
    const scale = 1 + 0.11 * Math.sin(t * Math.PI);
    popMap.set(p.row * BOARD_SIZE + p.col, scale);
  }

  // Draw 8x8 empty cells + placed blocks
  const emptyRadius = Math.max(4, layout.cellSize * 0.2);
  const pulse = 0.5 + 0.5 * Math.sin(now * 0.011);

  for (let r = 0; r < BOARD_SIZE; r++) {
    for (let c = 0; c < BOARD_SIZE; c++) {
      const rect = getBoardCellRect(r, c);
      roundedRectPath(ctx, rect.x, rect.y, rect.size, rect.size, emptyRadius);
      ctx.fillStyle = activeTheme.cellEmpty;
      ctx.fill();
      ctx.strokeStyle = activeTheme.cellStroke;
      ctx.lineWidth = 1;
      ctx.stroke();

      const colorId = state.board[r][c];
      if (colorId !== 0) {
        const key = r * BOARD_SIZE + c;
        const scale = popMap.get(key) || 1;
        const inClearLine = previewActive && (previewRows.has(r) || previewCols.has(c));
        drawThemedTile(rect.x, rect.y, rect.size, getColorById(colorId, activeTheme.palette), {
          scale,
          glow: inClearLine,
          strokeColor: inClearLine ? hexToRgba(dragColor.light, 0.6 + 0.35 * pulse) : null,
        });
        if (inClearLine) {
          ctx.save();
          roundedRectPath(ctx, rect.x, rect.y, rect.size, rect.size, rect.size * 0.22);
          ctx.fillStyle = hexToRgba(dragColor.light, 0.2 + 0.16 * pulse);
          ctx.fill();
          ctx.restore();
        }
      }
    }
  }

  // Draw ghost preview on snapped placement
  if (drag && drag.snap) {
    const { row, col } = drag.snap;
    for (const [dr, dc] of drag.piece.shape.cells) {
      const rect = getBoardCellRect(row + dr, col + dc);
      drawThemedTile(rect.x, rect.y, rect.size, dragColor, {
        alpha: previewActive ? 0.62 : 0.42,
        glow: previewActive,
        strokeColor: hexToRgba(dragColor.light, previewActive ? 0.92 : 0.52),
      });
    }
  }

  // Draw cascading clear flashes
  for (let i = clearFlashes.length - 1; i >= 0; i--) {
    const f = clearFlashes[i];
    if (now < f.start) {
      const rect = getBoardCellRect(f.row, f.col);
      drawThemedTile(rect.x, rect.y, rect.size, f.color, {
        scale: 1.05,
        glow: true,
        strokeColor: 'rgba(255, 255, 255, 0.72)',
      });
      continue;
    }
    if (!f.spawned) {
      f.spawned = true;
      spawnParticlesForCell(f.row, f.col, f.color, f.strength);
    }
    const t = (now - f.start) / f.duration;
    if (t >= 1) {
      clearFlashes.splice(i, 1);
      continue;
    }
    const rect = getBoardCellRect(f.row, f.col);
    const scale = t < 0.22 ? 1 + t * 0.52 : Math.max(0, 1.11 * (1 - easeOutCubic((t - 0.22) / 0.78)));
    drawThemedTile(rect.x, rect.y, rect.size, f.color, {
      scale,
      alpha: 1 - t * 0.85,
      glow: true,
    });
    if (t < 0.35) {
      ctx.save();
      ctx.globalAlpha = (1 - t / 0.35) * 0.65;
      roundedRectPath(ctx, rect.x, rect.y, rect.size, rect.size, rect.size * 0.22);
      ctx.fillStyle = '#FFFFFF';
      ctx.fill();
      ctx.restore();
    }
  }

  // Draw particles
  for (let i = particles.length - 1; i >= 0; i--) {
    const p = particles[i];
    p.life += dt;
    if (p.life >= p.maxLife) {
      particles.splice(i, 1);
      continue;
    }
    const t = p.life / p.maxLife;
    p.vy += 460 * dt;
    p.vx *= Math.pow(0.28, dt);
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.rotation += p.vRot * dt;

    ctx.save();
    ctx.globalAlpha = 1 - t * t;
    ctx.translate(p.x, p.y);
    ctx.rotate(p.rotation);
    const s = p.size * (1 - 0.45 * t);
    roundedRectPath(ctx, -s / 2, -s / 2, s, s, Math.max(1.5, s * 0.28));
    ctx.fillStyle = p.color;
    ctx.fill();
    ctx.restore();
  }

  ctx.restore(); // end shake transform

  // Draw subtle soft tray well backdrop on lighter outer background
  const trayPlatePad = 8;
  roundedRectPath(
    ctx,
    layout.boardX,
    layout.trayY - trayPlatePad * 0.2,
    layout.boardOuter,
    layout.trayHeight + trayPlatePad * 0.4,
    22
  );
  ctx.fillStyle = 'rgba(255, 255, 255, 0.34)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(26, 36, 56, 0.08)';
  ctx.lineWidth = 1;
  ctx.stroke();

  // Draw 3 tray pieces
  for (let i = 0; i < TRAY_SIZE; i++) {
    const piece = state.tray[i];
    if (!piece) continue;
    if (drag && drag.trayIndex === i) continue;
    if (returnAnim && returnAnim.trayIndex === i) continue;

    const slot = layout.slots[i];
    const enterElapsed = now - trayDealStart[i];
    let enterScale = 1;
    let enterAlpha = 1;
    if (enterElapsed < 0) {
      continue;
    } else if (enterElapsed < 240) {
      const t = enterElapsed / 240;
      enterScale = 0.62 + 0.38 * easeOutBack(t);
      enterAlpha = clamp(t * 2, 0, 1);
    }

    const playable = hasAnyPlacement(state.board, piece.shape);
    drawPieceCentered(piece, slot.cx, slot.cy, layout.trayCellSize * enterScale, layout.trayGap * enterScale, {
      alpha: enterAlpha * (playable ? 1 : 0.45),
      dim: !playable,
    });
  }

  // Draw invalid-drop return animation
  if (returnAnim) {
    const t = clamp((now - returnAnim.start) / returnAnim.duration, 0, 1);
    const e = easeOutCubic(t);
    const rx = returnAnim.fromX + (returnAnim.toX - returnAnim.fromX) * e;
    const ry = returnAnim.fromY + (returnAnim.toY - returnAnim.fromY) * e;
    const rSize = returnAnim.fromCellSize + (layout.trayCellSize - returnAnim.fromCellSize) * e;
    const rGap = layout.cellGap + (layout.trayGap - layout.cellGap) * e;
    const playable = hasAnyPlacement(state.board, returnAnim.piece.shape);

    drawPieceCentered(returnAnim.piece, rx, ry, rSize, rGap, {
      alpha: playable ? 1 : 0.45,
      dim: !playable,
    });

    if (t >= 1) returnAnim = null;
  }

  // Draw floating score & callouts
  for (let i = floatTexts.length - 1; i >= 0; i--) {
    const ft = floatTexts[i];
    ft.life += dt;
    if (ft.life >= ft.maxLife) {
      floatTexts.splice(i, 1);
      continue;
    }
    const t = ft.life / ft.maxLife;
    const y = ft.y - easeOutCubic(t) * 48;
    const scale = t < 0.14 ? 0.66 + (t / 0.14) * 0.42 : 1.08 - Math.min(0.08, (t - 0.14) * 0.3);
    const alpha = t < 0.65 ? 1 : 1 - (t - 0.65) / 0.35;

    ctx.save();
    ctx.globalAlpha = clamp(alpha, 0, 1);
    ctx.translate(ft.x, y);
    ctx.scale(scale, scale);
    ctx.font = `900 ${ft.fontSize}px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 5;
    ctx.lineJoin = 'round';
    ctx.strokeStyle = ft.stroke;
    ctx.strokeText(ft.text, 0, 0);
    ctx.fillStyle = ft.color;
    ctx.fillText(ft.text, 0, 0);
    ctx.restore();
  }

  // Draw actively dragged piece on top of everything
  if (drag) {
    ctx.save();
    ctx.shadowColor = 'rgba(15, 25, 45, 0.34)';
    ctx.shadowBlur = 18;
    ctx.shadowOffsetY = 9;
    drawPieceCentered(drag.piece, drag.x, drag.y, drag.currentCellSize, drag.currentGap, {
      alpha: 0.98,
    });
    ctx.restore();
  }

  requestAnimationFrame(render);
}

// Initial boot
applyTheme(activeTheme, false);
updateToggleButtons();
computeLayout();
updateHud(true);
updateMenuContent();
openMainMenu();

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {
      // SW requires HTTPS or localhost; silently ignore on plain file:// or non-secure LAN preview.
    });
  });
}

requestAnimationFrame(render);
