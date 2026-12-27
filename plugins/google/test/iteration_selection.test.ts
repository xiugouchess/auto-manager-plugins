import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { GeminiCard } from '../src/config/gemini.ts';
import { selectCardForRunIndex } from '../src/gemini/cards.ts';

const PLACEHOLDER_ITEMS: readonly GeminiCard[] = [
  { number: 'slot-1', expiry: 't1', cvv: 'k1', zip: 'z1', name: 'item-1' },
  { number: 'slot-2', expiry: 't2', cvv: 'k2', zip: 'z2', name: 'item-2' },
  { number: 'slot-3', expiry: 't3', cvv: 'k3', zip: 'z3', name: 'item-3' },
];

describe('selectCardForRunIndex', () => {
  it('cycles deterministically across four consecutive iterations', () => {
    const results = [1, 2, 3, 4].map((runIndex) =>
      selectCardForRunIndex(runIndex, PLACEHOLDER_ITEMS),
    );
    assert.deepEqual(
      results.map((r) => r.index),
      [0, 1, 2, 0],
    );
    assert.deepEqual(
      results.map((r) => r.card),
      [
        PLACEHOLDER_ITEMS[0],
        PLACEHOLDER_ITEMS[1],
        PLACEHOLDER_ITEMS[2],
        PLACEHOLDER_ITEMS[0],
      ],
    );
  });

  it('returns the same item when repeating the same iteration and isolates returned copies', () => {
    const first = selectCardForRunIndex(2, PLACEHOLDER_ITEMS);
    first.card.name = 'mutated';
    const second = selectCardForRunIndex(2, PLACEHOLDER_ITEMS);

    assert.equal(first.index, 1);
    assert.equal(second.index, 1);
    assert.deepEqual(second.card, PLACEHOLDER_ITEMS[1]);
  });

  it('produces identical mapping regardless of scheduling order', () => {
    const scheduleOrder = [3, 1, 4, 2];
    const results = scheduleOrder.map((runIndex) => ({
      runIndex,
      ...selectCardForRunIndex(runIndex, PLACEHOLDER_ITEMS),
    }));

    assert.deepEqual(
      results.map((r) => r.index),
      [2, 0, 0, 1],
    );
    for (const item of results) {
      const expected = selectCardForRunIndex(item.runIndex, PLACEHOLDER_ITEMS);
      assert.equal(item.index, expected.index);
      assert.deepEqual(item.card, expected.card);
    }
  });

  it('keeps two independent tasks isolated across interleaved runs', () => {
    const taskA: number[] = [];
    const taskB: number[] = [];

    for (const runIndex of [1, 2, 3, 4]) {
      taskA.push(selectCardForRunIndex(runIndex, PLACEHOLDER_ITEMS).index);
      taskB.push(selectCardForRunIndex(runIndex, PLACEHOLDER_ITEMS).index);
    }

    assert.deepEqual(taskA, [0, 1, 2, 0]);
    assert.deepEqual(taskB, [0, 1, 2, 0]);
  });

  it('starts from index 0 again after a task restart', () => {
    const firstRun = [1, 2, 3, 4].map((n) => selectCardForRunIndex(n, PLACEHOLDER_ITEMS).index);
    const restartedRun = [1, 2].map((n) => selectCardForRunIndex(n, PLACEHOLDER_ITEMS).index);

    assert.deepEqual(firstRun, [0, 1, 2, 0]);
    assert.deepEqual(restartedRun, [0, 1]);
  });

  it('throws an explicit error for an empty list', () => {
    assert.throws(() => selectCardForRunIndex(1, []), /未配置支付卡片/);
  });

  it('returns the sole item for a single-element list', () => {
    const single = [PLACEHOLDER_ITEMS[0]];
    for (const runIndex of [1, 4, undefined]) {
      const result = selectCardForRunIndex(runIndex, single);
      assert.equal(result.index, 0);
      assert.deepEqual(result.card, PLACEHOLDER_ITEMS[0]);
    }
  });

  it('rejects missing or invalid runIndex when multiple items exist', () => {
    const invalidInputs: Array<number | undefined> = [
      undefined,
      0,
      -1,
      1.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
    ];
    for (const invalid of invalidInputs) {
      assert.throws(() => selectCardForRunIndex(invalid, PLACEHOLDER_ITEMS), /无效的执行序号/);
    }
  });
});
