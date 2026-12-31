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
} from './engine.js?v=11';
import {
  LINES_PER_THEME,
  THEMES,
  UNICORN_THEMES,
  advanceThemeDeck,
  createShuffledThemeOrder,
  getThemeByIndex,
  getThemeForLines,
  isValidThemeOrder,
} from './themes.js?v=11';
import { createAudioAndHaptics } from './audio.js?v=11';

const REVEAL_STORAGE_KEY = 'ayasunicorns.reveal.v1';

const MODE_STORAGE_KEY = 'boomblocks.mode.v1';
const MODE_CONFIG = {
  boom: {
    title: 'Boom Blocks',
    stateKey: 'zacksblocks.state.v1',
    legacyKey: 'blockblast.state.v1',
    bestKey: 'zacksblocks.best.v1',
  },
  unicorn: {
    title: "Aya's Unicorns",
    stateKey: 'ayasunicorns.state.v1',
    legacyKey: null,
    bestKey: 'ayasunicorns.best.v1',
  },
};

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

function loadStoredMode() {
  try {
    const raw = localStorage.getItem(MODE_STORAGE_KEY);
    return raw === 'unicorn' ? 'unicorn' : 'boom';
  } catch {
    return 'boom';
  }
}

function saveStoredMode(mode) {
  try {
    localStorage.setItem(MODE_STORAGE_KEY, mode);
  } catch {
    // Ignore storage errors.
  }
}

function getThemeList(mode = activeMode) {
  return mode === 'unicorn' ? UNICORN_THEMES : THEMES;
}

function isUnicornMode() {
  return activeMode === 'unicorn';
}

function loadStoredBestScore(mode = activeMode) {
  const cfg = MODE_CONFIG[mode];
  let best = 0;
  try {
    const rawBest = parseInt(localStorage.getItem(cfg.bestKey) || '0', 10);
    if (Number.isFinite(rawBest) && rawBest > best) best = rawBest;
  } catch {
    // Ignore storage errors.
  }
  const keys = cfg.legacyKey ? [cfg.stateKey, cfg.legacyKey] : [cfg.stateKey];
  for (const key of keys) {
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

function saveBestScore(best, mode = activeMode) {
  const cfg = MODE_CONFIG[mode];
  try {
    localStorage.setItem(cfg.bestKey, String(Math.max(0, Math.floor(best || 0))));
  } catch {
    // Ignore storage errors.
  }
}

function loadSavedState(fallbackBest, mode = activeMode) {
  const cfg = MODE_CONFIG[mode];
  const keys = cfg.legacyKey ? [cfg.stateKey, cfg.legacyKey] : [cfg.stateKey];
  for (const key of keys) {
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

function saveState(targetState, mode = activeMode) {
  const cfg = MODE_CONFIG[mode];
  try {
    const raw = serializeState(targetState);
    if (raw) localStorage.setItem(cfg.stateKey, raw);
    saveBestScore(targetState.bestScore, mode);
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
const themeToastKicker = document.getElementById('theme-toast-kicker');
const themeToastName = document.getElementById('theme-toast-name');

const mainMenu = document.getElementById('main-menu');
const menuTitle = document.getElementById('menu-title');
const btnModeBoom = document.getElementById('btn-mode-boom');
const btnModeUnicorn = document.getElementById('btn-mode-unicorn');
const menuBestScore = document.getElementById('menu-best-score');
const btnMenuTheme = document.getElementById('btn-menu-theme') || document.querySelector('.menu-theme-pill');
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

function ensureThemeDeck(targetState, mode = activeMode) {
  const list = getThemeList(mode);
  if (!isValidThemeOrder(targetState.themeOrder, list)) {
    const opts = targetState.score > 0
      ? { firstIndex: getThemeForLines(targetState.totalLinesCleared, targetState.themeOffset, list).index }
      : {};
    targetState.themeOrder = createShuffledThemeOrder(Math.random, opts, list);
    targetState.themePos = 0;
  } else if (!Number.isInteger(targetState.themePos) || targetState.themePos < 0 || targetState.themePos >= list.length) {
    targetState.themePos = 0;
  }
  const index = targetState.themeOrder[targetState.themePos];
  return { index, theme: getThemeByIndex(index, list) };
}

let activeMode = loadStoredMode();
const initialBest = loadStoredBestScore(activeMode);
let state = loadSavedState(initialBest, activeMode) || createInitialState(initialBest);
let { index: activeThemeIndex, theme: activeTheme } = ensureThemeDeck(state, activeMode);
let menuThemeSelected = false;
let lastTrailTime = 0;

// Underlying unicorn photo preloader & 8x8 reveal mask state
const artImageCache = new Map();

function getThemeArtImage(theme) {
  if (!theme || !theme.art || typeof Image === 'undefined') return null;
  let entry = artImageCache.get(theme.art);
  if (!entry) {
    const img = new Image();
    img.decoding = 'async';
    entry = { img };
    artImageCache.set(theme.art, entry);
    img.src = theme.art;
  }
  return entry.img.complete && entry.img.naturalWidth > 0 ? entry.img : null;
}

function preloadUnicornArt() {
  if (typeof Image === 'undefined') return;
  for (const theme of UNICORN_THEMES) {
    getThemeArtImage(theme);
  }
}

function createEmptyRevealGrid() {
  return Array.from({ length: BOARD_SIZE }, () => new Array(BOARD_SIZE).fill(false));
}

function countRevealedCells(grid) {
  let count = 0;
  for (let r = 0; r < BOARD_SIZE; r++) {
    for (let c = 0; c < BOARD_SIZE; c++) {
      if (grid[r][c]) count++;
    }
  }
  return count;
}

function saveRevealGrid(themeId, grid) {
  if (!themeId) return;
  try {
    let mask = '';
    for (let r = 0; r < BOARD_SIZE; r++) {
      for (let c = 0; c < BOARD_SIZE; c++) {
        mask += grid[r][c] ? '1' : '0';
      }
    }
    localStorage.setItem(REVEAL_STORAGE_KEY, JSON.stringify({ themeId, mask }));
  } catch {
    // Ignore storage errors.
  }
}

function loadRevealGrid(themeId, board) {
  const grid = createEmptyRevealGrid();
  try {
    const raw = localStorage.getItem(REVEAL_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && parsed.themeId === themeId && typeof parsed.mask === 'string' && parsed.mask.length === BOARD_SIZE * BOARD_SIZE) {
        for (let r = 0; r < BOARD_SIZE; r++) {
          for (let c = 0; c < BOARD_SIZE; c++) {
            grid[r][c] = parsed.mask[r * BOARD_SIZE + c] === '1';
          }
        }
      }
    }
  } catch {
    // Ignore corrupt payloads.
  }
  if (board) {
    for (let r = 0; r < BOARD_SIZE; r++) {
      for (let c = 0; c < BOARD_SIZE; c++) {
        if (board[r][c] !== 0) grid[r][c] = true;
      }
    }
  }
  return grid;
}

function resetRevealGrid(themeId) {
  revealedGrid = createEmptyRevealGrid();
  saveRevealGrid(themeId, revealedGrid);
}

let revealedGrid = isUnicornMode()
  ? loadRevealGrid(activeTheme.id, state.board)
  : createEmptyRevealGrid();
if (isUnicornMode()) {
  saveRevealGrid(activeTheme.id, revealedGrid);
  preloadUnicornArt();
}
saveState(state, activeMode);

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
    if (themeToastKicker) {
      themeToastKicker.textContent = theme.monochrome ? 'All-One Color' : 'New Theme';
    }
    themeToastName.textContent = theme.name;
    themeToast.classList.remove('hidden');
    clearTimeout(themeToastTimer);
    themeToastTimer = setTimeout(() => {
      themeToast.classList.add('hidden');
    }, 2700);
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

function syncModeUI() {
  const unicorn = isUnicornMode();
  const cfg = MODE_CONFIG[activeMode];
  if (document.body && document.body.classList) {
    document.body.classList.toggle('mode-unicorn', unicorn);
  }
  if (menuTitle) {
    menuTitle.textContent = cfg.title;
  }
  if (typeof document.title === 'string') {
    document.title = cfg.title;
  }
  if (canvas) {
    canvas.setAttribute('aria-label', `${cfg.title} game board`);
  }
  if (btnModeBoom) {
    btnModeBoom.classList.toggle('active', !unicorn);
    btnModeBoom.setAttribute('aria-selected', String(!unicorn));
  }
  if (btnModeUnicorn) {
    btnModeUnicorn.classList.toggle('active', unicorn);
    btnModeUnicorn.setAttribute('aria-selected', String(unicorn));
  }
}

function switchMode(nextMode) {
  if (nextMode !== 'boom' && nextMode !== 'unicorn') return;
  if (nextMode === activeMode) return;

  saveState(state, activeMode);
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
  menuThemeSelected = false;

  activeMode = nextMode;
  saveStoredMode(activeMode);
  const best = loadStoredBestScore(activeMode);
  state = loadSavedState(best, activeMode) || createInitialState(best);
  const deckInfo = ensureThemeDeck(state, activeMode);
  activeThemeIndex = deckInfo.index;
  saveState(state, activeMode);

  syncModeUI();
  applyTheme(deckInfo.theme, false);
  if (isUnicornMode()) {
    preloadUnicornArt();
    revealedGrid = loadRevealGrid(deckInfo.theme.id, state.board);
    saveRevealGrid(deckInfo.theme.id, revealedGrid);
  }
  updateHud(true);
  updateMenuContent();
  audio.pickup(isUnicornMode());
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

    if (isUnicornMode()) {
      if (state.combo === 1) {
        elComboLabel.textContent = '✨ SPARKLE';
      } else if (state.combo >= 4) {
        elComboLabel.textContent = `🦄 UNICORN ×${state.combo}`;
      } else {
        elComboLabel.textContent = `🦄 MAGIC ×${state.combo}`;
      }
    } else if (state.combo === 1) {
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

function restartGame({ keepCurrentTheme = false } = {}) {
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

  const list = getThemeList();
  const best = Math.max(state.bestScore, loadStoredBestScore(activeMode));
  const prevThemeIndex = activeThemeIndex;
  state = createInitialState(best);
  state.themeOrder = createShuffledThemeOrder(
    Math.random,
    keepCurrentTheme ? { firstIndex: prevThemeIndex } : { avoidFirstIndex: prevThemeIndex },
    list
  );
  state.themePos = 0;
  saveState(state, activeMode);

  const nextThemeInfo = ensureThemeDeck(state, activeMode);
  activeThemeIndex = nextThemeInfo.index;
  applyTheme(nextThemeInfo.theme, false);
  if (isUnicornMode()) {
    resetRevealGrid(nextThemeInfo.theme.id);
  }

  updateHud(true);
  updateMenuContent();
  computeLayout();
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

function drawFourPointStar(cx, cy, outerR, innerR, color) {
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const rad = i % 2 === 0 ? outerR : innerR;
    const angle = (Math.PI / 4) * i - Math.PI / 2;
    const x = cx + Math.cos(angle) * rad;
    const y = cy + Math.sin(angle) * rad;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
}

function drawHeart(cx, cy, size, color) {
  const s = size * 0.5;
  ctx.beginPath();
  ctx.moveTo(cx, cy + s * 0.85);
  ctx.bezierCurveTo(cx - s * 1.15, cy + s * 0.1, cx - s * 1.1, cy - s * 0.95, cx, cy - s * 0.35);
  ctx.bezierCurveTo(cx + s * 1.1, cy - s * 0.95, cx + s * 1.15, cy + s * 0.1, cx, cy + s * 0.85);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
}

function drawMiniHorn(cx, baseY, hornW, hornH) {
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(cx, baseY - hornH);
  ctx.lineTo(cx + hornW * 0.5, baseY);
  ctx.lineTo(cx - hornW * 0.5, baseY);
  ctx.closePath();
  const hg = ctx.createLinearGradient(cx, baseY - hornH, cx, baseY);
  hg.addColorStop(0, '#FFF8C4');
  hg.addColorStop(0.55, '#FFD166');
  hg.addColorStop(1, '#E09000');
  ctx.fillStyle = hg;
  ctx.fill();
  ctx.strokeStyle = 'rgba(180, 105, 0, 0.7)';
  ctx.lineWidth = Math.max(0.7, hornW * 0.1);
  ctx.lineJoin = 'round';
  ctx.stroke();

  // Spiral shimmer stripes
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.75)';
  ctx.lineWidth = Math.max(0.7, hornW * 0.08);
  ctx.beginPath();
  ctx.moveTo(cx - hornW * 0.22, baseY - hornH * 0.42);
  ctx.lineTo(cx + hornW * 0.2, baseY - hornH * 0.52);
  ctx.moveTo(cx - hornW * 0.32, baseY - hornH * 0.18);
  ctx.lineTo(cx + hornW * 0.32, baseY - hornH * 0.28);
  ctx.stroke();
  ctx.restore();
}

function drawThemedTile(x, y, size, color, options = {}) {
  const {
    alpha = 1,
    scale = 1,
    dim = false,
    glow = false,
    strokeColor = null,
    style = activeTheme.style,
    seed = 0,
    photoSlice = null,
  } = options;

  const drawSize = size * scale;
  if (drawSize <= 0.5) return;
  const dx = x + (size - drawSize) / 2;
  const dy = y + (size - drawSize) / 2;

  const radiusRatio =
    style === 'gummy' ? 0.36 :
    style === 'unicorn-candy' ? 0.3 :
    style === 'unicorn-pearl' ? 0.3 :
    style === 'unicorn-crystal' ? 0.24 :
    style === 'unicorn-rainbow' ? 0.26 :
    style === 'unicorn-glitter' ? 0.28 :
    style === 'unicorn-gold' ? 0.22 :
    style === 'ceramic' ? 0.28 :
    style === 'pixel' ? 0.04 :
    style === 'origami' ? 0.08 :
    style === 'blueprint' ? 0.08 :
    style === 'mosaic' ? 0.08 :
    style === 'chocolate' ? 0.12 :
    style === 'stitch' ? 0.18 :
    style === 'wood' ? 0.16 :
    style === 'lego' ? 0.14 :
    style === 'metallic' ? 0.14 :
    style === 'gem' ? 0.14 :
    style === 'marble' ? 0.18 :
    style === 'neon' ? 0.18 :
    style === 'ice' ? 0.2 :
    style === 'terrazzo' ? 0.18 :
    style === 'honeycomb' ? 0.18 :
    0.22;

  const r = Math.max(1.5, drawSize * radiusRatio);

  ctx.save();
  ctx.globalAlpha = alpha;

  if (glow) {
    ctx.shadowColor = activeTheme.monochrome
      ? hexToRgba(activeTheme.comboAccent, 0.78)
      : hexToRgba(color.hex, 0.65);
    ctx.shadowBlur = Math.max(10, drawSize * 0.42);
  }

  // Base fill (acts as crisp vibrant frame for unicorn photo-reveal tiles)
  roundedRectPath(ctx, dx, dy, drawSize, drawSize, r);
  if (style === 'metallic') {
    const mGrad = ctx.createLinearGradient(dx, dy, dx + drawSize, dy + drawSize);
    mGrad.addColorStop(0, color.dark);
    mGrad.addColorStop(0.24, color.light);
    mGrad.addColorStop(0.5, color.hex);
    mGrad.addColorStop(0.76, color.light);
    mGrad.addColorStop(1, color.dark);
    ctx.fillStyle = mGrad;
  } else if (style === 'pixel' || style === 'origami' || style === 'blueprint') {
    ctx.fillStyle = color.hex;
  } else if (style === 'neon') {
    ctx.fillStyle = '#121626';
  } else {
    const grad = ctx.createLinearGradient(dx, dy, dx + drawSize, dy + drawSize);
    grad.addColorStop(0, color.light);
    grad.addColorStop(0.46, color.hex);
    grad.addColorStop(1, color.dark);
    ctx.fillStyle = grad;
  }
  ctx.fill();

  if (glow) {
    ctx.shadowBlur = 0;
  }

  if (photoSlice && photoSlice.img && drawSize > 8) {
    const inset = Math.max(2.5, drawSize * 0.12);
    const innerSize = drawSize - inset * 2;
    const innerR = Math.max(2, r * 0.72);
    ctx.save();
    roundedRectPath(ctx, dx + inset, dy + inset, innerSize, innerSize, innerR);
    ctx.clip();
    ctx.drawImage(
      photoSlice.img,
      photoSlice.sx,
      photoSlice.sy,
      photoSlice.sw,
      photoSlice.sh,
      dx + inset,
      dy + inset,
      innerSize,
      innerSize
    );
    // Crisp crystal top highlight bar
    const glossH = Math.max(2, innerSize * 0.15);
    const gloss = ctx.createLinearGradient(dx, dy + inset, dx, dy + inset + glossH);
    gloss.addColorStop(0, 'rgba(255, 255, 255, 0.48)');
    gloss.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = gloss;
    ctx.fillRect(dx + inset, dy + inset, innerSize, glossH);
    ctx.restore();

    // Inner photo frame rim + tiny upper-left star glint
    roundedRectPath(ctx, dx + inset, dy + inset, innerSize, innerSize, innerR);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.72)';
    ctx.lineWidth = 1.1;
    ctx.stroke();

    drawFourPointStar(
      dx + inset + innerSize * 0.18,
      dy + inset + innerSize * 0.18,
      Math.max(2.2, drawSize * 0.085),
      Math.max(0.9, drawSize * 0.03),
      'rgba(255, 255, 255, 0.88)'
    );

    if (strokeColor) {
      roundedRectPath(ctx, dx + 0.75, dy + 0.75, drawSize - 1.5, drawSize - 1.5, r);
      ctx.strokeStyle = strokeColor;
      ctx.lineWidth = activeTheme.monochrome ? 2.4 : 1.9;
      ctx.stroke();
    }
    ctx.restore();
    return;
  }

  if (drawSize > 8) {
    if (style === 'lego') {
      // Plastic brick edge highlights & shadows
      const bevel = Math.max(1.4, drawSize * 0.085);
      roundedRectPath(ctx, dx + 0.6, dy + 0.6, drawSize - 1.2, drawSize - 1.2, r);
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.22)';
      ctx.lineWidth = Math.max(1, drawSize * 0.032);
      ctx.stroke();

      ctx.save();
      roundedRectPath(ctx, dx + bevel * 0.5, dy + bevel * 0.5, drawSize - bevel, drawSize - bevel, r * 0.78);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.26)';
      ctx.lineWidth = Math.max(1, drawSize * 0.035);
      ctx.stroke();
      ctx.restore();

      // Prominent centered 3D circular LEGO stud
      const cx = dx + drawSize * 0.5;
      const cy = dy + drawSize * 0.5;
      const studR = drawSize * 0.255;

      // Cast shadow down-right beneath stud
      ctx.beginPath();
      ctx.arc(cx + drawSize * 0.038, cy + drawSize * 0.056, studR * 1.03, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(0, 0, 0, 0.28)';
      ctx.fill();

      // Stud outer cylinder rim
      ctx.beginPath();
      ctx.arc(cx, cy, studR, 0, Math.PI * 2);
      const studGrad = ctx.createLinearGradient(cx - studR, cy - studR, cx + studR, cy + studR);
      studGrad.addColorStop(0, color.light);
      studGrad.addColorStop(0.55, color.hex);
      studGrad.addColorStop(1, color.dark);
      ctx.fillStyle = studGrad;
      ctx.fill();
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.16)';
      ctx.lineWidth = Math.max(0.8, drawSize * 0.022);
      ctx.stroke();

      // Stud top face subtle sheen + curved top-left highlight
      ctx.beginPath();
      ctx.arc(cx, cy, studR * 0.74, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.1)';
      ctx.fill();

      ctx.beginPath();
      ctx.arc(cx, cy, studR * 0.76, Math.PI * 1.06, Math.PI * 1.72);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.52)';
      ctx.lineWidth = Math.max(1.1, drawSize * 0.042);
      ctx.lineCap = 'round';
      ctx.stroke();
    } else if (style === 'ceramic') {
      // Pillowed kiln-glazed porcelain tile with darkened rim pooling
      ctx.save();
      roundedRectPath(ctx, dx, dy, drawSize, drawSize, r);
      ctx.clip();

      const glazePool = ctx.createRadialGradient(
        dx + drawSize * 0.44,
        dy + drawSize * 0.4,
        drawSize * 0.12,
        dx + drawSize * 0.5,
        dy + drawSize * 0.5,
        drawSize * 0.74
      );
      glazePool.addColorStop(0, 'rgba(255, 255, 255, 0.28)');
      glazePool.addColorStop(0.58, 'rgba(255, 255, 255, 0.0)');
      glazePool.addColorStop(1, 'rgba(0, 0, 0, 0.28)');
      ctx.fillStyle = glazePool;
      ctx.fillRect(dx, dy, drawSize, drawSize);

      // Curved glossy porcelain sheen arc
      ctx.beginPath();
      ctx.moveTo(dx + drawSize * 0.18, dy + drawSize * 0.42);
      ctx.quadraticCurveTo(
        dx + drawSize * 0.22,
        dy + drawSize * 0.15,
        dx + drawSize * 0.62,
        dy + drawSize * 0.16
      );
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.58)';
      ctx.lineWidth = Math.max(1.5, drawSize * 0.068);
      ctx.lineCap = 'round';
      ctx.stroke();

      // Tiny bright glaze reflection dot
      ctx.beginPath();
      ctx.arc(dx + drawSize * 0.72, dy + drawSize * 0.22, Math.max(1, drawSize * 0.042), 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.55)';
      ctx.fill();
      ctx.restore();

      roundedRectPath(ctx, dx + 0.75, dy + 0.75, drawSize - 1.5, drawSize - 1.5, r);
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.16)';
      ctx.lineWidth = 1.1;
      ctx.stroke();
    } else if (style === 'wood') {
      // Warm chamfered wooden toy block with deterministic curved wood grain
      ctx.save();
      roundedRectPath(ctx, dx, dy, drawSize, drawSize, r);
      ctx.clip();

      const phase = ((seed * 1.7) % 1) * drawSize * 0.12;
      const lines = 4;
      for (let i = 0; i < lines; i++) {
        const y0 = dy + drawSize * (0.18 + i * 0.21) + (phase * (i % 2 === 0 ? 1 : -1) * 0.5);
        const bend = drawSize * (i % 2 === 0 ? 0.08 : -0.07);
        ctx.beginPath();
        ctx.moveTo(dx - 2, y0);
        ctx.bezierCurveTo(
          dx + drawSize * 0.32, y0 + bend,
          dx + drawSize * 0.68, y0 - bend,
          dx + drawSize + 2, y0 + bend * 0.3
        );
        ctx.strokeStyle = i % 2 === 0 ? 'rgba(0, 0, 0, 0.12)' : 'rgba(255, 240, 215, 0.12)';
        ctx.lineWidth = Math.max(1, drawSize * 0.042);
        ctx.stroke();
      }
      ctx.restore();

      // Chamfered satin rim
      const inset = Math.max(1.5, drawSize * 0.1);
      roundedRectPath(ctx, dx + inset, dy + inset, drawSize - inset * 2, drawSize - inset * 2, r * 0.6);
      ctx.strokeStyle = 'rgba(255, 248, 232, 0.22)';
      ctx.lineWidth = Math.max(0.9, drawSize * 0.028);
      ctx.stroke();

      roundedRectPath(ctx, dx + 0.6, dy + 0.6, drawSize - 1.2, drawSize - 1.2, r);
      ctx.strokeStyle = 'rgba(40, 22, 10, 0.28)';
      ctx.lineWidth = 1.2;
      ctx.stroke();
    } else if (style === 'gummy') {
      // Squishy translucent candy cube with glowing inner core and plump jelly sheen
      ctx.save();
      roundedRectPath(ctx, dx, dy, drawSize, drawSize, r);
      ctx.clip();

      const core = ctx.createRadialGradient(
        dx + drawSize * 0.5,
        dy + drawSize * 0.56,
        drawSize * 0.04,
        dx + drawSize * 0.5,
        dy + drawSize * 0.52,
        drawSize * 0.55
      );
      core.addColorStop(0, 'rgba(255, 255, 255, 0.38)');
      core.addColorStop(0.65, 'rgba(255, 255, 255, 0.02)');
      core.addColorStop(1, 'rgba(0, 0, 0, 0.16)');
      ctx.fillStyle = core;
      ctx.fillRect(dx, dy, drawSize, drawSize);

      // Plump diagonal candy highlight oval
      ctx.save();
      ctx.translate(dx + drawSize * 0.31, dy + drawSize * 0.27);
      ctx.rotate(-0.55);
      ctx.beginPath();
      ctx.ellipse(0, 0, drawSize * 0.2, drawSize * 0.088, 0, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.56)';
      ctx.fill();
      ctx.restore();

      // Secondary sparkle dot & bottom bounce glow
      ctx.beginPath();
      ctx.arc(dx + drawSize * 0.54, dy + drawSize * 0.19, Math.max(1, drawSize * 0.04), 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.45)';
      ctx.fill();

      ctx.beginPath();
      ctx.arc(dx + drawSize * 0.68, dy + drawSize * 0.76, drawSize * 0.1, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.2)';
      ctx.fill();
      ctx.restore();
    } else if (style === 'gem') {
      // Multi-plane cut gemstone with crisp facets and bright center table
      ctx.save();
      roundedRectPath(ctx, dx, dy, drawSize, drawSize, r);
      ctx.clip();
      const pad = drawSize * 0.24;

      // Top facet
      ctx.beginPath();
      ctx.moveTo(dx, dy);
      ctx.lineTo(dx + drawSize, dy);
      ctx.lineTo(dx + drawSize - pad, dy + pad);
      ctx.lineTo(dx + pad, dy + pad);
      ctx.closePath();
      ctx.fillStyle = 'rgba(255, 255, 255, 0.38)';
      ctx.fill();

      // Left facet
      ctx.beginPath();
      ctx.moveTo(dx, dy);
      ctx.lineTo(dx + pad, dy + pad);
      ctx.lineTo(dx + pad, dy + drawSize - pad);
      ctx.lineTo(dx, dy + drawSize);
      ctx.closePath();
      ctx.fillStyle = 'rgba(255, 255, 255, 0.18)';
      ctx.fill();

      // Right facet
      ctx.beginPath();
      ctx.moveTo(dx + drawSize, dy);
      ctx.lineTo(dx + drawSize, dy + drawSize);
      ctx.lineTo(dx + drawSize - pad, dy + drawSize - pad);
      ctx.lineTo(dx + drawSize - pad, dy + pad);
      ctx.closePath();
      ctx.fillStyle = 'rgba(0, 0, 0, 0.18)';
      ctx.fill();

      // Bottom facet
      ctx.beginPath();
      ctx.moveTo(dx, dy + drawSize);
      ctx.lineTo(dx + pad, dy + drawSize - pad);
      ctx.lineTo(dx + drawSize - pad, dy + drawSize - pad);
      ctx.lineTo(dx + drawSize, dy + drawSize);
      ctx.closePath();
      ctx.fillStyle = 'rgba(0, 0, 0, 0.3)';
      ctx.fill();

      // Diagonal crystal glint across center table
      ctx.beginPath();
      ctx.moveTo(dx + drawSize * 0.15, dy + drawSize * 0.72);
      ctx.lineTo(dx + drawSize * 0.72, dy + drawSize * 0.15);
      ctx.lineTo(dx + drawSize * 0.85, dy + drawSize * 0.15);
      ctx.lineTo(dx + drawSize * 0.15, dy + drawSize * 0.85);
      ctx.closePath();
      ctx.fillStyle = 'rgba(255, 255, 255, 0.18)';
      ctx.fill();

      // Center table
      roundedRectPath(ctx, dx + pad, dy + pad, drawSize - pad * 2, drawSize - pad * 2, Math.max(1.5, r * 0.35));
      ctx.fillStyle = hexToRgba(color.hex, 0.7);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.34)';
      ctx.lineWidth = Math.max(0.8, drawSize * 0.025);
      ctx.stroke();

      // Upper-left diamond sparkle
      ctx.beginPath();
      ctx.arc(dx + pad * 0.92, dy + pad * 0.92, Math.max(1.1, drawSize * 0.046), 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.82)';
      ctx.fill();
      ctx.restore();
    } else if (style === 'metallic') {
      // Brushed bullion metal with fine horizontal grain and crisp inner bevel
      ctx.save();
      roundedRectPath(ctx, dx, dy, drawSize, drawSize, r);
      ctx.clip();

      const stepY = Math.max(2.5, drawSize * 0.09);
      for (let py = dy + 2; py < dy + drawSize - 1; py += stepY) {
        ctx.beginPath();
        ctx.moveTo(dx, py);
        ctx.lineTo(dx + drawSize, py);
        ctx.strokeStyle = (Math.round(py) % 2 === 0)
          ? 'rgba(255, 255, 255, 0.11)'
          : 'rgba(0, 0, 0, 0.07)';
        ctx.lineWidth = 1;
        ctx.stroke();
      }
      ctx.restore();

      const inset = Math.max(2, drawSize * 0.14);
      roundedRectPath(ctx, dx + inset, dy + inset, drawSize - inset * 2, drawSize - inset * 2, r * 0.55);
      ctx.strokeStyle = 'rgba(255, 252, 224, 0.52)';
      ctx.lineWidth = Math.max(1, drawSize * 0.035);
      ctx.stroke();

      roundedRectPath(ctx, dx + 0.75, dy + 0.75, drawSize - 1.5, drawSize - 1.5, r);
      ctx.strokeStyle = 'rgba(60, 42, 0, 0.34)';
      ctx.lineWidth = 1.25;
      ctx.stroke();
    } else if (style === 'pixel') {
      // Crisp 8-bit arcade block with chunky stepped highlight & shadow bars
      const bar = Math.max(2, Math.round(drawSize * 0.14));
      ctx.fillStyle = color.light;
      ctx.fillRect(dx, dy, drawSize, bar);
      ctx.fillRect(dx, dy, bar, drawSize);

      ctx.fillStyle = color.dark;
      ctx.fillRect(dx, dy + drawSize - bar, drawSize, bar);
      ctx.fillRect(dx + drawSize - bar, dy, bar, drawSize);

      // Tiny square retro glint in top-left of inner face
      const glint = Math.max(2, Math.round(drawSize * 0.11));
      ctx.fillStyle = 'rgba(255, 255, 255, 0.65)';
      ctx.fillRect(dx + bar + 1, dy + bar + 1, glint, glint);

      ctx.strokeStyle = 'rgba(10, 14, 22, 0.45)';
      ctx.lineWidth = Math.max(1, drawSize * 0.03);
      ctx.strokeRect(dx + 0.5, dy + 0.5, drawSize - 1, drawSize - 1);
    } else if (style === 'marble') {
      // Polished veined stone with deterministic diagonal mineral veins
      ctx.save();
      roundedRectPath(ctx, dx, dy, drawSize, drawSize, r);
      ctx.clip();

      const s1 = ((seed * 3.17) % 1);
      const s2 = ((seed * 5.41) % 1);
      // Primary dark mineral vein
      ctx.beginPath();
      ctx.moveTo(dx - 2, dy + drawSize * (0.18 + s1 * 0.52));
      ctx.bezierCurveTo(
        dx + drawSize * 0.32, dy + drawSize * (0.1 + s2 * 0.4),
        dx + drawSize * 0.66, dy + drawSize * (0.55 - s1 * 0.28),
        dx + drawSize + 2, dy + drawSize * (0.28 + s2 * 0.55)
      );
      ctx.strokeStyle = 'rgba(54, 65, 84, 0.28)';
      ctx.lineWidth = Math.max(1, drawSize * 0.055);
      ctx.stroke();

      // Secondary branching soft vein
      ctx.beginPath();
      ctx.moveTo(dx + drawSize * (0.2 + s2 * 0.5), dy - 2);
      ctx.bezierCurveTo(
        dx + drawSize * 0.48, dy + drawSize * 0.35,
        dx + drawSize * 0.58, dy + drawSize * 0.68,
        dx + drawSize * (0.85 - s1 * 0.4), dy + drawSize + 2
      );
      ctx.strokeStyle = 'rgba(72, 85, 108, 0.2)';
      ctx.lineWidth = Math.max(0.8, drawSize * 0.032);
      ctx.stroke();

      // White mineral shimmer line
      ctx.beginPath();
      ctx.moveTo(dx, dy + drawSize * (0.72 - s2 * 0.35));
      ctx.quadraticCurveTo(dx + drawSize * 0.5, dy + drawSize * 0.38, dx + drawSize, dy + drawSize * (0.15 + s1 * 0.25));
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.62)';
      ctx.lineWidth = Math.max(1, drawSize * 0.038);
      ctx.stroke();

      // Gloss reflection strip
      const sheen = ctx.createLinearGradient(dx, dy, dx + drawSize * 0.7, dy + drawSize * 0.7);
      sheen.addColorStop(0, 'rgba(255, 255, 255, 0.36)');
      sheen.addColorStop(0.5, 'rgba(255, 255, 255, 0.0)');
      sheen.addColorStop(1, 'rgba(40, 50, 68, 0.14)');
      ctx.fillStyle = sheen;
      ctx.fillRect(dx, dy, drawSize, drawSize);
      ctx.restore();

      roundedRectPath(ctx, dx + 0.7, dy + 0.7, drawSize - 1.4, drawSize - 1.4, r);
      ctx.strokeStyle = 'rgba(40, 50, 68, 0.24)';
      ctx.lineWidth = 1.1;
      ctx.stroke();
    } else if (style === 'neon') {
      // Dark tinted inner core with glowing outer neon tube & bright center hairline
      const inset = Math.max(2.5, drawSize * 0.16);
      roundedRectPath(ctx, dx + inset * 0.7, dy + inset * 0.7, drawSize - inset * 1.4, drawSize - inset * 1.4, r * 0.78);
      ctx.fillStyle = hexToRgba(color.hex, 0.16);
      ctx.fill();

      ctx.save();
      ctx.shadowColor = hexToRgba(color.hex, 0.92);
      ctx.shadowBlur = Math.max(5, drawSize * 0.2);
      roundedRectPath(ctx, dx + inset * 0.55, dy + inset * 0.55, drawSize - inset * 1.1, drawSize - inset * 1.1, r * 0.8);
      ctx.strokeStyle = color.hex;
      ctx.lineWidth = Math.max(2, drawSize * 0.085);
      ctx.stroke();
      ctx.restore();

      roundedRectPath(ctx, dx + inset * 0.55, dy + inset * 0.55, drawSize - inset * 1.1, drawSize - inset * 1.1, r * 0.8);
      ctx.strokeStyle = color.light;
      ctx.lineWidth = Math.max(0.9, drawSize * 0.028);
      ctx.stroke();

      // Inner neon accent corner dot
      ctx.beginPath();
      ctx.arc(dx + drawSize * 0.5, dy + drawSize * 0.5, Math.max(1.5, drawSize * 0.09), 0, Math.PI * 2);
      ctx.fillStyle = hexToRgba(color.light, 0.36);
      ctx.fill();
    } else if (style === 'ice') {
      // Translucent frosted glacier cube with diagonal frost shards & snowy top rim
      ctx.save();
      roundedRectPath(ctx, dx, dy, drawSize, drawSize, r);
      ctx.clip();

      // Diagonal frost fracture facets
      ctx.beginPath();
      ctx.moveTo(dx, dy + drawSize * 0.55);
      ctx.lineTo(dx + drawSize * 0.45, dy);
      ctx.lineTo(dx + drawSize * 0.72, dy);
      ctx.lineTo(dx + drawSize * 0.18, dy + drawSize);
      ctx.lineTo(dx, dy + drawSize);
      ctx.closePath();
      ctx.fillStyle = 'rgba(255, 255, 255, 0.28)';
      ctx.fill();

      ctx.beginPath();
      ctx.moveTo(dx + drawSize * 0.62, dy + drawSize);
      ctx.lineTo(dx + drawSize, dy + drawSize * 0.35);
      ctx.lineTo(dx + drawSize, dy + drawSize);
      ctx.closePath();
      ctx.fillStyle = 'rgba(255, 255, 255, 0.18)';
      ctx.fill();

      // Top snowy frost sheen
      const topFrost = ctx.createLinearGradient(dx, dy, dx, dy + drawSize * 0.35);
      topFrost.addColorStop(0, 'rgba(255, 255, 255, 0.58)');
      topFrost.addColorStop(1, 'rgba(255, 255, 255, 0.0)');
      ctx.fillStyle = topFrost;
      ctx.fillRect(dx, dy, drawSize, drawSize * 0.35);

      // Tiny frost glint
      ctx.beginPath();
      ctx.moveTo(dx + drawSize * 0.2, dy + drawSize * 0.24);
      ctx.lineTo(dx + drawSize * 0.34, dy + drawSize * 0.14);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
      ctx.lineWidth = Math.max(1.2, drawSize * 0.05);
      ctx.lineCap = 'round';
      ctx.stroke();
      ctx.restore();

      roundedRectPath(ctx, dx + 1, dy + 1, drawSize - 2, drawSize - 2, r * 0.94);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.68)';
      ctx.lineWidth = Math.max(1.2, drawSize * 0.042);
      ctx.stroke();
    } else if (style === 'stitch') {
      // Tactile fabric patchwork tile with subtle weave + dashed cream thread border
      ctx.save();
      roundedRectPath(ctx, dx, dy, drawSize, drawSize, r);
      ctx.clip();
      const weaveStep = Math.max(3, drawSize * 0.12);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
      ctx.lineWidth = 1;
      for (let i = 0; i < drawSize; i += weaveStep) {
        ctx.beginPath();
        ctx.moveTo(dx + i, dy);
        ctx.lineTo(dx + i, dy + drawSize);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(dx, dy + i);
        ctx.lineTo(dx + drawSize, dy + i);
        ctx.stroke();
      }
      ctx.restore();

      const inset = Math.max(2.6, drawSize * 0.14);
      ctx.save();
      roundedRectPath(ctx, dx + inset, dy + inset, drawSize - inset * 2, drawSize - inset * 2, Math.max(2, r * 0.55));
      ctx.setLineDash([Math.max(2.5, drawSize * 0.095), Math.max(2, drawSize * 0.07)]);
      ctx.strokeStyle = 'rgba(255, 248, 232, 0.85)';
      ctx.lineWidth = Math.max(1.1, drawSize * 0.042);
      ctx.lineCap = 'round';
      ctx.stroke();
      ctx.restore();

      roundedRectPath(ctx, dx + 0.6, dy + 0.6, drawSize - 1.2, drawSize - 1.2, r);
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.22)';
      ctx.lineWidth = 1;
      ctx.stroke();
    } else if (style === 'terrazzo') {
      // Smooth honed stone speckled with colorful angular mineral flecks
      ctx.save();
      roundedRectPath(ctx, dx, dy, drawSize, drawSize, r);
      ctx.clip();
      const chipColors = ['#D65E4B', '#2F798F', '#E6A72E', '#4F7A5A', '#4A4340', '#A3658C'];
      const chipCount = 7;
      for (let i = 0; i < chipCount; i++) {
        const h1 = ((seed * 13 + i * 29 + 7) % 17) / 17;
        const h2 = ((seed * 19 + i * 11 + 3) % 17) / 17;
        const h3 = ((seed * 7 + i * 23 + 5) % 13) / 13;
        const cx = dx + drawSize * (0.14 + h1 * 0.72);
        const cy = dy + drawSize * (0.14 + h2 * 0.72);
        const sz = Math.max(2, drawSize * (0.07 + h3 * 0.065));
        ctx.fillStyle = chipColors[(i + seed) % chipColors.length];
        ctx.beginPath();
        ctx.moveTo(cx - sz, cy - sz * 0.4);
        ctx.lineTo(cx + sz * 0.6, cy - sz * 0.8);
        ctx.lineTo(cx + sz * 0.9, cy + sz * 0.5);
        ctx.lineTo(cx - sz * 0.3, cy + sz * 0.8);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();

      roundedRectPath(ctx, dx + 0.7, dy + 0.7, drawSize - 1.4, drawSize - 1.4, r);
      ctx.strokeStyle = 'rgba(40, 32, 26, 0.22)';
      ctx.lineWidth = 1.1;
      ctx.stroke();
    } else if (style === 'origami') {
      // Crisp folded paper square split along diagonal crease with corner fold
      ctx.save();
      roundedRectPath(ctx, dx, dy, drawSize, drawSize, r);
      ctx.clip();

      // Upper-left illuminated flap
      ctx.beginPath();
      ctx.moveTo(dx, dy);
      ctx.lineTo(dx + drawSize, dy);
      ctx.lineTo(dx, dy + drawSize);
      ctx.closePath();
      ctx.fillStyle = color.light;
      ctx.fill();

      // Lower-right shaded flap
      ctx.beginPath();
      ctx.moveTo(dx + drawSize, dy);
      ctx.lineTo(dx + drawSize, dy + drawSize);
      ctx.lineTo(dx, dy + drawSize);
      ctx.closePath();
      ctx.fillStyle = color.dark;
      ctx.fill();

      // Crisp diagonal crease highlight/shadow
      ctx.beginPath();
      ctx.moveTo(dx, dy + drawSize);
      ctx.lineTo(dx + drawSize, dy);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.38)';
      ctx.lineWidth = Math.max(1, drawSize * 0.032);
      ctx.stroke();

      // Bottom-right tiny folded-over corner triangle
      const fold = drawSize * 0.26;
      ctx.beginPath();
      ctx.moveTo(dx + drawSize - fold, dy + drawSize);
      ctx.lineTo(dx + drawSize, dy + drawSize - fold);
      ctx.lineTo(dx + drawSize - fold, dy + drawSize - fold);
      ctx.closePath();
      ctx.fillStyle = color.hex;
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(dx + drawSize - fold, dy + drawSize);
      ctx.lineTo(dx + drawSize, dy + drawSize - fold);
      ctx.lineTo(dx + drawSize, dy + drawSize);
      ctx.closePath();
      ctx.fillStyle = 'rgba(255, 255, 255, 0.72)';
      ctx.fill();
      ctx.restore();

      roundedRectPath(ctx, dx + 0.6, dy + 0.6, drawSize - 1.2, drawSize - 1.2, r);
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.16)';
      ctx.lineWidth = 1;
      ctx.stroke();
    } else if (style === 'mosaic') {
      // 2x2 glossy ceramic mini-mosaic with crisp mortar cross-lines
      const grout = Math.max(1.4, drawSize * 0.068);
      const sub = (drawSize - grout * 3) / 2;
      ctx.fillStyle = 'rgba(246, 240, 228, 0.85)';
      roundedRectPath(ctx, dx, dy, drawSize, drawSize, r);
      ctx.fill();

      for (let sr = 0; sr < 2; sr++) {
        for (let sc = 0; sc < 2; sc++) {
          const sx = dx + grout + sc * (sub + grout);
          const sy = dy + grout + sr * (sub + grout);
          roundedRectPath(ctx, sx, sy, sub, sub, Math.max(1.2, sub * 0.18));
          const sg = ctx.createLinearGradient(sx, sy, sx + sub, sy + sub);
          sg.addColorStop(0, color.light);
          sg.addColorStop(0.55, color.hex);
          sg.addColorStop(1, color.dark);
          ctx.fillStyle = sg;
          ctx.fill();

          ctx.fillStyle = 'rgba(255, 255, 255, 0.36)';
          ctx.fillRect(sx + 1.5, sy + 1.5, Math.max(1.5, sub * 0.42), Math.max(1.2, sub * 0.18));
        }
      }
    } else if (style === 'honeycomb') {
      // Warm beveled wax tile with embossed centered 3D hexagon cell
      const cx = dx + drawSize * 0.5;
      const cy = dy + drawSize * 0.5;
      const hexR = drawSize * 0.33;

      const traceHex = (rad) => {
        ctx.beginPath();
        for (let i = 0; i < 6; i++) {
          const a = (Math.PI / 3) * i - Math.PI / 6;
          const hx = cx + Math.cos(a) * rad;
          const hy = cy + Math.sin(a) * rad;
          if (i === 0) ctx.moveTo(hx, hy);
          else ctx.lineTo(hx, hy);
        }
        ctx.closePath();
      };

      traceHex(hexR);
      ctx.fillStyle = 'rgba(0, 0, 0, 0.22)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(255, 245, 200, 0.52)';
      ctx.lineWidth = Math.max(1, drawSize * 0.042);
      ctx.stroke();

      traceHex(hexR * 0.68);
      const hg = ctx.createRadialGradient(cx - hexR * 0.2, cy - hexR * 0.2, 1, cx, cy, hexR * 0.72);
      hg.addColorStop(0, color.light);
      hg.addColorStop(1, color.hex);
      ctx.fillStyle = hg;
      ctx.fill();

      roundedRectPath(ctx, dx + 0.7, dy + 0.7, drawSize - 1.4, drawSize - 1.4, r);
      ctx.strokeStyle = 'rgba(90, 56, 0, 0.24)';
      ctx.lineWidth = 1.1;
      ctx.stroke();
    } else if (style === 'blueprint') {
      // Technical drafting block with internal schematic grid & crisp white corner ticks
      const inset = Math.max(2, drawSize * 0.14);
      ctx.strokeStyle = 'rgba(218, 240, 255, 0.26)';
      ctx.lineWidth = 0.9;
      ctx.beginPath();
      ctx.moveTo(dx + drawSize * 0.5, dy + 2);
      ctx.lineTo(dx + drawSize * 0.5, dy + drawSize - 2);
      ctx.moveTo(dx + 2, dy + drawSize * 0.5);
      ctx.lineTo(dx + drawSize - 2, dy + drawSize * 0.5);
      ctx.stroke();

      // White technical L-corner brackets
      const tick = Math.max(3, drawSize * 0.18);
      ctx.strokeStyle = 'rgba(235, 248, 255, 0.9)';
      ctx.lineWidth = Math.max(1.1, drawSize * 0.04);
      ctx.lineCap = 'square';
      ctx.beginPath();
      // TL
      ctx.moveTo(dx + inset, dy + inset + tick);
      ctx.lineTo(dx + inset, dy + inset);
      ctx.lineTo(dx + inset + tick, dy + inset);
      // TR
      ctx.moveTo(dx + drawSize - inset - tick, dy + inset);
      ctx.lineTo(dx + drawSize - inset, dy + inset);
      ctx.lineTo(dx + drawSize - inset, dy + inset + tick);
      // BL
      ctx.moveTo(dx + inset, dy + drawSize - inset - tick);
      ctx.lineTo(dx + inset, dy + drawSize - inset);
      ctx.lineTo(dx + inset + tick, dy + drawSize - inset);
      // BR
      ctx.moveTo(dx + drawSize - inset - tick, dy + drawSize - inset);
      ctx.lineTo(dx + drawSize - inset, dy + drawSize - inset);
      ctx.lineTo(dx + drawSize - inset, dy + drawSize - inset - tick);
      ctx.stroke();

      roundedRectPath(ctx, dx + 0.7, dy + 0.7, drawSize - 1.4, drawSize - 1.4, r);
      ctx.strokeStyle = 'rgba(220, 242, 255, 0.7)';
      ctx.lineWidth = 1.2;
      ctx.stroke();
    } else if (style === 'chocolate') {
      // Embossed segmented chocolate bar square with deep beveled inner slab
      const pad = drawSize * 0.19;

      // Top bevel
      ctx.beginPath();
      ctx.moveTo(dx, dy);
      ctx.lineTo(dx + drawSize, dy);
      ctx.lineTo(dx + drawSize - pad, dy + pad);
      ctx.lineTo(dx + pad, dy + pad);
      ctx.closePath();
      ctx.fillStyle = 'rgba(255, 224, 200, 0.28)';
      ctx.fill();

      // Left bevel
      ctx.beginPath();
      ctx.moveTo(dx, dy);
      ctx.lineTo(dx + pad, dy + pad);
      ctx.lineTo(dx + pad, dy + drawSize - pad);
      ctx.lineTo(dx, dy + drawSize);
      ctx.closePath();
      ctx.fillStyle = 'rgba(255, 224, 200, 0.14)';
      ctx.fill();

      // Right bevel
      ctx.beginPath();
      ctx.moveTo(dx + drawSize, dy);
      ctx.lineTo(dx + drawSize, dy + drawSize);
      ctx.lineTo(dx + drawSize - pad, dy + drawSize - pad);
      ctx.lineTo(dx + drawSize - pad, dy + pad);
      ctx.closePath();
      ctx.fillStyle = 'rgba(0, 0, 0, 0.24)';
      ctx.fill();

      // Bottom bevel
      ctx.beginPath();
      ctx.moveTo(dx, dy + drawSize);
      ctx.lineTo(dx + pad, dy + drawSize - pad);
      ctx.lineTo(dx + drawSize - pad, dy + drawSize - pad);
      ctx.lineTo(dx + drawSize, dy + drawSize);
      ctx.closePath();
      ctx.fillStyle = 'rgba(0, 0, 0, 0.36)';
      ctx.fill();

      // Raised cocoa center slab with glossy diagonal sheen
      roundedRectPath(ctx, dx + pad, dy + pad, drawSize - pad * 2, drawSize - pad * 2, Math.max(1.5, r * 0.45));
      const cg = ctx.createLinearGradient(dx + pad, dy + pad, dx + drawSize - pad, dy + drawSize - pad);
      cg.addColorStop(0, color.light);
      cg.addColorStop(0.32, color.hex);
      cg.addColorStop(1, color.dark);
      ctx.fillStyle = cg;
      ctx.fill();

      roundedRectPath(ctx, dx + 0.7, dy + 0.7, drawSize - 1.4, drawSize - 1.4, r);
      ctx.strokeStyle = 'rgba(30, 12, 4, 0.42)';
      ctx.lineWidth = 1.2;
      ctx.stroke();
    } else if (style === 'unicorn-candy') {
      // Kawaii pastel unicorn face block with golden spiral horn, ears, cute eyes & rosy blush!
      ctx.save();
      roundedRectPath(ctx, dx, dy, drawSize, drawSize, r);
      ctx.clip();

      // Soft inner white cloud glow
      const glowG = ctx.createRadialGradient(
        dx + drawSize * 0.5, dy + drawSize * 0.58, drawSize * 0.05,
        dx + drawSize * 0.5, dy + drawSize * 0.56, drawSize * 0.55
      );
      glowG.addColorStop(0, 'rgba(255, 255, 255, 0.48)');
      glowG.addColorStop(1, 'rgba(255, 255, 255, 0)');
      ctx.fillStyle = glowG;
      ctx.fillRect(dx, dy, drawSize, drawSize);

      // Cute white ears behind horn
      const earY = dy + drawSize * 0.36;
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.moveTo(dx + drawSize * 0.22, earY);
      ctx.lineTo(dx + drawSize * 0.17, dy + drawSize * 0.15);
      ctx.lineTo(dx + drawSize * 0.35, dy + drawSize * 0.28);
      ctx.closePath();
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(dx + drawSize * 0.78, earY);
      ctx.lineTo(dx + drawSize * 0.83, dy + drawSize * 0.15);
      ctx.lineTo(dx + drawSize * 0.65, dy + drawSize * 0.28);
      ctx.closePath();
      ctx.fill();

      // Pink inner ear triangles
      ctx.fillStyle = '#FF9CD2';
      ctx.beginPath();
      ctx.moveTo(dx + drawSize * 0.24, earY - 1);
      ctx.lineTo(dx + drawSize * 0.2, dy + drawSize * 0.2);
      ctx.lineTo(dx + drawSize * 0.31, dy + drawSize * 0.29);
      ctx.closePath();
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(dx + drawSize * 0.76, earY - 1);
      ctx.lineTo(dx + drawSize * 0.8, dy + drawSize * 0.2);
      ctx.lineTo(dx + drawSize * 0.69, dy + drawSize * 0.29);
      ctx.closePath();
      ctx.fill();

      // Golden horn right on top center
      drawMiniHorn(dx + drawSize * 0.5, dy + drawSize * 0.38, drawSize * 0.19, drawSize * 0.31);

      // Little white unicorn snout/face oval
      ctx.beginPath();
      ctx.ellipse(dx + drawSize * 0.5, dy + drawSize * 0.62, drawSize * 0.32, drawSize * 0.26, 0, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
      ctx.fill();

      if (drawSize >= 20) {
        // Glossy kawaii eyes with white catchlights
        const eyeR = Math.max(1.2, drawSize * 0.056);
        const eyeY = dy + drawSize * 0.58;
        ctx.fillStyle = '#361A47';
        ctx.beginPath();
        ctx.arc(dx + drawSize * 0.38, eyeY, eyeR, 0, Math.PI * 2);
        ctx.arc(dx + drawSize * 0.62, eyeY, eyeR, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = '#FFFFFF';
        ctx.beginPath();
        ctx.arc(dx + drawSize * 0.395, eyeY - eyeR * 0.34, eyeR * 0.38, 0, Math.PI * 2);
        ctx.arc(dx + drawSize * 0.635, eyeY - eyeR * 0.34, eyeR * 0.38, 0, Math.PI * 2);
        ctx.fill();

        // Rosy blush cheeks
        ctx.fillStyle = 'rgba(255, 118, 184, 0.62)';
        ctx.beginPath();
        ctx.ellipse(dx + drawSize * 0.29, dy + drawSize * 0.66, drawSize * 0.072, drawSize * 0.04, 0, 0, Math.PI * 2);
        ctx.ellipse(dx + drawSize * 0.71, dy + drawSize * 0.66, drawSize * 0.072, drawSize * 0.04, 0, 0, Math.PI * 2);
        ctx.fill();

        // Tiny sweet smile
        ctx.strokeStyle = '#C94292';
        ctx.lineWidth = Math.max(1, drawSize * 0.032);
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(dx + drawSize * 0.45, dy + drawSize * 0.68);
        ctx.quadraticCurveTo(dx + drawSize * 0.5, dy + drawSize * 0.73, dx + drawSize * 0.55, dy + drawSize * 0.68);
        ctx.stroke();
      }
      ctx.restore();

      roundedRectPath(ctx, dx + 0.8, dy + 0.8, drawSize - 1.6, drawSize - 1.6, r);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.6)';
      ctx.lineWidth = 1.2;
      ctx.stroke();
    } else if (style === 'unicorn-crystal') {
      // Iridescent pastel crystal with golden unicorn horn & twinkling 4-point star
      ctx.save();
      roundedRectPath(ctx, dx, dy, drawSize, drawSize, r);
      ctx.clip();

      const iri = ctx.createLinearGradient(dx, dy, dx + drawSize, dy + drawSize);
      iri.addColorStop(0, 'rgba(255, 255, 255, 0.46)');
      iri.addColorStop(0.35, 'rgba(255, 160, 224, 0.22)');
      iri.addColorStop(0.7, 'rgba(130, 224, 255, 0.26)');
      iri.addColorStop(1, 'rgba(255, 232, 130, 0.3)');
      ctx.fillStyle = iri;
      ctx.fillRect(dx, dy, drawSize, drawSize);

      drawMiniHorn(dx + drawSize * 0.5, dy + drawSize * 0.76, drawSize * 0.28, drawSize * 0.56);
      drawFourPointStar(dx + drawSize * 0.26, dy + drawSize * 0.28, drawSize * 0.13, drawSize * 0.045, '#FFFFFF');
      drawFourPointStar(dx + drawSize * 0.76, dy + drawSize * 0.34, drawSize * 0.085, drawSize * 0.03, '#FFF6B8');
      ctx.restore();

      roundedRectPath(ctx, dx + 0.8, dy + 0.8, drawSize - 1.6, drawSize - 1.6, r);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.68)';
      ctx.lineWidth = 1.25;
      ctx.stroke();
    } else if (style === 'unicorn-pearl') {
      // Pearlescent unicorn pink glaze with glowing iridescent sheen, tiny horn & star
      ctx.save();
      roundedRectPath(ctx, dx, dy, drawSize, drawSize, r);
      ctx.clip();

      const pearl = ctx.createRadialGradient(
        dx + drawSize * 0.34, dy + drawSize * 0.28, drawSize * 0.04,
        dx + drawSize * 0.5, dy + drawSize * 0.5, drawSize * 0.76
      );
      pearl.addColorStop(0, 'rgba(255, 255, 255, 0.78)');
      pearl.addColorStop(0.38, 'rgba(255, 222, 245, 0.22)');
      pearl.addColorStop(0.72, 'rgba(180, 228, 255, 0.24)');
      pearl.addColorStop(1, 'rgba(204, 72, 145, 0.22)');
      ctx.fillStyle = pearl;
      ctx.fillRect(dx, dy, drawSize, drawSize);

      drawMiniHorn(dx + drawSize * 0.5, dy + drawSize * 0.72, drawSize * 0.25, drawSize * 0.48);
      drawFourPointStar(dx + drawSize * 0.73, dy + drawSize * 0.27, drawSize * 0.12, drawSize * 0.04, '#FFF8C4');
      ctx.restore();

      roundedRectPath(ctx, dx + 0.8, dy + 0.8, drawSize - 1.6, drawSize - 1.6, r);
      ctx.strokeStyle = 'rgba(255, 245, 252, 0.72)';
      ctx.lineWidth = 1.2;
      ctx.stroke();
    } else if (style === 'unicorn-rainbow') {
      // Soft diagonal pastel rainbow stripes across tile + star sparkle
      ctx.save();
      roundedRectPath(ctx, dx, dy, drawSize, drawSize, r);
      ctx.clip();

      const stripes = ['#FF7BB5', '#FFD166', '#6EE7B7', '#60C5FF', '#B794F6'];
      const stripeW = drawSize * 0.28;
      ctx.globalAlpha = alpha * 0.42;
      ctx.translate(dx + drawSize / 2, dy + drawSize / 2);
      ctx.rotate(-0.68);
      for (let i = -3; i <= 3; i++) {
        ctx.fillStyle = stripes[((i + 10) % stripes.length)];
        ctx.fillRect(-drawSize, i * stripeW - stripeW * 0.5, drawSize * 2, stripeW);
      }
      ctx.restore();

      ctx.save();
      ctx.globalAlpha = alpha;
      drawFourPointStar(dx + drawSize * 0.5, dy + drawSize * 0.5, drawSize * 0.22, drawSize * 0.075, 'rgba(255, 255, 255, 0.92)');
      drawFourPointStar(dx + drawSize * 0.26, dy + drawSize * 0.26, drawSize * 0.09, drawSize * 0.03, '#FFF8B8');
      ctx.restore();

      roundedRectPath(ctx, dx + 0.8, dy + 0.8, drawSize - 1.6, drawSize - 1.6, r);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.65)';
      ctx.lineWidth = 1.25;
      ctx.stroke();
    } else if (style === 'unicorn-glitter') {
      // Shimmering stardust glitter speckles + glowing centered 4-point star
      ctx.save();
      roundedRectPath(ctx, dx, dy, drawSize, drawSize, r);
      ctx.clip();

      const dustColors = ['#FFFFFF', '#FFF4A3', '#FFC2EA', '#B3F5FF'];
      for (let i = 0; i < 9; i++) {
        const h1 = ((seed * 17 + i * 31 + 5) % 19) / 19;
        const h2 = ((seed * 23 + i * 13 + 9) % 19) / 19;
        const gx = dx + drawSize * (0.12 + h1 * 0.76);
        const gy = dy + drawSize * (0.12 + h2 * 0.76);
        ctx.fillStyle = dustColors[(i + seed) % dustColors.length];
        ctx.beginPath();
        ctx.arc(gx, gy, Math.max(0.9, drawSize * (i % 3 === 0 ? 0.044 : 0.028)), 0, Math.PI * 2);
        ctx.fill();
      }

      drawFourPointStar(dx + drawSize * 0.5, dy + drawSize * 0.5, drawSize * 0.25, drawSize * 0.085, '#FFFFFF');
      drawFourPointStar(dx + drawSize * 0.5, dy + drawSize * 0.5, drawSize * 0.14, drawSize * 0.045, '#FFF29C');
      ctx.restore();

      roundedRectPath(ctx, dx + 0.8, dy + 0.8, drawSize - 1.6, drawSize - 1.6, r);
      ctx.strokeStyle = 'rgba(255, 240, 255, 0.62)';
      ctx.lineWidth = 1.2;
      ctx.stroke();
    } else if (style === 'unicorn-gold') {
      // Shimmering alicorn gold tile with delicate angel wings + star emblem
      ctx.save();
      roundedRectPath(ctx, dx, dy, drawSize, drawSize, r);
      ctx.clip();

      const sheen = ctx.createLinearGradient(dx, dy, dx + drawSize, dy + drawSize);
      sheen.addColorStop(0, 'rgba(255, 248, 200, 0.55)');
      sheen.addColorStop(0.5, 'rgba(255, 168, 214, 0.22)');
      sheen.addColorStop(1, 'rgba(180, 120, 0, 0.28)');
      ctx.fillStyle = sheen;
      ctx.fillRect(dx, dy, drawSize, drawSize);

      // Stylized white alicorn wings flanking center star
      const cx = dx + drawSize * 0.5;
      const cy = dy + drawSize * 0.52;
      ctx.fillStyle = 'rgba(255, 255, 255, 0.9)';
      // Left wing
      ctx.beginPath();
      ctx.moveTo(cx - drawSize * 0.08, cy + drawSize * 0.04);
      ctx.quadraticCurveTo(dx + drawSize * 0.12, cy - drawSize * 0.22, dx + drawSize * 0.14, cy + drawSize * 0.02);
      ctx.quadraticCurveTo(dx + drawSize * 0.22, cy + drawSize * 0.18, cx - drawSize * 0.08, cy + drawSize * 0.08);
      ctx.closePath();
      ctx.fill();
      // Right wing
      ctx.beginPath();
      ctx.moveTo(cx + drawSize * 0.08, cy + drawSize * 0.04);
      ctx.quadraticCurveTo(dx + drawSize * 0.88, cy - drawSize * 0.22, dx + drawSize * 0.86, cy + drawSize * 0.02);
      ctx.quadraticCurveTo(dx + drawSize * 0.78, cy + drawSize * 0.18, cx + drawSize * 0.08, cy + drawSize * 0.08);
      ctx.closePath();
      ctx.fill();

      drawFourPointStar(cx, cy - drawSize * 0.03, drawSize * 0.18, drawSize * 0.06, '#FFFFFF');
      ctx.restore();

      roundedRectPath(ctx, dx + 0.8, dy + 0.8, drawSize - 1.6, drawSize - 1.6, r);
      ctx.strokeStyle = 'rgba(255, 244, 196, 0.82)';
      ctx.lineWidth = 1.3;
      ctx.stroke();
    }
  }

  if (strokeColor) {
    roundedRectPath(ctx, dx + 0.75, dy + 0.75, drawSize - 1.5, drawSize - 1.5, r);
    ctx.strokeStyle = strokeColor;
    ctx.lineWidth = activeTheme.monochrome ? 2.4 : 1.8;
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
    drawThemedTile(startX + dc * step, startY + dr * step, cellSize, color, {
      ...options,
      seed: dr * 7 + dc * 3,
    });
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
  const unicorn = isUnicornMode();
  const count = Math.round((4 + Math.random() * 2) * Math.min(1.5, strength));
  const rainbowColors = ['#FF6EB5', '#FFD166', '#6EE7B7', '#60C5FF', '#B794F6', '#FFFFFF'];

  for (let i = 0; i < count; i++) {
    const angle = Math.random() * Math.PI * 2;
    const speed = (70 + Math.random() * 175) * strength;
    const size = Math.max(4, rect.size * (unicorn ? 0.18 + Math.random() * 0.18 : 0.14 + Math.random() * 0.17));
    const pShape = unicorn ? (i % 3 === 0 ? 'heart' : 'star') : 'square';
    particles.push({
      x: cx + (Math.random() - 0.5) * rect.size * 0.5,
      y: cy + (Math.random() - 0.5) * rect.size * 0.5,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed - 70 * strength,
      size,
      shape: pShape,
      rotation: Math.random() * Math.PI,
      vRot: (Math.random() - 0.5) * 9,
      color: unicorn ? rainbowColors[(i + row + col) % rainbowColors.length] : (i % 3 === 0 ? color.light : color.hex),
      life: 0,
      maxLife: 0.48 + Math.random() * 0.34,
    });
  }
}

function spawnDragSparkle(x, y) {
  const colors = ['#FF74C2', '#FFD859', '#67E8F9', '#C084FC', '#FFFFFF'];
  particles.push({
    x: x + (Math.random() - 0.5) * layout.cellSize * 0.85,
    y: y + (Math.random() - 0.5) * layout.cellSize * 0.85,
    vx: (Math.random() - 0.5) * 32,
    vy: -18 - Math.random() * 28,
    size: 7 + Math.random() * 6,
    shape: Math.random() < 0.25 ? 'heart' : 'star',
    rotation: Math.random() * Math.PI,
    vRot: (Math.random() - 0.5) * 5,
    color: colors[Math.floor(Math.random() * colors.length)],
    life: 0,
    maxLife: 0.36 + Math.random() * 0.2,
  });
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
  const prevLines = Math.max(0, Math.floor(state.totalLinesCleared || 0));
  const result = placePiece(state, dragState.trayIndex, snap.row, snap.col);
  if (!result) return false;

  state = result.state;
  if (result.newBest) runHadNewBest = true;

  const unicorn = isUnicornMode();
  let newlyCompletedFullReveal = false;
  if (unicorn) {
    const prevRevealed = countRevealedCells(revealedGrid);
    for (const [r, c] of result.placedCells) {
      revealedGrid[r][c] = true;
    }
    const nowRevealed = countRevealedCells(revealedGrid);
    newlyCompletedFullReveal = prevRevealed < BOARD_SIZE * BOARD_SIZE && nowRevealed === BOARD_SIZE * BOARD_SIZE;
    saveRevealGrid(activeTheme.id, revealedGrid);
  }

  // Advance through shuffled non-repeating theme deck every LINES_PER_THEME lines cleared
  const prevStep = Math.floor(prevLines / LINES_PER_THEME);
  const nextStep = Math.floor(state.totalLinesCleared / LINES_PER_THEME);
  if (nextStep > prevStep) {
    const next = advanceThemeDeck(state.themeOrder, state.themePos, nextStep - prevStep, Math.random, getThemeList());
    state.themeOrder = next.themeOrder;
    state.themePos = next.themePos;
    activeThemeIndex = next.index;
    applyTheme(next.theme, true);
    if (unicorn) {
      resetRevealGrid(next.theme.id);
    }
  }
  saveState(state, activeMode);

  updateHud(false);
  updateMenuContent();
  triggerScoreBump();

  const now = performance.now();

  if (newlyCompletedFullReveal) {
    spawnFloatingText(
      'PICTURE REVEALED!',
      layout.boardX + layout.boardOuter / 2,
      layout.boardY + layout.boardOuter * 0.28,
      '#FFE47A',
      28,
      1.5
    );
    for (let r = 0; r < BOARD_SIZE; r += 2) {
      for (let c = 0; c < BOARD_SIZE; c += 2) {
        spawnParticlesForCell(r, c, getColorById(((r + c) % 7) + 1, activeTheme.palette), 1.15);
      }
    }
  }

  for (const [r, c] of result.placedCells) {
    settlePops.push({ row: r, col: c, start: now, duration: 190 });
  }

  audio.place(unicorn);

  if (result.linesCleared > 0) {
    audio.clear({
      linesCleared: result.linesCleared,
      combo: result.combo,
      isAllClear: result.isAllClear,
      magical: unicorn,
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

    if (unicorn) {
      if (result.isAllClear) {
        spawnFloatingText('UNICORN MIRACLE!', boardCenterX, boardCenterY, '#FFE47A', 30, 1.45);
      } else if (result.linesCleared >= 4) {
        spawnFloatingText('SUPER UNICORN!', originCenter.x, textY - 34, '#FFE47A', 24, 1.18);
      } else if (result.linesCleared === 3) {
        spawnFloatingText('UNICORN MAGIC!', originCenter.x, textY - 34, '#FF9CE3', 23, 1.12);
      } else if (result.linesCleared === 2) {
        spawnFloatingText('SPARKLE!', originCenter.x, textY - 32, '#B3F5FF', 22, 1.05);
      }

      if (isCombo) {
        const uniBanner =
          result.combo >= 4 ? `RAINBOW LEGEND ×${result.combo}!` :
          result.combo === 3 ? `MAGICAL ×${result.combo}!` :
          `UNICORN ×${result.combo}!`;
        const bannerSize = result.combo >= 4 ? 27 : 29;
        spawnFloatingText(uniBanner, boardCenterX, boardCenterY - (result.isAllClear ? 38 : 0), '#FFE4F7', bannerSize, 1.28);
      }
    } else {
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

  audio.pickup(isUnicornMode());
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

  if (isUnicornMode()) {
    const tNow = performance.now();
    if (tNow - lastTrailTime >= 32) {
      lastTrailTime = tNow;
      spawnDragSparkle(drag.x, drag.y);
    }
  }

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

if (btnModeBoom) {
  btnModeBoom.addEventListener('click', () => {
    audio.unlock();
    switchMode('boom');
  });
}

if (btnModeUnicorn) {
  btnModeUnicorn.addEventListener('click', () => {
    audio.unlock();
    switchMode('unicorn');
  });
}

if (btnMenuTheme) {
  btnMenuTheme.addEventListener('click', () => {
    audio.unlock();
    const next = advanceThemeDeck(state.themeOrder, state.themePos, 1, Math.random, getThemeList());
    state.themeOrder = next.themeOrder;
    state.themePos = next.themePos;
    menuThemeSelected = true;
    saveState(state, activeMode);
    activeThemeIndex = next.index;
    applyTheme(next.theme, false);
    if (isUnicornMode()) {
      resetRevealGrid(next.theme.id);
    }
    audio.pickup(isUnicornMode());
  });
}

btnMenuContinue.addEventListener('click', () => {
  audio.unlock();
  menuThemeSelected = false;
  closeMainMenu();
});

btnMenuPlay.addEventListener('click', () => {
  audio.unlock();
  const keepTheme = menuThemeSelected;
  menuThemeSelected = false;
  if (state.score > 0 || state.gameOver) {
    restartGame({ keepCurrentTheme: keepTheme });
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

function render() {
  try {
    const now = performance.now();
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

  // Board border + animated unicorn rainbow rim / combo / theme glow ring
  roundedRectPath(ctx, layout.boardX, layout.boardY, layout.boardOuter, layout.boardOuter, frameRadius);
  if (isUnicornMode()) {
    const rb = ctx.createLinearGradient(
      layout.boardX, layout.boardY,
      layout.boardX + layout.boardOuter, layout.boardY + layout.boardOuter
    );
    rb.addColorStop(0, '#FF6EC7');
    rb.addColorStop(0.28, '#FFD166');
    rb.addColorStop(0.54, '#6EE7B7');
    rb.addColorStop(0.78, '#60C5FF');
    rb.addColorStop(1, '#A855F7');
    ctx.strokeStyle = rb;
    ctx.lineWidth = 3;
  } else {
    ctx.strokeStyle = activeTheme.boardStroke;
    ctx.lineWidth = 1.5;
  }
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
    ctx.fillStyle = activeTheme.monochrome
      ? hexToRgba(activeTheme.comboAccent, 0.28)
      : hexToRgba(dragColor.hex, 0.24);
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

  // Draw 8x8 empty cells + placed blocks (with underlying unicorn photo reveal in Aya's Unicorns!)
  const unicornMode = isUnicornMode();
  const artImg = unicornMode ? getThemeArtImage(activeTheme) : null;
  const artSrcW = artImg ? artImg.naturalWidth / BOARD_SIZE : 0;
  const artSrcH = artImg ? artImg.naturalHeight / BOARD_SIZE : 0;

  const emptyRadius =
    ['pixel', 'origami', 'blueprint', 'mosaic'].includes(activeTheme.style) ? 2 :
    activeTheme.style === 'gummy' ? Math.max(5, layout.cellSize * 0.28) :
    Math.max(4, layout.cellSize * 0.2);
  const pulse = 0.5 + 0.5 * Math.sin(now * 0.011);

  for (let r = 0; r < BOARD_SIZE; r++) {
    for (let c = 0; c < BOARD_SIZE; c++) {
      const rect = getBoardCellRect(r, c);
      const colorId = state.board[r][c];
      const isRevealed = unicornMode && Boolean(revealedGrid[r] && revealedGrid[r][c]);
      const photoSlice = artImg
        ? { img: artImg, sx: c * artSrcW, sy: r * artSrcH, sw: artSrcW, sh: artSrcH }
        : null;

      roundedRectPath(ctx, rect.x, rect.y, rect.size, rect.size, emptyRadius);
      ctx.fillStyle = activeTheme.cellEmpty;
      ctx.fill();

      // Revealed empty cell shows softened unicorn photo underneath a dark-plum veil
      if (colorId === 0 && photoSlice && isRevealed) {
        ctx.save();
        roundedRectPath(ctx, rect.x, rect.y, rect.size, rect.size, emptyRadius);
        ctx.clip();
        ctx.drawImage(
          photoSlice.img,
          photoSlice.sx,
          photoSlice.sy,
          photoSlice.sw,
          photoSlice.sh,
          rect.x,
          rect.y,
          rect.size,
          rect.size
        );
        ctx.fillStyle = 'rgba(24, 14, 40, 0.48)';
        ctx.fillRect(rect.x, rect.y, rect.size, rect.size);
        ctx.restore();
        roundedRectPath(ctx, rect.x + 0.75, rect.y + 0.75, rect.size - 1.5, rect.size - 1.5, emptyRadius);
        ctx.strokeStyle = 'rgba(255, 224, 248, 0.26)';
        ctx.lineWidth = 1;
        ctx.stroke();
      } else {
        ctx.strokeStyle = activeTheme.cellStroke;
        ctx.lineWidth = 1;
        ctx.stroke();

        // Subtle recessed LEGO baseplate stud ring or faint unicorn star inside unrevealed empty cells
        if (activeTheme.style === 'lego' && colorId === 0) {
          ctx.beginPath();
          ctx.arc(rect.x + rect.size / 2, rect.y + rect.size / 2, rect.size * 0.22, 0, Math.PI * 2);
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.075)';
          ctx.lineWidth = 1.2;
          ctx.stroke();
        } else if (unicornMode && colorId === 0 && (r + c) % 2 === 0) {
          drawFourPointStar(
            rect.x + rect.size / 2,
            rect.y + rect.size / 2,
            rect.size * 0.14,
            rect.size * 0.045,
            'rgba(255, 232, 252, 0.16)'
          );
        }
      }

      if (colorId !== 0) {
        const key = r * BOARD_SIZE + c;
        const scale = popMap.get(key) || 1;
        const inClearLine = previewActive && (previewRows.has(r) || previewCols.has(c));
        const highlightStroke = inClearLine
          ? (activeTheme.monochrome
              ? hexToRgba(activeTheme.comboAccent, 0.72 + 0.28 * pulse)
              : hexToRgba(dragColor.light, 0.62 + 0.35 * pulse))
          : null;
        drawThemedTile(rect.x, rect.y, rect.size, getColorById(colorId, activeTheme.palette), {
          scale,
          glow: inClearLine,
          strokeColor: highlightStroke,
          seed: r * 8 + c,
          photoSlice,
        });
        if (inClearLine) {
          ctx.save();
          roundedRectPath(ctx, rect.x, rect.y, rect.size, rect.size, Math.max(2, rect.size * 0.2));
          ctx.fillStyle = activeTheme.monochrome
            ? hexToRgba(activeTheme.comboAccent, 0.24 + 0.18 * pulse)
            : hexToRgba(dragColor.light, 0.22 + 0.16 * pulse);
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
    if (p.shape === 'star') {
      drawFourPointStar(0, 0, s * 0.72, s * 0.24, p.color);
    } else if (p.shape === 'heart') {
      drawHeart(0, 0, s * 1.05, p.color);
    } else {
      roundedRectPath(ctx, -s / 2, -s / 2, s, s, Math.max(1.5, s * 0.28));
      ctx.fillStyle = p.color;
      ctx.fill();
    }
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
  } finally {
    requestAnimationFrame(render);
  }
}

// Initial boot
syncModeUI();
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
