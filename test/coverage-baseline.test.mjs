import assert from 'node:assert/strict';
import test from 'node:test';
import { istanbulLines } from '../scripts/check-coverage.mjs';

test('line coverage counts a line once and considers all its statements', () => {
  assert.deepEqual(
    istanbulLines({
      file: {
        s: { 0: 0, 1: 2, 2: 0, 3: 1 },
        statementMap: {
          0: { start: { line: 2 } },
          1: { start: { line: 2 } },
          2: { start: { line: 3 } },
          3: { start: { line: 4 } },
        },
      },
    }),
    { covered: 2, total: 3 },
  );
});
