# Agent reliability · Test notes

**Two tool calls. One error. How many writes?**  
A scripted model asks for A and B in one response. A writes, then throws. Even with one tool running at a time, B still writes before the first stop check.

## Run locally

Node 24.24.0 · 18 tests · No credentials. Installation uses the npm registry or a populated cache. The tests use a scripted model, an in-memory HTTP client and temporary SQLite files.

```sh
git clone https://github.com/svsd-0001/agent-eval-portfolio.git
cd agent-eval-portfolio
npm ci --ignore-scripts --no-audit --no-fund
npm test
```

## Vercel AI SDK · When does the loop stop?

`npm run test:steps` runs eight cases on `ai@7.1.20` with `zod@4.6.7`. Both `generateText` and `streamText` run with default concurrency and with `toolCallConcurrency: 1`. The table shows the result for each of those four combinations.

| Stop on `tool-error` | Model calls | Writes before first check |
| --- | ---: | ---: |
| Off | 2 | 2 |
| On | 1 | 2 |

The second model response contains only text. At concurrency 1, the test also checks the order. A throws after writing, B completes, then `stopWhen` runs. With default concurrency the test allows either execution order.

[Runnable test](step-boundary.test.mjs) · [Issue #26220](https://github.com/vercel/ai/issues/26220#issuecomment-8095035123) · [Documentation PR #26829](https://github.com/vercel/ai/pull/26829)

## Stripe · Which key survives a late retry?

`npm run test:keys` runs five policies on both transfers and refunds with `stripe@23.4.0`. Each delivery starts a fresh Node process. The first request gets a synthetic connection reset, which triggers one SDK retry in this fixture.

The six attempts are A, its SDK retry, the same event again, a new event for A, a separate approval B, and a late event for A. The request body stays identical within each endpoint. Each digit names a distinct outgoing key within that row.

| Key source | Six attempts | Splits | Collisions |
| --- | :---: | ---: | ---: |
| SDK default | `112345` | 9 | 0 |
| Event ID | `111234` | 7 | 0 |
| Order ID | `111111` | 0 | 5 |
| Latest operation only | `111123` | 4 | 0 |
| Stored per operation | `111121` | 0 | 0 |

Each row compares all 15 pairs of attempts. A **split** gives different keys to the same approval. A **collision** gives the same key to different approvals. The last two policies agree for five attempts. Only the final A distinguishes them.

Both endpoints produced the traces above. The fixture supplies the approval mapping and checks outgoing headers. Settlement, key expiry and concurrent delivery are outside its scope.

[Runnable test](request-identity.test.cjs) · [Delivery process](stripe-delivery.cjs) · [Stripe #612](https://github.com/stripe/ai/issues/612#issuecomment-8104155651)

---

The following notes link to separate experiments. The 18 tests above cover the Vercel and Stripe examples.

## OpenAI Agents SDK

A complete JSON-RPC error with code `-32000` or `-32001` triggered an early retry. Four MCP versions were compared.

Median time between tool requests over five runs on MCP 2.4.0 with a 250 ms delay configured.

| Error | Before | With PR #6842 |
| --- | ---: | ---: |
| `-32000` | 1.9 ms | 253.9 ms |
| `-32001` | 2.3 ms | 255.4 ms |

[Report #6840](https://github.com/openai/openai-agents-python/issues/6840) · [Version comparison](https://github.com/openai/openai-agents-python/issues/6840#issuecomment-7893642724) · [Maintainer’s fix](https://github.com/openai/openai-agents-python/pull/6842) · [Measurements and regression test](https://github.com/openai/openai-agents-python/pull/6842#issuecomment-7894726446)

## OneSend

[OneSend](https://github.com/svsd-0001/OneSend) compares a blind retry with a late replay after a worker crash. The public checker verifies exported records for [4,140 approval patterns under one crash schedule](https://github.com/svsd-0001/OneSend/blob/main/evidence/README.md#scope-of-the-counts).

### Lost reply

A Python prototype recorded an operation ID in SQLite before sending a message. The mock mailbox accepted the message, but the reply was lost. A failed lookup, a stale empty result and a mismatched receipt left the outcome unknown. A matching receipt confirmed that the mailbox had accepted the message once. No second send occurred.

[Prototype and source](https://github.com/openai/openai-agents-python/issues/6735#issuecomment-7872433715) · [Payment test cases](https://github.com/openai/openai-agents-python/issues/6735#issuecomment-7873756198) · [Design draft](https://github.com/pushkardg/tracegap/blob/main/proposals/openai-agents-crash-safe-tool-actions.md#L42)

### Checkout retries

On `openai-agents@0.28.0` with one SDK retry enabled, the mock store received two requests before the first error callback. The retry arrived early for both the 3 s and 10 s delays. Both requests used the same idempotency key and returned errors.

[Test and results](https://github.com/svsd-0001/onesend-retry-after) · [ACP #344](https://github.com/agentic-commerce-protocol/agentic-commerce-protocol/issues/344#issuecomment-7891762574) · [ACP #345](https://github.com/agentic-commerce-protocol/agentic-commerce-protocol/pull/345#issuecomment-7891800758)

## OpenAI Cookbook

Two issues were reproduced locally. Keyword extraction used row labels as matrix positions after filtering. Trace preparation mishandled mixed timestamp formats and missing times.

Ten offline tests passed on a local patch. Coverage included reordered and duplicate labels, empty keyword results, mixed timestamps, missing times and tied events. The full notebook was not run.

[Test report](https://github.com/openai/openai-cookbook/issues/3332#issuecomment-7874517085) · [Separate PR #3333, closed without merge](https://github.com/openai/openai-cookbook/pull/3333)

---

Independent tests prepared with AI assistance.
