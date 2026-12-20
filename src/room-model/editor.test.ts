import { describe, expect, it } from 'vitest';
import { fits } from './catalog';
import { place, move } from './editor';
import { createStarterRoom, hangWork } from './layout';
import type { Placement } from './types';

const initial = createStarterRoom('room000001', '별', 0);
const desk = initial.placements.find(p => p.pid === 'desk1')!;

describe('꾸미기', () => {
  it('책상 이동 시 책이 따라가고 다른 가구와 겹칠 수 없다', () => {
    const result = move(initial, { ...desk, x: 7, y: 5 });
    expect(result.valid).toBe(true);
    expect(result.room.placements.find(p => p.pid === 'books')).toMatchObject({ x: 7, y: 5 });
    expect(move(initial, { ...desk, x: 3, y: 5 }).valid).toBe(false);
    expect(desk.x).toBe(4);
  });

  it('러그 위에 소품은 하나만 놓을 수 있다', () => {
    const bunny: Placement = { ...desk, pid: 'bunny', itemId: 'bunny-plush@1', x: 6, y: 4 };
    expect(fits(bunny, initial.placements)).toBe(true);
    expect(fits({ ...bunny, pid: 'copy' }, [...initial.placements, bunny])).toBe(false);
  });

  it('두 칸 가구의 방향과 잘린 앞쪽 모서리를 고려한다', () => {
    const sofa: Placement = { ...desk, itemId: 'sofa-pink@1', x: 8, y: 2 };
    expect(fits(sofa, [])).toBe(false);
    expect(fits({ ...sofa, rot: 1 }, [])).toBe(true);
    expect(fits({ ...sofa, x: 7, y: 6 }, [])).toBe(false);
  });

  it('진열장을 이동해도 맨 아래 작품은 그대로 걸려 있다', () => {
    const room = place(initial, 'shelf-3@1', 'shelf')!;
    const shown = hangWork(room, 'shelf', 2, 'abcdefgh1234', null, 1);
    const result = move(shown, { ...room.placements.at(-1)!, x: 0, y: 2, rot: 1 });
    expect(result.valid).toBe(true);
    expect(result.room.displays[0]).toMatchObject({ pid: 'shelf', slot: 2, workId: 'abcdefgh1234' });
  });
});
