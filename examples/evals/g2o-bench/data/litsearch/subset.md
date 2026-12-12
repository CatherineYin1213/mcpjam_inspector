# LitSearch subset (60 goals)

Source: LitSearch `query` config, split `full` (597 queries), ODC-By 1.0.
Rule (`scripts/build_litsearch.py`): keep the 557 queries with exactly one gold
paper whose title is in the corpus title map, then take the first 15 per
query_set by sha256("g2o-v1:litsearch-<row>"). Query text unchanged.

Input copy used for this build: the HF dataset is not reachable from our build
container, so we used a GitHub copy (irtez/ai-researcher-prototype,
`Holosophus/holosophos/evals_and_reports/data/litsearch_full.jsonl` and
`litsearch_title_map.json`). Rows 0, 1, 2, 400 and 401 were checked against the
Hub viewer (query_set, query text, corpus ids): all match. Rebuild from the Hub
copy before release.

Servers: arxiv, huggingface. Gold titles are matched by normalised title; some
gold papers (ACL Anthology-only) may be missing from a server's index. Run a
coverage check per server and drop those goals for that server before freezing.
