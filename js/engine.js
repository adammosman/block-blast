export const BOARD_SIZE = 8;
export const TRAY_SIZE = 3;
export const COMBO_GRACE_MOVES = 3; // Legacy export kept for older cached clients
export const ALL_CLEAR_BONUS = 300;

export const PALETTE = Object.freeze([
  { id: 1, name: 'coral', hex: '#F25C66', light: '#FF8A92', dark: '#C43B45' },
  { id: 2, name: 'tangerine', hex: '#F7943E', light: '#FFB774', dark: '#C96D1F' },
  { id: 3, name: 'gold', hex: '#F5C443', light: '#FFDE7D', dark: '#C8981D' },
  { id: 4, name: 'emerald', hex: '#38C976', light: '#6FE3A0', dark: '#1F9A55' },
  { id: 5, name: 'sky', hex: '#35B5F5', light: '#7CD3FF', dark: '#1C89C4' },
  { id: 6, name: 'royal', hex: '#5B7CFA', light: '#8FA7FF', dark: '#3957CC' },
  { id: 7, name: 'amethyst', hex: '#A96BFF', light: '#CB9EFF', dark: '#7E41D6' },
]);

export function getColorById(id, palette = PALETTE) {
  return palette[id - 1] || palette[0];
}

export function calculateClearPoints(linesCleared, combo) {
  if (linesCleared <= 0 || combo <= 0) return 0;
  const baseClear = 10 * linesCleared * linesCleared;
  if (combo === 1) return baseClear;
  return baseClear * combo * 2 + (combo - 1) * 25 * linesCleared;
}

function makeShape(id, family, weight, cells, tier = 'medium') {
  let minR = Infinity;
  let minC = Infinity;
  for (const [r, c] of cells) {
    if (r < minR) minR = r;
    if (c < minC) minC = c;
  }
  const normalized = cells
    .map(([r, c]) => [r - minR, c - minC])
    .sort((a, b) => (a[0] - b[0]) || (a[1] - b[1]));
  let maxR = 0;
  let maxC = 0;
  for (const [r, c] of normalized) {
    if (r > maxR) maxR = r;
    if (c > maxC) maxC = c;
  }
  return Object.freeze({
    id,
    family,
    tier,
    weight,
    cells: Object.freeze(normalized.map(([r, c]) => Object.freeze([r, c]))),
    rows: maxR + 1,
    cols: maxC + 1,
  });
}

function rotateCells90(cells) {
  return cells.map(([r, c]) => [c, -r]);
}

function flipCellsH(cells) {
  return cells.map(([r, c]) => [r, -c]);
}

function signature(cells) {
  let minR = Infinity;
  let minC = Infinity;
  for (const [r, c] of cells) {
    if (r < minR) minR = r;
    if (c < minC) minC = c;
  }
  return cells
    .map(([r, c]) => [r - minR, c - minC])
    .sort((a, b) => (a[0] - b[0]) || (a[1] - b[1]))
    .map(([r, c]) => `${r},${c}`)
    .join('|');
}

function expandOrientations(baseId, family, totalWeight, baseCells, allowFlip = false, tier = 'medium') {
  const seen = new Set();
  const variants = [];
  const seeds = allowFlip ? [baseCells, flipCellsH(baseCells)] : [baseCells];
  for (const seed of seeds) {
    let cur = seed;
    for (let i = 0; i < 4; i++) {
      const sig = signature(cur);
      if (!seen.has(sig)) {
        seen.add(sig);
        variants.push(cur);
      }
      cur = rotateCells90(cur);
    }
  }
  const perWeight = totalWeight / variants.length;
  return variants.map((cells, idx) =>
    makeShape(`${baseId}_${idx}`, family, perWeight, cells, tier)
  );
}

// Note: 1-block pieces are intentionally excluded.
export const SHAPES = Object.freeze([
  // Dominoes
  makeShape('dom_h', 'domino', 3.8, [[0, 0], [0, 1]], 'easy'),
  makeShape('dom_v', 'domino', 3.8, [[0, 0], [1, 0]], 'easy'),

  // 2-cell & 3-cell diagonals
  makeShape('diag_dr', 'diag2', 1.5, [[0, 0], [1, 1]], 'hard'),
  makeShape('diag_dl', 'diag2', 1.5, [[0, 1], [1, 0]], 'hard'),
  makeShape('diag3_dr', 'diag3', 2.2, [[0, 0], [1, 1], [2, 2]], 'hard'),
  makeShape('diag3_dl', 'diag3', 2.2, [[0, 2], [1, 1], [2, 0]], 'hard'),

  // Straight 3, 4, 5
  makeShape('tri_h', 'line3', 5.0, [[0, 0], [0, 1], [0, 2]], 'easy'),
  makeShape('tri_v', 'line3', 5.0, [[0, 0], [1, 0], [2, 0]], 'easy'),
  makeShape('quad_h', 'line4', 4.0, [[0, 0], [0, 1], [0, 2], [0, 3]], 'medium'),
  makeShape('quad_v', 'line4', 4.0, [[0, 0], [1, 0], [2, 0], [3, 0]], 'medium'),
  makeShape('pent_h', 'line5', 2.8, [[0, 0], [0, 1], [0, 2], [0, 3], [0, 4]], 'hard'),
  makeShape('pent_v', 'line5', 2.8, [[0, 0], [1, 0], [2, 0], [3, 0], [4, 0]], 'hard'),

  // Rectangles / squares
  makeShape('sq_2x2', 'sq2', 7.4, [[0, 0], [0, 1], [1, 0], [1, 1]], 'easy'),
  makeShape('rect_2x3', 'rect23', 3.8, [[0, 0], [0, 1], [0, 2], [1, 0], [1, 1], [1, 2]], 'hard'),
  makeShape('rect_3x2', 'rect23', 3.8, [[0, 0], [0, 1], [1, 0], [1, 1], [2, 0], [2, 1]], 'hard'),
  makeShape('sq_3x3', 'sq3', 4.2, [
    [0, 0], [0, 1], [0, 2],
    [1, 0], [1, 1], [1, 2],
    [2, 0], [2, 1], [2, 2],
  ], 'hard'),

  // Small L (3 cells, 4 rotations)
  ...expandOrientations('smL', 'smallL', 9.2, [[0, 0], [1, 0], [1, 1]], false, 'easy'),

  // Big 3x3 L (5 cells, 4 rotations)
  ...expandOrientations('bigL', 'bigL', 7.4, [[0, 0], [1, 0], [2, 0], [2, 1], [2, 2]], false, 'hard'),

  // Tetromino L & J (8 orientations)
  ...expandOrientations('tetL', 'tetL', 12.0, [[0, 0], [1, 0], [2, 0], [2, 1]], true, 'medium'),

  // Tetromino T (4 orientations)
  ...expandOrientations('tetT', 'tetT', 8.0, [[0, 0], [0, 1], [0, 2], [1, 1]], false, 'medium'),

  // Tetromino S & Z (4 orientations)
  ...expandOrientations('tetS', 'tetS', 7.2, [[0, 1], [0, 2], [1, 0], [1, 1]], true, 'hard'),
]);

const SHAPE_BY_ID = new Map(SHAPES.map((s) => [s.id, s]));

export function getDifficultyFactor(score = 0) {
  return Math.max(0, Math.min(1, (score || 0) / 10000));
}

export function getEffectiveShapeWeight(shape, difficulty = 0) {
  const d = Math.max(0, Math.min(1, difficulty || 0));
  if (shape.tier === 'easy') return shape.weight * (1 - 0.42 * d);
  if (shape.tier === 'hard') return shape.weight * (1 + 0.85 * d);
  return shape.weight * (1 + 0.05 * d);
}

export function getShapeById(id) {
  return SHAPE_BY_ID.get(id) || null;
}

export function createEmptyBoard() {
  return Array.from({ length: BOARD_SIZE }, () => new Array(BOARD_SIZE).fill(0));
}

export function cloneBoard(board) {
  return board.map((row) => row.slice());
}

export function countFilledCells(board) {
  let count = 0;
  for (let r = 0; r < BOARD_SIZE; r++) {
    for (let c = 0; c < BOARD_SIZE; c++) {
      if (board[r][c] !== 0) count++;
    }
  }
  return count;
}

export function isBoardEmpty(board) {
  for (let r = 0; r < BOARD_SIZE; r++) {
    for (let c = 0; c < BOARD_SIZE; c++) {
      if (board[r][c] !== 0) return false;
    }
  }
  return true;
}

export function canPlace(board, shape, row, col) {
  if (!shape || !Array.isArray(shape.cells)) return false;
  if (!Number.isInteger(row) || !Number.isInteger(col)) return false;
  if (row < 0 || col < 0 || row + shape.rows > BOARD_SIZE || col + shape.cols > BOARD_SIZE) {
    return false;
  }
  for (let i = 0; i < shape.cells.length; i++) {
    const [dr, dc] = shape.cells[i];
    if (board[row + dr][col + dc] !== 0) return false;
  }
  return true;
}

export function getValidPlacements(board, shape, limit = Infinity) {
  const placements = [];
  if (!shape) return placements;
  const maxR = BOARD_SIZE - shape.rows;
  const maxC = BOARD_SIZE - shape.cols;
  for (let r = 0; r <= maxR; r++) {
    for (let c = 0; c <= maxC; c++) {
      if (canPlace(board, shape, r, c)) {
        placements.push([r, c]);
        if (placements.length >= limit) return placements;
      }
    }
  }
  return placements;
}

export function hasAnyPlacement(board, shape) {
  if (!shape) return false;
  const maxR = BOARD_SIZE - shape.rows;
  const maxC = BOARD_SIZE - shape.cols;
  for (let r = 0; r <= maxR; r++) {
    for (let c = 0; c <= maxC; c++) {
      if (canPlace(board, shape, r, c)) return true;
    }
  }
  return false;
}

export function getCompletedLines(board) {
  const rows = [];
  const cols = [];
  for (let r = 0; r < BOARD_SIZE; r++) {
    let full = true;
    for (let c = 0; c < BOARD_SIZE; c++) {
      if (board[r][c] === 0) {
        full = false;
        break;
      }
    }
    if (full) rows.push(r);
  }
  for (let c = 0; c < BOARD_SIZE; c++) {
    let full = true;
    for (let r = 0; r < BOARD_SIZE; r++) {
      if (board[r][c] === 0) {
        full = false;
        break;
      }
    }
    if (full) cols.push(c);
  }
  return { rows, cols };
}

export function previewPlacementClears(board, shape, row, col) {
  if (!canPlace(board, shape, row, col)) {
    return { valid: false, rows: [], cols: [] };
  }
  const sim = cloneBoard(board);
  for (const [dr, dc] of shape.cells) {
    sim[row + dr][col + dc] = 1;
  }
  const { rows, cols } = getCompletedLines(sim);
  return { valid: true, rows, cols };
}

function applyPlacementMut(board, shape, row, col, colorId) {
  for (let i = 0; i < shape.cells.length; i++) {
    const [dr, dc] = shape.cells[i];
    board[row + dr][col + dc] = colorId;
  }
  const { rows, cols } = getCompletedLines(board);
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    for (let c = 0; c < BOARD_SIZE; c++) board[r][c] = 0;
  }
  for (let i = 0; i < cols.length; i++) {
    const c = cols[i];
    for (let r = 0; r < BOARD_SIZE; r++) board[r][c] = 0;
  }
  return { rows, cols };
}

function pickWeightedShape(rng, pool = SHAPES, difficulty = 0) {
  let total = 0;
  for (let i = 0; i < pool.length; i++) {
    total += getEffectiveShapeWeight(pool[i], difficulty);
  }
  let target = rng() * total;
  for (let i = 0; i < pool.length; i++) {
    target -= getEffectiveShapeWeight(pool[i], difficulty);
    if (target <= 0) return pool[i];
  }
  return pool[pool.length - 1];
}

function shuffleArray(items, rng) {
  const arr = items.slice();
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

function pickDistinctColors(count, rng) {
  return shuffleArray(PALETTE.map((p) => p.id), rng).slice(0, count);
}

function createPiece(shape, colorId) {
  return {
    shapeId: shape.id,
    shape,
    colorId,
  };
}

function getLineEmptyCounts(board) {
  const rowEmpty = new Array(BOARD_SIZE).fill(0);
  const colEmpty = new Array(BOARD_SIZE).fill(0);
  for (let r = 0; r < BOARD_SIZE; r++) {
    for (let c = 0; c < BOARD_SIZE; c++) {
      if (board[r][c] === 0) {
        rowEmpty[r]++;
        colEmpty[c]++;
      }
    }
  }
  let minRowEmpty = BOARD_SIZE + 1;
  let minColEmpty = BOARD_SIZE + 1;
  for (let i = 0; i < BOARD_SIZE; i++) {
    if (rowEmpty[i] > 0 && rowEmpty[i] < minRowEmpty) minRowEmpty = rowEmpty[i];
    if (colEmpty[i] > 0 && colEmpty[i] < minColEmpty) minColEmpty = colEmpty[i];
  }
  const minEmpty = Math.min(minRowEmpty, minColEmpty);
  return { rowEmpty, colEmpty, minRowEmpty, minColEmpty, minEmpty };
}

function scorePlacementForClear(shape, row, col, rowEmpty, colEmpty) {
  const rowAdd = new Map();
  const colAdd = new Map();
  for (let i = 0; i < shape.cells.length; i++) {
    const r = row + shape.cells[i][0];
    const c = col + shape.cells[i][1];
    rowAdd.set(r, (rowAdd.get(r) || 0) + 1);
    colAdd.set(c, (colAdd.get(c) || 0) + 1);
  }
  let clears = 0;
  let bestLineRemaining = BOARD_SIZE;
  for (const [r, add] of rowAdd) {
    const rem = rowEmpty[r] - add;
    if (rem === 0) clears++;
    else if (rem < bestLineRemaining) bestLineRemaining = rem;
  }
  for (const [c, add] of colAdd) {
    const rem = colEmpty[c] - add;
    if (rem === 0) clears++;
    else if (rem < bestLineRemaining) bestLineRemaining = rem;
  }
  if (clears > 0) bestLineRemaining = 0;
  return { clears, bestLineRemaining };
}

function hasImmediateClear(board, shape, lineCounts = null) {
  const counts = lineCounts || getLineEmptyCounts(board);
  if (shape.cols < counts.minRowEmpty && shape.rows < counts.minColEmpty) {
    return false;
  }
  const maxR = BOARD_SIZE - shape.rows;
  const maxC = BOARD_SIZE - shape.cols;
  for (let r = 0; r <= maxR; r++) {
    for (let c = 0; c <= maxC; c++) {
      if (!canPlace(board, shape, r, c)) continue;
      if (scorePlacementForClear(shape, r, c, counts.rowEmpty, counts.colEmpty).clears > 0) {
        return true;
      }
    }
  }
  return false;
}

const PERMUTATIONS_3 = [
  [0, 1, 2],
  [0, 2, 1],
  [1, 0, 2],
  [1, 2, 0],
  [2, 0, 1],
  [2, 1, 0],
];

function buildSuffixCellCounts(shapes) {
  const suffix = new Array(shapes.length + 1).fill(0);
  for (let i = shapes.length - 1; i >= 0; i--) {
    suffix[i] = suffix[i + 1] + shapes[i].cells.length;
  }
  return suffix;
}

function canPlaceSequence(board, shapes, idx, budget, requireClear, clearedSoFar, suffixCells) {
  if (idx >= shapes.length) {
    return !requireClear || clearedSoFar;
  }
  if (budget.nodes <= 0) return false;
  budget.nodes--;

  const shape = shapes[idx];
  const needClear = requireClear && !clearedSoFar;
  const isLast = idx === shapes.length - 1;

  let counts = null;
  if (needClear) {
    counts = getLineEmptyCounts(board);
    if (suffixCells[idx] < counts.minEmpty) return false;
    if (isLast && shape.cols < counts.minRowEmpty && shape.rows < counts.minColEmpty) {
      return false;
    }
  }

  if (isLast) {
    return needClear
      ? hasImmediateClear(board, shape, counts)
      : hasAnyPlacement(board, shape);
  }

  if (!counts) counts = getLineEmptyCounts(board);

  const maxR = BOARD_SIZE - shape.rows;
  const maxC = BOARD_SIZE - shape.cols;
  const candidates = [];

  for (let r = 0; r <= maxR; r++) {
    for (let c = 0; c <= maxC; c++) {
      if (!canPlace(board, shape, r, c)) continue;
      const { clears, bestLineRemaining } = scorePlacementForClear(
        shape, r, c, counts.rowEmpty, counts.colEmpty
      );
      const priority = (clears > 0 ? 1000 + clears * 100 : 0) + (BOARD_SIZE - bestLineRemaining);
      candidates.push([priority, r, c]);
    }
  }
  if (candidates.length === 0) return false;

  candidates.sort((a, b) => b[0] - a[0]);

  const limit = Math.min(candidates.length, budget.branchCap);
  for (let i = 0; i < limit; i++) {
    const [, r, c] = candidates[i];
    const next = cloneBoard(board);
    const { rows, cols } = applyPlacementMut(next, shape, r, c, 1);
    const nextCleared = clearedSoFar || rows.length > 0 || cols.length > 0;
    if (canPlaceSequence(next, shapes, idx + 1, budget, requireClear, nextCleared, suffixCells)) {
      return true;
    }
    if (budget.nodes <= 0) return false;
  }
  return false;
}

export function isTraySolvable(board, tray, opts = {}) {
  const shapes = [];
  for (let i = 0; i < tray.length; i++) {
    const piece = tray[i];
    if (piece && piece.shape) shapes.push(piece.shape);
  }
  if (shapes.length === 0) return true;

  const requireClear = Boolean(opts.requireClear);
  const nodeLimit = opts.nodeLimit ?? 160;
  const branchCap = opts.branchCap ?? 8;

  if (shapes.length === 1) {
    return requireClear
      ? hasImmediateClear(board, shapes[0])
      : hasAnyPlacement(board, shapes[0]);
  }

  if (shapes.length === 2) {
    const orders = [[0, 1], [1, 0]];
    for (const order of orders) {
      const ordered = [shapes[order[0]], shapes[order[1]]];
      const budget = { nodes: nodeLimit, branchCap };
      if (canPlaceSequence(board, ordered, 0, budget, requireClear, false, buildSuffixCellCounts(ordered))) {
        return true;
      }
    }
    return false;
  }

  for (const perm of PERMUTATIONS_3) {
    const ordered = [shapes[perm[0]], shapes[perm[1]], shapes[perm[2]]];
    const budget = { nodes: nodeLimit, branchCap };
    if (canPlaceSequence(board, ordered, 0, budget, requireClear, false, buildSuffixCellCounts(ordered))) {
      return true;
    }
  }
  return false;
}

function findImmediateClearingShapes(board, lineCounts = null) {
  const counts = lineCounts || getLineEmptyCounts(board);
  return SHAPES.filter((s) => hasImmediateClear(board, s, counts));
}

function findCollaborativeClearPair(board, lineCounts, difficulty, rng) {
  const targets = [];
  for (let i = 0; i < BOARD_SIZE; i++) {
    if (lineCounts.rowEmpty[i] >= 2 && lineCounts.rowEmpty[i] <= BOARD_SIZE) {
      targets.push({ isRow: true, index: i, empty: lineCounts.rowEmpty[i] });
    }
    if (lineCounts.colEmpty[i] >= 2 && lineCounts.colEmpty[i] <= BOARD_SIZE) {
      targets.push({ isRow: false, index: i, empty: lineCounts.colEmpty[i] });
    }
  }
  if (targets.length === 0) return null;

  targets.sort((a, b) => a.empty - b.empty);
  const topTargets = targets.slice(0, 4);

  for (let attempt = 0; attempt < 20; attempt++) {
    const target = topTargets[attempt % topTargets.length];
    const sA = pickWeightedShape(rng, SHAPES, difficulty);
    if (target.isRow ? sA.cols < 2 : sA.rows < 2) continue;

    // Find a valid placement of sA that fills >= 2 empty cells on the target line.
    const maxR = BOARD_SIZE - sA.rows;
    const maxC = BOARD_SIZE - sA.cols;
    let chosenPos = null;
    const rStart = target.isRow ? Math.max(0, target.index - sA.rows + 1) : 0;
    const rEnd = target.isRow ? Math.min(maxR, target.index) : maxR;
    const cStart = target.isRow ? 0 : Math.max(0, target.index - sA.cols + 1);
    const cEnd = target.isRow ? maxC : Math.min(maxC, target.index);

    for (let r = rStart; r <= rEnd && !chosenPos; r++) {
      for (let c = cStart; c <= cEnd; c++) {
        let onTarget = 0;
        for (let i = 0; i < sA.cells.length; i++) {
          const cr = r + sA.cells[i][0];
          const cc = c + sA.cells[i][1];
          if (target.isRow ? cr === target.index : cc === target.index) onTarget++;
        }
        if (onTarget < 2) continue;
        if (canPlace(board, sA, r, c)) {
          chosenPos = [r, c];
          break;
        }
      }
    }
    if (!chosenPos) continue;

    const sim = cloneBoard(board);
    const { rows, cols } = applyPlacementMut(sim, sA, chosenPos[0], chosenPos[1], 1);
    if (rows.length > 0 || cols.length > 0) {
      const sB = pickWeightedShape(rng, SHAPES, difficulty);
      return [sA, sB];
    }

    const simCounts = getLineEmptyCounts(sim);
    const finishers = findImmediateClearingShapes(sim, simCounts);
    if (finishers.length > 0) {
      const sB = pickWeightedShape(rng, finishers, difficulty);
      return [sA, sB];
    }
  }
  return null;
}

function notAllSameShape(shapes) {
  return !(shapes[0].id === shapes[1].id && shapes[1].id === shapes[2].id);
}

export function generateSmartTray(board, rng = Math.random, options = {}) {
  const colors = pickDistinctColors(TRAY_SIZE, rng);
  const filled = countFilledCells(board);
  const difficulty = getDifficultyFactor(options.score || 0);
  const wantClear = options.preferClear !== undefined ? Boolean(options.preferClear) : filled >= 10;

  const clearSearchOpts = filled >= 40
    ? { requireClear: true, nodeLimit: 120, branchCap: 7 }
    : { requireClear: true, nodeLimit: 75, branchCap: 5 };

  // Tier 1: Organic difficulty-weighted draws that keep a combo line-clear possible.
  if (wantClear) {
    for (let attempt = 0; attempt < 25; attempt++) {
      const shapes = [
        pickWeightedShape(rng, SHAPES, difficulty),
        pickWeightedShape(rng, SHAPES, difficulty),
        pickWeightedShape(rng, SHAPES, difficulty),
      ];
      if (!notAllSameShape(shapes)) continue;
      const candidate = shapes.map((s, idx) => createPiece(s, colors[idx]));
      if (isTraySolvable(board, candidate, clearSearchOpts)) {
        return candidate;
      }
    }

    // Tier 2a: Targeted 1-piece clear anchor so at least one piece completes a line.
    const lineCounts = getLineEmptyCounts(board);
    const clearingNow = findImmediateClearingShapes(board, lineCounts);
    const fitting = SHAPES.filter((s) => hasAnyPlacement(board, s));
    const companionPool = fitting.length >= 2 ? fitting : SHAPES;

    if (clearingNow.length > 0) {
      for (let attempt = 0; attempt < 25; attempt++) {
        const anchor = pickWeightedShape(rng, clearingNow, difficulty);
        const s2 = pickWeightedShape(rng, companionPool, difficulty);
        const s3 = pickWeightedShape(rng, companionPool, difficulty);
        const shapes = shuffleArray([anchor, s2, s3], rng);
        if (!notAllSameShape(shapes)) continue;
        const candidate = shapes.map((s, idx) => createPiece(s, colors[idx]));
        if (isTraySolvable(board, candidate, { requireClear: true, nodeLimit: 120, branchCap: 7 })) {
          return candidate;
        }
      }
    }

    // Tier 2b: Collaborative 2-piece clear pair (great for sparse or post-All-Clear boards).
    const pair = findCollaborativeClearPair(board, lineCounts, difficulty, rng);
    if (pair) {
      for (let attempt = 0; attempt < 15; attempt++) {
        let s3 = pickWeightedShape(rng, companionPool, difficulty);
        if (pair[0].id === pair[1].id && pair[1].id === s3.id && companionPool.length > 1) {
          s3 = companionPool.find((cand) => cand.id !== s3.id) || s3;
        }
        const shapes = shuffleArray([pair[0], pair[1], s3], rng);
        const candidate = shapes.map((s, idx) => createPiece(s, colors[idx]));
        if (isTraySolvable(board, candidate, { requireClear: true, nodeLimit: 120, branchCap: 7 })) {
          return candidate;
        }
      }
    }
  }

  // Tier 3: Standard solvable 3-piece draw (no clear requirement).
  const searchOpts = filled >= 40
    ? { nodeLimit: 180, branchCap: 10 }
    : { nodeLimit: 90, branchCap: 6 };

  for (let attempt = 0; attempt < 30; attempt++) {
    const shapes = [
      pickWeightedShape(rng, SHAPES, difficulty),
      pickWeightedShape(rng, SHAPES, difficulty),
      pickWeightedShape(rng, SHAPES, difficulty),
    ];
    if (!notAllSameShape(shapes)) continue;
    const candidate = shapes.map((s, idx) => createPiece(s, colors[idx]));
    if (isTraySolvable(board, candidate, searchOpts)) {
      return candidate;
    }
  }

  const fitting = SHAPES.filter((s) => hasAnyPlacement(board, s));
  if (fitting.length === 0) {
    const fallbackShapes = [];
    for (let i = 0; i < TRAY_SIZE; i++) {
      let s = pickWeightedShape(rng, SHAPES, difficulty);
      if (i === 2 && fallbackShapes[0].id === s.id && fallbackShapes[1].id === s.id) {
        s = SHAPES.find((cand) => cand.id !== s.id) || s;
      }
      fallbackShapes.push(s);
    }
    return fallbackShapes.map((s, idx) => createPiece(s, colors[idx]));
  }

  for (let attempt = 0; attempt < 25; attempt++) {
    const shapes = [
      pickWeightedShape(rng, fitting, difficulty),
      pickWeightedShape(rng, fitting, difficulty),
      pickWeightedShape(rng, fitting, difficulty),
    ];
    if (fitting.length > 1 && !notAllSameShape(shapes)) continue;
    const candidate = shapes.map((s, idx) => createPiece(s, colors[idx]));
    if (isTraySolvable(board, candidate, { nodeLimit: 180, branchCap: 10 })) {
      return candidate;
    }
  }

  const fallback = [];
  for (let i = 0; i < TRAY_SIZE; i++) {
    let s;
    if (i === 0 || fitting.length >= 2) {
      s = pickWeightedShape(rng, fitting, difficulty);
    } else {
      s = pickWeightedShape(rng, SHAPES, difficulty);
    }
    if (i === 2 && fallback[0].id === s.id && fallback[1].id === s.id) {
      const altPool = fitting.length > 1 ? fitting : SHAPES;
      s = altPool.find((cand) => cand.id !== s.id) || s;
    }
    fallback.push(createPiece(s, colors[i]));
  }
  return fallback;
}

export function isGameOver(board, tray) {
  let remaining = 0;
  for (let i = 0; i < tray.length; i++) {
    const piece = tray[i];
    if (!piece) continue;
    remaining++;
    if (hasAnyPlacement(board, piece.shape)) {
      return false;
    }
  }
  return remaining > 0;
}

export function createInitialState(bestScore = 0, rng = Math.random) {
  const board = createEmptyBoard();
  const tray = generateSmartTray(board, rng);
  return {
    board,
    tray,
    score: 0,
    bestScore: Math.max(0, Math.floor(bestScore || 0)),
    combo: 0,
    clearedInCurrentTray: false,
    totalLinesCleared: 0,
    themeOffset: 0,
    themeOrder: null,
    themePos: 0,
    gameOver: isGameOver(board, tray),
  };
}

export function placePiece(state, trayIndex, row, col, rng = Math.random) {
  if (!state || state.gameOver) return null;
  if (!Number.isInteger(trayIndex) || trayIndex < 0 || trayIndex >= state.tray.length) {
    return null;
  }
  const piece = state.tray[trayIndex];
  if (!piece || !canPlace(state.board, piece.shape, row, col)) {
    return null;
  }

  const nextBoard = cloneBoard(state.board);
  const placedCells = [];
  for (const [dr, dc] of piece.shape.cells) {
    const r = row + dr;
    const c = col + dc;
    nextBoard[r][c] = piece.colorId;
    placedCells.push([r, c]);
  }

  const { rows: clearedRows, cols: clearedCols } = getCompletedLines(nextBoard);
  const linesCleared = clearedRows.length + clearedCols.length;
  const clearedSet = new Set();
  const clearedCells = [];

  for (const r of clearedRows) {
    for (let c = 0; c < BOARD_SIZE; c++) {
      const key = r * BOARD_SIZE + c;
      if (!clearedSet.has(key)) {
        clearedSet.add(key);
        clearedCells.push({ row: r, col: c, colorId: nextBoard[r][c] });
      }
    }
  }
  for (const c of clearedCols) {
    for (let r = 0; r < BOARD_SIZE; r++) {
      const key = r * BOARD_SIZE + c;
      if (!clearedSet.has(key)) {
        clearedSet.add(key);
        clearedCells.push({ row: r, col: c, colorId: nextBoard[r][c] });
      }
    }
  }

  for (const cell of clearedCells) {
    nextBoard[cell.row][cell.col] = 0;
  }

  let nextCombo = state.combo;
  let nextClearedInTray = Boolean(state.clearedInCurrentTray);

  if (linesCleared > 0) {
    nextCombo = state.combo + 1;
    nextClearedInTray = true;
  }

  const placementPoints = piece.shape.cells.length;
  const clearPoints = calculateClearPoints(linesCleared, nextCombo);
  const boardNowEmpty = linesCleared > 0 && isBoardEmpty(nextBoard);
  const allClearBonus = boardNowEmpty ? ALL_CLEAR_BONUS : 0;
  const pointsEarned = placementPoints + clearPoints + allClearBonus;

  const nextTotalLinesCleared = Math.max(0, Math.floor(state.totalLinesCleared || 0)) + linesCleared;
  const nextScore = state.score + pointsEarned;
  const newBest = nextScore > state.bestScore;
  const nextBestScore = newBest ? nextScore : state.bestScore;

  const nextTray = state.tray.slice();
  nextTray[trayIndex] = null;

  let dealtNewTray = false;
  if (nextTray.every((slot) => slot === null)) {
    if (!nextClearedInTray) {
      nextCombo = 0;
    }
    const fresh = generateSmartTray(nextBoard, rng, {
      preferClear: nextCombo > 0 || countFilledCells(nextBoard) >= 10,
      score: nextScore,
    });
    for (let i = 0; i < TRAY_SIZE; i++) nextTray[i] = fresh[i];
    nextClearedInTray = false;
    dealtNewTray = true;
  }

  const nextGameOver = isGameOver(nextBoard, nextTray);

  const nextState = {
    board: nextBoard,
    tray: nextTray,
    score: nextScore,
    bestScore: nextBestScore,
    combo: nextCombo,
    clearedInCurrentTray: nextClearedInTray,
    totalLinesCleared: nextTotalLinesCleared,
    themeOffset: Math.max(0, Math.floor(state.themeOffset || 0)),
    themeOrder: Array.isArray(state.themeOrder) ? state.themeOrder.slice() : null,
    themePos: Number.isInteger(state.themePos) && state.themePos >= 0 ? state.themePos : 0,
    gameOver: nextGameOver,
  };

  return {
    state: nextState,
    placedCells,
    clearedRows,
    clearedCols,
    clearedCells,
    linesCleared,
    placementPoints,
    clearPoints,
    allClearBonus,
    pointsEarned,
    combo: nextCombo,
    totalLinesCleared: nextTotalLinesCleared,
    isAllClear: boardNowEmpty,
    dealtNewTray,
    newBest,
    colorId: piece.colorId,
  };
}

export function serializeState(state) {
  if (!state) return null;
  return JSON.stringify({
    v: 1,
    board: state.board,
    tray: state.tray.map((piece) =>
      piece ? { shapeId: piece.shapeId, colorId: piece.colorId } : null
    ),
    score: state.score,
    bestScore: state.bestScore,
    combo: state.combo,
    clearedInCurrentTray: Boolean(state.clearedInCurrentTray),
    totalLinesCleared: Math.max(0, Math.floor(state.totalLinesCleared || 0)),
    themeOffset: Math.max(0, Math.floor(state.themeOffset || 0)),
    themeOrder: Array.isArray(state.themeOrder) ? state.themeOrder.slice() : null,
    themePos: Number.isInteger(state.themePos) && state.themePos >= 0 ? state.themePos : 0,
    gameOver: Boolean(state.gameOver),
  });
}

function isValidInt(value, min, max) {
  return Number.isInteger(value) && value >= min && value <= max;
}

export function deserializeState(raw) {
  if (typeof raw !== 'string' || raw.length === 0) return null;
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!data || typeof data !== 'object' || data.v !== 1) return null;

  if (!Array.isArray(data.board) || data.board.length !== BOARD_SIZE) return null;
  const board = [];
  for (let r = 0; r < BOARD_SIZE; r++) {
    const row = data.board[r];
    if (!Array.isArray(row) || row.length !== BOARD_SIZE) return null;
    const cleanRow = [];
    for (let c = 0; c < BOARD_SIZE; c++) {
      if (!isValidInt(row[c], 0, PALETTE.length)) return null;
      cleanRow.push(row[c]);
    }
    board.push(cleanRow);
  }

  if (!Array.isArray(data.tray) || data.tray.length !== TRAY_SIZE) return null;
  const tray = [];
  let nonNullCount = 0;
  for (let i = 0; i < TRAY_SIZE; i++) {
    const entry = data.tray[i];
    if (entry === null) {
      tray.push(null);
      continue;
    }
    if (!entry || typeof entry !== 'object') return null;
    const shape = getShapeById(entry.shapeId);
    if (!shape || !isValidInt(entry.colorId, 1, PALETTE.length)) return null;
    tray.push(createPiece(shape, entry.colorId));
    nonNullCount++;
  }
  if (nonNullCount === 0) return null;

  if (!Number.isFinite(data.score) || data.score < 0) return null;
  if (!Number.isFinite(data.bestScore) || data.bestScore < 0) return null;
  if (!isValidInt(data.combo, 0, 10000)) return null;

  const clearedInCurrentTray =
    data.clearedInCurrentTray === undefined
      ? false
      : typeof data.clearedInCurrentTray === 'boolean'
        ? data.clearedInCurrentTray
        : null;
  if (clearedInCurrentTray === null) return null;

  const totalLinesCleared =
    data.totalLinesCleared === undefined
      ? 0
      : Number.isFinite(data.totalLinesCleared) && data.totalLinesCleared >= 0
        ? Math.floor(data.totalLinesCleared)
        : null;
  if (totalLinesCleared === null) return null;

  const themeOffset =
    data.themeOffset === undefined
      ? 0
      : Number.isFinite(data.themeOffset) && data.themeOffset >= 0
        ? Math.floor(data.themeOffset)
        : null;
  if (themeOffset === null) return null;

  let themeOrder = null;
  if (data.themeOrder !== undefined && data.themeOrder !== null) {
    if (!Array.isArray(data.themeOrder)) return null;
    const seen = new Set();
    const cleaned = [];
    for (let i = 0; i < data.themeOrder.length; i++) {
      const v = data.themeOrder[i];
      if (!Number.isInteger(v) || v < 0 || seen.has(v)) return null;
      seen.add(v);
      cleaned.push(v);
    }
    themeOrder = cleaned;
  }

  const themePos =
    data.themePos === undefined
      ? 0
      : Number.isInteger(data.themePos) && data.themePos >= 0
        ? data.themePos
        : null;
  if (themePos === null) return null;

  const score = Math.floor(data.score);
  const bestScore = Math.max(score, Math.floor(data.bestScore));

  return {
    board,
    tray,
    score,
    bestScore,
    combo: data.combo,
    clearedInCurrentTray: data.combo > 0 ? clearedInCurrentTray : false,
    totalLinesCleared,
    themeOffset,
    themeOrder,
    themePos,
    gameOver: isGameOver(board, tray),
  };
}
