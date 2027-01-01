// 거래실 주문 자리. 화면과 계산은 어느 증권사인지 모르고, 이 모양(Broker)만 알아요.
// 갈아 끼우는 순서: 종이 매매(지금) → 키움 모의투자(다음 단계) → 실전(해커톤 끝난 뒤, 한서님이 따로 정할 때).
//
// 지켜야 할 것
// - 앱키·시크릿·계좌번호는 저장소와 브라우저에 두지 않아요. 키움을 붙일 때 Cloudflare Worker 비밀값(wrangler secret)으로만 넣고,
//   브라우저는 Worker의 /api/* 만 불러요.
// - 해커톤은 실전 계좌를 쓰면 실격이에요. 실전 주문 코드는 이 폴더에 두지 않고, 해커톤 제출 코드와 다른 곳에서 따로 만들어요.
//   이 파일의 'live'는 이름만 있는 잠긴 자리예요.

export type BrokerId = 'paper' | 'kiwoom-mock' | 'live';

export interface OrderPlan {
  day: number; // 신호를 낸 날(yyyymmdd). 주문은 다음 거래일 시가
  side: 'buy' | 'sell';
  symbol: string;
  name: string;
  qty: number;
  limit?: number; // 없으면 시장가
  why: string;
}
export interface OrderResult { ok: boolean; message: string; orderId?: string }

export interface Broker {
  id: BrokerId;
  label: string;
  ready: boolean; // 지금 주문을 받을 수 있는지
  note: string; // 왜 그런지 한 줄
  submit(orders: OrderPlan[]): Promise<OrderResult[]>;
}
