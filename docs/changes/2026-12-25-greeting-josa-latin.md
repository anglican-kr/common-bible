---
pr: 1189
date: 2026-12-25
branch: feat/greeting-josa-1188
title: "feat: 인사말에서 「님」을 빼고 이름의 끝소리로 조사를 고름"
---

## 요약

홈의 인사말을 「주님께서 요한님과 함께」에서 「주님께서 요한과 함께」로 바꿨다(이슈 #1188). 이름 뒤의 「님」을 빼고, 조사(과, 와)는 이름의 끝소리로 고른다(`home.js`의 `josaOf`).

- 한글 음절로 끝나면 받침으로 고른다(「요한과」, 「마리아와」, ㄹ 받침도 「바실과」).
- 로마자로 끝나면 끝소리를 짐작한다. l, m, n, ng와 소리 나지 않는 e 앞의 l, m, n은 「과」(「John과」, 「Jane과」), 모음과 그 밖의 자음은 「와」(「Maria와」, 「David와」).
- 숫자로 끝나면 한국어로 읽은 소리로 고른다(0, 1, 3, 6, 7, 8은 「과」, 2, 4, 5, 9는 「와」).
- 끝의 문장 부호, 기호, 그림 문자는 건너뛰고 그 앞 글자로 고른다. 다른 문자 체계의 글자이거나 남는 글자가 없으면 「와」다.

줄바꿈과 "비둘기가 있을 때 한 줄에 들어가지 않으면 비둘기를 숨김"(#1176)은 그대로다.

## 확정 · 근거

- **사용자 결정(2026-12-25, PM이 전함).** 실제 아이폰(3.0.0.88)에서 「주님께서 ○○님과 함께」를 보고, 「주님」과 「○○님」이 둘 다 높임이라 이름 뒤의 「님」을 빼기로 했다. 한글이 아닌 이름은 PM이 낸 네 안(끝소리를 짐작, 한글이 아닐 때만 「님과」, 「과」로 통일, 이름을 뺌) 가운데 끝소리를 짐작하는 안을 골랐다. 틀리는 이름이 있다는 것(Jacob)을 알고 받아들였다. 2026-12-24의 「모든 이름에 「님과」」 결정을 바꾼 것이다. 바뀐 차례와 버린 안은 ADR-090 「검토한 대안」에 적었다.
- **로마자 규칙의 세부(사용자에게 보인 네 규칙 안에서 정함).** 대소문자는 가리지 않는다. 발음 구별 부호는 떼고 본다(「José」의 끝은 e라 「와」, 「Belén」의 끝은 n이라 「과」). y는 모음처럼 「와」다(자음으로 보아도 「와」라 결과가 같다). 끝의 로마자 낱말만 보므로 「Joshua Kim」은 「Kim」의 m으로 「과」다. 판단하기 전에 유니코드 NFKC로 전각 글자와 숫자를 반각으로 바꾼다.
- **PM이 정한 처음 값(사용자 확인 대기).**
  - 끝의 문장 부호, 기호, 그림 문자, 공백은 건너뛴다. 「요한 (홍길동)」은 「동」으로 「과」, 「Joshua K.」는 K로 「와」, 「요한🙏」은 「한」으로 「과」다. 건너뛰지 않고 고정한 조사를 쓰면 「요한🙏와」처럼 앞의 이름과 어긋난다.
  - 다른 문자 체계(한자, 가나, 키릴 문자, 한글 낱자)와 남는 글자가 없는 이름은 「와」다. 영어 이름과 세례명 모두 「와」를 받는 이름이 더 많다(영어 이름 64개 중 41개, 세례명 112명 중 78명).
- **넣지 않은 세부.** 짧은 모음 뒤의 p, t, k를 「과」로 보면(외래어 표기법 제3장 제1절 제1항, 「Philip과」, 「Patrick과」, 「Margaret과」) 영어 이름 64개 중 62개가 맞는다. 사용자에게 보인 규칙이 넷이었고 규칙을 늘리지 않기로 해 넣지 않았다(ADR-090 「검토한 대안」에 재검토 조건과 함께 적었다).
- **세례명은 모두 한글 음절로 끝난다.** `release/3.0`이 가리키는 데이터(67f6786)의 112명 모두 한글 음절로 끝나고, 공백, 괄호, 숫자, 로마자가 없다. 한글이 아닌 끝 글자는 앱 안의 이름과 Google 계정의 이름에서만 나온다.
- **줄바꿈을 다시 쟀다.** 「님」이 빠져 한 글자 짧다. headless Chromium으로 폭 390px과 320px, 글자 16-24px에 요한, 마리아, 그레고리, 바르톨로메오, Maria, Maria Goretti, 이름 없음을 실제 경로(앱 안의 이름을 저장하고 프로필 변경 알림)로 넣어 쟀다.
  - 기본 글자(18px), 폭 390px에서는 Maria Goretti 말고 모두 비둘기와 함께 한 줄이다.
  - 세 줄은 폭 320px, 글자 24px의 바르톨로메오뿐이다. 22px에서는 이제 두 줄이다.
  - 프로필 단추는 줄 수와 관계없이 글의 세로 가운데에 있다(차이 0px).

## 끝소리 짐작의 정확도

맞는 조사는 그 이름을 외래어 표기법으로 읽은 소리로 정했다. 읽기는 Claude가 적었고 이름마다 국립국어원 용례와 대조하지는 않았다. 수는 `josaOf`를 그대로 실행해 셌다.

| 이름 | 수 | 맞음 | 틀림 |
| --- | --- | --- | --- |
| 흔한 영어 세례명 | 64 | 58개(90%) | Philip(필립), Patrick(패트릭), Dominic(도미닉), Jacob(제이컵), Isaac(아이작), Margaret(마거릿) |
| 로마자로 적은 한국 이름(성 또는 이름) | 30 | 29개(96%) | Park(박) |
| 비교: 「과」로 통일 | 64 / 30 | 23개(35%) / 20개(66%) | |
| 비교: 「와」로 통일 | 64 / 30 | 41개(64%) / 10개(33%) | |

- 영어 세례명 64개: John, Paul, Peter, James, Andrew, Philip, Thomas, Matthew, Mark, Luke, Stephen, Michael, Gabriel, Raphael, David, Daniel, Samuel, Joseph, Benedict, Francis, Patrick, Dominic, Augustine, Gregory, Martin, Anthony, Simon, Timothy, Christopher, Nicholas, George, Edward, William, Jacob, Isaac, Elijah, Joshua, Jude, Bede, Barnabas, Bartholomew, Julian, Mary, Maria, Anne, Elizabeth, Margaret, Catherine, Teresa, Monica, Cecilia, Agnes, Lucy, Clare, Joan, Helen, Grace, Ruth, Sarah, Hannah, Rebecca, Martha, Agatha, Hilda.
- 로마자로 적은 한국 이름 30개: Kim, Lee, Park, Choi, Jung, Kang, Cho, Yoon, Jang, Lim, Han, Oh, Seo, Shin, Kwon, Hwang, Ahn, Song, Hong, Yoo, Minjun, Seoyeon, Jiwoo, Hyunwoo, Jisoo, Eunji, Sungmin, Yejin, Dohyun, Haeun.
- 틀리는 이름은 철자만 보고는 받침을 알 수 없는 것이다(짧은 모음 뒤의 p, t, k, 읽을 때 받침이 되는 b와 c, r 뒤의 k).
- 같은 철자를 교회식으로 읽으면 맞는 조사가 달라지는 이름이 있다(Philip 필립보 「와」, Paul 바울로 「와」, Joseph 요셉 「과」). 어느 규칙도 이것은 맞추지 못한다. 프로필 편집에서 이름을 한글로 적으면 맞는다.

## 릴리스 노트의 재료

- 홈 맨 위의 인사말이 「주님께서 ○○와 함께」로 바뀌었습니다. 이름에 맞게 「과」와 「와」를 골라 씁니다.

## 검증

- `node --test tests/unit/*.test.js`(3554개)와 `npm run typecheck` 통과. `josaOf`의 새 유닛은 한글의 받침(ㄹ 받침, 음절 범위의 처음과 끝, 풀어 쓴 낱자), 로마자의 규칙마다(알고 받아들인 오류 Jacob 포함), 대소문자, 전각, 발음 구별 부호, 숫자 0-9와 여러 자리 수, 건너뛰는 끝 글자, 다른 문자 체계, 빈 이름을 본다.
- e2e: 인사말을 보는 파일(`test_home.py`, `test_profile_menu.py`, `test_drive_sync.py`의 프로필 시험)의 기대값을 고쳤다. 비둘기를 숨겨 한 줄이 되는 예와 글자 크기를 바꾸는 시험은 바르톨로메오에 폭 390px, 글자 18px과 20px로 옮겼다. `test_home.py`와 `test_profile_menu.py` 전체, `test_drive_sync.py`의 프로필 시험 넷이 통과했다(97개).

## 갱신한 문서

- `docs/decisions/090-home-tab-and-navigation.md` §5: 문구, 조사의 규칙, PM이 정한 처음 값. 「검토한 대안」에 바뀐 차례와 버린 안 넷.
- `docs/decisions/094-profile-name-photo-and-sync.md` §7, `docs/topics/routing.md` 「홈과 탭」, `docs/design/redesign-screens.md` 「인사말의 문구」: 예의 문구.
- `DESIGN.md` 「인사말 줄」: 세 줄이 되는 글자 크기.

## 리뷰 반영

- PR 뒤 `/code-review high --fix --include-pre-existing` 1회차에서 고칠 것이 나오지 않았다. 리뷰에서 특이한 끝 글자(로마 숫자 「Ⅱ」, 키캡 그림 문자 「1️⃣」, 「ß」, 전각 공백, 폭 없는 공백, 이음표가 든 이름, 둥근 아포스트로피)를 `josaOf`에 넣어 보고 모두 오류 없이 규칙대로 고르는 것을 확인했다.
