/**
 * 아이템 카탈로그 — 화면도 서버도 모르는 순수 데이터(missions.ts와 같은 자리).
 *
 * **functions/catalog.js에 같은 표가 있다.** 서버는 소유·칸 수·가격을 이 값으로 판정하므로
 * 둘이 어긋나면 화면에는 놓이는데 저장이 거절된다. catalog.test.ts가 두 표를 비교한다.
 *
 * P0은 스타터 묶음만 싣는다. 상점 아이템과 가격은 P1에서 더한다(docs/miniroom-design.html §06 · §09).
 */

import type { ThemeId } from './types';

export type ItemCategory = 'display' | 'furniture' | 'decor' | 'wall' | 'surface';
export type ItemSurface = 'floor' | 'wall' | 'room';

export type ItemDef = {
  /** 'pedestal-1@1'. 아틀라스(public/room/atlas.json)의 프레임 이름과 같다. */
  id: string;
  category: ItemCategory;
  surface: ItemSurface;
  /** 바닥 물건만. [i칸, j칸] */
  footprint: [number, number];
  /** 전시 칸 수. 아틀라스의 slots 길이와 같아야 한다. */
  slots: number;
  source: 'starter';
};

const item = (
  id: string,
  category: ItemCategory,
  surface: ItemSurface,
  slots = 0,
  footprint: [number, number] = [1, 1],
): ItemDef => ({ id, category, surface, footprint, slots, source: 'starter' });

export const CATALOG: Record<string, ItemDef> = Object.fromEntries(
  [
    item('wall-cozy@1', 'surface', 'room'),
    item('floor-cozy@1', 'surface', 'room'),
    item('pedestal-1@1', 'display', 'floor', 1),
    item('frame-wood@1', 'display', 'wall', 1),
    item('desk-wood@1', 'furniture', 'floor'),
    item('chair-wood@1', 'furniture', 'floor'),
    item('window-cozy@1', 'wall', 'wall'),
    item('plant-pot@1', 'decor', 'floor'),
  ].map((def) => [def.id, def]),
);

/** 첫 방과 함께 받는 묶음. 아이템 id → 개수. */
export const STARTER_KIT: Record<string, number> = {
  'wall-cozy@1': 1,
  'floor-cozy@1': 1,
  'pedestal-1@1': 1,
  'frame-wood@1': 1,
  'desk-wood@1': 1,
  'chair-wood@1': 1,
  'window-cozy@1': 1,
  'plant-pot@1': 1,
};

export const DEFAULT_THEME: ThemeId = 'cozy@1';
