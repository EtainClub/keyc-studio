/**
 * 미니룸 · 잼 통합 검증 — 에뮬레이터 전용.
 *
 * 실제 클라이언트 SDK로 로그인하고 callable을 부르고 규칙을 거친다. 단위 테스트(economy.test.js)가
 * 보지 못하는 것 — 트랜잭션, 원장 멱등, 규칙의 읽기/쓰기 경계, 함수 사이의 이음새 — 를 본다.
 *
 *   npm run test:emulator
 *   (= firebase emulators:exec --project demo-keyc --only auth,firestore,functions,storage
 *        "node functions/scripts/emulator-room-flow.mjs")
 *
 * demo- 프로젝트만 받는다. demo- 프로젝트는 에뮬레이터가 실제 Firebase에 절대 연결하지 않는다.
 *
 * 24시간 규칙(감상자 지갑 나이)은 기다릴 수 없으므로 Admin SDK로 지갑 생성 시각을 앞당긴다.
 */

import { initializeApp as initAdmin } from 'firebase-admin/app';
import { getFirestore as adminFirestore } from 'firebase-admin/firestore';
import { initializeApp } from 'firebase/app';
import { connectAuthEmulator, getAuth, signInAnonymously } from 'firebase/auth';
import {
  connectFirestoreEmulator,
  doc,
  getDoc,
  collection,
  getDocs,
  getFirestore,
  limit,
  query,
  setDoc,
  setLogLevel,
  updateDoc,
  where,
} from 'firebase/firestore/lite';
import { connectFunctionsEmulator, getFunctions, httpsCallable } from 'firebase/functions';

const PROJECT = process.env.GCLOUD_PROJECT || '';
if (!PROJECT.startsWith('demo-') || !process.env.FIRESTORE_EMULATOR_HOST) {
  console.error('에뮬레이터(demo- 프로젝트) 안에서만 돈다. npm run test:emulator 로 실행할 것.');
  process.exit(2);
}
const [FS_HOST, FS_PORT] = process.env.FIRESTORE_EMULATOR_HOST.split(':');
const AUTH_HOST = process.env.FIREBASE_AUTH_EMULATOR_HOST || '127.0.0.1:9099';
const REGION = 'asia-northeast3';

initAdmin({ projectId: PROJECT });
// 규칙이 거절하는 것을 일부러 시험한다 — SDK가 거절마다 남기는 경고는 소음이다. 결과는 check가 말한다.
setLogLevel('silent');
const admin = adminFirestore();

/* ── 작은 검사 도구 ─────────────────────────────── */

let passed = 0;
const failures = [];
function check(name, ok, detail) {
  if (ok) {
    passed++;
    console.log(`  ✓ ${name}`);
  } else {
    failures.push(name);
    console.log(`  ✗ ${name}`, detail === undefined ? '' : JSON.stringify(detail));
  }
}
async function rejects(promise) {
  try {
    await promise;
    return null;
  } catch (e) {
    return e;
  }
}

/* ── 사용자 하나 = 앱 인스턴스 하나 ─────────────── */

let seq = 0;
async function client({ signIn = true } = {}) {
  const app = initializeApp({ apiKey: 'demo-key', projectId: PROJECT }, `u${seq++}`);
  const auth = getAuth(app);
  connectAuthEmulator(auth, `http://${AUTH_HOST}`, { disableWarnings: true });
  const db = getFirestore(app);
  connectFirestoreEmulator(db, FS_HOST, Number(FS_PORT));
  const fns = getFunctions(app, REGION);
  connectFunctionsEmulator(fns, '127.0.0.1', 5001);
  const uid = signIn ? (await signInAnonymously(auth)).user.uid : null;
  const call = async (name, data) => (await httpsCallable(fns, name)(data)).data;
  return { uid, db, call };
}

/* ── 작품 · 방 견본 ─────────────────────────────── */

let workSeq = 0;
const newWorkId = () => `w${String(workSeq++).padStart(3, '0')}${Math.random().toString(36).slice(2, 10)}`.slice(0, 12).padEnd(12, 'x');

function workDoc(uid, id, { colors = ['#ED7088', '#2FA8EF', '#3DBA64', '#B780F0'], durationMs = 15000, presses = 12 } = {}) {
  const events = [];
  for (let i = 0; i < presses; i++) {
    events.push({ t: i * 500, type: 'keyDown', key: i % 4 }, { t: i * 500 + 100, type: 'keyUp', key: i % 4 });
  }
  return {
    id,
    schemaVersion: 2,
    authorUid: uid,
    authorNick: '파란고래42',
    title: '고양이 합창',
    hint: '',
    tempo: { preset: 'walk' },
    keys: colors.map((baseColor) => ({
      appearance: { baseColor, face: 'plain', artAssetId: null },
      material: 'matte',
      sound: { presetId: 'pop@1', assetId: null, pitch: 1 },
      motion: 'bounce',
      led: 'none',
      trace: { type: 'none' },
    })),
    assets: [],
    secrets: [],
    replay: { durationMs, events },
    visibility: 'local',
  };
}

/** 클라이언트 공유 순서 그대로 — local로 만들고 link로 연다(firestore.rules works). */
async function share(c, opts) {
  const id = newWorkId();
  await setDoc(doc(c.db, 'works', id), workDoc(c.uid, id, opts), { merge: true });
  await updateDoc(doc(c.db, 'works', id), { visibility: 'link', discoverable: false, expiresAt: null });
  return id;
}

const STARTER = [
  { pid: 'frame1', itemId: 'frame-wood@1', surface: 'wallL', x: 1, y: 1, rot: 0 },
  { pid: 'window1', itemId: 'window-cozy@1', surface: 'wallR', x: 1, y: 1, rot: 0 },
  { pid: 'desk1', itemId: 'desk-wood@1', surface: 'floor', x: 2, y: 0, rot: 0 },
  { pid: 'chair1', itemId: 'chair-wood@1', surface: 'floor', x: 2, y: 1, rot: 0 },
  { pid: 'plant1', itemId: 'plant-pot@1', surface: 'floor', x: 0, y: 4, rot: 0 },
  { pid: 'pedestal1', itemId: 'pedestal-1@1', surface: 'floor', x: 3, y: 3, rot: 0 },
];
let roomSeq = 0;
const newRoomId = () => `room${String(roomSeq++).padStart(6, '0')}`;
function roomDoc(id, displays, visibility = 'private', placements = STARTER) {
  return {
    id,
    schemaVersion: 1,
    ownerUid: null,
    ownerNick: '파란고래42',
    themeId: 'cozy@1',
    wallItem: 'wall-cozy@1',
    floorItem: 'floor-cozy@1',
    placements,
    displays: displays.map(([pid, workId]) => ({ pid, slot: 0, workId, source: 'own', preview: null })),
    visibility,
    createdAt: 0,
    updatedAt: 0,
  };
}

const age = (uid, hours) =>
  admin.doc(`wallets/${uid}`).update({ createdAt: Date.now() - hours * 3_600_000 });
const balanceOf = async (uid) => (await admin.doc(`wallets/${uid}`).get()).data()?.balance ?? null;

/* ── 흐름 ───────────────────────────────────────── */

const author = await client();
const friend = await client();
const fresh = await client();
const stranger = await client({ signIn: false });

console.log('\n① 공유 보상');
const w1 = await share(author);
let r = await author.call('claimShareReward', { workId: w1 });
check('첫 공유: +20, 첫 공유 업적 +100, 잔액 120', r.granted === 20 && r.achievement === 100 && r.balance === 120, r);
r = await author.call('claimShareReward', { workId: w1 });
check('같은 작품 다시 청구 → already, 잔액 그대로', r.reason === 'already' && r.balance === 120, r);
const w2 = await share(author);
r = await author.call('claimShareReward', { workId: w2 });
check('같은 키캡 묶음 재공유 → duplicate', r.reason === 'duplicate' && r.granted === 0, r);
const w3 = await share(author, { colors: ['#111111', '#222222', '#333333', '#444444'], durationMs: 2000, presses: 3 });
r = await author.call('claimShareReward', { workId: w3 });
check('짧은 공연 → quality(short, fewPresses)', r.reason === 'quality' && r.problems?.join() === 'short,fewPresses', r);
const local = newWorkId();
await setDoc(doc(author.db, 'works', local), workDoc(author.uid, local));
r = await author.call('claimShareReward', { workId: local });
check('아직 local인 작품 → notShared', r.reason === 'notShared', r);
const e1 = await rejects(friend.call('claimShareReward', { workId: w1 }));
check('남의 작품 청구 → permission-denied', e1?.code === 'functions/permission-denied', e1?.code);

console.log('\n② 지갑 규칙');
const own = await getDoc(doc(author.db, 'wallets', author.uid));
check('내 지갑은 읽힌다', own.data()?.balance === 120, own.data());
const e2 = await rejects(getDoc(doc(friend.db, 'wallets', author.uid)));
check('남의 지갑은 못 읽는다', e2?.code === 'permission-denied', e2?.code);
const e3 = await rejects(setDoc(doc(author.db, 'wallets', author.uid), { balance: 99999 }));
check('내 지갑도 직접 못 쓴다', e3?.code === 'permission-denied', e3?.code);
const ledger = await getDoc(doc(author.db, 'wallets', author.uid, 'ledger', `share:${w1}`));
check('원장(잼 수첩)은 읽힌다', ledger.data()?.delta === 20, ledger.data());
const e4 = await rejects(getDoc(doc(author.db, 'wallets', author.uid, 'marks', 'x')));
check('판정 표식(marks)은 못 읽는다', e4?.code === 'permission-denied', e4?.code);

console.log('\n③ 방 저장');
const roomA = newRoomId();
// 기기에만 있는 작품 — 서버에 문서가 한 번도 생긴 적 없다.
const neverUploaded = newWorkId();
r = await author.call('saveRoom', { room: roomDoc(roomA, [['pedestal1', w1], ['frame1', neverUploaded]]) });
check('비공개 방: 공유작 + 기기에만 있는 작품 둘 다 걸린다', r.room.displays.length === 2 && r.room.ownerUid === author.uid, r.room.displays);
check('공유작 요약은 서버가 채운다(제목·색)', r.room.displays[0].preview?.title === '고양이 합창' && r.room.displays[0].preview.colors[0] === '#ED7088', r.room.displays[0]);
check('서버에 없는 작품은 preview null(화면은 기기의 요약을 쓴다)', r.room.displays[1].preview === null, r.room.displays[1]);
let e = await rejects(author.call('saveRoom', { room: roomDoc(roomA, [['pedestal1', w1], ['frame1', local]], 'link') }));
check('링크 방에 공유 안 한 작품 → notShared + 작품 번호', e?.details?.reason === 'notShared' && e.details.workIds?.[0] === local, e?.details);
r = await author.call('saveRoom', { room: roomDoc(roomA, [['pedestal1', w1]], 'link') });
check('링크 방 저장', r.room.visibility === 'link', r.room.visibility);
e = await rejects(author.call('saveRoom', { room: roomDoc(newRoomId(), []) }));
check('두 번째 방 → roomLimit', e?.details?.reason === 'roomLimit', e?.details);
e = await rejects(author.call('saveRoom', {
  room: roomDoc(roomA, [], 'private', [...STARTER, { pid: 'desk2', itemId: 'desk-wood@1', surface: 'floor', x: 0, y: 0, rot: 0 }]),
}));
check('가지지 않은 아이템(책상 둘) → notOwned', e?.details?.reason === 'notOwned', e?.details);
e = await rejects(friend.call('saveRoom', { room: roomDoc(roomA, []) }));
check('남의 방 덮어쓰기 → permission-denied', e?.code === 'functions/permission-denied', e?.code);
e = await rejects(friend.call('saveRoom', { room: roomDoc(newRoomId(), [['pedestal1', w1]]) }));
check('남의 작품 걸기 → notMine', e?.details?.reason === 'notMine', e?.details);
// 공유 화면의 기본값은 30일이다 — 기본값 그대로 공유한 작품이 방에서 어떻게 되는지 본다.
const w30 = await share(author, { colors: ['#990000', '#009900', '#000099', '#999900'] });
const expires30 = Date.now() + 30 * 86_400_000;
await updateDoc(doc(author.db, 'works', w30), { expiresAt: expires30 });
r = await author.call('saveRoom', { room: roomDoc(roomA, [['pedestal1', w30]], 'link') });
check('기한 있는 공유(기본 30일)도 링크 방에 걸린다 + 기한을 서버가 채운다', r.room.displays[0]?.workId === w30 && r.room.displays[0].expiresAt === expires30, r.room.displays);
r = await author.call('saveRoom', { room: roomDoc(roomA, [['pedestal1', w1]], 'link') });
check('기한 없는 공유는 expiresAt null', r.room.displays[0]?.expiresAt === null, r.room.displays);
// 기한이 지난 작품 — 다른 칸을 고치려는 저장이 막히면 안 된다. 서버가 조용히 내린다.
await admin.doc(`works/${w30}`).update({ expiresAt: Date.now() - 1000 });
r = await author.call('saveRoom', { room: roomDoc(roomA, [['pedestal1', w1], ['frame1', w30]], 'link') });
check('기한이 지난 작품은 거절 대신 조용히 내린다', r.room.displays.length === 1 && r.room.displays[0].workId === w1, r.room.displays);
await author.call('saveRoom', { room: roomDoc(roomA, [['pedestal1', w1]], 'link') });
const wGroup = await share(author, { colors: ['#555555', '#666666', '#777777', '#888888'] });
await admin.doc(`works/${wGroup}`).update({ visibility: 'group' });
e = await rejects(author.call('saveRoom', { room: roomDoc(roomA, [['pedestal1', wGroup]]) }));
check('우리 반 작품 → groupWork', e?.details?.reason === 'groupWork', e?.details);
e = await rejects(setDoc(doc(author.db, 'rooms', roomA), roomDoc(roomA, [])));
check('방 문서 직접 쓰기 → 규칙이 막는다', e?.code === 'permission-denied', e?.code);

console.log('\n④ 방 구경 규칙');
let snap = await getDoc(doc(stranger.db, 'rooms', roomA));
check('링크 방은 로그인 없이도 보인다', snap.exists() && snap.data().displays.length === 1, snap.data()?.displays);
await author.call('saveRoom', { room: roomDoc(roomA, [['pedestal1', w1]], 'private') });
e = await rejects(getDoc(doc(stranger.db, 'rooms', roomA)));
check('비공개 방은 남이 못 본다', e?.code === 'permission-denied', e?.code);
snap = await getDoc(doc(author.db, 'rooms', roomA));
check('비공개 방도 주인은 본다', snap.exists(), null);
const mine = (c, uid) => getDocs(query(collection(c.db, 'rooms'), where('ownerUid', '==', uid), limit(1)));
const list = await mine(author, author.uid);
check('“내 방 찾기” 쿼리(rooms.ts)는 주인에게 열린다', list.size === 1 && list.docs[0].id === roomA, list.size);
e = await rejects(mine(friend, author.uid));
check('남의 uid로 방 목록 훑기 → 막힌다', e?.code === 'permission-denied', e?.code);
await author.call('saveRoom', { room: roomDoc(roomA, [['pedestal1', w1]], 'link') });

console.log('\n⑤ 감상 · 방문 보상');
const wF = await share(friend, { colors: ['#AAAAAA', '#BBBBBB', '#CCCCCC', '#DDDDDD'] });
r = await friend.call('claimShareReward', { workId: wF });
check('친구도 공유해서 지갑이 생긴다(120)', r.balance === 120, r);
r = await friend.call('recordPlay', { workId: w1, presses: 10, completed: true, roomId: roomA });
check('지갑이 24시간 안 된 감상자 → 작가 보상 없음, 방문 보상은 있음', r.reward?.listen === false && r.reward?.visit === 3, r.reward);
await age(friend.uid, 25);
const w1b = await share(author, { colors: ['#123456', '#234567', '#345678', '#456789'] });
await author.call('saveRoom', { room: roomDoc(roomA, [['pedestal1', w1], ['frame1', w1b]], 'link') });
const before = await balanceOf(author.uid);
r = await friend.call('recordPlay', { workId: w1b, presses: 10, completed: true, roomId: roomA });
check('24시간 지난 감상자 → 작가 +2', r.reward?.listen === true, r.reward);
check('같은 방 같은 날 두 번째 방문 → 방문 보상 없음', r.reward?.visit === 0, r.reward);
check('작가 잔액 +2', (await balanceOf(author.uid)) === before + 2, { before, after: await balanceOf(author.uid) });
r = await friend.call('recordPlay', { workId: w1b, presses: 10, completed: true, roomId: roomA });
check('같은 작품 다시 끝까지 → 작가 보상은 평생 1회', r.reward?.listen === false, r.reward);
r = await friend.call('recordPlay', { workId: w30, presses: 10, completed: true });
check('공유 기한이 지난 작품 → 작가 보상 없음', r.reward?.listen === false, r.reward);
check('친구 잔액 = 120 + 방문 3', (await balanceOf(friend.uid)) === 123, await balanceOf(friend.uid));
r = await author.call('recordPlay', { workId: w1, presses: 10, completed: true, roomId: roomA });
check('내 방에서 내 작품 → 보상 없음', r.reward?.listen === false && r.reward?.visit === 0, r.reward);
r = await fresh.call('recordPlay', { workId: w1, presses: 10, completed: false, roomId: roomA });
check('끝까지 안 들으면 보상 판정 자체가 없다', r.reward === null, r.reward);
r = await fresh.call('recordPlay', { workId: w1, presses: 10, completed: true, roomId: roomA });
check('지갑 없는 감상자 → 방문 보상 없음', r.reward?.visit === 0 && r.reward?.listen === false, r.reward);
const stats = await getDoc(doc(stranger.db, 'roomStats', roomA));
check('방 플레이 수는 누구나 읽는다(주인 아닌 사람의 완주 4회)', stats.data()?.plays === 4, stats.data());

console.log('\n⑥ 공유 중단');
r = await author.call('unshareWork', { workId: w1 });
check('unshareWork가 방 하나에서 내렸다고 알린다', r.roomsTouched === 1, r);
snap = await getDoc(doc(author.db, 'rooms', roomA));
check('방에서 그 작품이 빠졌다', !snap.data().displays.some((d) => d.workId === w1), snap.data().displays);

console.log(`\n${passed}개 통과, ${failures.length}개 실패`);
if (failures.length) {
  console.log('실패:', failures.join(' / '));
  process.exit(1);
}
process.exit(0);
