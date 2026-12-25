# 시험용 그림(합성)

독서 통계의 e2e(`tests/e2e/test_reading_stats.py`)가 `/data/art.json`, `/data/art/<식별자>.json`의 대답으로 쓰는 합성 그림이다. 실제 그림은 공개 저장소에 두지 않는다(ADR-102 §6). 형식은 설계 `docs/design/reading-grid.md` §8과 같다.

- `1111aaaa2222bbbb.json`: 처음 받는 그림(`first`). 줄마다 색상이 도는 가로 띠다.
- `3333cccc4444dddd.json`: 두 번째 그림. 8칸마다 두 색이 바뀌는 격자 무늬다.

두 그림 모두 칸의 밝기가 가운데쯤이라 두 테마의 가림 색(`#e6e2da`, `#000000`)과 구별된다.
