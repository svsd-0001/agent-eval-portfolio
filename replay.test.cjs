'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');
const { analyze } = require('./trace-keys.cjs');

// Load only the two pure blocks. Neither the browser UI nor the SDK runs here.
function load(file, block, names) {
  const text = readFileSync(join(__dirname, file), 'utf8');
  const matches = text.match(new RegExp('// BEGIN ' + block + '[\\s\\S]*?// END ' + block, 'g'));
  assert.equal(matches?.length, 1, block);
  return runInNewContext(matches[0] + '\n({' + names + '})');
}
const { policies, standard, simulate, compare } = load(
  'docs/index.html', 'REPLAY MODEL', 'policies, standard, simulate, compare'
);

test('default replay matches the SDK fixture deliveries and all five header traces', () => {
  const { deliveries, expected } = load('request-identity.test.cjs', 'SDK FIXTURE', 'deliveries, expected');
  assert.deepEqual([...policies].sort(), Object.keys(expected).sort());
  const attempts = [...deliveries].flatMap(([event, op, fault], i) =>
    Array(fault === 'reset' ? 2 : 1).fill([event, op, i + 1]));
  for (const policy of policies) {
    const rows = simulate(standard, policy);
    const labels = Array.from(rows, r => ['evt' + r.event, r.operation, r.delivery]);
    assert.deepEqual(labels, attempts, policy);
    const { trace, splits, collisions } = expected[policy];
    assert.equal(rows.map(r => r.key.slice(1)).join(''), trace, policy);
    const result = compare(rows);
    assert.equal(result.splits.length, splits);
    assert.equal(result.collisions.length, collisions);
  }
});

test('every sequence through seven attempts agrees with the CLI counter', t => {
  let cases = 0;
  function check(sequence) {
    for (const policy of policies) {
      const rows = simulate(sequence, policy);
      assert.equal(rows.length, sequence.length);
      const result = compare(rows);
      const report = analyze(rows.map(({ operation, key }) => ({ operation, key })));
      for (const [kind, total] of [['splits', result.same], ['collisions', result.distinct]]) {
        const pairs = result[kind];
        assert.equal(total, report[kind].compared);
        assert.equal(pairs.length, report[kind].pairs);
        assert.deepEqual(pairs.length ? [...pairs[0]] : null, report[kind].first);
        let last = 0;
        for (const [i, j] of pairs) {
          assert.ok(i >= 1 && i < j && j <= rows.length);
          const a = rows[i - 1], b = rows[j - 1];
          assert.equal(a.operation === b.operation, kind === 'splits');
          assert.equal(a.key === b.key, kind === 'collisions');
          const rank = j * rows.length + i;
          assert.ok(rank > last, 'ordered, unique pair');
          last = rank;
        }
      }
      cases++;
    }
    if (sequence.length < 7) for (const step of 'ABRD') check(sequence + step);
  }
  check('A');
  assert.equal(cases, 27305);
  t.diagnostic(cases + ' sequence and policy comparisons with the CLI');
});

test('replay accepts twelve steps and rejects malformed sequences, policies and rows', () => {
  const rows = simulate('A'.repeat(12), 'event');
  assert.equal(rows.at(-1).key, 'K12');
  assert.equal(compare(rows).splits.length, 66);
  const invalid = { name: 'TypeError' };
  for (const s of ['', 'B', 'R', 'D', 'AB?', 'A ', 'A'.repeat(13), null, ['A']]) {
    assert.throws(() => simulate(s, 'stored'), invalid);
  }
  assert.throws(() => simulate('A', 'unknown'), invalid);
  for (const bad of [[], [...rows, rows[0]], [{}], [{ operation: 'A', key: ' ' }]]) {
    assert.throws(() => compare(bad), invalid);
  }
});
