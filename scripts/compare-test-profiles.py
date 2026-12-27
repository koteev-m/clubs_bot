#!/usr/bin/env python3
"""Compare unpacked Gradle CI reports for the same test sources before and after repartitioning."""
from collections import Counter
import hashlib
import html
import json
from pathlib import Path
import re
import sys


def read_class(path):
    # Gradle's HTML (unlike the uploaded job summary) keeps both display and method
    # names for parameterized tests. Two methods may have the same display name.
    page = path.read_text(encoding="utf-8")
    total = re.search(r'id="tests">\s*<div class="counter">(\d+)</div>', page)
    rows = []
    for row in re.findall(r"<tr\b[^>]*>(.*?)</tr>", page, re.S):
        cols = re.findall(r'<td class="[^"]+">(.*?)</td>', row, re.S)
        if not cols:
            continue
        if len(cols) not in (3, 4) or cols[-1] not in ("passed", "ignored", "skipped"):
            raise ValueError(f"failed or unsupported result in {path}")
        names = [html.unescape(value) for value in cols[:-2]]
        if not all(names):
            raise ValueError(f"missing test name in {path}")
        rows.append((names[0], names[-1], "passed" if cols[-1] == "passed" else "skipped"))
    if not rows or not total or len(rows) != int(total[1]):
        raise ValueError(f"missing or inconsistent Gradle results in {path}")
    return rows


def inventory(root):
    counts = Counter()
    classes = set()
    for artifact in [root / "jvm-test-reports", *sorted(root.glob("integration-test-reports-*"))]:
        profile = "h2" if artifact.name == "jvm-test-reports" else "pg"
        reports = list(artifact.glob("**/build/reports/tests/test/classes/*.html"))
        if not reports:
            raise ValueError(f"empty artifact {artifact}")
        for path in reports:
            module = path.parents[5].relative_to(artifact).as_posix()
            key = (module, profile, path.stem)
            if key in classes:
                raise ValueError(f"class on multiple workers: {key}")
            classes.add(key)
            counts.update((*key, *row) for row in read_class(path))
    if not any(key[1] == "pg" for key in classes):
        raise ValueError(f"missing PostgreSQL profile in {root}")
    return counts


def compare(before, after):
    expected, actual = inventory(before), inventory(after)
    if expected != actual:
        missing = sum((expected - actual).values())
        extra = sum((actual - expected).values())
        raise ValueError(f"test inventory mismatch: missing={missing}, extra={extra}")
    rows = sorted(actual.elements())
    digest = hashlib.sha256(json.dumps(rows, ensure_ascii=False, separators=(",", ":")).encode()).hexdigest()
    print(f"identical results={len(rows)}, skipped={sum(row[-1] == 'skipped' for row in rows)}, sha256={digest}")


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit("usage: compare-test-profiles.py BEFORE AFTER")
    try:
        compare(Path(sys.argv[1]), Path(sys.argv[2]))
    except ValueError as error:
        sys.exit(str(error))
