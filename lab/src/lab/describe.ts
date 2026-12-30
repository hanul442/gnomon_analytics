// 조건을 사람이 읽는 짧은 글로. 블록 제목 옆 요약, 거래실, 결과 첫 줄에 같이 써요.
import { condLabel, costText, featLabel, sigLabel, type Config, ATR_DEF } from '../engine/engine';
import { dot } from '../ui/format';

const n = (x: number) => x.toLocaleString('ko-KR');
const p = (x: number) => `${Math.round(x * 1000) / 10}%`;

export function rangeText(c: Config, sectorNames: string[] = []) {
  const r = c.range, bits: string[] = [];
  bits.push(r.top > 0 ? `거래대금 상위 ${n(r.top)}` : '전 종목');
  if (r.market) bits.push(r.market === 1 ? '코스피만' : '코스닥만');
  if (r.minTv) bits.push(`평균 거래대금 ${n(r.minTv)}억+`);
  if (r.capMin || r.capMax) bits.push(`시총 ${r.capMin ? n(r.capMin) + '억' : ''}~${r.capMax ? n(r.capMax) + '억' : ''}`);
  if (r.sectors.length) bits.push(r.sectors.length <= 2 ? r.sectors.map((i) => sectorNames[i] ?? '').join('·') : `업종 ${r.sectors.length}개`);
  if (r.noAdmin) bits.push('관리종목 빼기');
  if (r.minPrice !== 1000) bits.push(`주가 ${n(r.minPrice)}원+`);
  if (r.minAge !== 250) bits.push(`상장 ${n(r.minAge)}일+`);
  return bits.join(' · ');
}
export const rankText = (c: Config) => (c.random ? '무작위(운 비교용)' : c.rank.length ? c.rank.map((x) => `${featLabel(x.k, x.n)} ${x.desc ? '높은' : '낮은'} 순${c.rank.length > 1 && x.w !== 1 ? `×${x.w}` : ''}`).join(' + ') : '거래대금 많은 순');
export const filterText = (c: Config) => (c.filters.length ? c.filters.map(condLabel).join(' · ') : '없음');
export const signalText = (c: Config) => (c.signals.length ? c.signals.map(sigLabel).join(' 또는 ') + (c.signalDays > 1 ? ` (최근 ${c.signalDays}일 안)` : '') : '없음(순위대로 사요)');
export const marketText = (c: Config) => (c.regime.on ? `${c.regime.idx === 2 ? '코스닥' : '코스피'}가 ${c.regime.n}일선 위일 때만 새로 사요` : '안 봐요');
export function tradeText(c: Config) {
  const bits = [c.hold > 0 ? `최대 ${c.hold}일 보유` : '보유일 제한 없음'];
  if (c.exit === 'atr') {
    const k = { ...ATR_DEF, ...(c.atr ?? {}) };
    bits.push(`종목마다 자동 팔기(손절 출렁임×${k.stopK}${k.tpK > 0 ? `, 익절 ×${k.tpK}${k.tpPart < 1 ? `에서 ${Math.round(k.tpPart * 100)}%` : ''}` : ''}${k.trailK > 0 ? `, 고점에서 ×${k.trailK} 꺾이면 팔기` : ''})`);
  } else {
    bits.push(c.stop > 0 ? `손절 ${p(c.stop)}` : '손절 없음');
    if (c.tp > 0) bits.push(`익절 ${p(c.tp)}${c.tpPart < 1 ? `(${Math.round(c.tpPart * 100)}%만)` : ''}`);
    if (c.trail > 0) bits.push(`고점 -${p(c.trail)} 팔기`);
  }
  if (c.buySplit > 1) bits.push(`${c.buySplit}번 나눠 사기`);
  bits.push(`${c.slots}종목`, c.weight === 'risk' ? `거래당 위험 ${p(c.risk)}` : c.weight === 'equal' ? '같은 비중' : '순위 비중');
  if (!c.brakes) bits.push('브레이크 끔'); else if (c.halt !== 0.05) bits.push(`누적 -${p(c.halt)}에서 멈춤`);
  bits.push(costText(c.cost));
  return bits.join(' · ');
}
export function periodText(c: Config) {
  const span = c.from || c.to ? `${c.from ? dot(c.from) : '처음'} ~ ${c.to ? dot(c.to) : '끝'}` : '불러온 기간 전체';
  return `${c.continuous ? '연속 운용' : `${c.window}일 대회`} · ${span}`;
}
export const summary = (c: Config) => [rangeText(c), rankText(c), c.filters.length ? filterText(c) : '', c.signals.length ? signalText(c) : '', c.regime.on ? `${c.regime.idx === 2 ? '코스닥' : '코스피'} ${c.regime.n}일선` : '', tradeText(c)].filter(Boolean).join(' · ');
