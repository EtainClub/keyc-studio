/**
 * 잼 — 잔액 칩과 보상 토스트.
 *
 * 칩은 계정이 있고 지갑이 생긴 뒤에만 보인다. 지갑은 첫 공유 보상 때 서버가 만든다 —
 * 그 전에는 “0”을 보여 주지 않는다. 아직 시작하지 않은 것을 빈 통장처럼 보이게 할 이유가 없다.
 */

import { useEffect, useState } from 'react';
import { loadAtlas, type Frame } from './room-atlas';
import { t } from '../../i18n';
import { currentUid, watchUser } from '../../storage/firebase';
import { fetchWallet, onReward, type RewardEvent } from '../../storage/wallet';

export function JamIcon() {
  const [frame, setFrame] = useState<Frame>();
  useEffect(() => {
    void loadAtlas().then((a) => setFrame(a.frames['jam-icon-24@1'])).catch(() => {});
  }, []);
  if (!frame) return null;
  return <span className="jam-icon" aria-hidden="true" style={{
    backgroundImage: `url(${import.meta.env.BASE_URL}room/atlas.png)`,
    backgroundPosition: `-${frame.x}px -${frame.y}px`,
  }} />;
}

export function JamChip({ uid }: { uid: string | null }) {
  const [balance, setBalance] = useState<number | null>(null);

  useEffect(() => {
    let alive = true;
    if (!uid) {
      setBalance(null);
      return;
    }
    const load = () =>
      fetchWallet(uid)
        .then((w) => alive && setBalance(w ? w.balance : null))
        .catch(() => {});
    void load();
    // 보상이 생기면 다시 읽는다. 서버가 알려 준 잔액이 있으면 그걸 바로 쓴다.
    const off = onReward((e) => {
      if (e.balance !== null) setBalance(e.balance);
      else void load();
    });
    return () => {
      alive = false;
      off();
    };
  }, [uid]);

  if (balance === null) return null;
  return (
    <span className="jam-chip" role="status" aria-label={t('jam.chipAria', { n: balance })}>
      <JamIcon />
      {balance}
    </span>
  );
}

function messageOf(e: RewardEvent): string {
  switch (e.kind) {
    case 'share':
      return t('jam.share', { n: e.amount });
    case 'firstShare':
      return t('jam.firstShare', { n: e.amount });
    case 'visit':
      return t('jam.visit', { n: e.amount });
    case 'miss':
      if (e.reason === 'duplicate') return t('jam.missDuplicate');
      if (e.reason === 'dailyCap') return t('jam.missDailyCap');
      return t('jam.missQuality');
  }
}

/** 앱 어디서 생긴 보상이든 화면 위에 잠깐 띄운다. 여러 개가 오면 차례로. */
export function RewardToast() {
  const [queue, setQueue] = useState<RewardEvent[]>([]);

  useEffect(() => onReward((e) => setQueue((q) => [...q, e])), []);

  const current = queue[0];
  useEffect(() => {
    if (!current) return;
    const timer = setTimeout(() => setQueue((q) => q.slice(1)), 2600);
    return () => clearTimeout(timer);
  }, [current]);

  return (
    <div className="jam-toast-host" aria-live="polite">
      {current ? (
        <p className={`jam-toast${current.kind === 'miss' ? ' miss' : ''}`}>
          {current.kind === 'miss' ? null : <JamIcon />}
          {messageOf(current)}
        </p>
      ) : null}
    </div>
  );
}

/** 지금 로그인한 uid. 복구 코드로 계정을 갈아타면 따라 바뀐다. */
export function useAuthUid(): string | null {
  const [uid, setUid] = useState<string | null>(() => currentUid());
  useEffect(() => watchUser((user) => setUid(user?.uid ?? null)), []);
  return uid;
}
