// 정규장(KRX) 일봉으로 바로잡기. 네이버 일봉은 2026년 9월 무렵부터 넥스트레이드(08:00~20:00) 거래를 합친 값이라
// 종가가 저녁 8시 애프터마켓 종가이고, 시가·고가·저가에도 장 전·장 뒤 거래가 섞여요(12/31 확인: 12/24 삼성전자 정규장 183,700원,
// 네이버 183,900원 = 애프터마켓 종가). 야후 일봉은 정규장 값이라, KRX_FROM 뒤의 봉은 야후 봉(시·고·저·종·거래량)으로 바꿔요.
// 야후에 없는 날, 앞뒤가 안 맞는 봉, 수정주가 비율이 크게 다른 날은 네이버 봉을 그대로 둬요.

export const KRX_FROM = 20260801;
const YUA = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** 야후 chart 응답 → {yyyymmdd: [o, h, l, c, v]} (서울 날짜, 값이 빠진 봉은 뺌) */
export function parseYahoo(j) {
  const r = j?.chart?.result?.[0];
  const ts = r?.timestamp ?? [], q = r?.indicators?.quote?.[0] ?? {};
  const out = {};
  ts.forEach((t, i) => {
    const o = q.open?.[i], h = q.high?.[i], l = q.low?.[i], c = q.close?.[i], v = q.volume?.[i];
    if (![o, h, l, c].every((x) => typeof x === 'number' && x > 0)) return;
    const d = new Date((t + 9 * 3600) * 1000).toISOString().slice(0, 10).replace(/-/g, '');
    out[Number(d)] = [o, h, l, c, typeof v === 'number' ? v : 0];
  });
  return out;
}

/** 한 종목의 야후 일봉(from 날짜부터 오늘까지). market: 'KOSPI' | 'KOSDAQ' | 모르면 둘 다 시도. 못 받으면 null. */
export async function yahooDaily(code, from, market) {
  const p1 = Math.floor(Date.UTC(Math.floor(from / 10000), Math.floor(from / 100) % 100 - 1, from % 100) / 1000) - 86400;
  const p2 = Math.floor(Date.now() / 1000) + 86400;
  const sufs = market === 'KOSPI' ? ['KS'] : market === 'KOSDAQ' ? ['KQ'] : ['KS', 'KQ'];
  for (const s of sufs) {
    for (let k = 0; k < 4; k++) {
      let r;
      try { r = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${code}.${s}?period1=${p1}&period2=${p2}&interval=1d`, { headers: YUA, signal: AbortSignal.timeout(20_000) }); } catch { await sleep(3000 * (k + 1)); continue; }
      if (r.status === 429 || r.status >= 500) { await sleep(5000 * 2 ** k); continue; }
      if (!r.ok) break; // 404: 그 시장에 없는 종목
      const y = parseYahoo(await r.json().catch(() => null));
      if (Object.keys(y).length) return y;
      break;
    }
  }
  return null;
}

const median = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[s.length >> 1] : NaN; };

/** bars([[d,o,h,l,c,v]...])에서 KRX_FROM 뒤의 날을 야후 봉으로 바꿔 새 배열과 바꾼 수를 돌려줘요. */
export function fixBars(bars, y, from = KRX_FROM) {
  if (!y) return { bars, changed: 0 };
  // 네이버는 유상증자 등도 수정주가로 맞추고 야후는 분할만 맞춰서, 겹치는 날 종가 비율의 중앙값으로 맞춰요.
  const ratios = bars.filter((b) => b[0] >= from && y[b[0]]).map((b) => b[4] / y[b[0]][3]);
  if (!ratios.length) return { bars, changed: 0 };
  // 애프터마켓 때문에 날마다 0~몇 % 흔들리니, 중앙값이 1에서 3% 안쪽이면 같은 수정주가(비율 1)로 봐요.
  let s = median(ratios);
  if (Math.abs(s - 1) < 0.03) s = 1;
  let changed = 0;
  const out = bars.map((b) => {
    const v = b[0] >= from ? y[b[0]] : null;
    if (!v) return b;
    const [o, h, l, c, vol] = v;
    if (!(l <= Math.min(o, c) * 1.0001 && h >= Math.max(o, c) * 0.9999)) return b; // 앞뒤가 안 맞는 야후 봉
    if (Math.abs(b[4] / (c * s) - 1) > 0.15) return b; // 그날만 수정주가가 다른 경우(권리락 등)는 건드리지 않음
    const px = (x) => (s === 1 ? Math.round(x) : Math.round(x * s * 100) / 100);
    const nb = [b[0], px(o), px(h), px(l), px(c), vol > 0 ? Math.round(vol / s) : b[5]];
    if (nb.some((x, i) => x !== b[i])) changed++;
    return nb;
  });
  return { bars: out, changed };
}
