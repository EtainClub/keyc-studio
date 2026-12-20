export type Frame = { x: number; y: number; w: number; h: number; kind: string; slots?: [number, number][] };
export type Atlas = { image: HTMLImageElement; frames: Record<string, Frame> };

let atlasPromise: Promise<Atlas> | null = null;

/** 아틀라스는 앱 전체에서 한 번만 받는다. public/room/ — npm run build:room-art의 산출물. */
export function loadAtlas(): Promise<Atlas> {
  atlasPromise ??= (async () => {
    const base = import.meta.env.BASE_URL;
    const meta = await fetch(`${base}room/atlas.json`).then((r) => {
      if (!r.ok) throw new Error(`atlas.json ${r.status}`);
      return r.json() as Promise<{ frames: Record<string, Frame> }>;
    });
    const image = new Image();
    image.src = `${base}room/atlas.png`;
    await image.decode();
    return { image, frames: meta.frames };
  })().catch((e) => {
    atlasPromise = null;
    throw e;
  });
  return atlasPromise;
}

