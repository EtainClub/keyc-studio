/**
 * 미니룸 스키마 v1.
 *
 * work-model과 같은 규칙을 따른다 — React / DOM / Firebase 어느 것도 import 하지 않는다.
 * 설계: docs/miniroom-design.html §04 · §14.
 *
 * 방 문서는 **아이템 id만** 저장한다. 그림·크기·칸 수는 카탈로그와 아틀라스가 안다.
 * 그래서 아이템을 고칠 때는 id를 바꾸지 말고 `@2`를 새로 만든다(art/room/README.md).
 */

export const ROOM_SCHEMA_VERSION = 1 as const;

/**
 * 바닥 6×6, 벽 6열 × 3줄.
 *
 * 설계 초안은 8×8이었다. 360px 폭 화면에서 8×8이면 바닥 한 칸이 CSS 약 32px로 작아져
 * 전시 가구를 손가락으로 고르기 어렵다. 6×6이면 기기 픽셀 기준 정수 배율(대개 4배)로
 * 그려지면서 한 칸이 CSS 40px 남짓이 된다.
 */
export const FLOOR_SIZE = 6;
export const WALL_COLS = 6;
export const WALL_ROWS = 3;

/** 방문자가 방 하나를 열 때 불러오는 양을 묶는다(§04). */
export const PLACEMENTS_MAX = 40;
export const DISPLAYS_MAX = 12;

export const ROOM_ID_LENGTH = 10;

export type ThemeId = 'cozy@1';

/**
 * 'floor' — (x, y) = 바닥 칸 (i, j). i는 오른쪽 아래, j는 왼쪽 아래로 는다. (0, 0)이 안쪽 모서리.
 * 'wallL' · 'wallR' — (x, y) = (열, 줄). 열 0이 모서리 쪽, 줄 0이 아래. 벽 물건은 2열을 차지한다.
 */
export type Surface = 'floor' | 'wallL' | 'wallR';

export type Placement = {
  /** 방 안에서만 유일한 id. 전시 칸이 이 id로 가구를 가리킨다. */
  pid: string;
  itemId: string;
  surface: Surface;
  x: number;
  y: number;
  /** 1이면 좌우 반전. 바닥 2칸 물건은 차지하는 축이 바뀐다. */
  rot: 0 | 1;
};

/**
 * 방문자가 작품 문서를 하나도 받지 않고도 방을 그릴 수 있게 하는 요약.
 * 공개 방에서는 서버(saveRoom)가 작품 문서에서 다시 채운다 — 클라이언트 값을 믿지 않는다.
 */
export type DisplayPreview = {
  title: string;
  nick: string;
  /** 키캡 4개의 바탕색. `#RRGGBB` */
  colors: [string, string, string, string];
};

export type DisplayRef = {
  pid: string;
  slot: number;
  workId: string;
  /** P0은 내 작품만 건다. 수집(P2)·공식 작품(P3)이 'collected' · 'official'을 더한다. */
  source: 'own';
  preview: DisplayPreview | null;
  /**
   * 그 작품의 공유가 끝나는 시각(ms). 기한 없는 공유면 null, 아직 모르면(서버 저장 전) 없다.
   * 서버(saveRoom)가 작품 문서에서 채운다 — 이 기기의 작품 기록에는 공유 기한이 없다.
   * 지나면 화면은 이 칸을 빈 칸으로 그리고(isDisplayLive), 다음 저장 때 서버가 내린다.
   */
  expiresAt?: number | null;
};

/** 'public'(공개 방 목록)은 P2에서 더한다. */
export type RoomVisibility = 'private' | 'link';

export type Room = {
  id: string;
  schemaVersion: typeof ROOM_SCHEMA_VERSION;
  /** 계정 없이 만든 로컬 방은 null(§14 계정 없이 꾸미기). */
  ownerUid: string | null;
  ownerNick: string;
  themeId: ThemeId;
  wallItem: string;
  floorItem: string;
  placements: Placement[];
  displays: DisplayRef[];
  visibility: RoomVisibility;
  createdAt: number;
  updatedAt: number;
};
