'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');
const { replay, schedules } = require('./race.cjs');
const { analyze } = require('./trace-keys.cjs');

function browserModel() {
  const text = readFileSync(join(__dirname, 'docs/race.html'), 'utf8');
  const blocks = text.match(/\/\/ BEGIN RACE MODEL[\s\S]*?\/\/ END RACE MODEL/g);
  assert.equal(blocks?.length, 1);
  return runInNewContext(blocks[0] + '\n({ schedules, replay })');
}

function cli(...args) {
  return spawnSync(process.execPath, [join(__dirname, 'race.cjs'), ...args], { encoding: 'utf8' });
}

// Enumerate all six-bit words, then retain those with three positions per worker.
const orders = Array.from({ length: 64 }, (_, n) =>
  n.toString(2).padStart(6, '0').replaceAll('0', 'A').replaceAll('1', 'B')
).filter(s => s.match(/A/g)?.length === 3);

// Expected counts among all 20 schedules for each combination.
const cases = [
  { policy: 'local',  receiver: 'dedupe', splits: 12, doubles: 12 },
  { policy: 'stored', receiver: 'dedupe', splits:  0, doubles:  0 },
  { policy: 'local',  receiver: 'all',    splits: 12, doubles: 20 },
  { policy: 'stored', receiver: 'all',    splits:  0, doubles: 20 },
];

test('SQLite and browser enumerate exactly the same 20 legal orders', () => {
  assert.equal(orders.length, 20);
  assert.deepEqual(schedules(), orders);
  assert.deepEqual([...browserModel().schedules()], orders);
});

// Predict each step from positions alone. The first repeated letter wins the row.
// Both workers read an empty table exactly when the first two letters differ.
function expectedRun(schedule, policy, receiver) {
  const keys = { A: 'K1', B: 'K2' };
  const cold = schedule[0] !== schedule[1];
  const claim = cold ? 2 : 1;
  const winner = keys[schedule[claim]];
  const split = cold && policy === 'local';
  const effects = split || receiver === 'all' ? 2 : 1;
  const trace = [];
  const steps = [...schedule].map((worker, i) => {
    const first = schedule.indexOf(worker);
    const key = first < claim ? keys[worker] : winner;
    const stored = i < claim ? null : winner;
    if (i === first) {
      return { worker, action: 'read', key, stored, result: stored ? 'hit' : 'miss' };
    }
    if (i !== schedule.lastIndexOf(worker)) {
      return { worker, action: 'claim', key, stored, result: i === claim ? 'inserted' : 'conflict' };
    }
    const sent = policy === 'stored' ? winner : key;
    trace.push({ operation: 'order-1', key: sent });
    // The sixth action always sends the second request.
    const result = i === 5 && effects === 1 ? 'replayed' : 'applied';
    return { worker, action: 'send', key: sent, stored, result };
  });
  return { schedule, policy, receiver, steps, rows: 1, requests: 2, effects, trace };
}

test('every SQLite step matches its predicted state and Trace Keys counts the splits', () => {
  for (const { policy, receiver, splits, doubles } of cases) {
    let splitCount = 0, doubleCount = 0;
    for (const schedule of orders) {
      const run = replay(schedule, policy, receiver);
      assert.deepEqual(run, expectedRun(schedule, policy, receiver), [schedule, policy, receiver].join(' '));
      const report = analyze(run.trace);
      assert.equal(report.splits.compared, 1);
      assert.equal(report.collisions.compared, 0);
      splitCount += report.splits.pairs;
      if (run.effects === 2) doubleCount++;
    }
    assert.equal(splitCount, splits);
    assert.equal(doubleCount, doubles);
  }
});

test('browser and CLI match on all 80 runs, including the receiver without deduplication', () => {
  const browser = browserModel();
  const result = cli('--json');
  assert.equal(result.status, 0, result.stderr);
  const runs = JSON.parse(result.stdout);
  assert.equal(runs.length, 80);
  for (const { policy, receiver } of cases) {
    const group = runs.filter(r => r.policy === policy && r.receiver === receiver);
    assert.deepEqual(group.map(r => r.schedule).sort(), orders);
    for (const run of group) {
      assert.deepEqual(run, expectedRun(run.schedule, policy, receiver));
      assert.deepEqual(structuredClone(browser.replay(run.schedule, policy, receiver)), run);
    }
  }
});

test('the loser can send first, even when both requests use the stored key', () => {
  const local = replay('ABBAAB');
  assert.equal(local.steps[4].worker, 'A');
  assert.deepEqual(local.trace.map(r => r.key), ['K1', 'K2']);
  const stored = cli('ABBAAB', 'stored', 'dedupe', '--json');
  assert.equal(stored.status, 0, stored.stderr);
  const run = JSON.parse(stored.stdout);
  assert.deepEqual(run, replay('ABBAAB', 'stored', 'dedupe'));
  assert.deepEqual(run.trace.map(r => r.key), ['K2', 'K2']);
  assert.deepEqual(run.steps.slice(4).map(s => s.result), ['applied', 'replayed']);
});

test('invalid orders, dispatch policies and receiver modes fail explicitly', () => {
  const browser = browserModel();
  for (const args of [
    ['AAAAAB'], ['ABB'], ['ABABAC'], ['AAABBB\n'], [null], [['AAABBB']],
    ['ABABAB', 'other'], ['ABABAB', 'local', 'other']
  ]) {
    assert.throws(() => replay(...args));
    assert.throws(() => browser.replay(...args));
  }
  const invalid = cli('ABABAB', 'stored', 'other', '--json');
  assert.ok(invalid.status > 0);
  assert.equal(invalid.stdout, '');
});
