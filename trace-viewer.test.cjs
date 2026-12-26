'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');
const { analyze, parseTrace, exitCode } = require('./trace-keys.cjs');
const read = file => readFileSync(join(__dirname, file), 'utf8');
const html = read('trace-keys.html');

// Only load the standalone data and pure functions. No browser or runtime dependencies.
function block(text, name) {
  const match = text.match(new RegExp('// BEGIN TRACE ' + name + '([\\s\\S]*?)// END TRACE ' + name, 'g'));
  assert.equal(match?.length, 1, name);
  return match[0];
}

test('standalone viewer embeds the CLI parser, counter and exit rules verbatim', () => {
  assert.equal(block(html, 'CORE'), block(read('trace-keys.cjs'), 'CORE'));
  assert.doesNotMatch(html, /<script\b[^>]*\bsrc\s*=|<link\b[^>]*\brel=["']stylesheet/i);
});

const { samples, exampleCase } = runInNewContext(
  block(html, 'EXAMPLES') + '\n({ samples, exampleCase })'
);

test('all six viewer examples have the expected findings and coverage', () => {
  const results = {};
  for (const [name, csv] of Object.entries(samples)) {
    const rows = parseTrace(csv, 'csv');
    const report = analyze(rows, { scoped: name === 'multi' });
    results[name] = [exitCode(report, true), report.splits.first, report.collisions.first];
    if (name === 'late') assert.deepEqual(rows, parseTrace(read('late-retry.json')));
    if (name === 'multi') assert.equal(report.scopes, 2);
  }
  assert.deepEqual(results, {
    late: [1, [1, 6], null], reuse: [1, null, [1, 3]], both: [1, [1, 3], [2, 4]],
    multi: [0, null, null], clean: [0, null, null], short: [3, null, null],
  });
});

test('each two-row export replays just the selected error without input labels', () => {
  const input = parseTrace(samples.both, 'csv');
  for (const scoped of [false, true]) {
    const rows = input.map(row => ({
      operation: 'original-' + row.operation, key: 'original-' + row.key,
      ...(scoped ? { scope: 'original-group' } : {}),
    }));
    if (scoped) rows.splice(1, 0, { ...rows[0], scope: 'original-other' });
    const report = analyze(rows, { scoped });
    for (const kind of ['splits', 'collisions']) {
      const text = JSON.stringify(exampleCase(rows, report[kind].first));
      assert.doesNotMatch(text, /original/);
      const replay = analyze(parseTrace(text), { scoped });
      assert.equal(replay.attempts, 2);
      assert.deepEqual(replay[kind].first, [1, 2]);
      assert.equal(replay.splits.pairs + replay.collisions.pairs, 1);
      assert.equal(exitCode(replay, true), 1);
    }
  }
});
