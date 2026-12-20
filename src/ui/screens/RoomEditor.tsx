import { useEffect, useRef, useState } from 'react';
import { nanoid } from 'nanoid';
import { lang, t } from '../../i18n';
import { CATALOG, STARTER_KIT, type ItemDef } from '../../room-model/catalog';
import { move, place } from '../../room-model/editor';
import { ROOM_W } from '../../room-model/geometry';
import { countPlacedItems, isDisplayLive } from '../../room-model/layout';
import type { Placement, Room } from '../../room-model/types';
import { loadShop, order, type Shop } from '../../storage/room-shop';
import { RoomView } from '../components/RoomView';
import { JamIcon } from '../components/Jam';
import { loadAtlas, type Atlas } from '../components/room-atlas';

const labels = ['all', 'display', 'furniture', 'decor', 'wall', 'surface'] as const;
type Filter = typeof labels[number];
type Props = {
  initial: Room;
  uid: string | null;
  shop: boolean;
  onClose: () => void;
  onSave: (room: Room) => void;
};

export function RoomEditor({ initial, uid, shop, onClose, onSave }: Props) {
  const [history, setHistory] = useState([initial]);
  const room = history[history.length - 1];
  const [pid, select] = useState('');
  const selected = room.placements.find(p => p.pid === pid);
  const [store, setStore] = useState(shop);
  const [category, filter] = useState<Filter>('all');
  const [account, setAccount] = useState<Shop>({ balance: 0, stock: {} });
  const [busy, setBusy] = useState(Boolean(uid));
  const [message, say] = useState('');
  const [atlas, setAtlas] = useState<Atlas>();
  const [offer, setOffer] = useState<{ def: ItemDef; op: string; cancel: boolean; preview: Room | null }>();
  const [preview, setPreview] = useState<ReturnType<typeof move>>();
  const drag = useRef<{ p: Placement; x: number; y: number; scale: number; index: number; last?: ReturnType<typeof move> } | null>(null);
  useEffect(() => {
    let active = true;
    void loadAtlas().then(a => setAtlas(a)).catch(() => say(t('room.atlasFailed')));
    if (uid) {
      setBusy(true);
      loadShop(uid).then(data => { if (active) setAccount(data); })
        .catch(() => say(t('decorate.failed'))).finally(() => { if (active) setBusy(false); });
    }
    return () => { active = false; };
  }, [uid]);

  const used = countPlacedItems([room]);
  const owned = (id: string) => (STARTER_KIT[id] ?? 0) + (account.stock[id]?.owned ?? 0);
  const apply = (next: Room, focus = '') => {
    setHistory(h => [...h.slice(-39), next]);
    select(focus);
    say('');
  };
  const undo = () => {
    setHistory(h => h.length > 1 ? h.slice(0, -1) : h);
    select('');
    say('');
  };
  const position = (p: Placement) => {
    const result = move(room, p);
    if (result.valid) apply(result.room, p.pid);
    else say(t('decorate.blocked'));
  };
  const stow = (p: Placement) => {
    if (room.displays.some(d => d.pid === p.pid && isDisplayLive(d, Date.now()))) {
      say(t('decorate.removeFirst'));
      return;
    }
    apply({ ...room, placements: room.placements.filter(q => q.pid !== p.pid), displays: room.displays.filter(d => d.pid !== p.pid) });
  };
  const pick = (def: ItemDef) => {
    say('');
    const id = nanoid(12);
    const next = place(room, def.id, id);
    if (store && !(def.surface === 'room' && owned(def.id))) {
      setOffer({ def, op: nanoid(), cancel: false, preview: next });
    } else if (def.surface !== 'room' && owned(def.id) <= (used[def.id] ?? 0)) {
      select(room.placements.find(p => p.itemId === def.id)!.pid);
    } else if (next) apply(next, id);
    else say(t('decorate.full'));
  };
  const buy = async () => {
    if (!offer || busy || !uid) return;
    const { def, op, cancel } = offer;
    setBusy(true);
    try {
      const { balance, ...stock } = await order(def.id, op, cancel);
      setAccount({ balance, stock: { ...account.stock, [def.id]: stock } });
      if (cancel) {
        // 되돌리기로 환불한 물건을 다시 꺼내지 못하게 한다.
        setHistory([room]);
        say(t('decorate.refunded'));
      } else {
        if (offer.preview) apply(offer.preview, def.surface === 'room' ? undefined : offer.preview.placements.at(-1)?.pid);
        say(t(offer.preview ? 'decorate.bought' : 'decorate.stored'));
        setStore(false);
      }
      setOffer(undefined);
    } catch (e) {
      const reason = (e as { details?: {reason?: string} }).details?.reason;
      say(t(reason === 'inUse' ? 'decorate.inUse' : reason === 'expired' ? 'decorate.expired' : reason === 'jam' ? 'decorate.needJam' : 'decorate.failed'));
    } finally { setBusy(false); }
  };
  function changeTab(next: boolean) {
    setStore(next);
    filter('all');
    say('');
    select('');
  }
  const items = Object.values(CATALOG).filter(d => (store ? d.price > 0 : owned(d.id) > 0) &&
    (category === 'all' || d.category === category));
  const receipts = Object.entries(account.stock).flatMap(([id, s]) =>
    s.receipts.map(r => ({ ...r, id }))).filter(r => Date.now() - r.at < 600000).sort((a,b) => b.at - a.at);

  if (!store) items.sort((a,b) => Number(!!used[a.id] || a.surface === 'room') - Number(!!used[b.id] || b.surface === 'room'));

  return <main className="room-editor" onKeyDown={event => {
    if (!selected || offer) return;
    const { x, y } = selected;
    const step: Record<string, [number, number]> = { ArrowLeft: [-1,0], ArrowRight: [1,0], ArrowUp: [0,-1], ArrowDown: [0,1] };
    if (step[event.key]) {
      event.preventDefault();
      const [dx,dy] = step[event.key];
      position({ ...selected, x: x+dx, y: y+dy });
    } else if (event.key === 'Delete') stow(selected);
    else if (event.key === 'r') position({ ...selected, rot: selected.rot ? 0 : 1 });
  }}>
    <header>
      <button disabled={busy} onClick={() => { say(''); if (offer) setOffer(undefined); else onClose(); }}>{t('decorate.cancel')}</button>
      <strong>{t(offer ? 'decorate.preview' : store ? 'decorate.shop' : 'decorate.title')}</strong>
      <button className="save-room" disabled={busy || !!offer} onClick={() => onSave({ ...room, updatedAt: Date.now() })}>{t('decorate.done')}</button>
    </header>
    <RoomView room={offer?.preview ?? preview?.room ?? room} mode="edit" onSlot={() => {}} editing={{
      pid: offer ? offer.def.surface === 'room' ? undefined : offer.preview?.placements.at(-1)?.pid : pid, bad: !!preview && !preview.valid,
      select: p => select(p.pid),
      start(p, event) {
        if (offer || drag.current) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        const scale = ROOM_W / event.currentTarget.parentElement!.getBoundingClientRect().width;
        drag.current = { p, scale, x: event.clientX, y: event.clientY, index: event.pointerId };
        select(p.pid);
        say('');
      },
      move(event) {
        const d = drag.current;
        if (!d || d.index !== event.pointerId) return;
        const { p, scale } = d;
        const dx = (event.clientX - d.x)*scale, dy = (event.clientY - d.y)*scale;
        if (!d.last && Math.hypot(dx,dy) < 4) return;
        let next: Placement;
        if (p.surface === 'floor') {
          next = { ...p, x: p.x + Math.round(dx/32 + dy/16), y: p.y + Math.round(dy/16 - dx/32) };
        } else {
          const a = (p.x+1)*(p.surface === 'wallL' ? -1 : 1) + dx/16;
          const x = Math.max(0, Math.round(Math.abs(a))-1);
          next = { ...p, surface: a < 0 ? 'wallL' : 'wallR', x, y: p.y + Math.round(((x-p.x)*8-dy)/32) };
        }
        d.last = move(room, next);
        setPreview(d.last);
      },
      end(cancel) {
        const result = drag.current?.last;
        if (!cancel && result) {
          if (result.valid) apply(result.room, pid);
          else say(t('decorate.blocked'));
        }
        drag.current = null;
        setPreview(undefined);
      },
    }} />
    {offer ? <section className="room-offer">
      <h2>{offer.def[lang]}</h2>
      <div className="offer-price"><JamIcon />{account.balance} {offer.cancel ? '+' : '−'} {offer.def.price} {t('decorate.jam')}</div>
      <p>{message || t(offer.cancel ? 'decorate.refundHint' : account.balance < offer.def.price ? 'decorate.needJam' : offer.preview ? 'decorate.buyHint' : 'decorate.full')}</p>
      <div><button onClick={() => { setOffer(undefined); say(''); }} disabled={busy}>{t('decorate.cancel')}</button>
      <button className="save-room" disabled={busy || !uid || (!offer.cancel && offer.def.price > account.balance)} onClick={buy}>
        {t(offer.cancel ? 'decorate.refund' : offer.preview ? 'decorate.buy' : 'decorate.buyOnly')}
      </button></div>
    </section> : <>
      <div className="edit-bar">
        <button disabled={history.length === 1} onClick={undo}>↶ {t('decorate.undo')}</button>
        {selected ? <>
          <strong>{CATALOG[selected.itemId][lang]}</strong>
          <button onClick={() => position({ ...selected, rot: selected.rot ? 0 : 1 })}>↔ {t('decorate.turn')}</button>
          <button onClick={() => stow(selected)}>{t('decorate.stow')}</button>
        </> : <span>{t('decorate.drag')}</span>}
      </div>
      <section className="room-tray">
        <div className="tray-tabs">
          <button aria-pressed={!store} onClick={() => changeTab(false)}>{t('decorate.bag')}</button>
          <button aria-pressed={store} onClick={() => changeTab(true)}>{t('decorate.shop')}</button>
          <span className="jam-chip"><JamIcon />{account.balance}</span>
        </div>
        <div className="tray-filter">
          {labels.map(c => <button key={c} aria-pressed={category === c} onClick={() => { filter(c); say(''); }}>{t(`decorate.${c}`)}</button>)}
        </div>
        {message && <div role="status" className="tray-message" onClick={() => say('')}>{message}</div>}
        {store && receipts.length > 0 && <div className="refund-list">{receipts.map(receipt => <button key={receipt.opId} className="tray-refund" onClick={() => {
          const def = CATALOG[receipt.id];
          if (room.wallItem === receipt.id || room.floorItem === receipt.id || used[receipt.id] >= owned(receipt.id)) {
            say(t('decorate.inUse')); return;
          }
          say('');
          setOffer({ def, op: receipt.opId, cancel: true, preview: null });
        }}>{CATALOG[receipt.id][lang]} · {t('decorate.refund')}</button>)}</div>}
        <div className="tray-grid" key={category+String(store)}>
          {items.map(def => {
            const f = atlas?.frames[def.id];
            const applied = room.wallItem === def.id || room.floorItem === def.id;
            const left = owned(def.id) - (used[def.id] ?? 0);
            const sale = store && !(def.surface === 'room' && owned(def.id));
            return <button key={def.id} disabled={busy || applied} onClick={() => pick(def)}
              aria-pressed={applied || selected?.itemId === def.id}>
              <span className="item-thumb">{f && <i style={{
                backgroundImage: `url(${atlas!.image.src})`, backgroundPosition: `-${f.x}px -${f.y}px`,
                width:f.w, height:f.h, transform: `scale(${Math.min(2, 54 / Math.max(f.w,f.h))})`,
              }} />}</span>
              <strong>{def[lang]}</strong>
              <small>{sale ? def.price + ' ' + t('decorate.jam') : applied || left <= 0 ? t('decorate.used') : def.surface === 'room' ? t('decorate.apply') : t('decorate.place') + (left > 1 ? ' ×'+left : '')}</small>
            </button>;
          })}
          {!items.length && <button className="empty-tray" onClick={() => setStore(true)}>{t('decorate.shop')} →</button>}
        </div>
      </section>
    </>}
  </main>;
}
