// 숫자 보여 주기. 한국 증시처럼 오르면 빨강, 내리면 파랑.
export const won = (x: number) => `${x >= 0 ? '' : '-'}${Math.round(Math.abs(x)).toLocaleString('ko-KR')}`;
export const signedWon = (x: number) => `${x > 0 ? '+' : x < 0 ? '-' : ''}${Math.round(Math.abs(x)).toLocaleString('ko-KR')}`;
export const pct = (x: number, d = 2) => (Number.isFinite(x) ? `${x > 0 ? '+' : ''}${(x * 100).toFixed(d)}%` : '-');
export const plainPct = (x: number, d = 0) => (Number.isFinite(x) ? `${(x * 100).toFixed(d)}%` : '-');
export const tone = (x: number) => (x > 0.00005 ? 'up' : x < -0.00005 ? 'down' : 'flat');
export const qty = (x: number) => (Number.isInteger(x) ? x.toLocaleString('ko-KR') : x.toFixed(2));
export const dot = (d: number) => `${Math.floor(d / 10000)}.${String(Math.floor(d / 100) % 100).padStart(2, '0')}.${String(d % 100).padStart(2, '0')}`;
export const dashed = (d: number) => dot(d).replace(/\./g, '-');
export const toNum = (s: string) => Number(s.replace(/-/g, ''));
