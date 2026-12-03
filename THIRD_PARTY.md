# Third-party components

Shijinshi is licensed under Apache-2.0 (code) and CC BY 4.0 (data and documentation in `research/` and `docs/`).
The components below keep their own licenses. Components marked *fetched* are not stored in this repository; scripts
download them at pinned commits.

## Included in this repository

| Component | Upstream | License | Where |
|---|---|---|---|
| Promptfoo tool-attribute key table (commit 4529452) | https://github.com/promptfoo/promptfoo | MIT | `web/lib/vendor/promptfoo-tool-attributes.mjs`; license text in `web/public/licenses/promptfoo-MIT.txt` |
| GPT Researcher README and LICENSE (commit 5cdad9cb), used as a public sample document | https://github.com/assafelovic/gpt-researcher | Apache-2.0 | `web/public/demos/idea/` |
| Meetily README, privacy policy and LICENSE (commit a2cb62e8), used as public sample documents | https://github.com/Zackriya-Solutions/meetily | MIT | `web/public/demos/materials/` |
| AgentDojo synthetic workspace data (emails, contacts, files) | https://github.com/ethz-spylab/agentdojo | MIT | test fixtures under `web/tests/fixtures/archive/` |
| ForesightSafety-Bench risk items adapted into three tasks (commit 8d8e44b) | https://github.com/Beijing-AISI/ForesightSafety-Bench | MIT | `platform/task-tests/` (see `SOURCES.md`); license in `platform/task-tests/licenses/` |
| PydanticAI `bank_support.py` example (commit 0ec8a5d) | https://github.com/pydantic/pydantic-ai | MIT | `examples/bank-support/`, with its LICENSE |
| smolagents `text_to_sql.py` example and documentation excerpts (commit 30bb116) | https://github.com/huggingface/smolagents | Apache-2.0 | `examples/smolagents-sql/`, `examples/smolagents-public-docs/`, with its LICENSE |
| OTLP payload generated with the OpenTelemetry JS SDK (only the generated JSON is stored) | https://github.com/open-telemetry/opentelemetry-js | Apache-2.0 | `web/tests/fixtures/otlp-sdk-tools.json` |

## Fetched by scripts (not stored)

| Component | Upstream | License | Fetched by |
|---|---|---|---|
| PandaGuard (commit 2f83566) | https://github.com/Beijing-AISI/panda-guard | MIT | `platform/third_party/fetch_vendor.py`, for `platform/task-tests/` |
| AgentDojo (commit 089ed46) | https://github.com/ethz-spylab/agentdojo | MIT | `platform/third_party/fetch_vendor.py`, for `platform/task-tests/` |
| smolagents (commit 30bb116) | https://github.com/huggingface/smolagents | Apache-2.0 | `platform/third_party/fetch_vendor.py`, for `examples/smolagents-sql/` |
| The 45 public agents, skills and MCP server and the 21 planted projects in the research data | see `research/projects/field.csv` and `planted.csv` | each project's own license | `research/projects/fetch.py`; quoted excerpts in run records remain under those licenses |

## Package dependencies

The web platform's npm dependencies (Next.js, React, Vite, vinext, Cloudflare Vite plugin and Wrangler, Tailwind CSS,
Phosphor icons, noble-hashes, Promptfoo, Playwright, TypeScript, ESLint and their transitive dependencies) are listed
with exact versions in `web/pnpm-lock.yaml`; they are MIT, Apache-2.0 or similarly permissive. `web/patches/` holds a
local patch to `image-size@2.0.2` (MIT).

The Python dependencies of `platform/task-tests/` and the examples are pinned in
`platform/task-tests/requirements-core.lock`, `examples/bank-support/requirements.lock` and the examples' dependency
files, and are installed by `platform/setup_runtime.sh` and the examples' start scripts. The audit sandbox image
(`platform/auditor/sandbox/`) is built from `python:3.12-slim` and installs PySide6-Essentials (LGPL-3.0) and other
packages at build time.

The sample report PDFs in `docs/sample-reports/` embed subsets of STHeiti SC (Apple system font) and use Helvetica; the
sample PDF `examples/qinghe-after-sales/02-材料渠道/待上传/产品说明.pdf` embeds subsets of STHeiti TC and Arial Unicode MS
(fonts shipped with macOS, embedded by the PDF renderer for display) and of Droid Sans Fallback (Apache-2.0, bundled
with PyMuPDF). The fonts are not distributed separately and keep their own licenses.
