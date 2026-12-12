# SimpleQA subset (60 goals)

Source: SimpleQA test set (4,326 questions), MIT, OpenAI simple-evals.
Rule (`scripts/build_simpleqa.py`): 6 per topic (10 topics) by
sha256("g2o-v1:simpleqa-<row>"). Question and answer unchanged.

Input copy used for this build: sentient-agi/OpenDeepSearch
`evals/datasets/simple_qa_test_set.csv` (header renamed to
metadata,question,true_answer). With the original header restored it is
byte-identical to the official CSV (sha256 feee3f7e…c032); the builder checks this.
