/**
 * 방의 화면 좌표 — 원본 픽셀 단위(배율 1).
 *
 * scripts/build-room-atlas.mjs의 견본 방과 **같은 계산**이다. 견본 시트로 승인한 모습이
 * 앱에서도 그대로 나와야 하므로, 둘 중 하나를 고치면 다른 쪽도 고친다.
 *
 *   바닥 칸 (i, j)  — i는 오른쪽 아래, j는 왼쪽 아래. 마름모 32×16.
 *   벽               — 평평하게 그린 그림의 열 x를 floor(x/2)만큼 밀어 기울인다(왼쪽 벽 위로, 오른쪽 벽 아래로).
 */

import { REACH } from '../../functions/catalog.js';
import { FLOOR_SIZE, WALL_ROWS, type Placement } from './types';

export const TILE_W = 32;
export const TILE_H = 16;
export const WALL_CELL_W = 16;
export const WALL_CELL_H = 32;
export const WALL_H = WALL_ROWS * WALL_CELL_H;

const N = FLOOR_SIZE;
export const ROOM_W = N * TILE_W;
export const ROOM_H = WALL_H + 8 + 8 * REACH;
/** 안쪽 모서리 바닥점. */
const OX = ROOM_W / 2;
const OY = WALL_H + 8;

export type Shear = -1 | 0 | 1;
export type Draw = { x: number; y: number; flip: boolean; shear: Shear };

export function floorTileAt(i: number, j: number): Draw {
  return { x: OX + (i - j) * 16 - 16, y: OY + (i + j) * 8, flip: false, shear: 0 };
}

/** 벽지 한 칸(16×32). c는 모서리에서 센 열, r은 아래에서 센 줄. */
export function wallTileAt(side: 'wallL' | 'wallR', c: number, r: number): Draw {
  if (side === 'wallL') {
    const x = OX - (c + 1) * WALL_CELL_W;
    return { x, y: OY + (OX - x) / 2 - (r + 1) * WALL_CELL_H, flip: false, shear: -1 };
  }
  const x = OX + c * WALL_CELL_W;
  return { x, y: OY + (x - OX) / 2 - (r + 1) * WALL_CELL_H, flip: true, shear: 1 };
}

/** 벽 물건(너비 32 = 2열). 줄 안에서 세로 가운데에 건다. */
export function wallItemAt(p: Placement, h: number): Draw {
  const side = p.surface === 'wallR' ? 'wallR' : 'wallL';
  const pad = Math.floor((WALL_CELL_H - h) / 2);
  if (side === 'wallL') {
    const x = OX - (p.x + 2) * WALL_CELL_W;
    return { x, y: OY + (OX - x) / 2 - (p.y + 1) * WALL_CELL_H + pad, flip: p.rot === 1, shear: -1 };
  }
  const x = OX + p.x * WALL_CELL_W;
  // 오른쪽 벽은 반전이 기본이다 — 왼쪽 벽용으로 그린 그림을 거울에 비춘다.
  return { x, y: OY + (x - OX) / 2 - (p.y + 1) * WALL_CELL_H + pad, flip: p.rot !== 1, shear: 1 };
}

/** 바닥 물건이 실제로 차지하는 [i칸, j칸]. 반전하면 축이 바뀐다. */
export function floorSpan(footprint: [number, number], rot: 0 | 1): [number, number] {
  return rot ? [footprint[1], footprint[0]] : footprint;
}

/** 바닥 물건. (p.x, p.y)는 차지하는 칸 중 가장 안쪽 칸. h는 그림 높이. */
export function floorItemAt(p: Placement, footprint: [number, number], h: number): Draw {
  const [wi, wj] = floorSpan(footprint, p.rot);
  const band = 8 * (wi + wj);
  return {
    x: OX + (p.x - p.y) * 16 - 16 - 16 * (wj - 1),
    y: OY + (p.x + p.y) * 8 + band - h,
    flip: p.rot === 1,
    shear: 0,
  };
}

/** 그리는 순서 — 가장 앞 칸의 i+j가 작은 것(뒤)부터. */
export function floorDepth(p: Placement, footprint: [number, number]): number {
  const [wi, wj] = floorSpan(footprint, p.rot);
  return p.x + wi - 1 + (p.y + wj - 1);
}

/**
 * 그림 안의 점 (sx, sy)가 방에서 어디에 찍히는가. 슬롯 위치와 누름 영역 계산에 쓴다.
 * w는 그림 너비.
 */
export function projectPoint(d: Draw, w: number, sx: number, sy: number): { x: number; y: number } {
  const lx = d.flip ? w - 1 - sx : sx;
  return { x: d.x + lx, y: d.y + sy + d.shear * Math.floor(lx / 2) };
}

/** 그린 그림이 차지하는 사각형(기울기 포함). 누름 영역이다. */
export function drawBounds(d: Draw, w: number, h: number): { x: number; y: number; w: number; h: number } {
  const lift = Math.floor((w - 1) / 2);
  if (d.shear === -1) return { x: d.x, y: d.y - lift, w, h: h + lift };
  if (d.shear === 1) return { x: d.x, y: d.y, w, h: h + lift };
  return { x: d.x, y: d.y, w, h };
}
