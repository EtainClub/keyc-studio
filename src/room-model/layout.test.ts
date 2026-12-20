import { describe, expect, it } from 'vitest';
import {
  countPlacedItems,
  createStarterRoom,
  displaySlots,
  dropWork,
  hangWork,
  isDisplayLive,
  unhangWork,
  validateRoom,
} from './layout';
import type { DisplayPreview } from './types';

const preview: DisplayPreview = { title: '고양이 합창', nick: '파란고래42', colors: ['#ED7088', '#2FA8EF', '#3DBA64', '#B780F0'] };
const starter = () => createStarterRoom('room000001', '파란고래42', 1000);

describe('스타터 방', () => {
  it('검사를 통과한다', () => {
    expect(validateRoom(starter())).toEqual([]);
  });

  it('전시 칸은 받침대 1 + 액자 1 = 2칸이다(§10 시간표의 “스타터 2칸”)', () => {
    expect(displaySlots(starter()).map((s) => `${s.pid}#${s.slot}`).sort()).toEqual(['frame1#0', 'pedestal1#0']);
  });

  it('비공개로 시작하고 주인이 없다(계정 없이 꾸미기)', () => {
    const room = starter();
    expect(room.visibility).toBe('private');
    expect(room.ownerUid).toBeNull();
  });
});

describe('작품 걸기', () => {
  it('칸에 걸고 내린다', () => {
    const hung = hangWork(starter(), 'pedestal1', 0, 'work00000001', preview, 2000);
    expect(hung.displays).toHaveLength(1);
    expect(hung.updatedAt).toBe(2000);
    expect(unhangWork(hung, 'pedestal1', 0, 3000).displays).toHaveLength(0);
  });

  it('같은 작품을 다른 칸에 걸면 원래 칸에서 내려온다 — 한 방에 같은 작품 둘은 없다', () => {
    let room = hangWork(starter(), 'pedestal1', 0, 'work00000001', preview, 2000);
    room = hangWork(room, 'frame1', 0, 'work00000001', preview, 3000);
    expect(room.displays).toEqual([{ pid: 'frame1', slot: 0, workId: 'work00000001', source: 'own', preview }]);
  });

  it('찬 칸에 걸면 원래 작품이 내려간다', () => {
    let room = hangWork(starter(), 'pedestal1', 0, 'work00000001', preview, 2000);
    room = hangWork(room, 'pedestal1', 0, 'work00000002', preview, 3000);
    expect(room.displays.map((d) => d.workId)).toEqual(['work00000002']);
  });

  it('없는 칸에는 걸 수 없다', () => {
    expect(() => hangWork(starter(), 'desk1', 0, 'work00000001', preview, 2000)).toThrow();
    expect(() => hangWork(starter(), 'pedestal1', 1, 'work00000001', preview, 2000)).toThrow();
  });

  it('dropWork는 걸린 곳이 없으면 같은 객체를 돌려준다', () => {
    const room = starter();
    expect(dropWork(room, 'work00000001', 2000)).toBe(room);
    const hung = hangWork(room, 'frame1', 0, 'work00000001', preview, 2000);
    expect(dropWork(hung, 'work00000001', 3000).displays).toEqual([]);
  });
});

describe('isDisplayLive — 기한 있는 공유는 기한이 지나면 빈 칸', () => {
  const d = { pid: 'pedestal1', slot: 0, workId: 'work00000001', source: 'own' as const, preview };
  it('기한이 없거나 아직 모르면 보인다', () => {
    expect(isDisplayLive(d, 5000)).toBe(true);
    expect(isDisplayLive({ ...d, expiresAt: null }, 5000)).toBe(true);
  });
  it('기한 전에는 보이고, 기한이 되면 안 보인다', () => {
    expect(isDisplayLive({ ...d, expiresAt: 6000 }, 5000)).toBe(true);
    expect(isDisplayLive({ ...d, expiresAt: 5000 }, 5000)).toBe(false);
  });
});

describe('validateRoom', () => {
  it('바닥 밖·벽 밖·모르는 아이템을 잡는다', () => {
    const room = starter();
    room.placements = [
      { pid: 'a', itemId: 'desk-wood@1', surface: 'floor', x: 9, y: 0, rot: 0 },
      { pid: 'b', itemId: 'window-cozy@1', surface: 'wallL', x: 8, y: 0, rot: 0 },
      { pid: 'c', itemId: 'nope@1', surface: 'floor', x: 0, y: 0, rot: 0 },
      { pid: 'd', itemId: 'window-cozy@1', surface: 'floor', x: 0, y: 0, rot: 0 },
    ];
    const problems = validateRoom(room);
    expect(problems).toContain('a: 바닥 밖');
    expect(problems).toContain('b: 벽 밖');
    expect(problems).toContain('모르는 아이템: nope@1');
    expect(problems).toContain('d: 바닥에 놓을 수 없다');
  });

  it('같은 칸 두 번·같은 작품 두 번을 잡는다', () => {
    const room = starter();
    room.displays = [
      { pid: 'pedestal1', slot: 0, workId: 'work00000001', source: 'own', preview: null },
      { pid: 'pedestal1', slot: 0, workId: 'work00000002', source: 'own', preview: null },
      { pid: 'frame1', slot: 0, workId: 'work00000001', source: 'own', preview: null },
    ];
    const problems = validateRoom(room);
    expect(problems).toContain('칸 중복: pedestal1#0');
    expect(problems).toContain('같은 작품 두 번: work00000001');
  });
});

describe('countPlacedItems', () => {
  it('벽지·바닥재는 세지 않는다 — 한 번 가지면 모든 방에 쓴다', () => {
    const counts = countPlacedItems([starter(), starter()]);
    expect(counts['wall-cozy@1']).toBeUndefined();
    expect(counts['desk-wood@1']).toBe(2);
  });
});
