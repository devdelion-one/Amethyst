export type NoticeAm = { n: number; shown: boolean; open: boolean; disp: number | null };
type NoticePlan = { inApp: number[]; toasts: { n: number; disp: number }[]; native: boolean };
export function noticePlan(ams: NoticeAm[], o: { hushed: boolean; main: boolean; primary: number }): NoticePlan {
  const inApp = ams.filter((x) => x.shown).map((x) => x.n), rest = ams.filter((x) => !x.shown);
  if (!rest.length) return { inApp, toasts: [], native: false };
  if (o.hushed) return { inApp: [...inApp, ...rest.filter((x) => x.open).map((x) => x.n)], toasts: [], native: true };
  const toasts: { n: number; disp: number }[] = [];
  for (const x of rest) {
    const disp = o.main || x.disp == null ? o.primary : x.disp;
    if (!toasts.some((t) => t.disp === disp)) toasts.push({ n: x.n, disp });
  }
  return { inApp, toasts, native: false };
}
