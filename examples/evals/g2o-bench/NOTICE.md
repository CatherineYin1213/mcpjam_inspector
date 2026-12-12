# Third-party data

`data/workbench/` is derived from WorkBench (https://github.com/olly-styles/WorkBench):
the initial project-management table, the query text, and expected end states
computed from its reference function calls.
WorkBench is released under the MIT License, Copyright (c) 2024 Mindsdb.

`data/mcpmark/` indexes tasks from MCPMark (https://github.com/eval-sys/mcpmark):
task text, metadata and paths into the upstream repository.
MCPMark is released under the Apache License 2.0. No upstream verifier code is
copied here; use the upstream `verify.py` files.

`data/mcpmark_postgres/` indexes MCPMark's PostgreSQL tasks (Apache-2.0); verifiers stay upstream.

`data/workbench_crm/`, `data/workbench_crm_db/` and `data/workbench_comm/` are derived from WorkBench:
the CRM, mailbox and calendar tables, the CRM, email, calendar and email + calendar multi-domain
query text, and expected end states computed from its reference function calls (MIT, Copyright (c) 2024 Mindsdb).

`data/litsearch/` is derived from LitSearch (https://github.com/princeton-nlp/LitSearch);
data under ODC-By 1.0, code under MIT, Copyright (c) 2024 Princeton NLP.

`data/pubmedqa/` is derived from PubMedQA (https://github.com/pubmedqa/pubmedqa), MIT License,
Copyright (c) 2019 pubmedqa.

`data/simpleqa/` is derived from SimpleQA (https://github.com/openai/simple-evals), MIT License,
Copyright (c) 2024 OpenAI.

`data/frames/` is derived from FRAMES (https://huggingface.co/datasets/google/frames-benchmark),
Apache License 2.0.

`scripts/build_diagramgen.py` converts DiagramGenBenchmark
(https://huggingface.co/datasets/OpenRaiser/DiagramGen; Apache License 2.0, upstream sources CC BY 4.0 or MIT).
No DiagramGen data is committed here.

`data/g2o_authored/` was written for this benchmark and is not third-party data.

Please cite these papers when using this data:

- Styles et al., 2024. WorkBench: a Benchmark Dataset for Agents in a Realistic Workplace Setting. arXiv:2405.00823.
- Wu et al., 2025. MCPMark: A Benchmark for Stress-Testing Realistic and Comprehensive MCP Use. arXiv:2509.24002.
- Ajith et al., 2024. LitSearch: A Retrieval Benchmark for Scientific Literature Search. arXiv:2407.18940.
- Jin et al., 2019. PubMedQA: A Dataset for Biomedical Research Question Answering. arXiv:1909.06146.
- Wei et al., 2024. Measuring short-form factuality in large language models (SimpleQA). arXiv:2411.04368.
- Krishna et al., 2024. Fact, Fetch, and Reason: A Unified Evaluation of Retrieval-Augmented Generation (FRAMES). arXiv:2409.12941.
- Wei et al., 2025. From Words to Structured Visuals: A Benchmark and Framework for Text-to-Diagram Generation and Editing (DiagramGen). arXiv:2411.11916.
