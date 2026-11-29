#!/usr/bin/env python3
"""「전례독서」 책자(pypdf 텍스트, extract.py 산출) → 날짜별 아침기도와 저녁기도 독서 JSON.
인자: <pdf 텍스트> <data/books.json> <출력 json> <책자의 해(2025, 2026, 2027)>.
출력은 날짜마다 {date, booklet(책자의 해), page(PDF 쪽), morning, evening}이고 칸은 인쇄된 차례(시편, 독서들)의 글 목록이다.
책자가 그 칸에 성무일과를 싣지 않았으면 빈 목록, 칸을 나누지 못했으면 null이고 그날의 독서 줄을 raw에 담는다. notes에는 책자가
적은 전야 이름(eve)과 빈 칸의 까닭을, flags에는 보통과 다르게 나눈 까닭을 적는다.

책자는 날마다 감사성찬례, 아침기도, 저녁기도 세 칸을 차례로 싣는다. pypdf 텍스트에는 칸의 경계가 없어서 줄의 구조로 나눈다.
보통 날은 독서 줄을 뒤에서부터 읽어 마지막 「시편」 묶음을 저녁기도, 그 앞 「시편」 묶음을 아침기도로 보고, 그 앞(감사성찬례 칸)이
복음으로 끝나는지 확인한다(성지주일이나 부활밤처럼 감사성찬례 칸에 시편이 여럿이어도 뒤의 두 묶음은 그대로다). 「또는」으로 이은
줄과 숫자만 있는 이어짐 줄은 앞 독서에 붙인다. 붙일 때는 공백 하나로 잇고(붙임표나 쌍점에서 줄이 바뀐 「42:1-」 + 「5」만 그대로
잇는다) 글자는 고치지 않는다. 숫자 가운데에서 줄이 바뀐 경우(「138, 1」 + 「39:1-18」)도 공백으로 이으므로 compare_office.py에서
「다름」으로 남는다.

해마다 다른 곳:
- 책자의 범위. 첫날은 전해의 대림 1주일이고 끝날은 2025년 책자가 12월 27일, 2026년이 12월 26일, 2027년이 12월 31일이다.
  그래서 2025년 11월 30일부터 12월 27일까지는 두 책자에 모두 있다.
- 날짜 줄. 2027년은 「30 월 [홍] 이름」, 주일은 숫자만 있는 줄이다. 2025년과 2026년은 쪽 가장자리의 달이 붙기도 하고(「12월 1」,
  「12월8」) 평일 대축일을 「6 공현대축일 [백]」, 「25」처럼 요일 없이 적는다. 성주간과 재의 수요일 뒤는 세 해 모두
  「14 성주간」 다음 줄이 「월요일 [홍]」이다.
- 칸 표식. 2027년은 12월 24일, 성탄, 성 토요일에 [감사성찬례] [아침기도] [저녁기도]를 찍고 전야 이름을 저녁기도 칸에
  [공현일 전야]처럼 적는다. 2025년과 2026년은 표식이 없고 전야 이름이 그날의 이름들 사이에 있다.
- 2025년과 2026년의 12월 24일은 저녁기도 칸에 성탄밤 성찬례를, 성 토요일은 부활밤 예식을 싣는다(저녁기도 없음).
  12월 25일은 텍스트가 아침기도, 저녁기도, 성탄 새벽, 성탄 낮의 차례로 나오는 쪽이 있다. 이 날들은 독서 줄의 차례를 정규식으로
  확인한 뒤에만 나누고, 어긋나면 그날을 「못 읽음」으로 남긴다.

텍스트만으로 알 수 없는 것. pypdf는 글을 PDF에 담긴 차례로 내는데, 드물게 그 차례가 칸의 차례와 다르다(2026년 책자의
2월 2일은 저녁기도, 감사성찬례, 아침기도의 차례다). 독서 줄이 시편으로 시작하거나 감사성찬례 칸이 복음으로 끝나지 않으면 그런 날로
보고 「못 읽음」으로 남긴다. PDF의 글자 좌표로 칸을 확인한 날만 CELL_ORDER에 적어 나눈다. 세 책자의 2,364칸을 좌표로 읽은 칸과
견주어 2,351칸이 그대로 같았고, 칸의 자리가 다른 행(12월 24일과 25일, 성 토요일 등)의 13칸은 좌표를 직접 보고 확인했다(2026-11-29).
좌표는 pypdf의 `visitor_operand_before`로 Tj와 TJ 연산의 자리를 읽었다. 책자 PDF가 바뀌면 좌표로 다시 확인해야 한다.

날짜가 밀리지 않게 하는 검사(하나라도 어긋나면 출력하지 않고 1로 끝난다):
- 날짜 줄은 「다음에 올 날짜와 요일」일 때만 받는다. 요일이 없는 줄은 바로 뒤 두 줄 안에 색 표기가 있어야 한다.
- 그 날짜의 달이 쪽 머리(「11월 / 12월 … 감사성찬례 아침기도 저녁기도」)의 달 가운데 하나여야 한다.
- 날짜는 첫날부터 하루씩 이어져야 하고, 달력의 마지막 쪽(제목 줄이 있는 마지막 쪽)까지 읽은 끝날이 12월 24일보다 앞이면 안 된다.
- 날짜 줄의 형식인 줄(요일은 따지지 않는다. 「7 화 …」, 「14 성주간」, 「6 공현대축일 [백]」, 숫자뿐인 줄 다음에 색 표기)이
  칸 안에 남아 있으면 안 된다. 받지 못한 날짜 줄이 그 앞에 있다는 뜻이다.

책자는 외부 파일이므로 `python3 -I`로 돌리고, 책자의 글을 저장소에 옮기지 않는다."""
import re, json, sys, datetime as dt

if len(sys.argv) != 5 or not sys.argv[4].isdigit():
    sys.exit("사용: python3 -I tools/booklet/parse_booklet_office.py <pdf 텍스트> <data/books.json> <출력 json> <책자의 해>")
SRC, BOOKS_JSON, DST, YEAR = sys.argv[1], sys.argv[2], sys.argv[3], int(sys.argv[4])

# 책 이름: books.json의 약자에 책자와 기도서가 쓰는 약자(사무상, 열왕하 …)를 더한다
BOOKS = {b["short_name_ko"] for b in json.load(open(BOOKS_JSON, encoding="utf8"))} | {
    "사무상", "사무하", "열왕상", "열왕하", "역대상", "역대하", "마카상", "마카하"}
GOSPELS = {"마태", "마르", "루가", "요한"}
WD = "월화수목금토일"
COLOR = re.compile(r"\[[녹백자홍](?:/[녹백자홍])*\]")
LUNAR = re.compile(r"\(\d{1,2}\.\d{1,2}\)")                       # 월요일마다 적는 음력 날짜
MARK = re.compile(r"\[[^\]\d][^\]]*\]")                            # [아침기도] [공현일 전야] — 숫자로 여는 [127]은 선택 시편
# 책 이름 뒤에 숫자가 와야 독서다(「사도 성 요한 (복음사가)」는 이름). 책 이름 뒤에 잘못 찍힌 쌍점(「히브: 4:1-10」)은 받는다
REF_START = re.compile(r"(?<![가-힣\d])(\d?[가-힣]+):? ?(?=[(\[]?\d)")
DANGLING = re.compile(r"(?<![가-힣\d])(\d?[가-힣]+)$")              # 「1고린 12:27-13:13 마태」 + 다음 줄 「18:21-35」
CONT = re.compile(r"[\d\s:,\-()\[\]상하중]+")                       # 이어짐 줄: 숫자와 구분자, 반절 표시뿐인 줄
HEADER = lambda l: "감사성찬례" in l and "아침기도" in l and "저녁기도" in l


def advent1(y):
    """그해의 대림 1주일(11월 27일부터 12월 3일 사이의 주일) — 책자의 첫날이다."""
    d = dt.date(y, 11, 27)
    while d.weekday() != 6:
        d += dt.timedelta(days=1)
    return d


START = advent1(YEAR - 1)


def book_of(ref):
    return re.match(r"\d?[가-힣]+", ref).group(0)


def kind_of(ref):
    """독서 줄의 종류 — P 시편, G 복음, R 그 밖."""
    b = book_of(ref)
    return "P" if b == "시편" else ("G" if b in GOSPELS else "R")


def ref_starts(l, nxt):
    """한 줄 안에서 독서가 시작하는 자리들. 줄 끝에 책 이름만 남고 다음 줄이 숫자로 시작하면 그 자리도 넣는다."""
    out = [m.start() for m in REF_START.finditer(l) if m.group(1) in BOOKS]
    m = DANGLING.search(l)
    if m and out and m.group(1) in BOOKS and m.start() > out[-1] and re.match(r"\d", nxt):
        out.append(m.start())
    return out


def is_ref_line(l):
    return ref_starts(l, "")[:1] == [0]


def rejoin_splits(lines):
    """pypdf가 낱말 가운데서 줄을 바꾼 경우를 붙인다(parse_booklet_2027.py와 같은 규칙) — 「… 또는 요」+「한 20:19-23」,
    「… 12-22 또」+「는 창세 22:1-14」. 앞줄 끝의 한글 조각과 다음 줄 첫 토막을 이으면 책 이름이나 「또는」이 될 때만 잇는다."""
    out, i = [], 0
    while i < len(lines):
        cur = lines[i]
        if i + 1 < len(lines):
            m1 = re.search(r"(?<![가-힣\d])(\d?[가-힣]{1,2})$", cur)
            m2 = re.match(r"^([가-힣]{1,2})( \d| [가-힣]+ \d)", lines[i + 1])
            if m1 and m2 and (m1.group(1) + m2.group(1) in BOOKS or m1.group(1) + m2.group(1) == "또는"):
                out.append(cur + lines[i + 1]); i += 2; continue
        out.append(cur); i += 1
    return out


# ── 1. 줄 정리와 날짜 블록 ────────────────────────────────────────────────────────────────────────────
raw = [re.sub(r"[\s\u200b]+", " ", l).strip() for l in open(SRC, encoding="utf8")]   # \s는 줄바꿈 없는 공백(U+00A0)과 전각 공백도 잡는다
try:
    first = next(i for i, l in enumerate(raw) if HEADER(l))
except StopIteration:
    sys.exit("칸 제목 줄(감사성찬례 아침기도 저녁기도)을 찾지 못했다 — 책자 텍스트가 맞는지 확인할 것")
# 달력의 첫 쪽은 제목 줄보다 앞에서 시작할 수 있다(쪽 표식부터 읽는다)
while first > 0 and not raw[first].startswith("===== PAGE"):
    first -= 1


def noise(l):
    """쪽 번호, 조판 파일 이름, 쪽 가장자리의 달 이름(「1월」. 「1 월」은 1일 월요일의 날짜 줄이라 지우지 않는다)."""
    return (not l or "indd" in l or re.fullmatch(r"(- ?\d+ ?- ?)+", l) is not None or re.fullmatch(r"\d{1,2}월", l) is not None)


def head_of(l, nxt, nxt2, exp):
    """l이 날짜 exp의 날짜 줄이면 그 줄에 붙은 나머지 글(없으면 빈 목록)과 함께 먹은 줄 수, 아니면 None."""
    m = re.fullmatch(r"(?:\d{1,2} ?월 ?)?(\d{1,2})(?: (.*))?", l)
    if not m or int(m.group(1)) != exp.day:
        return None
    rest, wd = (m.group(2) or "").strip(), exp.weekday()
    if rest == "":
        # 숫자만 있는 줄(주일과 평일 대축일). 시편의 이어짐 줄(「98」)과 구별한다: 다음 줄이 독서나 숫자가 아니고 두 줄 안에 색 표기
        if is_ref_line(nxt) or re.match(r"[\d(\[]", nxt) or not (COLOR.search(nxt) or COLOR.search(nxt2)):
            return None
        return [], 1
    if nxt.startswith(WD[wd] + "요일") and not ref_starts(rest, ""):
        return [rest, nxt[3:].strip()], 2          # 「14 성주간」 + 「월요일 [홍]」, 「6 재의 수요일 후」 + 「목요일 [자]」
    wm = re.fullmatch(r"([월화수목금토일])(?: (.*))?", rest)
    if wm:
        return ([wm.group(2)] if wm.group(2) else [], 1) if wm.group(1) == WD[wd] else None
    if is_ref_line(rest) or re.match(r"[\d(\[]", rest):
        return None
    if COLOR.search(rest) or (wd == 6 and COLOR.search(nxt)):
        return [rest], 1                           # 「6 공현대축일 [백]」, 「29 성지주일」 + 「고난주일 [홍]」
    return None


def looks_like_date(l, nxt, nxt2):
    """l이 어느 날짜든 날짜 줄의 형식인가(요일은 따지지 않는다) — 칸 안에 남은 날짜 줄을 찾는 데 쓴다."""
    m = re.match(r"(?:\d{1,2} ?월 ?)?(\d{1,2})(?: |$)", l)
    if not m or not 1 <= int(m.group(1)) <= 31:
        return False
    # 2023년 1월의 같은 날부터 이레 간격이 아닌 달들을 돌면 요일 일곱이 모두 나온다(31일이 있는 달만 쓴다)
    same_day = [dt.date(y, mon, int(m.group(1))) for y in (2023, 2024, 2025) for mon in (1, 3, 5, 7, 8, 10, 12)]
    assert len({d.weekday() for d in same_day}) == 7
    return any(head_of(l, nxt, nxt2, d) is not None for d in same_day)


blocks, cur, exp, months, page, problems = [], None, START, set(), 0, []
i, n = first, len(raw)
while i < n:
    l = raw[i]
    if l.startswith("===== PAGE"):
        months = None                              # 쪽이 바뀌었다 — 이 쪽의 달은 제목 줄에서 다시 읽는다
        j = i + 1
        while j < n and not raw[j].startswith("===== PAGE"):
            if HEADER(raw[j]):
                months = {int(x) for x in re.findall(r"(\d{1,2}) ?월", raw[j])}
            j += 1
        if months is None:
            break                                  # 제목 줄이 없는 쪽 — 달력이 끝났다(뒤는 「성인 공통」 부록)
        page = int(re.search(r"\d+", l).group(0))
        i += 1; continue
    if noise(l) or HEADER(l):
        i += 1; continue
    rest = [x for x in raw[i + 1:i + 12] if not (noise(x) or HEADER(x) or x.startswith("===== PAGE"))]
    nxt, nxt2 = (rest + ["", ""])[:2]
    h = head_of(l, nxt, nxt2, exp)
    if h is not None and exp.month not in months:
        problems.append(f"{exp} 날짜 줄 후보 「{l}」: 이 쪽의 달 {sorted(months)}에 없는 달이라 받지 않았다")
        h = None
    if h is not None:
        cur = {"date": exp, "page": page, "lines": [x for x in h[0] if x]}
        cur["head"] = len(cur["lines"])
        blocks.append(cur)
        exp += dt.timedelta(days=1)
        if h[1] == 2:                              # 다음 줄(「월요일 [홍]」)까지 먹었다
            i += 1
            while noise(raw[i]) or HEADER(raw[i]) or raw[i].startswith("===== PAGE"):
                i += 1
        i += 1; continue
    if cur is not None:
        cur["lines"].append(l)
    i += 1

# 날짜 연속성 검사. 날짜 줄은 다음에 올 날짜일 때만 받았으므로 블록은 하루씩 이어진다. 책자의 끝날은 해마다 달라 미리 정하지 않는다.
# 달력의 마지막 쪽까지 읽었는데 날짜 줄처럼 보이는 줄이 칸 안에 남았으면 그 앞의 날짜 줄을 놓친 것이다
if not blocks or blocks[-1]["date"] < dt.date(YEAR, 12, 24):
    problems.append(f"날짜 블록 {len(blocks)}개 — {exp}의 날짜 줄을 찾지 못했다(끝날이 12월 24일보다 앞이다)")
for b in blocks:
    ls = b["lines"][b["head"]:] + ["", ""]          # 날짜 줄에 붙어 있던 글(이름, 첫 독서)은 빼고 본다
    for k, l in enumerate(ls[:-2]):
        if looks_like_date(l, ls[k + 1], ls[k + 2]):
            problems.append(f"{b['date']} 칸 안에 날짜 줄처럼 보이는 줄이 남았다: 「{l}」")
if problems:
    print("\n".join(problems), file=sys.stderr)
    sys.exit(f"{YEAR}년 책자: 날짜가 이어지지 않아 출력하지 않는다")
if blocks[-1]["date"].weekday() != 5 and blocks[-1]["date"] != dt.date(YEAR, 12, 31):
    # 세 책자는 토요일(2025년, 2026년)이나 12월 31일(2027년)에 끝난다. 마지막 날짜 줄을 놓치면 그날의 독서가 앞 날에 붙는다
    print(f"확인할 것: 끝날 {blocks[-1]['date']}이 토요일도 12월 31일도 아니다 — 마지막 날짜 줄을 놓쳤을 수 있다", file=sys.stderr)


# ── 2. 블록 → 토막(독서, 표식, 이름) ──────────────────────────────────────────────────────────────────
def tokenize(lines):
    """블록의 줄들을 [종류, 글] 토막으로. 종류는 ref(독서), mark([아침기도] 같은 표식), name(그 밖)."""
    toks = []
    lines = rejoin_splits([l for l in lines if not LUNAR.fullmatch(l)])

    def last_ref():
        return toks[-1] if toks and toks[-1][0] == "ref" else None

    def add_text(t):
        """독서가 아닌 글 한 토막 — 앞 독서의 이어짐(숫자뿐이거나 「또는」 뒤)이면 붙이고, 아니면 이름이다."""
        t = t.strip()
        if not t:
            return
        r = last_ref()
        if r and (CONT.fullmatch(t) or re.search(r"또 ?는$", r[1])):
            # 붙임표나 쌍점에서 줄이 바뀌었으면(「42:1-」 + 「5」) 그대로 잇고, 그 밖에는 공백 하나로 잇는다
            r[1] += ("" if re.search(r"\d[-:]$", r[1]) and re.match(r"\d", t) else " ") + t
        else:
            toks.append(["name", t])

    for idx, l in enumerate(lines):
        nxt = lines[idx + 1] if idx + 1 < len(lines) else ""
        if MARK.fullmatch(l) and not COLOR.fullmatch(l):
            toks.append(["mark", l]); continue
        if l.startswith("성지예식"):                # 성지주일 감사성찬례 칸의 안내 줄(「성지예식: 시편 118:1-2, 19-29, 루가 19:28-40」)
            toks.append(["name", l]); continue
        m = re.match(r"또 ?는(?: |$)", l)
        if m and last_ref():                       # 「또는 118」, 「또는 히브 4:14-16,」 — 앞 독서의 대안
            last_ref()[1] += " 또는"
            l = l[m.end():].strip()
            if not l:
                continue
        starts = ref_starts(l, nxt)
        if not starts:
            add_text(l); continue
        add_text(l[:starts[0]])
        for a, b in zip(starts, starts[1:] + [len(l)]):
            seg = l[a:b].strip()
            r = last_ref()
            if r and re.search(r"또 ?는$", r[1]):
                r[1] += " " + seg                  # 「… 또는」 뒤의 독서는 같은 자리의 대안이다
            else:
                toks.append(["ref", seg])
    return toks


def clean(t):
    return re.sub(r"\s+", " ", t).strip()


# 텍스트의 칸 차례가 보통(감사성찬례, 아침기도, 저녁기도)과 다른 날. pypdf 텍스트에는 칸의 자리가 없어서 이런 날은 어느 묶음이
# 어느 칸인지 텍스트만으로 알 수 없다. PDF의 글자 좌표로 칸을 확인한 날만 여기에 적고(확인 2026-11-29), 독서 줄의 차례가
# 적어 둔 차례와 맞을 때만 쓴다. 적지 않은 날은 「못 읽음」으로 남긴다.
CELL_ORDER = {
    (2026, "2026-02-02"): ("evening", "eucharist", "morning"),   # 주의 봉헌: 저녁기도 첫 줄이 이름 줄과 같은 높이라 먼저 나온다
    (2026, "2026-02-17"): ("eucharist", "evening"),              # 설날: 아침기도 칸이 비어 있다
}
CELL_SHAPE = {"eucharist": r"([RG]P[RG]*?G)", "morning": r"(P[RG]+?)", "evening": r"(P[RG]+?)"}


def split_cells(b):
    """블록 하나를 아침기도와 저녁기도 칸으로. 돌려주는 값: (morning, evening, notes, flags, raw). 못 읽으면 칸이 None이고
    raw에 그날의 독서 줄을 그대로 담는다."""
    toks = tokenize(b["lines"])
    names = [t for k, t in toks if k == "name"]
    marks = [t for k, t in toks if k == "mark"]
    notes, flags = {}, []
    eve = [t.strip("[]") for t in marks if t.endswith("전야]")] + [m.group(0) for t in names for m in [re.search(r"[가-힣 ]*[가-힣] 전야$", t)] if m]
    if eve:
        notes["eve"] = clean(eve[-1])
    refs = [t for k, t in toks if k == "ref"]
    sig = "".join(kind_of(t) for t in refs)
    unread = lambda why: (None, None, notes, [why], refs)

    # (가) 칸 표식이 있는 날(2027년의 12월 24일, 성탄, 성 토요일)
    if "[아침기도]" in marks or "[저녁기도]" in marks:
        cells, where = {"morning": [], "evening": []}, None
        for k, t in toks:
            if k == "mark":
                where = "morning" if t == "[아침기도]" else "evening" if t == "[저녁기도]" else (where if t.endswith("전야]") else None)
            elif k == "name" and "부활밤 예식" in t:
                where = None                       # 성 토요일 저녁기도 뒤에 찍힌 부활밤 예식의 독서는 저녁기도가 아니다
                notes["after_evening"] = "부활밤 예식"
            elif k == "ref" and where:
                cells[where].append(t)
        if "[성탄밤 성찬례]" in marks:
            notes["after_evening"] = "성탄밤 성찬례"
        return cells["morning"], cells["evening"], notes, ["칸 표식으로 나눔"], None

    # (나) 좌표로 차례를 확인해 둔 날
    order = CELL_ORDER.get((YEAR, b["date"].isoformat()))
    if order:
        m = re.fullmatch("".join(CELL_SHAPE[c] for c in order), sig)
        if not m:
            return unread(f"적어 둔 칸 차례({', '.join(order)})와 독서 줄의 차례({sig})가 맞지 않는다")
        cells = {c: refs[m.start(i + 1):m.end(i + 1)] for i, c in enumerate(order)}
        if "morning" not in cells:
            notes["morning_cell"] = "비어 있음"
        if "evening" not in cells:
            notes["evening_cell"] = "비어 있음"
        return cells.get("morning", []), cells.get("evening", []), notes, [f"좌표로 확인한 칸 차례({', '.join(order)})로 나눔"], None

    # (다) 2025년과 2026년 책자의 12월 25일: 텍스트가 아침기도, 저녁기도, 성탄 새벽, 성탄 낮의 차례로 나오는 쪽(좌표로 확인).
    #      2026년 책자의 2026년 12월 25일은 보통 차례라 (사)로 간다
    if any("성탄새벽" in t.replace(" ", "") for t in names) and sig.startswith("P"):
        m = re.fullmatch(r"(P[RG]+?)(P[RG]*?G)((?:RPRG){2})", sig)
        if not m:
            return unread(f"성탄: 독서 줄의 차례가 예상과 다르다({sig})")
        a, c = m.end(1), m.end(2)
        return refs[:a], refs[a:c], notes, ["성탄(아침기도, 저녁기도, 새벽, 낮의 차례)으로 나눔"], None

    # (라) 2025년과 2026년 책자의 12월 24일: 저녁기도 칸에 성탄밤 성찬례(좌표로 확인)
    if any(t.replace(" ", "").startswith("성탄밤") for t in names):
        m = re.fullmatch(r"([RPG]*G)(P[RG]+)(RPRG)", sig)
        if not m:
            return unread(f"성탄 전날: 독서 줄의 차례가 예상과 다르다({sig})")
        notes["evening_cell"] = "성탄밤 성찬례"
        return refs[m.start(2):m.end(2)], [], notes, ["저녁기도 칸은 성탄밤 성찬례"], None

    # (마) 2025년과 2026년 책자의 성 토요일: 「감사성찬례 없음」, 아침기도, 저녁기도 칸에 부활밤 예식
    if any("부활밤 예식" in t for t in names):
        k = next(i for i, (kd, t) in enumerate(toks) if kd == "name" and "부활밤 예식" in t)
        before = [t for kd, t in toks[:k] if kd == "ref"]
        if not re.fullmatch(r"P[RG]+", "".join(kind_of(t) for t in before)):
            return unread(f"성 토요일: 독서 줄의 차례가 예상과 다르다({sig})")
        notes["evening_cell"] = "부활밤 예식"
        return before, [], notes, ["저녁기도 칸은 부활밤 예식"], None

    # (바) 시편으로 시작하는 날: 감사성찬례 칸보다 성무일과 칸이 먼저 나왔다 — 어느 칸인지 텍스트로는 알 수 없다
    if sig.startswith("P"):
        return unread(f"칸의 차례가 보통과 다르다(독서 줄이 시편으로 시작한다: {sig})")

    # (사) 보통 날: 뒤에서부터 「시편」 묶음 둘. 그 앞(감사성찬례 칸)은 복음으로 끝나야 한다
    ps = [i for i, t in enumerate(refs) if kind_of(t) == "P"]
    if len(ps) < 2:
        return unread(f"시편 묶음이 둘이 안 된다({sig})")
    m0, e0 = ps[-2], ps[-1]
    morning, evening, shape = refs[m0:e0], refs[e0:], f"{sig[:m0]}|{sig[m0:e0]}|{sig[e0:]}"
    if not sig[:m0].endswith("G"):
        return unread(f"감사성찬례 칸이 복음으로 끝나지 않는다({shape}) — 칸이 빠졌거나 차례가 다르다")
    if not (2 <= len(morning) <= 4 and 2 <= len(evening) <= 4):
        return unread(f"칸의 독서 수가 보통과 다르다({shape})")
    # 칸 안에 끼인 이름(전야 이름은 빼고) — 독서 줄을 이름으로 잘못 읽었을 수 있다
    ref_pos = [i for i, (kd, t) in enumerate(toks) if kd == "ref"]
    inside = [t for i, (kd, t) in enumerate(toks) if kd != "ref" and i > ref_pos[m0] and not t.strip("[]").endswith("전야")]
    if inside:
        flags.append("칸 안에 독서가 아닌 줄: " + " / ".join(inside))
    return morning, evening, notes, flags, None


out, flagged, unread = [], [], []
for b in blocks:
    morning, evening, notes, flags, rawrefs = split_cells(b)
    rec = {"date": b["date"].isoformat(), "booklet": YEAR, "page": b["page"],
           "morning": None if morning is None else [clean(t) for t in morning],
           "evening": None if evening is None else [clean(t) for t in evening]}
    if notes:
        rec["notes"] = notes
    if flags:
        rec["flags"] = flags
        flagged.append(rec)
    if morning is None:
        rec["raw"] = [clean(t) for t in rawrefs]
        unread.append(rec["date"])
    out.append(rec)

json.dump(out, open(DST, "w", encoding="utf8"), ensure_ascii=False, indent=0)
print(f"{YEAR}년 책자: {len(out)}일({out[0]['date']}부터 {out[-1]['date']}까지), 못 읽은 날 {len(unread)}, 따로 표시한 날 {len(flagged)}", file=sys.stderr)
for r in flagged:
    print("  ", r["date"], "; ".join(r["flags"]), "→", r.get("raw") or f"{r['morning']} | {r['evening']}", file=sys.stderr)
