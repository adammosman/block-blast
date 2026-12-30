import {
  BOARD_SIZE,
  COMBO_GRACE_MOVES,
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
import { createAudioAndHaptics } from './audio.js';

const STORAGE_KEY = 'blockblast.state.v1';

const BG_BOARD = '#171C28';
const BG_CELL = '#1F2636';
const CELL_STROKE = 'rgba(255, 255, 255, 0.035)';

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

function loadSavedState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return deserializeState(raw);
  } catch {
    return null;
  }
}

function saveState(state) {
  try {
    const raw = serializeState(state);
    if (raw) localStorage.setItem(STORAGE_KEY, raw);
  } catch {
    // Ignore storage quota or private browsing errors.
  }
}

const canvas = document.getElementById('game-canvas');
const ctx = canvas.getContext('2d');

const elScore = document.getElementById('current-score');
const elBest = document.getElementById('best-score');
const elComboPill = document.getElementById('combo-pill');
const elComboLabel = document.getElementById('combo-label');
const elComboDots = Array.from(elComboPill.querySelectorAll('.combo-dot'));

const btnSound = document.getElementById('btn-sound');
const btnHaptics = document.getElementById('btn-haptics');
const btnRestart = document.getElementById('btn-restart');

const gameOverModal = document.getElementById('gameover-modal');
const newBestBadge = document.getElementById('new-best-badge');
const finalScoreEl = document.getElementById('final-score');
const finalBestEl = document.getElementById('final-best');
const btnPlayAgain = document.getElementById('btn-play-again');

const restartModal = document.getElementById('restart-modal');
const btnCancelRestart = document.getElementById('btn-cancel-restart');
const btnConfirmRestart = document.getElementById('btn-confirm-restart');

const audio = createAudioAndHaptics();

let state = loadSavedState() || createInitialState(0);
saveState(state);

let displayedScore = state.score;
let runHadNewBest = false;
let lastFrameTime = performance.now();
let scoreBumpTimer = 0;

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

function updateToggleButtons() {
  btnSound.setAttribute('aria-pressed', String(audio.soundEnabled));
  btnHaptics.setAttribute('aria-pressed', String(audio.hapticsEnabled));
}

function updateHud(immediateScore = false) {
  if (immediateScore) {
    displayedScore = state.score;
    elScore.textContent = displayedScore.toLocaleString();
  }
  elBest.textContent = state.bestScore.toLocaleString();

  if (state.combo >= 2 && !state.gameOver) {
    elComboPill.classList.remove('hidden');
    elComboLabel.textContent = `×${state.combo}`;
    const remaining = clamp(COMBO_GRACE_MOVES - state.movesSinceClear, 0, COMBO_GRACE_MOVES);
    elComboDots.forEach((dot, idx) => {
      dot.classList.toggle('active', idx < remaining);
    });
  } else {
    elComboPill.classList.add('hidden');
  }
}

function triggerScoreBump() {
  elScore.classList.remove('bump');
  // Force reflow so rapid consecutive scores still animate cleanly.
  void elScore.offsetWidth;
  elScore.classList.add('bump');
  clearTimeout(scoreBumpTimer);
  scoreBumpTimer = setTimeout(() => elScore.classList.remove('bump'), 150);
}

function isModalOpen() {
  return (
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
  runHadNewBest = false;

  const best = state.bestScore;
  state = createInitialState(best);
  saveState(state);
  updateHud(true);
  startTrayEntrance();
  audio.restart();
}

function computeLayout() {
  const rect = canvas.getBoundingClientRect();
  const width = Math.max(280, Math.round(rect.width));
  const height = Math.max(380, Math.round(rect.height));
  const dpr = Math.min(window.devicePixelRatio || 1, 3);

  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  // Side margins >= 16px protect against Pixel edge-swipe back gesture collisions.
  const sideMargin = Math.max(16, Math.round(width * 0.04));
  const topGap = clamp(Math.round(height * 0.025), 10, 28);
  const midGap = clamp(Math.round(height * 0.035), 16, 36);
  const bottomGap = clamp(Math.round(height * 0.02), 8, 22);

  const desiredTrayHeight = clamp(Math.round(height * 0.25), 124, 186);
  const maxBoardW = width - sideMargin * 2;
  const maxBoardH = height - topGap - midGap - desiredTrayHeight - bottomGap;
  const boardOuter = Math.max(220, Math.min(maxBoardW, maxBoardH));

  const boardPad = Math.max(7, Math.round(boardOuter * 0.022));
  const boardInner = boardOuter - boardPad * 2;
  const cellGap = Math.max(3, Math.round(boardInner * 0.01));
  const cellSize = (boardInner - cellGap * (BOARD_SIZE - 1)) / BOARD_SIZE;
  const step = cellSize + cellGap;

  const boardX = (width - boardOuter) / 2;
  const leftover = height - boardOuter - desiredTrayHeight;
  const boardY = Math.max(topGap, Math.round(leftover * 0.34));

  const trayY = boardY + boardOuter + Math.min(midGap, Math.max(14, Math.round(leftover * 0.36)));
  const trayHeight = Math.max(112, Math.min(height - trayY - bottomGap, desiredTrayHeight + 18));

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

function drawBevelTile(x, y, size, color, options = {}) {
  const {
    alpha = 1,
    scale = 1,
    dim = false,
    radiusRatio = 0.22,
    glow = false,
    strokeColor = null,
  } = options;

  const drawSize = size * scale;
  if (drawSize <= 0.5) return;
  const dx = x + (size - drawSize) / 2;
  const dy = y + (size - drawSize) / 2;
  const r = Math.max(2.5, drawSize * radiusRatio);

  ctx.save();
  ctx.globalAlpha = alpha;

  if (glow) {
    ctx.shadowColor = hexToRgba(color.hex, 0.55);
    ctx.shadowBlur = Math.max(8, drawSize * 0.35);
  }

  // Base rounded square with jewel gradient
  roundedRectPath(ctx, dx, dy, drawSize, drawSize, r);
  const grad = ctx.createLinearGradient(dx, dy, dx + drawSize, dy + drawSize);
  grad.addColorStop(0, color.light);
  grad.addColorStop(0.45, color.hex);
  grad.addColorStop(1, color.dark);
  ctx.fillStyle = grad;
  ctx.fill();

  if (glow) {
    ctx.shadowBlur = 0;
  }

  // Subtle recessed inner face for authentic beveled Block Blast feel
  const inset = Math.max(1.5, drawSize * 0.11);
  if (drawSize > 10) {
    roundedRectPath(ctx, dx + inset, dy + inset, drawSize - inset * 2, drawSize - inset * 2, r * 0.65);
    const innerGrad = ctx.createLinearGradient(dx, dy + inset, dx, dy + drawSize - inset);
    innerGrad.addColorStop(0, 'rgba(255, 255, 255, 0.14)');
    innerGrad.addColorStop(0.55, 'rgba(255, 255, 255, 0.02)');
    innerGrad.addColorStop(1, 'rgba(0, 0, 0, 0.14)');
    ctx.fillStyle = innerGrad;
    ctx.fill();

    // Glossy top-left sheen strip
    ctx.beginPath();
    const glossH = Math.max(1.5, drawSize * 0.11);
    roundedRectPath(ctx, dx + inset * 1.15, dy + inset * 0.75, drawSize - inset * 2.3, glossH, glossH * 0.5);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.28)';
    ctx.fill();
  }

  // Optional crisp rim highlight
  if (strokeColor) {
    roundedRectPath(ctx, dx + 0.5, dy + 0.5, drawSize - 1, drawSize - 1, r);
    ctx.strokeStyle = strokeColor;
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }

  if (dim) {
    roundedRectPath(ctx, dx, dy, drawSize, drawSize, r);
    ctx.fillStyle = 'rgba(14, 17, 24, 0.52)';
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
  const color = getColorById(colorId);
  const { step, width, height } = getPiecePixelMetrics(shape, cellSize, gap);
  const startX = cx - width / 2;
  const startY = cy - height / 2;

  for (let i = 0; i < shape.cells.length; i++) {
    const [dr, dc] = shape.cells[i];
    drawBevelTile(startX + dc * step, startY + dr * step, cellSize, color, options);
  }
}

/**
 * Smart magnetic snapping for touch & mouse drag.
 * Checks exact rounded cell first, then immediate neighbors within 0.55 cell units.
 */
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
  // Generous full-slot hitboxes covering the whole tray band.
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
  const count = Math.round(4 + Math.random() * 2);

  for (let i = 0; i < count; i++) {
    const angle = Math.random() * Math.PI * 2;
    const speed = (65 + Math.random() * 165) * strength;
    const size = Math.max(4, rect.size * (0.14 + Math.random() * 0.16));
    particles.push({
      x: cx + (Math.random() - 0.5) * rect.size * 0.5,
      y: cy + (Math.random() - 0.5) * rect.size * 0.5,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed - 65 * strength,
      size,
      rotation: Math.random() * Math.PI,
      vRot: (Math.random() - 0.5) * 9,
      color: i % 3 === 0 ? color.light : color.hex,
      life: 0,
      maxLife: 0.42 + Math.random() * 0.28,
    });
  }
}

function spawnFloatingText(text, x, y, color, fontSize, maxLife = 0.9) {
  floatTexts.push({
    text,
    x: clamp(x, layout.boardX + 48, layout.boardX + layout.boardOuter - 48),
    y: clamp(y, layout.boardY + 28, layout.boardY + layout.boardOuter - 20),
    color,
    fontSize,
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
  updateHud(false);
  triggerScoreBump();

  const now = performance.now();

  // Placement settle pop animation on newly placed cells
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

    const clearedStrength = result.isAllClear ? 1.35 : Math.min(1.25, 0.9 + result.linesCleared * 0.12);
    const originCenter = computeCellsCentroid(result.placedCells);

    // Cascade flash & burst radiating outward from the placed piece
    result.clearedCells.forEach((cell) => {
      const rect = getBoardCellRect(cell.row, cell.col);
      const dist = Math.hypot(rect.x + rect.size / 2 - originCenter.x, rect.y + rect.size / 2 - originCenter.y);
      const delay = clamp(dist * 0.28, 0, 120);
      const color = getColorById(cell.colorId);
      clearFlashes.push({
        row: cell.row,
        col: cell.col,
        color,
        start: now + delay,
        duration: 210,
        spawned: false,
        strength: clearedStrength,
      });
    });

    if (result.isAllClear) {
      triggerShake(6.5, 0.34);
    } else if (result.linesCleared >= 2) {
      triggerShake(Math.min(5, 2.4 + result.linesCleared * 0.8), 0.24);
    }

    const textY = originCenter.y - layout.cellSize * 0.4;
    const clearColor = getColorById(result.colorId).light;
    spawnFloatingText(`+${result.pointsEarned}`, originCenter.x, textY, '#FFFFFF', 26, 0.88);

    if (result.isAllClear) {
      spawnFloatingText('ALL CLEAR!', layout.boardX + layout.boardOuter / 2, layout.boardY + layout.boardOuter * 0.44, '#F5C443', 28, 1.35);
    } else if (result.linesCleared >= 4) {
      spawnFloatingText('QUAD!', originCenter.x, textY - 30, '#F5C443', 22, 1.1);
    } else if (result.linesCleared === 3) {
      spawnFloatingText('TRIPLE!', originCenter.x, textY - 30, '#F5C443', 21, 1.05);
    } else if (result.linesCleared === 2) {
      spawnFloatingText('DOUBLE', originCenter.x, textY - 28, clearColor, 19, 0.98);
    }

    if (result.combo >= 2 && !result.isAllClear) {
      const offsetY = result.linesCleared >= 2 ? 54 : 30;
      spawnFloatingText(`COMBO ×${result.combo}`, originCenter.x, textY - offsetY, '#F5C443', 18, 1.05);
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
    }, result.linesCleared > 0 ? 480 : 320);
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

  // Cancel any in-flight return animation for this slot.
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

btnSound.addEventListener('click', () => {
  audio.toggleSound();
  updateToggleButtons();
});

btnHaptics.addEventListener('click', () => {
  audio.toggleHaptics();
  updateToggleButtons();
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

  // Draw board frame
  const frameRadius = Math.max(14, Math.round(layout.boardOuter * 0.045));
  roundedRectPath(ctx, layout.boardX, layout.boardY, layout.boardOuter, layout.boardOuter, frameRadius);
  ctx.fillStyle = BG_BOARD;
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.06)';
  ctx.lineWidth = 1;
  ctx.stroke();

  // Compute prospective clear sets when hovering over a valid placement
  const previewRows = new Set();
  const previewCols = new Set();
  const previewActive = Boolean(
    drag &&
    drag.snap &&
    drag.clearPreview &&
    (drag.clearPreview.rows.length > 0 || drag.clearPreview.cols.length > 0)
  );
  const dragColor = drag ? getColorById(drag.piece.colorId) : null;

  if (previewActive) {
    for (const r of drag.clearPreview.rows) previewRows.add(r);
    for (const c of drag.clearPreview.cols) previewCols.add(c);
  }

  // Softly highlight full rows/columns about to clear
  if (previewActive) {
    ctx.save();
    ctx.fillStyle = hexToRgba(dragColor.hex, 0.14);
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
      ctx.fillStyle = BG_CELL;
      ctx.fill();
      ctx.strokeStyle = CELL_STROKE;
      ctx.lineWidth = 1;
      ctx.stroke();

      const colorId = state.board[r][c];
      if (colorId !== 0) {
        const key = r * BOARD_SIZE + c;
        const scale = popMap.get(key) || 1;
        const inClearLine = previewActive && (previewRows.has(r) || previewCols.has(c));
        drawBevelTile(rect.x, rect.y, rect.size, getColorById(colorId), {
          scale,
          glow: inClearLine,
          strokeColor: inClearLine ? hexToRgba(dragColor.light, 0.55 + 0.35 * pulse) : null,
        });
        if (inClearLine) {
          ctx.save();
          roundedRectPath(ctx, rect.x, rect.y, rect.size, rect.size, rect.size * 0.22);
          ctx.fillStyle = hexToRgba(dragColor.light, 0.18 + 0.16 * pulse);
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
      drawBevelTile(rect.x, rect.y, rect.size, dragColor, {
        alpha: previewActive ? 0.55 : 0.36,
        glow: previewActive,
        strokeColor: hexToRgba(dragColor.light, previewActive ? 0.9 : 0.45),
      });
    }
  }

  // Draw cascading clear flashes
  for (let i = clearFlashes.length - 1; i >= 0; i--) {
    const f = clearFlashes[i];
    if (now < f.start) {
      const rect = getBoardCellRect(f.row, f.col);
      drawBevelTile(rect.x, rect.y, rect.size, f.color, {
        scale: 1.04,
        glow: true,
        strokeColor: 'rgba(255, 255, 255, 0.6)',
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
    const scale = t < 0.22 ? 1 + t * 0.5 : Math.max(0, 1.11 * (1 - easeOutCubic((t - 0.22) / 0.78)));
    drawBevelTile(rect.x, rect.y, rect.size, f.color, {
      scale,
      alpha: 1 - t * 0.85,
      glow: true,
    });
    if (t < 0.35) {
      ctx.save();
      ctx.globalAlpha = (1 - t / 0.35) * 0.6;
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
      alpha: enterAlpha * (playable ? 1 : 0.42),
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
      alpha: playable ? 1 : 0.42,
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
    const y = ft.y - easeOutCubic(t) * 44;
    const scale = t < 0.14 ? 0.72 + (t / 0.14) * 0.34 : 1.06 - Math.min(0.06, (t - 0.14) * 0.3);
    const alpha = t < 0.65 ? 1 : 1 - (t - 0.65) / 0.35;

    ctx.save();
    ctx.globalAlpha = clamp(alpha, 0, 1);
    ctx.translate(ft.x, y);
    ctx.scale(scale, scale);
    ctx.font = `800 ${ft.fontSize}px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 4;
    ctx.lineJoin = 'round';
    ctx.strokeStyle = 'rgba(14, 17, 24, 0.78)';
    ctx.strokeText(ft.text, 0, 0);
    ctx.fillStyle = ft.color;
    ctx.fillText(ft.text, 0, 0);
    ctx.restore();
  }

  // Draw actively dragged piece on top of everything
  if (drag) {
    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.42)';
    ctx.shadowBlur = 20;
    ctx.shadowOffsetY = 10;
    drawPieceCentered(drag.piece, drag.x, drag.y, drag.currentCellSize, drag.currentGap, {
      alpha: 0.98,
    });
    ctx.restore();
  }

  requestAnimationFrame(render);
}

// Initial boot
updateToggleButtons();
computeLayout();
updateHud(true);
startTrayEntrance();

if (state.gameOver) {
  showGameOver();
}

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {
      // SW requires HTTPS or localhost; silently ignore on plain file:// or non-secure LAN preview.
    });
  });
}

requestAnimationFrame(render);
