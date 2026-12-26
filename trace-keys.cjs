#!/usr/bin/env node
'use strict';

// Check one idempotency scope at a time. Identity is supplied by the caller.
// Reports use one-based attempt numbers and never include the input labels.
const { readFileSync } = require('node:fs');

const help = `Usage: node trace-keys.cjs [--require-coverage] [file.json|-]
Read a JSON array from a file or stdin. Each item must have exactly two
non-empty string fields, "operation" and "key". Use local aliases only.
Exit 0: consistent, 1: mismatch, 2: invalid input, 3: incomplete coverage
when --require-coverage is set. A mismatch takes priority over coverage.`;

function analyze(rows) {
  // Bound the input so every pair count fits exactly in a JS number.
  if (!Array.isArray(rows) || rows.length < 1 || rows.length > 1_000_000) {
    throw new TypeError('Expected an array of 1 to 1000000 attempts.');
  }
  const operations = new Map();
  const keys = new Map();
  const splits = { pairs: 0, compared: 0, first: null };
  const collisions = { pairs: 0, compared: 0, first: null };
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const at = i + 1;
    if (!row || typeof row !== 'object' || Array.isArray(row) ||
        Object.keys(row).length !== 2 ||
        !['operation', 'key'].every(field => Object.hasOwn(row, field) &&
          typeof row[field] === 'string' && row[field].trim().length > 0)) {
      throw new TypeError('Invalid operation or key at attempt ' + at + '.');
    }
    const { operation, key } = row;
    if (!operations.has(operation)) {
      operations.set(operation, { n: 0, first: at, firstKey: key, counts: new Map() });
    }
    if (!keys.has(key)) keys.set(key, { n: 0, first: at, firstOp: operation });
    const op = operations.get(operation);
    const k = keys.get(key);
    const identical = op.counts.get(key) ?? 0;

    // Each unordered pair is counted once, at its later endpoint.
    splits.compared += op.n;
    collisions.compared += i - op.n;
    splits.pairs += op.n - identical;
    collisions.pairs += k.n - identical;
    // At the first disagreement, the earliest occurrence is a witness.
    if (!splits.first && op.firstKey !== key) splits.first = [op.first, at];
    if (!collisions.first && k.firstOp !== operation) collisions.first = [k.first, at];
    op.counts.set(key, identical + 1);
    op.n++;
    k.n++;
  }
  return { attempts: rows.length, operations: operations.size, keys: keys.size,
    splits, collisions };
}

function run(args) {
  if (args.length === 1 && args[0] === '--help') {
    console.log(help);
    return 0;
  }
  const strict = args[0] === '--require-coverage';
  const paths = args.slice(strict ? 1 : 0);
  const file = paths[0] ?? '-';
  if (paths.length > 1 || (file !== '-' && file.startsWith('-'))) {
    console.error(help);
    return 2;
  }
  let rows;
  try {
    rows = JSON.parse(readFileSync(file === '-' ? 0 : file, 'utf8'));
  } catch {
    // The parser's default message can include a fragment of the input.
    console.error('Cannot read JSON. Run with --help for the input format.');
    return 2;
  }
  let report;
  try {
    report = analyze(rows);
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
    console.error(error.message);
    return 2;
  }
  console.log(JSON.stringify(report, null, 2));
  if (report.splits.pairs || report.collisions.pairs) return 1;
  if (strict && (!report.splits.compared || !report.collisions.compared)) return 3;
  return 0;
}

module.exports = { analyze };
if (require.main === module) process.exitCode = run(process.argv.slice(2));
