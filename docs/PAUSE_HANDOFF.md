# 쉬는 동안 그노몬 (2026-11-18 ~ 다시 구독할 때까지)

**결론부터:** 그노몬은 쉬는 동안에도 혼자 돌아가요. 매일 데이터를 모으고, 이미 낸 판단을 채점하고, 사이트를 다시 만들어요. **AI는 11/17부터 꺼서 비용은 0원이에요** (11/9 한서 결정). 새 위원회 판단과 시장 해설은 쉬어요. 로그인과 알림은 계속 쉬어요. Claude 구독이 없어도 한서가 GitHub 설정 화면에서 켜고 끌 수 있어요.

- 정리한 날: 2026-11-09 (스레드 "구독 해지 전 그노몬 정리 계획")
- 한서는 11/18에 Claude 구독을 해지하고, 여유가 생기면 내년쯤 다시 구독해요.
- 11/10에 하기로 한 일(gnomon.kr 도메인, X 키 재발급·크레딧 등)은 예산 때문에 모두 취소했어요.

## 1. 혼자 돌아가는 것과 비용

| 무엇 | 언제 | 어디서 | 비용 |
|---|---|---|---|
| 매일 실행 (데이터 수집 → 위원회 → 채점 → 사이트) | 18:30 KST (Worker가 시작), 예비 21:13·23:43 KST | GitHub Actions `daily.yml` | 공개 저장소라 무료 |
| AI 위원회·시장 리포트·뉴스 요약 | 매일 실행 안에서 | Anthropic API | **0달러 (꺼짐)**: `daily.yml`이 변수 `GNM_AI_BUDGET_USD`가 없으면 0을 넘겨요. 11/17에 API 크레딧도 다 떨어졌어요. 켜 둘 때는 월 35달러 상한이었어요 (10월 31.7달러, 11/1–9 13.9달러) |
| 사이트 | 항상 | GitHub Pages | 무료 |
| API 서버 (gnm-api), 10분마다 장중 검사, 저녁 알림 | 항상 | Cloudflare Workers + D1 + Queues | 무료 요금제 안 |
| SNS 자동 게시 | 매일 실행 뒤, 08:10 KST | `promo-post.yml` | 무료. 11/11부터 검수 없이 바로 올라가요 (#326), 릴스는 꺼 둠. X는 크레딧이 없어 건너뛰어요 |
| 인스타 토큰 늘리기 | 월요일 09:20 KST | `promo-post.yml` | 무료 |
| 화면 점검 | 수동 | `audit.yml` | 무료 |

로그인·가입·알림·AI 질문은 **쉬는 중**이에요 (`ALPHA_PAUSE`, `src/report/wrapup.ts`). 원래 11/20에 자동으로 다시 열리게 돼 있었는데, 아무도 지켜보지 않을 때 열리지 않도록 끝나는 날을 2027-12-31로 미뤘어요. 운영자 계정만 들어갈 수 있어요.

## 2. 꺼 둔 것

- AI 위원회·시장 해설·뉴스 요약 (11/17부터, 비용 0원). 가격 데이터, 채점, 사이트는 계속 돌아요.
- Claude 예약 작업 (아침 오류 점검, 저녁 노션 점검, 월요일 주간 계획, 월간 모델 대결장): 11/17에 끔. 다시 구독하면 켜요 (아래 4번 5단계).
- X 자동 게시: X 크레딧이 없어서 X는 건너뛰어요 (#327, 402 = 건너뛰기).
- 도메인 gnomon.kr, 네이버 검색 등록: 취소. 사이트 주소는 그대로 https://hanul442.github.io/gnomon_analytics/ (구글 검색 등록은 끝나 있어요).

## 3. 한서가 직접 할 수 있는 것 (Claude 없이)

모두 GitHub 저장소 → Settings → Secrets and variables → Actions → **Variables**에서 해요.

| 하고 싶은 것 | 변수 | 값 |
|---|---|---|
| AI 다시 켜기 | `GNM_AI_BUDGET_USD` | 한 달 달러 (예: `15`). 다 쓰면 그달 나머지는 AI 해설만 쉬고 데이터·채점은 계속 |
| AI 위원회를 싼 모델로 | `GNM_COMMENTARY_MODEL` | `claude-sonnet-5-5` (Opus의 절반 값). 비우면 Opus |
| SNS 자동 게시 끄기 | `PROMO_POST` | `off` |

- **SNS**: AI가 꺼져 있으면 새 위원회 의견 카드가 비어요. 이상한 글이 올라가는 게 걱정되면 `PROMO_POST`를 `off`로 바꿔요.
- **Anthropic 사용 한도**: console.anthropic.com → Settings → Limits에서 월 사용 한도를 걸어 두면 코드 상한이 고장 나도 그 이상은 안 나가요. Claude 구독 해지와 API 요금은 **따로**예요. 구독을 끊어도 API 요금은 계속 나가요.
- **뭔가 깨졌을 때**: 사이트 데이터는 GitHub Actions → Daily report → Run workflow로 다시 돌릴 수 있어요. 빨간불이 며칠 이어져도 사이트는 마지막 성공한 날 그대로 보여요.
- **비상 정지**: Actions → Daily report → `···` → Disable workflow. AI 요금도 함께 멈춰요.

## 4. 다시 시작할 때 (새 Claude 세션에 이렇게 말하면 돼요)

> docs/PAUSE_HANDOFF.md 읽고 그노몬 다시 시작하자. 쉬는 동안 뭐가 깨졌는지부터 봐 줘.

새 세션이 할 일:
1. `daily.yml` 최근 실행, `data/status/last-run.json`의 `ok: false`, 열린 `run-alert` 이슈를 봐요.
2. `data/status/ai-usage.jsonl`로 쉬는 동안 쓴 AI 비용을 확인해요.
3. 인스타 토큰이 살아 있는지 (`promo-post.yml` 월요일 실행) 확인해요. 죽었으면 docs/SNS_AUTOPOST.md대로 다시 받아요.
4. AI를 다시 켜요: console.anthropic.com에서 크레딧을 충전하고 변수 `GNM_AI_BUDGET_USD`를 `35`로 넣어요.
5. 예약 작업 4개를 다시 켜요 (list_triggers로 찾기: 아침 오류 점검 `trig_01KfCM8WZCfv2Zv77bKDqDC4`, 저녁 계획 점검 `trig_01YFavehifZNwgXZ79PatXYm`, 월요일 주간 계획 `trig_01ShHtcpy8BUBQZdoVxEcmqa`, 월간 모델 대결장 `trig_013tmLDnwoDQ34n16YDAeWjC`). 노션 스프린트가 비어 있으면 월요일 작업이 새로 만들어요.
6. 베타를 열 날이 정해지면 `ALPHA_PAUSE.until`(`src/report/wrapup.ts`)을 그날로 바꾸고 안내 문구를 고쳐요.
7. 로드맵: docs/ROADMAP.md, docs/BETA_PLAN.md. 전역 2027-03-15 뒤에 사업자 등록·유사투자자문업 신고, 그 전엔 유료·광고 없음.

## 5. 쉬기 전 상태 (11/29 기준)

- 배포됨: #314 (배포 대기 25분), #315 (4.9.0), #326 (SNS 검수 없이 올림), #327 (X 402 건너뛰기), #322 (이 문서, 로그인 계속 쉼, AI 0).
- 안 나간 것: #321 오늘의 한 판 (G-338). AI가 꺼지면 고를 종목이 없어서 다시 시작할 때 AI와 함께 배포해요. #308은 #327과 같은 내용이라 닫아도 돼요. #251 모델 대결장은 그대로.
- 11/20~29 사이에 로그인이 열려 있었어요 (#322가 늦게 나감). 그동안 가입·알림이 있었는지는 운영 화면에서 봐요.

다음 마이그레이션 0019 (#321이 쓰면 0020), 다음 G번호 G-339.
