// Unit tests for js/app/season.js: the season boundaries the page's background and the launch screen use (ADR-088 §1, §8).
// The seasons themselves (seasonOf, yearAnchors) are checked against real years in liturgical-fixtures.test.js and
// liturgical-engine.test.js, which run this module's block under the engine's.
// Run with: node --test tests/unit/season.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { seasonOf, seasonStarts, addDays } from "../../js/app/season.js";

/** The season `list` gives for a day, read as js/pre-fetch.js reads it: the last start that is not later. */
const seasonIn = (list, day) => list.reduce((found, [start, season]) => (start <= day ? season : found), undefined);

test("seasonStarts: 목록에서 찾은 절기가 seasonOf와 날마다 같다(2024-2040)", () => {
  for (let year = 2024; year <= 2040; year++) {
    for (const from of [`${year}-01-01`, `${year}-04-10`, `${year}-12-22`, `${year}-12-31`]) {
      const list = seasonStarts(from);
      for (let d = from; d <= `${year + 1}-12-31`; d = addDays(d, 1)) assert.equal(seasonIn(list, d), seasonOf(d), `${from}의 목록, ${d}`);
    }
  }
});

test("seasonStarts: 오늘이 든 절기에서 시작하고 날짜 순서이며, 이듬해가 끝나면 비운다", () => {
  const list = seasonStarts("2026-12-22");
  assert.deepEqual(list.slice(0, 4), [["2026-11-29", "advent"], ["2026-12-25", "christmas"], ["2027-01-10", "ordinary"], ["2027-02-10", "lent"]]);
  assert.deepEqual(list.at(-1), ["2028-01-01", null]);
  const days = list.map(([start]) => start);
  assert.deepEqual(days, [...days].sort());
});

test("seasonStarts: 절기가 바뀌는 날", () => {
  // 대림 1주일, 성탄, 주의 세례(연중의 첫날), 재의 수요일, 부활, 성령강림 다음 날
  for (const [day, season] of [["2026-11-28", "ordinary"], ["2026-11-29", "advent"], ["2026-12-24", "advent"], ["2026-12-25", "christmas"],
    ["2027-01-09", "christmas"], ["2027-01-10", "ordinary"], ["2027-02-10", "lent"], ["2027-03-28", "easter"], ["2027-05-16", "easter"], ["2027-05-17", "ordinary"]]) {
    assert.equal(seasonStarts(day)[0][1], season, day);
  }
});

test("seasonStarts: 날짜가 아니면 빈 목록", () => {
  assert.deepEqual(seasonStarts("2026-02-30"), []);
  assert.deepEqual(seasonStarts(""), []);
});
