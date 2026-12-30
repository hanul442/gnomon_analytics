// 세 자리: 종이 매매는 지금 쓰고, 키움 모의투자는 연결 자리만, 실전은 잠금.
import type { Broker, OrderPlan, OrderResult } from './types';

const notReady = (why: string) => async (orders: OrderPlan[]): Promise<OrderResult[]> => orders.map(() => ({ ok: false, message: why }));

export const paper: Broker = {
  id: 'paper',
  label: '종이 매매',
  ready: true,
  note: '돈은 안 들어요. 데이터가 새로 들어올 때마다 규칙대로 사고판 것으로 계산해요.',
  // 종이 매매는 주문을 따로 보내지 않아요. 같은 규칙으로 시작일부터 다시 계산하면 그게 계좌예요.
  submit: async (orders) => orders.map((o) => ({ ok: true, message: `${o.name} ${o.qty}주 ${o.side === 'buy' ? '매수' : '매도'}를 종이 계좌에 기록` })),
};

export const kiwoomMock: Broker = {
  id: 'kiwoom-mock',
  label: '키움 모의투자',
  ready: false,
  note: '다음 단계에서 붙여요. 키움 REST API 모의투자 앱키는 Worker 비밀값으로만 넣고, 화면은 /api 만 불러요.',
  submit: notReady('키움 모의투자는 아직 연결 전이에요'),
};

export const live: Broker = {
  id: 'live',
  label: '실전',
  ready: false,
  note: '잠겨 있어요. 해커톤은 실전 계좌를 쓰면 실격이라, 실전 주문은 대회가 끝난 뒤 따로 정할 때 만들어요.',
  submit: notReady('실전 주문은 잠겨 있어요'),
};

export const BROKERS: Broker[] = [paper, kiwoomMock, live];
