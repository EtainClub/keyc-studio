/**
 * Firebase 초기화 + 익명 로그인.
 *
 * 로그인은 익명 하나뿐이다. 다만 **어떤 로그인도 법정대리인 동의를
 * 대체하지는 않는다** — 동의 필요 여부는 로그인 방식이 아니라 아동의 개인정보를
 * 수집·이용하는가로 판단되고, 목소리·그림·작품 기록은 그 대상이다.
 * 익명 인증은 서버에서 "이 작품의 주인이 누구인가"를 판별하는 기술 수단일 뿐이다.
 *
 * 앱 시작 시에는 저장된 인증 세션만 확인하고, 새 익명 계정은 공유·프로필 사진 공개처럼
 * 사용자가 직접 시작한 일에서만 만든다.
 *
 * 설정이 비어 있으면(로컬 개발) 앱은 그대로 돈다 — 공유만 막힌다.
 */

import { initializeApp, type FirebaseApp } from 'firebase/app';
import {
  connectAuthEmulator,
  getAuth,
  onAuthStateChanged,
  signInAnonymously,
  signInWithCustomToken,
  updateProfile,
  type Auth,
  type User,
} from 'firebase/auth';
import { connectFirestoreEmulator, getFirestore, type Firestore } from 'firebase/firestore/lite';
import { connectFunctionsEmulator, getFunctions, type Functions } from 'firebase/functions';
import { connectStorageEmulator, getStorage, type FirebaseStorage } from 'firebase/storage';
import { t } from '../i18n';

/** 사용자가 한국에 있다. 서울 리전이 왕복 지연을 가장 줄인다. */
export const REGION = 'asia-northeast3';

/**
 * 썸네일·아바타 같은 정적 자산의 정식 출처.
 * SPA 셸 자체는 이 도메인 밖(로컬 개발 서버, 토스 미니앱 웹뷰 등)에서도 서빙될 수
 * 있는데, 그런 origin에는 Firebase Hosting의 `/thumb`, `/avatar` rewrite가 없다.
 * 상대 경로로 두면 그 origin으로 요청이 나가 조용히 깨진다 — 항상 이 도메인으로
 * 절대 경로를 가리켜야 한다. (functions/index.js의 PUBLIC_ORIGIN과 같은 값이어야 한다.)
 */
export const PUBLIC_ORIGIN = 'https://keyc.studio';

/**
 * 로컬 에뮬레이터에 붙는가. `VITE_FIREBASE_EMULATORS=1 npm run dev`로 켠다.
 *
 * 개발 서버에서만 켜진다 — 프로덕션 빌드에서는 import.meta.env.DEV가 false로 접혀
 * 아래 연결 코드가 번들에서 빠진다. 켜지면 .env의 실제 프로젝트 대신 **demo- 프로젝트**를 쓴다.
 * demo- 프로젝트는 에뮬레이터가 실제 Firebase에 절대 연결하지 않으므로, 실수로 운영 데이터를
 * 건드릴 길이 없다. 에뮬레이터는 `npm run emulators:demo`로 띄운다(firebase.json emulators 포트).
 */
const useEmulators = import.meta.env.DEV && import.meta.env.VITE_FIREBASE_EMULATORS === '1';
const EMULATOR_PROJECT = 'demo-keyc';
const EMULATOR_HOST = '127.0.0.1';

const config = useEmulators
  ? {
      apiKey: 'demo-key',
      authDomain: `${EMULATOR_PROJECT}.firebaseapp.com`,
      projectId: EMULATOR_PROJECT,
      // Admin SDK(functions)의 기본 버킷과 같아야 unshareWork가 같은 파일을 지운다.
      storageBucket: `${EMULATOR_PROJECT}.appspot.com`,
      messagingSenderId: '0',
      appId: 'demo-app',
    }
  : {
      apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
      authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
      projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
      storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
      messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
      appId: import.meta.env.VITE_FIREBASE_APP_ID,
    };

export const isFirebaseConfigured = Boolean(config.apiKey && config.projectId);

let app: FirebaseApp | null = null;
let authInstance: Auth | null = null;
let dbInstance: Firestore | null = null;
let storageInstance: FirebaseStorage | null = null;
let functionsInstance: Functions | null = null;

function ensureApp(): FirebaseApp {
  if (!isFirebaseConfigured) {
    throw new Error(t('firebase.noConfig'));
  }
  if (!app) app = initializeApp(config);
  return app;
}

export function auth(): Auth {
  if (!authInstance) {
    authInstance = getAuth(ensureApp());
    if (useEmulators) connectAuthEmulator(authInstance, `http://${EMULATOR_HOST}:9099`, { disableWarnings: true });
  }
  return authInstance;
}

export function firestore(): Firestore {
  if (!dbInstance) {
    dbInstance = getFirestore(ensureApp());
    if (useEmulators) connectFirestoreEmulator(dbInstance, EMULATOR_HOST, 8080);
  }
  return dbInstance;
}

export function storage(): FirebaseStorage {
  if (!storageInstance) {
    storageInstance = getStorage(ensureApp());
    if (useEmulators) connectStorageEmulator(storageInstance, EMULATOR_HOST, 9199);
  }
  return storageInstance;
}

/**
 * Functions 핸들.
 *
 * `getFunctions(undefined, region)`을 직접 부르면 안 된다 — 내부에서 getApp()을
 * 호출하는데, 우리는 앱을 게으르게 초기화하므로 아직 만들어지지 않았을 수 있다.
 * 로컬 작품을 감상할 때(Firestore를 한 번도 안 건드린 채 recordPlay 호출)가 그 경로다.
 */
export function functions(): Functions {
  if (!functionsInstance) {
    functionsInstance = getFunctions(ensureApp(), REGION);
    if (useEmulators) connectFunctionsEmulator(functionsInstance, EMULATOR_HOST, 5001);
  }
  return functionsInstance;
}

export type SignInResult = { user: User | null; error: Error | null };

let signInPromise: Promise<SignInResult> | null = null;

/**
 * 익명 로그인. 실패해도 앱을 멈추지 않는다(로컬 작업은 계속 가능).
 * 다만 **실패 원인은 버리지 않는다** — 공유 게이트가 그걸 읽을 수 있는 말로 바꾼다.
 * 원인을 삼키면 "그냥 안 돼요"만 남아서 설정 문제를 영영 못 찾는다.
 *
 * ── 저장된 세션 복원을 반드시 먼저 기다린다 ──
 * `auth().currentUser`는 새로고침 직후 **항상 null이다.** IndexedDB에서 세션을
 * 되살리는 일이 비동기라, 복원이 끝나기 전에는 로그인한 적 없는 것처럼 보인다.
 * 그 null을 보고 `signInAnonymously`로 넘어가면 SDK 내부에서 복원을 기다린 뒤
 * "지금 사용자가 익명이 아니다"라고 판단해 **새 익명 계정을 만들어 Google 세션을
 * 덮어썼다** — 새로고침 한 번에 uid가 갈리니 내 그룹 목록이 비고(참여한 적 없는
 * uid다), 그룹 재생 집계도 '멤버 아님'으로 전부 버려졌다. 실제로 그 버그였다.
 *
 * `authStateReady()`는 복원이 끝난 뒤에 resolve하므로, 그 뒤의 currentUser는
 * "정말로 로그인한 적 없음"을 뜻한다. 그때만 새 익명 계정을 만든다.
 */
export function ensureSignedIn(): Promise<SignInResult> {
  if (!isFirebaseConfigured) {
    return Promise.resolve({
      user: null,
      error: new Error(t('remote.notConfigured')),
    });
  }
  if (!signInPromise) {
    signInPromise = (async () => {
      const a = auth();
      try {
        await a.authStateReady();
      } catch (e) {
        // 복원 자체가 실패하는 경우(저장소 접근 불가 등)는 아래 익명 로그인으로 이어간다.
        console.warn('[firebase] 저장된 로그인 세션을 복원하지 못했어요', e);
      }
      if (a.currentUser) return { user: a.currentUser, error: null };
      try {
        const cred = await signInAnonymously(a);
        return { user: cred.user, error: null };
      } catch (e) {
        console.warn('[firebase] 익명 로그인 실패 — 로컬 모드로 계속합니다', e);
        // 다음 시도에서 다시 붙어볼 수 있게 캐시를 비운다.
        signInPromise = null;
        return { user: null, error: e instanceof Error ? e : new Error(String(e)) };
      }
    })();
  }
  return signInPromise;
}

/**
 * 복구 코드로 받은 커스텀 토큰으로 **원래 계정에 다시 들어간다.**
 *
 * 지금 로그인해 있는 계정이 있으면 조용히 갈아탄다. 대개 이 기기에서 방금 만들어진
 * 익명 계정이고, 거기엔 아직 아무것도 없다 — 버려도 잃는 것이 없다. 반대로
 * "이미 로그인돼 있으니 안 된다"고 막으면, 앱을 한 번 켜기만 해도 익명 계정이
 * 생기는 흐름에서는 복구가 영영 불가능해진다.
 *
 * `signInPromise` 캐시를 새 사용자로 갈아끼우는 것을 잊으면 안 된다. 그대로 두면
 * 이후의 `ensureSignedIn`이 방금 버린 uid를 계속 돌려줘서, 화면은 복구됐다고 하는데
 * 저장은 옛 계정으로 나간다.
 */
export async function signInWithRecoveryToken(token: string): Promise<User> {
  const credential = await signInWithCustomToken(auth(), token);
  signInPromise = Promise.resolve({ user: credential.user, error: null });
  return credential.user;
}

export function watchUser(cb: (user: User | null) => void): () => void {
  if (!isFirebaseConfigured) {
    cb(null);
    return () => {};
  }
  return onAuthStateChanged(auth(), cb);
}

export function currentUid(): string | null {
  if (!isFirebaseConfigured) return null;
  return auth().currentUser?.uid ?? null;
}

export function isPermanentUser(user: User | null): user is User & { isAnonymous: false } {
  return Boolean(user && !user.isAnonymous);
}

/**
 * 사진 → 선따기를 쓸 수 있는 계정.
 *
 * 저작권과 초상권 판단이 사람 손을 거쳐야 하는 기능이라 관리자 계정에서만 연다.
 * 이건 **보안 경계가 아니라 노출 범위 제한**이다 — 클라이언트 검사는 마음먹으면 우회된다.
 * 실제 방어선은 사진 유래 자산의 공유 차단(remote.ts publishWork)이고, 그건 계정과 무관하게 걸린다.
 */
export const ADMIN_EMAIL = 'etainclub@gmail.com';

export function isAdminEmail(email: string | null | undefined): boolean {
  return typeof email === 'string' && email.trim().toLowerCase() === ADMIN_EMAIL;
}

/**
 * 지금 로그인한 사람이 관리자인가.
 *
 * 사진에서 딴 그림을 만들 수 있는 계정이자, 그걸 공유할 수 있는 유일한 계정이다.
 * 익명 계정은 해당 없다 — 이메일이 없으므로 언제나 false다.
 */
export function isAdminUser(): boolean {
  if (!isFirebaseConfigured) return false;
  const user = auth().currentUser;
  return isPermanentUser(user) && isAdminEmail(user.email);
}

/*
 * Google 계정 연결은 걷어냈다.
 *
 * 이 앱은 토스 미니앱으로 나가고, 토스 인앱 웹뷰는 OAuth 팝업/리다이렉트를 띄우지
 * 못한다 — 버튼이 있어도 아무 일도 일어나지 않는다. 기기를 바꿔도 작품을 되찾는
 * 길은 복구 코드(storage/recovery.ts) 하나로 통일한다.
 *
 * 이미 Google로 연결해 둔 계정은 그대로 살아 있다. 세션 복원은 계정 종류를 묻지
 * 않고, 아래 isPermanentUser를 보는 자리들(관리자 기능·클라우드 프로필)도 그대로다.
 */

export async function updateFirebaseProfile(name: string): Promise<void> {
  const user = auth().currentUser;
  if (user) await updateProfile(user, { displayName: name });
}
