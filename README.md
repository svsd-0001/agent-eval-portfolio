# cicade | Agent Evaluation & QA

Early-career agent evaluation and technical QA. I test what a system actually did when its interface or logs tell an incomplete story. My work samples focus on reproducible failures, local test fixtures, and clear acceptance criteria. [GitHub: @rikkoradcliff](https://github.com/rikkoradcliff)

## 1. OneSend: a timeout is not proof that an action failed

**Problem.** An agent can report that an action failed after an external service has already accepted it. In an offline payment simulation I reproduced, the mock provider recorded two charges while the runner marked both calls as failed. No live payments were involved.

**My contribution.** I worked on a Python prototype with a SQLite journal and a mock mailbox. The journal saves an operation ID before dispatch; after interruption, the prototype checks the provider’s records instead of repeating the action. In the published example, a failed lookup, stale empty result, and mismatched receipt all left the outcome unknown. A matching receipt confirmed one accepted message, with no second send on resume.

**Review.** I proposed testing both event orders: the provider closes the operation first and rejects a late request, or the action happens first and the provider returns the existing receipt. A reviewer agreed with both cases, and the design draft cites the prototype. For the buyer-facing screen, I suggested “Checking your payment” while the check is actually running.

[Published demo and source ZIP](https://github.com/openai/openai-agents-python/issues/6735#issuecomment-7872433715) · [Payment test proposal](https://github.com/openai/openai-agents-python/issues/6735#issuecomment-7873756198) · [Design draft citation](https://github.com/pushkardg/tracegap/blob/main/proposals/openai-agents-crash-safe-tool-actions.md#L42)

## 2. OpenAI Cookbook: regression tests for trace data

**Problem.** Keyword extraction used original row labels to index a matrix built by row position. Filtering or reordering the data could crash the function or select the wrong text. Trace preparation also mishandled mixed time formats and findings with no timestamp.

**My contribution.** I independently reproduced both reported issues and tested a local patch. It resets row labels before building the matrix, preserves the expected columns for empty results, and bases timestamp sorting and backfill on valid times normalized to UTC.

**Result.** Ten targeted offline regression tests passed on a clean patched copy. They covered filtered, reordered, and duplicate labels, empty keyword results, mixed timestamp formats, missing times, and tied events. The full notebook was not run. The issue author has a separate proposed fix; my contribution is independent reproduction and regression coverage.

[My test report and proposed changes](https://github.com/openai/openai-cookbook/issues/3332#issuecomment-7874517085) · [Issue author’s PR](https://github.com/openai/openai-cookbook/pull/3333)

These are independent work samples, prepared with AI assistance. They do not represent employment at OpenAI or changes shipped to its repositories.
