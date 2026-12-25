import { onTheme, theme, themeName, THEMES } from './theme.ts';

type IosHandler = { postMessage: (msg: unknown) => void };
type VoiceEv = { kind: 'partial' | 'final' | 'error' | 'end'; text?: string; error?: string };
type IosHooks = {
  openChat?: (id: string) => unknown;
  answerAsk?: (id: string, ask: string, optionId: string) => unknown;
  sendPrompt?: (id: string, text: string) => unknown;
  foreground?: () => unknown;
  hostSwitched?: (url: string) => unknown;
};

type AmPhoneApi = {
  openChat: (id: string) => unknown;
  answerAsk: (id: string, ask: string, optionId: string) => unknown;
  sendPrompt: (id: string, text: string) => unknown;
  foreground: () => unknown;
  voice: (ev: VoiceEv) => void;
  hostSwitched: (url: string) => unknown;
};

const handler = (): IosHandler | null => {
  if (typeof window !== 'object') return null;
  const wk = (window as unknown as { webkit?: { messageHandlers?: { amethyst?: IosHandler } } }).webkit;
  return wk?.messageHandlers?.amethyst || null;
};

export const inIosApp = (): boolean => !!handler();

export function postIos(type: string, data: Record<string, unknown> = {}) {
  const h = handler();
  if (!h) return;
  try {
    h.postMessage({ type, ...data });
  } catch {}
}

export function syncIosTheme() {
  if (!inIosApp()) return;
  const t = theme();
  const name = themeName();
  postIos('theme', {
    name,
    light: !!THEMES[name]?.light,
    chrome: t.chrome || '',
    bg: t.bg || '',
    raised: t.raised || '',
    line: t.line || '',
    text: t.text || '',
    textStrong: t['text-strong'] || '',
    textDim: t['text-dim'] || '',
    accent: t.accent || '',
    onAccent: t['on-accent'] || '',
    ask: t.ask || '',
    warn: t.warn || '',
    ok: t.ok || '',
  });
}

const voiceSubs = new Set<(ev: VoiceEv) => void>();
export function onIosVoice(fn: (ev: VoiceEv) => void): () => void {
  voiceSubs.add(fn);
  return () => {
    voiceSubs.delete(fn);
  };
}

export const iosMicStart = (opts: { model: string; lang: string; live: boolean }) => postIos('micStart', opts);
export const iosMicStop = () => postIos('micStop');
export const iosMicCancel = () => postIos('micCancel');

let hooks: IosHooks = {};
export function registerIosHooks(h: IosHooks) {
  hooks = { ...hooks, ...h };
  if (typeof window !== 'object') return;
  const api: AmPhoneApi = {
    openChat: (id) => hooks.openChat?.(id),
    answerAsk: (id, ask, optionId) => hooks.answerAsk?.(id, ask, optionId),
    sendPrompt: (id, text) => hooks.sendPrompt?.(id, text),
    foreground: () => hooks.foreground?.(),
    voice: (ev) => {
      for (const fn of [...voiceSubs]) fn(ev);
    },
    hostSwitched: (url) => hooks.hostSwitched?.(url),
  };
  (window as unknown as { __amPhone?: AmPhoneApi }).__amPhone = api;
}

if (inIosApp()) {
  document.documentElement.classList.add('ios-app');
  onTheme(() => syncIosTheme());
  syncIosTheme();
}
