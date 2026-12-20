import { CATALOG, fits, isSmall, tableHeight } from './catalog';
import { FLOOR_SIZE, PLACEMENTS_MAX, type Placement, type Room } from './types';

export function place(room: Room, itemId: string, pid: string): Room | null {
  const def = CATALOG[itemId];
  if (def.surface === 'room') {
    return { ...room, [itemId.startsWith('wall-') ? 'wallItem' : 'floorItem']: itemId };
  }
  if (room.placements.length >= PLACEMENTS_MAX) return null;
  const surfaces = def.surface === 'wall' ? ['wallL', 'wallR'] as const : ['floor'] as const;
  const options: Placement[] = [];
  for (const surface of surfaces) {
    for (let x = 0; x < FLOOR_SIZE; x++) for (let y = 0; y < FLOOR_SIZE; y++) {
      const p: Placement = { itemId, pid, surface, x, y, rot: 0 };
      if (fits(p, room.placements)) options.push(p);
    }
  }
  // 방 중앙 근처에서 시작하고, 소품은 비어 있는 탁자를 먼저 쓴다.
  const distance = (p: Placement) => {
    if (isSmall(p) && room.placements.some(q => tableHeight(q) && p.x === q.x && p.y === q.y)) return -1;
    return Math.abs(p.x - 4) + Math.abs(p.y - (p.surface === 'floor' ? 4 : 1));
  };
  const first = options.sort((a,b) => distance(a) - distance(b))[0];
  return first ? { ...room, placements: [...room.placements, first] } : null;
}

export function move(room: Room, next: Placement) {
  const base = room.placements.find(p => p.pid === next.pid)!;
  const placements = room.placements.map(p => {
    if (p.pid === next.pid) return next;
    if (tableHeight(base) && isSmall(p) && p.x === base.x && p.y === base.y) {
      return { ...p, x: next.x, y: next.y };
    }
    return p;
  });
  const valid = placements.every(p => fits(p, placements));
  return { room: { ...room, placements }, valid };
}
