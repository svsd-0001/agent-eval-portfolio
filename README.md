# SDK tests · SV#SD

[**Selected work**](https://svsd-0001.github.io/agent-eval-portfolio/work.html) · [Русский](https://svsd-0001.github.io/agent-eval-portfolio/work.html?lang=ru) · [Run the cases](cases/) · [CI](https://github.com/svsd-0001/agent-eval-portfolio/actions/workflows/reproduce.yml)

| Case | What changed | Reproduce |
| --- | --- | --- |
| [Session history](https://svsd-0001.github.io/agent-eval-portfolio/work.html) | I changed the key order. The session saved 42 messages. After the fix, 12. | [Retest](cases/README.md#retest-the-fix) · [Merged fix](https://github.com/openai/openai-agents-js/pull/3216) |
| [Review Budget](https://svsd-0001.github.io/agent-eval-portfolio/review.html) | Same 100 reviews. Count new mistakes and the better queue changes. | [Python](cases/review.py) · [Results](cases/review-results.json) |
| [Response parsing](https://github.com/openai/openai-python/issues/4585#issuecomment-8202746077) | Both fields arrive. Only one survives parsing. | [Mock HTTP and SSE](cases/schema.py) |
| [Upload validation](https://github.com/openai/openai-python/issues/4575#issuecomment-8219412824) | A required field accepts null. Omit it and the proposed change behaves differently on Pydantic 1 and 2. | [Compare both versions](cases/uploads.py) |

## Trace Keys

**One approval, two keys. Two approvals, one key.** Check both cases in a local CSV, JSONL or JSON file. Save the first conflict as a two-row example with fresh labels.

[**Try the live demo**](https://svsd-0001.github.io/agent-eval-portfolio/) · [Download the offline kit](https://github.com/svsd-0001/agent-eval-portfolio/releases/download/trace-keys-v0.1.0/trace-keys-0.1.0.zip) · [Русский](TRACE-RU.md) · [CLI](#check-a-trace-without-installing-packages) · [SDK tests](#run-the-sdk-experiments) · [CI](https://github.com/svsd-0001/agent-eval-portfolio/actions/workflows/reproduce.yml)

## Two workers, one order

[**Open Race Lab**](https://svsd-0001.github.io/agent-eval-portfolio/race.html) · [SQLite runner](race.cjs) · [Tests](race.test.cjs)

Two workers get the same order. The database keeps one row. Can the printer still produce two shipping labels?

[![Race Lab. Both workers read before either writes. The database keeps K1, but the printer receives K1 and K2 and prints twice.](race.png)](https://svsd-0001.github.io/agent-eval-portfolio/race.html#ABABAB-local-dedupe-6)

Try [ABBAAB](https://svsd-0001.github.io/agent-eval-portfolio/race.html#ABBAAB-local-dedupe-4). Each letter advances that worker one step. A and B both find no row. B inserts K2. A loses its insert, **then sends first**. If A sends its own K1, a printer that remembers keys sees two jobs. [Use the stored key](https://svsd-0001.github.io/agent-eval-portfolio/race.html#ABBAAB-stored-dedupe-6) and it sees a repeat. [Print every request](https://svsd-0001.github.io/agent-eval-portfolio/race.html#ABBAAB-stored-all-6) and the duplicate comes back, even though the two exported keys still agree.

| Key sent | Printer rule | Runs with different keys | Runs with two labels |
| --- | --- | ---: | ---: |
| Local | Once per key | 12/20 | 12/20 |
| Stored | Once per key | 0/20 | 0/20 |
| Local | Every request | 12/20 | 20/20 |
| Stored | Every request | 0/20 | 20/20 |

**Why 12?** Each worker looks up the order, tries to insert its key, then sends one request. Picking three of six slots for A gives 20 possible schedules. Both reads miss exactly when the first two letters differ. There are two such starts, AB and BA, each with six completions. All runs finish with one row and two requests. These counts describe the model only. Real workloads can favor particular schedules.

Run from the repository root with Node 24. No package install is needed for this experiment.

```sh
node race.cjs
node race.cjs ABBAAB stored dedupe
node --test race.test.cjs
```

Add `--json` to either runner command to get all 80 runs or the selected run, including printer outcomes. The browser’s **Save requests** exports only the requests sent so far for [Trace Keys](#check-a-trace-without-installing-packages). The last two stored-key examples have identical request traces and different print counts. A request log alone cannot prove how many labels printed.

<details>
<summary>What the test covers</summary>

The CLI uses two SQLite connections to a fresh temporary file. Each statement commits separately. A miss gives A the candidate K1 and B the candidate K2. A hit reuses the saved key. A unique order ID and `ON CONFLICT DO NOTHING` keep the first insert. The stored policy reads the committed key after the insert attempt. The local policy sends whatever the worker had after its initial lookup.

A deterministic scheduler chooses the next worker at each step. The printer is an in-memory receiver with one deduplication window. There is one immutable operation, with no crashes, timeouts, later updates or real print jobs. The browser uses a separate JavaScript model. Tests compare all 480 step records against SQLite and predictions based on the positions of the letters.

</details>

## What changes on attempt six?

Two policies agree on the first five requests. At the sixth, approval A returns after B. A handler that remembers only the most recent approval gives A a fresh key. Storing a key for each approval keeps the original.

[![Trace Keys Replay. The last approval policy changes A from K1 to K3 and produces four conflicting pairs. A key per approval produces zero.](replay.png)](https://svsd-0001.github.io/agent-eval-portfolio/)

1. [Start at attempt five](https://svsd-0001.github.io/agent-eval-portfolio/#ARDABA-latest-5). Both policies have zero conflicting pairs.
2. Advance one step. **Last approval only** now has four conflicts because A already appeared four times.
3. [Switch to Key per approval](https://svsd-0001.github.io/agent-eval-portfolio/#ARDABA-stored-6). The same six requests have zero conflicts.

Build your own sequence of up to twelve attempts. **Copy replay link** preserves the sequence, policy and current step. **Save trace as JSON** exports only the visible attempts so you can run them through the CLI.

The [demo](docs/index.html) uses synthetic inputs only. Its default sequence matches the [offline Stripe SDK tests](#stripe-request-keys). Other sequences are simulations. To check your own data, use the local viewer or CLI below.

## Try it in a browser

Open `trace-keys.html` from the extracted kit. You can also [view the standalone file](trace-keys.html) on GitHub and click **Download raw file**. The viewer has six built-in examples, English and Russian controls, and a 2 MiB input limit. It runs locally without a server.

<details>
<summary>Preview the offline viewer</summary>

[![The offline viewer highlights attempts 1 and 6. Four of ten same-operation pairs have different keys.](trace-keys.png)](trace-keys.html)

</details>

1. Start with **Late retry**. Operation A appears four times with key k1. After B runs, A returns with key k3. The first disagreement is between attempts **1 and 6**.
2. Change the final `A,k3` to `A,k1` and click **Check trace**. All four conflicts disappear.
3. Pick **Both errors**. Select either finding, then **Save two-row case**. Run `node trace-keys.cjs trace-case.json` to reproduce that finding. Add `--scoped` for a case saved from a grouped trace. **Save report** exports counts and attempt numbers only.

## Check a trace without installing packages

The CLI is a single file. Use Node 24 in the extracted kit or clone the full repository.

```sh
git clone https://github.com/svsd-0001/agent-eval-portfolio.git
cd agent-eval-portfolio
node trace-keys.cjs late-retry.json
```

[This example](late-retry.json) deliberately exits **1**. Attempt 6 differs from all four earlier attempts for A, giving four split pairs out of ten same-operation pairs. All five cross-operation pairs have distinct keys.

### Use in CI

Use **stable aliases only**. Never include credentials, full request logs or customer data. Identify the operation from independent evidence, such as a test approval ID. Deriving it from the observed key would make the check circular.

```sh
node trace-keys.cjs --format csv --scoped --require-coverage separate-scopes.csv
```

The [sample CSV](separate-scopes.csv) exits **0**. East and west use independent key namespaces. Each has a retry and a distinct operation. Change the last row from `west,A,k2` to `west,A,k1` to trigger both rules in west. The first conflicting pairs are **2 and 6** for a changed key and **4 and 6** for a shared key.

| Exit | Meaning |
| --- | --- |
| `0` | All compared pairs agree. With coverage required, both kinds of pair occurred in every scope. |
| `1` | At least one conflict. This takes priority over missing coverage. |
| `2` | Invalid arguments, unreadable input or invalid data. No report is emitted. |
| `3` | With `--require-coverage`, at least one scope lacks a retry or a second operation. No conflict was found. |

The browser requires coverage by default. In CI, pass `--require-coverage` explicitly. The report goes to standard output. The CLI accepts a filename, `-` or a pipe.

```sh
printf '%s\n' '{"operation":"A","key":"k1"}' '{"operation":"B","key":"k2"}' '{"operation":"A","key":"k1"}' | node trace-keys.cjs --format jsonl --require-coverage
```

### Input and interpretation

- Use UTF-8. Choose a JSON array (CLI default), one JSON object per nonblank line (`--format jsonl`), or CSV with a header (`--format csv`). CSV supports quoted commas, line breaks and doubled quotes. Open the file directly to preserve embedded CRLF exactly.
- Each attempt needs exactly two nonblank strings, `operation` and `key`. Case and whitespace matter. Use unique JSON field names. The JSON parser keeps the last value of a repeated name.
- Use one key namespace and retention window per trace. To combine several, pass `--scoped` and include `scope` on every attempt. Each group is checked separately. Operations and keys are counted within each scope, then summed.
- Keep attempts in order. Numbers start at 1 across the whole file, excluding the CSV header and skipped blank records. A zero denominator means that rule was never exercised.

| Field | What it counts |
| --- | --- |
| `splits` | Same operation, different keys |
| `collisions` | Different operations, same key |
| `compared` | Pairs eligible for that check |
| `first` | Earliest mismatch by second attempt, then first attempt |
| `uncoveredScopes` | Groups missing either kind of pair, in scoped mode |

The tool checks request identity under the supplied grouping. It cannot determine whether a charge settled, a remote service honored the key or a retry was safe.

### How the counter is checked

For each new attempt, subtract the number of earlier attempts matching both labels from the number of earlier occurrences of its operation. That gives the new splits. The same subtraction from the key count gives the new collisions.

The CLI reads the entire file into memory, then counts up to one million attempts in one pass using maps. Memory grows with the input. The tests compare the results with a direct scan of every eligible pair, including both denominators and first mismatches.

- [44,168 equality patterns](trace-keys.test.cjs) for operations and keys through six attempts.
- [144,117 equality patterns](trace-formats.test.cjs) for scopes, operations and keys through five attempts.
- [Replay tests](replay.test.cjs) match the default example to the SDK fixture and compare 5,461 synthetic sequences through seven attempts across five policies with the CLI counter.
- [Viewer tests](trace-viewer.test.cjs) check all six examples, replay both types of export and require matching `TRACE CORE` blocks in the CLI and HTML. Keep those two blocks identical when editing the counter.

```sh
npm run test:trace
```

## Run the SDK experiments

Node 24.24.0 · 15 checker tests, 3 replay tests, 8 Vercel cases and 10 Stripe cases. Installation uses the npm registry or a populated cache. The tests use a scripted model, an in-memory HTTP client and temporary SQLite files. No credentials are needed.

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

[![Compare the latest key with a stored key per approval across six attempts.](late-retry.svg?v=f0442e)](late-retry.json)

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

[Reproduce the release comparison](https://github.com/svsd-0001/mcp-retry-timing) · Separate measurements on versions 0.28.0, 0.29.0 and 0.30.0 with a control error.

<a id="onesend"></a>

## Checkout replay

[OneSend](https://github.com/svsd-0001/checkout-replay) compares a blind retry with a late replay after a worker crash. The public checker verifies exported records for [4,140 approval patterns under one crash schedule](https://github.com/svsd-0001/checkout-replay/blob/main/evidence/README.md#scope-of-the-counts).

### Lost reply

A Python prototype recorded an operation ID in SQLite before sending a message. The mock mailbox accepted the message, but the reply was lost. A failed lookup, a stale empty result and a mismatched receipt left the outcome unknown. A matching receipt confirmed that the mailbox had accepted the message once. No second send occurred.

[Prototype and source](https://github.com/openai/openai-agents-python/issues/6735#issuecomment-7872433715) · [Payment test cases](https://github.com/openai/openai-agents-python/issues/6735#issuecomment-7873756198) · [Design draft](https://github.com/pushkardg/tracegap/blob/main/proposals/openai-agents-crash-safe-tool-actions.md#L42)

### Checkout retries

On `openai-agents@0.28.0` with one SDK retry enabled, the mock store received two requests before the first error callback. The retry arrived early for both the 3 s and 10 s delays. Both requests used the same idempotency key and returned errors.

[Test and results](https://github.com/svsd-0001/mcp-retry-timing) · [ACP #344](https://github.com/agentic-commerce-protocol/agentic-commerce-protocol/issues/344#issuecomment-7891762574) · [ACP #345](https://github.com/agentic-commerce-protocol/agentic-commerce-protocol/pull/345#issuecomment-7891800758)

## OpenAI Cookbook

Two issues were reproduced locally. Keyword extraction used row labels as matrix positions after filtering. Trace preparation mishandled mixed timestamp formats and missing times.

Ten offline tests passed on a local patch. Coverage included reordered and duplicate labels, empty keyword results, mixed timestamps, missing times and tied events. The full notebook was not run.

[Test report](https://github.com/openai/openai-cookbook/issues/3332#issuecomment-7874517085) · [Separate PR #3333, closed without merge](https://github.com/openai/openai-cookbook/pull/3333)

---

Independent tests prepared with AI assistance.
