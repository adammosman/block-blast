import test from 'node:test';
import assert from 'node:assert/strict';

import {
  ALL_CLEAR_BONUS,
  BOARD_SIZE,
  SHAPES,
  TRAY_SIZE,
  calculateClearPoints,
  canPlace,
  createEmptyBoard,
  createInitialState,
  deserializeState,
  generateSmartTray,
  getCompletedLines,
  getDifficultyFactor,
  getEffectiveShapeWeight,
  getShapeById,
  isGameOver,
  isTraySolvable,
  placePiece,
  previewPlacementClears,
  serializeState,
} from '../js/engine.js';
import {
  LINES_PER_THEME,
  THEMES,
  UNICORN_STYLES,
  UNICORN_THEMES,
  VALID_STYLES,
  advanceThemeDeck,
  createShuffledThemeOrder,
  getThemeForLines,
  isValidThemeOrder,
} from '../js/themes.js';
import fs from 'node:fs';
import path from 'node:path';

function seededRng(seed = 42) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

function makePiece(shapeId, colorId = 1) {
  const shape = getShapeById(shapeId);
  assert.ok(shape, `Missing shape ${shapeId}`);
  return { shapeId: shape.id, shape, colorId };
}

test('createEmptyBoard returns an 8x8 matrix of zeros', () => {
  const board = createEmptyBoard();
  assert.equal(board.length, BOARD_SIZE);
  for (const row of board) {
    assert.equal(row.length, BOARD_SIZE);
    assert.ok(row.every((v) => v === 0));
  }
});

test('1-block pieces are completely excluded from catalog and smart tray deals', () => {
  assert.equal(getShapeById('mono'), null);
  assert.ok(SHAPES.every((s) => s.cells.length >= 2));

  const rng = seededRng(2026);
  const empty = createEmptyBoard();
  for (let i = 0; i < 60; i++) {
    const tray = generateSmartTray(empty, rng);
    assert.equal(tray.length, TRAY_SIZE);
    for (const piece of tray) {
      assert.ok(piece.shape.cells.length >= 2, `Dealt 1-block piece: ${piece.shapeId}`);
    }
  }
});

test('canPlace rejects out-of-bounds and overlapping placements', () => {
  const board = createEmptyBoard();
  const sq2 = getShapeById('sq_2x2');
  const line5 = getShapeById('pent_h');

  assert.equal(canPlace(board, sq2, 0, 0), true);
  assert.equal(canPlace(board, sq2, 6, 6), true);
  assert.equal(canPlace(board, sq2, 7, 6), false);
  assert.equal(canPlace(board, sq2, -1, 0), false);
  assert.equal(canPlace(board, line5, 0, 4), false);
  assert.equal(canPlace(board, line5, 0, 3), true);

  board[2][2] = 3;
  assert.equal(canPlace(board, sq2, 1, 1), false);
  assert.equal(canPlace(board, sq2, 2, 2), false);
  assert.equal(canPlace(board, sq2, 3, 2), true);
});

test('calculateClearPoints applies boosted combo multipliers accurately', () => {
  assert.equal(calculateClearPoints(0, 0), 0);
  assert.equal(calculateClearPoints(1, 0), 0);

  // Single-line clears
  assert.equal(calculateClearPoints(1, 1), 10);
  assert.equal(calculateClearPoints(1, 2), 65);
  assert.equal(calculateClearPoints(1, 3), 110);
  assert.equal(calculateClearPoints(1, 4), 155);

  // Multi-line clears
  assert.equal(calculateClearPoints(2, 1), 40);
  assert.equal(calculateClearPoints(2, 2), 210);
  assert.equal(calculateClearPoints(2, 3), 340);
});

test('single row clear, single column clear, and simultaneous cross clear', () => {
  // Single row clear using dom_h (all-clear)
  const rowBoard = createEmptyBoard();
  for (let c = 0; c < BOARD_SIZE - 2; c++) rowBoard[3][c] = 1;
  const rState = {
    board: rowBoard,
    tray: [makePiece('dom_h', 2), makePiece('dom_h', 3), makePiece('dom_v', 4)],
    score: 0,
    bestScore: 0,
    combo: 0,
    clearedInCurrentTray: false,
    totalLinesCleared: 0,
    gameOver: false,
  };
  const rRes = placePiece(rState, 0, 3, 6);
  assert.equal(rRes.linesCleared, 1);
  assert.deepEqual(rRes.clearedRows, [3]);
  assert.deepEqual(rRes.clearedCols, []);
  assert.ok(rRes.state.board[3].every((v) => v === 0));
  assert.equal(rRes.placementPoints, 2);
  assert.equal(rRes.clearPoints, 10);
  assert.equal(rRes.totalLinesCleared, 1);
  assert.equal(rRes.isAllClear, true);
  assert.equal(rRes.allClearBonus, ALL_CLEAR_BONUS);
  assert.equal(rRes.pointsEarned, 2 + 10 + ALL_CLEAR_BONUS);

  // Single column clear using dom_v (not all-clear due to stray cell)
  const colBoard = createEmptyBoard();
  for (let r = 0; r < BOARD_SIZE - 2; r++) colBoard[r][5] = 4;
  colBoard[0][0] = 2;
  const cState = {
    board: colBoard,
    tray: [makePiece('dom_v', 1), makePiece('dom_h', 2), makePiece('sq_2x2', 3)],
    score: 0,
    bestScore: 0,
    combo: 0,
    clearedInCurrentTray: false,
    totalLinesCleared: 3,
    gameOver: false,
  };
  const cRes = placePiece(cState, 0, 6, 5);
  assert.equal(cRes.linesCleared, 1);
  assert.deepEqual(cRes.clearedRows, []);
  assert.deepEqual(cRes.clearedCols, [5]);
  assert.equal(cRes.totalLinesCleared, 4);
  assert.equal(cRes.isAllClear, false);
  assert.equal(cRes.allClearBonus, 0);
  assert.equal(cRes.pointsEarned, 12);
  assert.equal(cRes.state.board[0][0], 2);

  // Cross clear (simultaneous row + col) using sq_2x2
  const crossBoard = createEmptyBoard();
  for (let c = 0; c < BOARD_SIZE; c++) {
    if (c !== 4 && c !== 5) {
      crossBoard[2][c] = 1;
      crossBoard[3][c] = 1;
    }
  }
  for (let r = 0; r < BOARD_SIZE; r++) {
    if (r !== 2 && r !== 3) {
      crossBoard[r][4] = 2;
      crossBoard[r][5] = 2;
    }
  }
  crossBoard[7][0] = 5; // keep one cell so no all-clear

  const preview = previewPlacementClears(crossBoard, getShapeById('sq_2x2'), 2, 4);
  assert.equal(preview.valid, true);
  assert.deepEqual(preview.rows, [2, 3]);
  assert.deepEqual(preview.cols, [4, 5]);

  const xState = {
    board: crossBoard,
    tray: [makePiece('sq_2x2', 6), makePiece('dom_h', 1), makePiece('dom_v', 2)],
    score: 0,
    bestScore: 0,
    combo: 0,
    clearedInCurrentTray: false,
    totalLinesCleared: 0,
    gameOver: false,
  };
  const xRes = placePiece(xState, 0, 2, 4);
  assert.equal(xRes.linesCleared, 4);
  assert.equal(xRes.clearPoints, calculateClearPoints(4, 1));
  assert.equal(xRes.pointsEarned, 4 + 160);
  assert.equal(xRes.totalLinesCleared, 4);
  assert.deepEqual(getCompletedLines(xRes.state.board), { rows: [], cols: [] });
});

test('combo stacks across first block of tray 1 and last block of tray 2 (6 blocks, 2 clears)', () => {
  const board = createEmptyBoard();
  for (let c = 0; c < 6; c++) {
    board[0][c] = 1;
    board[1][c] = 1;
  }
  board[7][7] = 2; // stray block

  let state = {
    board,
    tray: [makePiece('dom_h', 1), makePiece('dom_h', 2), makePiece('dom_h', 3)],
    score: 0,
    bestScore: 0,
    combo: 0,
    clearedInCurrentTray: false,
    totalLinesCleared: 0,
    gameOver: false,
  };

  // Tray 1, block 1: clears row 0 -> combo becomes 1, locked in for tray 1
  let res = placePiece(state, 0, 0, 6);
  state = res.state;
  assert.equal(state.combo, 1);
  assert.equal(state.clearedInCurrentTray, true);
  assert.equal(res.clearPoints, 10);

  // Tray 1, block 2: no clear
  res = placePiece(state, 1, 5, 0);
  state = res.state;
  assert.equal(state.combo, 1);
  assert.equal(state.clearedInCurrentTray, true);

  // Tray 1, block 3: no clear -> tray 2 dealt, combo stays 1, flag resets to false
  res = placePiece(state, 2, 5, 3);
  state = res.state;
  assert.equal(res.dealtNewTray, true);
  assert.equal(state.combo, 1);
  assert.equal(state.clearedInCurrentTray, false);

  // Override tray 2 deterministically
  state = {
    ...state,
    tray: [makePiece('dom_h', 4), makePiece('dom_h', 5), makePiece('dom_h', 6)],
  };

  // Tray 2, block 1: no clear -> combo stays alive
  res = placePiece(state, 0, 6, 0);
  state = res.state;
  assert.equal(state.combo, 1);
  assert.equal(state.clearedInCurrentTray, false);

  // Tray 2, block 2: no clear -> combo STILL alive
  res = placePiece(state, 1, 6, 3);
  state = res.state;
  assert.equal(state.combo, 1);
  assert.equal(state.clearedInCurrentTray, false);

  // Tray 2, block 3 (6th block overall!): clears row 1 -> combo stacks to 2 with boosted points!
  res = placePiece(state, 2, 1, 6);
  state = res.state;
  assert.equal(res.dealtNewTray, true);
  assert.equal(state.combo, 2);
  assert.equal(state.clearedInCurrentTray, false);
  assert.equal(state.totalLinesCleared, 2);
  assert.equal(res.clearPoints, 65);

  // Verify a full empty tray of 3 non-clearing moves resets combo to 0 at tray end
  state = {
    ...state,
    tray: [makePiece('dom_h', 1), makePiece('dom_h', 2), makePiece('dom_h', 3)],
  };
  res = placePiece(state, 0, 3, 0);
  assert.equal(res.state.combo, 2);
  res = placePiece(res.state, 1, 3, 3);
  assert.equal(res.state.combo, 2);
  res = placePiece(res.state, 2, 4, 0);
  assert.equal(res.dealtNewTray, true);
  assert.equal(res.state.combo, 0);
  assert.equal(res.state.clearedInCurrentTray, false);
});

test('multiple clears within the same group of 3 blocks each increment combo', () => {
  const board = createEmptyBoard();
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 6; c++) board[r][c] = 1;
  }
  board[7][7] = 2;

  let state = {
    board,
    tray: [makePiece('dom_h', 1), makePiece('dom_h', 2), makePiece('dom_h', 3)],
    score: 0,
    bestScore: 0,
    combo: 0,
    clearedInCurrentTray: false,
    totalLinesCleared: 0,
    gameOver: false,
  };

  let res = placePiece(state, 0, 0, 6);
  assert.equal(res.combo, 1);
  assert.equal(res.clearPoints, 10);

  res = placePiece(res.state, 1, 1, 6);
  assert.equal(res.combo, 2);
  assert.equal(res.clearPoints, 65);

  res = placePiece(res.state, 2, 2, 6);
  assert.equal(res.combo, 3);
  assert.equal(res.clearPoints, 110);
  assert.equal(res.dealtNewTray, true);
  assert.equal(res.state.clearedInCurrentTray, false);
});

test('themes include 20 varied themes covering all 17 block styles and rotating every LINES_PER_THEME lines', () => {
  assert.equal(THEMES.length, 20);
  assert.equal(VALID_STYLES.length, 17);
  assert.equal(LINES_PER_THEME, 6);

  const usedStyles = new Set();
  let monoCount = 0;
  let multiCount = 0;
  for (const theme of THEMES) {
    assert.ok(VALID_STYLES.includes(theme.style), `Invalid style ${theme.style} for ${theme.id}`);
    usedStyles.add(theme.style);
    assert.equal(theme.palette.length, 7);
    const uniqueHexes = new Set(theme.palette.map((c) => c.hex));
    if (theme.monochrome) {
      monoCount++;
      assert.equal(uniqueHexes.size, 1, `Monochrome theme ${theme.id} should use 1 unified color`);
    } else {
      multiCount++;
      assert.equal(uniqueHexes.size, 7, `Multi-color theme ${theme.id} should use 7 distinct colors`);
    }
  }
  assert.equal(usedStyles.size, VALID_STYLES.length, 'Every block style should be used by at least one theme');
  assert.equal(monoCount, 7);
  assert.equal(multiCount, 13);

  assert.equal(getThemeForLines(0, 0).index, 0);
  assert.equal(getThemeForLines(LINES_PER_THEME - 1, 0).index, 0);
  assert.equal(getThemeForLines(LINES_PER_THEME, 0).index, 1);
  assert.equal(getThemeForLines(LINES_PER_THEME * 2 + 3, 0).index, 2);
  assert.equal(getThemeForLines(LINES_PER_THEME * THEMES.length, 0).index, 0);
  assert.equal(getThemeForLines(0, 12).index, 12);
  assert.equal(getThemeForLines(LINES_PER_THEME * 2, 19).index, 1);
  assert.equal(getThemeForLines(LINES_PER_THEME * (THEMES.length + 1), 0).theme.id, THEMES[1].id);
});

test('3-block diagonal pieces exist in SHAPES with exact coordinates', () => {
  const dr = getShapeById('diag3_dr');
  const dl = getShapeById('diag3_dl');
  assert.ok(dr);
  assert.ok(dl);
  assert.equal(dr.cells.length, 3);
  assert.equal(dl.cells.length, 3);
  assert.deepEqual(dr.cells.map((c) => [...c]), [[0, 0], [1, 1], [2, 2]]);
  assert.deepEqual(dl.cells.map((c) => [...c]), [[0, 2], [1, 1], [2, 0]]);
});

test('difficulty ramps monotonically from score 0 to 10000+ and shifts drawn pieces harder', () => {
  assert.equal(getDifficultyFactor(0), 0);
  assert.equal(getDifficultyFactor(5000), 0.5);
  assert.equal(getDifficultyFactor(10000), 1);
  assert.equal(getDifficultyFactor(25000), 1);

  const easy = getShapeById('dom_h');
  const medium = getShapeById('quad_h');
  const hard = getShapeById('sq_3x3');
  assert.ok(getEffectiveShapeWeight(easy, 1) < getEffectiveShapeWeight(easy, 0));
  assert.ok(getEffectiveShapeWeight(medium, 1) >= getEffectiveShapeWeight(medium, 0));
  assert.ok(getEffectiveShapeWeight(hard, 1) > getEffectiveShapeWeight(hard, 0));

  const empty = createEmptyBoard();
  const rngLow = seededRng(777);
  const rngHigh = seededRng(777);
  let lowHard = 0;
  let highHard = 0;
  let lowCells = 0;
  let highCells = 0;
  const draws = 120;
  for (let i = 0; i < draws; i++) {
    const lowTray = generateSmartTray(empty, rngLow, { preferClear: false, score: 0 });
    const highTray = generateSmartTray(empty, rngHigh, { preferClear: false, score: 15000 });
    for (const p of lowTray) {
      if (p.shape.tier === 'hard') lowHard++;
      lowCells += p.shape.cells.length;
    }
    for (const p of highTray) {
      if (p.shape.tier === 'hard') highHard++;
      highCells += p.shape.cells.length;
    }
  }
  assert.ok(highHard > lowHard, `Expected more hard pieces at high score (${highHard} vs ${lowHard})`);
  assert.ok(highCells > lowCells, `Expected more total cells at high score (${highCells} vs ${lowCells})`);
});

test('isTraySolvable with requireClear distinguishes clearing vs non-clearing trays', () => {
  const board = createEmptyBoard();
  for (let c = 0; c < 6; c++) board[0][c] = 1;
  const clearingTray = [makePiece('dom_h', 1), makePiece('dom_v', 2), makePiece('sq_2x2', 3)];
  assert.equal(isTraySolvable(board, clearingTray, { requireClear: true }), true);

  // Fill (1,6) and (1,7) so vertical dominoes cannot touch row 0's remaining 2-cell gap (0,6)-(0,7),
  // and 3 vertical dominoes (6 cells total) cannot complete any other row or column.
  const targetBoard = createEmptyBoard();
  for (let c = 0; c < 6; c++) targetBoard[0][c] = 1;
  targetBoard[1][6] = 2;
  targetBoard[1][7] = 2;
  const vertOnlyTray = [makePiece('dom_v', 1), makePiece('dom_v', 2), makePiece('dom_v', 3)];
  assert.equal(isTraySolvable(targetBoard, vertOnlyTray, { requireClear: false }), true);
  assert.equal(isTraySolvable(targetBoard, vertOnlyTray, { requireClear: true }), false);
});

test('generateSmartTray keeps combos possible on mid-game boards and post-All-Clear empty boards (<20ms/deal)', () => {
  const rng = seededRng(4242);

  // Mid-game board (~40% filled)
  const mid = createEmptyBoard();
  for (let r = 0; r < BOARD_SIZE; r++) {
    for (let c = 0; c < BOARD_SIZE; c++) {
      if ((r + c) % 3 === 0 || (r === 4 && c < 5)) mid[r][c] = ((r + c) % 7) + 1;
    }
  }
  const t0 = performance.now();
  for (let i = 0; i < 25; i++) {
    const tray = generateSmartTray(mid, rng, { preferClear: true, score: i * 500 });
    assert.equal(tray.length, TRAY_SIZE);
    assert.equal(isTraySolvable(mid, tray, { requireClear: true, nodeLimit: 240, branchCap: 12 }), true);
  }
  const avgMidMs = (performance.now() - t0) / 25;
  assert.ok(avgMidMs < 20, `Expected <20ms/deal on mid board, got ${avgMidMs.toFixed(2)}ms`);

  // Targeted 1-piece clear: only a 3-cell diagonal slot at (0,0),(1,1),(2,2) completes row 0? No, fill row 0 except (0,2), row 1 except (1,1), row 2 except (2,0) — wait that's 3 rows needing diag3_dl!
  const diagBoard = createEmptyBoard();
  for (let c = 0; c < BOARD_SIZE; c++) {
    if (c !== 2) diagBoard[0][c] = 1;
    if (c !== 1) diagBoard[1][c] = 1;
    if (c !== 0) diagBoard[2][c] = 1;
  }
  // Fill row 3..7 with checkerboard holes to keep pieces tight? No need, just assert requireClear works!
  const diagTray = generateSmartTray(diagBoard, rng, { preferClear: true, score: 3000 });
  assert.equal(isTraySolvable(diagBoard, diagTray, { requireClear: true, nodeLimit: 240, branchCap: 12 }), true);

  // Post-All-Clear: empty board with active combo -> deals a collaborative clear tray!
  const allClearRow = createEmptyBoard();
  for (let c = 0; c < 6; c++) allClearRow[0][c] = 1;
  const acState = {
    board: allClearRow,
    tray: [makePiece('dom_h', 1), makePiece('dom_h', 2), makePiece('dom_h', 3)],
    score: 2000,
    bestScore: 2000,
    combo: 2,
    clearedInCurrentTray: false,
    totalLinesCleared: 4,
    gameOver: false,
  };
  // Place 2 pieces? Better: single last piece triggers All-Clear and deals a fresh tray while combo > 0
  const lastPieceState = {
    ...acState,
    tray: [null, null, makePiece('dom_h', 3)],
  };
  const acRes = placePiece(lastPieceState, 2, 0, 6, rng);
  assert.equal(acRes.isAllClear, true);
  assert.equal(acRes.dealtNewTray, true);
  assert.ok(acRes.combo > 0);
  assert.equal(
    isTraySolvable(acRes.state.board, acRes.state.tray, { requireClear: true, nodeLimit: 240, branchCap: 12 }),
    true
  );
});

test('generateSmartTray produces distinct colors, avoids 3 identical shapes, and stays solvable', () => {
  const rng = seededRng(1337);

  // Empty board
  const empty = createEmptyBoard();
  for (let i = 0; i < 20; i++) {
    const tray = generateSmartTray(empty, rng);
    assert.equal(tray.length, TRAY_SIZE);
    const colorSet = new Set(tray.map((p) => p.colorId));
    assert.equal(colorSet.size, TRAY_SIZE);
    assert.ok(!(tray[0].shapeId === tray[1].shapeId && tray[1].shapeId === tray[2].shapeId));
    assert.equal(isTraySolvable(empty, tray), true);
  }

  // Mid-game board (~40% filled)
  const mid = createEmptyBoard();
  for (let r = 0; r < BOARD_SIZE; r++) {
    for (let c = 0; c < BOARD_SIZE; c++) {
      if ((r + c) % 3 === 0 || (r === 4 && c < 5)) mid[r][c] = ((r + c) % 7) + 1;
    }
  }
  const t0 = performance.now();
  for (let i = 0; i < 15; i++) {
    const tray = generateSmartTray(mid, rng);
    assert.equal(new Set(tray.map((p) => p.colorId)).size, TRAY_SIZE);
    assert.ok(tray.every((p) => p.shape.cells.length >= 2));
    assert.equal(isTraySolvable(mid, tray), true);
  }
  const elapsedPerDeal = (performance.now() - t0) / 15;
  assert.ok(elapsedPerDeal < 20, `Expected <20ms per deal, got ${elapsedPerDeal.toFixed(2)}ms`);

  // Crowded board with only a 2x2 pocket remaining
  const crowded = Array.from({ length: BOARD_SIZE }, () => new Array(BOARD_SIZE).fill(1));
  crowded[0][0] = 0;
  crowded[0][1] = 0;
  crowded[1][0] = 0;
  crowded[1][1] = 0;
  const crowdedTray = generateSmartTray(crowded, rng);
  assert.equal(new Set(crowdedTray.map((p) => p.colorId)).size, TRAY_SIZE);
  assert.ok(crowdedTray.every((p) => p.shape.cells.length >= 2));
  assert.equal(isGameOver(crowded, crowdedTray), false);
});

test('isGameOver respects sequential clear unlocks and detects true lockouts', () => {
  const unlockBoard = createEmptyBoard();
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 7; c++) unlockBoard[r][c] = 1;
  }
  for (let r = 3; r < BOARD_SIZE; r++) {
    for (let c = 0; c < BOARD_SIZE; c++) {
      if ((r + c) % 2 === 0) unlockBoard[r][c] = 2;
    }
  }
  unlockBoard[0][7] = 0;
  unlockBoard[1][7] = 0;
  unlockBoard[2][7] = 0;

  const tray = [makePiece('tri_v', 3), makePiece('sq_3x3', 4), null];
  assert.equal(isGameOver(unlockBoard, tray), false);
  assert.equal(isTraySolvable(unlockBoard, tray), true);

  const afterClear = placePiece(
    {
      board: unlockBoard,
      tray,
      score: 0,
      bestScore: 0,
      combo: 0,
      clearedInCurrentTray: false,
      totalLinesCleared: 0,
      gameOver: false,
    },
    0,
    0,
    7
  );
  assert.equal(afterClear.linesCleared, 3);
  assert.equal(afterClear.state.gameOver, false);

  const locked = createEmptyBoard();
  for (let r = 0; r < BOARD_SIZE; r++) {
    for (let c = 0; c < BOARD_SIZE; c++) {
      locked[r][c] = (r + c) % 2 === 0 ? 1 : 0;
    }
  }
  const deadTray = [makePiece('dom_h', 1), makePiece('dom_v', 2), makePiece('sq_2x2', 3)];
  assert.equal(isGameOver(locked, deadTray), true);
  assert.equal(isGameOver(locked, [null, null, null]), false);
});

test('shuffled theme deck visits all 20 themes without repeats and avoids boundary repeats', () => {
  const rngA = seededRng(111);
  const rngB = seededRng(999);
  const orderA = createShuffledThemeOrder(rngA);
  const orderB = createShuffledThemeOrder(rngB);
  assert.equal(isValidThemeOrder(orderA), true);
  assert.equal(isValidThemeOrder(orderB), true);
  assert.notDeepEqual(orderA, orderB);

  const pinned = createShuffledThemeOrder(seededRng(42), { firstIndex: 7 });
  assert.equal(isValidThemeOrder(pinned), true);
  assert.equal(pinned[0], 7);

  for (let s = 1; s <= 25; s++) {
    const avoided = createShuffledThemeOrder(seededRng(s), { avoidFirstIndex: 5 });
    assert.equal(isValidThemeOrder(avoided), true);
    assert.notEqual(avoided[0], 5);
  }

  // Walk through 2 full cycles (40 steps): zero repeats inside each 20-theme bag,
  // and theme #21 (first of bag 2) never equals theme #20 (last of bag 1).
  let deck = createShuffledThemeOrder(seededRng(2027));
  let pos = 0;
  const bag1 = [deck[pos]];
  for (let step = 1; step < THEMES.length; step++) {
    const next = advanceThemeDeck(deck, pos, 1, seededRng(2027 + step));
    deck = next.themeOrder;
    pos = next.themePos;
    bag1.push(next.index);
  }
  assert.equal(new Set(bag1).size, THEMES.length);

  const lastOfBag1 = bag1[bag1.length - 1];
  const bag2 = [];
  for (let step = 0; step < THEMES.length; step++) {
    const next = advanceThemeDeck(deck, pos, 1, seededRng(5000 + step));
    deck = next.themeOrder;
    pos = next.themePos;
    bag2.push(next.index);
  }
  assert.equal(new Set(bag2).size, THEMES.length);
  assert.notEqual(bag2[0], lastOfBag1);
});

test('unicorn themes include 6 magical styles (4 multi, 2 mono), unique artworks on disk, and rotate without repeats', () => {
  assert.equal(UNICORN_THEMES.length, 6);
  assert.equal(UNICORN_STYLES.length, 6);

  const used = new Set();
  const usedArts = new Set();
  let mono = 0;
  let multi = 0;
  const projectRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
  for (const theme of UNICORN_THEMES) {
    assert.ok(UNICORN_STYLES.includes(theme.style), `Invalid unicorn style ${theme.style}`);
    used.add(theme.style);
    assert.equal(theme.palette.length, 7);
    assert.equal(typeof theme.art, 'string', `Missing art path for ${theme.id}`);
    assert.ok(!usedArts.has(theme.art), `Duplicate art path ${theme.art}`);
    usedArts.add(theme.art);
    const fullArtPath = path.join(projectRoot, theme.art.replace(/^\.\//, ''));
    assert.ok(fs.existsSync(fullArtPath), `Missing unicorn art file: ${fullArtPath}`);
    const uniqueHexes = new Set(theme.palette.map((c) => c.hex));
    if (theme.monochrome) {
      mono++;
      assert.equal(uniqueHexes.size, 1);
    } else {
      multi++;
      assert.equal(uniqueHexes.size, 7);
    }
  }
  assert.equal(used.size, UNICORN_STYLES.length);
  assert.equal(mono, 2);
  assert.equal(multi, 4);

  let deck = createShuffledThemeOrder(seededRng(77), {}, UNICORN_THEMES);
  let pos = 0;
  const bag1 = [deck[pos]];
  for (let i = 1; i < UNICORN_THEMES.length; i++) {
    const next = advanceThemeDeck(deck, pos, 1, seededRng(77 + i), UNICORN_THEMES);
    deck = next.themeOrder;
    pos = next.themePos;
    bag1.push(next.index);
  }
  assert.equal(new Set(bag1).size, UNICORN_THEMES.length);
  const bag2First = advanceThemeDeck(deck, pos, 1, seededRng(909), UNICORN_THEMES);
  assert.notEqual(bag2First.index, bag1[bag1.length - 1]);
});

test('serializeState and deserializeState round-trip cleanly including themeOrder, themePos, clearedInCurrentTray, totalLinesCleared, themeOffset, and legacy payloads', () => {
  const rng = seededRng(99);
  const initial = createInitialState(1250, rng);
  const deck = createShuffledThemeOrder(rng);
  const moved = placePiece(
    { ...initial, combo: 2, clearedInCurrentTray: true, totalLinesCleared: 11, themeOffset: 4, themeOrder: deck, themePos: 7 },
    0, 0, 0, rng
  ).state;

  const raw = serializeState(moved);
  const restored = deserializeState(raw);
  assert.ok(restored);
  assert.deepEqual(restored.board, moved.board);
  assert.equal(restored.score, moved.score);
  assert.equal(restored.bestScore, moved.bestScore);
  assert.equal(restored.combo, moved.combo);
  assert.equal(restored.clearedInCurrentTray, moved.clearedInCurrentTray);
  assert.equal(restored.totalLinesCleared, moved.totalLinesCleared);
  assert.equal(restored.themeOffset, 4);
  assert.deepEqual(restored.themeOrder, deck);
  assert.equal(restored.themePos, 7);

  // Legacy payload missing themeOrder, themePos, clearedInCurrentTray, totalLinesCleared, and themeOffset defaults safely
  const legacyObj = JSON.parse(raw);
  delete legacyObj.totalLinesCleared;
  delete legacyObj.clearedInCurrentTray;
  delete legacyObj.themeOffset;
  delete legacyObj.themeOrder;
  delete legacyObj.themePos;
  legacyObj.movesSinceClear = 2;
  const legacyRestored = deserializeState(JSON.stringify(legacyObj));
  assert.ok(legacyRestored);
  assert.equal(legacyRestored.clearedInCurrentTray, false);
  assert.equal(legacyRestored.totalLinesCleared, 0);
  assert.equal(legacyRestored.themeOffset, 0);
  assert.equal(legacyRestored.themeOrder, null);
  assert.equal(legacyRestored.themePos, 0);

  // Legacy payload containing removed 'mono' shape is rejected cleanly
  const monoObj = JSON.parse(raw);
  monoObj.tray = [{ shapeId: 'mono', colorId: 1 }, null, null];
  assert.equal(deserializeState(JSON.stringify(monoObj)), null);

  // Malformed payloads return null cleanly
  assert.equal(deserializeState(''), null);
  assert.equal(deserializeState('{not json'), null);
  assert.equal(deserializeState(JSON.stringify({ v: 99 })), null);
  assert.equal(deserializeState(JSON.stringify({ v: 1, board: [[0]], tray: [], score: 0, bestScore: 0, combo: 0, movesSinceClear: 0 })), null);
  assert.equal(
    deserializeState(
      JSON.stringify({
        v: 1,
        board: createEmptyBoard(),
        tray: [null, null, null],
        score: 0,
        bestScore: 0,
        combo: 0,
        movesSinceClear: 0,
      })
    ),
    null
  );
});
