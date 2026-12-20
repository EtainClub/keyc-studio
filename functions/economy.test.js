import { describe, expect, it } from 'vitest';
import {
  DAILY_CAP,
  contentFingerprint,
  keyColors,
  kstDay,
  planGrant,
  qualityProblems,
  todayOf,
} from './economy.js';

const key = (color, extra = {}) => ({
  appearance: { baseColor: color, artAssetId: null, face: 'none' },
  material: 'plastic',
  sound: { assetId: null, presetId: 'tok@1', pitch: 1, gain: 1 },
  motion: 'squish@1',
  led: 'none',
  trace: { type: 'none', color: '#000000', behavior: 'fade', assetId: null },
  ...extra,
});

const work = (overrides = {}) => ({
  tempo: { preset: 'normal', bpm: 100 },
  keys: [key('#ED7088'), key('#2FA8EF'), key('#3DBA64'), key('#B780F0')],
  assets: [],
  replay: {
    seed: 1,
    durationMs: 14_400,
    events: Array.from({ length: 10 }, (_, i) => ({ i, t: i * 100, type: 'keyDown', key: i % 4 })),
  },
  secrets: [],
  ...overrides,
});

describe('kstDay', () => {
  it('한국 시간 자정에 날짜가 바뀐다', () => {
    // 2026-12-19 14:59:59Z = 23:59:59 KST, 15:00:00Z = 다음 날 00:00 KST
    expect(kstDay(Date.UTC(2026, 11, 19, 14, 59, 59))).toBe('2026-12-19');
    expect(kstDay(Date.UTC(2026, 11, 19, 15, 0, 0))).toBe('2026-12-20');
  });
});

describe('todayOf', () => {
  it('다른 날의 기록은 0부터 시작한다', () => {
    const wallet = { day: '2026-12-18', today: { total: 150, shareCount: 3, listen: 30, visit: 15 } };
    expect(todayOf(wallet, '2026-12-19')).toEqual({ total: 0, shareCount: 0, listen: 0, visit: 0 });
    expect(todayOf(wallet, '2026-12-18').total).toBe(150);
    expect(todayOf(undefined, '2026-12-19').total).toBe(0);
  });
});

describe('planGrant', () => {
  const zero = { total: 0, shareCount: 0, listen: 0, visit: 0 };

  it('공유는 하루 3작품까지', () => {
    let today = zero;
    const granted = [];
    for (let n = 0; n < 4; n++) {
      const plan = planGrant(today, 'share', 20);
      granted.push(plan.granted);
      today = plan.today;
    }
    expect(granted).toEqual([20, 20, 20, 0]);
    expect(today.shareCount).toBe(DAILY_CAP.shareCount);
  });

  it('감상 보상은 하루 30에서 멈춘다', () => {
    let today = zero;
    let sum = 0;
    for (let n = 0; n < 20; n++) {
      const plan = planGrant(today, 'listen', 2);
      sum += plan.granted;
      today = plan.today;
    }
    expect(sum).toBe(DAILY_CAP.listen);
  });

  it('전체 상한을 넘는 부분은 잘린다', () => {
    const plan = planGrant({ ...zero, total: 195 }, 'share', 20);
    expect(plan.granted).toBe(5);
    expect(plan.today.total).toBe(200);
    expect(planGrant(plan.today, 'visit', 3).granted).toBe(0);
  });
});

describe('qualityProblems', () => {
  it('충분히 길고 많이 누른 공연은 통과', () => {
    expect(qualityProblems(work())).toEqual([]);
  });
  it('짧거나 거의 안 누른 공연은 보상 대상이 아니다', () => {
    expect(qualityProblems(work({ replay: { seed: 1, durationMs: 3000, events: [] } }))).toEqual([
      'short',
      'fewPresses',
    ]);
  });
  it('keyUp·loop 이벤트는 누름으로 세지 않는다', () => {
    const events = Array.from({ length: 20 }, (_, i) => ({ i, t: i, type: 'keyUp', key: 0 }));
    expect(qualityProblems(work({ replay: { seed: 1, durationMs: 9000, events } }))).toEqual(['fewPresses']);
  });
});

describe('contentFingerprint', () => {
  it('연주만 다르고 키캡이 같으면 같은 지문', () => {
    const a = work();
    const b = work({ replay: { seed: 99, durationMs: 9_000, events: [] } });
    expect(contentFingerprint(a)).toBe(contentFingerprint(b));
  });

  it('색 하나만 바뀌어도 다른 지문', () => {
    const b = work();
    b.keys[2] = key('#FFFFFF');
    expect(contentFingerprint(work())).not.toBe(contentFingerprint(b));
  });

  it('그림은 자산 id가 아니라 바이트 해시로 본다', () => {
    const withArt = (assetId, hash) =>
      work({
        keys: [key('#ED7088', { appearance: { baseColor: '#ED7088', artAssetId: assetId, face: 'none' } }), key('#2FA8EF'), key('#3DBA64'), key('#B780F0')],
        assets: [{ id: assetId, kind: 'art', hash }],
      });
    expect(contentFingerprint(withArt('aaaa1111', 'h1'))).toBe(contentFingerprint(withArt('bbbb2222', 'h1')));
    expect(contentFingerprint(withArt('aaaa1111', 'h1'))).not.toBe(contentFingerprint(withArt('aaaa1111', 'h2')));
  });
});

describe('keyColors', () => {
  it('이상한 값은 회색으로 바꾼다', () => {
    expect(keyColors({ keys: [key('#ED7088'), key('red'), {}, null] })).toEqual([
      '#ED7088',
      '#CCCCCC',
      '#CCCCCC',
      '#CCCCCC',
    ]);
  });
});
