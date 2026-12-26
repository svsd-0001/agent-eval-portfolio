// Reproduction for vercel/ai#26829. Run with npm run test:steps
// The scripted model and the tool's journal both live entirely in memory.
import assert from 'node:assert/strict';
import test from 'node:test';
import { generateText, isStepCount, streamText, tool } from 'ai';
import { MockLanguageModelV4 } from 'ai/test';
import { z } from 'zod';

function scriptedModel(trace) {
  // The first response requests both writes. A second response, if requested,
  // contains only text so it cannot cause any additional writes.
  let calls = 0;
  function respond() {
    trace.push('model');
    const first = ++calls === 1;
    return {
      content: first
        ? ['A', 'B'].map(toolCallId => ({
            type: 'tool-call', toolName: 'record', toolCallId, input: '{}',
          }))
        : [{ type: 'text', text: 'done' }],
      finishReason: { unified: first ? 'tool-calls' : 'stop', raw: undefined },
      usage: { inputTokens: { total: 1 }, outputTokens: { total: 1 } },
      warnings: [],
    };
  }

  return new MockLanguageModelV4({
    doGenerate: async () => respond(),
    doStream: async () => {
      const { content, finishReason, usage, warnings } = respond();
      const stream = new ReadableStream({
        start(controller) {
          controller.enqueue({ type: 'stream-start', warnings });
          for (const part of content) {
            if (part.type === 'text') {
              controller.enqueue({ type: 'text-start', id: 't' });
              controller.enqueue({ type: 'text-delta', id: 't', delta: part.text });
              controller.enqueue({ type: 'text-end', id: 't' });
            } else {
              controller.enqueue(part);
            }
          }
          controller.enqueue({ type: 'finish', finishReason, usage });
          controller.close();
        },
      });
      return { stream };
    },
  });
}

async function runCase(api, limit, stopOnError) {
  const trace = [];
  const journal = [];
  const record = tool({
    inputSchema: z.object({}),
    execute: async (_, { toolCallId }) => {
      journal.push(toolCallId);
      trace.push('write ' + toolCallId);
      if (toolCallId === 'A') {
        trace.push('throw A');
        throw new Error('The reply was lost after the write');
      }
      trace.push('return B');
      return 'saved';
    },
  });

  // Keep the two-step ceiling identical in both arms of the experiment.
  const result = await api({
    model: scriptedModel(trace),
    prompt: 'Record both entries.',
    tools: { record },
    maxRetries: 0,
    toolCallConcurrency: limit,
    stopWhen: [
      ({ steps }) => {
        trace.push('check');
        const failed = steps.at(-1).content.some(p => p.type === 'tool-error');
        return stopOnError && failed;
      },
      isStepCount(2),
    ],
  });
  if (api === streamText) await result.consumeStream({ onError: error => { throw error; } });
  const steps = await result.steps;

  const expectedSteps = stopOnError ? 1 : 2;
  assert.equal(steps.length, expectedSteps);
  assert.equal(trace.filter(event => event === 'model').length, expectedSteps);
  assert.deepEqual([...journal].sort(), ['A', 'B']);
  const outcomes = steps[0].content
    .filter(p => p.type === 'tool-error' || p.type === 'tool-result')
    .map(p => [p.toolCallId, p.type])
    .sort(([a], [b]) => a.localeCompare(b));
  assert.deepEqual(outcomes, [['A', 'tool-error'], ['B', 'tool-result']]);

  // Both tools finish before the first stop check. Default concurrency leaves
  // their relative order unspecified. A limit of one lets us assert it exactly.
  const firstCheck = trace.indexOf('check');
  assert.ok(firstCheck >= 0);
  const beforeCheck = trace.slice(0, firstCheck);
  const events = ['model', 'write A', 'throw A', 'write B', 'return B'];
  if (limit === 1) {
    assert.deepEqual(beforeCheck, events);
  } else {
    assert.deepEqual(beforeCheck.sort(), events.sort());
  }
  if (!stopOnError) assert.ok(trace.lastIndexOf('model') > firstCheck);
}

for (const [name, api] of Object.entries({ generateText, streamText })) {
  for (const limit of [undefined, 1]) {
    for (const stopOnError of [false, true]) {
      const condition = stopOnError ? 'stop on tool-error' : 'allow next step';
      test(`${name} / concurrency ${limit ?? 'default'} / ${condition}`, () =>
        runCase(api, limit, stopOnError),
      );
    }
  }
}
