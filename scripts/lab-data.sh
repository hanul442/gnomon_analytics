#!/usr/bin/env bash
# 랩실 데이터 묶음을 Actions 캐시(.cache/eval)로 만들어요. 모든 랩실 워크플로가 같이 써요.
#   scripts/lab-data.sh <refresh: 1이면 오늘 목록·최근 봉을 받아 캐시를 갱신> <outDir>
set -euo pipefail
REFRESH="${1:-0}"; OUT="${2:-lab/public/data}"
flows() { ls .cache/eval/flows 2>/dev/null | wc -l; }
if [ ! -s .cache/eval/KOSPI.json ] || [ "$(flows)" -lt 50 ]; then
  [ -d dist ] || { npm ci --ignore-scripts --no-audit --no-fund && npm run build; }
  [ -s .cache/eval/KOSPI.json ] || node dist/cli/evalFetch.js --flowsTop 0
  [ "$(flows)" -ge 50 ] || node dist/cli/evalFetch.js --flowsTop 100 --flowsFrom 2020-01-01
fi
if [ "$REFRESH" = 1 ] || [ ! -s .cache/eval/meta-extra.json ]; then node scripts/lab-meta-fetch.mjs .cache/eval || echo "meta lists failed, keeping the old ones"; fi
if [ "$REFRESH" = 1 ]; then node scripts/lab-refresh.mjs .cache/eval; fi
echo "prices $(ls .cache/eval/prices | wc -l), flows $(flows), filings $(ls .cache/eval/events 2>/dev/null | wc -l)"
rm -rf "$OUT"
node --max-old-space-size=6000 scripts/lab-pack.mjs .cache/eval "$OUT"
du -sh "$OUT"
