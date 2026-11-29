import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFile } from 'child_process';
import { HttpError } from '../base/http.ts';
import type { Routes } from '../../public/base/types.ts';
import { WIN } from '../base/paths.ts';
import { fetchVerified, inTemp, readMark, removeTool, sizeOf, swapIn, toolBase, unpack as untar, writeMark } from '../base/tools.ts';
import type { Source } from '../base/tools.ts';

interface Sources {
  bin: Source | null;
  models: Record<string, Source>;
  exe?: string;
  live: { bin: Source | null; models: Record<string, Source>; exe?: string; server?: string };
}

const RELEASE = 'b5907';
const GH = `https://github.com/ggml-org/whisper.cpp/releases/download/${RELEASE}`;
const HF = 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main';
const BINS: Record<string, Source> = {
  'win32-x64': { url: `${GH}/whisper-bin-x64.zip`, sha256: 'ecca07b277d943e9b9f4712856a144b857271a6b333104e511e1988e80db582b', bytes: 9168428 },
  'linux-x64': { url: `${GH}/whisper-bin-ubuntu-x64.tar.gz`, sha256: 'a6199027fe5b4239c84171d2bca4c0ff44ec86a515494d5a39b237b212d429bd', bytes: 10413708 },
  'linux-arm64': { url: `${GH}/whisper-bin-ubuntu-arm64.tar.gz`, sha256: 'da2e86ac058e1db0281167355428665b82c0d92e4506d186a3894bec55ceefef', bytes: 4623550 },
};
const MODELS: Record<string, Source> = {
  base: { url: `${HF}/ggml-base.bin`, sha256: '60ed5bc3dd14eea856493d334349b405782ddcaf0028d4b5df4088345fba2efe', bytes: 147951465 },
  small: { url: `${HF}/ggml-small.bin`, sha256: '1be3a9b2063867b937e64e2ec7483364a79917e157fa98c5d94b5c1fffea987b', bytes: 487601967 },
};
const SH = 'https://github.com/k2-fsa/sherpa-onnx/releases/download';
const LIVE_BINS: Record<string, Source> = {
  'win32-x64': { url: `${SH}/v2.0.3/sherpa-onnx-v2.0.3-win-x64-shared-MD-Release-no-tts.tar.bz2`, sha256: '88adaac47d3b3fe5b341634fd17f8287340d1b99e23ba1b5a57ffc0a2a38d0bc', bytes: 26028350 },
  'linux-x64': { url: `${SH}/v2.0.3/sherpa-onnx-v2.0.3-linux-x64-shared-no-tts.tar.bz2`, sha256: 'c16987540bc90cd10bab271023b2dcfb0864892b5af74cb1c9a9c7f1c4efe3af', bytes: 27264882 },
  'linux-arm64': { url: `${SH}/v2.0.3/sherpa-onnx-v2.0.3-linux-aarch64-shared-cpu.tar.bz2`, sha256: 'c42748225180235bdd4ba10f8c4575b54beb8d5b26a5303bb3051026a0fe4e53', bytes: 29516176 },
};
const LIVE_MODELS: Record<string, Source> = {
  en: { url: `${SH}/asr-models/sherpa-onnx-nemo-streaming-fast-conformer-transducer-en-80ms-int8.tar.bz2`, sha256: '7bd33a914e93370a1ba9c2066d9e841bdcad8613fa2a00537c1ae15d851a14d8', bytes: 102813625 },
  pl: { url: `${SH}/asr-models/sherpa-onnx-nemotron-3.5-asr-streaming-0.6b-560ms-int8-2026-06-11.tar.bz2`, sha256: 'c6bf5e0df765f9d5b43bc9e0536d4b4b3e7d40bdf5ecf13e45f134c51c05ae3a', bytes: 475271763 },
};
const LANGS = ['en', 'pl', 'auto'];
const IDS = Object.keys(MODELS);
const EXE = WIN ? 'whisper-cli.exe' : 'whisper-cli';
const SERVER_EXE = WIN ? 'whisper-server.exe' : 'whisper-server';
const KEEP = WIN ? /^(whisper-cli\.exe|whisper-server\.exe|whisper\.dll|ggml.*\.dll)$/i : /^(whisper-cli|whisper-server|libwhisper\.so.*|libggml.*\.so.*)$/;
const LIVE_EXE = WIN ? 'sherpa-onnx-online-websocket-server.exe' : 'sherpa-onnx-online-websocket-server';
const LIVE_KEEP = WIN ? /^(sherpa-onnx-online-websocket-server\.exe|.*\.dll)$/i : /^(sherpa-onnx-online-websocket-server|lib.*\.so.*)$/;
const PROGRAM_VERSION = 2;

const base = toolBase('MIND_VOICE_DIR', () => (WIN ? path.join(process.env.APPDATA || path.join(os.homedir(), '.amethyst'), 'Amethyst', 'voice') : path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'Amethyst', 'voice')));
const binDir = () => path.join(base(), 'bin');
const modelFile = (id: string) => path.join(base(), 'models', `ggml-${id}.bin`);
const liveDir = () => path.join(base(), 'live');
const liveOf = (lang: string) => (lang === 'pl' ? 'pl' : 'en');
const liveModelDir = (lang: string) => path.join(liveDir(), liveOf(lang) === 'pl' ? 'model-pl' : 'model');

function sources(): Sources {
  const file = process.env.MIND_VOICE_SOURCES;
  const live = { bin: LIVE_BINS[`${process.platform}-${process.arch}`] || null, models: LIVE_MODELS };
  if (!file) return { bin: BINS[`${process.platform}-${process.arch}`] || null, models: MODELS, live };
  const j = JSON.parse(fs.readFileSync(file, 'utf8')), jl = j.live || {};
  return { bin: j.bin || null, models: { ...MODELS, ...(j.models || {}) }, exe: j.exe, live: { ...live, ...jl, models: { ...LIVE_MODELS, ...(jl.model ? { en: jl.model } : {}), ...(jl.models || {}) } } };
}

const progress = { got: 0, total: 0, error: '' };
let installing: Promise<unknown> | null = null;

function programHere(src: Sources) {
  const mark = readMark(binDir());
  return !!mark && mark.sha256 === src.bin?.sha256 && mark.version === PROGRAM_VERSION && fs.existsSync(path.join(binDir(), EXE));
}
const markOk = (dir: string, sha?: string) => !!sha && readMark(dir)?.sha256 === sha;
const liveProgramHere = (src: Sources) => markOk(path.join(liveDir(), 'bin'), src.live.bin?.sha256) && fs.existsSync(path.join(liveDir(), 'bin', LIVE_EXE));
const liveModelHere = (src: Sources, lang: string) => markOk(liveModelDir(lang), src.live.models[liveOf(lang)].sha256);

const modelOf = (id: unknown) => {
  const m = id == null || id === '' ? 'base' : String(id);
  if (!IDS.includes(m)) throw new HttpError(400, `There is no speech model called ${m}. Pick ${IDS.join(' or ')}.`);
  return m;
};
const langOf = (x: unknown) => (LANGS.includes(String(x)) ? String(x) : 'auto');

function state(model: string, lang: string) {
  const src = sources(), program = !!src.bin && programHere(src);
  const models: Record<string, { have: boolean; mb: number }> = {};
  for (const id of IDS) models[id] = { have: fs.existsSync(modelFile(id)), mb: Math.round((src.models[id].bytes || 0) / 1e6) };
  const lp = liveProgramHere(src), lm = liveModelHere(src, lang);
  const live = { os: !!src.live.bin, have: !!src.live.bin && lp && lm, mb: Math.round(((lp ? 0 : src.live.bin?.bytes || 0) + (lm ? 0 : src.live.models[liveOf(lang)].bytes || 0) + (program ? 0 : src.bin?.bytes || 0)) / 1e6) };
  return { os: !!src.bin, ready: program && models[model].have, program, models, live, installing: !!installing, got: progress.got, total: progress.total, error: progress.error, bytes: sizeOf(base()) };
}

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
  await stopEngines();
  await inTemp(base(), async (tmp) => {
    if (needBin) await getProgram(src.bin!, tmp);
    if (needModel) await getModel(model, src.models[model], tmp);
    if (needLiveBin) await getLiveProgram(src.live.bin!, tmp);
    if (needLiveModel) await getLiveModel(liveModel, tmp, lang);
  });
}

function install(model: string, live: boolean, lang: string) {
  if (!sources().bin) throw new HttpError(400, `Speech to text isn't available on ${process.platform === 'darwin' ? 'macOS' : 'this system'} yet.`);
  installing ||= doInstall(model, live, lang)
    .catch((e) => (progress.error = (e as Error).message))
    .finally(() => (installing = null));
  return state(model, lang);
}

async function remove() {
  if (installing) throw new HttpError(409, 'Speech to text is downloading. Wait for it to finish, then remove it.');
  await stopEngines();
  const dir = base();
  await removeTool('MIND_VOICE_DIR', dir, 'voice', `Not removing ${dir}, because it isn't the speech folder.`);
  progress.got = progress.total = 0;
  progress.error = '';
  return state('base', 'auto');
}

const threads = () => Math.max(1, Math.min(8, (os.availableParallelism?.() || os.cpus().length) - 1));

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

let stopEngines: () => Promise<void> = async () => {};
const onRemove = (f: () => Promise<void>) => void (stopEngines = f);
const ENGINE = { binDir, modelFile, liveDir, liveModelDir, liveOf, sources, state, threads, EXE, SERVER_EXE, LIVE_EXE, WIN };

export { ENGINE, langOf, modelOf, onRemove, ROUTES };
