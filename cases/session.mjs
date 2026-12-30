// openai/openai-agents-js#3212. Scripted model, no network. See cases/README.md.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const flags = process.argv.slice(2);
assert.ok(flags.every(x => ['--core', '--fixed', '--cjs'].includes(x)));
const fixed = flags.includes('--fixed');
const core = flags.includes('--core');
const sdk = core ? '@openai/agents-core' : '@openai/agents';
const require = createRequire(import.meta.url);
const load = name => core || flags.includes('--cjs') ? require(name) : import(name);
const { Agent, MemorySession, run, setTracingDisabled } = await load(sdk);
const { ScriptedModel, assistantMessage } = await load(sdk + '/testing');

setTracingDisabled(true);

async function measure(stream, mode) {
  const session = new MemorySession();
  const replies = Array.from({ length: 6 }, (_, i) =>
    [assistantMessage('A' + (i + 1), { id: 'msg_' + (i + 1) })]);
  const model = new ScriptedModel(replies);
  const agent = new Agent({ name: 'local', model });
  const saved = [], received = [];
  for (let turn = 1; turn <= 6; turn++) {
    function copyHistory(history, fresh) {
      const copy = mode === 'original'
        ? history.map(item => ({ ...item }))
        : history.map(({ role, ...rest }) => ({ role, ...rest }));
      assert.deepEqual(copy, history);
      return [...copy, ...fresh];
    }
    const options = { session, stream };
    if (mode !== 'once' || turn === 2) options.sessionInputCallback = copyHistory;
    const result = await run(agent, 'Q' + turn, options);
    if (stream) await result.completed;
    saved.push((await session.getItems()).length);
    received.push(model.calls[turn - 1].request.input.length);
    if (turn === 3 && mode === 'once') {
      const text = item => typeof item.content === 'string' ? item.content : item.content[0].text;
      assert.deepEqual(model.calls[1].request.input.map(text), ['Q1', 'A1', 'Q2']);
      assert.deepEqual(model.calls[2].request.input.map(text), fixed
        ? ['Q1', 'A1', 'Q2', 'A2', 'Q3']
        : ['Q1', 'A1', 'Q1', 'A1', 'Q2', 'A2', 'Q3']);
    }
  }
  return { saved, received };
}

const measured = {};
for (const mode of ['original', 'roleFirst', 'once']) {
  const plain = await measure(false, mode);
  const streamed = await measure(true, mode);
  assert.deepEqual(streamed, plain, mode);
  measured[mode] = plain;
}

// Default mode reproduces the failure. --fixed requires the exact clean history.
assert.deepEqual(measured.original, { saved: [2, 4, 6, 8, 10, 12], received: [1, 3, 5, 7, 9, 11] });
assert.deepEqual(measured.roleFirst, fixed ? measured.original : { saved: [2, 6, 12, 20, 30, 42], received: [1, 3, 7, 13, 21, 31] });
assert.deepEqual(measured.once, fixed ? measured.original : { saved: [2, 6, 8, 10, 12, 14], received: [1, 3, 7, 9, 11, 13] });
console.log(JSON.stringify(measured, null, 2));
