# 랩실 · 거래실

조건을 골라 과거 장을 모의투자처럼 하루씩 재생하는 전략 시험 웹(랩실)과, 고른 전략을 매일 굴리는 곳(거래실).

## 구조

```
scripts/lab-pack.mjs        (저장소 루트) 10년 가격 캐시 → lab/public/data/ 해마다 한 파일(gzip)
lab/src/engine/             계산 엔진. 브라우저와 Node 둘 다에서 돌아요
  data.ts                   데이터 묶음 읽기, 날짜·종목으로 값 찾기
  engine.ts                 조건 → 후보 → 9일 대회(브레이크 4단계, 비용) — hackathon-strategies.mjs 의 contest()와 같은 규칙
  stats.ts                  모든 시작일로 돌리기, 무작위 9팀 대비 1등 확률
  grade.ts                  종목 성적표(임시 계산식)
lab/src/lab/                랩실 화면(재생, 조건 시트, 전체 시험, 성적표)
lab/src/trade/              거래실 화면 + broker/ (종이 매매 / 키움 모의 자리 / 실전 잠금)
lab/scripts/validate.ts     엔진 숫자가 전략 조사(data/eval/hackathon/strategies.json)와 맞는지
lab/scripts/shots.mjs       화면 캡처(Actions)
```

- 데이터: `.github/workflows/lab-pack.yml` 이 이 브랜치에 push 할 때 묶음을 새로 만들고 검증 결과를 `data/eval/lab/validate.md` 에 남겨요.
- 화면 확인: `.github/workflows/lab-ui.yml` 이 폰·PC 크기로 찍어 `data/eval/lab/screens/` 에 남겨요.
- 배포: Cloudflare Worker 정적 파일(`wrangler.jsonc`). 아직 배포하지 않았어요.

## 지키는 것

- AI 판단 모드는 자리만 있어요. AI API 비용이 드는 실행은 없어요.
- 키움 앱키·시크릿·계좌번호는 저장소와 브라우저에 두지 않아요. 붙일 때 Worker 비밀값(`wrangler secret put`)으로만 넣어요.
- 해커톤은 실전 계좌 연동 시 실격이에요. 실전 주문 코드는 이 폴더와 해커톤 제출 코드에 넣지 않고 따로 만들어요.

## 로컬

```
npm ci
npm run dev        # lab/public/data 가 있어야 해요
npm run validate -- public/data ../data/eval/hackathon/strategies.json
```
