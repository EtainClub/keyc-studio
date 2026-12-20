/**
 * 미니룸 그리기.
 *
 * 캔버스에 **원본 픽셀 단위로** 그리고 화면 폭까지 키운다. 견본 시트
 * (scripts/build-room-atlas.mjs)와 같은 계산(room-model/geometry)이라, 시트에서 승인한
 * 모습이 그대로 나온다. 벽의 기울기는 열 단위로 밀어서 만든다 — CSS skew는 픽셀을 다시
 * 샘플링해 계단 모양이 시트와 달라진다.
 *
 * 누를 수 있는 것(전시 칸)은 캔버스 위에 투명 <button>으로 얹는다. 포커스·스크린리더·
 * 누름 판정을 브라우저에 맡기기 위해서다.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { lang, t } from '../../i18n';
import { CATALOG, isRug, tableHeight, isSmall } from '../../room-model/catalog';
import {
  ROOM_H,
  ROOM_W,
  drawBounds,
  floorDepth,
  floorItemAt,
  floorTileAt,
  wallItemAt,
  wallTileAt,
  type Draw,
} from '../../room-model/geometry';
import { displayAt, isDisplayLive } from '../../room-model/layout';
import { FLOOR_SIZE, WALL_COLS, WALL_ROWS, type DisplayRef, type Placement, type Room } from '../../room-model/types';

import { loadAtlas, type Atlas, type Frame } from './room-atlas';

const KEYCAP_EDGE = '#3D2A46';

/** 슬롯 자리에 작품 키캡 넷을 그린다. art/room/README.md 4절 · 견본 시트와 같은 모양. */
function drawKeycaps(ctx: CanvasRenderingContext2D, wall: boolean, cx: number, cy: number, colors: string[]) {
  colors.forEach((color, i) => {
    const col = i % 2;
    const row = Math.floor(i / 2);
    const [x, y, size] = wall
      ? [cx - 7 + col * 8, cy - 7 + row * 8, 6]
      : [cx - 4 + col * 4, cy - 4 + row * 4 + col * 2, 3];
    ctx.fillStyle = KEYCAP_EDGE;
    ctx.fillRect(x, y, size, size);
    ctx.fillStyle = color;
    ctx.fillRect(x, y, size, size - 1);
  });
}

/** 그림 하나를 (반전·기울기를 적용해) 방에 찍는다. 키캡이 있으면 먼저 그림 위에 그려 넣는다. */
function blit(
  ctx: CanvasRenderingContext2D,
  atlas: Atlas,
  frame: Frame,
  d: Draw,
  keycaps: { slot: number; colors: string[] }[] = [],
) {
  const { w, h } = frame;
  let src: CanvasImageSource = atlas.image;
  let sx0 = frame.x;
  let sy0 = frame.y;
  if (keycaps.length) {
    const off = document.createElement('canvas');
    off.width = w;
    off.height = h;
    const octx = off.getContext('2d')!;
    octx.drawImage(atlas.image, frame.x, frame.y, w, h, 0, 0, w, h);
    for (const k of keycaps) {
      const [cx, cy] = frame.slots?.[k.slot] ?? [w / 2, h / 2];
      drawKeycaps(octx, frame.kind === 'wall-item', cx, cy, k.colors);
    }
    src = off;
    sx0 = 0;
    sy0 = 0;
  }
  if (!d.flip && d.shear === 0) {
    ctx.drawImage(src, sx0, sy0, w, h, d.x, d.y, w, h);
    return;
  }
  // 열 단위로 옮긴다 — 반전은 원본 열을 거꾸로 읽는 것, 기울기는 열마다 floor(x/2)만큼 미는 것.
  for (let lx = 0; lx < w; lx++) {
    const sx = d.flip ? w - 1 - lx : lx;
    ctx.drawImage(src, sx0 + sx, sy0, 1, h, d.x + lx, d.y + d.shear * Math.floor(lx / 2), 1, h);
  }
}

function placementDraw(p: Placement, frame: Frame, room: Room): Draw {
  if (p.surface === 'floor') {
    const draw = floorItemAt(p, CATALOG[p.itemId].footprint, frame.h);
    const base = isSmall(p) && room.placements.find(q => q.x === p.x && q.y === p.y && tableHeight(q));
    if (base) draw.y -= tableHeight(base);
    return draw;
  }
  return wallItemAt(p, frame.h);
}

function paint(ctx: CanvasRenderingContext2D, atlas: Atlas, room: Room, now: number) {
  ctx.clearRect(0, 0, ROOM_W, ROOM_H);
  const f = atlas.frames;
  const wall = f[room.wallItem];
  if (wall) {
    // 외곽 모서리까지 벽지를 이어 붙이고 오른쪽 벽만 살짝 어둡게 한다.
    for (let c = 0; c < WALL_COLS; c++) {
      for (let r = 0; r < WALL_ROWS + 3; r++) {
        for (const side of ['wallL', 'wallR'] as const) blit(ctx, atlas, wall, wallTileAt(side, c, r));
      }
    }
    ctx.fillStyle = '#6e3e7116';
    ctx.fillRect(ROOM_W / 2, 0, ROOM_W / 2, ROOM_H);
    for (let x = 0; x < ROOM_W; x++) {
      const y = floorTileAt(0,0).y + Math.floor(Math.abs(x - ROOM_W / 2) / 2);
      ctx.fillStyle = '#b68270';
      ctx.fillRect(x, y-5, 1, 6);
      ctx.fillStyle = '#ffe1bc';
      ctx.fillRect(x, y-4, 1, 3);
    }
  }
  const floor = f[room.floorItem];
  if (floor) {
    for (let i = 0; i < FLOOR_SIZE * 2; i++) {
      for (let j = 0; j < FLOOR_SIZE * 2; j++) {
        const d = floorTileAt(i, j);
        if (d.y < ROOM_H && d.x > -32 && d.x < ROOM_W) blit(ctx, atlas, floor, d);
      }
    }
  }

  const keycapsFor = (p: Placement) =>
    room.displays
      .filter((d) => d.pid === p.pid && d.preview && isDisplayLive(d, now))
      .map((d) => ({ slot: d.slot, colors: d.preview!.colors }));

  for (const p of room.placements.filter((p) => p.surface !== 'floor')) {
    const frame = f[p.itemId];
    if (frame) blit(ctx, atlas, frame, placementDraw(p, frame, room), keycapsFor(p));
  }
  const floorItems = room.placements
    .filter((p) => p.surface === 'floor')
    .map((p, order) => ({ p, order, depth: isRug(p) ? -1 : floorDepth(p, CATALOG[p.itemId]?.footprint ?? [1, 1]) + (isSmall(p) ? 0.1 : 0) }))
    .sort((a, b) => a.depth - b.depth || a.order - b.order);
  for (const { p } of floorItems) {
    const frame = f[p.itemId];
    if (frame) blit(ctx, atlas, frame, placementDraw(p, frame, room), keycapsFor(p));
  }
}

type SlotBox = {
  pid: string;
  slot: number;
  display: DisplayRef | undefined;
  box: { x: number; y: number; w: number; h: number };
};

function slotBoxes(room: Room, atlas: Atlas, now: number): SlotBox[] {
  const out: SlotBox[] = [];
  for (const p of room.placements) {
    const slots = CATALOG[p.itemId]?.slots ?? 0;
    const frame = atlas.frames[p.itemId];
    if (!slots || !frame) continue;
    const d = placementDraw(p, frame, room);
    const bounds = drawBounds(d, frame.w, frame.h);
    for (let slot = 0; slot < slots; slot++) {
      // 공유 기한이 지난 작품은 빈 칸으로 다룬다 — 주인은 ＋로 다른 작품을 걸고, 방문자에게는 안 보인다.
      const display = displayAt(room, p.pid, slot);
      out.push({ pid: p.pid, slot, display: display && isDisplayLive(display, now) ? display : undefined, box: bounds });
    }
  }
  return out;
}

export type RoomViewProps = {
  room: Room;
  /** 'owner'면 빈 칸도 누를 수 있다(＋ 작품 걸기). 'visitor'는 걸린 칸만. */
  mode: 'owner' | 'visitor' | 'edit';
  editing?: {
    pid?: string;
    bad: boolean;
    start: (p: Placement, event: React.PointerEvent<HTMLButtonElement>) => void;
    move: (event: React.PointerEvent) => void;
    end: (cancel: boolean) => void;
    select: (p: Placement) => void;
  };
  onSlot: (pid: string, slot: number, display: DisplayRef | undefined) => void;
};

export function RoomView({ room, mode, onSlot, editing }: RoomViewProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [shelf, setShelf] = useState('');
  const [atlas, setAtlas] = useState<Atlas | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    loadAtlas().then(
      (a) => alive && setAtlas(a),
      (e) => {
        console.warn('[room] 아틀라스를 불러오지 못했어요', e);
        if (alive) setFailed(true);
      },
    );
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!atlas || !canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.imageSmoothingEnabled = false;
    paint(ctx, atlas, room, Date.now());
  }, [atlas, room]);

  const boxes = useMemo(() => (atlas ? slotBoxes(room, atlas, Date.now()) : []), [atlas, room]);

  return (
    <div className="room-view">
      <div className="room-stage" onPointerMove={editing?.move}
        onPointerUp={() => editing?.end(false)} onPointerCancel={() => editing?.end(true)}>
        <canvas ref={canvasRef} width={ROOM_W} height={ROOM_H} className="room-canvas" aria-hidden="true" />
        {editing && atlas && room.placements.map(p => {
          const frame = atlas.frames[p.itemId];
          if (!frame) return null;
          const box = drawBounds(placementDraw(p, frame, room), frame.w, frame.h);
          const selected = editing.pid === p.pid;
          return <button key={p.pid} type="button"
            aria-label={CATALOG[p.itemId][lang]} aria-pressed={selected}
            className={'placement' + (selected && editing.bad ? ' invalid' : '')}
            onPointerDown={event => editing.start(p, event)}
            onClick={e => { if (!e.detail) editing.select(p); }}
            style={{
              left: box.x / ROOM_W * 100 + '%', top: box.y / ROOM_H * 100 + '%',
              width: box.w / ROOM_W * 100 + '%', height: box.h / ROOM_H * 100 + '%',
              zIndex: selected ? 60 : p.surface !== 'floor' ? 1 : isRug(p) ? 2 : 3 + 2*(p.x+p.y) + Number(isSmall(p)),
            }} />;
        })}
        {!editing && boxes.map(({ pid, slot, display, box }) => {
          const group = boxes.filter(b => b.pid === pid);
          if (group.length > 1) {
            if (slot !== 0 || (mode === 'visitor' && !group.some(b => b.display))) return null;
            return <button key={pid} type="button" className="room-slot shelf-slot"
              style={{ left: box.x / ROOM_W * 100 + '%', top: box.y / ROOM_H * 100 + '%',
                width: box.w / ROOM_W * 100 + '%', height: box.h / ROOM_H * 100 + '%' }}
              aria-label={CATALOG['shelf-3@1'][lang]} aria-expanded={shelf === pid}
              onClick={() => setShelf(shelf === pid ? '' : pid)}>
              <span>{group.filter(b => b.display).length}/3</span>
            </button>;
          }
          if (!display && mode === 'visitor') return null;
          const title = display?.preview?.title || t('common.untitled');
          return (
            <button
              key={`${pid}#${slot}`}
              type="button"
              className={`room-slot${display ? ' filled' : ' empty'}`}
              style={{
                left: `${(box.x / ROOM_W) * 100}%`,
                top: `${(box.y / ROOM_H) * 100}%`,
                width: `${(box.w / ROOM_W) * 100}%`,
                height: `${(box.h / ROOM_H) * 100}%`,
              }}
              aria-label={display ? t('room.slotFilled', { title }) : t('room.slotEmpty')}
              onClick={() => onSlot(pid, slot, display)}
            >
              {display ? null : <span aria-hidden="true">＋</span>}
            </button>
          );
        })}
      </div>
      {shelf && !editing && <div className="shelf-works">
        {boxes.filter(b => b.pid === shelf && (mode === 'owner' || b.display)).map(b =>
          <button type="button" key={b.slot} onClick={() => {
            setShelf('');
            onSlot(b.pid, b.slot, b.display);
          }}>{b.slot+1} · {b.display ? b.display.preview?.title || t('common.untitled') : t('room.slotEmpty')}</button>)}
      </div>}
      {failed ? <p className="warn">{t('room.atlasFailed')}</p> : null}
    </div>
  );
}
