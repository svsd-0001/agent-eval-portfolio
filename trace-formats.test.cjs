'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { join } = require('node:path');
const { parseTrace, analyze, exitCode } = require('./trace-keys.cjs');
const scoped = { scoped: true };

// Count distinct labels separately in each scope and inspect every eligible
// pair in input order. This oracle has no shared state with the online counter.
function reference(rows) {
  const groups = Map.groupBy(rows, r => r.scope);
  const withRepeat = new Set();
  const withDistinct = new Set();
  const report = {
    attempts: rows.length, scopes: groups.size, uncoveredScopes: 0, operations: 0, keys: 0,
    splits: { compared: 0, pairs: 0, first: null },
    collisions: { compared: 0, pairs: 0, first: null },
  };
  for (const group of groups.values()) {
    report.operations += new Set(group.map(r => r.operation)).size;
    report.keys += new Set(group.map(r => r.key)).size;
  }
  for (const [j, b] of rows.entries()) {
    for (let i = 0; i < j; i++) {
      const a = rows[i];
      if (a.scope !== b.scope) continue;
      const same = a.operation === b.operation;
      (same ? withRepeat : withDistinct).add(a.scope);
      const metric = same ? report.splits : report.collisions;
      metric.compared++;
      if (same !== (a.key === b.key)) {
        metric.pairs++;
        metric.first ??= [i + 1, j + 1];
      }
    }
  }
  for (const scope of groups.keys()) {
    if (!withRepeat.has(scope) || !withDistinct.has(scope)) report.uncoveredScopes++;
  }
  return report;
}

test('all scope, operation and key equality patterns through five attempts', t => {
  let patterns = [[]];
  let cases = 0;
  for (let n = 1; n <= 5; n++) {
    // At each position use an existing label or introduce precisely one new label.
    patterns = patterns.flatMap(p => Array.from(
      { length: Math.max(-1, ...p) + 2 }, (_, value) => [...p, value]
    ));
    for (const scopes of patterns) for (const ops of patterns) for (const keys of patterns) {
      const rows = scopes.map((s, i) => ({
        scope: String(s), operation: String(ops[i]), key: String(keys[i]),
      }));
      assert.deepEqual(analyze(rows, scoped), reference(rows));
      cases++;
    }
  }
  assert.equal(cases, 144117);
  t.diagnostic(cases + ' scoped comparisons with the pair scan');
});

test('CSV, JSON and JSONL preserve labels, escaped quotes and embedded line breaks', () => {
  const rows = [
    { scope: 'north', operation: ' a,"b" ', key: 'κ\r\nx' },
    { scope: 'south', operation: 'B', key: '002' },
  ];
  const csv = '\uFEFFscope,key,operation\r\nnorth,"κ\r\nx"," a,""b"" "\r\n\r\nsouth,002,B\r\n';
  const lines = rows.map(r => JSON.stringify(r)).join('\r\n  \n');
  assert.deepEqual(parseTrace(csv, 'csv'), rows);
  assert.deepEqual(parseTrace('\uFEFF' + lines, 'jsonl'), rows);
  assert.deepEqual(parseTrace('\uFEFF' + JSON.stringify(rows)), rows);
});

test('malformed CSV and JSONL never produce a partial report or echo a label', () => {
  const redacted = { name: 'TypeError', message: /^(?!.*NEVER_PRINT)/s };
  const csv = 'operation,key\nA,NEVER_PRINT\n';
  for (const input of [
    'operation,operation\nA,NEVER_PRINT', 'operation,NEVER_PRINT\nA,k',
    csv + 'B', csv + 'B,k,extra', csv + 'B,"k', csv + 'B,k"', csv + 'B,"k"x',
  ]) {
    assert.throws(() => analyze(parseTrace(input, 'csv')), redacted);
  }
  assert.throws(() => parseTrace('{"operation":"A","key":"k"}\nNEVER_PRINT', 'jsonl'), redacted);
});

test('scope is explicit, required on every scoped row and never inferred', () => {
  const row = { operation: 'A', key: 'k' };
  const valid = { ...row, scope: 'north' };
  assert.throws(() => analyze([valid]), TypeError);
  for (const other of [row, { ...valid, extra: true }, { ...valid, scope: 0 }, { ...valid, scope: ' ' }]) {
    assert.throws(() => analyze([valid, other], scoped), TypeError);
  }
});

test('coverage cannot be pooled across scopes and mismatches outrank gaps', () => {
  const parse = text => analyze(parseTrace('scope,operation,key\n' + text, 'csv'), scoped);
  const partial = 'x,A,k1\ny,A,k2\nx,A,k1\ny,B,k1\n';
  const report = parse(partial);
  assert.equal(report.uncoveredScopes, 2);
  assert.equal(exitCode(report, false), 0);
  assert.equal(exitCode(report, true), 3);
  assert.equal(exitCode(parse(partial + 'x,B,k2\ny,B,k1'), true), 0);
  const conflict = parse(partial + 'x,A,k2\ny,C,k1');
  assert.deepEqual(conflict.splits.first, [1, 5]);
  assert.deepEqual(conflict.collisions.first, [4, 6]);
  assert.equal(exitCode(conflict, true), 1);
});

test('CLI accepts reordered flags and keeps scoped output and failures label-free', () => {
  function run(input, ...args) {
    const p = spawnSync(process.execPath, [join(__dirname, 'trace-keys.cjs'), ...args],
      { input, encoding: 'utf8', timeout: 5000 });
    assert.ifError(p.error);
    assert.doesNotMatch(p.stdout + p.stderr, /NEVER_PRINT/);
    return p;
  }
  const csv = 'scope,operation,key\nNEVER_PRINT,A,k\nother,A,k\nNEVER_PRINT,B,k';
  const result = run(csv, '--scoped', '-', '--format', 'csv', '--require-coverage');
  assert.equal(result.status, 1);
  assert.deepEqual(JSON.parse(result.stdout).collisions.first, [1, 3]);
  const row = '{"operation":"A","key":"k","scope":"NEVER_PRINT"}';
  assert.equal(run(row, '--format', 'jsonl', '--require-coverage', '--scoped').status, 3);
  for (const bad of [run(csv, '--format', 'csv'), run(csv, '--format', 'NEVER_PRINT'),
    run(row + '\nNEVER_PRINT', '--scoped', '--format', 'jsonl')]) {
    assert.equal(bad.status, 2);
    assert.equal(bad.stdout, '');
  }
});
