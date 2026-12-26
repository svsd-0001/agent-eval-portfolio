#!/usr/bin/env node
'use strict';

// Identity is supplied by the caller. Reports use one-based attempt numbers
// across the entire input and never include the labels.
const { readFileSync } = require('node:fs');

const help = `Usage: node trace-keys.cjs [--format json|jsonl|csv] [--scoped] [--require-coverage] [file|-]
Read a JSON array (default), JSON Lines or CSV with a header from a file or stdin.
Each row must have exactly "operation" and "key" as nonblank strings.
--scoped also requires "scope" and compares only attempts within the same scope.
Use local aliases. Order the rows by attempt. Do not include raw logs.
Exit 0: consistent, 1: mismatch, 2: invalid input, 3: incomplete coverage
when --require-coverage is set. Each scope needs a repeat and a distinct
operation. A mismatch takes priority over coverage.`;

// BEGIN TRACE CORE
const MAX_ATTEMPTS = 1_000_000;
const LIMIT_ERROR = 'Expected an array of 1 to 1000000 attempts.';

function parseCSV(text) {
  const rows = [];
  let header;
  let i = 0;
  function invalid() {
    throw new TypeError('Invalid CSV at record ' + (rows.length + (header ? 2 : 1)) + '.');
  }
  while (i < text.length) {
    // Skip empty records, never line breaks inside a quoted field.
    if (text[i] === '\r' || text[i] === '\n') {
      i++;
      continue;
    }
    const cells = [];
    for (;;) {
      if (cells.length === 3) invalid();
      const start = i;
      if (text[i] === '"') {
        i++;
        for (;;) {
          const quote = text.indexOf('"', i);
          if (quote === -1) invalid();
          i = quote + 1;
          if (text[i] !== '"') break;
          i++;
        }
        cells.push(text.slice(start + 1, i - 1).replaceAll('""', '"'));
      } else {
        while (i < text.length && !',\r\n'.includes(text[i])) {
          if (text[i] === '"') invalid();
          i++;
        }
        cells.push(text.slice(start, i));
      }
      if (i === text.length || text[i] === '\r' || text[i] === '\n') break;
      if (text[i] !== ',') invalid();
      i++;
    }
    if (!header) {
      const expected = cells.length === 3 ? ['operation', 'key', 'scope'] : ['operation', 'key'];
      if (!expected.every(field => cells.includes(field))) {
        throw new TypeError('Expected CSV header operation,key with optional scope.');
      }
      header = cells;
    } else {
      if (cells.length !== header.length) invalid();
      if (rows.length === MAX_ATTEMPTS) throw new TypeError(LIMIT_ERROR);
      const row = {};
      for (let j = 0; j < header.length; j++) row[header[j]] = cells[j];
      rows.push(row);
    }
  }
  if (!header) throw new TypeError('Missing CSV header.');
  return rows;
}

function parseTrace(text, format = 'json') {
  if (typeof text !== 'string') throw new TypeError('Expected text input.');
  text = text.replace(/^\uFEFF/, '');
  if (format === 'csv') return parseCSV(text);
  // Never expose a JSON.parse diagnostic, which can include input fragments.
  if (format === 'json') {
    let rows;
    try {
      rows = JSON.parse(text);
    } catch {
      throw new TypeError('Cannot read JSON. Run with --help for the input format.');
    }
    if (!Array.isArray(rows)) throw new TypeError(LIMIT_ERROR);
    return rows;
  }
  if (format !== 'jsonl') throw new TypeError('Expected format json, jsonl or csv.');
  const rows = [];
  const lines = text.split(/\r\n?|\n/);
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].trim()) continue;
    if (rows.length === MAX_ATTEMPTS) throw new TypeError(LIMIT_ERROR);
    try {
      rows.push(JSON.parse(lines[i]));
    } catch {
      throw new TypeError('Invalid JSON at line ' + (i + 1) + '.');
    }
  }
  return rows;
}

function analyze(rows, { scoped = false } = {}) {
  // Bound the input so every pair count fits exactly in a JS number.
  if (!Array.isArray(rows) || rows.length < 1 || rows.length > MAX_ATTEMPTS) {
    throw new TypeError(LIMIT_ERROR);
  }
  const fields = scoped ? ['operation', 'key', 'scope'] : ['operation', 'key'];
  const groups = new Map();
  const splits = { pairs: 0, compared: 0, first: null };
  const collisions = { pairs: 0, compared: 0, first: null };
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const at = i + 1;
    if (!scoped && row && Object.hasOwn(row, 'scope')) {
      const error = new TypeError('Found scope at attempt ' + at + '. Use --scoped for grouped input.');
      error.code = 'SCOPE_REQUIRED';
      throw error;
    }
    if (!row || typeof row !== 'object' || Array.isArray(row) ||
        Object.keys(row).length !== fields.length ||
        !fields.every(field => Object.hasOwn(row, field) &&
          typeof row[field] === 'string' && row[field].trim().length > 0)) {
      const expected = scoped ? 'operation, key or scope' : 'operation or key';
      throw new TypeError('Invalid ' + expected + ' at attempt ' + at + '.');
    }
    const { operation, key } = row;
    const scope = scoped ? row.scope : null;
    if (!groups.has(scope)) groups.set(scope, { n: 0, operations: new Map(), keys: new Map() });
    const group = groups.get(scope);
    const { operations, keys } = group;
    if (!operations.has(operation)) {
      operations.set(operation, { n: 0, first: at, firstKey: key, counts: new Map() });
    }
    if (!keys.has(key)) keys.set(key, { n: 0, first: at, firstOp: operation });
    const op = operations.get(operation);
    const k = keys.get(key);
    const identical = op.counts.get(key) ?? 0;

    // Each unordered pair is counted once, at its later endpoint.
    splits.compared += op.n;
    collisions.compared += group.n - op.n;
    splits.pairs += op.n - identical;
    collisions.pairs += k.n - identical;
    // At the first disagreement, the earliest occurrence is a witness.
    if (!splits.first && op.firstKey !== key) splits.first = [op.first, at];
    if (!collisions.first && k.firstOp !== operation) collisions.first = [k.first, at];
    op.counts.set(key, identical + 1);
    op.n++;
    k.n++;
    group.n++;
  }

  let operations = 0;
  let keys = 0;
  let uncoveredScopes = 0;
  for (const group of groups.values()) {
    operations += group.operations.size;
    keys += group.keys.size;
    // Both pair classes exist iff the scope has distinct operations and a repeat.
    if (group.operations.size < 2 || group.operations.size === group.n) uncoveredScopes++;
  }
  const report = { attempts: rows.length, operations, keys, splits, collisions };
  if (scoped) Object.assign(report, { scopes: groups.size, uncoveredScopes });
  return report;
}

function exitCode(report, requireCoverage = false) {
  if (report.splits.pairs || report.collisions.pairs) return 1;
  if (requireCoverage && (report.uncoveredScopes ||
      !report.splits.compared || !report.collisions.compared)) return 3;
  return 0;
}
// END TRACE CORE

function run(args) {
  if (args.length === 1 && args[0] === '--help') {
    console.log(help);
    return 0;
  }
  let file;
  let format;
  let scoped = false;
  let strict = false;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--require-coverage' && !strict) strict = true;
    else if (arg === '--scoped' && !scoped) scoped = true;
    else if (arg === '--format' && !format && ['json', 'jsonl', 'csv'].includes(args[i + 1])) {
      format = args[++i];
    } else if (file === undefined && (arg === '-' || !arg.startsWith('-'))) {
      file = arg;
    } else {
      console.error(help);
      return 2;
    }
  }
  let text;
  try {
    const bytes = readFileSync(file === undefined || file === '-' ? 0 : file);
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    console.error('Cannot read file or stdin as UTF-8.');
    return 2;
  }
  try {
    const report = analyze(parseTrace(text, format), { scoped });
    console.log(JSON.stringify(report, null, 2));
    return exitCode(report, strict);
  } catch (error) {
    console.error(error instanceof TypeError ? error.message : 'Cannot process trace.');
    return 2;
  }
}

module.exports = { analyze, parseTrace, exitCode };
if (require.main === module) process.exitCode = run(process.argv.slice(2));
