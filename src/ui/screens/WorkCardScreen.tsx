/**
 * ⑤ 작품 카드.
 *
 * 제목과 한 줄 힌트를 받는다. 공유는 여기서 바로 일어나지 않고,
 * 공유 게이트를 한 번 거친다 — 서버가 등장하는 유일한 관문이다.
 */

import { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { workBytes } from '../../storage/db';
import { explainFirebaseError, shareUrl, unshareWork } from '../../storage/remote';
import { adoptLocalRoom, dropWorkFromLocalRooms, loadOrCreateLocalRoom } from '../../storage/rooms';
import { claimShareReward } from '../../storage/wallet';
import type { Work } from '../../work-model/types';
import { t } from '../../i18n';
import { isTossApp } from '../../platform/toss';
import { HINT_MAX, TITLE_MAX } from '../../work-model/types';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { KeycapGrid, type GridHandle } from '../components/KeycapGrid';
import { StorageStatus } from '../components/StorageStatus';
import { useAppState } from '../state';
import { ShareGate } from './ShareGateScreen';

export function WorkCardScreen() {
  const nav = useNavigate();
  const [params] = useSearchParams();
  const { engine, draft, patchDraft, saveDraft } = useAppState();
  const gridRef = useRef<GridHandle>(null);
  const [gateOpen, setGateOpen] = useState(false);
  const [url, setUrl] = useState<string | null>(null);
  const [submittedGroupId, setSubmittedGroupId] = useState<string | null>(null);
  const [bytes, setBytes] = useState<number | null>(null);
  const [replaying, setReplaying] = useState(false);
  const [confirmStop, setConfirmStop] = useState(false);
  /** 성공 안내. 스스로 사라진다 — 아이가 닫을 것을 하나 더 만들지 않는다. */
  const [notice, setNotice] = useState('');
  const [shareError, setShareError] = useState('');

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(''), 3000);
    return () => clearTimeout(t);
  }, [notice]);

  useEffect(() => {
    if (!draft) {
      nav('/', { replace: true });
      return;
    }
    engine.setVisualHandler((e) => gridRef.current?.fire(e));
    void engine.prepare(draft.keys);
    workBytes(draft.id).then(setBytes).catch(() => setBytes(null));
    return () => engine.stop();
  }, [draft, engine, nav]);

  // 공연 화면에서 "방금 공연 다시 보기"로 넘어온 경우 바로 한 번 틀어준다.
  const autoReplayed = useRef(false);
  useEffect(() => {
    if (!draft || autoReplayed.current || params.get('replay') !== '1') return;
    autoReplayed.current = true;
    void replay();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft]);

  if (!draft) return null;

  async function replay() {
    if (!draft) return;
    await engine.unlock();
    setReplaying(true);
    gridRef.current?.clearTraces();
    engine.playReplay(draft, { onEnd: () => setReplaying(false) });
  }

  /** 그림·소리가 아직 안 붙은 비밀. 이대로 나가면 열리지 않는 비밀이 된다. */
  const incompleteSecrets = draft.secrets.filter(
    (s) => s.reveal.kind !== 'led' && !draft.assets.some((a) => a.id === s.reveal.assetId),
  ).length;

  const copy = async () => {
    const link = url ?? shareUrl(draft.id);
    try {
      await navigator.clipboard.writeText(link);
      setNotice(t('card.copied'));
    } catch {
      // prompt()를 띄우지 않는다. 링크는 이미 화면에 그대로 보이므로
      // 무엇을 하면 되는지만 알려주면 된다.
      setNotice(t('card.copyFailed'));
    }
  };

  const stopSharing = async () => {
    setConfirmStop(false);
    try {
      await unshareWork(draft.id);
      // 서버의 방은 unshareWork가 내렸다. 이 기기의 방에서도 내린다.
      await dropWorkFromLocalRooms(draft.id).catch((e) => console.warn('[card] 방에서 작품을 내리지 못했어요', e));
      patchDraft({ visibility: 'local' });
      setUrl(null);
      setNotice(t('card.shareStopped'));
    } catch (e) {
      setShareError(t('card.stopFailed', { reason: explainFirebaseError(e) }));
    }
  };

  return (
    <main className="screen card">
      <header className="bar">
        {!isTossApp() && (
          <button type="button" className="bar-back" onClick={() => nav(`/perform${params.get('g') ? `?g=${params.get('g')}` : ''}`)}>
            {t('card.backToPerform')}
          </button>
        )}
        <h1>{t('card.title')}</h1>
      </header>
      <StorageStatus />

      {/* 이 화면의 키캡은 볼거리다. "작품 다시 보기"로 재생하는 동안에만 밝아진다. */}
      <KeycapGrid ref={gridRef} keys={draft.keys} disabled muted={!replaying} />

      <button type="button" className="chip wide" onClick={replay} disabled={replaying}>
        {replaying ? t('card.replaying') : t('card.replay')}
      </button>

      <label className="field">
        <span>{t('card.titleField')}</span>
        <input
          value={draft.title}
          maxLength={TITLE_MAX}
          placeholder={t('card.titlePlaceholder')}
          onChange={(e) => patchDraft({ title: e.target.value })}
        />
        <em>
          {Array.from(draft.title).length}/{TITLE_MAX}
        </em>
      </label>

      <label className="field">
        <span>{t('card.hintField')}</span>
        <input
          value={draft.hint}
          maxLength={HINT_MAX}
          placeholder={t('card.hintPlaceholder')}
          onChange={(e) => patchDraft({ hint: e.target.value })}
        />
        <em>
          {Array.from(draft.hint).length}/{HINT_MAX}
        </em>
      </label>

      <p className="note">
        {t('card.author', { nick: draft.authorNick })}
        {bytes !== null && t('card.size', { kb: Math.round(bytes / 1024) })}
      </p>

      {/*
        * 숨긴 비밀 개수. 이 숫자가 감상자에게 그대로 나가는 값이라 공유 전에
        * 한 번은 보여야 한다.
        *
        * 그림·소리가 비어 있는 비밀은 따로 경고한다. 그대로 내보내면 감상자는
        * "비밀 2개"를 보고 없는 것 하나를 영원히 찾는다 — 공유 게이트(validateWork)도
        * 막지만, 막히고 나서 이유를 여기서 처음 보는 것보다 먼저 아는 편이 낫다.
        */}
      {draft.secrets.length > 0 && (
        <p className={incompleteSecrets > 0 ? 'warn' : 'note'}>
          <span aria-hidden>🤫</span>{' '}
          {incompleteSecrets > 0
            ? t('secret.cardIncomplete', { n: incompleteSecrets })
            : t('secret.cardCount', { n: draft.secrets.length })}
        </p>
      )}

      {!url && draft.visibility === 'local' && (
        <button
          type="button"
          className="big-cta"
          onClick={async () => {
            await saveDraft({ thumb: true });
            setGateOpen(true);
          }}
        >
          {t('card.share')}
        </button>
      )}

      {(url || draft.visibility === 'link') && (
        <section className="share-done">
          <p className="done-msg">{t('card.sharing')}</p>
          <code className="share-link">{url ?? shareUrl(draft.id)}</code>
          <div className="draw-row">
            <button type="button" className="chip" onClick={copy}>
              {t('card.copyLink')}
            </button>
            <button type="button" className="chip primary" onClick={() => nav(`/w/${draft.id}`)}>
              {t('card.goSee')}
            </button>
          </div>
          <button type="button" className="chip wide" onClick={() => setConfirmStop(true)}>
            {t('card.stopShare')}
          </button>
        </section>
      )}

      {draft.visibility === 'group' && (
        <section className="share-done">
          <p className="done-msg">{t('card.groupShared')}</p>
          {submittedGroupId && (
            <button type="button" className="chip primary wide" onClick={() => nav(`/feed?g=${submittedGroupId}`)}>
              {t('card.goGroup')}
            </button>
          )}
          <button type="button" className="chip wide" onClick={() => setConfirmStop(true)}>
            {t('card.stopShare')}
          </button>
        </section>
      )}

      {/* 결과는 화면 안에서 알린다. 스크린리더도 읽도록 live 영역으로 둔다. */}
      <p className="note" role="status" aria-live="polite">
        {notice}
      </p>
      {shareError && <p className="warn">{shareError}</p>}

      <button type="button" className="chip wide" onClick={() => nav('/')}>
        {t('card.toHome')}
      </button>

      {confirmStop && (
        <ConfirmDialog
          title={t('card.stopTitle')}
          detail={t('card.stopDetail')}
          confirmLabel={t('card.stopShare')}
          onConfirm={() => void stopSharing()}
          onCancel={() => setConfirmStop(false)}
        />
      )}

      {gateOpen && (
        <ShareGate
          work={draft}
          initialGroupId={params.get('g') || undefined}
          onCancel={() => setGateOpen(false)}
          onDone={(link, published, submittedGroups) => {
            setGateOpen(false);
            setUrl(published.visibility === 'link' ? link : null);
            setSubmittedGroupId(published.visibility === 'group' ? submittedGroups?.[0] ?? params.get('g') : null);
            patchDraft({
              visibility: published.visibility,
              assets: published.assets,
              authorUid: published.authorUid,
              authorNick: published.authorNick,
            });
            void afterShared(published);
          }}
        />
      )}
    </main>
  );
}

/**
 * 공유가 끝난 뒤 — 잼을 청구하고, 계정 없이 꾸미던 방을 이 계정의 방으로 올린다.
 *
 * 둘 다 실패해도 공유는 이미 성공했다. 보상은 화면 위 토스트로 알리고(wallet.ts),
 * 방은 다음에 홈을 열 때 syncMyRoom이 다시 맞춘다. 그래서 여기서는 기다리지 않는다.
 */
async function afterShared(work: Work): Promise<void> {
  await claimShareReward(work.id);
  const uid = work.authorUid;
  if (!uid) return;
  try {
    const local = await loadOrCreateLocalRoom(work.authorNick, uid);
    await adoptLocalRoom(uid, local);
  } catch (e) {
    console.warn('[card] 방을 계정에 올리지 못했어요', e);
  }
}
