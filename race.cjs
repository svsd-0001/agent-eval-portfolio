#!/usr/bin/env node
'use strict';

// Node 24. Each letter advances one worker through read, claim, send.
// The scheduler controls the interleaving. SQLite commits each statement
// independently. The single order and its winning key remain immutable.
const { DatabaseSync } = require('node:sqlite');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');

const operation = 'order-1';
const policies = ['local', 'stored'];
const receivers = ['dedupe', 'all'];

function schedules() {
  const result = [];
  function visit(prefix, a, b) {
    if (a === 0 && b === 0) result.push(prefix);
    if (a > 0) visit(prefix + 'A', a - 1, b);
    if (b > 0) visit(prefix + 'B', a, b - 1);
  }
  visit('', 3, 3);
  return result;
}

function makeWorker(db, candidate) {
  const lookup = db.prepare('SELECT key FROM orders WHERE operation = ?');
  const claim = db.prepare(
    'INSERT INTO orders (operation, key) VALUES (?, ?) ON CONFLICT(operation) DO NOTHING'
  );
  return {
    phase: 0,
    local: candidate,
    lookup: () => lookup.get(operation)?.key ?? null,
    claim: key => claim.run(operation, key).changes === 1,
  };
}

function replay(schedule, policy = 'local', receiver = 'dedupe') {
  if (!schedules().includes(schedule)) throw new Error('Expected three A and three B steps, e.g. ABABAB');
  if (!policies.includes(policy)) throw new Error('Expected policy local or stored');
  if (!receivers.includes(receiver)) throw new Error('Expected receiver dedupe or all');

  const dir = mkdtempSync(join(tmpdir(), 'trace-race-'));
  const file = join(dir, 'orders.sqlite');
  let a, b;
  try {
    a = new DatabaseSync(file);
    a.exec('CREATE TABLE orders (operation TEXT PRIMARY KEY NOT NULL, key TEXT NOT NULL)');
    b = new DatabaseSync(file);
    const workers = { A: makeWorker(a, 'K1'), B: makeWorker(b, 'K2') };
    const steps = [];
    const trace = [];
    const seen = new Set();
    let effects = 0;

    for (const worker of schedule) {
      const w = workers[worker];
      const action = ['read', 'claim', 'send'][w.phase++];
      let key, stored, result;
      if (action === 'read') {
        stored = w.lookup();
        result = stored === null ? 'miss' : 'hit';
        if (stored !== null) w.local = stored;
        key = w.local;
      } else if (action === 'claim') {
        key = w.local;
        result = w.claim(key) ? 'inserted' : 'conflict';
        // A conflict alone tells the loser nothing about the winner's key.
        stored = w.lookup();
        if (stored === null) throw new Error('Missing committed order after claim');
        w.winner = stored;
      } else {
        stored = w.lookup();
        key = policy === 'stored' ? w.winner : w.local;
        // Synthetic receiver, one deduplication window. No external I/O.
        trace.push({ operation, key });
        const duplicate = receiver === 'dedupe' && seen.has(key);
        result = duplicate ? 'replayed' : 'applied';
        if (!duplicate) effects++;
        seen.add(key);
      }
      steps.push({ worker, action, key, stored, result });
    }

    const rows = a.prepare('SELECT count(*) AS n FROM orders').get().n;
    return { schedule, policy, receiver, steps, rows, requests: trace.length, effects, trace };
  } finally {
    try {
      b?.close();
    } finally {
      try { a?.close(); } finally { rmSync(dir, { recursive: true, force: true }); }
    }
  }
}

const usage = 'Usage: node race.cjs [ABABAB [local|stored [dedupe|all]]] [--json]';

function main(args) {
  if (args.length === 1 && ['--help', '-h'].includes(args[0])) {
    console.log(usage);
    return;
  }
  const json = args.indexOf('--json');
  if (json !== -1) args.splice(json, 1);
  if (args.length > 3) throw new Error('Too many arguments');
  if (args.length) {
    const run = replay(...args);
    if (json !== -1) return console.log(JSON.stringify(run));
    console.log(`${run.schedule}  policy=${run.policy}  receiver=${run.receiver}`);
    for (const { worker, action, key, stored, result } of run.steps) {
      console.log(`${worker}  ${action.padEnd(5)}  ${key}  stored=${stored ?? '--'}  ${result}`);
    }
    console.log(`rows=${run.rows}  requests=${run.requests}  effects=${run.effects}`);
    return;
  }

  const runs = [];
  if (json === -1) console.log('policy  receiver   split keys   two effects');
  for (const policy of policies) {
    for (const receiver of receivers) {
      const group = schedules().map(s => replay(s, policy, receiver));
      runs.push(...group);
      if (json !== -1) continue;
      const split = group.filter(r => r.trace[0].key !== r.trace[1].key).length;
      const twice = group.filter(r => r.effects === 2).length;
      console.log([policy.padEnd(8), receiver.padEnd(11), `${split}/${group.length}`.padEnd(13),
        `${twice}/${group.length}`].join(''));
    }
  }
  if (json !== -1) console.log(JSON.stringify(runs));
  else console.log('Counts cover all 20 schedules per pair. Production frequencies are unknown.');
}

module.exports = { schedules, replay };

if (require.main === module) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    console.error(usage);
    process.exitCode = 1;
  }
}
