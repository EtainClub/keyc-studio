/**
 * ① 홈 = 내 방.
 *
 * 화면의 주인공은 미니룸이다(docs/miniroom-design.html §13). 지금까지 홈에 있던 작품 목록은
 * 방 안의 “작품 서랍”으로 들어갔다. 맨 위에 오늘의 미션 한 줄, 그 아래 방, 그 아래 도구 셋.
 *
 * 방은 로컬 우선이다 — 계정이 없어도 스타터 방이 바로 생기고 작품을 걸 수 있다(rooms.ts).
 * 내 작품 목록은 IndexedDB에서 읽는다. 다른 사람의 공개 작품은 FeedScreen이 따로 읽는다.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { t } from '../../i18n';
import { hangWork, unhangWork } from '../../room-model/layout';
import type { DisplayPreview, DisplayRef, Room } from '../../room-model/types';
import { cancelWorkBackup, deleteAccountBackup } from '../../storage/account';
import {
  deleteWorkRecord,
  getWorkRecord,
  listWorkRecords,
  putRoomRecord,
  putWorkRecord,
  type WorkRecord,
} from '../../storage/db';
import {
  RoomSaveError,
  adoptLocalRoom,
  dropWorkFromLocalRooms,
  loadOrCreateLocalRoom,
  saveRoomRemote,
  syncMyRoom,
} from '../../storage/rooms';
import { shareOrigin } from '../../storage/share-url';
import { renderListThumb, THUMB_VERSION } from '../../storage/thumbnail';
import { missionOfDay } from '../../work-model/missions';
import type { Work } from '../../work-model/types';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { JamChip, useAuthUid } from '../components/Jam';
import { RoomEditor } from './RoomEditor';
import { RoomView } from '../components/RoomView';
import { WorkThumbnail } from '../components/WorkThumbnail';
import { ProfileAvatar } from '../components/ProfileAvatar';
import { isShareCurrent } from '../draft-state';
import { useModalShell } from '../hooks';
import { useAppState } from '../state';

/** 작품에서 방 전시 요약을 만든다. 서버는 공개 방에서 같은 값을 작품 문서로 다시 채운다. */
function previewOf(work: Work): DisplayPreview {
  const colors = work.keys.map((k) => k.appearance.baseColor) as DisplayPreview['colors'];
  return { title: work.title, nick: work.authorNick, colors };
}

/**
 * 이 기기에 있는 작품이면 요약을 지금 값으로 바꿔 그린다 — 걸어 둔 뒤 색을 고쳤어도 방이 따라간다.
 * 이 기기에 없는 작품(다른 기기에서 건 것)은 저장된 요약을 그대로 쓴다.
 */
function withLocalPreviews(room: Room, records: WorkRecord[]): Room {
  const byId = new Map(records.map((r) => [r.work.id, r.work]));
  return {
    ...room,
    displays: room.displays.map((d) => {
      const work = byId.get(d.workId);
      return work ? { ...d, preview: previewOf(work) } : d;
    }),
  };
}

type Picking = { pid: string; slot: number };

export function HomeScreen() {
  const nav = useNavigate();
  const { engine, startNewDraft, openDraft, profile, account, syncRevision } = useAppState();
  const [records, setRecords] = useState<WorkRecord[]>([]);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  /** 지우기를 누른 작품. 확인 창이 뜨는 동안 무엇을 지우는지 들고 있는다. */
  const [pendingDelete, setPendingDelete] = useState<WorkRecord | null>(null);
  /** 계정 백업을 못 지웠을 때. 로컬만 지우면 나중에 혼자 돌아오므로 알려야 한다. */
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const profileMenuRef = useRef<HTMLDivElement>(null);
  const mission = missionOfDay();
  const uid = useAuthUid();
  const [room, setRoom] = useState<Room | null>(null);
  const [roomError, setRoomError] = useState(false);
  /** 작품 서랍. picking이 있으면 “어느 작품을 걸까” 고르는 중이다. */
  const [drawer, setDrawer] = useState<{ picking: Picking | null } | null>(null);
  /** 걸린 작품을 누른 칸. */
  const [slotSheet, setSlotSheet] = useState<{ pid: string; slot: number; display: DisplayRef } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [editor, setEditor] = useState<'shop' | 'bag' | null>(null);
  const [sending, setSending] = useState(false);

  const refresh = useCallback(() => {
    listWorkRecords().then(setRecords).catch(() => setRecords([]));
  }, []);

  useEffect(refresh, [refresh, syncRevision]);

  /*
   * 방 불러오기 — 이 기기의 방을 먼저 그리고, 계정이 있으면 서버와 맞춘 결과로 바꾼다.
   * 서버를 기다리느라 빈 화면을 보여 주지 않는다.
   */
  useEffect(() => {
    let alive = true;
    (async () => {
      const local = await loadOrCreateLocalRoom(profile.name);
      if (!alive) return;
      setRoom(local);
      if (!uid) return;
      const synced = await syncMyRoom(uid, local);
      if (alive) setRoom(synced);
    })().catch((e) => {
      console.warn('[home] 방을 불러오지 못했어요', e);
      if (alive) setRoomError(true);
    });
    return () => {
      alive = false;
    };
  }, [uid, syncRevision, profile.name]);

  const shownRoom = useMemo(() => (room ? withLocalPreviews(room, records) : null), [room, records]);

  /**
   * 방을 바꾼다 — 이 기기, 화면, (올라가 있으면) 서버 순서로.
   * 서버가 거절하면(링크 방에 아직 공유 안 한 작품 등) 바꾸기 전으로 되돌린다.
   * 이 기기와 서버의 방이 다른 채로 남으면 다음 동기화가 어느 쪽을 이길지 아이가 알 수 없다.
   */
  const commit = async (next: Room) => {
    if (saving || sending) return;
    const before = room;
    setSaving(true);
    setNotice(null);
    try {
      await putRoomRecord(next);
      setRoom(next);
      if (!uid || next.ownerUid !== uid) return;
      try {
        setRoom(await saveRoomRemote(next));
      } catch (error) {
        if (error instanceof RoomSaveError && error.reason && before) {
          await putRoomRecord(before);
          setRoom(before);
          setNotice(explainRoomError(error));
        } else {
          setNotice(t('room.saveFailed'));
        }
      }
    } catch {
      setNotice(t('room.localFailed'));
    } finally {
      setSaving(false);
    }
  };

  const makePrivate = async () => {
    if (!room || !uid || room.ownerUid !== uid) return;
    setSending(true);
    try {
      setRoom(await saveRoomRemote({ ...room, visibility: 'private' }));
      setNotice(t('room.hidden'));
    } catch {
      setNotice(t('room.hideFailed'));
    } finally {
      setSending(false);
    }
  };

  const titleOf = (workId: string) =>
    records.find((r) => r.work.id === workId)?.work.title ||
    room?.displays.find((d) => d.workId === workId)?.preview?.title ||
    t('common.untitled');

  const explainRoomError = (e: RoomSaveError): string => {
    if (e.reason === 'groupWork') return t('room.sendGroupWork');
    if (e.reason === 'notShared') return t('room.sendNotShared', { titles: e.workIds.map(titleOf).join(', ') });
    return t('room.sendFailed');
  };

  const hang = (picking: Picking, record: WorkRecord) => {
    setDrawer(null);
    if (!room) return;
    if (record.work.visibility === 'group') {
      setNotice(t('room.sendGroupWork'));
      return;
    }
    void commit(hangWork(room, picking.pid, picking.slot, record.work.id, previewOf(record.work), Date.now()));
  };

  const onSlot = (pid: string, slot: number, display: DisplayRef | undefined) => {
    void engine.unlock();
    if (saving || sending) return;
    if (display) setSlotSheet({ pid, slot, display });
    else setDrawer({ picking: { pid, slot } });
  };

  /**
   * 방 보내기 — 링크로 열리게 바꾸고 링크를 건넨다.
   *
   * 방은 계정이 있어야 올라간다. 공유 관문을 지나 계정이 생기기 전이면 그 사실을 말해 준다.
   * 이 기능 전에 작품을 공유해 둔 사람은 계정은 있는데 방이 아직 안 올라가 있다 — 그때는 여기서 올린다.
   */
  const send = async () => {
    if (!room || sending) return;
    const hasShared = records.some((r) => r.published);
    if (!uid || (room.ownerUid !== uid && !hasShared)) {
      setNotice(t('room.sendNeedsAccount'));
      return;
    }
    setSending(true);
    try {
      const mine = room.ownerUid === uid ? room : await adoptLocalRoom(uid, room);
      setRoom(mine);
      const saved = await saveRoomRemote({
        ...mine, ownerNick: profile.name, visibility: 'link', updatedAt: Date.now(),
      });
      setRoom(saved);
      const link = `${shareOrigin(window.location)}/r/${saved.id}`;
      if (navigator.share) {
        await navigator.share({ url: link }).catch(() => {});
      } else {
        await navigator.clipboard.writeText(link);
        setNotice(t('room.sendCopied'));
      }
    } catch (e) {
      console.warn('[home] 방 보내기 실패', e);
      setNotice(e instanceof RoomSaveError ? explainRoomError(e) : t('room.sendFailed'));
    } finally {
      setSending(false);
    }
  };

  /**
   * 썸네일이 없는 작품에 뒤늦게 하나 만들어 준다.
   *
   * 썸네일은 `saveDraft({thumb: true})`를 지나야 생긴다. 그런데 그 지점은 몇 군데뿐이라
   * **만들다 만 작품**은 썸네일 없이 남고, **계정에서 복원한 작품**은 아예 못 받는다
   * (썸네일은 로컬 전용이라 클라우드 문서에 없다). 둘 다 홈에서 빈 카드로 보인다.
   *
   * 여기서 만들어 저장해 두면 다음부터는 곧바로 뜬다. 한 작품당 한 번뿐인 비용이다.
   */
  useEffect(() => {
    let alive = true;
    // 판이 다른 썸네일도 '없는 것'으로 친다 — 예전 어두운 배경이 구워진 것들이다.
    const missing = records.filter((r) => !r.thumb || r.thumbV !== THUMB_VERSION);
    if (missing.length === 0) return;

    (async () => {
      for (const record of missing) {
        const thumb = await renderListThumb(record.work).catch(() => undefined);
        if (!alive || !thumb) continue;
        // 만드는 사이에 지워졌을 수 있다. 없어진 작품을 되살려 쓰지 않는다.
        const current = await getWorkRecord(record.work.id).catch(() => undefined);
        if (!alive || !current) continue;
        await putWorkRecord({ ...current, thumb, thumbV: THUMB_VERSION }).catch(() => {});
        if (!alive) return;
        setRecords((prev) =>
          prev.map((r) =>
            r.work.id === record.work.id ? { ...r, thumb, thumbV: THUMB_VERSION } : r,
          ),
        );
      }
    })();

    return () => {
      alive = false;
    };
  }, [records]);

  useEffect(() => {
    if (!profileMenuOpen) return;
    const closeOutside = (event: PointerEvent) => {
      if (!profileMenuRef.current?.contains(event.target as Node)) setProfileMenuOpen(false);
    };
    const closeWithEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setProfileMenuOpen(false);
    };
    document.addEventListener('pointerdown', closeOutside);
    document.addEventListener('keydown', closeWithEscape);
    return () => {
      document.removeEventListener('pointerdown', closeOutside);
      document.removeEventListener('keydown', closeWithEscape);
    };
  }, [profileMenuOpen]);

  const create = async () => {
    // 홈의 첫 탭이 오디오 unlock 기회다. 여기서 풀어두면 만들기 화면의 첫 소리가 즉시 난다.
    void engine.unlock();
    // 첫 작품 전의 긴 안내는 완료 전에 한 화면을 더 통과하게 만들었다. 기본 키캡은
    // 이미 연주 가능하고 CreateScreen에 한 줄 안내가 있으므로 바로 만들기로 보낸다.
    // 자세한 사용법은 프로필 메뉴의 "사용법"에서 언제든 다시 연다.
    await startNewDraft();
    nav('/create');
  };

  /**
   * 아직 공유하지 않은 작품은 "만들다 만 것"이다 — 열면 이어서 만든다.
   * 공유한 작품은 완성품이므로 감상 화면으로 간다.
   */
  const open = async (record: WorkRecord) => {
    void engine.unlock();
    if (isShareCurrent(record.work, record.published)) {
      nav(`/w/${record.work.id}`);
      return;
    }
    await openDraft(record.work.id);
    nav('/create');
  };

  /**
   * 작품 지우기 — 로컬과 계정 백업 **둘 다** 지워야 진짜 지워진다.
   *
   * 하나라도 남으면 다음 동기화가 되살린다: 클라우드 문서가 남아 있으면
   * syncAccountWorks가 로컬로 복원하고, 예약된 백업 타이머가 살아 있으면
   * 방금 지운 작품을 클라우드에 다시 올린다. 그래서 순서가 이렇다.
   *
   *   ① 예약된 백업 취소 — 안 그러면 1.8초 뒤에 되살아난다
   *   ② 클라우드 백업 삭제 — 로컬보다 먼저다. 로컬을 먼저 지우면 그 사이에 도는
   *      동기화가 "클라우드에만 있는 작품"으로 보고 도로 내려받는다
   *   ③ 로컬 삭제
   *
   * ②가 실패하면 로컬도 지우지 않는다. 반쪽만 지우면 지운 줄 알았던 작품이
   * 나중에 혼자 돌아오는데, 그게 그냥 실패하는 것보다 나쁘다.
   */
  const remove = async (record: WorkRecord) => {
    setPendingDelete(null);
    setDeleteError(null);
    cancelWorkBackup(record.work.id);
    try {
      await deleteAccountBackup(record);
    } catch (e) {
      console.warn('[home] 계정 백업을 지우지 못했어요', record.work.id, e);
      setDeleteError(t('home.deleteFailed'));
      return;
    }
    await deleteWorkRecord(record.work.id);
    // 걸려 있던 방에서도 내린다. 올라가 있는 방이면 서버에도 반영한다.
    const changed = await dropWorkFromLocalRooms(record.work.id).catch(() => []);
    const mine = changed.find((r) => r.id === room?.id);
    if (mine) void commit(mine);
    refresh();
  };

  if (editor && shownRoom) return <RoomEditor key={uid ?? 'guest'} initial={shownRoom} uid={uid}
    shop={editor === 'shop'} onClose={() => setEditor(null)}
    onSave={next => { setEditor(null); void commit(next); }} />;

  const roomTitle = t('room.title', { nick: profile.name });

  return (
    <main className="screen home">
      <header className="home-head">
        <h1 className="room-name">{roomTitle}</h1>
        <JamChip uid={uid} />
        <div className="profile-menu" ref={profileMenuRef}>
          <button
            type="button"
            className="profile-trigger"
            aria-label={t('home.profileMenu')}
            aria-haspopup="menu"
            aria-expanded={profileMenuOpen}
            aria-controls="home-profile-menu"
            onClick={() => setProfileMenuOpen((open) => !open)}
          >
            <ProfileAvatar url={profile.avatarUrl} name={profile.name} />
          </button>
          {profileMenuOpen ? (
            <div className="profile-dropdown" id="home-profile-menu" role="menu">
              <div className="profile-dropdown-user">
                <ProfileAvatar url={profile.avatarUrl} name={profile.name} />
                <span>
                  <strong>{profile.name}</strong>
                  <small>{account.kind === 'google' ? t('home.storedGoogle') : t('home.storedDevice')}</small>
                </span>
              </div>
              <button
                type="button"
                className="profile-menu-item"
                role="menuitem"
                onClick={() => {
                  setProfileMenuOpen(false);
                  nav('/profile');
                }}
              >
                <span className="profile-menu-icon" aria-hidden="true">✎</span>
                {t('home.editProfile')}
              </button>
              <button
                type="button"
                className="profile-menu-item"
                role="menuitem"
                onClick={() => {
                  setProfileMenuOpen(false);
                  nav('/guide');
                }}
              >
                <span className="profile-menu-icon guide" aria-hidden="true">?</span>
                {t('home.howTo')}
              </button>
            </div>
          ) : null}
        </div>
      </header>

      <p className="mission">
        <span className="mission-tag">{t('home.missionTag')}</span>
        {mission}
      </p>

      {shownRoom ? (
        <RoomView room={shownRoom} mode="owner" onSlot={onSlot} />
      ) : roomError ? (
        <p className="warn">{t('room.saveFailed')}</p>
      ) : (
        <div className="room-view room-placeholder" aria-hidden="true" />
      )}
      {shownRoom && shownRoom.displays.length === 0 ? <p className="room-hint">{t('room.hint')}</p> : null}
      {notice ? (
        <p className="room-notice" role="status">
          {notice}
          <button type="button" className="room-notice-close" aria-label={t('room.close')} onClick={() => setNotice(null)}>
            ✕
          </button>
        </p>
      ) : null}
      {deleteError && <p className="warn">{deleteError}</p>}

      <div className="room-actions">
        <button className="room-tool primary" disabled={!room || saving || sending} onClick={() => setEditor('bag')}>
          {t('decorate.title')}
        </button>
        <button className="room-tool" disabled={!room || saving || sending} onClick={() => setEditor('shop')}>
          {t('decorate.shop')}
        </button>
      </div>
      <div className="room-tools">
        <button type="button" className="room-tool" onClick={() => setDrawer({ picking: null })}>
          {t('room.drawer')}
        </button>
        <button type="button" className="room-tool" onClick={create}>
          ＋ {t('room.newWork')}
        </button>
        <button type="button" className="room-tool" onClick={() => void send()} disabled={sending || saving}>
          {t('room.send')}
        </button>
      </div>

      {room?.visibility === 'link' && (
        <button className="chip" type="button" disabled={sending || saving} onClick={makePrivate}>
          {t('room.hide')}
        </button>
      )}

      {drawer && (
        <WorkDrawer
          records={records}
          picking={drawer.picking}
          onClose={() => setDrawer(null)}
          onPick={(record) => drawer.picking && hang(drawer.picking, record)}
          onOpen={(record) => {
            setDrawer(null);
            void open(record);
          }}
          onDelete={(record) => setPendingDelete(record)}
          onCreate={() => {
            setDrawer(null);
            void create();
          }}
        />
      )}

      {slotSheet && room && (
        <SlotSheet
          title={titleOf(slotSheet.display.workId)}
          onClose={() => setSlotSheet(null)}
          onPlay={() => {
            const record = records.find((r) => r.work.id === slotSheet.display.workId);
            setSlotSheet(null);
            if (record) void open(record);
            else nav(`/w/${slotSheet.display.workId}`);
          }}
          onChange={() => {
            setSlotSheet(null);
            setDrawer({ picking: { pid: slotSheet.pid, slot: slotSheet.slot } });
          }}
          onUnhang={() => {
            setSlotSheet(null);
            void commit(unhangWork(room, slotSheet.pid, slotSheet.slot, Date.now()));
          }}
        />
      )}

      {pendingDelete && (
        <ConfirmDialog
          title={t('home.deleteTitle', {
            title: pendingDelete.work.title || t('common.untitled'),
          })}
          detail={t('home.deleteDetail')}
          confirmLabel={t('common.delete')}
          onConfirm={() => void remove(pendingDelete)}
          onCancel={() => setPendingDelete(null)}
        />
      )}
    </main>
  );
}

/** 작품 서랍 — 예전 홈의 “내 작품” 목록. 고르는 중이면 누른 작품을 건다. */
function WorkDrawer({
  records,
  picking,
  onClose,
  onPick,
  onOpen,
  onDelete,
  onCreate,
}: {
  records: WorkRecord[];
  picking: Picking | null;
  onClose: () => void;
  onPick: (record: WorkRecord) => void;
  onOpen: (record: WorkRecord) => void;
  onDelete: (record: WorkRecord) => void;
  onCreate: () => void;
}) {
  const sheetRef = useRef<HTMLElement>(null);
  useModalShell(sheetRef, onClose);
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <section
        ref={sheetRef}
        className="sheet drawer"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label={picking ? t('room.pickTitle') : t('room.drawer')}
      >
        <header className="sheet-head">
          <span className="sheet-title">{picking ? t('room.pickTitle') : t('room.drawer')}</span>
          <button type="button" className="sheet-done" onClick={onClose}>
            {t('room.close')}
          </button>
        </header>
        <div className="sheet-body">
          {records.length === 0 ? (
            <div className="drawer-empty">
              <p className="empty">{t('room.pickEmpty')}</p>
              <button type="button" className="big-cta" onClick={onCreate}>
                <span className="big-cta-plus">＋</span>
                {t('home.newWork')}
              </button>
            </div>
          ) : (
            <ul className="work-list">
              {records.map((r) => (
                <li key={r.work.id}>
                  <button
                    type="button"
                    className="work-card"
                    onClick={() => (picking ? onPick(r) : onOpen(r))}
                  >
                    <WorkThumbnail blob={r.thumb} />
                    <span className="work-title">{r.work.title || t('common.untitled')}</span>
                    <span className="work-state">
                      {isShareCurrent(r.work, r.published)
                        ? t('home.stateShared')
                        : r.published
                          ? t('home.stateChanged')
                          : t('home.stateDraft')}
                    </span>
                  </button>
                  {picking ? null : (
                    <button
                      type="button"
                      className="work-delete"
                      aria-label={t('home.deleteAria', { title: r.work.title || t('common.untitled') })}
                      onClick={() => onDelete(r)}
                    >
                      ✕
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>
    </div>
  );
}

/** 걸린 작품을 눌렀을 때. */
function SlotSheet({
  title,
  onClose,
  onPlay,
  onChange,
  onUnhang,
}: {
  title: string;
  onClose: () => void;
  onPlay: () => void;
  onChange: () => void;
  onUnhang: () => void;
}) {
  const sheetRef = useRef<HTMLElement>(null);
  useModalShell(sheetRef, onClose);
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <section
        ref={sheetRef}
        className="sheet slot-sheet"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <header className="sheet-head">
          <span className="sheet-title">{title}</span>
          <button type="button" className="sheet-done" onClick={onClose}>
            {t('room.close')}
          </button>
        </header>
        <div className="sheet-body slot-actions">
          <button type="button" className="big-cta" onClick={onPlay}>
            ▶ {t('room.play')}
          </button>
          <button type="button" className="room-tool" onClick={onChange}>
            {t('room.change')}
          </button>
          <button type="button" className="room-tool" onClick={onUnhang}>
            {t('room.unhang')}
          </button>
        </div>
      </section>
    </div>
  );
}
