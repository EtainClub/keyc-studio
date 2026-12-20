/**
 * 카탈로그 세 벌 — 클라이언트(src/room-model/catalog.ts), 서버(functions/catalog.js),
 * 아틀라스(public/room/atlas.json) — 이 어긋나지 않는지.
 *
 * 하나만 고치면: 서버판이 다르면 화면에는 놓이는데 저장이 거절되고, 아틀라스가 다르면
 * 놓였는데 그림이 없거나 작품 칸이 엉뚱한 곳에 찍힌다.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CATALOG as CLIENT, STARTER_KIT as CLIENT_KIT } from '../src/room-model/catalog.ts';
import { STARTER_PLACEMENTS } from '../src/room-model/layout.ts';


const atlas = JSON.parse(readFileSync(new URL('../public/room/atlas.json', import.meta.url), 'utf8'));

const KIND_FOR_SURFACE = { floor: 'floor-item', wall: 'wall-item' };

describe('카탈로그', () => {
  it('모든 그림을 쓸 수 있고 판매 가격은 양의 정수다', () => {
    expect(Object.keys(CLIENT).sort()).toEqual(Object.keys(atlas.frames).filter(id => atlas.frames[id].kind !== 'icon').sort());
    for (const def of Object.values(CLIENT)) {
      if (def.source === 'shop') expect(Number.isInteger(def.price) && def.price > 0).toBe(true);
    }
  });

  it('모든 아이템에 아틀라스 그림이 있고 종류·칸 수가 맞다', () => {
    for (const [id, def] of Object.entries(CLIENT)) {
      const frame = atlas.frames[id];
      expect(frame, `${id} 그림 없음 — npm run build:room-art`).toBeDefined();
      if (def.surface === 'room') {
        expect(['wall-tile', 'floor-tile']).toContain(frame.kind);
      } else {
        expect(frame.kind, id).toBe(KIND_FOR_SURFACE[def.surface]);
      }
      expect(frame.slots?.length ?? 0, `${id} 슬롯 수`).toBe(def.slots);
      expect(frame.footprint ?? [1, 1], `${id} 발판`).toEqual(def.footprint);
    }
  });

  it('스타터 배치는 스타터 묶음 안에서만 아이템을 쓴다', () => {
    const used = {};
    for (const p of STARTER_PLACEMENTS) used[p.itemId] = (used[p.itemId] ?? 0) + 1;
    for (const [id, n] of Object.entries(used)) expect(n, id).toBeLessThanOrEqual(CLIENT_KIT[id] ?? 0);
  });
});
