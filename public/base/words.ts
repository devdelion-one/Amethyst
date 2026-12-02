export const plural = (n: number | undefined, word: string, many = word + 's'): string => `${n} ${n === 1 ? word : many}`;
export const andList = (xs: string[]): string => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}` : xs[0] || '');
export const ueName = (id: string): string => (/^\d/.test(id) ? 'UE ' + id : 'UE (source)');
export const upFirst = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
export const rulesOf = (text: string | null): string[] => (text ?? '').split(/\n|(?<!\\),/).map((n) => n.trim()).filter(Boolean);
export const rulesText = (rules: string[]): string => rules.map((n) => n.replace(/(?<!\\),/g, '\\,')).join('\n');

export const tokens = (n: number): string => (n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e3 ? (n / 1e3).toFixed(n >= 1e4 ? 0 : 1) + 'k' : String(Math.round(n)));

export const two = (n: number): string => String(n).padStart(2, '0');
export const runTime = (s: number): string => (s < 60 ? s + 's' : s < 3600 ? Math.floor(s / 60) + 'm ' + two(s % 60) + 's' : Math.floor(s / 3600) + 'h ' + two(Math.floor(s / 60) % 60) + 'm');
export function sentTime(at: number, now = Date.now()): string {
  const d = new Date(at), n = new Date(now), hm = `${two(d.getHours())}:${two(d.getMinutes())}`;
  if (d.toDateString() === n.toDateString()) return hm;
  const day = d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', ...(d.getFullYear() !== n.getFullYear() ? { year: 'numeric' } : {}) });
  return `${day.replace(',', '')}, ${hm}`;
}
export const timeHtml = (at: number): string => (at ? `<span class="ch-time" data-at="${at}">${sentTime(at)}</span>` : '');
export const modelWords = (words: string): string => words.replaceAll(' · ', ', ');
export const modelTip = (words: string): string => {
  const [model, effort] = words.split(' · ');
  return effort ? `Model: ${model}, Effort: ${effort}\nThe model this chat runs on, and how much it thinks before it answers.` : `Model: ${model}\nThe model this chat runs on.`;
};
