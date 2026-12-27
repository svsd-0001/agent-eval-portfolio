// Offline reproduction for stripe/ai#612. Run with npm run test:keys.
const assert = require('node:assert/strict');
const test = require('node:test');
const { execFileSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { appendFileSync, mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const { analyze } = require('./trace-keys.cjs');

// The fixture supplies the approval mapping before any handler runs.
// BEGIN SDK FIXTURE
const deliveries = [
  ['evt1', 'A', 'reset'], // first attempt and SDK retry
  ['evt1', 'A', 'ok'],    // same event again
  ['evt2', 'A', 'ok'],    // another event for A
  ['evt3', 'B', 'ok'],    // independent approval with identical request data
  ['evt4', 'A', 'ok'],    // late delivery for A after B
];

// The two counts explain why a policy fails, even when it emits plausible keys.
// A split is a pair of attempts for one approval with different keys.
// A collision is a pair of attempts for different approvals with the same key.
const expected = {
  sdk:    { trace: '112345', splits: 9, collisions: 0 },
  event:  { trace: '111234', splits: 7, collisions: 0 },
  order:  { trace: '111111', splits: 0, collisions: 5 },
  latest: { trace: '111123', splits: 4, collisions: 0 },
  stored: { trace: '111121', splits: 0, collisions: 0 },
};
// END SDK FIXTURE

function score(attempts) {
  const names = new Map();
  let trace = '';
  let splits = 0;
  let collisions = 0;
  for (const [i, a] of attempts.entries()) {
    if (!names.has(a.key)) names.set(a.key, names.size + 1);
    trace += names.get(a.key);
    for (const b of attempts.slice(0, i)) {
      if (a.op === b.op && a.key !== b.key) splits++;
      if (a.op !== b.op && a.key === b.key) collisions++;
    }
  }
  return { trace, splits, collisions };
}

function prepare(file) {
  const db = new DatabaseSync(file);
  try {
    db.exec('CREATE TABLE ops(op TEXT PRIMARY KEY, k TEXT UNIQUE)');
    db.exec('CREATE TABLE slot(id INTEGER PRIMARY KEY, op TEXT, k TEXT)');
    const add = db.prepare('INSERT INTO ops VALUES(?, ?)');
    for (const op of ['A', 'B']) add.run(op, randomUUID());
  } finally {
    db.close();
  }
}

const summary = [
  '## Stripe request headers',
  '',
  'Six attempts per policy. Keys are renamed by first appearance within each row.',
  '',
  '| Endpoint | Policy | Keys | Split pairs | Collision pairs | First mismatch |',
  '| --- | --- | --- | ---: | ---: | --- |',
];

test.after(() => {
  if (process.env.GITHUB_ACTIONS === 'true' && process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary.join('\n') + '\n');
  }
});

for (const endpoint of ['transfers', 'refunds']) {
  const bodies = new Set();
  for (const [policy, target] of Object.entries(expected)) {
    test(endpoint + ' / ' + policy, t => {
      const dir = mkdtempSync(join(tmpdir(), 'stripe-replay-'));
      t.after(() => rmSync(dir, { recursive: true, force: true }));
      const file = join(dir, 'fixture.db');
      prepare(file);
      const attempts = [];
      for (const [event, op, fault] of deliveries) {
        const output = execFileSync(process.execPath, [
          '--disable-warning=ExperimentalWarning', join(__dirname, 'stripe-delivery.cjs'),
          file, endpoint, policy, event, op, fault,
        ], { encoding: 'utf8', timeout: 15000 });
        const batch = JSON.parse(output);
        assert.equal(batch.length, fault === 'reset' ? 2 : 1);
        for (const { key, body } of batch) {
          bodies.add(body);
          assert.equal(new URLSearchParams(body).get('amount'), '1000');
          attempts.push({ op, key });
        }
      }
      assert.equal(bodies.size, 1, 'Same body across all attempts on this endpoint');
      const observed = score(attempts);
      t.diagnostic(JSON.stringify(observed));
      assert.deepEqual(observed, target);

      // Compare the CLI with the independent pair scan on actual SDK headers.
      const rows = attempts.map(({ op, key }) => ({ operation: op, key }));
      const { splits, collisions } = analyze(rows);
      assert.equal(splits.pairs, observed.splits);
      assert.equal(collisions.pairs, observed.collisions);
      assert.equal(splits.compared, 10);
      assert.equal(collisions.compared, 5);
      const first = (splits.first ?? collisions.first)?.join(' and ') ?? 'None';
      summary.push(`| ${endpoint} | ${policy} | ${observed.trace} | ` +
        `${splits.pairs} / ${splits.compared} | ${collisions.pairs} / ${collisions.compared} | ${first} |`);
    });
  }
}
