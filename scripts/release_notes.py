#!/usr/bin/env python3
"""
Print the release notes of version X.Y.Z from its release-PR ledger.

The release PR's ledger (docs/changes/YYYY-MM-DD-<slug>.md, front matter
`branch: release/X.Y.Z`) holds the notes in its `## 릴리스 노트 초안` section.
The deploy workflow uses them as the tag message and the GitHub Release body;
`tag_title` in the same front matter is the title of the final tag's message,
chosen by the user (docs/changes/README.md).

Usage:
    python scripts/release_notes.py <X.Y.Z> [--changes-dir docs/changes] [--tag-title]

Prints the section body (up to the next `## ` heading, without leading or
trailing blank lines) of the latest such ledger by front-matter `date`; ties
go to the file name that sorts last. With --tag-title, prints the
`tag_title` value instead (an empty line when the key is missing).

Exit codes: 0 printed; 3 no ledger for that version, or no (or an empty)
section — nothing is printed; 2 bad arguments.
"""

import argparse
import re
import sys
from pathlib import Path

SECTION = "## 릴리스 노트 초안"
VERSION_RE = re.compile(r"^\d+\.\d+\.\d+$")


def front_matter(text):
    """Returns the `key: value` pairs of the leading `---` block, quotes removed.

    Inside a double-quoted value, `\\"` and `\\\\` become `"` and `\\`; other
    backslashes and single-quoted values are kept as written.
    """
    lines = text.split("\n")
    if not lines or lines[0].strip() != "---":
        return {}
    fields = {}
    for line in lines[1:]:
        if line.strip() == "---":
            return fields
        key, sep, value = line.partition(":")
        if not sep:
            continue
        value = value.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'":
            quote, value = value[0], value[1:-1]
            if quote == '"':
                # Undo the YAML escapes a quoted title needs (\" and \\), nothing else.
                value = re.sub(r'\\(["\\])', r"\1", value)
        fields[key.strip()] = value
    return {}  # unterminated block: not front matter


def section(text, heading=SECTION):
    """Returns the body under `heading` up to the next `## `, trimmed of blank lines; None if absent."""
    lines = text.split("\n")
    try:
        start = next(i for i, l in enumerate(lines) if l.rstrip() == heading) + 1
    except StopIteration:
        return None
    end = next((i for i in range(start, len(lines)) if lines[i].startswith("## ")), len(lines))
    body = [l.rstrip() for l in lines[start:end]]
    while body and not body[0]:
        body.pop(0)
    while body and not body[-1]:
        body.pop()
    return "\n".join(body) if body else None


def latest_ledger(changes_dir, version):
    """Returns (text, front matter) of the latest ledger with `branch: release/<version>`, or None."""
    found = []
    for path in sorted(Path(changes_dir).glob("*.md")):
        # utf-8-sig drops a BOM; text mode turns CRLF into LF.
        text = path.read_text(encoding="utf-8-sig")
        fm = front_matter(text)
        if fm.get("branch") == f"release/{version}":
            found.append((fm.get("date", ""), path.name, text, fm))
    if not found:
        return None
    _, _, text, fm = max(found, key=lambda f: (f[0], f[1]))
    return text, fm


def main(argv=None):
    p = argparse.ArgumentParser(description="릴리스 PR 원장에서 릴리스 노트를 찍는다.")
    p.add_argument("version", help="X.Y.Z")
    p.add_argument("--changes-dir", default="docs/changes")
    p.add_argument("--tag-title", action="store_true", help="머리말의 tag_title만 찍는다")
    args = p.parse_args(argv)
    if not VERSION_RE.match(args.version):
        p.error(f"버전은 X.Y.Z여야 합니다: {args.version}")

    ledger = latest_ledger(args.changes_dir, args.version)
    if ledger is None:
        print(f"release/{args.version}의 원장이 없습니다", file=sys.stderr)
        return 3
    text, fm = ledger
    if args.tag_title:
        print(fm.get("tag_title", ""))
        return 0
    notes = section(text)
    if notes is None:
        print(f"release/{args.version}의 원장에 「{SECTION[3:]}」 절이 없습니다", file=sys.stderr)
        return 3
    print(notes)
    return 0


if __name__ == "__main__":
    sys.exit(main())
