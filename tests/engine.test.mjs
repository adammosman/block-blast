import test from 'node:test';
import assert from 'node:assert/strict';

import {
  ALL_CLEAR_BONUS,
  BOARD_SIZE,
  TRAY_SIZE,
  canPlace,
  createEmptyBoard,
  createInitialState,
  deserializeState,
  generateSmartTray,
  getCompletedLines,
  getShapeById,
  isGameOver,
  isTraySolvable,
  placePiece,
  previewPlacementClears,
  serializeState,
} from '../js/engine.js';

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

test('single row clear, single column clear, and simultaneous cross clear', () => {
  // Single row clear
  const rowBoard = createEmptyBoard();
  for (let c = 0; c < BOARD_SIZE - 1; c++) rowBoard[3][c] = 1;
  const rState = {
    board: rowBoard,
    tray: [makePiece('mono', 2), makePiece('mono', 3), makePiece('mono', 4)],
    score: 0,
    bestScore: 0,
    combo: 0,
    movesSinceClear: 0,
    gameOver: false,
  };
  const rRes = placePiece(rState, 0, 3, 7);
  assert.equal(rRes.linesCleared, 1);
  assert.deepEqual(rRes.clearedRows, [3]);
  assert.deepEqual(rRes.clearedCols, []);
  assert.ok(rRes.state.board[3].every((v) => v === 0));
  assert.equal(rRes.placementPoints, 1);
  assert.equal(rRes.clearPoints, 10);
  assert.equal(rRes.isAllClear, true);
  assert.equal(rRes.allClearBonus, ALL_CLEAR_BONUS);
  assert.equal(rRes.pointsEarned, 1 + 10 + ALL_CLEAR_BONUS);

  // Single column clear (with extra stray cell so it's not All Clear)
  const colBoard = createEmptyBoard();
  for (let r = 0; r < BOARD_SIZE - 1; r++) colBoard[r][5] = 4;
  colBoard[0][0] = 2;
  const cState = {
    board: colBoard,
    tray: [makePiece('mono', 1), makePiece('dom_h', 2), makePiece('dom_v', 3)],
    score: 0,
    bestScore: 0,
    combo: 0,
    movesSinceClear: 0,
    gameOver: false,
  };
  const cRes = placePiece(cState, 0, 7, 5);
  assert.equal(cRes.linesCleared, 1);
  assert.deepEqual(cRes.clearedRows, []);
  assert.deepEqual(cRes.clearedCols, [5]);
  assert.equal(cRes.isAllClear, false);
  assert.equal(cRes.allClearBonus, 0);
  assert.equal(cRes.pointsEarned, 11);
  assert.equal(cRes.state.board[0][0], 2);

  // Cross clear (simultaneous row + col)
  const crossBoard = createEmptyBoard();
  for (let i = 0; i < BOARD_SIZE; i++) {
    if (i !== 4) crossBoard[2][i] = 1;
    if (i !== 2) crossBoard[i][4] = 2;
  }
  crossBoard[2][4] = 0;
  crossBoard[7][0] = 5; // keep one cell so no all-clear
  const preview = previewPlacementClears(crossBoard, getShapeById('mono'), 2, 4);
  assert.equal(preview.valid, true);
  assert.deepEqual(preview.rows, [2]);
  assert.deepEqual(preview.cols, [4]);

  const xState = {
    board: crossBoard,
    tray: [makePiece('mono', 6), makePiece('dom_h', 1), makePiece('dom_v', 2)],
    score: 0,
    bestScore: 0,
    combo: 0,
    movesSinceClear: 0,
    gameOver: false,
  };
  const xRes = placePiece(xState, 0, 2, 4);
  assert.equal(xRes.linesCleared, 2);
  assert.deepEqual(xRes.clearedRows, [2]);
  assert.deepEqual(xRes.clearedCols, [4]);
  assert.equal(xRes.clearPoints, 10 * 2 * 2 * 1);
  assert.equal(xRes.pointsEarned, 1 + 40);
  assert.deepEqual(getCompletedLines(xRes.state.board), { rows: [], cols: [] });
});

test('combo streak increments, survives 2 dry moves, and resets on the 3rd dry move', () => {
  const board = createEmptyBoard();
  // Row 0 missing col 7, row 1 missing col 7, row 2 missing col 7
  for (let c = 0; c < 7; c++) {
    board[0][c] = 1;
    board[1][c] = 1;
  }
  // Keep a stray block so no All-Clear bonus interferes
  board[7][7] = 2;

  let state = {
    board,
    tray: [makePiece('mono', 1), makePiece('mono', 2), makePiece('mono', 3)],
    score: 0,
    bestScore: 0,
    combo: 0,
    movesSinceClear: 0,
    gameOver: false,
  };

  // Move 1: clear row 0 -> combo becomes 1
  let res = placePiece(state, 0, 0, 7);
  state = res.state;
  assert.equal(state.combo, 1);
  assert.equal(state.movesSinceClear, 0);
  assert.equal(res.clearPoints, 10);

  // Move 2: non-clearing -> movesSinceClear = 1, combo still 1
  res = placePiece(state, 1, 5, 0);
  state = res.state;
  assert.equal(state.combo, 1);
  assert.equal(state.movesSinceClear, 1);

  // Move 3: non-clearing -> movesSinceClear = 2, combo still 1
  res = placePiece(state, 2, 5, 2);
  state = res.state;
  assert.equal(state.combo, 1);
  assert.equal(state.movesSinceClear, 2);

  // Override tray for deterministic next move
  state = {
    ...state,
    tray: [makePiece('mono', 4), makePiece('mono', 5), makePiece('mono', 6)],
  };

  // Move 4: clears row 1 right at end of grace window -> combo increments to 2!
  res = placePiece(state, 0, 1, 7);
  state = res.state;
  assert.equal(state.combo, 2);
  assert.equal(state.movesSinceClear, 0);
  assert.equal(res.clearPoints, 10 * 1 * 1 * 2);

  // 3 consecutive non-clearing placements reset combo to 0
  res = placePiece(state, 1, 6, 0);
  state = res.state;
  assert.equal(state.combo, 2);
  assert.equal(state.movesSinceClear, 1);

  res = placePiece(state, 2, 6, 1);
  state = res.state;
  assert.equal(state.combo, 2);
  assert.equal(state.movesSinceClear, 2);

  state = {
    ...state,
    tray: [makePiece('mono', 1), makePiece('mono', 2), makePiece('mono', 3)],
  };
  res = placePiece(state, 0, 6, 2);
  state = res.state;
  assert.equal(state.combo, 0);
  assert.equal(state.movesSinceClear, 0);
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
  assert.equal(isGameOver(crowded, crowdedTray), false);
});

test('isGameOver respects sequential clear unlocks and detects true lockouts', () => {
  // Board where sq_3x3 does NOT fit initially, but placing mono at (0,7) clears row 0
  // (plus rows 1 & 2 missing col 7!) Wait: let's build a clean 3-line clear with mono:
  // Actually clearing row 0 + col 7? Easier: rows 0, 1, 2 full except col 7, place tri_v at (0,7)
  // which clears rows 0, 1, 2, opening space for sq_3x3!
  const unlockBoard = createEmptyBoard();
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 7; c++) unlockBoard[r][c] = 1;
  }
  // Block rows 3..7 with checkerboard so sq_3x3 cannot fit anywhere yet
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

  // Place tri_v -> clears 3 rows -> sq_3x3 now fits -> still NOT game over
  const afterClear = placePiece(
    {
      board: unlockBoard,
      tray,
      score: 0,
      bestScore: 0,
      combo: 0,
      movesSinceClear: 0,
      gameOver: false,
    },
    0,
    0,
    7
  );
  assert.equal(afterClear.linesCleared, 3);
  assert.equal(afterClear.state.gameOver, false);

  // True lockout: checkerboard filled board where dom_h and sq_2x2 cannot fit
  const locked = createEmptyBoard();
  for (let r = 0; r < BOARD_SIZE; r++) {
    for (let c = 0; c < BOARD_SIZE; c++) {
      locked[r][c] = (r + c) % 2 === 0 ? 1 : 0;
    }
  }
  const deadTray = [makePiece('dom_h', 1), makePiece('dom_v', 2), makePiece('sq_2x2', 3)];
  assert.equal(isGameOver(locked, deadTray), true);

  // Empty tray is not considered game over (new tray would be dealt)
  assert.equal(isGameOver(locked, [null, null, null]), false);
});

test('serializeState and deserializeState round-trip cleanly and reject corrupt input', () => {
  const rng = seededRng(99);
  const initial = createInitialState(1250, rng);
  const moved = placePiece(initial, 0, 0, 0, rng).state;

  const raw = serializeState(moved);
  const restored = deserializeState(raw);
  assert.ok(restored);
  assert.deepEqual(restored.board, moved.board);
  assert.equal(restored.score, moved.score);
  assert.equal(restored.bestScore, moved.bestScore);
  assert.equal(restored.combo, moved.combo);
  assert.equal(restored.movesSinceClear, moved.movesSinceClear);
  assert.deepEqual(
    restored.tray.map((p) => (p ? `${p.shapeId}:${p.colorId}` : null)),
    moved.tray.map((p) => (p ? `${p.shapeId}:${p.colorId}` : null))
  );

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
  assert.equal(
    deserializeState(
      JSON.stringify({
        v: 1,
        board: createEmptyBoard(),
        tray: [{ shapeId: 'nonexistent', colorId: 1 }, null, null],
        score: 0,
        bestScore: 0,
        combo: 0,
        movesSinceClear: 0,
      })
    ),
    null
  );
});
