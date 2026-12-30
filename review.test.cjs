'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');

const read = file => readFileSync(join(__dirname, file), 'utf8');
const reference = JSON.parse(read('cases/review-results.json'));
const plain = value => JSON.parse(JSON.stringify(value));

function embedded(path, name, exports) {
  const page = read(path);
  const blocks = page.match(new RegExp('// BEGIN ' + name + '[\\s\\S]*?// END ' + name, 'g'));
  assert.equal(blocks?.length, 1, name);
  return vm.runInNewContext(blocks[0] + '\n({' + exports + '})');
}

const { fixture, scores, choose, evaluate, csv } = embedded(
  'docs/review.html', 'REVIEW MODEL', 'fixture, scores, choose, evaluate, csv');
const policies = ['random', 'error', 'cost', 'error_cost', 'gain'];
const budgets = [50, 100, 200];

test('the browser uses the paired holdout and independent calibration scores', () => {
  for (const column of ['queue','auto','reviewed']) assert.equal(fixture[column].length, 1000);
  assert.match(fixture.queue, /^[ABC]+$/);
  for (const column of ['auto','reviewed']) assert.match(fixture[column], /^[01]+$/);
  assert.deepEqual(plain(evaluate(new Set(), false)), reference.baseline);
  const rank = scores(false);
  for (const [q, num, wrong, fixed, added] of [['A',100,40,16,8], ['B',100,20,15,1], ['C',800,40,16,4]]) {
    const ids = [];
    for (let i=0;i<1000;i++) if (fixture.queue[i] === q) ids.push(i);
    const count = (a,b) => ids.filter(i => fixture.auto[i] === a && fixture.reviewed[i] === b).length;
    assert.deepEqual([ids.length, count('1','1') + count('1','0'), count('1','0'), count('0','1')],
      [num, wrong, fixed, added]);
    for (const policy of policies) {
      const [n, d=1] = reference.calibration[q][policy].split('/').map(Number);
      assert.equal(rank[q][policy], n/d);
    }
  }
});

test('all 15 policy and budget pairs match the Python results exactly', () => {
  for (const n of budgets) {
    for (const key of policies) {
      const chosen = choose(key,n,false);
      assert.equal(chosen.size, n);
      assert.deepEqual(plain(evaluate(chosen,false)), reference.holdout[n][key], key + ' ' + n);
    }
  }
});

test('no holdout labels enter the ranking', () => {
  const auto = fixture.auto, reviewed = fixture.reviewed;
  const before = policies.map(key => [...choose(key, 100, false)]);
  try {
    fixture.auto = null;
    fixture.reviewed = null;
    assert.deepEqual(policies.map(key => [...choose(key,100,false)]), before);
  } finally {
    Object.assign(fixture, {auto, reviewed});
  }
});

test('perfect review selects the same tickets by risk and gain', () => {
  for (const n of [0, 1, ...budgets, 1000]) {
    const chosen = choose('gain',n,true);
    assert.deepEqual([...chosen], [...choose('error_cost',n,false)]);
    const result = evaluate(chosen,true);
    assert.equal(result.introduced,0);
    assert.equal(result.caught, result.fixed);
  }
  assert.equal(evaluate(choose('gain',100,true), true).remaining_errors, 60);
  for (const n of [-1,3.5,NaN,1001]) assert.throws(() => choose('gain',n,false), /budget/);
  assert.throws(() => choose('other',10,false), /policy/);
});

test('CSV reconstructs both panels in all 24 selectable scenarios', () => {
  for (const key of policies.slice(0,4)) for (const n of budgets) for (const perfect of [false,true]) {
    const [header,...lines] = csv(key,n,perfect).trimEnd().split('\r\n');
    assert.equal(header.split(',').length,9);
    assert.equal(lines.length,1000);
    const selections = [new Set(),new Set()];
    const losses = [0,0];
    lines.forEach((line,i) => {
      const [id,q,cost,baseline,reviewed,flag,mode,a,b] = line.split(',');
      assert.equal(Number(id),i+1);
      assert.equal(mode,key);
      assert.equal(Number(flag),Number(perfect));
      assert.equal(q,fixture.queue[i]);
      assert.equal(Number(cost),q === 'C' ? 2 : 1);
      assert.equal(baseline,fixture.auto[i]);
      assert.equal(reviewed,perfect ? '0' : fixture.reviewed[i]);
      for (const [j, value] of [a,b].entries()) {
        assert.match(value, /^[01]$/);
        if (value === '1') selections[j].add(i);
        losses[j] += Number(cost)*Number(value === '1' ? reviewed : baseline);
      }
    });
    for (const [j,policy] of [key,'gain'].entries()) {
      assert.equal(selections[j].size,n);
      assert.deepEqual(selections[j], new Set(choose(policy,n,perfect)));
      assert.equal(losses[j],evaluate(selections[j],perfect).loss);
    }
  }
});

test('the history chart uses all 36 measurements, including a one-turn change', () => {
  const { session } = embedded('docs/work.html','SESSION DATA','session');
  assert.deepEqual(plain(session), JSON.parse(read('cases/session-results.json')));
  for (const [id, series] of Object.entries(session)) {
    assert.equal(series.saved.length, 6);
    assert.equal(series.received.length, 6);
    for (let i=0; i<6; i++) {
      const normal = (i+1)*2;
      const expected = id === 'original' ? normal :
        id === 'once' ? normal + (i >= 1 ? 2 : 0) : (i+1)*(i+2);
      assert.equal(series.saved[i],expected);
      assert.equal(series.received[i],i === 0 ? 1 : series.saved[i-1]+1);
    }
  }
});

test('the same six turns on the merged fix preserve the original history in every mode', () => {
  const { session, fixedSession, seriesFor } = embedded(
    'docs/work.html', 'SESSION DATA', 'session, fixedSession, seriesFor');
  assert.deepEqual(plain(fixedSession), JSON.parse(read('cases/session-fixed.json')));
  for (const series of Object.values(fixedSession)) assert.deepEqual(series, session.original);
  for (const metric of ['saved', 'received']) for (const once of [false, true]) {
    const baseline = session.original[metric];
    const affected = session[once ? 'once' : 'roleFirst'][metric];
    assert.deepEqual(plain(seriesFor(false,once,metric)),plain([baseline,affected]));
    assert.deepEqual(plain(seriesFor(true,once,metric)),plain([baseline,baseline]));
  }
});

test('the six-turn heading follows the active history mode in both languages', () => {
  const { savedHeadline } = embedded('docs/work.html','SESSION DATA','savedHeadline');
  for (const [fixed, once, n, russian] of [
    [false, false, 42, '42 сообщения'], [false, true, 14, '14 сообщений'],
    [true, false, 12, '12 сообщений'], [true, true, 12, '12 сообщений']
  ]) {
    assert.equal(savedHeadline(fixed,once,false), n + ' messages');
    assert.equal(savedHeadline(fixed,once,true), russian);
  }
});

test('both pages are self-contained and each control has a unique ID', () => {
  for (const file of ['docs/review.html','docs/work.html']) {
    const html = read(file);
    const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(match => match[1]);
    assert.equal(ids.length, new Set(ids).size);
    assert.doesNotMatch(html,/<script\b[^>]*\bsrc\s*=|<link\b[^>]*\brel=["']stylesheet/i);
    const parts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
    assert.equal(parts.length,1);
    new vm.Script(parts[0][1], {filename:file});
    for (const match of html.matchAll(/byId\('([a-zA-Z-]+)'\)/g)) assert.ok(ids.includes(match[1]),match[1]);
  }
});
