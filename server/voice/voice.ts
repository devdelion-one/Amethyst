import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFile } from 'child_process';
import { HttpError } from '../base/http.ts';
import type { Routes } from '../base/http.ts';
import { WIN } from '../base/paths.ts';
import { fetchVerified, inTemp, removeTool, swapIn, unpack as untar, writeMark } from '../base/tools.ts';
import type { Source } from '../base/tools.ts';
import { base, binDir, EXE, getInstalling, KEEP, langOf, LIVE_EXE, LIVE_KEEP, liveDir, liveModelDir, liveModelHere, liveOf, liveProgramHere, modelFile, modelOf, PROGRAM_VERSION, programHere, progress, RELEASE, setInstalling, sources, state, threads } from './store.ts';
import { stopAll } from './dictate.ts';

const run = (exe: string, args: string[], cwd?: string, timeout = 120e3) =>
  new Promise<string>((resolve, reject) =>
    execFile(exe, args, { cwd, windowsHide: true, timeout, maxBuffer: 64e6, encoding: 'utf8' }, (err, out, e) => (err ? reject(new Error(String(e || err.message).trim())) : resolve(out))),
  );

const SAY = {
  failed: (host: string, why: string) => `The download from ${host} failed: ${why}. Nothing was installed.`,
  answered: (host: string, status: number) => `The download from ${host} failed: it answered ${status}. Nothing was installed.`,
  broke: (host: string, why: string) => `The download from ${host} broke off: ${why}. Nothing was installed.`,
  wrong: (host: string, got: string) => `The download from ${host} is not the expected file (its SHA-256 starts ${got}). Nothing was installed.`,
};
const fetchTo = (src: Source, file: string) =>
  fetchVerified(src, file, {
    say: SAY,
    onSize: (told) => {
      if (!src.bytes && told) progress.total += told;
    },
    onBytes: (n) => void (progress.got += n),
  });

function findExe(dir: string, exe = EXE): string | null {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isFile() && e.name.toLowerCase() === exe.toLowerCase()) return dir;
    if (e.isDirectory()) {
      const f = findExe(p, exe);
      if (f) return f;
    }
  }
  return null;
}

async function getProgram(src: Source, tmp: string) {
  const pkg = path.join(tmp, 'bin.pkg'), out = path.join(tmp, 'bin-out'), stage = path.join(tmp, 'bin');
  await fs.promises.mkdir(out);
  await fs.promises.mkdir(stage);
  await fetchTo(src, pkg);
  await untar(pkg, out).catch((e) => {
    throw new HttpError(502, `The speech program's download could not be unpacked: ${e.message}. Nothing was installed.`);
  });
  const from = findExe(out);
  if (!from) throw new HttpError(502, `The speech program's download has no ${EXE}. Nothing was installed.`);
  for (const f of fs.readdirSync(from)) if (KEEP.test(f)) await fs.promises.cp(path.join(from, f), path.join(stage, f), { verbatimSymlinks: true });
  if (!WIN) for (const f of fs.readdirSync(stage)) await fs.promises.chmod(path.join(stage, f), 0o755).catch(() => {});
  await writeMark(stage, { release: RELEASE, version: PROGRAM_VERSION, url: src.url, sha256: src.sha256 });
  await swapIn(stage, binDir());
}

async function getModel(id: string, src: Source, tmp: string) {
  const file = path.join(tmp, `ggml-${id}.bin`);
  await fetchTo(src, file);
  await swapIn(file, modelFile(id));
}

async function unpack(src: Source, tmp: string, name: string) {
  const pkg = path.join(tmp, `${name}.pkg`), out = path.join(tmp, `${name}-out`);
  await fs.promises.mkdir(out);
  await fetchTo(src, pkg);
  await untar(pkg, out).catch((e) => {
    throw new HttpError(502, `The live speech download could not be unpacked: ${e.message}. Nothing was installed.`);
  });
  await fs.promises.rm(pkg, { force: true });
  return out;
}

const copyIf = async (from: string, to: string, keep: RegExp) => {
  await fs.promises.mkdir(to, { recursive: true });
  for (const f of fs.readdirSync(from)) if (keep.test(f)) await fs.promises.cp(path.join(from, f), path.join(to, f), { verbatimSymlinks: true });
};

async function getLiveProgram(src: Source, tmp: string) {
  const out = await unpack(src, tmp, 'live-bin'), stage = path.join(tmp, 'live-stage');
  const from = findExe(out, LIVE_EXE);
  if (!from) throw new HttpError(502, `The live speech download has no ${LIVE_EXE}. Nothing was installed.`);
  await copyIf(from, path.join(stage, 'bin'), LIVE_KEEP);
  const lib = path.join(from, '..', 'lib');
  if (!WIN && fs.existsSync(lib)) await copyIf(lib, path.join(stage, 'lib'), LIVE_KEEP);
  if (!WIN) for (const f of fs.readdirSync(path.join(stage, 'bin'))) await fs.promises.chmod(path.join(stage, 'bin', f), 0o755).catch(() => {});
  await writeMark(path.join(stage, 'bin'), { url: src.url, sha256: src.sha256 });
  for (const d of ['bin', 'lib']) {
    if (fs.existsSync(path.join(stage, d))) await swapIn(path.join(stage, d), path.join(liveDir(), d));
    else await fs.promises.rm(path.join(liveDir(), d), { recursive: true, force: true });
  }
}

function findFile(dir: string, name: string): string | null {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.isFile() && e.name === name) return dir;
    if (e.isDirectory()) {
      const f = findFile(path.join(dir, e.name), name);
      if (f) return f;
    }
  }
  return null;
}

async function getLiveModel(src: Source, tmp: string, lang: string) {
  const out = await unpack(src, tmp, 'live-model'), stage = path.join(tmp, 'live-model');
  const from = findFile(out, 'tokens.txt');
  if (!from) throw new HttpError(502, 'The live speech model download has no tokens.txt. Nothing was installed.');
  await copyIf(from, stage, /\.onnx$|^tokens\.txt$/);
  await writeMark(stage, { url: src.url, sha256: src.sha256 });
  await swapIn(stage, liveModelDir(lang));
}

async function doInstall(model: string, live: boolean, lang: string) {
  const src = sources(), needBin = !programHere(src), needModel = !fs.existsSync(modelFile(model)), liveModel = src.live.models[liveOf(lang)];
  const needLiveBin = live && !!src.live.bin && !liveProgramHere(src), needLiveModel = live && !!src.live.bin && !liveModelHere(src, lang);
  progress.got = 0;
  progress.total = (needBin ? src.bin!.bytes || 0 : 0) + (needModel ? src.models[model].bytes || 0 : 0) + (needLiveBin ? src.live.bin!.bytes || 0 : 0) + (needLiveModel ? liveModel.bytes || 0 : 0);
  progress.error = '';
  if (!needBin && !needModel && !needLiveBin && !needLiveModel) return;
  await stopAll();
  await inTemp(base(), async (tmp) => {
    if (needBin) await getProgram(src.bin!, tmp);
    if (needModel) await getModel(model, src.models[model], tmp);
    if (needLiveBin) await getLiveProgram(src.live.bin!, tmp);
    if (needLiveModel) await getLiveModel(liveModel, tmp, lang);
  });
}

function install(model: string, live: boolean, lang: string) {
  if (!sources().bin) throw new HttpError(400, `Speech to text isn't available on ${process.platform === 'darwin' ? 'macOS' : 'this system'} yet.`);
  if (!getInstalling()) {
    setInstalling(
      doInstall(model, live, lang)
        .catch((e) => (progress.error = (e as Error).message))
        .finally(() => setInstalling(null)),
    );
  }
  return state(model, lang);
}

async function remove() {
  if (getInstalling()) throw new HttpError(409, 'Speech to text is downloading. Wait for it to finish, then remove it.');
  await stopAll();
  const dir = base();
  await removeTool('MIND_VOICE_DIR', dir, 'voice', `Not removing ${dir}, because it isn't the speech folder.`);
  progress.got = progress.total = 0;
  progress.error = '';
  return state('base', 'auto');
}

async function text(model: string, wav: unknown, lang: string) {
  if (typeof wav !== 'string' || !wav) throw new HttpError(400, 'No recording was sent.');
  const s = state(model, lang);
  if (!s.ready) throw new HttpError(409, s.os ? `Speech to text isn't downloaded yet. Download the ${model} model first.` : "Speech to text isn't available on this system yet.");
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'amethyst-voice-'));
  try {
    const file = path.join(dir, 'speech.wav');
    await fs.promises.writeFile(file, Buffer.from(wav, 'base64'));
    const args = ['-m', modelFile(model), '-f', file, '-nt', '-np', '-l', lang, '-t', String(threads())];
    const fake = sources().exe;
    const out = await (fake ? run(process.execPath, [fake, ...args], dir) : run(path.join(binDir(), EXE), args, binDir())).catch((e) => {
      throw new HttpError(500, `The speech program failed: ${e.message}`);
    });
    return { text: out.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).join(' ') };
  } finally {
    await fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

const ROUTES: Routes = {
  'POST /api/voice/state': async (body) => state(modelOf(body?.model), langOf(body?.lang)),
  'POST /api/voice/install': async (body) => install(modelOf(body?.model), !!body?.live, langOf(body?.lang)),
  'POST /api/voice/remove': async () => remove(),
  'POST /api/voice/text': async (body) => text(modelOf(body?.model), body?.wav, langOf(body?.lang)),
};

export { langOf, modelOf, ROUTES };
