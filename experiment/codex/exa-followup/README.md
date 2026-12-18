# Codex Exa follow-up

**1,200 / 1,200 Exa trials collected** as of 2026-12-17 at 18:35 PT. This batch adds **786** answers to the [original 414](../). The new answers await team grading.

| Dataset | Model | Initial | Added | Collected / planned | To run |
| --- | --- | ---: | ---: | ---: | ---: |
| SimpleQA | gpt-6.1-sol | 61 | 119 | 180 / 180 | 0 |
| SimpleQA | gpt-6-astra | 60 | 120 | 180 / 180 | 0 |
| SimpleQA | gpt-6.1-terra | 61 | 119 | 180 / 180 | 0 |
| SimpleQA | gpt-6-luna | 60 | 120 | 180 / 180 | 0 |
| FRAMES | gpt-6.1-sol | 43 | 77 | 120 / 120 | 0 |
| FRAMES | gpt-6-astra | 43 | 77 | 120 / 120 | 0 |
| FRAMES | gpt-6.1-terra | 43 | 77 | 120 / 120 | 0 |
| FRAMES | gpt-6-luna | 43 | 77 | 120 / 120 | 0 |
| **Total** | **All four** | **414** | **786** | **1,200 / 1,200** | **0** |

The plan covers 60 SimpleQA and 40 FRAMES questions. Codex ran three independent trials per question and model at medium reasoning effort through Local Evaluate. Each trial used Exa as its only MCP server. Service failures are excluded. A retry can raise the `attempt` number.

## Tool availability

The `exa_setup` field describes the connection for each new trial.

| Value | Trials | Tools available |
| --- | ---: | --- |
| `anonymous` | 3 | Search and fetch |
| `authenticated_default` | 52 | Search, fetch, Agent and Agent status |
| `authenticated_search_fetch` | 731 | Search and fetch |

The local checker flagged [FRAMES 230, GPT-6.1 Terra, trial 2](frames/exa/gpt-6.1-terra.jsonl#L19). It expected `web_search_exa` and observed `agent_run`. This trial remains available for review. Later trials explicitly limited Exa to `web_search_exa` and `web_fetch_exa`.

## Read both batches

Run this from the repository root to load the Exa records. Paths in each manifest are relative to that manifest.

```python
import csv
import json
from pathlib import Path

root = Path("experiment/codex")
traces = {}
for folder in (root, root / "exa-followup"):
    with (folder / "manifest.csv").open(encoding="utf-8") as index:
        for row in csv.DictReader(index):
            if row["server"] != "exa":
                continue
            with (folder / row["path"]).open(encoding="utf-8") as data:
                for record in map(json.loads, data):
                    key = (record["task_id"], record["model"], record["trial"])
                    assert key not in traces
                    traces[key] = record
print(len(traces))  # 1200
```

## Grade the saved answers

1. Join `goal_id` to [goals.jsonl](../../../examples/evals/g2o-bench/data/dataset_v2/goals.jsonl). Use `turns[0]`, `ground_truth.answer` and the saved `answer`. Keep model names and previous grades out of the judge input.
2. Check tool selection separately from answer quality. Store the common verdict separately. All new rows have `grade.score = null` and `grade.verdict = "pending"`. No model judge ran for this batch.

The [manifest](manifest.csv) records SHA-256 digests, 981 MCP calls and 29,454,362 agent tokens including cache reads. The traces follow the [original privacy rules](../#read-a-trace). The `answer_redacted` flag marks the 704 answers where the export removed links, citations, numbers or identifiers. Use the private grading export for exact wording. Raw tool results and private identifiers stay out of the repository.
