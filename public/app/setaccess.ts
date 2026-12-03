import { accessOf, KEEP, KEEPS, setAccess, STATES } from '../base/access.ts';
import { page } from '../base/page.ts';
import { stateAuto, THEMES } from '../base/theme.ts';
import { setSave } from '../base/util.ts';
import { andList, upFirst } from '../base/words.ts';
import { addPart, box, dot, pickHex, rowHtml } from './setstd.ts';
import type { At, Choice, Item, Row } from './setstd.ts';

export const ACCESS_LEAD = 'Colours and marks that keep states easy to tell apart, in every theme.';

const at = (key: string, o: Partial<At> = {}): At => ({ key, place: 'a11y', on: () => true, ...o });
const a = accessOf;

const VISION: Choice[] = [
  ['', 'Typical', 'Colours are as the theme draws them.'],
  ['rg', 'Red-green', 'Done is blue, waiting for you is orange, warnings are yellow and errors are vermilion.'],
  ['red', 'Red-weak', 'Like red-green, with brighter errors so they never look dark.'],
  ['by', 'Blue-yellow', 'Working turns grey and warnings turn orange.'],
  ['mono', 'No colour', 'States are grey and told apart by their marks, words and brightness.'],
];
const visionRow = (): Row => ({
  id: 'a11y:vision', key: 'a11y:vision', plain: true, noPic: true, wide: true,
  own: { label: 'Colour vision', desc: 'Changes the colours of done, working, waiting for you, warnings and errors in every theme.', find: 'colour blind color blindness deuteranopia protanopia tritanopia red green blue yellow' },
  at: [at('a11y:vision')],
  pick: { get: () => a().vision, set: (v) => setAccess({ vision: v }), def: '', choices: () => VISION, reset: 's:a11y:vision' },
  state: () => (VISION.find(([v]) => v === a().vision) || VISION[0])[2],
  reset: () => setAccess({ vision: '' }), changed: () => a().vision !== '',
});

const switchRow = (id: 'marks' | 'readable', label: string, desc: string, on: string, off: string, find: string): Row => ({
  id: `a11y:${id}`, key: `a11y:${id}`, sw: 'onoff', plain: true, noPic: true,
  own: { label, desc, find: `${find} ${on} ${off}` },
  at: [at(`a11y:${id}`, { on: () => a()[id], set: (v) => setAccess({ [id]: v }), def: false })],
  state: () => (a()[id] ? on : off), alt: () => (a()[id] ? off : on),
  reset: () => setAccess({ [id]: false }), changed: () => a()[id],
});
const marksRow = () => switchRow('marks', 'Marks beside colours', 'Waiting for you gets a filled circle with !, warnings a triangle and errors an octagon. Added and removed lines get a solid or dashed edge.',
  'Each state shows its own mark beside its colour, even where its word is hidden.', 'States show their colour and words, without marks.', 'shapes icons symbols');
const readableRow = () => switchRow('readable', 'Readable state colours', 'Contrast of 4.5 : 1 is the usual level for easy reading.',
  'State colours are made lighter or darker in each theme until their text reads at 4.5 : 1.', "State colours are the theme's own, even where their text is faint.", 'contrast readable');

const NAMES: Record<string, string> = { ok: 'Done', work: 'Working', ask: 'Waiting for you', warn: 'Warnings', danger: 'Errors', add: 'Added lines in changes', del: 'Removed lines in changes' };
const ROW_STATES = 'a11y:states';
function pickState(k: string) {
  const el = document.querySelector(`#settings [data-hr-lpk="${CSS.escape(`${ROW_STATES}|${k}`)}"][data-v="any"]`);
  pickHex(el, a().states[k] || stateAuto(k), (hex) => {
    setAccess({ states: { ...a().states, [k]: hex } });
    setSave(`${NAMES[k]}: ${hex}`);
    page.renderSettings();
  });
}
const stateItems = (): Item[] => STATES.map((k) => ({
  id: k, name: NAMES[k],
  pick: {
    get: () => (a().states[k] ? 'any' : 'auto'),
    set: (v) => {
      if (v === 'any') return pickState(k);
      const { [k]: _, ...rest } = a().states;
      setAccess({ states: rest });
    },
    choices: (): Choice[] => [
      ['auto', 'Automatic', 'Follows the theme, colour vision and minimal colour.', dot(stateAuto(k))],
      ['any', 'Any colour', `Pick one colour for ${NAMES[k].toLowerCase()}, used in every theme.`, dot(a().states[k] || '#888888')],
    ],
  },
}));
const statesRow = (): Row => ({
  id: ROW_STATES, key: ROW_STATES, sw: 'none', plain: true, noPic: true,
  own: { label: 'Colour of each state', desc: 'Automatic follows the theme, colour vision and minimal colour. A colour you pick is used in every theme.', find: 'state colours done working waiting errors warnings added removed lines diff any colour' },
  at: [at(ROW_STATES)],
  state: () => {
    const mine = STATES.filter((k) => a().states[k]);
    return mine.length ? `${andList(mine.map((k) => NAMES[k]))} use${mine.length === 1 ? 's' : ''} your colour.` : 'Every state follows the theme and colour vision.';
  },
  list: stateItems,
  reset: () => setAccess({ states: {} }), changed: () => Object.keys(a().states).length > 0,
});

const MINIMAL: Choice[] = [
  ['', 'Off', 'Every theme shows its own colours.'],
  ['all', 'Every theme', 'Every theme is minimal.'],
  ['some', 'Chosen themes', 'Only the themes you pick below are minimal.'],
];
const themeNames = () => Object.keys(THEMES);
const minimalRow = (): Row => ({
  id: 'a11y:minimal', key: 'a11y:minimal', plain: true, noPic: true, wide: true,
  own: { label: 'Minimal colour', desc: "Turns colour grey wherever it doesn't tell you anything. Choose below what keeps its colour.", find: 'minimal colour grey neutral quiet monochrome decorative' },
  at: [at('a11y:minimal')],
  pick: { get: () => a().minimal, set: (v) => setAccess({ minimal: v }), def: '', choices: () => MINIMAL, reset: 's:a11y:minimal' },
  state: () => {
    if (a().minimal !== 'some') return (MINIMAL.find(([v]) => v === a().minimal) || MINIMAL[0])[2];
    const on = themeNames().filter((n) => a().themes.includes(n)).map((n) => THEMES[n].label);
    return on.length ? `${upFirst(andList(on))} ${on.length === 1 ? 'is' : 'are'} minimal.` : 'No theme is minimal yet. Pick themes below.';
  },
  reset: () => setAccess({ minimal: '', themes: [] }), changed: () => a().minimal !== '' || a().themes.length > 0,
});
const themesRow = (): Row => ({
  id: 'a11y:themes', key: 'a11y:themes', sw: 'none', plain: true, noPic: true,
  own: { label: 'Minimal themes', desc: 'The same switches sit under the theme cards in Appearance.', find: 'minimal themes chosen' },
  at: [at('a11y:themes')],
  state: () => `${a().themes.filter((n) => THEMES[n]).length} of ${themeNames().length} themes are minimal.`,
  list: () => themeNames().map((n) => ({
    id: n, name: upFirst(THEMES[n].label), look: dot(THEMES[n].tokens.bg), on: a().themes.includes(n),
    set: (v: boolean) => setAccess({ themes: v ? [...a().themes, n] : a().themes.filter((x) => x !== n) }),
  })),
  reset: () => setAccess({ themes: [] }), changed: () => a().themes.length > 0,
});
const KEEP_NAMES: Record<string, string> = { ask: 'Waiting for you', danger: 'Errors', warn: 'Warnings', ok: 'Done', work: 'Working', diff: 'Changes in chats', code: 'Code colours', paint: 'Project, file and terminal colours', winbar: 'Title bar', accent: 'Accent colour' };
const keepRow = (): Row => ({
  id: 'a11y:keep', key: 'a11y:keep', sw: 'none', plain: true, noPic: true,
  own: { label: 'What keeps its colour', desc: 'On keeps its colour in a minimal theme. Off turns it grey.', find: 'keep colour minimal grey accent title bar code project file terminal' },
  at: [at('a11y:keep')],
  state: () => {
    const on = KEEPS.filter((k) => a().keep[k]);
    return on.length ? `${on.length} of ${KEEPS.length} keep their colour. The rest turn grey.` : 'Everything turns grey.';
  },
  list: () => KEEPS.map((k) => ({ id: k, name: KEEP_NAMES[k], on: a().keep[k], set: (v: boolean) => setAccess({ keep: { ...a().keep, [k]: v } }) })),
  reset: () => setAccess({ keep: KEEP }), changed: () => KEEPS.some((k) => a().keep[k] !== KEEP[k]),
});

const visionRows = () => [visionRow(), marksRow(), readableRow()];
const minimalRows = () => [minimalRow(), ...(a().minimal === 'some' ? [themesRow()] : []), ...(a().minimal ? [keepRow()] : [])];
addPart({ rows: () => [...visionRows(), statesRow(), minimalRow(), themesRow(), keepRow()], example: () => '', home: 'access' });

const rows = (list: Row[]) => list.map(rowHtml).join('');
export const accessHtml = () =>
  box('a11yvision', 'Colour vision', rows(visionRows()), 'How done, working, waiting for you, warnings and errors look, in every theme.') +
  box('a11ystates', 'Your own colours', rows([statesRow()]), 'Pick your own colour for any state.') +
  box('a11ymin', 'Minimal colour', rows(minimalRows()), "Grey wherever colour doesn't tell you anything.");
