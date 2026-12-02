import fs from 'fs';
import path from 'path';

const BUSY = new Set(['EPERM', 'EBUSY', 'EACCES']);
const TRIES = 6;
const busy = (e: unknown, i: number) => i < TRIES - 1 && BUSY.has((e as NodeJS.ErrnoException).code || '');
const pause = new Int32Array(new SharedArrayBuffer(4));

export function replaceSync(file: string, text: string | Uint8Array) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp';
  try {
    fs.writeFileSync(tmp, text);
    for (let i = 0; ; i++) {
      try {
        return fs.renameSync(tmp, file);
      } catch (e) {
        if (!busy(e, i)) throw e;
        Atomics.wait(pause, 0, 0, 20 * (i + 1));
      }
    }
  } catch (e) {
    fs.rmSync(tmp, { force: true });
    throw e;
  }
}

export async function replace(file: string, text: string | Uint8Array) {
  await fs.promises.mkdir(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp';
  try {
    await fs.promises.writeFile(tmp, text);
    for (let i = 0; ; i++) {
      try {
        return await fs.promises.rename(tmp, file);
      } catch (e) {
        if (!busy(e, i)) throw e;
        await new Promise((r) => setTimeout(r, 20 * (i + 1)));
      }
    }
  } catch (e) {
    await fs.promises.rm(tmp, { force: true });
    throw e;
  }
}
