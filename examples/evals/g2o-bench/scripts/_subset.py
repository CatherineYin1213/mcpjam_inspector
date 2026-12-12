"""Fixed-rule subset helper shared by the literature and web-search builders.

Order rows by sha256("g2o-v1:<key>") and take the first n (optionally per stratum).
No hand-picking: the same inputs always give the same subset.
"""
import hashlib

SALT = "g2o-v1"


def rank(key):
    return hashlib.sha256(f"{SALT}:{key}".encode()).hexdigest()


def pick(rows, key, n, stratum=None):
    """Take the first n rows by hash rank; with `stratum`, n per stratum."""
    rows = sorted(rows, key=lambda r: rank(key(r)))
    if stratum is None:
        return rows[:n]
    out, seen = [], {}
    for r in rows:
        s = stratum(r)
        if seen.get(s, 0) < n:
            out.append(r)
            seen[s] = seen.get(s, 0) + 1
    return out


def write_jsonl(path, rows):
    import json
    with open(path, "w") as f:
        for r in rows:
            f.write(json.dumps(r, ensure_ascii=False) + "\n")
