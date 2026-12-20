import type { ThemeId } from './types';
export { CATALOG, STARTER_KIT, fits, isSmall, isRug, tableHeight, span } from '../../functions/catalog.js';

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
  source: 'starter' | 'shop';
  price: number;
  ko: string;
  en: string;
};

export const DEFAULT_THEME: ThemeId = 'cozy@1';
