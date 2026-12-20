#!/usr/bin/env node
/**
 * 미니룸 픽셀맵(art/room/*.px.json) → 검사 → PNG 아틀라스 + 견본 시트.
 *
 *   node scripts/build-room-atlas.mjs          검사 + 굽기
 *   node scripts/build-room-atlas.mjs --check  검사만
 *
 * 규칙의 원문은 art/room/README.md다. 여기 숫자를 바꾸면 그 문서도 바꾼다.
 * 의존성 없이 Node 내장 zlib만 쓴다 — 그림 몇십 장을 굽자고 이미지 라이브러리를 들이지 않는다.
 */
import { deflateSync } from 'node:zlib';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ART = join(ROOT, 'art/room');
const OUT_PUBLIC = join(ROOT, 'public/room');
const OUT_SHEET = join(ART, 'out');
const CHECK_ONLY = process.argv.includes('--check');

const MAX_COLORS = 12;
const TRANSPARENT = '.';

/* ── 팔레트 ────────────────────────────────────────── */

const palette = JSON.parse(readFileSync(join(ART, 'palette.json'), 'utf8')).colors;
const rgba = Object.fromEntries(
  Object.entries(palette).map(([ch, { hex }]) => [
    ch,
    [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16), 255],
  ]),
);

/* ── 기하 ──────────────────────────────────────────── */

/** README 2절의 32×16 마름모. */
function inDiamond(x, y) {
  if (y < 0 || y > 15) return false;
  const k = y < 8 ? y : 15 - y;
  return x >= 14 - 2 * k && x <= 17 + 2 * k;
}

/**
 * 바닥 물건의 발판 = 차지하는 칸들의 마름모 합집합. footprint [fw, fd]는 i축(오른쪽 아래로) fw칸,
 * j축(왼쪽 아래로) fd칸이다. 캔버스 너비 16·(fw+fd), 발판 띠 높이 8·(fw+fd).
 * 칸 (i, j)의 마름모는 띠 안에서 (16·(i − j + fd − 1), 8·(i + j))에 놓인다.
 */
const FOOTPRINTS = ['1,1', '2,1'];
function inFootprint(x, y, fw, fd) {
  for (let i = 0; i < fw; i++)
    for (let j = 0; j < fd; j++) if (inDiamond(x - 16 * (i - j + fd - 1), y - 8 * (i + j))) return true;
  return false;
}
/** 열 x에서 발판의 가장 아래 칠해진 줄(띠 기준). 1×1이면 x=0·31 → 8, x=15·16 → 15. */
function footprintBottom(x, fw, fd) {
  for (let y = 8 * (fw + fd) - 1; y >= 0; y--) if (inFootprint(x, y, fw, fd)) return y;
  return -1;
}

/** kind별 허용 크기. [w,h] 하나를 받아 오류 문구 또는 null. */
const SIZE_RULES = {
  icon: ([w, h]) => (w === h && [16, 24, 32].includes(w) ? null : '16×16 · 24×24 · 32×32 중 하나여야 한다'),
  'wall-tile': ([w, h]) => (w === 16 && h === 32 ? null : '16×32여야 한다'),
  'floor-tile': ([w, h]) => (w === 32 && h === 16 ? null : '32×16이어야 한다'),
  // 바닥 물건은 footprint에 따라 달라진다 — 아래 validate에서 [fw, fd]를 넘겨 부른다.
  'floor-item': ([w, h], [fw, fd] = [1, 1]) => {
    const W = 16 * (fw + fd);
    const band = 8 * (fw + fd);
    return w === W && h >= band && h <= band + 32 ? null : `footprint ${fw}×${fd}면 너비 ${W}, 높이 ${band}–${band + 32}여야 한다`;
  },
  'wall-item': ([w, h]) => (w === 32 && h >= 8 && h <= 32 ? null : '너비 32, 높이 8–32여야 한다'),
};

/* ── 검사 ──────────────────────────────────────────── */

function validate(file, sprite) {
  const errors = [];
  const err = (msg) => errors.push(`${file}: ${msg}`);

  const expectedId = file.replace(/\.px\.json$/, '');
  if (sprite.id !== expectedId) err(`id "${sprite.id}"가 파일 이름 "${expectedId}"와 다르다`);
  if (!/^[a-z0-9-]+@\d+$/.test(sprite.id ?? '')) err('id는 "이름@판번호" 형식이어야 한다');

  const rule = SIZE_RULES[sprite.kind];
  if (!rule) {
    err(`알 수 없는 kind "${sprite.kind}"`);
    return errors;
  }
  const [w, h] = sprite.size ?? [];
  const fp = sprite.footprint ?? [1, 1];
  if (sprite.footprint !== undefined && sprite.kind !== 'floor-item') err('footprint는 floor-item에만 둔다');
  if (!FOOTPRINTS.includes(String(fp))) {
    err(`footprint ${JSON.stringify(fp)} — [1,1] 또는 [2,1]만 된다`);
    return errors;
  }
  const [fw, fd] = fp;
  const sizeErr = rule([w, h], fp);
  if (sizeErr) err(`size ${w}×${h}: ${sizeErr}`);

  const rows = sprite.rows;
  if (!Array.isArray(rows) || rows.length !== h) {
    err(`rows는 ${h}줄이어야 하는데 ${Array.isArray(rows) ? rows.length : '없음'}`);
    return errors;
  }

  const used = new Set();
  const unknown = new Map(); // 글자 → 처음 나온 자리. 픽셀마다 한 줄씩 쏟지 않는다.
  rows.forEach((row, y) => {
    if (typeof row !== 'string' || row.length !== w) {
      err(`${y}번째 줄 길이 ${row?.length}, ${w}여야 한다`);
      return;
    }
    [...row].forEach((ch, x) => {
      if (ch === TRANSPARENT) return;
      if (rgba[ch]) used.add(ch);
      else if (!unknown.has(ch)) unknown.set(ch, `(${x},${y})`);
    });
  });
  for (const [ch, where] of unknown) err(`팔레트에 없는 글자 "${ch}" — 처음 ${where}`);
  if (errors.length) return errors;
  if (used.size > MAX_COLORS) err(`${used.size}색 — 최대 ${MAX_COLORS}색`);
  if (used.size === 0) err('빈 그림');

  const at = (x, y) => rows[y][x];

  if (sprite.kind === 'wall-tile') {
    const holes = countWhere(w, h, (x, y) => at(x, y) === TRANSPARENT);
    if (holes) err(`벽 타일은 전부 불투명해야 한다 — 투명 픽셀 ${holes}개`);
  }
  if (sprite.kind === 'floor-tile') {
    const outside = countWhere(w, h, (x, y) => !inDiamond(x, y) && at(x, y) !== TRANSPARENT);
    const holes = countWhere(w, h, (x, y) => inDiamond(x, y) && at(x, y) === TRANSPARENT);
    if (outside) err(`마름모 밖에 픽셀 ${outside}개`);
    if (holes) err(`마름모 안에 투명 픽셀 ${holes}개`);
  }
  if (sprite.kind === 'floor-item') {
    /*
     * 발판 = 맨 아래 8·(fw+fd)줄의 마름모 합집합. 막는 것은 **발판의 앞쪽(아래) 변보다 아래**로 내려온 픽셀뿐이다.
     * 마름모의 뒤쪽 변 위는 막지 않는다 — 세운 상자의 앞면·옆면·다리가 정상적으로 그 자리를 가린다.
     * (처음 판은 "맨 아래 16줄에서 마름모 밖 금지"였고, 그러면 정확히 세운 상자가 통과하지 못했다.)
     */
    const band = 8 * (fw + fd);
    const bottoms = Array.from({ length: w }, (_, x) => h - band + footprintBottom(x, fw, fd));
    const below = countWhere(w, h, (x, y) => y > bottoms[x] && at(x, y) !== TRANSPARENT);
    if (below) err(`발판 마름모의 앞쪽 변보다 아래에 픽셀 ${below}개 — 옆 칸 바닥을 침범한다`);
    // 떠 있는 부품(발판과 떨어진 몸통, 붙지 않은 등받이)을 잡는다. README 2절 "상자를 세우는 법".
    const parts = countComponents(w, h, (x, y) => at(x, y) !== TRANSPARENT);
    if (parts > 1) err(`불투명 픽셀이 ${parts}덩어리로 떨어져 있다 — 한 덩어리여야 한다`);
  }

  const slots = sprite.slots ?? [];
  if (!Array.isArray(slots)) err('slots는 배열이어야 한다');
  else {
    slots.forEach((s, i) => {
      if (!Array.isArray(s) || s.length !== 2 || s.some((n) => !Number.isInteger(n))) {
        err(`slots[${i}]는 [x, y] 정수 쌍이어야 한다`);
      } else if (s[0] < 0 || s[0] >= w || s[1] < 0 || s[1] >= h) {
        err(`slots[${i}] ${JSON.stringify(s)}가 그림 밖`);
      }
    });
    if (slots.length && !['floor-item', 'wall-item'].includes(sprite.kind)) {
      err('slots는 floor-item · wall-item에만 둔다');
    }
  }
  return errors;
}

/** 8방향 연결 성분 수. */
function countComponents(w, h, solid) {
  const seen = new Uint8Array(w * h);
  let parts = 0;
  for (let y0 = 0; y0 < h; y0++) {
    for (let x0 = 0; x0 < w; x0++) {
      if (seen[y0 * w + x0] || !solid(x0, y0)) continue;
      parts++;
      const stack = [[x0, y0]];
      seen[y0 * w + x0] = 1;
      while (stack.length) {
        const [x, y] = stack.pop();
        for (let dy = -1; dy <= 1; dy++)
          for (let dx = -1; dx <= 1; dx++) {
            const nx = x + dx;
            const ny = y + dy;
            if (nx < 0 || ny < 0 || nx >= w || ny >= h || seen[ny * w + nx] || !solid(nx, ny)) continue;
            seen[ny * w + nx] = 1;
            stack.push([nx, ny]);
          }
      }
    }
  }
  return parts;
}

function countWhere(w, h, pred) {
  let n = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (pred(x, y)) n++;
  return n;
}

/* ── 픽셀 버퍼 ─────────────────────────────────────── */

function makeImage(w, h, fill = [0, 0, 0, 0]) {
  const data = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) data.set(fill, i * 4);
  return { w, h, data };
}

function decode(sprite) {
  const [w, h] = sprite.size;
  const img = makeImage(w, h);
  sprite.rows.forEach((row, y) =>
    [...row].forEach((ch, x) => {
      if (ch !== TRANSPARENT) img.data.set(rgba[ch], (y * w + x) * 4);
    }),
  );
  return img;
}

function mirror(img) {
  const out = makeImage(img.w, img.h);
  for (let y = 0; y < img.h; y++)
    for (let x = 0; x < img.w; x++)
      out.data.set(img.data.subarray((y * img.w + x) * 4, (y * img.w + x) * 4 + 4), (y * img.w + img.w - 1 - x) * 4);
  return out;
}

/**
 * src를 dst의 (dx, dy)에 알파 0이 아닌 픽셀만 찍는다.
 * shear가 -1이면 왼쪽 벽(열 x를 floor(x/2)만큼 위로), +1이면 오른쪽 벽(아래로).
 */
function blit(dst, src, dx, dy, shear = 0) {
  for (let y = 0; y < src.h; y++) {
    for (let x = 0; x < src.w; x++) {
      const si = (y * src.w + x) * 4;
      if (src.data[si + 3] === 0) continue;
      const tx = dx + x;
      const ty = dy + y + shear * Math.floor(x / 2);
      if (tx < 0 || ty < 0 || tx >= dst.w || ty >= dst.h) continue;
      dst.data.set(src.data.subarray(si, si + 4), (ty * dst.w + tx) * 4);
    }
  }
}

function fillRect(img, x0, y0, w, h, color) {
  for (let y = y0; y < y0 + h; y++)
    for (let x = x0; x < x0 + w; x++)
      if (x >= 0 && y >= 0 && x < img.w && y < img.h) img.data.set(color, (y * img.w + x) * 4);
}

/* ── PNG ───────────────────────────────────────────── */

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function encodePng({ w, h, data }) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr.set([8, 6, 0, 0, 0], 8); // 8비트 RGBA
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0; // 필터 없음
    Buffer.from(data.buffer, data.byteOffset + y * w * 4, w * 4).copy(raw, y * (w * 4 + 1) + 1);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}
const dataUrl = (img) => `data:image/png;base64,${encodePng(img).toString('base64')}`;

/* ── 아틀라스 ──────────────────────────────────────── */

/** 높이순으로 줄을 채우는 단순 선반 배치. 몇십 장이면 이걸로 충분하다. */
function packAtlas(entries, width = 256, pad = 1) {
  const sorted = [...entries].sort((a, b) => b.img.h - a.img.h || a.sprite.id.localeCompare(b.sprite.id));
  let x = 0;
  let y = 0;
  let rowH = 0;
  const frames = {};
  for (const e of sorted) {
    if (x + e.img.w > width) {
      x = 0;
      y += rowH + pad;
      rowH = 0;
    }
    frames[e.sprite.id] = { x, y, w: e.img.w, h: e.img.h };
    x += e.img.w + pad;
    rowH = Math.max(rowH, e.img.h);
  }
  const atlas = makeImage(width, y + rowH);
  for (const e of sorted) blit(atlas, e.img, frames[e.sprite.id].x, frames[e.sprite.id].y);
  return { atlas, frames };
}

/* ── 견본 방 ───────────────────────────────────────── */

const KEYCAP_COLORS = [
  [0xed, 0x70, 0x88, 255],
  [0x2f, 0xa8, 0xef, 255],
  [0x3d, 0xba, 0x64, 255],
  [0xb7, 0x80, 0xf0, 255],
];
const KEYCAP_EDGE = [0x3d, 0x2a, 0x46, 255];

/** 슬롯 자리에 작품 키캡을 그려 넣은 사본. 렌더러가 할 일을 흉내 낸다(README 4절). */
function withKeycaps(sprite, img) {
  const out = { w: img.w, h: img.h, data: img.data.slice() };
  for (const [cx, cy] of sprite.slots ?? []) {
    if (sprite.kind === 'wall-item') {
      // 2×2, 키캡 6×6, 간격 2
      KEYCAP_COLORS.forEach((c, i) => {
        const x = cx - 7 + (i % 2) * 8;
        const y = cy - 7 + Math.floor(i / 2) * 8;
        fillRect(out, x, y, 6, 6, KEYCAP_EDGE);
        fillRect(out, x, y, 6, 5, c);
      });
    } else {
      // 2×2, 키캡 3×3, 간격 1. 오른쪽 열은 정면 기울기(가로 2 : 세로 1)만큼 2px 아래.
      KEYCAP_COLORS.forEach((c, i) => {
        const col = i % 2;
        const row = Math.floor(i / 2);
        const x = cx - 4 + col * 4;
        const y = cy - 4 + row * 4 + col * 2;
        fillRect(out, x, y, 3, 3, KEYCAP_EDGE);
        fillRect(out, x, y, 3, 2, c);
      });
    }
  }
  return out;
}

const WALL_ROWS = 3;
const WALL_H = WALL_ROWS * 32;

/*
 * 견본 방 배치. 없는 id는 건너뛴다 — 배치가 진행 중이어도 시트는 만들어진다.
 *   wallItems:  [id, 벽 'L'|'R', 열(0 = 모서리 쪽, 물건 하나가 2열), 줄(0 = 아래)]
 *   floorItems: [id, i, j, 반전]. (i, j)는 물건이 차지하는 칸 중 가장 뒤 칸.
 *               반전하면 footprint [fw, fd]가 바닥에서는 [fd, fw]가 된다.
 */
const ROOMS = [
  {
    title: '배치 0 · 아늑한 방',
    n: 6, wall: 'wall-cozy@1', floor: 'floor-cozy@1',
    wallItems: [['frame-wood@1', 'L', 0, 1], ['window-cozy@1', 'L', 3, 1], ['window-cozy@1', 'R', 1, 1], ['frame-wood@1', 'R', 4, 1]],
    floorItems: [
      ['shelf-3@1', 0, 2, false], ['plant-pot@1', 0, 5, false], ['desk-wood@1', 2, 0, false],
      ['chair-wood@1', 4, 1, true], ['pedestal-1@1', 3, 3, false], ['plant-pot@1', 5, 0, true],
    ],
  },
  {
    title: '배치 1 · 가구',
    n: 6, wall: 'wall-check-yellow@1', floor: 'floor-wood-dark@1',
    wallItems: [
      ['poster-star@1', 'L', 0, 1], ['clock-round@1', 'L', 2, 1], ['window-arch@1', 'L', 4, 1],
      ['garland-flag@1', 'R', 0, 2], ['corkboard@1', 'R', 2, 1], ['mirror-round@1', 'R', 4, 1],
    ],
    floorItems: [
      ['bed-cozy@1', 0, 0, false], ['bookcase-low@1', 0, 1, false], ['sofa-pink@1', 0, 3, true],
      ['floor-lamp@1', 0, 5, false], ['dresser-pastel@1', 3, 0, false], ['armchair-round@1', 5, 0, true],
      ['rug-round-pink@1', 2, 2, false], ['table-round@1', 2, 2, false], ['stool-mushroom@1', 3, 2, false],
      ['beanbag@1', 4, 3, false], ['easel@1', 2, 4, false], ['toybox@1', 4, 5, false],
    ],
  },
  {
    title: '배치 1 · 소품과 벽 장식',
    n: 6, wall: 'wall-star-lavender@1', floor: 'floor-carpet-blue@1',
    wallItems: [
      ['shelf-wall@1', 'L', 0, 1], ['poster-music@1', 'L', 2, 1], ['lights-string@1', 'L', 4, 2],
      ['rainbow-wall@1', 'R', 1, 1], ['frame-wood@1', 'R', 4, 1],
    ],
    floorItems: [
      ['piano-toy@1', 1, 0, false], ['fishbowl@1', 0, 1, false], ['books-pile@1', 0, 2, false],
      ['cactus-pot@1', 0, 4, false], ['flower-vase@1', 4, 0, false], ['rug-star@1', 2, 2, false],
      ['cushion-heart@1', 2, 2, false], ['cushion-keycap@1', 3, 2, false], ['teddy-bear@1', 1, 3, false],
      ['bunny-plush@1', 2, 3, false], ['ball-beach@1', 4, 2, false], ['blocks-stack@1', 3, 4, false],
      ['robot-toy@1', 5, 3, false], ['drum-toy@1', 4, 5, false],
    ],
  },
  { title: '배치 1 · 벽지·바닥 1', n: 3, wall: 'wall-brick-cream@1', floor: 'floor-tile-checker@1', wallItems: [], floorItems: [] },
  { title: '배치 1 · 벽지·바닥 2', n: 3, wall: 'wall-stripe-mint@1', floor: 'floor-grass@1', wallItems: [], floorItems: [] },
];

function composeRoom(byId, layout) {
  const { n: N } = layout;
  const W = N * 32 + 16;
  const oy = WALL_H + 8;
  const ox = W / 2;
  const H = oy + 16 * N + 8;
  const room = makeImage(W, H, [0xf2, 0xf1, 0xfd, 255]);
  const get = (id) => byId.get(id);

  const wall = get(layout.wall);
  if (wall) {
    for (let c = 0; c < N; c++) {
      for (let r = 0; r < WALL_ROWS; r++) {
        const lx = ox - (c + 1) * 16;
        blit(room, wall.img, lx, oy + (ox - lx) / 2 - (r + 1) * 32, -1);
        const rx = ox + c * 16;
        blit(room, mirror(wall.img), rx, oy + (rx - ox) / 2 - (r + 1) * 32, +1);
      }
    }
  }

  const floor = get(layout.floor);
  if (floor) {
    for (let i = 0; i < N; i++)
      for (let j = 0; j < N; j++) blit(room, floor.img, ox + (i - j) * 16 - 16, oy + (i + j) * 8);
  }

  for (const [id, side, c, r] of layout.wallItems) {
    const e = get(id);
    if (!e) continue;
    const img = withKeycaps(e.sprite, e.img);
    const top = (baseY) => baseY - (r + 1) * 32 + Math.floor((32 - img.h) / 2);
    if (side === 'L') {
      const lx = ox - (c + 2) * 16;
      blit(room, img, lx, top(oy + (ox - lx) / 2), -1);
    } else {
      const rx = ox + c * 16;
      blit(room, mirror(img), rx, top(oy + (rx - ox) / 2), +1);
    }
  }

  // 가장 앞 칸의 i+j가 작은 것(뒤)부터 그린다. 같으면 적힌 순서(러그 → 탁자).
  const placed = layout.floorItems
    .map(([id, i, j, flip], order) => {
      const e = get(id);
      if (!e) return null;
      const [fw, fd] = e.sprite.footprint ?? [1, 1];
      const [wi, wj] = flip ? [fd, fw] : [fw, fd]; // 바닥에서 차지하는 i·j 칸 수
      return { e, i, j, flip, wi, wj, depth: i + wi - 1 + (j + wj - 1), order };
    })
    .filter(Boolean)
    .sort((a, b) => a.depth - b.depth || a.order - b.order);
  for (const { e, i, j, flip, wi, wj } of placed) {
    let img = withKeycaps(e.sprite, e.img);
    if (flip) img = mirror(img);
    const band = 8 * (wi + wj);
    blit(room, img, ox + (i - j) * 16 - 16 - 16 * (wj - 1), oy + (i + j) * 8 + band - img.h);
  }
  return room;
}

/** 이음매 확인용 이어 붙이기. */
function tilePreview(e) {
  if (e.sprite.kind === 'wall-tile') {
    const img = makeImage(16 * 4, 32 * 2);
    for (let x = 0; x < 4; x++) for (let y = 0; y < 2; y++) blit(img, e.img, x * 16, y * 32);
    return img;
  }
  const img = makeImage(32 * 3, 16 * 3 + 8);
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) blit(img, e.img, 32 + (i - j) * 16, (i + j) * 8);
  return img;
}

/* ── 실행 ──────────────────────────────────────────── */

const files = readdirSync(ART).filter((f) => f.endsWith('.px.json')).sort();
const errors = [];
const entries = [];
for (const file of files) {
  let sprite;
  try {
    sprite = JSON.parse(readFileSync(join(ART, file), 'utf8'));
  } catch (e) {
    errors.push(`${file}: JSON이 아니다 — ${e.message}`);
    continue;
  }
  const errs = validate(file, sprite);
  errors.push(...errs);
  if (!errs.length) entries.push({ file, sprite, img: decode(sprite) });
}

if (errors.length) {
  console.error(`✗ ${errors.length}건\n` + errors.map((e) => `  · ${e}`).join('\n'));
  process.exit(1);
}
console.log(`✓ ${entries.length}개 통과`);
if (CHECK_ONLY) process.exit(0);

const { atlas, frames } = packAtlas(entries);
mkdirSync(OUT_PUBLIC, { recursive: true });
writeFileSync(join(OUT_PUBLIC, 'atlas.png'), encodePng(atlas));
const meta = {
  version: 1,
  size: [atlas.w, atlas.h],
  note: 'rot 1은 좌우 반전으로 그린다. 벽 타일·벽 물건은 렌더러가 기울인다(열 x를 floor(x/2)만큼).',
  frames: Object.fromEntries(
    entries.map(({ sprite }) => [
      sprite.id,
      {
        ...frames[sprite.id],
        kind: sprite.kind,
        ...(sprite.footprint ? { footprint: sprite.footprint } : {}),
        ...(sprite.slots?.length ? { slots: sprite.slots } : {}),
      },
    ]),
  ),
};
writeFileSync(join(OUT_PUBLIC, 'atlas.json'), JSON.stringify(meta, null, 2) + '\n');

const byId = new Map(entries.map((e) => [e.sprite.id, e]));
const rooms = ROOMS.map((layout) => ({ layout, img: composeRoom(byId, layout) }));
const cards = entries
  .map((e) => {
    const colors = new Set(e.sprite.rows.join('').replace(/\./g, '')).size;
    const shots = [dataUrl(withKeycaps(e.sprite, e.img))];
    if (e.sprite.kind === 'floor-item' || e.sprite.kind === 'wall-item') shots.push(dataUrl(mirror(e.img)));
    if (e.sprite.kind === 'wall-tile' || e.sprite.kind === 'floor-tile') shots.push(dataUrl(tilePreview(e)));
    return `<figure><div class="shots">${shots.map((s) => `<img src="${s}" alt="">`).join('')}</div>
      <figcaption><b>${e.sprite.id}</b><br>${e.sprite.kind}${
        e.sprite.footprint ? ` ${e.sprite.footprint.join('×')}칸` : ''
      } · ${e.sprite.size.join('×')} · ${colors}색${
        e.sprite.slots?.length ? ` · 슬롯 ${e.sprite.slots.length}` : ''
      }</figcaption></figure>`;
  })
  .join('\n');

mkdirSync(OUT_SHEET, { recursive: true });
writeFileSync(
  join(OUT_SHEET, 'sheet.html'),
  `<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>미니룸 견본 시트</title>
<style>
  body { font-family: -apple-system, "Apple SD Gothic Neo", sans-serif; background: #FEF4F8; color: #3D2A46; margin: 24px; }
  img { image-rendering: pixelated; display: block; }
  .room img { zoom: 3; }
  .rooms { display: flex; flex-wrap: wrap; gap: 24px; align-items: flex-start; }
  .grid { display: flex; flex-wrap: wrap; gap: 16px; }
  figure { margin: 0; background: #fff; border: 2px solid #F1CEDD; border-radius: 12px; padding: 12px; }
  .shots { display: flex; gap: 12px; align-items: flex-end; }
  .shots img { zoom: 4; }
  figcaption { font-size: 12px; margin-top: 8px; }
</style></head><body>
<h1>미니룸 견본 시트</h1>
<p>${entries.length}개 · 생성 ${new Date().toISOString()} · 키캡 색은 렌더러가 그릴 작품 자리 표시</p>
<h2>견본 방 (3배)</h2><div class="rooms">${rooms
  .map(({ layout, img }) => `<div class="room"><h3>${layout.title}</h3><img src="${dataUrl(img)}" alt="${layout.title}"></div>`)
  .join('')}</div>
<h2>아이템 (4배 · 원본 / 반전 또는 이어 붙이기)</h2><div class="grid">${cards}</div>
</body></html>\n`,
);
console.log(`→ public/room/atlas.png (${atlas.w}×${atlas.h}), atlas.json, art/room/out/sheet.html`);
