import fs from 'fs';
import os from 'os';
import path from 'path';
import { HttpError } from '../base/http.ts';
import { WIN } from '../base/paths.ts';
import { readMark, sizeOf, toolBase } from '../base/tools.ts';
import type { Source } from '../base/tools.ts';

export interface Sources {
  bin: Source | null;
  models: Record<string, Source>;
  exe?: string;
  live: { bin: Source | null; models: Record<string, Source>; exe?: string; server?: string };
}

export const RELEASE = 'b5907';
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

export const EXE = WIN ? 'whisper-cli.exe' : 'whisper-cli';
export const SERVER_EXE = WIN ? 'whisper-server.exe' : 'whisper-server';
export const KEEP = WIN ? /^(whisper-cli\.exe|whisper-server\.exe|whisper\.dll|ggml.*\.dll)$/i : /^(whisper-cli|whisper-server|libwhisper\.so.*|libggml.*\.so.*)$/;
export const LIVE_EXE = WIN ? 'sherpa-onnx-online-websocket-server.exe' : 'sherpa-onnx-online-websocket-server';
export const LIVE_KEEP = WIN ? /^(sherpa-onnx-online-websocket-server\.exe|.*\.dll)$/i : /^(sherpa-onnx-online-websocket-server|lib.*\.so.*)$/;
export const PROGRAM_VERSION = 2;

export const base = toolBase('MIND_VOICE_DIR', () => (WIN ? path.join(process.env.APPDATA || path.join(os.homedir(), '.amethyst'), 'Amethyst', 'voice') : path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'Amethyst', 'voice')));
export const binDir = () => path.join(base(), 'bin');
export const modelFile = (id: string) => path.join(base(), 'models', `ggml-${id}.bin`);
export const liveDir = () => path.join(base(), 'live');
export const liveOf = (lang: string) => (lang === 'pl' ? 'pl' : 'en');
export const liveModelDir = (lang: string) => path.join(liveDir(), liveOf(lang) === 'pl' ? 'model-pl' : 'model');

export function sources(): Sources {
  const file = process.env.MIND_VOICE_SOURCES;
  const live = { bin: LIVE_BINS[`${process.platform}-${process.arch}`] || null, models: LIVE_MODELS };
  if (!file) return { bin: BINS[`${process.platform}-${process.arch}`] || null, models: MODELS, live };
  const j = JSON.parse(fs.readFileSync(file, 'utf8')), jl = j.live || {};
  return { bin: j.bin || null, models: { ...MODELS, ...(j.models || {}) }, exe: j.exe, live: { ...live, ...jl, models: { ...LIVE_MODELS, ...(jl.model ? { en: jl.model } : {}), ...(jl.models || {}) } } };
}

export const progress = { got: 0, total: 0, error: '' };
let installing: Promise<unknown> | null = null;
export const getInstalling = () => installing;
export const setInstalling = (p: Promise<unknown> | null) => (installing = p);

export function programHere(src: Sources) {
  const mark = readMark(binDir());
  return !!mark && mark.sha256 === src.bin?.sha256 && mark.version === PROGRAM_VERSION && fs.existsSync(path.join(binDir(), EXE));
}
const markOk = (dir: string, sha?: string) => !!sha && readMark(dir)?.sha256 === sha;
export const liveProgramHere = (src: Sources) => markOk(path.join(liveDir(), 'bin'), src.live.bin?.sha256) && fs.existsSync(path.join(liveDir(), 'bin', LIVE_EXE));
export const liveModelHere = (src: Sources, lang: string) => markOk(liveModelDir(lang), src.live.models[liveOf(lang)].sha256);

export const modelOf = (id: unknown) => {
  const m = id == null || id === '' ? 'base' : String(id);
  if (!IDS.includes(m)) throw new HttpError(400, `There is no speech model called ${m}. Pick ${IDS.join(' or ')}.`);
  return m;
};
export const langOf = (x: unknown) => (LANGS.includes(String(x)) ? String(x) : 'auto');

export function state(model: string, lang: string) {
  const src = sources(), program = !!src.bin && programHere(src);
  const models: Record<string, { have: boolean; mb: number }> = {};
  for (const id of IDS) models[id] = { have: fs.existsSync(modelFile(id)), mb: Math.round((src.models[id].bytes || 0) / 1e6) };
  const lp = liveProgramHere(src), lm = liveModelHere(src, lang);
  const live = { os: !!src.live.bin, have: !!src.live.bin && lp && lm, mb: Math.round(((lp ? 0 : src.live.bin?.bytes || 0) + (lm ? 0 : src.live.models[liveOf(lang)].bytes || 0) + (program ? 0 : src.bin?.bytes || 0)) / 1e6) };
  return { os: !!src.bin, ready: program && models[model].have, program, models, live, installing: !!installing, got: progress.got, total: progress.total, error: progress.error, bytes: sizeOf(base()) };
}

export const threads = () => Math.max(1, Math.min(8, (os.availableParallelism?.() || os.cpus().length) - 1));
