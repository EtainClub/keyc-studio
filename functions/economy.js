/**
 * 잼 경제 — 순수 규칙. Firestore를 모른다(index.js가 트랜잭션 안에서 부른다).
 *
 * 설계: docs/miniroom-design.html §07 · §08 · §16. 숫자는 “출발값”이다(§10).
 * 값을 바꾸면 그 문서의 표도 바꾼다.
 */

import { createHash } from 'node:crypto';

/** 한 번에 주는 양. */
export const REWARD = {
  share: 20,
  /** 비밀 반응이 하나 이상 든 작품을 공유하면 공유 보상에 더한다. */
  secretBonus: 5,
  /** 다른 사람이 내 작품을 끝까지 들었다 — (작품, 감상자) 평생 1회. */
  listen: 2,
  /** 남의 방에서 작품을 끝까지 플레이했다 — (방, 날짜) 1회. */
  visit: 3,
};

/** 업적 — 평생 1회, 일일 상한 밖. P0은 첫 공유 하나. */
export const ACHIEVEMENT = {
  'first-share': 100,
};

/** 하루(한국 시간) 상한. total은 업적을 뺀 모든 획득의 합. */
export const DAILY_CAP = {
  total: 200,
  shareCount: 3,
  listen: 30,
  visit: 15,
};

/**
 * 감상자 자격 — 지갑이 생긴 지(= 처음 공유한 지) 24시간이 지났어야 한다.
 * 익명 계정은 공짜로 무한히 만들 수 있으므로, 남이 해 주는 행동에 붙은 보상은
 * 부계정 농사의 대상이다(§16). 지갑이 있다는 것은 공유 관문을 한 번 지났다는 뜻이기도 하다.
 */
export const LISTENER_MIN_AGE_MS = 24 * 60 * 60 * 1000;

/** 공유 보상 품질 기준. 미달이면 공유는 되고 보상만 없다. */
export const QUALITY = {
  minDurationMs: 5_000,
  minPresses: 8,
};

const KST_OFFSET_MS = 9 * 60 * 60 * 1000;

/** 한국 시간 날짜 'YYYY-MM-DD'. 한국은 서머타임이 없어 고정 오프셋으로 충분하다. */
export function kstDay(ms) {
  return new Date(ms + KST_OFFSET_MS).toISOString().slice(0, 10);
}

/** 오늘 획득 기록. 지갑의 day가 오늘이 아니면 0부터 시작한다. */
export function todayOf(wallet, day) {
  const empty = { total: 0, shareCount: 0, listen: 0, visit: 0 };
  if (!wallet || wallet.day !== day || !wallet.today) return empty;
  return { ...empty, ...wallet.today };
}

/**
 * 이번 획득에서 실제로 줄 수 있는 양과 갱신된 오늘 기록.
 * category: 'share' | 'listen' | 'visit'. 상한을 넘는 부분은 잘린다(0일 수 있다).
 */
export function planGrant(today, category, amount) {
  const next = { ...today };
  let granted = Math.max(0, Math.min(amount, DAILY_CAP.total - today.total));
  if (category === 'share') {
    if (today.shareCount >= DAILY_CAP.shareCount) granted = 0;
    if (granted > 0) next.shareCount = today.shareCount + 1;
  } else if (category === 'listen' || category === 'visit') {
    granted = Math.min(granted, Math.max(0, DAILY_CAP[category] - today[category]));
    next[category] = today[category] + granted;
  }
  next.total = today.total + granted;
  return { granted, today: next };
}

function countPresses(work) {
  const events = Array.isArray(work?.replay?.events) ? work.replay.events : [];
  return events.filter((e) => e?.type === 'keyDown').length;
}

/** 품질 기준 미달 사유 목록. 빈 배열이면 통과. */
export function qualityProblems(work) {
  const problems = [];
  if (!(Number(work?.replay?.durationMs) >= QUALITY.minDurationMs)) problems.push('short');
  if (countPresses(work) < QUALITY.minPresses) problems.push('fewPresses');
  return problems;
}

/**
 * 내용 지문 — “같은 키캡 묶음”이면 같은 값.
 *
 * 리플레이는 넣지 않는다. 같은 키캡으로 연주만 다시 해서 올린 것은 새 창작으로 치지 않는다.
 * 그림·녹음은 자산 id가 아니라 바이트 해시(asset.hash)로 본다 — 같은 그림을 새 작품에
 * 다시 그려 넣어도 id만 바뀌고 해시는 같다. 아무것도 안 바꾼 기본 작품끼리도 같은 지문이 된다.
 */
export function contentFingerprint(work) {
  const assets = new Map((Array.isArray(work?.assets) ? work.assets : []).map((a) => [a?.id, a?.hash ?? '']));
  const keys = (Array.isArray(work?.keys) ? work.keys : []).map((k) => [
    k?.appearance?.baseColor ?? '',
    k?.appearance?.artAssetId ? assets.get(k.appearance.artAssetId) ?? '?' : '',
    k?.appearance?.face ?? '',
    k?.material ?? '',
    k?.sound?.presetId ?? '',
    k?.sound?.assetId ? assets.get(k.sound.assetId) ?? '?' : '',
    k?.sound?.pitch ?? 1,
    k?.motion ?? '',
    k?.led ?? '',
    k?.trace?.type ?? 'none',
    k?.trace?.type === 'myStamp@1' && k?.trace?.assetId ? assets.get(k.trace.assetId) ?? '?' : '',
  ]);
  const canonical = JSON.stringify({ tempo: work?.tempo?.preset ?? '', keys });
  return createHash('sha256').update(canonical).digest('hex').slice(0, 24);
}

/** 작품의 키캡 바탕색 넷 — 방 전시 요약(preview)에 쓴다. */
export function keyColors(work) {
  const keys = Array.isArray(work?.keys) ? work.keys : [];
  const color = (i) => {
    const c = keys[i]?.appearance?.baseColor;
    return typeof c === 'string' && /^#[0-9A-Fa-f]{6}$/.test(c) ? c : '#CCCCCC';
  };
  return [color(0), color(1), color(2), color(3)];
}
