/**
 * 내 방 — 로컬 우선, 계정이 생기면 서버와 맞춘다.
 *
 * 규칙(docs/miniroom-design.html §14 계정 없이 꾸미기):
 *   · 첫 방은 계정 없이 IndexedDB에서 시작한다(ownerUid = null). 네트워크를 타지 않는다.
 *   · 공유 관문을 처음 지나 계정이 생기면 로컬 방을 올린다(adoptLocalRoom).
 *   · 서버에 이미 방이 있으면(복구 코드로 들어온 기기 등) 서버 방이 이긴다. 다만
 *     둘 다 내 방이면 나중에 고친 쪽이 이긴다.
 *   · 쓰기는 전부 saveRoom callable이다. Firestore 규칙이 클라이언트 쓰기를 막는다.
 */

import { collection, doc, getDoc, getDocs, limit, query, where } from 'firebase/firestore/lite';
import { httpsCallable } from 'firebase/functions';
import { customAlphabet } from 'nanoid';
import { createStarterRoom, dropWork } from '../room-model/layout';
import { ROOM_ID_LENGTH, type Room } from '../room-model/types';
import { db, deleteRoomRecord, listRoomRecords, putRoomRecord } from './db';
import { currentUid, firestore, functions, isFirebaseConfigured } from './firebase';

const newRoomId = customAlphabet(
  '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz',
  ROOM_ID_LENGTH,
);

/** 이 기기의 내 방. 없으면 스타터 방을 만들어 저장한다. */
export async function loadOrCreateLocalRoom(nick: string, uid = currentUid()): Promise<Room> {
  // 다른 탭이나 StrictMode의 동시 초기화도 방 하나만 만든다.
  const tx = (await db()).transaction('rooms', 'readwrite');
  const rooms = await tx.store.getAll();
  const existing = rooms.find((r) => r.ownerUid === uid) ?? rooms.find((r) => !r.ownerUid);
  if (existing) return { ...existing, ownerNick: nick };
  const room = createStarterRoom(newRoomId(), nick, Date.now());
  await tx.store.put(room);
  await tx.done;
  return room;
}

/** 링크로 받은 남의 방(또는 내 방). 비공개 방이거나 없으면 null. */
export async function fetchRoom(roomId: string): Promise<Room | null> {
  if (!isFirebaseConfigured) return null;
  try {
    const snap = await getDoc(doc(firestore(), 'rooms', roomId));
    return snap.exists() ? (snap.data() as Room) : null;
  } catch (e) {
    // 비공개 방은 규칙이 거절한다 — 방문자에게는 “없는 방”과 같다.
    console.warn('[rooms] 방을 불러오지 못했어요', roomId, e);
    return null;
  }
}

async function fetchMyRemoteRoom(uid: string): Promise<Room | null> {
  const q = query(collection(firestore(), 'rooms'), where('ownerUid', '==', uid), limit(1));
  const snap = await getDocs(q);
  return snap.empty ? null : (snap.docs[0].data() as Room);
}

export class RoomSaveError extends Error {
  constructor(
    message: string,
    readonly reason: string | null,
    readonly workIds: string[],
  ) {
    super(message);
  }
}

/** 서버에 저장하고, 서버가 채운 전시 요약까지 담긴 방을 로컬에도 쓴다. */
export async function saveRoomRemote(room: Room): Promise<Room> {
  try {
    const fn = httpsCallable<{ room: Room }, { room: Room }>(functions(), 'saveRoom');
    const { data } = await fn({ room });
    // 서버는 아직 올리지 않은 로컬 작품의 요약을 비운다. 로컬에서 그리던 요약은 살려 둔다.
    const merged: Room = {
      ...data.room,
      displays: data.room.displays.map((d) => ({
        ...d,
        preview: d.preview ?? room.displays.find((x) => x.workId === d.workId)?.preview ?? null,
      })),
    };
    await putRoomRecord(merged);
    return merged;
  } catch (e) {
    const details = (e as { details?: { reason?: string; workIds?: string[] } }).details;
    throw new RoomSaveError(
      e instanceof Error ? e.message : String(e),
      details?.reason ?? null,
      details?.workIds ?? [],
    );
  }
}

/**
 * 계정이 있는 사용자의 방을 서버와 맞춘다. 결과로 화면에 보여 줄 방을 돌려준다.
 * 실패하면 로컬 방을 그대로 돌려준다 — 방은 오프라인에서도 보여야 한다.
 */
export async function syncMyRoom(uid: string, local: Room): Promise<Room> {
  if (!isFirebaseConfigured) return local;
  try {
    const remote = await fetchMyRemoteRoom(uid);
    if (remote) {
      const localIsMine = local.ownerUid === uid && local.id === remote.id;
      if (localIsMine && local.updatedAt > remote.updatedAt) return await saveRoomRemote(local);
      // 서버 방이 이긴다. 계정 없이 꾸민 이 기기의 방은 버린다 — 걸었던 작품은 서랍에 그대로 있다.
      if (local.id !== remote.id) await replaceLocalRoom(local, remote);
      else await putRoomRecord(remote);
      return remote;
    }
    if (local.ownerUid === uid) return await saveRoomRemote(local);
    return local;
  } catch (e) {
    console.warn('[rooms] 방을 서버와 맞추지 못했어요', e);
    return local;
  }
}

async function replaceLocalRoom(oldRoom: Room, next: Room): Promise<void> {
  await putRoomRecord(next);
  await deleteRoomRecord(oldRoom.id);
}

/**
 * 첫 공유 직후 — 계정 없이 꾸민 방을 이 계정의 방으로 올린다.
 * 서버에 이미 방이 있으면 syncMyRoom의 규칙을 따른다.
 */
export async function adoptLocalRoom(uid: string, local: Room): Promise<Room> {
  if (local.ownerUid === uid) return syncMyRoom(uid, local);
  const remote = await fetchMyRemoteRoom(uid);
  if (remote) return syncMyRoom(uid, local);
  // 비공개로 올린다. 공개 범위는 아이가 [보내기]를 눌러야 바뀐다.
  return saveRoomRemote({ ...local, ownerUid: uid, visibility: 'private', updatedAt: Date.now() });
}

/**
 * 작품이 지워졌거나 공유를 멈췄을 때 이 기기의 방들에서 내린다.
 * 서버 쪽은 unshareWork가 내린다. 바뀐 방을 돌려준다.
 */
export async function dropWorkFromLocalRooms(workId: string): Promise<Room[]> {
  const rooms = await listRoomRecords();
  const changed: Room[] = [];
  for (const room of rooms) {
    const next = dropWork(room, workId, Date.now());
    if (next === room) continue;
    await putRoomRecord(next);
    changed.push(next);
  }
  return changed;
}
