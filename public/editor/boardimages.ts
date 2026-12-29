import { IMG_TYPES, pastedImages } from '../base/chips.ts';
import { imgUrl, isImage, S } from '../base/model.ts';
import { tell } from '../base/notify.ts';
import { baseName, showErr } from '../base/util.ts';
import { layPics } from './boardfile.ts';
import type { Box, createCanvas } from './boardfile.ts';

export type Pic = { file: File; w: number; h: number; box: Box; rel: string | null };
type Canvas = ReturnType<typeof createCanvas>;
type Source = { file: File; rel: string | null };

const AREA = 5e6;
const LIGHT = 1e6, HEAVY = 2e6;

async function decoded(file: File) {
  const im = new Image(), url = URL.createObjectURL(file);
  try {
    im.src = url;
    await im.decode();
    return im;
  } finally {
    URL.revokeObjectURL(url);
  }
}
function seeThrough(c: OffscreenCanvas) {
  const { data } = c.getContext('2d')!.getImageData(0, 0, c.width, c.height);
  for (let i = 3; i < data.length; i += 4) if (data[i] < 255) return true;
  return false;
}
async function lighter(im: HTMLImageElement, w: number, h: number) {
  for (let k = Math.min(1, Math.sqrt(AREA / (w * h))); ; k *= 0.75) {
    const c = new OffscreenCanvas(Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k))), g = c.getContext('2d', { willReadFrequently: true })!;
    g.imageSmoothingQuality = 'high';
    g.drawImage(im, 0, 0, c.width, c.height);
    let best = await c.convertToBlob({ type: 'image/png' });
    if (best.size > LIGHT && !seeThrough(c)) {
      const jpeg = await c.convertToBlob({ type: 'image/jpeg', quality: 0.9 });
      if (jpeg.size < best.size) best = jpeg;
    }
    if (best.size <= HEAVY) return best;
  }
}
async function readPic(file: File) {
  const im = await decoded(file), w = im.naturalWidth || 300, h = im.naturalHeight || 150;
  if (IMG_TYPES.has(file.type) && file.size <= LIGHT && w * h <= AREA) return { file, w, h };
  const blob = await lighter(im, w, h);
  return { file: new File([blob], file.name.replace(/\.\w+$/, '') + (blob.type === 'image/png' ? '.png' : '.jpg'), { type: blob.type }), w, h };
}

export function takePics(host: HTMLElement, canvas: Canvas, { ignore, add }: { ignore: string; add: (pics: Pic[], live: () => boolean) => unknown }) {
  let over: { clientX: number; clientY: number } | null = null, again = 0, turn = 0;
  host.classList.add('takes-images');
  host.addEventListener('pointermove', (e) => {
    over = (e.target as Element).closest(ignore) ? null : { clientX: e.clientX, clientY: e.clientY };
    again = 0;
  });
  host.addEventListener('pointerleave', () => (over = null));

  const view = (): Box => {
    const [x, y] = canvas.cam.toWorld(0, 0), z = canvas.cam.z;
    return { x, y, w: host.clientWidth / z, h: host.clientHeight / z };
  };
  function spot() {
    const b = view(), [x, y] = over ? canvas.worldRaw(over) : [b.x + b.w / 2, b.y + b.h / 2], by = (24 * again++) / canvas.cam.z;
    return [x + by, y + by];
  }
  async function put(from: Promise<Source>[], at: number[]) {
    const mine = turn, live = () => mine === turn, got: Omit<Pic, 'box'>[] = [];
    for (const wait of from) {
      let name = '';
      try {
        const { file, rel } = await wait;
        name = file.name;
        got.push({ ...(await readPic(file)), rel });
      } catch {
        tell(host, { title: name ? `“${name}” can't be read as a picture` : "That picture can't be read", ms: 2500 });
      }
    }
    if (!got.length || !live()) return;
    const boxes = layPics(got, view(), canvas.cam.z, at, devicePixelRatio || 1);
    await add(got.map((p, i) => ({ ...p, box: boxes[i] })), live);
  }

  const own = (files: File[]) => files.map(async (file) => ({ file, rel: null }));
  const inTree = () => (S.dragging?.startsWith('file:') && isImage(S.dragging.slice(5)) ? S.dragging.slice(5) : null);
  const fromTree = async (rel: string) => {
    const r = await fetch(imgUrl(rel));
    if (!r.ok) throw new Error('not found');
    const blob = await r.blob();
    return { file: new File([blob], baseName(rel), { type: blob.type }), rel };
  };
  host.addEventListener('dragover', (e) => {
    if (!inTree() && !e.dataTransfer?.types.includes('Files')) return;
    e.preventDefault();
    if (inTree()) e.dataTransfer!.dropEffect = 'move';
  });
  host.addEventListener('drop', (e) => {
    const rel = inTree(), all = [...(e.dataTransfer?.files || [])], files = all.filter((f) => f.type.startsWith('image/'));
    if (!rel && (!files.length || (window.amethyst?.pathOf && files.length < all.length))) return;
    e.preventDefault();
    e.stopPropagation();
    host.focus();
    put(rel ? [fromTree(rel)] : own(files), canvas.worldRaw(e)).catch(showErr);
  });

  return {
    spot,
    paste(e: ClipboardEvent) {
      const files = pastedImages(e);
      if (!files.length) return false;
      e.preventDefault();
      put(own(files), spot()).catch(showErr);
      return true;
    },
    forget: () => void turn++,
  };
}
