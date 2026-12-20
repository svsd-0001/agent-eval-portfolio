# Test notes

## OpenAI Agents SDK

A complete JSON-RPC error with code `-32000` or `-32001` triggered an early retry. Four MCP versions were compared.

Median time between tool requests over five runs on MCP 2.4.0 with a 250 ms delay configured.

| Error | Before | With PR #6842 |
| --- | ---: | ---: |
| `-32000` | 1.9 ms | 253.9 ms |
| `-32001` | 2.3 ms | 255.4 ms |

[Report #6840](https://github.com/openai/openai-agents-python/issues/6840) · [Version comparison](https://github.com/openai/openai-agents-python/issues/6840#issuecomment-7893642724) · [Maintainer’s fix](https://github.com/openai/openai-agents-python/pull/6842) · [Measurements and regression test](https://github.com/openai/openai-agents-python/pull/6842#issuecomment-7894726446)

## OneSend

### Lost reply

A Python prototype recorded an operation ID in SQLite before sending a message. The mock mailbox accepted the message, but the reply was lost. A failed lookup, a stale empty result and a mismatched receipt left the outcome unknown. A matching receipt confirmed that the mailbox had accepted the message once. No second send occurred.

[Prototype and source](https://github.com/openai/openai-agents-python/issues/6735#issuecomment-7872433715) · [Payment test cases](https://github.com/openai/openai-agents-python/issues/6735#issuecomment-7873756198) · [Design draft](https://github.com/pushkardg/tracegap/blob/main/proposals/openai-agents-crash-safe-tool-actions.md#L42)

### Checkout retries

With one SDK retry enabled, the mock store received two requests before the first error callback. The retry arrived early for both the 3 s and 10 s delays. Both requests used the same idempotency key and returned errors.

[Test and results](https://github.com/rikkoradcliff/onesend-retry-after) · [ACP #344](https://github.com/agentic-commerce-protocol/agentic-commerce-protocol/issues/344#issuecomment-7891762574) · [ACP #345](https://github.com/agentic-commerce-protocol/agentic-commerce-protocol/pull/345#issuecomment-7891800758)

## OpenAI Cookbook

Two issues were reproduced locally. Keyword extraction used row labels as matrix positions after filtering. Trace preparation mishandled mixed timestamp formats and missing times.

Ten offline tests passed on a local patch. Coverage included reordered and duplicate labels, empty keyword results, mixed timestamps, missing times and tied events. The full notebook was not run.

[Test report](https://github.com/openai/openai-cookbook/issues/3332#issuecomment-7874517085) · [Separate PR #3333](https://github.com/openai/openai-cookbook/pull/3333)

---

Independent tests prepared with AI assistance.
