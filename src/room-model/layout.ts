/**
 * 방 만들기 · 전시 칸 · 검사.
 *
 * P0에는 꾸미기 편집기가 없다 — 첫 방은 정해진 스타터 배치로 생기고, 아이가 하는 일은
 * 전시 칸에 작품을 걸고 내리는 것뿐이다. 편집기(P1)도 같은 검사 함수를 쓴다.
 */

import { CATALOG, DEFAULT_THEME, fits } from './catalog';
import {
  DISPLAYS_MAX,
  FLOOR_SIZE,
  PLACEMENTS_MAX,
  ROOM_SCHEMA_VERSION,
  WALL_COLS,
  WALL_ROWS,
  type DisplayPreview,
  type DisplayRef,
  type Placement,
  type Room,
} from './types';

/**
 * 스타터 배치. pid는 고정 문자열이라 기기를 바꿔도 같은 칸을 가리킨다.
 * 위치는 견본 시트(art/room/out/sheet.html)에서 겹치지 않는 것을 확인한 자리다.
 */
export const STARTER_PLACEMENTS: Placement[] = [
  { pid: 'frame1', itemId: 'frame-wood@1', surface: 'wallL', x: 3, y: 1, rot: 0 },
  { pid: 'window1', itemId: 'window-cozy@1', surface: 'wallR', x: 3, y: 1, rot: 0 },
  { pid: 'flags', itemId: 'garland-flag@1', surface: 'wallR', x: 1, y: 2, rot: 0 },
  { pid: 'poster', itemId: 'poster-music@1', surface: 'wallR', x: 6, y: 1, rot: 0 },
  { pid: 'desk1', itemId: 'desk-wood@1', surface: 'floor', x: 4, y: 0, rot: 0 },
  { pid: 'chair1', itemId: 'chair-wood@1', surface: 'floor', x: 4, y: 1, rot: 0 },
  { pid: 'plant1', itemId: 'plant-pot@1', surface: 'floor', x: 0, y: 6, rot: 0 },
  { pid: 'lamp', itemId: 'floor-lamp@1', surface: 'floor', x: 1, y: 0, rot: 0 },
  { pid: 'books', itemId: 'books-pile@1', surface: 'floor', x: 4, y: 0, rot: 0 },
  { pid: 'rug', itemId: 'rug-round-pink@1', surface: 'floor', x: 6, y: 4, rot: 0 },
  { pid: 'pedestal1', itemId: 'pedestal-1@1', surface: 'floor', x: 3, y: 5, rot: 0 },
];

export function createStarterRoom(id: string, ownerNick: string, now: number): Room {
  return {
    id,
    schemaVersion: ROOM_SCHEMA_VERSION,
    ownerUid: null,
    ownerNick,
    themeId: DEFAULT_THEME,
    wallItem: 'wall-cozy@1',
    floorItem: 'floor-cozy@1',
    placements: STARTER_PLACEMENTS.map((p) => ({ ...p })),
    displays: [],
    visibility: 'private',
    createdAt: now,
    updatedAt: now,
  };
}

export type SlotRef = { pid: string; slot: number; itemId: string };

/** 방의 모든 전시 칸. 화면은 이 순서로 “작품 걸기” 후보를 보여 준다. */
export function displaySlots(room: Room): SlotRef[] {
  const out: SlotRef[] = [];
  for (const p of room.placements) {
    const slots = CATALOG[p.itemId]?.slots ?? 0;
    for (let slot = 0; slot < slots; slot++) out.push({ pid: p.pid, slot, itemId: p.itemId });
  }
  return out;
}

export function displayAt(room: Room, pid: string, slot: number): DisplayRef | undefined {
  return room.displays.find((d) => d.pid === pid && d.slot === slot);
}

/**
 * 지금 보여 줄 전시인가. 기한 있는 공유는 기한이 지나면 빈 칸이 된다(§11) —
 * 방에는 걸 수 있게 하되, 끝난 작품을 친구에게 계속 보여 주지는 않는다.
 */
export function isDisplayLive(d: DisplayRef, now: number): boolean {
  return !(typeof d.expiresAt === 'number' && d.expiresAt > 0 && d.expiresAt <= now);
}

/**
 * 칸에 작품을 건다. 같은 작품이 이 방의 다른 칸에 걸려 있으면 그 칸에서 내린다 —
 * 한 방에 같은 작품 둘은 없다(§05). 원래 칸에 있던 작품은 내려간다.
 */
export function hangWork(
  room: Room,
  pid: string,
  slot: number,
  workId: string,
  preview: DisplayPreview | null,
  now: number,
): Room {
  if (!displaySlots(room).some((s) => s.pid === pid && s.slot === slot)) {
    throw new Error(`없는 전시 칸: ${pid}#${slot}`);
  }
  const displays = room.displays.filter(
    (d) => d.workId !== workId && !(d.pid === pid && d.slot === slot),
  );
  displays.push({ pid, slot, workId, source: 'own', preview });
  return { ...room, displays, updatedAt: now };
}

export function unhangWork(room: Room, pid: string, slot: number, now: number): Room {
  return {
    ...room,
    displays: room.displays.filter((d) => !(d.pid === pid && d.slot === slot)),
    updatedAt: now,
  };
}

/** 지워졌거나 공유가 멈춘 작품을 모든 칸에서 내린다. 바뀐 것이 없으면 같은 객체를 돌려준다. */
export function dropWork(room: Room, workId: string, now: number): Room {
  if (!room.displays.some((d) => d.workId === workId)) return room;
  return { ...room, displays: room.displays.filter((d) => d.workId !== workId), updatedAt: now };
}

/**
 * 구조 검사 — 경제와 무관한 것만 본다(소유·공개 범위는 서버가 본다, §15).
 * 문제 목록을 돌려준다. 빈 배열이면 통과.
 */
export function validateRoom(room: Room): string[] {
  const problems: string[] = [];
  if (room.schemaVersion !== ROOM_SCHEMA_VERSION) problems.push('schemaVersion');
  if (room.placements.length > PLACEMENTS_MAX) problems.push('placements: 너무 많다');
  if (room.displays.length > DISPLAYS_MAX) problems.push('displays: 너무 많다');
  if (CATALOG[room.wallItem]?.surface !== 'room') problems.push(`wallItem: ${room.wallItem}`);
  if (CATALOG[room.floorItem]?.surface !== 'room') problems.push(`floorItem: ${room.floorItem}`);

  const pids = new Set<string>();
  for (const p of room.placements) {
    const def = CATALOG[p.itemId];
    if (!def) {
      problems.push(`모르는 아이템: ${p.itemId}`);
      continue;
    }
    if (pids.has(p.pid)) problems.push(`pid 중복: ${p.pid}`);
    pids.add(p.pid);
    if (!fits(p, room.placements.filter(q => CATALOG[q.itemId]))) problems.push(p.pid + ": 배치 불가");
    if (p.surface === 'floor') {
      if (def.surface !== 'floor') problems.push(`${p.pid}: 바닥에 놓을 수 없다`);
      const [fi, fj] = p.rot ? [def.footprint[1], def.footprint[0]] : def.footprint;
      if (p.x < 0 || p.y < 0 || p.x + fi > FLOOR_SIZE || p.y + fj > FLOOR_SIZE) {
        problems.push(`${p.pid}: 바닥 밖`);
      }
    } else {
      if (def.surface !== 'wall') problems.push(`${p.pid}: 벽에 걸 수 없다`);
      // 벽 물건은 2열을 차지한다.
      if (p.x < 0 || p.y < 0 || p.x + 2 > WALL_COLS || p.y >= WALL_ROWS) {
        problems.push(`${p.pid}: 벽 밖`);
      }
    }
  }

  const slots = new Set(displaySlots(room).map((s) => `${s.pid}#${s.slot}`));
  const taken = new Set<string>();
  const works = new Set<string>();
  for (const d of room.displays) {
    const key = `${d.pid}#${d.slot}`;
    if (!slots.has(key)) problems.push(`없는 전시 칸: ${key}`);
    if (taken.has(key)) problems.push(`칸 중복: ${key}`);
    if (works.has(d.workId)) problems.push(`같은 작품 두 번: ${d.workId}`);
    taken.add(key);
    works.add(d.workId);
  }
  return problems;
}

/**
 * 이 방들에 놓인 아이템 수. 서버가 보유 수와 비교한다(§15 불변식 3).
 *
 * 벽지·바닥재는 세지 않는다 — 한 번 가지면 모든 방에 쓸 수 있다. 방마다 하나씩 사게 하면
 * 새 방을 산 아이가 “벽지가 없어서” 빈 방을 보게 된다. 서버는 “가지고 있는가”만 본다.
 */
export function countPlacedItems(rooms: Room[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const room of rooms) {
    for (const p of room.placements) counts[p.itemId] = (counts[p.itemId] ?? 0) + 1;
  }
  return counts;
}
