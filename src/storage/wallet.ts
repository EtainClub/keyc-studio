/**
 * 잼 지갑 — 읽기와 보상 알림.
 *
 * 잔액은 서버만 쓴다(firestore.rules: wallets). 여기서는 읽고, 보상이 생겼을 때 화면에 알린다.
 * 보상 알림을 이벤트로 두는 이유: 보상은 공유 화면·감상 화면 등 여러 곳에서 생기지만
 * 잔액 칩과 토스트는 한 곳에 있다.
 */

import { doc, getDoc } from 'firebase/firestore/lite';
import { httpsCallable } from 'firebase/functions';
import { firestore, functions, isFirebaseConfigured } from './firebase';

export type Wallet = { balance: number };

export async function fetchWallet(uid: string): Promise<Wallet | null> {
  if (!isFirebaseConfigured) return null;
  const snap = await getDoc(doc(firestore(), 'wallets', uid));
  if (!snap.exists()) return null;
  return { balance: Number(snap.data().balance) || 0 };
}

export type RewardEvent = {
  /** 이번에 생긴 잼(업적 포함). 'miss'면 0. */
  amount: number;
  /** 'miss' — 공유는 됐지만 잼이 없다. 이유를 아이 말로 알려 줘야 다음 작품이 달라진다. */
  kind: 'share' | 'firstShare' | 'visit' | 'miss';
  /** kind === 'miss'일 때 서버가 준 이유. */
  reason?: 'quality' | 'duplicate' | 'dailyCap';
  /** 서버가 알려 준 새 잔액. 모르면 null — 칩이 다시 읽는다. */
  balance: number | null;
};

type Listener = (e: RewardEvent) => void;
const listeners = new Set<Listener>();

export function onReward(cb: Listener): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export function emitReward(e: RewardEvent): void {
  for (const cb of listeners) cb(e);
}

export type ShareRewardResult = {
  granted: number;
  achievement?: number;
  /** null이면 지급. 'already' · 'quality' · 'duplicate' · 'dailyCap' · 'notShared' */
  reason: string | null;
  problems?: string[];
  balance?: number;
};

/**
 * 공유 직후 보상을 청구한다. 실패는 삼킨다 — 공유는 이미 끝났고, 보상은 다음 공유에서도 판정된다.
 * 결과는 화면이 “왜 이번엔 잼이 없는지”를 말할 때 쓴다.
 */
export async function claimShareReward(workId: string): Promise<ShareRewardResult | null> {
  if (!isFirebaseConfigured) return null;
  try {
    const fn = httpsCallable<{ workId: string }, ShareRewardResult>(functions(), 'claimShareReward');
    const { data } = await fn({ workId });
    if (data.granted > 0) {
      emitReward({ amount: data.granted, kind: 'share', balance: null });
    }
    if (data.achievement) {
      emitReward({ amount: data.achievement, kind: 'firstShare', balance: data.balance ?? null });
    }
    // 'already'(같은 작품 재공유)·'notShared'는 말할 것이 없다 — 아이가 한 일이 잘못된 게 아니다.
    if (data.reason === 'quality' || data.reason === 'duplicate' || data.reason === 'dailyCap') {
      emitReward({ amount: 0, kind: 'miss', reason: data.reason, balance: data.balance ?? null });
    }
    return data;
  } catch (e) {
    console.warn('[wallet] 공유 보상 청구 실패', workId, e);
    return null;
  }
}
