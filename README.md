# Which retries belong together?

**Five attempts agree. The sixth changes the answer.** A and B are two approved operations. When A returns after B, a handler that keeps only the last key assigns a third key to A.

[![Six attempts for A, A, A, A, B and A. The latest-only policy produces 111123. A key per approval produces 111121.](late-retry.svg?v=f0442e)](late-retry.json)

[Check a trace](trace-keys.cjs) · [Example input](late-retry.json) · [Stripe experiment](#stripe-request-keys) · [Vercel experiment](#vercel-ai-sdk) · [CI runs](https://github.com/svsd-0001/agent-eval-portfolio/actions/workflows/reproduce.yml)

## Check a trace without installing packages

Use Node 24. The CLI works as a single file. Run it from the repository root.

```sh
git clone https://github.com/svsd-0001/agent-eval-portfolio.git
cd agent-eval-portfolio
node trace-keys.cjs late-retry.json
```

The example deliberately exits **1**. Attempts **1 and 6** disagree first. Attempt 6 differs from all four earlier attempts for A, giving four split pairs out of ten same-operation pairs. All five cross-operation pairs have distinct keys.

To try a consistent trace, pipe in three attempts. The command exits **0**.

```sh
echo '[{"operation":"A","key":"k1"},{"operation":"B","key":"k2"},{"operation":"A","key":"k1"}]' | node trace-keys.cjs --require-coverage
```

Use one scope and one key retention window per file. Supply operation identity independently of the observed keys. Replace identifiers with stable local aliases. Only two nonblank string fields are accepted per row. Labels compare exactly, including case and whitespace. The report contains counts and one-based attempt numbers.

| Field | What it counts |
| --- | --- |
| `splits` | Same operation, different keys |
| `collisions` | Different operations, same key |
| `compared` | Pairs eligible for that check |
| `first` | Earliest mismatch by second attempt, then first attempt |

A zero denominator means the trace never exercised that check. Exit **2** indicates invalid input. With `--require-coverage`, exit **3** indicates a consistent trace missing either kind of pair. A mismatch takes priority. These counts describe request identity only. They cannot establish whether a payment settled.

### How the counter is checked

For each new attempt, subtract the number of earlier attempts matching both labels from the number of earlier occurrences of its operation. That gives the new splits. The same subtraction from the key count gives the new collisions.

The CLI parses the full JSON array, then processes up to one million attempts in one pass using maps. Memory grows with the input. [The independent test](trace-keys.test.cjs) enumerates all **44,168** combinations of operation and key equality patterns for lengths 1 through 6, counting each pair directly. This checks both counts, both denominators and the first mismatches. Renaming labels does not create another pattern.

```sh
node --test trace-keys.test.cjs
```

## Run the SDK experiments

Node 24.24.0 · 6 checker tests, 8 Vercel cases and 10 Stripe cases. Installation uses the npm registry or a populated cache. The tests use a scripted model, an in-memory HTTP client and temporary SQLite files. No credentials are needed.

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm test
```

## Vercel AI SDK

A scripted model asks for A and B in one response. A writes, then throws. Even with one tool running at a time, B still writes before the first stop check.

`npm run test:steps` runs eight cases on `ai@7.1.20` with `zod@4.6.7`. Both `generateText` and `streamText` run with default concurrency and with `toolCallConcurrency: 1`. The table shows the result for each of those four combinations.

| Stop on `tool-error` | Model calls | Writes before first check |
| --- | ---: | ---: |
| Off | 2 | 2 |
| On | 1 | 2 |

The second model response contains only text. At concurrency 1, the test also checks the order. A throws after writing, B completes, then `stopWhen` runs. With default concurrency the test allows either execution order.

[Runnable test](step-boundary.test.mjs) · [Issue #26220](https://github.com/vercel/ai/issues/26220#issuecomment-8095035123) · [Documentation PR #26829](https://github.com/vercel/ai/pull/26829)

## Stripe request keys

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

Both endpoints produced the traces above. The test compares the CLI with a direct pair scan of the outbound headers. Each GitHub Actions run includes a summary table. The fixture supplies the approval mapping and checks outgoing headers. Settlement, key expiry and concurrent delivery are outside its scope.

[Runnable test](request-identity.test.cjs) · [Delivery process](stripe-delivery.cjs) · [Stripe #612](https://github.com/stripe/ai/issues/612#issuecomment-8104155651)

---

The following notes link to separate experiments.

## OpenAI Agents SDK

A complete JSON-RPC error with code `-32000` or `-32001` triggered an early retry. Four MCP versions were compared.

Median time between tool requests over five runs on MCP 2.4.0 with a 250 ms delay configured.

| Error | Before | With PR #6842 |
| --- | ---: | ---: |
| `-32000` | 1.9 ms | 253.9 ms |
| `-32001` | 2.3 ms | 255.4 ms |

[Report #6840](https://github.com/openai/openai-agents-python/issues/6840) · [Version comparison](https://github.com/openai/openai-agents-python/issues/6840#issuecomment-7893642724) · [Maintainer’s fix](https://github.com/openai/openai-agents-python/pull/6842) · [Measurements and regression test](https://github.com/openai/openai-agents-python/pull/6842#issuecomment-7894726446)

[Reproduce the release comparison](https://github.com/svsd-0001/onesend-retry-after) · Separate measurements on versions 0.28.0, 0.29.0 and 0.30.0 with a control error.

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
