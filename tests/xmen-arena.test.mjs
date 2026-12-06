import test from 'node:test';
import assert from 'node:assert/strict';
import { arenaTactic } from '../src/features/xmen/arenaTactics.ts';
import { bindPowerArena, captureArena, applyArenaPower, playsArenaMove } from '../src/features/xmen/arenaBridge.ts';
import { powerLabels } from '../src/features/xmen/types.ts';

const proof = (patch = {}) => ({ id: 'charge', state: 'verified', observedAt: new Date().toISOString(),
  sources: ['scout'], details: [], summary: 'Measured', signal: 0, ...patch });
const boards = [
  { arena: 'vault-grid', heights: [1, 1, 2, 2, 3] },
  { arena: 'bullion-stacks', piles: [0, 3, 4, 2] },
  { arena: 'vault-lock', board: ['PLAYER', 'RUFLO', null, null, null, null, null, null, null] },
];

test('all ten operating powers produce legal tactics on all three arenas and preserve the board being analyzed', () => {
  for (const pos of boards) {
    const original = structuredClone(pos);
    const effects = new Set();
    for (const id of Object.keys(powerLabels)) {
      const { text, move } = arenaTactic(id, 16, pos, 'A1');
      effects.add(text);
      assert.equal(move.arena, pos.arena);
      if (pos.arena === 'vault-grid') {
        assert.ok(move.col < pos.heights[move.row]);
        assert.ok(move.row !== 4 || move.col !== 0);
      } else if (pos.arena === 'bullion-stacks') {
        assert.ok(move.removeCount > 0 && move.removeCount <= pos.piles[move.pileIndex]);
      } else assert.equal(pos.board[move.index], null);
    }
    assert.equal(effects.size, 10);
    assert.deepEqual(pos, original);
  }
  assert.deepEqual(Object.keys(powerLabels).filter(playsArenaMove).sort(), ['adapt', 'charge', 'focus']);
});

test('real evidence changes the tactical choice; exhausted boards cannot activate practice win overrides', () => {
  const emptyLock = { arena: 'vault-lock', board: Array(9).fill(null) };
  assert.notDeepEqual(arenaTactic('focus', 0, emptyLock).move, arenaTactic('focus', 1, emptyLock).move);
  for (const pos of [{ arena: 'vault-grid', heights: [0, 0, 0, 0, 1] },
    { arena: 'bullion-stacks', piles: [0, 0, 0, 0] },
    { arena: 'vault-lock', board: ['PLAYER', 'PLAYER', 'PLAYER', 'RUFLO', 'RUFLO', null, null, null, null] }]) {
    assert.equal(arenaTactic('charge', 1, pos), null);
  }
});

test('an operation activation is one-shot and bound to a specific mounted manual turn', () => {
  let position = {};
  let calls = 0;
  const unbind = bindPowerArena({ position: () => position, apply: () => { calls++; return 'applied'; } });
  try {
    let capture = captureArena();
    assert.equal(applyArenaPower(capture, proof()), 'applied');
    assert.match(applyArenaPower(capture, proof()), /activation ended/);
    const old = captureArena();
    capture = captureArena();
    assert.match(applyArenaPower(old, proof()), /activation ended/);
    position = {};
    assert.match(applyArenaPower(capture, proof()), /board changed/);
    for (const patch of [{ state: 'stale' }, { state: 'unavailable' }, { sources: [] }, { observedAt: null }, { signal: null },
      { signal: -1 }, { signal: 1_000_001 }, { observedAt: new Date(Date.now() + 60_000).toISOString() },
      { observedAt: new Date(Date.now() - 7_201_000).toISOString() }]) {
      assert.match(applyArenaPower(captureArena(), proof(patch)), /needs fresh/);
    }
    position = null;
    assert.match(applyArenaPower(captureArena(), proof()), /manual player turn/);
    position = {};
    capture = captureArena();
    unbind();
    assert.match(applyArenaPower(capture, proof()), /board changed/);
    assert.equal(captureArena(), null);
    assert.equal(calls, 1);
  } finally { unbind(); }
});
