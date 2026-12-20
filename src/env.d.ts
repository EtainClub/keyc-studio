/// <reference types="vite/client" />

declare const __APP_VERSION__: string;
/** 토스 미니앱 산출물로 빌드했는지. vite.config.ts의 define 참고. */
declare const __TOSS_BUILD__: boolean;

interface ImportMetaEnv {
  /** '1'이면 개발 서버가 로컬 에뮬레이터(demo-keyc)에 붙는다. storage/firebase.ts 참고. */
  readonly VITE_FIREBASE_EMULATORS?: string;
}
