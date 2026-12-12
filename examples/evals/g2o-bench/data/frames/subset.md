# FRAMES subset (40 goals)

Source: FRAMES test set (824 questions), Apache-2.0, google/frames-benchmark.
Rule (`scripts/build_frames.py`): drop 132 questions with time-sensitive wording
(regex in the script), then the first 40 of the remaining 692 by
sha256("g2o-v1:frames-<row>"). Question and answer unchanged.

Input copy used for this build: sentient-agi/OpenDeepSearch
`evals/datasets/frames_test_set.csv` (question/true_answer columns, no
reasoning_types). Rows 0 and 1 were checked against the Hub viewer: match. No
checksum is published, so rebuild from the Hub copy before release.
