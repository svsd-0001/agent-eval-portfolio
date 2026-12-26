'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { join } = require('node:path');
const { analyze } = require('./trace-keys.cjs');
const example = require('./late-retry.json');

// A direct pair scan, independent of the counter algorithm.
function reference(rows) {
  const splits = { pairs: 0, compared: 0, first: null };
  const collisions = { pairs: 0, compared: 0, first: null };
  for (let j = 1; j < rows.length; j++) {
    for (let i = 0; i < j; i++) {
      const sameOperation = rows[i].operation === rows[j].operation;
      const sameKey = rows[i].key === rows[j].key;
      const metric = sameOperation ? splits : collisions;
      metric.compared++;
      if (sameOperation !== sameKey) {
        metric.pairs++;
        metric.first ??= [i + 1, j + 1];
      }
    }
  }
  return {
    attempts: rows.length, operations: new Set(rows.map(r => r.operation)).size,
    keys: new Set(rows.map(r => r.key)).size, splits, collisions,
  };
}

// A new name gets the next number, so each equality pattern appears once.
function* patterns(size, prefix = [], used = 0) {
  if (prefix.length === size) {
    yield prefix;
    return;
  }
  for (let next = 0; next <= used; next++) {
    yield* patterns(size, [...prefix, String(next)], Math.max(used, next + 1));
  }
}

test('all pairs of equality patterns through six attempts agree with direct enumeration', t => {
  let cases = 0;
  for (let n = 1; n <= 6; n++) {
    const labels = [...patterns(n)];
    assert.equal(new Set(labels.map(x => x.join(','))).size, [0, 1, 2, 5, 15, 52, 203][n]);
    for (const ops of labels) {
      for (const keys of labels) {
        const rows = ops.map((operation, i) => ({ operation, key: keys[i] }));
        assert.deepEqual(analyze(rows), reference(rows));
        cases++;
      }
    }
  }
  assert.equal(cases, 44168);
  t.diagnostic(cases + ' comparisons with the pair scan');
});

test('one late request produces four split pairs, with a single first witness', () => {
  const before = analyze(example.slice(0, -1));
  assert.equal(before.splits.pairs + before.collisions.pairs, 0);
  assert.deepEqual(analyze(example), {
    attempts: 6, operations: 2, keys: 3,
    splits: { compared: 10, pairs: 4, first: [1, 6] },
    collisions: { compared: 5, pairs: 0, first: null },
  });
});

test('both types can occur, including with opaque strings and delimiter characters', () => {
  const rows = [
    { operation: 'a|b', key: 'c' }, { operation: 'a', key: 'b|c' },
    { operation: '__proto__', key: 'κ' }, { operation: '__proto__', key: 'b|c' },
    { operation: 'a', key: 'c' }, { operation: 'a ', key: 'c' },
  ];
  const result = analyze(rows);
  assert.deepEqual(result, reference(rows));
  assert.deepEqual(result.splits.first, [3, 4]);
  assert.deepEqual(result.collisions.first, [2, 4]);
  const swapped = analyze(rows.map(({ key, operation }) => ({ operation: key, key: operation })));
  const doubled = analyze(rows.flatMap(r => [r, r]));
  for (const kind of ['splits', 'collisions']) {
    const reverse = kind === 'splits' ? 'collisions' : 'splits';
    assert.deepEqual(swapped[reverse].first, result[kind].first);
    assert.equal(swapped[reverse].pairs, result[kind].pairs);
    assert.equal(doubled[kind].pairs, 4 * result[kind].pairs);
    assert.equal(analyze([...rows].reverse())[kind].pairs, result[kind].pairs);
  }
});

test('large pair counts remain exact beyond 32 bits', () => {
  const report = analyze(Array(100000).fill({ operation: 'x', key: 'y' }));
  assert.deepEqual(report.splits, { compared: 4999950000, pairs: 0, first: null });
});

test('reject invalid or incomplete rows before reporting a result', () => {
  for (const bad of [[], {}, null, [null], [4], [false], [{}], new Array(1000001),
    [{ operation: 'a', key: 1 }], [{ operation: 2, key: 'x' }],
    [{ operation: 'a', key: ' ' }], [{ operation: '', key: 'x' }],
    [{ operation: 'a', key: 'b', extra: true }]]) {
    assert.throws(() => analyze(bad), TypeError);
  }
});

function cli(input, ...args) {
  const proc = spawnSync(process.execPath, [join(__dirname, 'trace-keys.cjs'), ...args],
    { input, encoding: 'utf8', timeout: 5000 });
  assert.ifError(proc.error);
  assert.doesNotMatch(proc.stdout + proc.stderr, /NEVER_PRINT/);
  return proc;
}

test('CLI handles files, stdin, coverage and error priority without echoing labels', () => {
  const fromFile = cli('', join(__dirname, 'late-retry.json'));
  assert.equal(fromFile.status, 1);
  assert.deepEqual(JSON.parse(fromFile.stdout), reference(example));
  const strict = '--require-coverage';
  const single = [{ operation: 'NEVER_PRINT', key: 'NEVER_PRINT' }];
  assert.equal(cli(JSON.stringify(single)).status, 0);
  assert.equal(cli(JSON.stringify(single), strict).status, 3);
  assert.equal(cli(JSON.stringify(example.slice(0, 4)), strict).status, 3);
  assert.equal(cli(JSON.stringify(example.slice(3, 5)), strict).status, 3);
  assert.equal(cli(JSON.stringify(example.slice(0, 5)), strict, '-').status, 0);
  assert.equal(cli(JSON.stringify([example[0], example[5]]), strict).status, 1);
  assert.equal(cli(JSON.stringify([example[0], { operation: 'B', key: 'k1' }]), strict).status, 1);
  assert.equal(cli('[{"operation":"NEVER_PRINT"}]').status, 2);
  assert.equal(cli('[{"operation":"NEVER_PRINT"').status, 2);
  assert.equal(cli('', '--bad-option').status, 2);
  assert.equal(cli('', '--help').status, 0);
});
