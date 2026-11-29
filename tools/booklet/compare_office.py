#!/usr/bin/env python3
"""책자의 아침기도와 저녁기도(parse_booklet_office.py 산출) ↔ 성무일과 엔진(office-dump.mjs 산출) 대조 → 보고서.
인자: <책자 json> <엔진 json> <보고서.md>. 책자 json은 쉼표로 여러 해를 함께 줄 수 있다(「2025.json,2026.json,2027.json」).

날짜마다 아침기도 칸과 저녁기도 칸을 따로 본다. 책자 칸의 독서를 엔진의 독서와 차례대로 짝지어 칸마다 하나로 판정한다.
- 같음: 공백 묶음을 한 칸으로 줄였을 때 글자가 모두 같다(줄바꿈으로 생긴 공백만 없앤다).
- 표기만: 아래 가운데 하나 이상을 양쪽에 똑같이 적용하면 같아진다. 어느 것이 필요했는지 보고서에 적는다.
    띄어쓰기(숫자와 숫자 사이가 아닌 공백, 끝 쉼표, 줄표 글자), 책 이름 뒤 쌍점(「히브: 4:1-10」), 반절 표시(상, 하, 중),
    선택 표시 옆의 쉼표(「(21-28)29-36」과 「(21-28), 29-36」), 선택 표시의 자리(( )와 [ ]를 쉼표로 읽어야 같아진다. 한쪽에만 괄호가
    있거나 묶은 곳이 다르다. 인용한 절은 같고 생략할 수 있는 곳의 표시가 다르다), 적는 방식(「59-60」과 「59, 60」처럼 절이나 편의 묶음이 같다),
    또는(책자가 「A 또는 B」로 함께 찍고 엔진이 label과 or로 나눠 가진다. 뒤 대안에서 생략한 책 이름과 장은 앞에서 받는다).
- 다름: 그 밖의 모두. 독서 수나 대안 수가 다른 것도 다름이다.
- 책자에 없음: 책자가 그 칸에 성무일과를 싣지 않았다(성탄밤 성찬례, 부활밤 예식, 빈 칸). 못 읽음: 파서가 칸을 나누지 못했다.

같다고 잘못 말하지 않는 쪽으로 둔다. 숫자 사이의 구분자는 어느 단계에서도 지우지 않는다. 쉼표, 쌍점, 붙임표는 그대로 두고 괄호는 쉼표로만
읽으며 숫자 사이의 공백은 한 칸 남긴다(「1:1,3」, 「1:1 3」, 「1:1(3)」은 「1:13」과 다르다). 묶음을 견주는 것은 절과 편을 모호하지 않게
읽을 수 있을 때뿐이다(시편에서 장:절 뒤에 온 숫자는 절인지 다른 편인지 알 수 없어 견주지 않는다). 돌 때마다 판정기의 합성 사례를 먼저
확인한다(어긋나면 AssertionError).

다른 칸에는 까닭을 짐작할 단서를 덧붙인다: 책자 본문이 엔진의 다른 줄(덤프 범위 안)과 같은지, 독서의 일부만 같은지, 책자가 전야 이름을
적었는지. 단서는 기계가 찾은 사실이고 까닭의 판단은 읽는 사람 몫이다."""
import json, re, sys, collections

if len(sys.argv) != 4:
    sys.exit("사용: python3 -I tools/booklet/compare_office.py <책자 json[,책자 json…]> <엔진 json> <보고서.md>")
BK, EN, OUT = sys.argv[1:4]
booklet = [r for p in BK.split(",") for r in json.load(open(p, encoding="utf8"))]
engine = {x["date"]: x for x in json.load(open(EN, encoding="utf8"))}
PRAYERS = (("morning", "아침"), ("evening", "저녁"))
WD = "일월화수목금토"
ONE_CHAPTER = {"유다", "필레", "2요한", "3요한", "오바"}
DASHES = dict.fromkeys(map(ord, "–—‐‑−‒"), "-")


# ── 표기 ─────────────────────────────────────────────────────────────────────────────────────────────
def ws(s):
    """공백 묶음을 한 칸으로 — 「같음」의 기준."""
    return re.sub(r"\s+", " ", s).strip()


def t_space(s):
    """띄어쓰기: 숫자와 숫자 사이의 공백만 한 칸 남기고 나머지 공백을 지운다(「1 3」을 「13」으로 붙이지 않는다). 끝 쉼표와 줄표 글자도 정리."""
    s = re.sub(r"(?<=\d)\s+(?=\d)", "\x00", s.translate(DASHES))
    return re.sub(r"\s+", "", s).replace("\x00", " ").strip(",;")


def t_colon(s):
    """책 이름 바로 뒤에 잘못 찍힌 쌍점(「히브: 4:1-10」). 숫자 사이의 쌍점은 건드리지 않는다."""
    return re.sub(r"^(\d?[가-힣]+):\s*(?=[\d(\[])", r"\1 ", s)


def t_half(s):
    """반절 표시(상, 하, 중)."""
    return re.sub(r"(?<=\d)[상하중]", "", s)


def t_optpunct(s):
    """선택 표시 옆의 쉼표: 여는 괄호 앞과 닫는 괄호 뒤의 쉼표와 공백(「(21-28)29-36」과 「(21-28), 29-36」). 괄호는 그대로 둔다."""
    s = re.sub(r"\s*,?\s*([(\[])", r"\1", s)
    return re.sub(r"([)\]])\s*,?\s*", r"\1", s)


def t_opt(s):
    """선택 표시의 자리: ( )와 [ ]를 쉼표로 읽는다(지우지 않는다 — 「1:1(3)」은 「1:1,3」이지 「1:13」이 아니다). 겹친 쉼표만 줄인다.
    한쪽에만 괄호가 있거나(「83」과 「[83]」) 묶은 곳이 달라도(「3:18-4:1(2-18)」과 「(3:18-4:1)2-18」) 같아진다."""
    s = re.sub(r"\s*[\[\]()]\s*", ",", s)
    s = re.sub(r"(?:,\s*)+", ", ", s)
    s = re.sub(r":\s*,\s*", ":", s)
    s = re.sub(r"^(\d?[가-힣]+)\s*,\s*", r"\1 ", s)
    return s.strip(", ")


# 적용하는 차례. 필요한 것만 남길 때는 뒤에서부터(센 것부터) 빼 본다
TRANSFORMS = (("책 이름 뒤 쌍점", t_colon), ("반절 표시", t_half), ("선택 표시 옆의 쉼표", t_optpunct), ("선택 표시의 자리", t_opt), ("띄어쓰기", t_space))
DROP_ORDER = ("선택 표시의 자리", "반절 표시", "책 이름 뒤 쌍점", "선택 표시 옆의 쉼표", "띄어쓰기")


def apply(s, names):
    """정한 변환들을 늘 같은 차례로 적용한다."""
    for name, f in TRANSFORMS:
        if name in names:
            s = f(s)
    return ws(s)


def group_set(s):
    """「책 장:절-절, 절」 → (책, 절 묶음). 같은 장 안의 범위는 절마다 펴고, 장을 넘는 범위는 시작과 끝을 함께 담은 키 하나로 둔다
    (장 길이를 모르니 펴지 않는다). 쌍점이 없는 시편은 편 번호의 묶음이다. 모호하면 None이다: 시편에서 장:절 뒤에 온 숫자는 절인지
    다른 편인지 알 수 없고, 숫자에 붙은 괄호가 앞 절을 잇지 않으면(하위 절 번호 「4:17(12-16)」) 절 묶음으로 읽지 않는다."""
    s = t_space(t_half(t_colon(s)))
    if any(int(y) != int(x) + 1 for x, y in re.findall(r"(\d+)[(\[](\d+)", s)):
        return None
    s = t_space(t_opt(s))
    m = re.fullmatch(r"(\d?[가-힣]+)([\d:,\-]+)", s)
    if not m:
        return None
    book, rest = m.group(1), m.group(2)
    if ":" not in rest:
        if book in ONE_CHAPTER:
            rest = "1:" + rest
        elif book == "시편":
            out = set()
            for tok in rest.split(","):
                if re.fullmatch(r"\d+", tok):
                    out.add(("ps", int(tok)))
                elif re.fullmatch(r"\d+-\d+", tok):
                    a, b = map(int, tok.split("-"))
                    if b < a:
                        return None
                    out.update(("ps", v) for v in range(a, b + 1))
                else:
                    return None
            return book, frozenset(out)
        else:
            return None
    out, ch, seen_ch = set(), None, False
    for tok in rest.split(","):
        if ":" in tok.split("-")[0]:
            a, tok = tok.split(":", 1)
            if not a.isdigit():
                return None
            ch, seen_ch = int(a), True
        elif book == "시편":
            if seen_ch:
                return None                       # 「110:1-5, 6-7, 116」의 6-7과 116 — 절인지 편인지 모른다
            if not re.fullmatch(r"\d+", tok):
                return None
            out.add(("ps", int(tok))); continue
        if ch is None:
            return None
        if re.fullmatch(r"\d+", tok):
            out.add((ch, int(tok)))
        elif re.fullmatch(r"\d+-\d+", tok):
            a, b = map(int, tok.split("-"))
            if b < a:
                return None
            out.update((ch, v) for v in range(a, b + 1))
        elif m2 := re.fullmatch(r"(\d+)-(\d+):(\d+)", tok):
            a, c2, b = map(int, m2.groups())
            if c2 <= ch:
                return None
            out.add(("span", ch, a, c2, b)); ch = c2
        else:
            return None
    return book, frozenset(out)


def cite_cmp(b, e):
    """독서 하나(대안 하나)끼리 — (0 같음 | 1 표기만 | 2 다름, 필요한 변환 이름들)."""
    if ws(b) == ws(e):
        return 0, []
    names = [n for n, _ in TRANSFORMS]
    if apply(b, names) == apply(e, names):
        for n in DROP_ORDER:                      # 빼도 같으면 그 변환은 필요 없었다
            rest = [x for x in names if x != n]
            if apply(b, rest) == apply(e, rest):
                names = rest
        return 1, names
    gb, ge = group_set(b), group_set(e)
    if gb is not None and gb == ge:
        return 1, ["적는 방식"]
    return 2, []


def split_alts(s):
    """「A 또는 B」 → [A, B]. 뒤 대안이 책 이름을 생략했으면 앞 대안에서 받는다(「시편 113, 114 또는 118」, 「요한 11:28-44 또는 12:37-50」).
    장까지 생략했으면(쌍점 없음) 앞 대안의 장이 하나일 때만 받는다."""
    parts = [p.strip() for p in re.split(r"\s*또\s?는\s*", s) if p.strip()]
    out = []
    for p in parts:
        if out and re.match(r"[\d(\[]", p) and not re.match(r"\d[가-힣]", p):
            m = re.match(r"(\d?[가-힣]+):?\s*(.*)", out[0])
            book, chapters = m.group(1), set(re.findall(r"(\d+):", m.group(2)))
            p = f"{book} {next(iter(chapters))}:{p}" if (":" not in p and book != "시편" and len(chapters) == 1) else f"{book} {p}"
        out.append(p)
    return out


def slot_cmp(b, labels):
    """책자의 한 자리(「또는」으로 이은 글)와 엔진의 한 자리(label과 or) — (수준, 까닭들, 다름일 때의 설명)."""
    alts = split_alts(b)
    if len(alts) != len(labels):
        return 2, [], f"대안 수가 다르다(책자 {len(alts)}, 엔진 {len(labels)})"
    level, why = (1, ["또는"]) if len(alts) > 1 else (0, [])
    for a, lab in zip(alts, labels):
        lv, need = cite_cmp(a, lab)
        if lv == 2:
            return 2, [], ""
        level = max(level, lv); why += [n for n in need if n not in why]
    return level, why, ""


def cell_cmp(bcell, ecell):
    """칸 하나 — (수준, 까닭들, 설명). ecell은 엔진의 자리마다 [label, or…]."""
    if len(bcell) != len(ecell):
        return 2, [], f"독서 수가 다르다(책자 {len(bcell)}, 엔진 {len(ecell)})"
    level, why, notes = 0, [], []
    for b, labels in zip(bcell, ecell):
        lv, need, note = slot_cmp(b, labels)
        level = max(level, lv); why += [n for n in need if n not in why]
        if note:
            notes.append(note)
    return level, ([] if level == 2 else why), "; ".join(notes)


# 판정기 자기 점검 — 돌 때마다 확인한다
for b, labels, want in [
        ("시편 146, 147", ["시편 146, 147"], (0, [])),
        ("시편  146,\n147", ["시편 146, 147"], (0, [])),                       # 줄바꿈으로 생긴 공백
        ("시편 146,147", ["시편 146, 147"], (1, ["띄어쓰기"])),
        ("시편 97 , 99", ["시편 97, 99"], (1, ["띄어쓰기"])),
        ("창세 1:1,3", ["창세 1:13"], (2, [])),                                 # 구분자는 지우지 않는다
        ("창세 1:1 3", ["창세 1:13"], (2, [])),
        ("창세 1:1(3)", ["창세 1:13"], (2, [])),
        ("창세 1:1 3", ["창세 1:1, 3"], (2, [])),
        ("지혜 4:7:15", ["지혜 4:7-15"], (2, [])),                              # 숫자 사이의 쌍점은 붙임표가 아니다
        ("히브: 4:1-10", ["히브 4:1-10"], (1, ["책 이름 뒤 쌍점"])),
        ("욥기 19:21-27", ["욥기 19:21-27상"], (1, ["반절 표시"])),
        ("시편 120, 121", ["시편 [120], 121"], (1, ["선택 표시의 자리"])),
        ("시편 69:1-20 (21-28)29-36", ["시편 69:1-20(21-28), 29-36"], (1, ["선택 표시 옆의 쉼표"])),
        ("골로 3:18-4:1(2-18)", ["골로 (3:18-4:1)2-18"], (1, ["선택 표시의 자리"])),
        ("루가 2:(1-7) 8-20", ["루가 2:(1-7)8-20"], (1, ["띄어쓰기"])),
        ("루가 2:1-7, 8-20", ["루가 2:(1-7)8-20"], (1, ["선택 표시의 자리"])),
        ("루가 2:1-20", ["루가 2:(1-7)8-20"], (1, ["적는 방식"])),
        ("시편 [59-60]", ["시편 [59, 60]"], (1, ["적는 방식"])),
        ("시편 110:1-7, 116", ["시편 110:1-5(6-7), 116"], (2, [])),             # 시편의 장:절 뒤 숫자는 모호해 견주지 않는다
        ("에스 4:12-16", ["에스 4:17(12-16)"], (2, [])),                        # 하위 절 번호
        ("마태 18:21-19:2", ["마태 17:21-19:2"], (2, [])),
        ("시편 113, 114, 또는 118", ["시편 113, 114", "시편 118"], (1, ["또는", "띄어쓰기"])),
        ("시편 113, 114 또는 118", ["시편 113, 114", "시편 118"], (1, ["또는"])),
        ("요한 11:28-44 또는 12:37-50", ["요한 11:28-44", "요한 12:37-50"], (1, ["또는"])),
        ("루가 1:39-45 또는 39-56", ["루가 1:39-45", "루가 1:39-56"], (1, ["또는"])),
        ("시편 118", ["시편 113, 114", "시편 118"], (2, [])),                   # 대안 하나만 찍었다
        ("시편 113, 114 또는 118", ["시편 113, 114"], (2, [])),
        ("3요한 1:1-15", ["3요한 1-15"], (1, ["적는 방식"]))]:
    got = slot_cmp(b, labels)[:2]
    assert got == want, ("자기 점검", b, labels, got, want)


# ── 엔진 쪽 ──────────────────────────────────────────────────────────────────────────────────────────
def row_kind(rid):
    if rid is None:
        return "줄 없음"
    if rid.startswith("eve-"):
        return "전일과 전야"
    if re.fullmatch(r"[a-z]+-[0-9x]+-(sun|mon|tue|wed|thu|fri|sat)(-c[12])?", rid):
        return "절기와 요일"
    if re.fullmatch(r"d\d{4}(-c[12])?", rid):
        return "날짜"
    return "주요축일" if re.match(r"d\d{4}-", rid) else "이름 있는 날"


KINDS = ("절기와 요일", "날짜", "이름 있는 날", "주요축일", "전일과 전야", "줄 없음")


def ecell_of(p):
    return [[r["label"]] + list(r.get("or") or []) for r in p["readings"]]


def etext(ecell):
    return " / ".join(" 또는 ".join(a) for a in ecell)


# 다른 칸의 단서를 찾는 색인: 덤프 안의 모든 칸(같은 줄과 같은 본문은 한 번)
pool, seen = [], set()
for x in engine.values():
    if x.get("error"):
        continue
    for key, ko in PRAYERS:
        ec = ecell_of(x[key])
        k = (x[key]["row"], key, etext(ec))
        if ec and k not in seen:
            seen.add(k); pool.append((x["date"], ko, x[key]["row"], ec))


def clues(bcell, ecell, date, key):
    """다른 칸에 붙이는 단서들."""
    out = []
    hits = [(d, ko, rid) for d, ko, rid, ec in pool if cell_cmp(bcell, ec)[0] < 2 and not (d == date and ko == dict(PRAYERS)[key])]
    if hits:
        same_day = [h for h in hits if h[0] == date]
        show = same_day or hits[:3]
        out.append("책자 본문은 엔진의 다른 칸과 같다: " + ", ".join(f"`{rid}`({d} {ko})" for d, ko, rid in show)
                   + (f" 등 {len(hits)}곳" if len(hits) > len(show) else ""))
    # 일부만 같은가 — 책자의 독서가 엔진 독서의 차례를 지킨 부분인가(또는 그 반대)
    if len(bcell) != len(ecell):
        b_short = len(bcell) < len(ecell)
        short, long_ = (bcell, ecell) if b_short else (ecell, bcell)
        j, miss = 0, []
        for item in long_:
            if j < len(short) and slot_cmp(*((short[j], item) if b_short else (item, short[j])))[0] < 2:
                j += 1
            else:
                miss.append(" 또는 ".join(item) if b_short else item)
        if j == len(short):
            out.append(("책자의 독서는 모두 엔진에 있다. 엔진에만 있는 것: " if b_short else "엔진의 독서는 모두 책자에 있다. 책자에만 있는 것: ") + ", ".join(miss))
    else:
        same = [i for i, (b, labels) in enumerate(zip(bcell, ecell)) if slot_cmp(b, labels)[0] < 2]
        if same and len(same) < len(bcell):
            diff = [i for i in range(len(bcell)) if i not in same]
            out.append("다른 자리: " + ", ".join(f"{bcell[i]} ↔ {' 또는 '.join(ecell[i])}" for i in diff))
        # 판정은 그대로 「다름」이다. 숫자 사이의 공백을 붙여야 같아지는 칸을 알려만 준다(좁은 칸에서 숫자 가운데 줄이 바뀐 조판)
        glued = [re.sub(r"(?<=\d)\s+(?=\d)", "", b) for b in bcell]
        if glued != bcell and cell_cmp(glued, ecell)[0] < 2:
            out.append("책자의 숫자 사이 공백을 붙이면 같다(책자에서 숫자 가운데 줄이 바뀌었을 수 있다)")
    return out


# ── 대조 ─────────────────────────────────────────────────────────────────────────────────────────────
CLASSES = ("같음", "표기만", "다름", "책자에 없음", "못 읽음", "엔진 없음")
years = sorted({r["booklet"] for r in booklet})
total = {y: collections.Counter() for y in years}
days = collections.Counter(r["booklet"] for r in booklet)
by_kind = {y: collections.defaultdict(collections.Counter) for y in years}
why_count = {y: collections.Counter() for y in years}
rows = []        # 보고서의 줄
for r in sorted(booklet, key=lambda r: (r["booklet"], r["date"])):
    y, d, e = r["booklet"], r["date"], engine.get(r["date"])
    notes = r.get("notes") or {}
    for key, ko in PRAYERS:
        rec = {"y": y, "date": d, "prayer": ko, "page": r.get("page"), "b": r.get(key), "eve_name": notes.get("eve") if key == "evening" else None,
               "note": notes.get(key + "_cell"), "flags": r.get("flags") or [], "raw": r.get("raw")}
        if not e or e.get("error"):
            rec.update(cls="엔진 없음", wd="", row=None, kind="줄 없음", e=[], why=[], clue=[])
        else:
            ec = ecell_of(e[key])
            rec.update(wd=WD[e["weekday"]], row=e[key]["row"], kind=row_kind(e[key]["row"]), e=ec, eve=e[key]["eve"], why=[], clue=[])
            if rec["b"] is None:
                rec["cls"] = "못 읽음"
                rawt = {t_space(a) for s in (rec["raw"] or []) for a in split_alts(s)}
                rec["clue"] = ["엔진의 독서가 그날의 독서 줄에 " + ("모두 있다" if all(t_space(a) in rawt for labels in ec for a in labels) else "다 있지는 않다")]
            elif not rec["b"]:
                rec["cls"] = "책자에 없음"
            else:
                lv, why, note = cell_cmp(rec["b"], ec)
                rec["cls"] = CLASSES[lv]; rec["why"] = why
                if lv == 2:
                    rec["clue"] = ([note] if note else []) + clues(rec["b"], ec, d, key)
                    if rec["eve_name"]:
                        rec["clue"].append(f"책자에 전야 이름 「{rec['eve_name']}」")
        total[y][rec["cls"]] += 1
        by_kind[y][rec["kind"]][rec["cls"]] += 1
        for w in rec["why"]:
            why_count[y][w] += 1
        rows.append(rec)


# ── 보고서 ───────────────────────────────────────────────────────────────────────────────────────────
def btext(rec):
    if rec["b"] is None:
        return "(못 읽음) " + " / ".join(rec["raw"] or [])
    return " / ".join(rec["b"]) if rec["b"] else f"(없음{': ' + rec['note'] if rec['note'] else ''})"


L = ["# 「전례독서」 책자와 성무일과 엔진 대조(아침기도, 저녁기도)", "",
     f"책자 {', '.join(f'{y}년({days[y]}일)' for y in years)}. 칸은 날짜마다 아침기도와 저녁기도 둘이다.", "",
     "## 집계", "", "| 책자 | 칸 | " + " | ".join(CLASSES) + " |", "|---|---|" + "---|" * len(CLASSES)]
for y in years:
    L.append(f"| {y} | {sum(total[y].values())} | " + " | ".join(str(total[y][c]) for c in CLASSES) + " |")
L.append(f"| 합계 | {sum(sum(t.values()) for t in total.values())} | " + " | ".join(str(sum(total[y][c] for y in years)) for c in CLASSES) + " |")
L += ["", "표기만 다른 칸에서 필요했던 것(한 칸에 여럿일 수 있다):", ""]
for y in years:
    L.append(f"- {y}: " + (", ".join(f"{k} {v}" for k, v in why_count[y].most_common()) or "없음"))
L += ["", "### 엔진이 고른 줄의 종류별", "", "| 책자 | 줄의 종류 | 칸 | " + " | ".join(CLASSES) + " |", "|---|---|---|" + "---|" * len(CLASSES)]
for y in years:
    for k in KINDS:
        c = by_kind[y].get(k)
        if c:
            L.append(f"| {y} | {k} | {sum(c.values())} | " + " | ".join(str(c[x]) for x in CLASSES) + " |")

L += ["", "## 다른 칸", "", "쪽은 책자 PDF의 쪽이다.", "", "| 책자 | 쪽 | 날짜 | 요일 | 기도 | 책자 본문 | 엔진 본문 | 엔진 줄 | 단서 |", "|---|---|---|---|---|---|---|---|---|"]
for rec in rows:
    if rec["cls"] == "다름":
        L.append(f"| {rec['y']} | {rec['page']} | {rec['date']} | {rec['wd']} | {rec['prayer']} | {btext(rec)} | {etext(rec['e'])} | `{rec['row']}` | {' · '.join(rec['clue'])} |")

L += ["", "## 책자에 없는 칸과 못 읽은 칸", "", "| 책자 | 날짜 | 요일 | 기도 | 판정 | 책자 | 엔진 본문 | 엔진 줄 | 단서 |", "|---|---|---|---|---|---|---|---|---|"]
for rec in rows:
    if rec["cls"] in ("책자에 없음", "못 읽음", "엔진 없음"):
        L.append(f"| {rec['y']} | {rec['date']} | {rec['wd']} | {rec['prayer']} | {rec['cls']} | {btext(rec)} | {etext(rec['e'])} | `{rec['row']}` | {' · '.join(rec['clue'] + rec['flags'])} |")

L += ["", "## 전야 이름과 전야의 줄", "",
      "엔진이 저녁기도에 전일이나 전야의 줄을 고른 날과 책자가 전야 이름을 적은 날을 견준다(2027년 책자는 칸에 [… 전야]로, 2025년과 2026년은 그날의 이름들 사이에 적는다).",
      "아래 표는 둘이 어긋나는 날(한쪽에만 전야가 있다)과 전야의 줄이 같지 않은 날이다. 12월 24일은 책자가 전야 이름을 적지 않는다.", ""]
for y in years:
    ev = [rec for rec in rows if rec["y"] == y and rec["prayer"] == "저녁" and rec.get("eve")]
    c = collections.Counter(rec["cls"] for rec in ev)
    L.append(f"- {y}: 엔진의 전야 저녁 {len(ev)}칸 — " + ", ".join(f"{k} {v}" for k, v in c.items()))
L += ["", "| 책자 | 날짜 | 요일 | 책자의 전야 이름 | 엔진 줄 | 판정 |", "|---|---|---|---|---|---|"]
for rec in rows:
    if rec["prayer"] == "저녁" and (bool(rec["eve_name"]) != bool(rec.get("eve")) or (rec.get("eve") and rec["cls"] not in ("같음", "표기만"))):
        L.append(f"| {rec['y']} | {rec['date']} | {rec['wd']} | {rec['eve_name'] or '(없음)'} | `{rec['row']}` | {rec['cls']} |")

L += ["", "## 표기만 다른 칸", "", "| 책자 | 날짜 | 기도 | 책자 본문 | 엔진 본문 | 다른 표기 |", "|---|---|---|---|---|---|"]
for rec in rows:
    if rec["cls"] == "표기만":
        L.append(f"| {rec['y']} | {rec['date']} | {rec['prayer']} | {btext(rec)} | {etext(rec['e'])} | {', '.join(rec['why'])} |")

L += ["", "## 파서가 따로 표시한 날", ""]
seen_flag = set()
for rec in rows:
    if rec["flags"] and (rec["y"], rec["date"]) not in seen_flag:
        seen_flag.add((rec["y"], rec["date"]))
        L.append(f"- {rec['y']} 책자 {rec['date']}: {'; '.join(rec['flags'])}")
open(OUT, "w", encoding="utf8").write("\n".join(L) + "\n")

for y in years:
    print(f"{y}년 책자 {days[y]}일 {sum(total[y].values())}칸: " + ", ".join(f"{c} {total[y][c]}" for c in CLASSES if total[y][c]))
print(f"다른 칸 {sum(t['다름'] for t in total.values())}개 → {OUT}")
for rec in rows:
    if rec["cls"] == "다름":
        print(f"  {rec['y']} {rec['date']} {rec['wd']} {rec['prayer']}: 책자 {btext(rec)} | 엔진 {etext(rec['e'])} | {rec['row']}")
