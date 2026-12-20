// firebase emulators:exec --only firestore --project demo-miniroom 'node scripts/check-room-emulator.mjs'
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { initializeApp } from 'firebase/app';
import { setLogLevel, connectFirestoreEmulator, getFirestore, doc, getDoc, setDoc, deleteDoc } from 'firebase/firestore/lite';

setLogLevel('silent');
const projectId = 'demo-miniroom';
const host = process.env.FIRESTORE_EMULATOR_HOST;
assert.match(host ?? '', /^127\.0\.0\.1:\d+$/);
process.env.GCLOUD_PROJECT = projectId;
const { claimShareReward, saveRoom, recordPlay, purchaseRoomItem } = await import('../functions/index.js');
const { getFirestore: admin } = createRequire(new URL('../functions/index.js', import.meta.url))('firebase-admin/firestore');
const uid = randomUUID();
const visitor = randomUUID();
const workId = uid.slice(0, 12);
const roomId = uid.slice(0, 10);
const client = (user) => {
  const db = getFirestore(initializeApp({ projectId }, user ?? 'guest'));
  connectFirestoreEmulator(db, '127.0.0.1', Number(host.split(':')[1]), user ? { mockUserToken: { sub: user } } : {});
  return db;
};
const owner = client(uid);
const guest = client();
const denied = { code: 'permission-denied' };
for (const path of ['wallets/' + uid, 'rooms/' + roomId, 'users/' + uid + '/inventory/chair', 'wallets/' + uid + '/ledger/test']) {
  const ref = doc(owner, path);
  await assert.rejects(setDoc(ref, { ownerUid: uid, balance: 100 }), denied);
  await assert.rejects(deleteDoc(ref), denied);
}
const work = {
  id: workId, schemaVersion: 2, authorNick: 'Owner', hint: '', authorUid: uid, visibility: 'link', title: 'P0',
  keys: Array.from({ length: 4 }, () => ({ appearance: { baseColor: '#112233' } })),
  replay: { durationMs: 6000, events: Array.from({ length: 8 }, () => ({ type: 'keyDown' })) },
};
const claim = id => claimShareReward.run({ auth: { uid }, data: { workId: id } });
const published = doc(owner, 'works', workId);
async function publish() {
  await setDoc(published, { ...work, visibility: 'local' }, { merge: true });
  await setDoc(published, { visibility: 'link' }, { merge: true });
}
await publish();
const awards = await Promise.all([claim(workId), claim(workId)]);
assert.deepEqual(awards.map(a => a.granted).sort(), [0, 20]);
assert.equal(awards.find(a => a.granted).achievement, 100);
await publish();
assert.equal((await claim(workId)).reason, 'already');
const copy = visitor.slice(0, 12);
await admin().doc('works/' + copy).set({ ...work, id: copy, title: 'Copy' });
assert.equal((await claim(copy)).reason, 'duplicate');
const room = {
  schemaVersion: 1, id: roomId, visibility: 'private', themeId: 'cozy@1',
  wallItem: 'wall-cozy@1', floorItem: 'floor-cozy@1',
  placements: [{ pid: 'a', itemId: 'frame-wood@1', surface: 'wallL', x: 1, y: 1, rot: 0 }],
  displays: [{ pid: 'a', slot: 0, workId, source: 'own' }],
};
const save = () => saveRoom.run({ auth: { uid }, data: { room } });
const link = doc(guest, 'rooms', roomId);
await save();
await assert.rejects(getDoc(link), denied);
room.visibility = 'link';
await save();
assert.equal((await getDoc(link)).data().displays[0].preview.title, 'P0');
await admin().doc('wallets/' + visitor).set({ createdAt: Date.now() - 90000000, balance: 0 });
const play = () => recordPlay.run({ auth: { uid: visitor }, data: { workId, roomId, completed: true } });
assert.deepEqual((await play()).reward, { visit: 3, listen: true });
assert.deepEqual((await play()).reward, { visit: 0, listen: false });
assert.equal((await getDoc(doc(owner, 'wallets', uid))).data().balance, 122);
assert.equal((await admin().doc('wallets/' + visitor).get()).data().balance, 3);
room.visibility = 'private';
await save();
await assert.rejects(getDoc(link), denied);
console.log('OK — 방 공개 범위, 쓰기 거부, 공유·복제·감상·방문 보상');
const itemId = 'shelf-3@1';
const opId = randomUUID();
const order = (cancel = false, op = opId, id = itemId) =>
  purchaseRoomItem.run({ auth: { uid }, data: { itemId: id, opId: op, cancel, price: 1 } });
room.placements.push({ pid: 'shelf', itemId, x: 3, y: 2, surface: 'floor', rot: 1 });
await assert.rejects(save, e => e.details?.reason === 'notOwned');
const buys = await Promise.all([order(), order()]);
for (const result of buys) {
  assert.equal(result.owned, 1);
  assert.equal(result.balance, 2);
}
await save();
await assert.rejects(order(true), e => e.details?.reason === 'inUse');
await assert.rejects(order(false, randomUUID()), e => e.details?.reason === 'jam');
room.placements.pop();
await save();
await Promise.all([order(true), order(true)]);
assert.equal((await getDoc(doc(owner, 'wallets', uid))).data().balance, 122);
assert.equal((await getDoc(doc(owner, 'users', uid, 'inventory', itemId))).data().owned, 0);
room.wallItem = 'wall-star-lavender@1';
await assert.rejects(save, e => e.details?.reason === 'notOwned');
await order(false, randomUUID(), room.wallItem);
await save();
assert.equal((await getDoc(doc(owner, 'rooms', roomId))).data().wallItem, room.wallItem);
console.log('OK — 중복 구매·취소, 잔액 부족, 배치 중 취소 차단, 가구·벽지 소유 검사');
await admin().terminate();
