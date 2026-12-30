# Reproduce the cases

[Interactive results](https://svsd-0001.github.io/agent-eval-portfolio/work.html) · [Русский](https://svsd-0001.github.io/agent-eval-portfolio/work.html?lang=ru)

Start in the repository root. Setup downloads packages. The probes use synthetic data, a scripted model or a mock transport. No API key needed.

## Session history

[My report](https://github.com/openai/openai-agents-js/issues/3212) · [Maintainer’s fix](https://github.com/openai/openai-agents-js/pull/3216) · [Source](session.mjs) · [Measurements](session-results.json)

Three history strategies on the affected release. Six turns each. Streaming and non-streaming runs agreed.

| History copy | Stored after turn 6 | Sent to the model on turn 6 |
| --- | ---: | ---: |
| Original key order | 12 | 11 |
| Move `role` first every turn | 42 | 31 |
| Move `role` first on turn 2 only | 14 | 13 |

The second request is correct. The duplicate reaches the model [on turn three](https://svsd-0001.github.io/agent-eval-portfolio/work.html?turn=3&once=1&metric=input). The two copies compare equal before the SDK receives them.

Use Node 24. This probe asserts the historical failure on 0.25.0.

```sh
lab=$(mktemp -d)
cp cases/session.mjs "$lab/"
npm install --prefix "$lab" --ignore-scripts --include=optional --no-audit --no-fund @openai/agents@0.25.0 zod@4.6.7 ws@8.23.4
node "$lab/session.mjs"
node "$lab/session.mjs" --cjs
```

A separate [import test](https://github.com/openai/openai-agents-js/issues/3204) reproduced a failure even before the first turn. Omitting optional packages removed a runtime import. [Fix #3208](https://github.com/openai/openai-agents-js/pull/3208).

### Retest the fix

[Before](https://github.com/openai/openai-agents-js/commit/fb46d9b3c8d0e8ca77a0a54d9c4102746f10afb7) · [After](https://github.com/openai/openai-agents-js/commit/0b62078b05eeb9bdbef49ac0a63ee42811b82ddf) · [After measurements](session-fixed.json) · [Replay](https://svsd-0001.github.io/agent-eval-portfolio/work.html?fixed=1)

I ran the same probe against both revisions of `@openai/agents-core`. I matched all 249 files under `src/` in each revision to GitHub. Two source files changed. The parent reproduced all 36 counts from 0.25.0. The merged code kept exactly 12 messages in all three cases. Turn six sent 11 items each time.

| Test on turn 6 | Before | After |
| --- | ---: | ---: |
| Stored, original order | 12 | 12 |
| Stored, `role` first | 42 | 12 |
| Sent, `role` first | 31 | 11 |
| Stored, reordered once | 14 | 12 |

These are local CommonJS builds of the core package, with type checking skipped. The published package was tested through both ESM and CommonJS. Swapping the expected results makes both revision checks fail.

<details>
<summary>Build both revisions from source</summary>

Run in a POSIX shell with Node 24, npm, Git and tar. This downloads the upstream snapshots. The probes run offline.

```sh
set -eu
lab=$(mktemp -d)
git init -q "$lab/upstream"
after=0b62078b05eeb9bdbef49ac0a63ee42811b82ddf
before=fb46d9b3c8d0e8ca77a0a54d9c4102746f10afb7
git -C "$lab/upstream" fetch --depth=2 https://github.com/openai/openai-agents-js.git "$after"
for rev in "$before" "$after"
do
  core="$lab/$rev"
  mkdir "$core"
  git -C "$lab/upstream" archive "$rev:packages/agents-core" src package.json > "$lab/core.tar"
  tar -xf "$lab/core.tar" -C "$core"
  cp cases/session.mjs "$core/"
  npm install --prefix "$core" --ignore-scripts --no-save --no-audit --no-fund \
    typescript@6.0.3 zod@4.6.7 @modelcontextprotocol/client@2.4.0 \
    @standard-schema/spec@1.1.0 @zip.js/zip.js@2.27.0 debug@4.4.3 openai@7.79.0
  cat > "$core/tsconfig.json" <<'JSON'
{
  "compilerOptions": {
    "outDir": "dist", "rootDir": "src", "target": "ESNext",
    "module": "Node16", "moduleResolution": "Node16",
    "noCheck": true, "esModuleInterop": true, "types": []
  },
  "include": ["src/**/*.ts"]
}
JSON
  "$core/node_modules/.bin/tsc" -p "$core/tsconfig.json"
done
node "$lab/$before/session.mjs" --core
node "$lab/$after/session.mjs" --core --fixed
```

</details>

## Review Budget

[![Errors remaining out of 100 initial errors. Queue A fixed 16 and introduced 8. Queue B fixed 15 and introduced 1.](review.svg)](https://svsd-0001.github.io/agent-eval-portfolio/review.html)

[Change the budget](https://svsd-0001.github.io/agent-eval-portfolio/review.html) · [Cookbook discussion](https://github.com/openai/openai-cookbook/issues/3954#issuecomment-8219417439) · [Python](review.py) · [Results](review-results.json)

| 100 reviews out of 1,000 | Fixed | Introduced | Errors left |
| --- | ---: | ---: | ---: |
| Queue A · risk | 16 | 8 | 92 |
| Queue B · expected loss avoided | 15 | 1 | 86 |

A review can overturn a correct decision. Estimate average loss before and after review on paired examples. Rank queues by the difference. Under perfect review, this gives the same order as error probability times error cost.

This example uses equal review times and separate synthetic calibration and evaluation sets of 1,000 tickets each. A and B cost one unit per error. C costs two. A fixed shuffle breaks ties. The numbers describe this fixture only.

```sh
python3.12 cases/review.py
python3.12 cases/review.py --fixture
python3.12 cases/chart.py | cmp - cases/review.svg
node --test review.test.cjs
```

The Python script uses only the standard library. The [browser checks](../review.test.cjs) compare all 15 policy and budget pairs to the Python output and recompute both losses from the CSV in 24 settings.

## Response parsing

[Finding](https://github.com/openai/openai-python/issues/4585#issuecomment-8202746077) · [Independent reproduction](https://github.com/openai/openai-python/issues/4585#issuecomment-8215323995) · [Source](schema.py)

Both requests send the same schema. The mock returns `answer` and `evidence`. Setting the full model directly keeps both fields. Overriding a shorter model via `extra_body` drops `evidence` from `output_parsed`. Raw text retains both fields. The probe checks sync and async calls through `parse` and `stream`.

## Upload validation

[Finding](https://github.com/openai/openai-python/issues/4575#issuecomment-8219412824) · [Source](uploads.py) · [Results](upload-results.json) · [Field contract](https://developers.openai.com/api/reference/resources/uploads/methods/complete)

`file.bytes` is required. The value can be null. Omitting the key tests a different condition.

| Declaration | Null value | Missing on Pydantic 1 | Missing on Pydantic 2 |
| --- | --- | --- | --- |
| `int` | Rejected | Rejected | Rejected |
| `Optional[int]` | Accepted | Accepted | Rejected |
| `Optional[int] = Field(...)` | Accepted | Rejected | Rejected |

108 calls to `uploads.complete()`. The test checks the original file digest, then simulates each declaration in memory during import. It leaves the installation untouched. The SDK generator and other users of the shared file type are outside this test.

## Python setup

CPython 3.12.3, HTTPX2 2.14.0, [openai 3.76.1](https://github.com/openai/openai-python/tree/bf69c6d0b4cd2891da381c2caff3f16048f998b3). Use a fresh environment per Pydantic version.

```sh
for version in 1.10.26 2.14.4
do
  envdir=$(mktemp -d)
  python3.12 -m venv "$envdir"
  py="$envdir/bin/python"
  "$py" -m pip install "openai==3.76.1" "httpx2==2.14.0" "pydantic==$version"
  if [ "$version" = "2.14.4" ]; then "$py" cases/schema.py; fi
  for variant in base preview required
  do
    "$py" cases/uploads.py "$variant"
  done
done
```

Independent tests prepared with AI assistance.
