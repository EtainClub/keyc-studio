/**
 * 방 구경 — /r/:roomId
 *
 * 링크로 들어온 사람의 첫 화면이 될 수 있어 지연 로딩하지 않는다(App.tsx의 ViewScreen과 같은 판단).
 * 계정 없이도 열린다 — 방 문서는 'link'면 규칙이 그냥 읽게 해 준다.
 *
 * 전시된 작품을 누르면 감상 화면(/w/:id?r=방)으로 간다. 리플레이·직접 눌러보기·비밀 반응은
 * 감상 화면의 것을 그대로 쓰고, `?r=`가 방문 보상과 “방으로 돌아가기”를 켠다.
 */

import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { t } from '../../i18n';
import { useModalShell } from '../hooks';
import type { DisplayRef, Room } from '../../room-model/types';
import { fetchRoom } from '../../storage/rooms';
import { useAuthUid } from '../components/Jam';
import { RoomView } from '../components/RoomView';
import { useAppState } from '../state';

export function VisitRoomScreen() {
  const { roomId } = useParams();
  const nav = useNavigate();
  const { engine } = useAppState();
  const uid = useAuthUid();
  const [selected, setSelected] = useState<DisplayRef | null>(null);
  const [room, setRoom] = useState<Room | null>(null);
  const [phase, setPhase] = useState<'loading' | 'ready' | 'missing'>('loading');

  useEffect(() => {
    let alive = true;
    if (!roomId) {
      setPhase('missing');
      return;
    }
    setSelected(null);
    setPhase('loading');
    fetchRoom(roomId).then((r) => {
      if (!alive) return;
      setRoom(r);
      setPhase(r ? 'ready' : 'missing');
    });
    return () => {
      alive = false;
    };
  }, [roomId]);

  if (phase === 'loading') {
    return (
      <main className="screen visit-room">
        <p className="note">{t('common.loading')}</p>
      </main>
    );
  }

  if (phase === 'missing' || !room) {
    return (
      <main className="screen visit-room">
        <p className="empty">{t('room.visitMissing')}</p>
        <button type="button" className="big-cta" onClick={() => nav('/')}>
          {t('room.visitMakeMine')}
        </button>
      </main>
    );
  }

  const mine = Boolean(uid) && room.ownerUid === uid;

  return (
    <main className="screen visit-room">
      <header className="home-head">
        <h1 className="room-name">{t('room.title', { nick: room.ownerNick })}</h1>
      </header>
      <p className="mission">{mine ? t('room.visitMine') : t('room.visitHint')}</p>
      <RoomView
        room={room}
        mode="visitor"
        onSlot={(_pid, _slot, display) => {
          if (display) setSelected(display);
        }}
      />
      {selected && (
        <PlaySheet
          title={selected.preview?.title || t('common.untitled')}
          onClose={() => setSelected(null)}
          onPlay={(free) => {
            void engine.unlock();
            nav(`/w/${selected.workId}?r=${encodeURIComponent(room.id)}${free ? '&free=1' : ''}`);
          }}
        />
      )}
      {mine ? null : (
        <div className="room-tools">
          <button type="button" className="room-tool primary" onClick={() => nav('/')}>
            {t('room.visitMakeMine')}
          </button>
        </div>
      )}
    </main>
  );
}

function PlaySheet({ title, onClose, onPlay }: {
  title: string;
  onClose: () => void;
  onPlay: (free: boolean) => void;
}) {
  const ref = useRef<HTMLElement>(null);
  useModalShell(ref, onClose);
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <section className="sheet slot-sheet" role="dialog" aria-modal="true" aria-label={title}
        ref={ref} onClick={(event) => event.stopPropagation()}>
        <header className="sheet-head">
          <span className="sheet-title">{title}</span>
          <button type="button" className="sheet-done" onClick={onClose}>{t('room.close')}</button>
        </header>
        <div className="sheet-body slot-actions">
          <button type="button" className="big-cta" onClick={() => onPlay(false)}>{t('view.play')}</button>
          <button type="button" className="room-tool" onClick={() => onPlay(true)}>{t('view.tryYourself')}</button>
        </div>
      </section>
    </div>
  );
}
