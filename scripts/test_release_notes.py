#!/usr/bin/env python3
"""Tests for scripts/release_notes.py — runs the script on ledgers written to a temp dir.

The fixture ledgers copy the shape of the real release-PR ledgers
(the release-X.Y.Z ledgers in docs/changes): front matter with `pr`, `date`, `branch`,
`title` in varying order, then `## 릴리스 노트 초안` with `###` subsections,
followed by `## 변경 사항`.

Run: python -m unittest scripts/test_release_notes.py
"""

import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).resolve().parent / "release_notes.py"

NOTES = """전례독서 화면에서 밤기도를 드릴 수 있습니다.

### 새 기능

- 설정의 ‘성무일과’에서 ‘예식문 전체’를 고르면 ‘밤기도’ 탭이 보입니다.

**전체 변경 내역**: https://github.com/anglican-kr/common-bible/compare/2.3.7...2.3.8"""


def ledger(branch, date, notes=NOTES, extra_front="", pr=True, title=None):
    front = []
    if pr:
        front.append("pr: 795")
    front.append(f"date: {date}")
    front.append(f"branch: {branch}")
    front.append(f'title: "{title or "pre-release: " + branch.split("/")[-1]}"')
    if extra_front:
        front.append(extra_front)
    parts = ["---", *front, "---", "", "## 요약", "", "버전을 올린다.", ""]
    if notes is not None:
        parts += ["## 릴리스 노트 초안", "", notes, ""]
    parts += ["## 변경 사항", "", "### 앱", "- feat: 밤기도 탭 (#794)", ""]
    return "\n".join(parts)


class ReleaseNotesTest(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.dir = Path(self._tmp.name)

    def tearDown(self):
        self._tmp.cleanup()

    def write(self, name, text):
        (self.dir / name).write_text(text, encoding="utf-8")

    def run_script(self, *args):
        return subprocess.run(
            [sys.executable, str(SCRIPT), *args, "--changes-dir", str(self.dir)],
            capture_output=True,
            text=True,
        )

    def test_release_ledger_section(self):
        self.write("2026-12-03-release-2.3.8.md", ledger("release/2.3.8", "2026-12-03"))
        r = self.run_script("2.3.8")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(r.stdout, NOTES + "\n")
        self.assertNotIn("변경 사항", r.stdout)
        self.assertNotIn("버전을 올린다", r.stdout)

    def test_latest_of_two_ledgers(self):
        self.write(
            "2026-12-03-release-2.3.8.md",
            ledger("release/2.3.8", "2026-12-03", notes="늦은 원장의 노트입니다."),
        )
        self.write(
            "2026-12-02-release-2.3.8-first.md",
            ledger("release/2.3.8", "2026-12-02", notes="이른 원장의 노트입니다."),
        )
        # An unrelated ledger with a later date must not win.
        self.write("2026-12-04-other.md", ledger("feat/other", "2026-12-04", notes="다른 노트"))
        r = self.run_script("2.3.8")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(r.stdout, "늦은 원장의 노트입니다.\n")

    def test_same_title_other_branch_is_not_used(self):
        # The version-bump ledger of a next-version branch (ADR-089 §1) shares the
        # release PR's title but not its `branch`; only `branch` picks the ledger.
        self.write(
            "2026-12-28-version-3.0.0.md",
            ledger("chore/version-3.0.0", "2026-12-28", notes="버전만 올린 원장", title="pre-release: 3.0.0"),
        )
        r = self.run_script("3.0.0")
        self.assertEqual(r.returncode, 3)
        self.assertEqual(r.stdout, "")
        self.write(
            "2026-12-27-release-3.0.0.md",
            ledger("release/3.0.0", "2026-12-27", notes="3.0.0의 노트입니다."),
        )
        r = self.run_script("3.0.0")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(r.stdout, "3.0.0의 노트입니다.\n")

    def test_other_version_is_not_used(self):
        self.write(
            "2026-12-05-release-2.3.12.md",
            ledger("release/2.3.12", "2026-12-05", notes="2.3.12의 노트입니다."),
        )
        r = self.run_script("2.3.1")
        self.assertEqual(r.returncode, 3)
        self.assertEqual(r.stdout, "")
        self.write(
            "2026-11-30-release-2.3.1.md",
            ledger("release/2.3.1", "2026-11-30", notes="2.3.1의 노트입니다."),
        )
        r = self.run_script("2.3.1")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(r.stdout, "2.3.1의 노트입니다.\n")

    def test_no_ledger_exits_3(self):
        self.write("2026-12-04-other.md", ledger("feat/other", "2026-12-04"))
        for args in (["2.3.8"], ["2.3.8", "--tag-title"]):
            r = self.run_script(*args)
            self.assertEqual(r.returncode, 3, args)
            self.assertEqual(r.stdout, "", args)

    def test_no_section_exits_3(self):
        self.write("2026-12-03-release-2.3.8.md", ledger("release/2.3.8", "2026-12-03", notes=None))
        r = self.run_script("2.3.8")
        self.assertEqual(r.returncode, 3)
        self.assertEqual(r.stdout, "")

    def test_tag_title(self):
        self.write(
            "2026-12-03-release-2.3.8.md",
            ledger("release/2.3.8", "2026-12-03", extra_front='tag_title: "책마다 읽던 위치"'),
        )
        r = self.run_script("2.3.8", "--tag-title")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(r.stdout, "책마다 읽던 위치\n")
        self.write("2026-12-04-release-2.3.9.md", ledger("release/2.3.9", "2026-12-04"))
        r = self.run_script("2.3.9", "--tag-title")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(r.stdout, "\n")

    def test_tag_title_escapes_in_double_quotes(self):
        cases = [
            (r'tag_title: "새 \"밤기도\" 탭"', '새 "밤기도" 탭'),
            (r'tag_title: "역슬래시 \\ 하나"', "역슬래시 \\ 하나"),
            (r'tag_title: "끝에 \\\" 둘"', '끝에 \\" 둘'),
            (r'tag_title: "다른 \n 이스케이프"', r"다른 \n 이스케이프"),
            (r"tag_title: '작은따옴표 \"그대로\"'", r"작은따옴표 \"그대로\""),
            (r"tag_title: 따옴표 없이 \"그대로\"", r"따옴표 없이 \"그대로\""),
        ]
        for i, (line, want) in enumerate(cases):
            version = f"2.4.{i}"
            self.write(
                f"2026-12-06-release-{version}.md",
                ledger(f"release/{version}", "2026-12-06", extra_front=line),
            )
            r = self.run_script(version, "--tag-title")
            self.assertEqual(r.returncode, 0, r.stderr)
            self.assertEqual(r.stdout, want + "\n", line)

    def test_section_at_end_of_file_and_crlf(self):
        text = "\n".join(
            ["---", "date: 2026-12-03", "branch: 'release/2.3.8'", "---", "",
             "## 릴리스 노트 초안", "", "", "끝에 있는 노트입니다.", "", "- 한 줄", "", ""]
        )
        self.write("2026-12-03-release-2.3.8.md", text.replace("\n", "\r\n"))
        r = self.run_script("2.3.8")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(r.stdout, "끝에 있는 노트입니다.\n\n- 한 줄\n")

    def test_invalid_version_exits_2(self):
        r = self.run_script("2.3")
        self.assertEqual(r.returncode, 2)
        self.assertEqual(r.stdout, "")


if __name__ == "__main__":
    unittest.main()
