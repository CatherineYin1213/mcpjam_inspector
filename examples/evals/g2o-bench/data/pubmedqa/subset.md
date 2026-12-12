# PubMedQA subset (50 goals)

Source: PubMedQA PQA-L official test split, `data/test_ground_truth.json` (500), MIT,
github.com/pubmedqa/pubmedqa. Rule (`scripts/build_pubmedqa.py`): first 50 test
PMIDs by sha256("g2o-v1:pubmedqa-<pmid>"). Labels in the subset: yes 25, no 22, maybe 3.
Question text and label unchanged; setting is retrieval (agent gets only the
question, must find the article on PubMed), so the split is `pqa-l/test-retrieval`.
Pass needs the source PMID and the matching yes/no/maybe.
