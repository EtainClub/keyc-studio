/**
 * 미니룸 아이템 카탈로그 — 서버판.
 *
 * src/room-model/catalog.ts와 **같은 표**다. 서버는 소유·칸 수를 이 값으로 판정하므로
 * 둘이 어긋나면 화면에는 놓이는데 저장이 거절된다. src/room-model/catalog.test.ts가 비교한다.
 *
 * functions/는 별도 패키지라 TypeScript 모듈을 import하지 못한다. 그래서 복사본을 두고 테스트로 묶는다.
 */

/** id → { surface, slots, footprint } */
export const CATALOG = {
  'wall-cozy@1': { surface: 'room', slots: 0, footprint: [1, 1] },
  'floor-cozy@1': { surface: 'room', slots: 0, footprint: [1, 1] },
  'pedestal-1@1': { surface: 'floor', slots: 1, footprint: [1, 1] },
  'frame-wood@1': { surface: 'wall', slots: 1, footprint: [1, 1] },
  'desk-wood@1': { surface: 'floor', slots: 0, footprint: [1, 1] },
  'chair-wood@1': { surface: 'floor', slots: 0, footprint: [1, 1] },
  'window-cozy@1': { surface: 'wall', slots: 0, footprint: [1, 1] },
  'plant-pot@1': { surface: 'floor', slots: 0, footprint: [1, 1] },
};

/**
 * 모든 계정이 처음부터 가진 묶음. 인벤토리 문서를 만들지 않고 “기본 보유”로 친다 —
 * 그래서 방을 올릴 때 지갑이 있어야 할 이유가 없다. 상점 구매(P1)만 users/{uid}/inventory에 쌓인다.
 */
export const STARTER_KIT = {
  'wall-cozy@1': 1,
  'floor-cozy@1': 1,
  'pedestal-1@1': 1,
  'frame-wood@1': 1,
  'desk-wood@1': 1,
  'chair-wood@1': 1,
  'window-cozy@1': 1,
  'plant-pot@1': 1,
};

export const THEMES = ['cozy@1'];
